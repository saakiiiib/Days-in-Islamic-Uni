import { Group, Vector3, MathUtils } from 'three';
import { CrowdRenderer } from './crowdRenderer.js';
import { RiggedPedestrianLod } from './riggedPedestrians.js';
import { worldToLocal } from '../navigation/campusQueries.js';
import { CampusActivity } from './activity.js';
import { buildCrowdRouting } from './routing.js';

const approach = (a, b, rate) => a < b ? Math.min(b, a + rate) : Math.max(b, a - rate);
const MAX_OFFSET = .78;
// Exceeds max-scaled student (~0.666 m) and rigged student-hero (~0.699 m) widths so peers never overlap.
export const PEDESTRIAN_MIN_SPACING = .72;
const PEDESTRIAN_PASS_OFFSET = .52;
const STATIC_OBSTACLE_CLEARANCE = .42;
const fleetOf = value => (Array.isArray(value) ? value : value ? [value] : []).filter(Boolean);
const vanDistance = (van, x, z) => typeof van.distanceFrom === 'function' ? van.distanceFrom(x, z) : Math.hypot(x - van.position.x, z - van.position.z);
const obstacleDistance = (obs, x, z) => typeof obs.distanceFrom === 'function' ? obs.distanceFrom(x, z) : Math.hypot(x - obs.x, z - obs.z) - (obs.radius ?? 0);
const offsetFits = (agent, dx, dz) => Math.hypot(agent.offset.x + dx, agent.offset.z + dz) <= MAX_OFFSET + 1e-8;
function random(agent) { agent.seed = (Math.imul(agent.seed, 1664525) + 1013904223) >>> 0; return agent.seed / 4294967296; }

function react(agent, state, time, strength = 1) {
  agent.reactionState = state; agent.reactionTime = time; agent.reactionDuration = time; agent.reactionStrength = strength;
}

/** Nonlethal impact; normal points away from the van. */
export function applyImpact(agent, { speed = 0, normal = { x: 0, z: 0 }, vanId = null, damage } = {}) {
  const crowd = agent?._crowd;
  if (!crowd || crowd.time - agent.lastImpactAt < 1.1) return false;
  const velocity = Math.abs(Number(speed) || 0);
  const injury = Math.max(1, Number.isFinite(damage) ? damage * MathUtils.clamp(.6 + velocity / 7, .6, 1.7) : 3 + velocity * 5);
  agent.health = Math.max(0, agent.health - injury);
  agent.lastImpactAt = crowd.time;
  agent.socialUntil = 0;
  const high = velocity >= 4 || agent.health <= 25;
  react(agent, high ? 'fallen' : 'stumble', high ? 2.15 : velocity >= 1.8 ? .9 : .6,
    MathUtils.clamp(velocity / 5, .35, 1));
  agent.speed = 0; agent.idleTime = Math.max(agent.idleTime, high ? .8 : .25);
  agent.passTime = 0; agent.blockedTime = 0; agent.blockedReason = null; agent.avoidSpeed = 0;
  let nx = Number(normal?.x) || 0, nz = Number(normal?.z) || 0;
  const length = Math.hypot(nx, nz);
  if (length > 1e-5) { nx /= length; nz /= length; }
  else { nx = -Math.sin(agent.yaw); nz = -Math.cos(agent.yaw); }
  const impulse = MathUtils.clamp(.35 + velocity * .1, .35, MAX_OFFSET);
  agent.impulse.x = nx * impulse; agent.impulse.z = nz * impulse;
  crowd.queueEvent({ type: 'collision', npcId: agent.id, vanId,
    position: { x: agent.position.x, y: agent.position.y, z: agent.position.z },
    severity: high ? 'high' : velocity >= 1.8 ? 'medium' : 'low', speed: velocity });
  return true;
}

export class PedestrianSystem {
  constructor(map, queries, graph, { count = 30, render = true, avoid = [], obstacles = [], riggedLod = null, riggedOptions = null } = {}) {
    graph = buildCrowdRouting(graph);
    this.queries = queries; this.graph = graph; this.agents = []; this.time = 0; this.events = [];
    this.obstacles = Array.isArray(obstacles) ? obstacles.filter(Boolean) : [];
    const nodes = graph.nodes.filter(n => n.neighbors.length);
    if (!nodes.length) throw new Error('The supplied map has no safe pedestrian routes.');
    this.activity = new CampusActivity(map, queries, graph, { count, avoid });
    for (let i = 0; i < count; i++) {
      const point = this.activity.placements[i], next = point.edge;
      this.agents.push({ id: i, _crowd: this, seed: 77321 + i * 7919, current: point.current, target: point.target, previous: -1, progress: point.progress, edge: next,
        position: new Vector3(point.x, queries.groundHeight(point.x, point.z), point.z), yaw: 0, speed: 0, idleTime: 0,
        walkSpeed: 1.12 + (i % 5) * .065, turnRate: 0, rig: null, yielding: false, visited: new Set([point.current]),
        health: 100, reactionState: 'idle', reactionTime: 0, reactionDuration: 0, reactionStrength: 0,
        lastImpactAt: -Infinity, lastNearMissAt: -Infinity, impulse: { x: 0, z: 0 }, offset: { x: 0, z: 0 }, lookYaw: null,
        passTime: 0, blockedTime: 0, blockedReason: null, avoidSpeed: 0 });
    }
    this.activity.attach(this.agents);
    this.riggedLod = render ? (riggedLod ?? (riggedOptions ? new RiggedPedestrianLod(riggedOptions) : null)) : null;
    this.renderer = render ? new CrowdRenderer(this.agents, { riggedLod: this.riggedLod }) : null;
    this.group = this.renderer?.group ?? new Group(); this.group.name = 'campus-pedestrians';
    this.riggedGroup = this.riggedLod?.group ?? null;
  }
  reverse(agent, fleet = null, obstacles = this.obstacles, playerPos = null) {
    const from = agent.current; agent.current = agent.target; agent.target = from; agent.progress = 1 - agent.progress;
    agent.edge = this.graph.nodes[agent.current].neighbors.find(n => n.to === agent.target);
    if (!fleet) return;
    // After reversing, the former right-hand lane becomes the oncoming left lane;
    // nudge safely back across toward the new right lane to prevent multi-agent chain jams.
    const a = this.graph.nodes[agent.current], b = this.graph.nodes[agent.target];
    if (!a || !b) return;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const rx = -(b.z - a.z) / len, rz = (b.x - a.x) / len;
    const side = agent.offset.x * rx + agent.offset.z * rz;
    if (side >= -.02) return;
    const want = Math.min(PEDESTRIAN_PASS_OFFSET, -side) - side;
    for (let s = want; s > .04; s *= .5) {
      const dx = rx * s, dz = rz * s;
      if (offsetFits(agent, dx, dz) && this.safeMove(agent, agent.position.x + dx, agent.position.z + dz, fleet, obstacles, playerPos)) {
        agent.offset.x += dx; agent.offset.z += dz;
        agent.passTime = Math.max(agent.passTime, 1.2);
        break;
      }
    }
  }
  nextEdge(agent) {
    const node = this.graph.nodes[agent.current], options = node.neighbors.filter(n => n.to !== agent.previous);
    let choices = options.length ? options : node.neighbors;
    const hub = this.activity.hubs.find(h => h.id === agent.activityHub) ?? this.activity.primary;
    const ingress = this.time < (agent.ingressUntil ?? 0) && agent.ingressCosts;
    const costs = ingress || this.activity.costsToHub(hub);
    // A hub transfer must make real route progress, including a U-turn if its
    // former destination was behind it. Random wandering resumes near the hub.
    if (agent.transferActive && Math.hypot(node.x - hub.x, node.z - hub.z) < 42) agent.transferActive = false;
    if ((ingress || agent.transferActive) && this.time >= (agent.retreatUntil ?? 0)) {
      const downhill = node.neighbors.filter(edge => costs[edge.to] < costs[node.id] - .01);
      if (downhill.length) choices = downhill;
    }
    if (this.time < (agent.retreatUntil ?? 0)) {
      const density = edge => this.agents.reduce((sum, other) => sum + (other !== agent
        ? Math.max(0, 3 - Math.hypot(other.position.x - this.graph.nodes[edge.to].x, other.position.z - this.graph.nodes[edge.to].z)) : 0), 0);
      choices = [...choices].sort((a, b) => density(a) - density(b));
      choices = choices.slice(0, 1);
    }
    const weight = edge => this.activity.edgeWeight(agent, edge);
    let pick = random(agent) * choices.reduce((sum, edge) => sum + weight(edge), 0);
    agent.edge = choices.find(edge => (pick -= weight(edge)) < 0) ?? choices.at(-1);
    agent.target = agent.edge.to; agent.progress = 0;
  }
  applyImpact(agent, impact) { return applyImpact(agent, impact); }
  queueEvent(event) {
    const agent = this.agents.find(a => a.id === event.npcId);
    if (agent) agent.lastVoiceAt = this.time;
    this.events.push(event); if (this.events.length > 128) this.events.shift();
  }
  setView(view) { this.activity.setView(view); this.renderer?.setView(view); }
  get stats() { return this.activity.stats; }
  /** Explicit user reset restores the original density, without replacing identities. */
  honkAt(position, yaw, range = 25, fov = Math.PI * 0.65) {
    const facing = [-Math.sin(yaw), -Math.cos(yaw)];
    let count = 0;
    for (const agent of this.agents) {
      if (['fallen', 'recover'].includes(agent.reactionState)) continue;
      const dx = agent.position.x - position.x, dz = agent.position.z - position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > range || dist < 0.1) continue;
      const dirX = dx / dist, dirZ = dz / dist;
      const dot = dirX * facing[0] + dirZ * facing[1];
      const angle = Math.acos(MathUtils.clamp(dot, -1, 1));
      if (angle < fov / 2) {
        react(agent, 'startled', 1.8, 1);
        agent.idleTime = 0;
        agent.lookYaw = Math.atan2(dx, dz);
        const rightX = -facing[1], rightZ = facing[0];
        const sideDot = dirX * rightX + dirZ * rightZ;
        const scatterSign = sideDot >= 0 ? 1 : -1;
        agent.impulse.x = (rightX * scatterSign * 0.7 + dirX * 0.3) * 0.8;
        agent.impulse.z = (rightZ * scatterSign * 0.7 + dirZ * 0.3) * 0.8;
        count++;
      }
    }
    return count;
  }
  healStudent(npcId) {
    const agent = this.agents.find(a => a.id === npcId);
    if (!agent) return false;
    agent.health = 100;
    agent.reactionState = 'recover';
    agent.reactionTime = 1.2;
    agent.idleTime = 0.5;
    agent.impulse.x = agent.impulse.z = 0;
    return true;
  }
  resetActivity() {
    this.activity.primary = this.activity.nearestHub(this.activity.spawn);
    this.activity.secondary = this.activity.nearestHub(this.activity.primary, this.activity.primary.id);
    this.activity.view = null; this.activity.nextUpdate = this.time + .5;
    this.activity.stats.primaryHub = this.activity.primary.name;
    for (const agent of this.agents) {
      const point = this.activity.placements[agent.id];
      agent.current = point.current; agent.target = point.target; agent.edge = point.edge; agent.progress = point.progress;
      agent.previous = -1; agent.speed = 0; agent.idleTime = .3;
      agent.position.set(point.x, this.queries.groundHeight(point.x, point.z), point.z);
      agent.offset.x = agent.offset.z = agent.impulse.x = agent.impulse.z = 0;
      agent.passTime = agent.blockedTime = agent.avoidSpeed = agent.routeStallTime = agent.retreatUntil = 0;
      agent.blockedReason = null; agent.hiddenSince = null; agent.activityHub = point.hubId; agent.socialUntil = 0;
      agent.ingressUntil = 0; agent.ingressDirection = null; agent.ingressCosts = null;
      agent.transferActive = false; agent.motionSample = null;
      agent.nextSocialAt = this.time + 8 + (agent.id % 6) * 2;
      if (agent.rig) agent.rig.phase = 0;
    }
    this.renderer?.update(0);
  }
  setObstacles(obstacles = []) {
    this.obstacles = Array.isArray(obstacles) ? obstacles.filter(Boolean) : [];
  }
  drainEvents() { return this.events.splice(0); }
  update(dt, vanOrArray = null, { obstacles = this.obstacles, player = null } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const duration = Math.min(.1, dt), ticks = Math.ceil(duration * 60), fleet = fleetOf(vanOrArray);
    const activeObstacles = Array.isArray(obstacles) ? obstacles.filter(Boolean) : [];
    const playerPos = player?.position ?? null;
    for (let tick = 0; tick < ticks; tick++) {
      const subDt = duration / ticks; this.time += subDt;
      this.activity.update(this.time, fleet);
      for (const agent of this.agents) this.step(agent, subDt, fleet, activeObstacles, playerPos);
    }
  }
  safeMove(agent, x, z, fleet = [], obstacles = this.obstacles, playerPos = null) {
    if (!this.graph.segmentWalkable([agent.position.x, agent.position.z], [x, z], .28)) return false;
    if (this.agents.some(other => other !== agent && Math.hypot(other.position.x - x, other.position.z - z) < PEDESTRIAN_MIN_SPACING)) return false;
    if (playerPos) {
      const nextDist = Math.hypot(playerPos.x - x, playerPos.z - z);
      const curDist = Math.hypot(playerPos.x - agent.position.x, playerPos.z - agent.position.z);
      if (nextDist < PEDESTRIAN_MIN_SPACING && nextDist <= curDist + 1e-5) return false;
    }
    if (obstacles.some(obs => {
      const clearance = obs.clearance ?? STATIC_OBSTACLE_CLEARANCE;
      const nextDist = obstacleDistance(obs, x, z);
      return nextDist < clearance && nextDist <= obstacleDistance(obs, agent.position.x, agent.position.z) + 1e-5;
    })) return false;
    if (fleet.some(van => vanDistance(van, x, z) < .55 &&
      vanDistance(van, x, z) <= vanDistance(van, agent.position.x, agent.position.z) + 1e-5)) return false;
    agent.position.set(x, this.queries.groundHeight(x, z), z);
    return true;
  }
  step(agent, dt, fleet, obstacles = this.obstacles, playerPos = null) {
    const nodes = this.graph.nodes;
    agent.idleTime = Math.max(0, agent.idleTime - dt); agent.passTime = Math.max(0, agent.passTime - dt); agent.yielding = false;
    if (agent.blockedReason) agent.blockedTime += dt;
    agent.avoidSpeed = 0;
    if (agent.reactionTime > 0) {
      agent.reactionTime = Math.max(0, agent.reactionTime - dt);
      if (!agent.reactionTime) {
        if (agent.reactionState === 'fallen') react(agent, 'recover', 1.15);
        else agent.reactionState = agent.idleTime ? 'idle' : 'walk';
      }
    }
    if (agent.reactionState === 'recover') agent.health = Math.max(25, Math.min(100, agent.health + 14 * dt));
    else if (agent.reactionState !== 'fallen') agent.health = Math.min(100, agent.health + 2.8 * dt);
    agent.lookYaw = null;
    for (let i = 0; i < fleet.length; i++) {
      const van = fleet[i], proximity = vanDistance(van, agent.position.x, agent.position.z);
      if (proximity >= 3.2) continue;
      const legacy = !Number.isFinite(van.speed) || !van.position;
      let approaching = legacy;
      if (!legacy && Math.abs(van.speed) > .7) {
        const [side, forward] = worldToLocal(agent.position.x, agent.position.z, van.position, van.yaw ?? 0);
        const ahead = van.speed >= 0 ? -forward - (van.config?.front ?? 1.7) : forward - (van.config?.rear ?? 1.82);
        approaching = ahead > -.45 && ahead < 3.1 && Math.abs(side) < (van.config?.halfWidth ?? .82) + 1.15;
      }
      if (!approaching || proximity >= 3 || ['stumble', 'fallen', 'recover'].includes(agent.reactionState)) continue;
      agent.yielding = true; agent.idleTime = 0;
      if (van.position) agent.lookYaw = Math.atan2(agent.position.x - van.position.x, agent.position.z - van.position.z);
      if (!legacy && this.time - agent.lastNearMissAt >= 8) {
        agent.lastNearMissAt = this.time;
        react(agent, 'startled', .65, MathUtils.clamp(Math.abs(van.speed) / 5, .4, 1));
        this.queueEvent({ type: 'nearMiss', npcId: agent.id, vanId: van.id ?? van.vanId ?? i,
          position: { x: agent.position.x, y: agent.position.y, z: agent.position.z },
          severity: proximity < 1 ? 'high' : 'medium', speed: Math.abs(van.speed) });
      }
      const from = nodes[agent.current], to = nodes[agent.target];
      if (vanDistance(van, to.x, to.z) + .15 < vanDistance(van, from.x, from.z)) this.reverse(agent);
      if (!legacy && proximity < 2.1) {
        const dx = agent.position.x - van.position.x, dz = agent.position.z - van.position.z, d = Math.hypot(dx, dz) || 1;
        const sx = dx / d * .35 * dt, sz = dz / d * .35 * dt;
        if (offsetFits(agent, sx, sz) && this.safeMove(agent, agent.position.x + sx, agent.position.z + sz, fleet, obstacles, playerPos)) { agent.offset.x += sx; agent.offset.z += sz; }
      }
    }
    const impulseLength = Math.hypot(agent.impulse.x, agent.impulse.z);
    if (impulseLength > .002) {
      const dx = agent.impulse.x * Math.min(1, dt * 7), dz = agent.impulse.z * Math.min(1, dt * 7);
      if (offsetFits(agent, dx, dz) && this.safeMove(agent, agent.position.x + dx, agent.position.z + dz, fleet, obstacles, playerPos)) {
        agent.offset.x += dx; agent.offset.z += dz; agent.impulse.x -= dx; agent.impulse.z -= dz;
      } else { agent.impulse.x = 0; agent.impulse.z = 0; }
    }
    if (agent.reactionState === 'fallen' || agent.reactionState === 'recover') { agent.speed = 0; return; }
    // Net displacement, not individual failed frames: a dense junction must not
    // keep a walker wiggling in place forever and resetting its stall timer.
    const sample = agent.motionSample;
    if (!sample || this.time - sample.time >= 3) {
      if (sample && !agent.reactionTime && !agent.yielding && this.time >= (agent.socialUntil ?? 0)
        && this.time > (agent.retreatUntil ?? 0) && Math.hypot(agent.position.x - sample.x, agent.position.z - sample.z) < .2) {
        this.reverse(agent, fleet, obstacles, playerPos); agent.retreatUntil = this.time + 5 + agent.id % 3;
        agent.idleTime = .1 + agent.id % 4 * .07; agent.routeStallTime = 0;
      }
      agent.motionSample = { x: agent.position.x, z: agent.position.z, time: this.time };
    }
    const intent = this.activity.behavior(agent, this.time);
    if (intent.stop) {
      const from = nodes[agent.current], to = nodes[agent.target], length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      const sideX = -(to.z - from.z) / length, sideZ = (to.x - from.x) / length;
      const side = agent.offset.x * sideX + agent.offset.z * sideZ;
      const desired = (agent.id % 2 ? 1 : -1) * .48, delta = MathUtils.clamp(desired - side, -.7 * dt, .7 * dt);
      if (Math.abs(delta) > .001 && offsetFits(agent, sideX * delta, sideZ * delta)
        && this.safeMove(agent, agent.position.x + sideX * delta, agent.position.z + sideZ * delta, fleet, obstacles, playerPos)) {
        agent.offset.x += sideX * delta; agent.offset.z += sideZ * delta; agent.avoidSpeed = Math.abs(delta) / dt;
      }
    }
    const targetSpeed = agent.idleTime > 0 || intent.stop || agent.reactionState === 'startled' ? 0 : agent.walkSpeed * intent.speed * (agent.reactionState === 'stumble' ? .38 : agent.yielding ? 1.1 : 1);
    agent.speed = approach(agent.speed, targetSpeed, (targetSpeed ? 2.2 : 3) * dt);
    if (!agent.speed) { if (!agent.reactionTime) agent.reactionState = 'idle'; return; }
    if (!agent.reactionTime) agent.reactionState = 'walk';
    const a = nodes[agent.current], b = nodes[agent.target], length = Math.hypot(b.x - a.x, b.z - a.z);
    const progress = Math.min(1, agent.progress + agent.speed * dt / Math.max(.01, length));
    const peerNearby = Math.hypot(agent.offset.x, agent.offset.z) > .01
      && this.agents.some(other => other !== agent && Math.hypot(other.position.x - agent.position.x, other.position.z - agent.position.z) < 2.2);
    const retain = agent.passTime > 0 || peerNearby ? 1 : Math.max(0, 1 - dt * 1.8), ox = agent.offset.x * retain, oz = agent.offset.z * retain;
    const x = MathUtils.lerp(a.x, b.x, progress) + ox, z = MathUtils.lerp(a.z, b.z, progress) + oz;
    const blockingPeer = this.agents.find(other => other !== agent && Math.hypot(other.position.x - x, other.position.z - z) < PEDESTRIAN_MIN_SPACING);
    const blockingPlayer = !blockingPeer && playerPos && Math.hypot(playerPos.x - x, playerPos.z - z) < PEDESTRIAN_MIN_SPACING
      && Math.hypot(playerPos.x - x, playerPos.z - z) <= Math.hypot(playerPos.x - agent.position.x, playerPos.z - agent.position.z) + 1e-5
      ? { id: -1 }
      : null;
    const blockingVan = fleet.find(van => vanDistance(van, x, z) < .55);
    const blockingObstacle = obstacles.find(obs => {
      const clearance = obs.clearance ?? STATIC_OBSTACLE_CLEARANCE;
      const nextDist = obstacleDistance(obs, x, z);
      return nextDist < clearance && nextDist <= obstacleDistance(obs, agent.position.x, agent.position.z) + 1e-5;
    });
    const peerBlocker = blockingPeer ?? blockingPlayer;
    if (peerBlocker || blockingVan || blockingObstacle || !this.safeMove(agent, x, z, fleet, obstacles, playerPos)) {
      const reason = peerBlocker ? 'peer' : blockingVan ? 'van' : blockingObstacle ? 'obstacle' : 'geometry';
      agent.routeStallTime = (agent.routeStallTime ?? 0) + dt;
      if (agent.blockedReason !== reason) { agent.blockedReason = reason; agent.blockedTime = 0; }
      if (peerBlocker) {
        // Crowded junctions can exhaust both bounded sidesteps. Staggered
        // right-of-way breaks that deadlock without moving anyone off pavement.
        if (this.time > (agent.retreatUntil ?? 0) && Math.max(agent.routeStallTime, agent.blockedTime) > 1.2 + (agent.id % 5) * .2 && (agent.id > peerBlocker.id || Math.max(agent.routeStallTime, agent.blockedTime) > 3.0)) {
          this.reverse(agent, fleet, obstacles, playerPos); agent.routeStallTime = 0; agent.blockedTime = 0; agent.blockedReason = null;
          agent.passTime = 0; agent.idleTime = .15 + (agent.id % 3) * .1; agent.speed = 0; agent.retreatUntil = this.time + 4;
          return;
        }
        // Both walkers choose their own right. Opposing headings therefore
        // lead to opposite sides of the mapped pavement.
        const rightX = -(b.z - a.z) / length, rightZ = (b.x - a.x) / length;
        const side = agent.offset.x * rightX + agent.offset.z * rightZ;
        for (const direction of [1, -1]) {
          let shift = Math.min(1.2 * dt, Math.max(0, PEDESTRIAN_PASS_OFFSET - side * direction));
          const sx = rightX * direction, sz = rightZ * direction;
          while (shift > .01 && (!offsetFits(agent, sx * shift, sz * shift) || !this.safeMove(agent, agent.position.x + sx * shift, agent.position.z + sz * shift, fleet, obstacles, playerPos))) {
            shift *= .5;
          }
          if (shift > .01) {
            agent.offset.x += sx * shift; agent.offset.z += sz * shift;
            agent.passTime = 1.7; agent.blockedTime = 0; agent.blockedReason = null; agent.idleTime = 0; agent.speed = 0;
            agent.avoidSpeed = shift / dt;
            return;
          }
        }
      }
      if ((blockingVan || blockingObstacle) && agent.blockedTime >= 1.2) {
        this.reverse(agent, fleet, obstacles, playerPos); agent.blockedTime = 0; agent.blockedReason = null; agent.passTime = 0; agent.idleTime = .15; agent.speed = 0;
        return;
      }
      // If the shifted next edge is blocked, unwind the offset along the
      // already checked impact path before trying to advance again.
      const rx = MathUtils.lerp(a.x, b.x, agent.progress) + ox;
      const rz = MathUtils.lerp(a.z, b.z, agent.progress) + oz;
      if (fleet.every(van => vanDistance(van, rx, rz) >= .55) && this.safeMove(agent, rx, rz, fleet, obstacles, playerPos)) {
        agent.offset.x = ox; agent.offset.z = oz;
      }
      agent.speed = 0; agent.idleTime = peerBlocker ? .12 : .3;
      return;
    }
    agent.blockedTime = 0; agent.blockedReason = null; agent.routeStallTime = 0;
    const oldYaw = agent.yaw, desiredYaw = Math.atan2(a.x - b.x, a.z - b.z);
    agent.yaw += Math.atan2(Math.sin(desiredYaw - agent.yaw), Math.cos(desiredYaw - agent.yaw)) * (1 - Math.exp(-10 * dt));
    agent.turnRate = Math.atan2(Math.sin(agent.yaw - oldYaw), Math.cos(agent.yaw - oldYaw)) / dt;
    agent.progress = progress; agent.offset.x = ox; agent.offset.z = oz;
    if (progress >= 1) {
      agent.previous = agent.current; agent.current = agent.target; agent.visited.add(agent.current); this.nextEdge(agent);
    }
  }
  shouldBrake(van) {
    if (!van.occupied || Math.abs(van.speed) < .08) return false;
    const distance = .9 + van.speed * van.speed / (2 * van.config.braking);
    return this.agents.some(agent => {
      const [x, z] = worldToLocal(agent.position.x, agent.position.z, van.position, van.yaw);
      const ahead = van.speed >= 0 ? -z - van.config.front : z - van.config.rear;
      return Math.abs(x) < van.config.halfWidth + .5 && ahead > -.7 && ahead < distance;
    });
  }
  clearAround(vanOrArray, extraAvoid = []) {
    // Reset may return the van or player spawn to a spot a walker has since reached. Move only
    // that walker to a nearby safe graph node instead of spawning an overlap.
    const fleet = fleetOf(vanOrArray);
    const extras = fleetOf(extraAvoid);
    const clearOfExtras = (x, z, pad = 0) => extras.every(item => Math.hypot(x - item.x, z - item.z) >= (item.radius ?? 1.6) + pad);
    for (const agent of this.agents) {
      const clearVans = fleet.every(van => vanDistance(van, agent.position.x, agent.position.z) >= .8);
      if (clearVans && clearOfExtras(agent.position.x, agent.position.z)) continue;
      const nodes = this.graph.nodes.filter(n => n.neighbors.length && fleet.every(van => vanDistance(van, n.x, n.z) > 1.2)
        && clearOfExtras(n.x, n.z, .6)
        && this.obstacles.every(obs => obstacleDistance(obs, n.x, n.z) > (obs.clearance ?? STATIC_OBSTACLE_CLEARANCE) + .4)
        && this.agents.every(other => other === agent || Math.hypot(other.position.x - n.x, other.position.z - n.z) > 1));
      nodes.sort((a, b) => Math.hypot(a.x - agent.position.x, a.z - agent.position.z) - Math.hypot(b.x - agent.position.x, b.z - agent.position.z));
      const node = nodes[0]; if (!node) continue;
      agent.current = node.id; agent.previous = -1; agent.progress = 0; agent.speed = 0; agent.idleTime = .6;
      agent.offset.x = agent.offset.z = agent.impulse.x = agent.impulse.z = 0;
      agent.passTime = agent.blockedTime = agent.avoidSpeed = agent.routeStallTime = agent.retreatUntil = 0; agent.blockedReason = null;
      agent.edge = node.neighbors[0]; agent.target = agent.edge.to; agent.position.set(node.x, this.queries.groundHeight(node.x, node.z), node.z);
    }
    this.renderer?.update(0);
  }
  animate(dt) { this.renderer?.update(dt); }
  dispose() { this.renderer?.dispose(); this.group.clear(); }
}
