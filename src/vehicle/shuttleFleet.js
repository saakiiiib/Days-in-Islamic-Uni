import { BoxGeometry, Group, MathUtils, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { pointInMultiPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { buildActivityHubs } from '../activity/hubs.js';
import { localToWorld, rectangleFootprint, worldToLocal } from '../navigation/campusQueries.js';
import { MAIN_GATE_CONFIG } from '../world/mainGate.js';
import {
  VEHICLE_ROAD,
  getVehicleNetwork,
  closestRoutePosition,
  routeSample,
  shortestVehiclePath,
  smoothVehicleCircuit,
  sweptRouteClear,
} from './routes.js';
import { pedestrianContact, touchesPedestrian, vansOverlap, limitSteer, overlapBound } from './contacts.js';
import {
  SHUTTLE_CONFIG,
  createShuttlePlaceholderModel,
  cloneShuttleModel,
  loadShuttleTemplate,
} from './shuttleModel.js';

const approach = (value, target, delta) =>
  value < target ? Math.min(target, value + delta) : Math.max(target, value - delta);
const separation = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Local Z is the normal to the SteeringWheel mesh rim (lies in local XY, thickness 0.05 m on Z).
const SPIN_AXIS_LOCAL = new Vector3(0, 0, 1);
const _spinQuat = new Quaternion();

export class ElectricShuttle {
  constructor({ queries, spawn, config = {}, model } = {}) {
    this.queries = queries;
    this.config = { ...SHUTTLE_CONFIG, ...config };
    this.model = model ?? createShuttlePlaceholderModel();
    this.group = this.model.group;
    this.isShuttle = true;
    this.name = 'Electric Campus Shuttle';
    this.position = new Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.steering = 0;
    this.wheelAngle = 0;
    this.occupied = false;
    this.autonomous = false;
    this.hitObstacle = false;
    this.yieldingToPedestrian = false;
    this.acceleration = 0;
    this.visualLean = 0;
    this.visualPitch = 0;
    this.id = 0;
    this.role = spawn?.role ?? 'pickup';
    this.serviceRouteId = spawn?.routeId ?? null;
    this.pickupHubId = spawn?.hubId ?? null;
    this.spawn = { ...spawn };
    this.reset();
  }

  reset(spawn = this.spawn) {
    this.position.set(spawn.x, this.queries.groundHeight(spawn.x, spawn.z), spawn.z);
    this.yaw = spawn.yaw ?? 0;
    this.speed = this.steering = this.wheelAngle = this.acceleration = this.visualLean = this.visualPitch = 0;
    this.driveAcceleration = this.impactAge = this.impactStrength = this.impactRoll = 0;
    this.durability = 100;
    this.occupied = this.autonomous = false;
    this.hitObstacle = this.yieldingToPedestrian = false;
    this.updateDamageVisuals();
    this.syncVisuals(0);
  }

  get disabled() { return this.durability <= 0; }

  applyDamage(amount, { speed = 0, normal = { x: 0, z: 0 } } = {}) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.durability = Math.max(0, this.durability - amount);
    this.impactAge = 0;
    this.impactStrength = Math.min(0.11, Math.abs(speed) * 0.02);
    const local = worldToLocal(this.position.x + normal.x, this.position.z + normal.z, this.position, this.yaw);
    this.impactRoll = Math.sign(local[0]) * this.impactStrength * 0.45;
    if (this.disabled) this.speed = this.driveAcceleration = 0;
    this.updateDamageVisuals();
  }

  updateDamageVisuals() {
    const damage = 1 - this.durability / 100;
    this.model.applyDamageTint?.(damage);
    this.model.body.scale.y = 1 - damage * 0.04;
    this.model.body.scale.x = 1 + damage * 0.008;
  }

  /** Replace the synchronous placeholder model with a cloned GLB model cleanly. */
  attachGlbModel(clonedModel) {
    const parent = this.group.parent;
    const oldName = this.group.name;
    const oldModel = this.model;
    this.model = clonedModel;
    this.group = clonedModel.group;
    this.group.name = oldName;
    if (parent) {
      oldModel.group.removeFromParent();
      parent.add(this.group);
    }
    oldModel.dispose();
    this.updateDamageVisuals();
    this.syncVisuals(0);
  }

  /** Resolve a named Seat_* anchor in world coordinates, preserving rear-facing rotation. */
  seatWorldTransform(seatName, outPos = new Vector3(), outQuat = new Quaternion()) {
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0);
    this.group.updateMatrixWorld(true);
    const anchor = this.model.seats?.[seatName];
    if (anchor) {
      anchor.getWorldPosition(outPos);
      anchor.getWorldQuaternion(outQuat);
      return { position: outPos, quaternion: outQuat, anchor };
    }
    const [wx, wz] = localToWorld(0, -1.12, this.position, this.yaw);
    outPos.set(wx, this.position.y + 0.84, wz);
    this.group.getWorldQuaternion(outQuat);
    return { position: outPos, quaternion: outQuat, anchor: null };
  }

  update(dt, input = {}, { emergencyBrake = false, pedestrians = [], vans = [], onImpact } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const duration = Math.min(dt, 0.1);
    const ticks = Math.ceil(duration * 60);
    this.hitObstacle = this.yieldingToPedestrian = false;
    for (let i = 0; i < ticks; i++) {
      this.step(
        duration / ticks,
        (this.occupied || this.autonomous) && !this.disabled ? input : {},
        emergencyBrake || this.disabled,
        pedestrians,
        vans,
        onImpact
      );
    }
  }

  step(dt, input, emergencyBrake, pedestrians, vans, onImpact) {
    const cfg = this.config;
    const before = this.speed;
    const brake = input.brake || input.jump || emergencyBrake;
    const force = input.forward && !input.back
      ? cfg.acceleration
      : input.back && !input.forward
        ? -cfg.reverseAcceleration
        : 0;
    this.driveAcceleration = MathUtils.lerp(this.driveAcceleration, force, 1 - Math.exp(-12 * dt));
    if (brake) this.speed = approach(this.speed, 0, cfg.braking * dt);
    else if (input.forward && !input.back) {
      this.speed = this.speed < -0.05
        ? approach(this.speed, 0, cfg.braking * dt)
        : Math.max(0, Math.min(cfg.maxSpeed, this.speed + Math.max(0, this.driveAcceleration) * dt));
    } else if (input.back && !input.forward) {
      this.speed = this.speed > 0.05
        ? approach(this.speed, 0, cfg.braking * dt)
        : Math.min(0, Math.max(-cfg.reverseSpeed, this.speed + Math.min(0, this.driveAcceleration) * dt));
    } else {
      this.speed = approach(this.speed, 0, (cfg.rolling + cfg.drag * this.speed * this.speed) * dt);
    }
    if (Math.abs(this.speed) < 0.01 && ((!input.forward && !input.back) || brake)) this.speed = 0;

    const steer = Number.isFinite(input.steer)
      ? MathUtils.clamp(input.steer, -1, 1)
      : Number(!!input.left) - Number(!!input.right);
    const steeringTarget = limitSteer(steer * cfg.maxSteer / (1 + Math.abs(this.speed) * 0.06), this.speed, cfg);
    this.steering = approach(this.steering, steeringTarget, 1.55 * dt);

    const yawRate = (this.speed / cfg.wheelbase) * Math.tan(this.steering);
    const steps = Math.max(1, Math.ceil((Math.abs(this.speed) + Math.abs(yawRate) * 2.4) * dt / 0.065));
    const subDt = dt / steps;
    for (let i = 0; i < steps; i++) {
      const nextYaw = this.yaw + yawRate * subDt;
      const midYaw = (this.yaw + nextYaw) * 0.5;
      const candidate = {
        x: this.position.x - Math.sin(midYaw) * this.speed * subDt,
        z: this.position.z - Math.cos(midYaw) * this.speed * subDt,
        y: this.position.y,
      };
      const contacts = pedestrians.filter(p => touchesPedestrian(candidate, nextYaw, cfg, p));
      const other = vans.find(v => v !== this && Math.hypot(v.position.x - candidate.x, v.position.z - candidate.z) < overlapBound(cfg, v.config) && vansOverlap(candidate, nextYaw, cfg, v));
      const worldBlocked = !this.queries.rectangleClear(candidate, nextYaw, cfg);
      if (worldBlocked || other || contacts.length) {
        const impactSpeed = Math.abs(this.speed);
        const forward = { x: -Math.sin(nextYaw) * Math.sign(this.speed || 1), z: -Math.cos(nextYaw) * Math.sign(this.speed || 1) };
        if (worldBlocked || other) {
          onImpact?.({ type: other ? 'vehicle' : 'static', van: this, other, speed: impactSpeed, normal: forward });
        } else {
          for (const pedestrian of contacts) {
            onImpact?.({ type: 'pedestrian', van: this, pedestrian, speed: impactSpeed, normal: pedestrianContact(candidate, nextYaw, cfg, pedestrian) ?? forward });
          }
        }
        this.speed = 0;
        this.hitObstacle = true;
        this.driveAcceleration = 0;
        break;
      }
      this.position.x = candidate.x;
      this.position.z = candidate.z;
      this.yaw = nextYaw;
      this.wheelAngle -= (this.speed * subDt) / cfg.wheelRadius;
    }
    this.acceleration = MathUtils.lerp(this.acceleration, (this.speed - before) / dt, 1 - Math.exp(-8 * dt));
    this.position.y = this.queries.groundHeight(this.position.x, this.position.z);
  }

  syncVisuals(dt) {
    this.impactAge += Math.max(0, Math.min(dt, 0.1));
    const front = localToWorld(0, -1.36, this.position, this.yaw);
    const rear = localToWorld(0, 1.24, this.position, this.yaw);
    const frontY = this.queries.groundHeight(...front);
    const rearY = this.queries.groundHeight(...rear);
    this.position.y = (frontY + rearY) * 0.5;
    const rebound = Math.sin(this.impactAge * 20) * Math.exp(-this.impactAge * 5);
    const targetLean = MathUtils.clamp(
      -this.speed * this.speed * Math.tan(this.steering) * 0.003 + this.impactRoll * rebound,
      -0.06,
      0.06
    );
    const targetPitch = MathUtils.clamp(
      Math.atan2(frontY - rearY, this.config.wheelbase) + this.acceleration * 0.007,
      -0.16,
      0.16
    );
    const blend = dt > 0 ? 1 - Math.exp(-8 * Math.min(dt, 0.1)) : 1;
    this.visualLean = MathUtils.lerp(this.visualLean, targetLean, blend);
    this.visualPitch = MathUtils.lerp(this.visualPitch, targetPitch, blend);

    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0);
    this.model.body.rotation.set(
      MathUtils.clamp(this.visualPitch + rebound * this.impactStrength, -0.16, 0.16),
      0,
      this.visualLean
    );
    this.model.body.position.y = Math.sin(this.wheelAngle * 1.6) * Math.min(0.006, Math.abs(this.speed) * 0.001) + rebound * this.impactStrength * 0.2;

    if (this.model.steerFL) this.model.steerFL.rotation.y = this.steering;
    if (this.model.steerFR) this.model.steerFR.rotation.y = this.steering;
    for (const wheel of this.model.wheels) wheel.rotation.x = this.wheelAngle;
    if (this.model.steeringWheelPivot) {
      _spinQuat.setFromAxisAngle(SPIN_AXIS_LOCAL, this.steering * this.config.steeringWheelRatio);
      this.model.steeringWheelPivot.quaternion.copy(this.model.steeringWheelBaseQuat).multiply(_spinQuat);
    }
  }

  distanceFrom(x, z) {
    const [u, v] = worldToLocal(x, z, this.position, this.yaw);
    const cfg = this.config;
    return Math.hypot(Math.max(0, Math.abs(u) - cfg.halfWidth), Math.max(0, -cfg.front - v, v - cfg.rear));
  }

  get footprint() { return rectangleFootprint(this.position, this.yaw, this.config); }

  createParkedCollider() {
    const group = new Group();
    const material = new MeshBasicMaterial();
    const { halfWidth, height, front, rear } = this.config;
    const mesh = new Mesh(new BoxGeometry(halfWidth * 2, height, front + rear), material);
    mesh.position.set(0, height * 0.5, (rear - front) * 0.5);
    group.add(mesh);
    group.position.copy(this.position);
    group.rotation.y = this.yaw;
    group.updateMatrixWorld(true);
    return group;
  }

  dispose() { this.model.dispose(); }
}

const shuttleSafe = (p, queries) =>
  queries.rectangleClear(p, p.yaw, SHUTTLE_CONFIG, 0.14) &&
  rectangleFootprint(p, p.yaw, SHUTTLE_CONFIG, 0.08).every(([x, z]) => queries.onRoad(x, z));

function findShuttlePickupCandidates(map, queries) {
  const pool = [];
  const pedestrianPaths = (map.roads ?? []).filter(r => /^(path|footway|pedestrian|cycleway)$/.test(r.kind));
  for (const road of map.roads ?? []) {
    if (!VEHICLE_ROAD.test(road.kind)) continue;
    for (const path of road.paths ?? []) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
        const offset = Math.min(2.4, (road.width ?? 6) / 2 - SHUTTLE_CONFIG.halfWidth - 0.26);
        if (length < 13 || offset < SHUTTLE_CONFIG.halfWidth * 2 + 0.2) continue;
        for (let t = 6; t <= length - 6; t += 6) {
          for (const side of [-1, 1]) {
            const p = {
              x: a[0] + dx * t / length - dz / length * offset * side,
              z: a[1] + dz * t / length + dx / length * offset * side,
              yaw: Math.atan2(-dx, -dz),
              role: 'pickup',
              roadId: road.id,
            };
            if (map.campus?.polygons && !pointInMultiPolygon([p.x, p.z], map.campus.polygons)) continue;
            if (!shuttleSafe(p, queries)) continue;
            if (pedestrianPaths.some(r => r.paths.some(line => line.slice(1).some((end, j) => pointToSegmentDistance([p.x, p.z], line[j], end) < (r.width ?? 2.2) / 2 + 1.5)))) continue;
            pool.push(p);
          }
        }
      }
    }
  }
  return pool;
}

function shortestPathExcluding(graph, start, end, blockedEdges) {
  const costs = new Map([[start, 0]]);
  const previous = new Map();
  const queue = new Set([start]);
  while (queue.size) {
    let at = null, cost = Infinity;
    for (const n of queue) if (costs.get(n) < cost) { cost = costs.get(n); at = n; }
    queue.delete(at);
    if (at === end) {
      const nodes = [end], edges = [];
      while (nodes.at(-1) !== start) {
        const p = previous.get(nodes.at(-1));
        if (!p) return null;
        edges.push(p.edge);
        nodes.push(p.node);
      }
      return { nodes: nodes.reverse(), edges: edges.reverse(), length: cost };
    }
    for (const id of graph.nodes[at].edges) {
      if (blockedEdges.has(id)) continue;
      const edge = graph.edges[id];
      const next = edge.a === at ? edge.b : edge.a;
      const nextCost = cost + edge.length;
      if (nextCost < (costs.get(next) ?? Infinity)) {
        costs.set(next, nextCost);
        previous.set(next, { node: at, edge: id });
        queue.add(next);
      }
    }
  }
  return null;
}

/**
 * Build a non-backtracking r >= 6.2 m multi-hub service loop linking Main Gate,
 * Central Mosque, and Central Library. Falls back to the best swept-clear r >= 6.2 m
 * central campus loop if no edge-disjoint 3-hub loop satisfies smoothness/clearance.
 */
export function buildShuttleServiceRoute(map, queries) {
  const network = getVehicleNetwork(map, queries);
  const { graph, routes } = network;
  const hubs = buildActivityHubs(map);
  const gate = map.spawn ?? hubs.find(h => h.kind === 'arrival') ?? { x: 284, z: -61 };
  const mosqueBuilding = (map.buildings ?? []).find(b => String(b.id) === '1317423259');
  const mqRing = mosqueBuilding?.polygons?.[0]?.[0];
  const mosque = mqRing?.length
    ? {
      id: 'central-mosque',
      name: 'Central Mosque',
      x: mqRing.reduce((s, p) => s + p[0], 0) / mqRing.length,
      z: mqRing.reduce((s, p) => s + p[1], 0) / mqRing.length,
    }
    : { id: 'central-mosque', name: 'Central Mosque', x: -151, z: -59 };
  const library = hubs.find(h => h.kind === 'library') ?? { id: 'central-library', name: 'Central Library', x: -46, z: -194 };
  const targetHubs = [
    { id: 'main-gate', name: 'Main Gate', x: gate.x, z: gate.z },
    { id: mosque.id ?? 'central-mosque', name: 'Central Mosque', x: mosque.x, z: mosque.z },
    { id: library.id ?? 'central-library', name: 'Central Library', x: library.x, z: library.z },
  ];

  const nearestNode = pt =>
    graph.nodes.reduce((best, n) => {
      const d = Math.hypot(n.point[0] - pt.x, n.point[1] - pt.z);
      return d < best.d ? { id: n.id, d } : best;
    }, { id: 0, d: Infinity });

  const nG = nearestNode(targetHubs[0]);
  const nM = nearestNode(targetHubs[1]);
  const nL = nearestNode(targetHubs[2]);

  const attachHubStops = route => targetHubs.map(h => {
    const near = closestRoutePosition(route, h);
    return { hubId: h.id, name: h.name, s: near.s, point: near.point, distance: near.distance };
  });

  // Attempt edge-disjoint 3-hub loop in both winding orders.
  for (const order of [[nG.id, nM.id, nL.id], [nG.id, nL.id, nM.id]]) {
    const blocked = new Set();
    const leg1 = shortestVehiclePath(graph, order[0], order[1]);
    if (!leg1) continue;
    leg1.edges.forEach(id => blocked.add(id));
    const leg2 = shortestPathExcluding(graph, order[1], order[2], blocked);
    if (!leg2) continue;
    leg2.edges.forEach(id => blocked.add(id));
    const leg3 = shortestPathExcluding(graph, order[2], order[0], blocked);
    if (!leg3) continue;
    const sourceNodes = [...leg1.nodes.slice(0, -1), ...leg2.nodes.slice(0, -1), ...leg3.nodes.slice(0, -1)];
    const pts = sourceNodes.map(id => graph.nodes[id].point);
    const route = smoothVehicleCircuit(pts, 6.2);
    if (route && sweptRouteClear(route, queries, SHUTTLE_CONFIG)) {
      const sourceEdges = [...leg1.edges, ...leg2.edges, ...leg3.edges];
      return {
        ...route,
        id: 'shuttle-central-loop',
        sourceNodes,
        sourceEdges,
        hubStops: attachHubStops(route),
        fallback: false,
      };
    }
  }

  // Fallback: best swept-clear r >= 6.2 m loop minimizing combined distance to Gate/Mosque/Library.
  const candidates = routes
    .filter(r => r.radius >= 6.2 && sweptRouteClear(r, queries, SHUTTLE_CONFIG))
    .map(route => {
      const hubStops = attachHubStops(route);
      const score = hubStops.reduce((sum, h) => sum + h.distance, 0);
      return { route, hubStops, score };
    })
    .sort((a, b) => a.score - b.score || b.route.length - a.route.length);

  const chosen = candidates[0];
  if (!chosen) return null;
  return {
    ...chosen.route,
    hubStops: chosen.hubStops,
    fallback: true,
  };
}

/** Plan 3 non-overlapping shuttle spawns clear of buildings, vans, Red Bus, and pedestrians. */
export function findShuttleSpawns(map, queries, existingVehicles = []) {
  const hubs = buildActivityHubs(map);
  const gate = map.spawn ?? hubs.find(h => h.kind === 'arrival') ?? { x: 284, z: -61 };
  const library = hubs.find(h => h.kind === 'library') ?? hubs.find(h => h.kind === 'academic') ?? gate;
  const admin = hubs.find(h => h.kind === 'administration');
  const lake = hubs.find(h => /lake/i.test(h.name ?? ''));
  const busPos = MAIN_GATE_CONFIG.busParking;
  const pool = findShuttlePickupCandidates(map, queries);

  const existing = existingVehicles.filter(Boolean);
  const selected = [];

  const clearOfAll = (p, { minExistingDist = 8, minGateVanDist = 0, minBusDist = 0 } = {}) => {
    if (existing.some(v => {
      const d = separation(p, v.position ?? v);
      if (v.isBus && minBusDist > 0 && d < minBusDist) return true;
      if (!v.isBus && minGateVanDist > 0 && separation(v.position ?? v, gate) < 40 && d < minGateVanDist) return true;
      if (d < minExistingDist) return true;
      return vansOverlap(p, p.yaw, SHUTTLE_CONFIG, {
        position: v.position ?? v,
        yaw: v.yaw ?? 0,
        config: v.config ?? SHUTTLE_CONFIG,
      }, 0.12);
    })) return false;
    if (selected.some(q => separation(p, q) < 12 || vansOverlap(p, p.yaw, SHUTTLE_CONFIG, {
      position: q,
      yaw: q.yaw,
      config: SHUTTLE_CONFIG,
    }, 0.12))) return false;
    return true;
  };

  // 1. Shuttle 1 — Parked pickup at Main Gate (>= 14 m from Main Gate van pickup and Red Bus).
  const gateSorted = [...pool].sort((a, b) => separation(a, gate) - separation(b, gate));
  const shuttle1 =
    gateSorted.find(p =>
      separation(p, gate) > 6 &&
      separation(p, busPos) >= 14 &&
      clearOfAll(p, { minExistingDist: 8, minGateVanDist: 14, minBusDist: 14 })
    ) ??
    gateSorted.find(p =>
      separation(p, gate) > 5 &&
      separation(p, busPos) >= 14 &&
      clearOfAll(p, { minExistingDist: 6, minGateVanDist: 14, minBusDist: 14 })
    );
  if (!shuttle1) throw new Error('No safe Main Gate spawn found for Electric Campus Shuttle 1.');
  selected.push({ ...shuttle1, role: 'pickup', hubId: 'main-gate' });

  // 2. Shuttle 2 — Autonomous circulating service on central campus loop.
  const serviceRoute = buildShuttleServiceRoute(map, queries);
  let shuttle2 = null;
  if (serviceRoute) {
    const startHub = serviceRoute.hubStops?.[0];
    const startS = startHub?.s ?? 0;
    for (let shift = 0; shift <= serviceRoute.length; shift += 8) {
      const sample = routeSample(serviceRoute, startS + shift);
      const p = { x: sample.point[0], z: sample.point[1], yaw: sample.yaw, role: 'service', routeId: serviceRoute.id, routeDistance: sample.s };
      if (shuttleSafe(p, queries) && clearOfAll(p, { minExistingDist: 10 })) {
        shuttle2 = p;
        break;
      }
    }
  }
  if (!shuttle2) {
    const fallback2 = gateSorted.find(p => clearOfAll(p, { minExistingDist: 10 }));
    if (!fallback2) throw new Error('No safe service spawn found for Electric Campus Shuttle 2.');
    shuttle2 = { ...fallback2, role: 'pickup', hubId: 'central-fallback' };
  }
  selected.push(shuttle2);

  // 3. Shuttle 3 — Parked pickup at Central Library (fallback: Administration -> IU Lake -> any clear road).
  let shuttle3 = null;
  for (const hub of [library, admin, lake, ...hubs].filter(Boolean)) {
    const sorted = [...pool].sort((a, b) => separation(a, hub) - separation(b, hub));
    const candidate = sorted.find(p => clearOfAll(p, { minExistingDist: 9 }));
    if (candidate) {
      shuttle3 = { ...candidate, role: 'pickup', hubId: hub.id ?? hub.name ?? null };
      break;
    }
  }
  if (!shuttle3) throw new Error('No safe Central Library / fallback spawn found for Electric Campus Shuttle 3.');
  selected.push(shuttle3);

  return { spawns: selected, serviceRoute };
}

export function createShuttleFleet(map, queries, existingVehicles = []) {
  const group = new Group();
  group.name = 'electric-campus-shuttle-fleet';
  const { spawns, serviceRoute } = findShuttleSpawns(map, queries, existingVehicles);
  const shuttles = spawns.map((spawn, i) => {
    const shuttle = new ElectricShuttle({ queries, spawn });
    shuttle.id = i;
    shuttle.group.name = `electricCampusShuttle-${i + 1}`;
    group.add(shuttle.group);
    return shuttle;
  });

  let loadPromise = null;
  const loadModels = ({ url, baseURL, gltfLoader, onLoad, onError } = {}) => {
    if (loadPromise) return loadPromise;
    loadPromise = loadShuttleTemplate({ url, baseURL, gltfLoader })
      .then(template => {
        for (const shuttle of shuttles) {
          shuttle.attachGlbModel(cloneShuttleModel(template));
        }
        onLoad?.({ count: shuttles.length, shuttles });
        return { status: 'loaded', count: shuttles.length };
      })
      .catch(error => {
        console.warn('Electric Campus Shuttle GLB unavailable; keeping placeholder rig:', error);
        onError?.(error);
        return { status: 'fallback', error };
      });
    return loadPromise;
  };

  return { shuttles, group, serviceRoute, loadModels, dispose() { shuttles.forEach(s => s.dispose()); } };
}
