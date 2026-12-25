import { CampusSideCharacters } from '../world/sideCharacters.js';
import { PlayerController } from '../player/controller.js';
import { CampusQueries } from '../navigation/campusQueries.js';
import { buildPedestrianGraph } from '../navigation/graph.js';
import { createVanFleet } from '../vehicle/fleet.js';
import { createShuttleFleet } from '../vehicle/shuttleFleet.js';
import { VehicleSession } from '../vehicle/session.js';
import { PedestrianSystem } from '../npc/pedestrians.js';
import { VanOccupants } from '../vehicle/occupants.js';
import { ImpactSystem } from './impacts.js';
import { DriverContinuation } from '../vehicle/driver.js';
import { DoubleDeckerBus } from '../vehicle/busModel.js';
import { AmbulanceController } from '../vehicle/ambulance.js';
import { MAIN_GATE_CONFIG } from '../world/mainGate.js';
import { MURAL_CENTER, MURAL_FRONT, MURAL_YAW, TOOL_TABLE_POS, EXCAVATOR_START_POS } from '../bongo/muralMission.js';
import { hornAudio } from '../audio/horn.js';

function makeObbObstacle(id, x, z, yaw, halfW, halfL, clearance = 0.42) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return {
    id,
    x,
    z,
    yaw,
    clearance,
    distanceFrom(px, pz) {
      const dx = px - x;
      const dz = pz - z;
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      return Math.hypot(Math.max(0, Math.abs(lx) - halfW), Math.max(0, Math.abs(lz) - halfL));
    },
  };
}

const TOOL_TABLE_YAW = Math.atan2(TOOL_TABLE_POS.faceX - TOOL_TABLE_POS.x, TOOL_TABLE_POS.faceZ - TOOL_TABLE_POS.z);
const MURAL_STRUCTURE_ORIGIN = {
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
};
const STATIC_CROWD_OBSTACLES = Object.freeze([
  makeObbObstacle('zero-point-mural', MURAL_STRUCTURE_ORIGIN.x, MURAL_STRUCTURE_ORIGIN.z, MURAL_YAW, 6.432, 4.382, 0.45),
  makeObbObstacle('mural-tool-table', TOOL_TABLE_POS.x, TOOL_TABLE_POS.z, TOOL_TABLE_YAW, TOOL_TABLE_POS.w * 0.5, TOOL_TABLE_POS.d * 0.5, 0.42),
]);
const DEFAULT_EXCAVATOR_OBSTACLE = makeObbObstacle('beco-excavator', EXCAVATOR_START_POS.x, EXCAVATOR_START_POS.z, EXCAVATOR_START_POS.yaw, 1.49, 2.225, 0.45);

/** All moving campus entities share this fixed-step, explicitly suspended simulation. */
export class CampusSimulation {
  constructor(mapData, collisionGroup, { renderCrowd = true, scenery = null, preparedData = null, characterType = 'student', touch = false, riggedPedestrians = false, riggedOptions = null } = {}) {
    this.map = mapData; this.suspended = false; this.yieldingForPedestrian = false; this.events = []; this.lastCollision = null;
    this.queries = new CampusQueries(mapData, { obstacles: scenery?.obstacles ?? [] });
    this.queries.preparedVehicleNetwork = preparedData?.vehicleNetwork;
    this.player = new PlayerController({ collisionGroup, sceneryCollisionGroup: scenery?.collisionGroup, mapData, characterType });
    const fleet = createVanFleet(mapData, this.queries);
    this.vans = fleet.vans; this.fleetGroup = fleet.group;
    this.bus = new DoubleDeckerBus({ queries: this.queries, spawn: { ...MAIN_GATE_CONFIG.busParking, y: 0 } });
    this.busGroup = this.bus.group;
    const shuttleFleet = createShuttleFleet(mapData, this.queries, [...this.vans, this.bus]);
    this.shuttles = shuttleFleet.shuttles;
    this.shuttleGroup = shuttleFleet.group;
    this.shuttleServiceRoute = shuttleFleet.serviceRoute;
    this._loadShuttleModels = shuttleFleet.loadModels;
    this.ambulance = new AmbulanceController(mapData, this.queries);
    this.ambulanceGroup = this.ambulance.group;
    this.sideCharacters = new CampusSideCharacters(this.queries);
    this.sideCharactersGroup = this.sideCharacters.group;
    const activeTraffic = () => [
      ...this.vans,
      ...this.shuttles,
      ...(this.bus && this.bus.occupied ? [this.bus] : []),
    ];
    this.driverController = new DriverContinuation(mapData, this.queries, this.vans, {
      allVehicles: activeTraffic,
    });
    this.shuttleDriver = new DriverContinuation(mapData, this.queries, this.shuttles, {
      customRoutes: this.shuttleServiceRoute ? [this.shuttleServiceRoute] : [],
      allVehicles: activeTraffic,
      hubPauseSeconds: 5.0,
      hubPauseCooldown: 25.0,
    });
    this.session = new VehicleSession(this.player, this.vans, this.queries, {
      onDepart: van => (van.isShuttle ? this.shuttleDriver : this.driverController).depart(van),
      bus: this.bus,
      shuttles: this.shuttles,
    });
    this.player.update(1 / 60); this.player.rig.pose = null; this.player.animate(0);
    this.graph = buildPedestrianGraph(mapData, this.queries, preparedData?.pedestrianGraph);
    const avoidList = [
      ...this.vans.map(v => ({ ...v.position, radius: 5 })),
      ...this.shuttles.map(s => ({ ...s.position, radius: 4 })),
      { ...this.bus.position, radius: 7 },
      { x: MAIN_GATE_CONFIG.exteriorSpawn.x, z: MAIN_GATE_CONFIG.exteriorSpawn.z, radius: 9 },
      { x: MURAL_CENTER.x, z: MURAL_CENTER.z, radius: 9 },
      { x: TOOL_TABLE_POS.x, z: TOOL_TABLE_POS.z, radius: 3.2 },
      { x: EXCAVATOR_START_POS.x, z: EXCAVATOR_START_POS.z, radius: 4.5 },
      ...this.sideCharacters.characters.map(c => ({ x: c.x, z: c.z, radius: 2.5 })),
    ];
    this._excavatorObstacle = DEFAULT_EXCAVATOR_OBSTACLE;
    const resolvedRiggedOptions = riggedPedestrians
      ? { touch, ...(riggedOptions ?? {}) }
      : riggedOptions;
    this.crowd = new PedestrianSystem(mapData, this.queries, this.graph, {
      count: 30,
      render: renderCrowd,
      avoid: avoidList,
      obstacles: [...STATIC_CROWD_OBSTACLES, this._excavatorObstacle],
      riggedOptions: resolvedRiggedOptions,
    });
    this.riggedCrowdGroup = this.crowd.riggedGroup;
    this.impacts = new ImpactSystem(this.crowd);
    this.occupants = new VanOccupants(this.vans, this.player, { render: renderCrowd, shuttles: this.shuttles });
    this.driverController.startServices?.();
    this.shuttleDriver.startServices?.();
  }
  setExcavatorObstacle(obs) {
    const prev = this._excavatorObstacle;
    if (obs && prev && Math.abs(prev.x - obs.x) < 0.05 && Math.abs(prev.z - obs.z) < 0.05 && Math.abs((prev.yaw ?? 0) - (obs.yaw ?? 0)) < 0.01) {
      return;
    }
    this._excavatorObstacle = obs
      ? makeObbObstacle('beco-excavator', obs.x, obs.z, obs.yaw ?? 0, obs.halfW ?? 1.49, obs.halfL ?? 2.225, 0.45)
      : DEFAULT_EXCAVATOR_OBSTACLE;
    this.crowd?.setObstacles?.([...STATIC_CROWD_OBSTACLES, this._excavatorObstacle]);
  }
  loadShuttleModels(options = {}) {
    return this._loadShuttleModels?.(options) ?? Promise.resolve({ status: 'skipped' });
  }
  setSuspended(suspended) { this.suspended = !!suspended; }
  get allVehicles() {
    const list = [...this.vans, ...this.shuttles];
    if (this.bus) list.push(this.bus);
    if (this.ambulance) list.push(this.ambulance);
    return list;
  }
  update(dt, input = {}, cameraYaw = 0) {
    if (this.suspended || !Number.isFinite(dt) || dt <= 0) return {};
    if (input.reset) { this.reset(); return { reset: true, changed: true, message: 'Back at Main Gate. Vans, 3 campus shuttles, and Red Bus ready.' }; }
    let event = {};
    if (input.interact) {
      event = this.session.interact(this.crowd.agents);
      if (event.changed) { input = {}; this.occupants.update(0, this.session); }
    }
    if (input.horn && this.session.driving) {
      hornAudio.honk(this.session.van.isBus);
      this.crowd.honkAt(this.session.van.position, this.session.van.yaw);
      event.horn = true;
    }
    const duration = Math.min(dt, .1), ticks = Math.ceil(duration * 60);
    for (let i = 0; i < ticks; i++) {
      const step = duration / ticks;
      this.impacts.update(step);
      this.crowd.update(step, this.allVehicles, { player: this.session.driving ? null : this.player });
      if (this.session.driving) {
        this.session.van.update(step, input, {
          pedestrians: this.crowd.agents,
          vans: this.allVehicles,
          onImpact: impact => this.impacts.handle(impact),
        });
      }
      if (this.bus && !(this.session.driving && this.session.van === this.bus)) {
        this.bus.update(step, {}, {
          pedestrians: this.crowd.agents,
          vans: this.vans,
          onImpact: impact => this.impacts.handle(impact),
        });
      }
      if (this.sideCharacters) this.sideCharacters.update(step);
      if (this.ambulance) {
        const ambEvent = this.ambulance.update(step, { crowd: this.crowd });
        if (ambEvent) this.events.push(ambEvent);
      }
      this.driverController.update(step, { pedestrians: this.crowd.agents, onImpact: impact => this.impacts.handle(impact), player: this.session.driving ? null : this.player });
      if (this.shuttleDriver) this.shuttleDriver.update(step, { pedestrians: this.crowd.agents, onImpact: impact => this.impacts.handle(impact), player: this.session.driving ? null : this.player });
      if (!this.session.driving) this.player.update(step, { ...input, jump: i === 0 && input.jump }, cameraYaw);
      const events = [...this.crowd.drainEvents(), ...this.impacts.drainEvents()];
      for (const reaction of events) {
        if (reaction.type === 'collision') {
          this.lastCollision = { npcId: reaction.npcId, time: this.impacts.time };
          if (reaction.npcId != null) {
            this.ambulance.dispatch(reaction.position, reaction.npcId);
            this.events.push({ type: 'ambulanceDispatched', npcId: reaction.npcId, position: reaction.position });
          }
        }
        this.events.push(reaction); if (this.events.length > 128) this.events.shift();
      }
    }
    if (this.ambulance) {
      hornAudio.updateSiren(this.ambulance.position, this.session.entity.position);
    }
    return event;
  }
  animate(dt) {
    if (this.suspended) return;
    if (!this.session.driving) this.player.animate(dt);
    for (const van of this.vans) van.syncVisuals(dt);
    for (const shuttle of this.shuttles) shuttle.syncVisuals(dt);
    if (this.bus) this.bus.syncVisuals(dt);
    if (this.ambulance) this.ambulance.syncVisuals(dt);
    this.occupants.update(dt, this.session); this.crowd.animate(dt);
  }
  reset(spawn = this.map.spawn) {
    this.driverController.reset();
    this.shuttleDriver?.reset();
    this.session.reset(spawn);
    if (this.bus) this.bus.reset();
    if (this.ambulance) this.ambulance.reset();
    this.crowd.resetActivity?.();
    this.crowd.clearAround(this.allVehicles, spawn ? [{ x: spawn.x, z: spawn.z, radius: 1.8 }] : []);
    this.impacts.reset();
    this.events.length = 0;
    this.lastCollision = null;
    this.driverController.startServices?.();
    this.shuttleDriver?.startServices?.();
    this.occupants.update(0, this.session);
    this.yieldingForPedestrian = false;
  }
  drainEvents() { return this.events.splice(0); }
  get van() { return this.session.driving ? this.session.van : this.session.nearestVan() ?? this.vans[0]; }
  get entity() { return this.session.entity; }
  dispose() {
    this.driverController.dispose();
    this.shuttleDriver?.dispose();
    this.occupants.dispose();
    this.player.dispose();
    for (const van of this.vans) van.dispose();
    for (const shuttle of this.shuttles ?? []) shuttle.dispose();
    if (this.bus) this.bus.dispose();
    if (this.ambulance) this.ambulance.dispose();
    this.crowd.dispose();
    if (this.riggedCrowdGroup) this.riggedCrowdGroup.clear();
    this.fleetGroup.clear();
    if (this.shuttleGroup) this.shuttleGroup.clear();
    if (this.busGroup) this.busGroup.clear();
    if (this.ambulanceGroup) this.ambulanceGroup.clear();
    if (this.sideCharacters) this.sideCharacters.dispose();
    if (this.sideCharactersGroup) this.sideCharactersGroup.clear();
  }
}
