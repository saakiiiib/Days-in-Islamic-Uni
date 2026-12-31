import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShellGeometry, createSidePanel, createCrossPane, createRoadWheel } from './bodyShell.js';
import { vansOverlap, overlapBound } from './contacts.js';
import { localToWorld, worldToLocal, rectangleFootprint } from '../navigation/campusQueries.js';
import { buildVehicleGraph, shortestVehiclePath } from './routes.js';
import { hornAudio } from '../audio/horn.js';
import { batchStaticGlb } from '../world/batchStaticGlb.js';

export const AMBULANCE_CONFIG = Object.freeze({
  maxSpeed: 11.0,            // ~40 km/h on narrow campus roads
  reverseSpeed: 4.5,
  acceleration: 2.8,
  braking: 8.5,
  wheelbase: 3.2,
  maxSteer: 0.46,
  wheelRadius: 0.44,
  halfWidth: 1.1,
  front: 2.3,
  rear: 2.7,
});

export const MEDICAL_CENTRE_BAY = Object.freeze({
  x: -206.0,
  y: 0.0,
  z: -172.0,
  yaw: -1.25,
});

/** Create side decal with Red Crescent & IU Medical Centre inscription */
function createAmbulanceDecal() {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Transparent canvas so lettering sits cleanly over the body & red waist stripe
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // White bold lettering aligned directly onto the red waist stripe band
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✚ AMBULANCE', canvas.width / 2, 42);

    // Crimson institutional line cleanly beneath the stripe on the white body
    ctx.font = 'bold 25px sans-serif';
    ctx.fillStyle = '#b71c1c';
    ctx.fillText('IU MEDICAL CENTRE · কুষ্টিয়া', canvas.width / 2, 102);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } catch {
    return null;
  }
}

/**
 * Builds the 3D model for the Islamic University Emergency Ambulance.
 */
export function createAmbulanceModel() {
  const group = new THREE.Group();
  group.name = 'islamic-university-ambulance';

  // Materials
  const whitePaint = new THREE.MeshStandardMaterial({
    color: 0xfcfcfc,
    roughness: 0.35,
    metalness: 0.15,
  });

  const redTrim = new THREE.MeshStandardMaterial({
    color: 0xd32f2f,
    roughness: 0.4,
  });

  const darkTrim = new THREE.MeshStandardMaterial({
    color: 0x1e2022,
    roughness: 0.85,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1b2832,
    roughness: 0.1,
    metalness: 0.8,
    transparent: true,
    opacity: 0.85,
  });

  const redBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xff1a1a,
    roughness: 0.14,
    metalness: 0.1,
    transparent: true,
    opacity: 0.88,
    emissive: 0xff0000,
    emissiveIntensity: 0.0,
  });

  const blueBeaconMat = new THREE.MeshStandardMaterial({
    color: 0x1a6eff,
    roughness: 0.14,
    metalness: 0.1,
    transparent: true,
    opacity: 0.88,
    emissive: 0x0044ff,
    emissiveIntensity: 0.0,
  });

  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xdedede, roughness: 0.3, metalness: 0.8 });

  const body = new THREE.Group();
  body.name = 'ambulance-body';
  group.add(body);

  // Hi-roof patient van (the Hiace-style body common for Bangladeshi ambulances).
  const W = 1.96, HALF = W / 2, R = AMBULANCE_CONFIG.wheelRadius;
  const FRONT_AXLE = -1.62, REAR_AXLE = 1.55;
  const amberMat = new THREE.MeshStandardMaterial({ color: 0xffa21a, roughness: 0.3 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff4d6, roughness: 0.15, metalness: 0.3 });
  const add = (geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    body.add(mesh);
    return mesh;
  };
  const box = (w, h, d, x, y, z, material) => add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), material);

  add(createShellGeometry({
    top: [[-2.4, 0.45], [-2.46, 0.72], [-2.42, 1.08], [-2.18, 1.26], [-1.5, 2.1], [-1.2, 2.3], [2.42, 2.3], [2.52, 2.16], [2.55, 0.5]],
    sill: 0.45, width: W, arches: [{ z: FRONT_AXLE, y: R, r: R + 0.09 }, { z: REAR_AXLE, y: R, r: R + 0.09 }],
  }), whitePaint);
  box(W - 0.3, 0.3, 4.5, 0, 0.55, 0.05, darkTrim); // floor pan closes the wheel wells

  // Glazing: windscreen, cab windows, patient-bay privacy windows, rear doors (merged into 1 draw call).
  const glassParts = [
    createCrossPane([-2.1, 1.36], [-1.54, 2.05], W - 0.2),
    createCrossPane([2.54, 1.42], [2.53, 1.98], W - 0.4),
  ];
  for (const sign of [-1, 1]) {
    const x = HALF + 0.006;
    glassParts.push(
      createSidePanel([[-1.93, 1.38], [-1.44, 1.98], [-0.72, 1.98], [-0.72, 1.38]], x, sign),
      createSidePanel([[-0.55, 1.44], [-0.55, 1.98], [0.55, 1.98], [0.55, 1.44]], x, sign),
      createSidePanel([[0.67, 1.44], [0.67, 1.98], [1.9, 1.98], [1.9, 1.44]], x, sign),
    );
    add(createSidePanel([[-2.34, 1.02], [-2.34, 1.2], [2.53, 1.2], [2.53, 1.02]], x, sign), redTrim);
    for (const z of [-0.64, 0.61]) box(0.01, 1.45, 0.018, sign * x, 1.28, z, darkTrim); // door seams
    for (const z of [-0.82, 0.42]) box(0.035, 0.04, 0.16, sign * (x + 0.008), 1.3, z, darkTrim); // handles
    box(0.16, 0.06, 0.06, sign * (HALF + 0.07), 1.34, -1.9, darkTrim);
    box(0.08, 0.3, 0.18, sign * (HALF + 0.17), 1.46, -1.9, darkTrim); // mirrors
    box(0.42, 0.17, 0.03, sign * 0.66, 0.92, -2.455, lampMat); // headlamps
    box(0.14, 0.17, 0.03, sign * 0.93, 0.92, -2.45, amberMat);
    box(0.14, 0.5, 0.03, sign * 0.86, 1.02, 2.555, redTrim); // tail lamps
  }
  box(0.02, 1.7, 0.012, 0, 1.3, 2.556, darkTrim); // rear door split
  box(0.78, 0.2, 0.03, 0, 0.78, -2.458, darkTrim); // grille
  box(W + 0.02, 0.24, 0.2, 0, 0.55, -2.36, darkTrim); // bumpers
  box(W + 0.02, 0.24, 0.2, 0, 0.55, 2.5, darkTrim);
  box(0.5, 0.14, 0.02, 0, 0.56, -2.47, lampMat); // number plate
  const nonIndexedGlass = glassParts.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    ni.deleteAttribute('uv');
    return ni;
  });
  const mergedGlass = mergeGeometries(nonIndexedGlass, false);
  for (const g of glassParts) g.dispose();
  for (const g of nonIndexedGlass) if (!glassParts.includes(g)) g.dispose();
  if (mergedGlass) add(mergedGlass, glassMat);

  // Side lettering (transparent decal aligned with the red waist stripe at y = 1.02..1.20)
  const decalTex = createAmbulanceDecal();
  if (decalTex) {
    const decalMat = new THREE.MeshStandardMaterial({
      map: decalTex,
      roughness: 0.35,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
    });
    const decalGeo = new THREE.PlaneGeometry(1.9, 0.44);
    for (const sign of [-1, 1]) {
      const decal = new THREE.Mesh(decalGeo, decalMat);
      decal.position.set(sign * (HALF + 0.012), 1.03, 0);
      decal.rotation.y = sign * Math.PI / 2;
      body.add(decal);
    }
  }

  // Roof lightbar: dark mounting rail, central siren speaker grille, translucent red/blue domes
  box(1.34, 0.06, 0.3, 0, 2.33, -0.95, darkTrim);
  box(0.24, 0.13, 0.24, 0, 2.425, -0.95, rimMat); // central speaker grille
  const redBeacon = add(new THREE.BoxGeometry(0.48, 0.14, 0.26).translate(-0.39, 2.43, -0.95), redBeaconMat);
  const blueBeacon = add(new THREE.BoxGeometry(0.48, 0.14, 0.26).translate(0.39, 2.43, -0.95), blueBeaconMat);

  const steering = new THREE.Group();
  steering.name = 'ambulance-steering';
  steering.position.set(0, 0, FRONT_AXLE);
  group.add(steering);

  batchStaticGlb(body, {
    mergeUntexturedSolid: true,
    solidMode: 'coarse',
    skipMesh: (m) => m === redBeacon || m === blueBeacon || Boolean(m.material?.map) || m.material === glassMat,
    prefix: 'ambulance-body-batch',
  });

  // Each front wheel turns about its own hub; the steering group only tracks the angle.
  const wheels = [], frontHubs = [];
  for (const [z, front] of [[FRONT_AXLE, true], [REAR_AXLE, false]]) for (const sign of [-1, 1]) {
    const hub = new THREE.Group();
    hub.position.set(sign * (HALF - 0.14), R, z);
    const wheel = createRoadWheel(R, 0.26, wheelMat, rimMat);
    batchStaticGlb(wheel, { mergeUntexturedSolid: true, solidMode: 'coarse', prefix: 'ambulance-wheel-batch' });
    hub.add(wheel);
    group.add(hub);
    wheels.push(wheel);
    if (front) frontHubs.push(hub);
  }

  return {
    group,
    body,
    steering,
    frontHubs,
    wheels,
    redBeacon,
    blueBeacon,
    dispose() {
      group.traverse(o => {
        o.geometry?.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(m => m.dispose());
          else o.material.dispose();
        }
      });
      group.clear();
    },
  };
}

/**
 * Autonomous Emergency Ambulance Controller.
 * Stationed at Islamic University Medical Centre.
 * Dispatches on critical injury, navigates along the road network, stabilizes victim, and returns.
 */
export class AmbulanceController {
  constructor(mapData, queries) {
    this.map = mapData;
    this.queries = queries;
    this.config = AMBULANCE_CONFIG;
    this.model = createAmbulanceModel();
    this.group = this.model.group;

    this.position = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.steering = 0;
    this.wheelAngle = 0;

    this.isAmbulance = true;
    this.id = 'iu-ambulance';
    this.name = 'IU Ambulance (অ্যাম্বুলেন্স)';
    this.state = 'idle'; // 'idle', 'dispatched', 'en_route', 'on_scene', 'treating', 'returning'

    this.target = null;
    this.path = [];
    this.stations = [0];
    this.pathLength = this.progress = 0;
    this.pathIndex = 0;
    this.treatmentTimer = 0;
    this.strobeTimer = 0;
    this.graph = buildVehicleGraph(mapData);
    this.maxDurability = 120;
    this.durability = this.maxDurability;
    this.impactStrength = 0;
    this.impactRoll = 0;
    this.impactAge = 0;

    this.spawn = { ...MEDICAL_CENTRE_BAY };
    this.reset();
  }

  reset() {
    this.position.set(this.spawn.x, this.queries ? this.queries.groundHeight(this.spawn.x, this.spawn.z) : 0, this.spawn.z);
    this.yaw = this.spawn.yaw;
    this.speed = this.steering = this.wheelAngle = 0;
    this.state = 'idle';
    this.target = null;
    this.path = [];
    this.stations = [0];
    this.pathLength = this.progress = 0;
    this.pathIndex = 0;
    this.treatmentTimer = 0;
    this.strobeTimer = 0;
    this.durability = this.maxDurability;
    this.impactStrength = this.impactRoll = this.impactAge = 0;
    this.setBeacons(false);
    hornAudio.stopSiren();
    this.syncVisuals(0);
  }

  setBeacons(active) {
    if (!this.model.redBeacon || !this.model.blueBeacon) return;
    if (!active) {
      this.model.redBeacon.material.emissiveIntensity = 0.0;
      this.model.blueBeacon.material.emissiveIntensity = 0.0;
    }
  }

  /**
   * Dispatches the ambulance to an accident location.
   */
  dispatch(targetPoint, npcId) {
    if (this.state === 'treating') return false; // Already attending patient

    this.target = { x: targetPoint.x, z: targetPoint.z, npcId };
    this.state = 'en_route';
    this.treatmentTimer = 0;

    this.buildRouteToTarget([targetPoint.x, targetPoint.z]);
    // Far-off victims: skip ahead along the road route so the ambulance arrives within seconds.
    if (this.pathLength > 75) {
      this.progress = this.pathLength - 55;
      const { point, yaw } = this.sampleRoute(this.progress);
      this.position.set(point[0], this.queries ? this.queries.groundHeight(...point) : 0, point[1]);
      this.yaw = yaw;
      this.speed = this.config.maxSpeed * 0.7;
    }

    // Activate siren and emergency beacons
    hornAudio.startSiren();
    return true;
  }

  /** Closest point on any mapped vehicle road edge, optionally restricted to some edges. */
  projectToRoad([x, z], allowed = null) {
    let best = null;
    for (const edge of this.graph.edges) {
      if (allowed && !allowed.has(edge.id)) continue;
      const a = this.graph.nodes[edge.a].point, b = this.graph.nodes[edge.b].point;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-8 ? THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / lenSq, 0, 1) : 0;
      const point = [a[0] + dx * t, a[1] + dz * t];
      const distance = Math.hypot(point[0] - x, point[1] - z);
      if (!best || distance < best.distance) best = { edge, point, distance };
    }
    return best;
  }

  /** Edge ids in the same connected road network as the given edge. */
  connectedEdges(edge) {
    const edges = new Set([edge.id]), stack = [edge.a, edge.b], seen = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (seen.has(node)) continue;
      seen.add(node);
      for (const id of this.graph.nodes[node].edges) {
        edges.add(id);
        stack.push(this.graph.edges[id].a, this.graph.edges[id].b);
      }
    }
    return edges;
  }

  /** Road-following polyline from the ambulance to the road point nearest the target. */
  buildRouteToTarget(targetCoords) {
    const here = [this.position.x, this.position.z];
    let points = [here, targetCoords];
    const start = this.graph?.edges?.length ? this.projectToRoad(here) : null;
    if (start) {
      const end = this.projectToRoad(targetCoords, this.connectedEdges(start.edge));
      points = [here, start.point];
      if (start.edge !== end.edge) {
        let best = null;
        for (const from of [start.edge.a, start.edge.b]) for (const to of [end.edge.a, end.edge.b]) {
          const route = shortestVehiclePath(this.graph, from, to);
          if (!route) continue;
          const a = this.graph.nodes[from].point, b = this.graph.nodes[to].point;
          const length = route.length + Math.hypot(a[0] - start.point[0], a[1] - start.point[1])
            + Math.hypot(b[0] - end.point[0], b[1] - end.point[1]);
          if (!best || length < best.length) best = { route, length };
        }
        if (best) points.push(...best.route.nodes.map(id => this.graph.nodes[id].point));
      }
      points.push(end.point);
    }
    this.path = [points[0]];
    this.stations = [0];
    for (const point of points.slice(1)) {
      const last = this.path.at(-1), step = Math.hypot(point[0] - last[0], point[1] - last[1]);
      if (step < 0.05) continue;
      this.path.push(point);
      this.stations.push(this.stations.at(-1) + step);
    }
    this.pathLength = this.stations.at(-1);
    this.pathIndex = 0;
    this.progress = 0;
  }

  sampleRoute(distanceAlong) {
    const last = this.path.length - 1;
    if (last < 1) return { point: this.path[0], yaw: this.yaw };
    const s = THREE.MathUtils.clamp(distanceAlong, 0, this.pathLength);
    let i = 0;
    while (i < last - 1 && this.stations[i + 1] <= s) i++;
    const a = this.path[i], b = this.path[i + 1];
    const t = (s - this.stations[i]) / (this.stations[i + 1] - this.stations[i]);
    return {
      point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
      yaw: Math.atan2(a[0] - b[0], a[1] - b[1]),
    };
  }

  /** Fastest speed that still lets the ambulance brake for bends and the stop ahead. */
  safeSpeed(cruise) {
    const { braking } = this.config;
    let limit = Math.min(cruise, Math.sqrt(2 * braking * Math.max(0, this.pathLength - this.progress)) + 1);
    for (let i = 1; i < this.path.length - 1; i++) {
      const ahead = this.stations[i] - this.progress;
      if (ahead < -1 || ahead > 25) continue;
      const before = this.sampleRoute(this.stations[i] - 0.1).yaw, after = this.sampleRoute(this.stations[i] + 0.1).yaw;
      const bend = Math.abs(Math.atan2(Math.sin(after - before), Math.cos(after - before)));
      const corner = bend > 0.7 ? 3 : bend > 0.3 ? 5 : cruise;
      limit = Math.min(limit, Math.sqrt(corner * corner + 2 * braking * Math.max(0, ahead)));
    }
    return limit;
  }

  update(dt, { crowd, traffic = [] } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return {};

    let event = null;
    const isEmergency = this.state === 'en_route' || this.state === 'returning';

    // Strobe lightbar flashing animation during emergency
    if (isEmergency) {
      this.strobeTimer += dt * 10;
      const flash = Math.sin(this.strobeTimer) > 0;
      if (this.model.redBeacon) this.model.redBeacon.material.emissiveIntensity = flash ? 1.4 : 0.1;
      if (this.model.blueBeacon) this.model.blueBeacon.material.emissiveIntensity = !flash ? 1.4 : 0.1;
    } else {
      this.setBeacons(false);
    }

    if (this.state === 'en_route') {
      // Emergency vehicle scatter ahead
      crowd?.honkAt?.(this.position, this.yaw, 20, Math.PI * 0.7);

      const reached = this.driveTowardsPath(dt, traffic);
      const distToVictim = this.target ? Math.hypot(this.position.x - this.target.x, this.position.z - this.target.z) : Infinity;

      if (distToVictim < 5.8 || reached) {
        // Arrived at accident scene
        this.state = 'treating';
        this.speed = 0;
        this.treatmentTimer = 2.4; // 2.4s medical stabilization
        hornAudio.stopSiren();
        event = { type: 'ambulanceArrived', npcId: this.target?.npcId };
      }
    } else if (this.state === 'treating') {
      this.speed = 0;
      hornAudio.stopSiren();
      this.treatmentTimer -= dt;
      if (this.treatmentTimer <= 0) {
        // Stabilize student
        if (this.target?.npcId != null) {
          crowd?.healStudent?.(this.target.npcId);
        }
        event = { type: 'patientStabilized', npcId: this.target?.npcId };

        // Return to Medical Centre
        this.state = 'returning';
        this.target = null;
        hornAudio.stopSiren();
        this.buildRouteToTarget([this.spawn.x, this.spawn.z]);
      }
    } else if (this.state === 'returning') {
      hornAudio.stopSiren();
      const reached = this.driveTowardsPath(dt, traffic);
      const distToBay = Math.hypot(this.position.x - this.spawn.x, this.position.z - this.spawn.z);
      if (distToBay < 2.5 || reached) {
        this.state = 'idle';
        this.speed = 0;
        this.yaw = this.spawn.yaw;
        hornAudio.stopSiren();
        event = { type: 'ambulanceReturned' };
      }
    }

    this.syncVisuals(dt);
    return event;
  }

  driveTowardsPath(dt, traffic = []) {
    if (!this.path?.length || this.progress >= this.pathLength - 0.05) return true;

    const cruise = this.state === 'en_route' ? this.config.maxSpeed : this.config.maxSpeed * 0.75;
    let limit = this.safeSpeed(cruise);
    if (traffic?.length) {
      const aheadDist = Math.min(this.pathLength, this.progress + Math.max(2.2, this.speed * 0.5));
      const { point: aheadPt, yaw: aheadYaw } = this.sampleRoute(aheadDist);
      const blocked = traffic.some((v) =>
        v && v !== this && v.position && v.config
        && Math.hypot(v.position.x - aheadPt[0], v.position.z - aheadPt[1]) < overlapBound(this.config, v.config)
        && vansOverlap({ x: aheadPt[0], z: aheadPt[1] }, aheadYaw, this.config, v, 0.15)
      );
      if (blocked) {
        this.yieldTimer = (this.yieldTimer ?? 0) + dt;
        // Yield smoothly to traffic; after 2.5s creep past so emergency dispatch never soft-locks.
        limit = this.yieldTimer < 2.5 ? 0 : Math.min(limit, 2.5);
      } else {
        this.yieldTimer = 0;
      }
    }
    this.speed = this.speed < limit
      ? Math.min(limit, this.speed + this.config.acceleration * dt)
      : Math.max(limit, this.speed - this.config.braking * dt);
    this.progress = Math.min(this.pathLength, this.progress + this.speed * dt);

    const { point, yaw } = this.sampleRoute(this.progress);
    // Turn the body smoothly through each bend while staying on the road line.
    const delta = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    const turn = delta * (1 - Math.exp(-8 * dt));
    this.yaw += turn;
    this.steering = THREE.MathUtils.clamp(delta, -this.config.maxSteer, this.config.maxSteer);

    this.position.set(point[0], this.queries ? this.queries.groundHeight(...point) : 0, point[1]);
    this.wheelAngle -= (this.speed * dt) / this.config.wheelRadius;

    return this.progress >= this.pathLength - 0.05;
  }

  get disabled() {
    return this.durability <= 0;
  }

  applyDamage(amount, { speed = 0, normal = { x: 0, z: 0 } } = {}) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.durability = Math.max(0, this.durability - amount);
    this.impactAge = 0;
    this.impactStrength = Math.min(0.2, Math.abs(speed) * 0.03);
    const local = worldToLocal(this.position.x + normal.x, this.position.z + normal.z, this.position, this.yaw);
    this.impactRoll = Math.sign(local[0]) * this.impactStrength * 0.5;
    if (this.disabled) {
      this.speed = 0;
      hornAudio.stopSiren();
    }
  }

  distanceFrom(x, z) {
    const [u, v] = worldToLocal(x, z, this.position, this.yaw);
    const cfg = this.config;
    return Math.hypot(Math.max(0, Math.abs(u) - cfg.halfWidth), Math.max(0, -cfg.front - v, v - cfg.rear));
  }

  get footprint() {
    return rectangleFootprint(this.position, this.yaw, this.config);
  }

  syncVisuals(dt) {
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0);

    this.impactAge += Math.max(0, Math.min(dt, 0.1));
    const rebound = Math.sin(this.impactAge * 20) * Math.exp(-this.impactAge * 4.5);
    if (this.model.body) {
      this.model.body.rotation.z = this.impactRoll * rebound;
      this.model.body.position.y = rebound * this.impactStrength * 0.3;
    }

    this.model.steering.rotation.y = this.steering;
    for (const hub of this.model.frontHubs) hub.rotation.y = this.steering;
    for (const wheel of this.model.wheels) {
      wheel.rotation.x = this.wheelAngle;
    }
  }

  createParkedCollider() {
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(this.config.halfWidth * 2, 2.4, this.config.front + this.config.rear),
      new THREE.MeshBasicMaterial()
    );
    mesh.position.set(0, 1.2, (-this.config.front + this.config.rear) / 2);
    group.add(mesh);
    group.position.copy(this.position);
    group.rotation.y = this.yaw;
    group.updateMatrixWorld(true);
    return group;
  }

  dispose() {
    this.setBeacons(false);
    hornAudio.stopSiren();
    this.model.dispose();
  }
}
