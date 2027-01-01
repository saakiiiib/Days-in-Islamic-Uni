import { CampusSideCharacters } from '../world/sideCharacters.js';
import { PlayerController } from '../player/controller.js';
import { CampusQueries } from '../navigation/campusQueries.js';
import { buildPedestrianGraph } from '../navigation/graph.js';
import { createParkedVehicle } from '../vehicle/parked.js';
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
import { hornAudio } from '../audio/horn.js';
import { deriveScooterPlacement } from '../vehicles/scooter/scooterConfig.js';
import { ScooterController, loadScooterModel as fetchScooterModel } from '../vehicles/scooter/scooterController.js';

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
    this.parkedVehicles = [];
    const gateObstacles = (scenery?.obstacles ?? []).filter(o => /^gate-/i.test(String(o?.id ?? o?.name ?? '')));
    const scooterSpawn = deriveScooterPlacement({
      mapData,
      queries: this.queries,
      gateConfig: MAIN_GATE_CONFIG,
      gateObstacles,
      avoidVehicles: [...this.vans, ...this.shuttles, this.bus].filter(Boolean),
    });
    this.scooter = new ScooterController({ queries: this.queries, spawn: scooterSpawn });
    this.scooterGroup = this.scooter.group;
    this._scooterLoadPromise = null;
    const activeTraffic = () => [
      ...this.parkedVehicles,
      ...this.vans,
      ...this.shuttles,
      ...(this.bus && this.bus.occupied ? [this.bus] : []),
      ...(this.scooter ? [this.scooter] : []),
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
      onDepart: van => {
        if (van.isScooter) return;
        (van.isShuttle ? this.shuttleDriver : this.driverController).depart(van);
      },
      bus: this.bus,
      shuttles: this.shuttles,
      scooter: this.scooter,
    });
    this.player.update(1 / 60); this.player.rig.pose = null; this.player.animate(0);
    this.graph = buildPedestrianGraph(mapData, this.queries, preparedData?.pedestrianGraph);
    const avoidList = [
      ...this.vans.map(v => ({ ...v.position, radius: 5 })),
      ...this.shuttles.map(s => ({ ...s.position, radius: 4 })),
      { ...this.bus.position, radius: 7 },
    ];
    const resolvedRiggedOptions = riggedPedestrians
      ? { touch, ...(riggedOptions ?? {}) }
      : riggedOptions;
    this.crowd = new PedestrianSystem(mapData, this.queries, this.graph, { count: 30, render: renderCrowd, avoid: avoidList, riggedOptions: resolvedRiggedOptions });
    this.riggedCrowdGroup = this.crowd.riggedGroup;
    this.impacts = new ImpactSystem(this.crowd);
    this.occupants = new VanOccupants(this.vans, this.player, { render: renderCrowd, shuttles: this.shuttles });
    this.driverController.startServices?.();
    this.shuttleDriver.startServices?.();
  }
  loadShuttleModels(options = {}) {
    return this._loadShuttleModels?.(options) ?? Promise.resolve({ status: 'skipped' });
  }
  loadScooterModel({ url, baseURL, gltfLoader, onLoad, onError } = {}) {
    if (!this.scooter) return Promise.resolve({ status: 'skipped' });
    if (this._scooterLoadPromise) return this._scooterLoadPromise;
    this._scooterLoadPromise = fetchScooterModel({ url, baseURL, gltfLoader })
      .then(model => {
        this.scooter.attachGlbModel(model);
        this.scooterGroup = this.scooter.group;
        onLoad?.({ scooter: this.scooter });
        return { status: 'loaded', scooter: this.scooter };
      })
      .catch(error => {
        console.warn('Suzuki Access 125 GLB unavailable; keeping placeholder rig:', error);
        onError?.(error);
        return { status: 'fallback', error };
      });
    return this._scooterLoadPromise;
  }
  /** Register a decorative parked vehicle so people and traffic cannot pass through it. */
  addParkedVehicle(spot, config) {
    const parked = createParkedVehicle(spot, config, this.queries.groundHeight(spot.x, spot.z));
    this.parkedVehicles.push(parked);
    this.session.parkedVehicles = this.parkedVehicles;
    this.session.refreshParkedCollision();
    return parked;
  }
  setSuspended(suspended) { this.suspended = !!suspended; }
  get allVehicles() {
    const list = [...this.vans, ...this.shuttles, ...this.parkedVehicles];
    if (this.bus) list.push(this.bus);
    if (this.scooter) list.push(this.scooter);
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
      this.impacts.update(step); this.crowd.update(step, this.allVehicles);
      if (this.session.driving) {
        if (this.session.van.isScooter) {
          this.session.van.update(step, input, {
            player: this.player,
            pedestrians: this.crowd.agents,
            vans: this.allVehicles,
            onDismountComplete: () => {
              this.session.finishScooterDismount();
              input = {};
              event = { ...event, changed: true, message: 'Stepped off Suzuki Access 125.' };
            },
          });
        } else {
          this.session.van.update(step, input, {
            pedestrians: this.crowd.agents,
            vans: this.allVehicles,
            onImpact: impact => this.impacts.handle(impact),
          });
        }
      }
      if (this.bus && !(this.session.driving && this.session.van === this.bus)) {
        this.bus.update(step, {}, {
          pedestrians: this.crowd.agents,
          vans: this.vans,
          onImpact: impact => this.impacts.handle(impact),
        });
      }
      if (this.sideCharacters) this.sideCharacters.update(step, this.session.entity?.position ?? null);
      if (this.ambulance) {
        const ambEvent = this.ambulance.update(step, { crowd: this.crowd, traffic: this.allVehicles });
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
  updateDistanceCulling(viewerPos = this.session.entity?.position) {
    if (!viewerPos || !Number.isFinite(viewerPos.x) || !Number.isFinite(viewerPos.z)) return;
    const countMeshes = (grp) => {
      if (!grp) return 0;
      const top = grp.children?.length ?? 0;
      let sig = top;
      for (let i = 0; i < top; i++) {
        const ch = grp.children[i];
        sig = (sig * 31 + (ch?.id ?? 0) + (ch?.children?.length ?? 0)) | 0;
      }
      if (grp._meshCountSig === sig && grp._cachedMeshCount !== undefined) return grp._cachedMeshCount;
      let n = 0;
      grp.traverse((o) => { if (o.isMesh) n++; });
      grp._meshCountSig = sig;
      grp._cachedMeshCount = n;
      return n;
    };
    const setVehicleShadows = (entity, bodyShadow, wheelShadow = bodyShadow) => {
      if (!entity?.group) return;
      const key = `${bodyShadow ? 1 : 0}:${wheelShadow ? 1 : 0}:${countMeshes(entity.group)}`;
      if (entity._shadowStateKey === key) return;
      entity._shadowStateKey = key;
      entity.group.traverse((obj) => {
        if (!obj.isMesh) return;
        if (obj.userData._baseCastShadow === undefined) obj.userData._baseCastShadow = Boolean(obj.castShadow);
        if (!obj.userData._baseCastShadow) return;
        const isWheel = Boolean(obj.userData.isVanWheel || /wheel|tire|rim/i.test(obj.name || obj.parent?.name || ''));
        obj.castShadow = isWheel ? wheelShadow : bodyShadow;
      });
    };
    const setDetailLod = (entity, showDetails, pattern) => {
      if (!entity?.group) return;
      const stateKey = `${showDetails ? 1 : 0}:${countMeshes(entity.group)}`;
      if (entity._detailLodState === stateKey) return;
      entity._detailLodState = stateKey;
      entity.group.traverse((obj) => {
        if (!obj.isMesh) return;
        const mName = (!Array.isArray(obj.material) && obj.material?.name) || '';
        if (pattern.test(obj.name || '') || pattern.test(mName)) obj.visible = showDetails;
      });
    };
    const SHUTTLE_LOD_DETAIL_RE = /SteeringWheel|Cockpit_DashCluster|Interior_DomeLights|Decal_FrontLogo|Decal_RearPlate|Mat_DashScreen|Mat_DomeLight|Mat_LogoFront|Mat_LicensePlate|Mat_AmberLight|Mat_HeadlightBulb|Mat_RedTaillight/i;
    const BUS_LOD_DETAIL_RE = /^(bus-interior-cabin|bus-amber-signals|bus-taillights|bus-destination-board|bus-license-plates)$/i;
    const cull = (entity, showDist, hideDist, shadowDist = 60, wheelShadowDist = 35, detailDist = 0, detailRe = null) => {
      if (!entity?.group) return;
      if (this.session.driving && this.session.van === entity) {
        entity.group.visible = true;
        setVehicleShadows(entity, true, true);
        if (detailRe) setDetailLod(entity, true, detailRe);
        return;
      }
      const d = Math.hypot(entity.position.x - viewerPos.x, entity.position.z - viewerPos.z);
      if (entity.group.visible && d > hideDist) entity.group.visible = false;
      else if (!entity.group.visible && d < showDist) entity.group.visible = true;
      if (entity.group.visible) {
        setVehicleShadows(entity, d < shadowDist, d < wheelShadowDist);
        if (detailRe) setDetailLod(entity, d < detailDist, detailRe);
      }
    };
    for (const van of this.vans) cull(van, 70, 84, 50, 30);
    for (const shuttle of this.shuttles) cull(shuttle, 95, 110, 60, 34, 24, SHUTTLE_LOD_DETAIL_RE);
    if (this.scooter) cull(this.scooter, 95, 110, 55, 45);
    if (this.bus) cull(this.bus, 155, 170, 90, 48, 38, BUS_LOD_DETAIL_RE);
    if (this.ambulance) cull(this.ambulance, 140, 155, 65, 36);
    this.sideCharacters?.update?.(0, viewerPos);
  }
  animate(dt) {
    if (this.suspended) return;
    if (!this.session.driving) this.player.animate(dt);
    this.updateDistanceCulling();
    for (const van of this.vans) if (van.group.visible) van.syncVisuals(dt);
    for (const shuttle of this.shuttles) if (shuttle.group.visible) shuttle.syncVisuals(dt);
    if (this.scooter && (this.scooter.group.visible || this.session.van === this.scooter)) {
      const ridingScooter = this.session.driving && this.session.van === this.scooter;
      this.scooter.syncVisuals(dt, ridingScooter ? this.player : null);
    }
    if (this.bus?.group.visible) this.bus.syncVisuals(dt);
    if (this.ambulance?.group.visible) this.ambulance.syncVisuals(dt);
    this.occupants.update(dt, this.session); this.crowd.animate(dt);
  }
  reset(spawn = this.map.spawn) {
    this.driverController.reset();
    this.shuttleDriver?.reset();
    this.session.reset(spawn);
    if (this.bus) this.bus.reset();
    if (this.ambulance) this.ambulance.reset();
    this.crowd.resetActivity?.();
    this.crowd.clearAround(this.allVehicles);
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
    if (this.scooter) this.scooter.dispose();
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
