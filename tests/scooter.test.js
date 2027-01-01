import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Box3, Group, MathUtils, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Capsule } from 'three/addons/math/Capsule.js';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { CampusQueries, worldToLocal } from '../src/navigation/campusQueries.js';
import { MAIN_GATE_CONFIG, buildMainGate } from '../src/world/mainGate.js';
import { buildScenery } from '../src/world/scenery.js';
import { planReferenceVegetation } from '../src/world/referenceVegetation.js';
import { createVanFleet } from '../src/vehicle/fleet.js';
import { findShuttleSpawns } from '../src/vehicle/shuttleFleet.js';
import { VehicleSession } from '../src/vehicle/session.js';
import { TravelCamera } from '../src/vehicle/camera.js';
import { resolveVanCapsule } from '../src/player/vanCollisions.js';
import { createStudent } from '../src/player/character.js';
import { buildSkinnedHujurHeroRig } from '../src/player/hujurHeroRig.js';
import {
  SCOOTER_CONFIG,
  SCOOTER_MODEL_RELATIVE_PATH,
  SCOOTER_STATES,
  deriveScooterPlacement,
  resolveScooterModelUrl,
} from '../src/vehicles/scooter/scooterConfig.js';
import {
  findDismountSpot,
  maxSteerAngleForSpeed,
  stepScooterPhysics,
} from '../src/vehicles/scooter/scooterPhysics.js';
import {
  applyScooterRiderPose,
  clearScooterRiderPose,
  inspectHeroBones,
} from '../src/vehicles/scooter/scooterPose.js';
import {
  ScooterController,
  bindScooterRig,
  createScooterPlaceholderModel,
} from '../src/vehicles/scooter/scooterController.js';

const scooterGlbBuf = readFileSync(new URL('../public/models/suzuki_access_125.glb', import.meta.url));
const heroGlbBuf = readFileSync(new URL('../public/assets/models/hujur-hero.glb', import.meta.url));
const mapData = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });

async function parseGlb(buf) {
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    return await new GLTFLoader().parseAsync(ab, '');
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

function makeFakePlayer(pos = { x: 0, y: 0, z: 0 }, yaw = 0) {
  const rig = createStudent();
  return {
    position: new Vector3(pos.x, pos.y, pos.z),
    velocity: new Vector3(),
    yaw,
    speed: 0,
    grounded: true,
    config: { radius: 0.32, height: 1.75 },
    group: rig.group,
    rig,
    setVanObstacles() {},
    setDynamicObstacles() {},
    teleport(next, nextYaw = this.yaw) {
      this.position.set(next.x, next.y ?? 0, next.z);
      this.yaw = nextYaw;
      this.velocity.set(0, 0, 0);
      this.speed = 0;
      this.group.position.copy(this.position);
      this.group.rotation.set(0, nextYaw, 0);
    },
    reset(spawn) { this.teleport(spawn, spawn.yaw ?? 0); },
  };
}

function makeOpenQueries({ blockedRect = null, blockedDisc = null, groundFn = () => 0 } = {}) {
  return {
    groundHeight: groundFn,
    onRoad: () => false,
    discClear(x, z, r = 0.32) {
      if (blockedDisc && blockedDisc(x, z, r)) return false;
      if (blockedRect && blockedRect(x - r, z - r, x + r, z + r)) return false;
      return true;
    },
    rectangleClear(pos, _yaw, dims = SCOOTER_CONFIG, margin = 0.035) {
      if (!blockedRect) return true;
      const hw = dims.halfWidth + margin;
      const f = (dims.front ?? dims.halfLength) + margin;
      const r = (dims.rear ?? dims.halfLength) + margin;
      return !blockedRect(pos.x - hw, pos.z - f, pos.x + hw, pos.z + r);
    },
    segmentClear(a, b, r = 0.32) {
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (!this.discClear(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r)) return false;
      }
      return true;
    },
  };
}

test('suzuki_access_125.glb matches size, md5, hierarchy, rest quaternions, and Y=0 tire contact', async () => {
  assert.equal(scooterGlbBuf.byteLength, 270880);
  const md5 = createHash('md5').update(scooterGlbBuf).digest('hex');
  assert.equal(md5, '91243b43450dc915783b81b97b034063');
  assert.equal(resolveScooterModelUrl('./'), `./${SCOOTER_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveScooterModelUrl('/Days-in-Islamic-Uni'), `/Days-in-Islamic-Uni/${SCOOTER_MODEL_RELATIVE_PATH}`);

  const gltf = await parseGlb(scooterGlbBuf);
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const rig = bindScooterRig(root);
  assert.ok(rig.bodyChassis);
  assert.ok(rig.steeringAssembly);
  assert.ok(rig.wheelFront);
  assert.ok(rig.wheelRear);

  // +22 deg rake on Steering_Assembly and -22 deg un-rake on Wheel_Front
  assert.ok(Math.abs(rig.steeringBaseQuat.x - Math.sin(MathUtils.degToRad(11))) < 1e-4);
  assert.ok(Math.abs(rig.frontWheelBaseQuat.x + Math.sin(MathUtils.degToRad(11))) < 1e-4);

  const frontOrigin = new Vector3();
  const rearOrigin = new Vector3();
  rig.wheelFront.getWorldPosition(frontOrigin);
  rig.wheelRear.getWorldPosition(rearOrigin);
  assert.ok(Math.abs(frontOrigin.y - 0.220) < 0.002);
  assert.ok(Math.abs(rearOrigin.y - 0.200) < 0.002);
  assert.ok(Math.abs((rearOrigin.z - frontOrigin.z) - 1.265) < 0.002);

  const fBox = new Box3().setFromObject(rig.wheelFront);
  const rBox = new Box3().setFromObject(rig.wheelRear);
  assert.ok(Math.abs(fBox.min.y) < 0.005, `front tire minY=${fBox.min.y}`);
  assert.ok(Math.abs(rBox.min.y) < 0.005, `rear tire minY=${rBox.min.y}`);
});

test('derived placement clears both gate arches, road polygon, Shuttle 1, and shuttle loop (Option A)', () => {
  const vegetation = planReferenceVegetation(mapData);
  const scenery = buildScenery(mapData, { vegetation });
  const gate = buildMainGate({ mapData });
  gate.setColliderProfile('bongo');
  const queries = new CampusQueries(mapData, { obstacles: [...scenery.obstacles, ...gate.obstacles] });
  const fleet = createVanFleet(mapData, queries);
  const { spawns: shSpawns, serviceRoute } = findShuttleSpawns(mapData, queries, [...fleet.vans]);

  const placement = deriveScooterPlacement({
    mapData,
    queries,
    gateConfig: MAIN_GATE_CONFIG,
    gateObstacles: gate.obstacles,
    avoidVehicles: [...fleet.vans, ...shSpawns.map(s => ({ position: s }))],
  });
  const [lx, lz] = worldToLocal(placement.x, placement.z, MAIN_GATE_CONFIG.position, MAIN_GATE_CONFIG.yaw);
  assert.ok(Math.abs(lz - (-7.10)) < 0.05, `expected lz ~ -7.10, got ${lz.toFixed(2)}`);
  assert.ok(Math.abs(lx - (-7.20)) < 0.15, `expected lx ~ -7.20, got ${lx.toFixed(2)}`);
  assert.equal(placement.y, 0);
  assert.equal(queries.onRoad(placement.x, placement.z), false);
  assert.equal(queries.rectangleClear(placement, placement.yaw, SCOOTER_CONFIG), true);

  // Clear of bongo vehicular arches [-6.37, -2.73] and [2.73, 6.37]
  const hx = SCOOTER_CONFIG.halfWidth;
  assert.ok(lx + hx < -6.37 || lx - hx > -2.73, `must clear left arch: lx=${lx}`);
  assert.ok(lx + hx < 2.73 || lx - hx > 6.37, `must clear right arch: lx=${lx}`);

  // Clear of Shuttle 1 spawn and shuttle service loop
  const dSh1 = Math.hypot(placement.x - shSpawns[0].x, placement.z - shSpawns[0].z);
  assert.ok(dSh1 >= 10, `expected generous shuttle clearance, got ${dSh1.toFixed(2)} m`);
  let dLoop = Infinity;
  for (const pt of serviceRoute.points) dLoop = Math.min(dLoop, Math.hypot(placement.x - pt[0], placement.z - pt[1]));
  assert.ok(dLoop >= 15, `expected generous loop clearance, got ${dLoop.toFixed(2)} m`);

  // Parked collider box matches spec hx=0.36, hy=0.59, hz=0.89, center=(0,0.59,0.024)
  const scooter = new ScooterController({ queries, spawn: placement });
  const col = scooter.createParkedCollider();
  const mesh = col.children[0];
  assert.ok(Math.abs(mesh.geometry.parameters.width - 0.72) < 1e-4);
  assert.ok(Math.abs(mesh.geometry.parameters.height - 1.18) < 1e-4);
  assert.ok(Math.abs(mesh.geometry.parameters.depth - 1.78) < 1e-4);
  assert.ok(Math.abs(mesh.position.y - 0.59) < 1e-4);
  assert.ok(Math.abs(mesh.position.z - 0.024) < 1e-4);

  // Capsule collision pushes player cleanly outside parked scooter box (upward from dead-center, horizontally from side)
  const cap = new Capsule(new Vector3(placement.x, 0.32, placement.z), new Vector3(placement.x, 1.43, placement.z), 0.32);
  resolveVanCapsule(cap, new Vector3(0, 0, 0), scooter);
  const disp3D = Math.hypot(cap.start.x - placement.x, cap.start.y - 0.32, cap.start.z - placement.z);
  assert.ok(disp3D > 0.3, `player must be pushed outside parked scooter, got ${disp3D.toFixed(3)}`);

  // Verify v4 fallback derivation also stays clear of v4 arches [-8.40, -4.20] and [4.20, 8.40]
  gate.setColliderProfile('v4');
  const v4Queries = new CampusQueries(mapData, { obstacles: [...scenery.obstacles, ...gate.obstacles] });
  const v4Place = deriveScooterPlacement({
    mapData,
    queries: v4Queries,
    gateConfig: MAIN_GATE_CONFIG,
    gateObstacles: gate.obstacles,
    avoidVehicles: [...fleet.vans, ...shSpawns.map(s => ({ position: s }))],
  });
  const [v4x] = worldToLocal(v4Place.x, v4Place.z, MAIN_GATE_CONFIG.position, MAIN_GATE_CONFIG.yaw);
  assert.ok(v4x + hx < -8.40 || v4x - hx > -4.20, `v4 must clear left arch: lx=${v4x}`);
  assert.ok(v4x + hx < 4.20 || v4x - hx > 8.40, `v4 must clear right arch: lx=${v4x}`);

  scooter.dispose();
  gate.dispose();
  scenery.dispose();
});

test('state machine transitions PARKED -> MOUNTING (0.28s) -> RIDING -> DISMOUNTING -> PARKED with 2.2m mount gate', () => {
  const queries = makeOpenQueries();
  const scooter = new ScooterController({ queries, spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  const player = makeFakePlayer({ x: 2.3, y: 0, z: 0 });
  const session = new VehicleSession(player, [], queries, { scooter });

  assert.equal(scooter.state, SCOOTER_STATES.PARKED);
  assert.equal(scooter.canMount(player), false, 'outside 2.2m rejected');
  assert.equal(session.interact().changed, false);

  player.teleport({ x: 2.1, y: 0, z: 0 });
  assert.equal(scooter.canMount(player), true, 'within 2.2m allowed');
  assert.match(session.hint, /Suzuki Access 125/);

  const mounted = session.interact();
  assert.equal(mounted.changed, true);
  assert.equal(scooter.state, SCOOTER_STATES.MOUNTING);

  // Mid-transition (< 0.28s) stays MOUNTING
  for (let i = 0; i < 10; i++) scooter.update(1 / 60, {}, { player });
  assert.equal(scooter.state, SCOOTER_STATES.MOUNTING);

  // Completing 0.28s enters RIDING
  for (let i = 0; i < 10; i++) scooter.update(1 / 60, {}, { player });
  assert.equal(scooter.state, SCOOTER_STATES.RIDING);

  // Dismount at speed 0 transitions DISMOUNTING -> PARKED on left (-0.85, 0)
  const dm = session.interact();
  assert.equal(dm.dismounting, true);
  assert.equal(scooter.state, SCOOTER_STATES.DISMOUNTING);
  let finished = null;
  for (let i = 0; i < 20; i++) {
    scooter.update(1 / 60, {}, { player, onDismountComplete: (e) => { finished = e; session.finishScooterDismount(); } });
  }
  assert.equal(scooter.state, SCOOTER_STATES.PARKED);
  assert.equal(session.driving, false);
  assert.equal(finished.exit.side, 'left');
  assert.ok(Math.abs(player.position.x - (-0.85)) < 0.01);
  assert.ok(Math.abs(player.position.z - 0) < 0.01);

  // Chase camera profile shrinks cleanly for scooter
  const cam = new TravelCamera({ fov: 60, position: new Vector3(), lookAt() {}, updateMatrixWorld() {} }, null);
  cam.setDriving(true);
  cam.reset({ x: 0, y: 0, z: 0, yaw: 0, isScooter: true });
  assert.equal(cam.distance, 4.6);

  scooter.dispose();
});

test('dismount enforces |v| <= 1.5 m/s speed gate and left/right/rear/blocked fallback', () => {
  const queries = makeOpenQueries();
  const scooter = new ScooterController({ queries, spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  const player = makeFakePlayer({ x: -1.0, y: 0, z: 0 });
  scooter.beginMount(player);
  for (let i = 0; i < 20; i++) scooter.update(1 / 60, {}, { player });
  assert.equal(scooter.state, SCOOTER_STATES.RIDING);

  scooter.speed = 1.6;
  const blockedFast = scooter.beginDismount(player);
  assert.equal(blockedFast.ok, false);
  assert.equal(blockedFast.reason, 'tooFast');
  assert.equal(scooter.state, SCOOTER_STATES.RIDING);

  scooter.speed = -1.7;
  const blockedRev = scooter.beginDismount(player);
  assert.equal(blockedRev.ok, false);
  assert.equal(blockedRev.reason, 'tooFast');

  // Exactly 1.5 m/s passes
  scooter.speed = 1.5;
  const okExact = scooter.beginDismount(player);
  assert.equal(okExact.ok, true);
  assert.equal(okExact.side, 'left');
  scooter.dispose();

  // Clear-side fallback order: left -> right -> rear -> null (stay RIDING)
  const leftBlocked = makeOpenQueries({ blockedDisc: (x) => x < -0.4 });
  assert.equal(findDismountSpot({ position: new Vector3(0, 0, 0), yaw: 0 }, { queries: leftBlocked }).side, 'right');

  const sidesBlocked = makeOpenQueries({ blockedDisc: (x) => Math.abs(x) > 0.4 });
  const rearSpot = findDismountSpot({ position: new Vector3(0, 0, 0), yaw: 0 }, { queries: sidesBlocked });
  assert.equal(rearSpot.side, 'rear');
  assert.ok(Math.abs(rearSpot.z - 1.25) < 0.01);

  const allBlocked = makeOpenQueries({ blockedDisc: (x, z) => Math.hypot(x, z) > 0.4 });
  assert.equal(findDismountSpot({ position: new Vector3(0, 0, 0), yaw: 0 }, { queries: allBlocked }), null);

  const trappedScooter = new ScooterController({ queries: allBlocked, spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  trappedScooter.state = SCOOTER_STATES.RIDING;
  trappedScooter.speed = 0;
  const stayed = trappedScooter.beginDismount(player);
  assert.equal(stayed.ok, false);
  assert.equal(stayed.reason, 'blocked');
  assert.equal(trappedScooter.state, SCOOTER_STATES.RIDING);
  trappedScooter.dispose();
});

test('steering clamp/taper, bicycle yaw, steering rake preservation, wheel spin, and visual lean clamp', () => {
  // Steering taper +-32 deg at rest -> +-10 deg at 11.5 m/s
  assert.ok(Math.abs(MathUtils.radToDeg(maxSteerAngleForSpeed(0)) - 32) < 1e-4);
  assert.ok(Math.abs(MathUtils.radToDeg(maxSteerAngleForSpeed(11.5)) - 10) < 1e-4);
  assert.ok(Math.abs(MathUtils.radToDeg(maxSteerAngleForSpeed(5.75)) - 21) < 1e-4);

  const queries = makeOpenQueries();
  const scooter = new ScooterController({ queries, spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  scooter.state = SCOOTER_STATES.RIDING;

  // Accelerate to top speed and verify cap 11.5 m/s
  for (let i = 0; i < 180; i++) stepScooterPhysics(scooter, { forward: true }, 1 / 60, { queries });
  assert.ok(Math.abs(scooter.speed - 11.5) < 0.05, `top speed ${scooter.speed}`);

  // Reverse cap -2.2 m/s after braking
  for (let i = 0; i < 120; i++) stepScooterPhysics(scooter, { brake: true }, 1 / 60, { queries });
  assert.equal(scooter.speed, 0);
  for (let i = 0; i < 120; i++) stepScooterPhysics(scooter, { back: true }, 1 / 60, { queries });
  assert.ok(Math.abs(scooter.speed - (-2.2)) < 0.05, `reverse speed ${scooter.speed}`);

  // Wheel spin matches distance/radius (front 0.220, rear 0.200) and Steering_Assembly preserves +22 deg rake
  scooter.reset({ x: 0, y: 0, z: 0, yaw: 0 });
  scooter.state = SCOOTER_STATES.RIDING;
  scooter.speed = 4.4;
  const distExpected = 4.4 * (1 / 60);
  const res = stepScooterPhysics(scooter, { forward: false, left: true }, 1 / 60, { queries });
  const frontMoved = -scooter.frontWheelAngle * 0.220;
  const rearMoved = -scooter.rearWheelAngle * 0.200;
  assert.ok(Math.abs(frontMoved - rearMoved) < 1e-6);
  assert.ok(Math.abs(frontMoved - distExpected) < 0.005);
  assert.ok(Math.abs(res.yawRate - (scooter.speed / 1.265) * Math.tan(scooter.steering)) < 1e-5);

  // Full lock lean stays clamped to +-14 deg and does not corrupt physics yaw
  scooter.speed = 11.5;
  scooter.steering = maxSteerAngleForSpeed(11.5);
  const yawBefore = scooter.yaw;
  const stepOut = stepScooterPhysics(scooter, { left: true }, 0.1, { queries });
  for (let i = 0; i < 60; i++) stepScooterPhysics(scooter, { forward: true, left: true }, 1 / 60, { queries });
  assert.ok(Math.abs(scooter.visualLean) <= MathUtils.degToRad(14) + 1e-5, `lean ${MathUtils.radToDeg(scooter.visualLean)}`);
  assert.ok(scooter.yaw > yawBefore && Number.isFinite(stepOut.yawRate));

  // Steering quaternion copy rest * Y preserves rake pitch X rotation, Wheel_Front preserves -22 deg un-rake
  scooter.steering = MathUtils.degToRad(20);
  scooter.frontWheelAngle = 1.2;
  scooter.syncVisuals(0, null);
  const steerLocalY = new Vector3(0, 1, 0).applyQuaternion(scooter.model.steeringAssembly.quaternion);
  const baseLocalY = new Vector3(0, 1, 0).applyQuaternion(scooter.model.steeringBaseQuat);
  assert.ok(steerLocalY.distanceTo(baseLocalY) < 1e-5, 'steering axis Y must stay aligned with +22 deg rake');
  const wheelLocalX = new Vector3(1, 0, 0).applyQuaternion(scooter.model.wheelFront.quaternion);
  const baseWheelX = new Vector3(1, 0, 0).applyQuaternion(scooter.model.frontWheelBaseQuat);
  assert.ok(wheelLocalX.distanceTo(baseWheelX) < 1e-5, 'front wheel axle X must stay preserved');

  // Ground following follows slope height
  const sloped = makeOpenQueries({ groundFn: (_x, z) => -z * 0.05 });
  const slopeScooter = new ScooterController({ queries: sloped, spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  slopeScooter.state = SCOOTER_STATES.RIDING;
  stepScooterPhysics(slopeScooter, { forward: true }, 0.05, { queries: sloped });
  assert.ok(slopeScooter.groundPitch > 0.01);

  scooter.dispose();
  slopeScooter.dispose();
});

test('riding collision slides tangentially along a wall instead of stopping dead or tunneling', () => {
  // Wall at x = -1.5 (blocked for minX < -1.5). Scooter starts at x=-0.9, z=0 facing NW (yaw = +0.55 rad).
  const wallQueries = makeOpenQueries({ blockedRect: (minX) => minX < -1.5 });
  const state = {
    position: new Vector3(-0.9, 0, 0),
    yaw: 0.55,
    speed: 6.0,
    steering: 0,
    frontWheelAngle: 0,
    rearWheelAngle: 0,
    groundPitch: 0,
    visualLean: 0,
  };
  let anySlide = false;
  for (let i = 0; i < 40; i++) {
    const out = stepScooterPhysics(state, { forward: true }, 1 / 60, { queries: wallQueries });
    if (out.slid) anySlide = true;
    assert.ok(state.position.x - SCOOTER_CONFIG.halfWidth >= -1.55, `must not tunnel wall: x=${state.position.x}`);
  }
  assert.equal(anySlide, true, 'expected tangential wall slide');
  assert.ok(state.position.z < -0.5, `expected forward slide along -Z wall, got z=${state.position.z}`);
});

test('hero bone measurement, 2-bone arm IK against steered grips, and missing-bone fallback', async () => {
  const heroGltf = await parseGlb(heroGlbBuf);
  const skinned = buildSkinnedHujurHeroRig(heroGltf);
  const report = inspectHeroBones(skinned.root, { log: false });

  assert.equal(report.hasArmIK, true);
  assert.equal(report.hasLegIK, true);
  assert.equal(report.missing.length, 0);
  assert.equal(report.names.upperArmL, 'UpperArm_L');
  assert.equal(report.names.forearmL, 'Forearm_L');
  assert.equal(report.names.handL, 'Hand_L');
  assert.equal(report.names.upperArmR, 'UpperArm_R');
  assert.equal(report.names.forearmR, 'Forearm_R');
  assert.equal(report.names.handR, 'Hand_R');
  assert.ok(Math.abs(report.lengths.upperArmL - 0.2916) < 0.01);
  assert.ok(Math.abs(report.lengths.forearmL - 0.2095) < 0.01);

  const playerGroup = new Group();
  skinned.root.rotation.y = Math.PI;
  playerGroup.add(skinned.root);
  const rig = {
    group: playerGroup,
    visual: skinned.root,
    isSkinnedHero: true,
    skinnedHero: skinned,
    body: skinned.torso,
    arms: [skinned.leftArmPivot, skinned.rightArmPivot],
    legs: [skinned.leftLegPivot, skinned.rightLegPivot],
    knees: [skinned.leftKneePivot, skinned.rightKneePivot],
    campusLegs: [skinned.leftHipPivotSeated, skinned.rightHipPivotSeated],
    setSeated: (flag) => skinned.setSeated(flag),
  };

  const model = createScooterPlaceholderModel();
  for (const steerDeg of [-32, 0, 32]) {
    const qSteer = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(steerDeg));
    model.steeringAssembly.quaternion.copy(model.steeringBaseQuat).multiply(qSteer);
    model.group.updateMatrixWorld(true);
    const gL = new Vector3(SCOOTER_CONFIG.gripLeftLocal.x, SCOOTER_CONFIG.gripLeftLocal.y, SCOOTER_CONFIG.gripLeftLocal.z);
    const gR = new Vector3(SCOOTER_CONFIG.gripRightLocal.x, SCOOTER_CONFIG.gripRightLocal.y, SCOOTER_CONFIG.gripRightLocal.z);
    model.steeringAssembly.localToWorld(gL);
    model.steeringAssembly.localToWorld(gR);

    const out = applyScooterRiderPose({
      rig,
      bodyTilt: model.bodyTilt,
      gripLeftWorld: gL,
      gripRightWorld: gR,
      blend: 1,
      steerAngle: MathUtils.degToRad(steerDeg),
      boneReport: report,
    });
    assert.equal(out.mode, 'hybrid-ik');
    const maxWristErr = steerDeg === 0 ? 0.05 : 0.10;
    assert.ok(out.leftErrorM < maxWristErr, `steer=${steerDeg} leftErr=${out.leftErrorM.toFixed(4)}m`);
    assert.ok(out.rightErrorM < maxWristErr, `steer=${steerDeg} rightErr=${out.rightErrorM.toFixed(4)}m`);
  }

  // Verify idempotence (repeated frames never drift torso bones)
  model.steeringAssembly.quaternion.copy(model.steeringBaseQuat);
  model.group.updateMatrixWorld(true);
  const g0L = new Vector3(SCOOTER_CONFIG.gripLeftLocal.x, SCOOTER_CONFIG.gripLeftLocal.y, SCOOTER_CONFIG.gripLeftLocal.z);
  const g0R = new Vector3(SCOOTER_CONFIG.gripRightLocal.x, SCOOTER_CONFIG.gripRightLocal.y, SCOOTER_CONFIG.gripRightLocal.z);
  model.steeringAssembly.localToWorld(g0L);
  model.steeringAssembly.localToWorld(g0R);
  applyScooterRiderPose({ rig, bodyTilt: model.bodyTilt, gripLeftWorld: g0L, gripRightWorld: g0R, steerAngle: 0, boneReport: report });
  const spineQ1 = report.bones.spine.quaternion.clone();
  applyScooterRiderPose({ rig, bodyTilt: model.bodyTilt, gripLeftWorld: g0L, gripRightWorld: g0R, steerAngle: 0, boneReport: report });
  assert.ok(spineQ1.angleTo(report.bones.spine.quaternion) < 1e-6, 'repeated frames must not drift Spine');

  // Missing-bone rig falls back cleanly to static seated pose with warning
  const brokenRoot = new Group();
  const brokenReport = inspectHeroBones(brokenRoot, { log: false });
  assert.equal(brokenReport.hasArmIK, false);
  assert.ok(brokenReport.missing.includes('handL'));
  const fallbackOut = applyScooterRiderPose({
    rig: { ...rig, skinnedHero: { ...skinned, root: brokenRoot } },
    bodyTilt: model.bodyTilt,
    gripLeftWorld: new Vector3(-0.25, 0.94, -0.34),
    gripRightWorld: new Vector3(0.25, 0.94, -0.34),
    boneReport: brokenReport,
  });
  assert.equal(fallbackOut.mode, 'static-fallback');

  clearScooterRiderPose(rig);
  model.dispose();
  skinned.dispose();
});
