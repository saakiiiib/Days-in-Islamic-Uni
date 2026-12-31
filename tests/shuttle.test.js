import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3, Mesh, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Capsule } from 'three/addons/math/Capsule.js';
import { buildMapData, parseOsm } from '../src/map/index.js';
import { CampusQueries, localToWorld } from '../src/navigation/campusQueries.js';
import { VAN_CONFIG } from '../src/vehicle/controller.js';
import { createVanFleet } from '../src/vehicle/fleet.js';
import { DoubleDeckerBus } from '../src/vehicle/busModel.js';
import { DriverContinuation } from '../src/vehicle/driver.js';
import { VehicleSession } from '../src/vehicle/session.js';
import { VanOccupants } from '../src/vehicle/occupants.js';
import { vansOverlap } from '../src/vehicle/contacts.js';
import { routeSample, sweptRouteClear } from '../src/vehicle/routes.js';
import { resolveVanCapsule } from '../src/player/vanCollisions.js';
import { createStudent } from '../src/player/character.js';
import { MAIN_GATE_CONFIG } from '../src/world/mainGate.js';
import { Minimap } from '../src/ui/minimap.js';
import {
  SHUTTLE_MODEL_RELATIVE_PATH,
  SHUTTLE_CONFIG,
  SHUTTLE_SEAT_NAMES,
  resolveShuttleModelUrl,
  cloneShuttleModel,
  applyShuttleShadowFlags,
} from '../src/vehicle/shuttleModel.js';
import {
  ElectricShuttle,
  buildShuttleServiceRoute,
  createShuttleFleet,
} from '../src/vehicle/shuttleFleet.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));
const queries = new CampusQueries(map);
const glbBuffer = readFileSync(new URL('../public/models/electric_campus_shuttle.glb', import.meta.url));

async function parseRealShuttleGlb() {
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  // Node has no DOM image decoder; stub createImageBitmap so GLTFLoader parses every node, mesh, material, and transform.
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader();
    const arrayBuffer = glbBuffer.buffer.slice(glbBuffer.byteOffset, glbBuffer.byteOffset + glbBuffer.byteLength);
    return await loader.parseAsync(arrayBuffer, '');
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

function makeFakePlayer(pos = { x: 260, y: 0, z: -60 }, yaw = 0) {
  const rig = createStudent();
  return {
    position: new Vector3(pos.x, pos.y, pos.z),
    velocity: new Vector3(),
    yaw,
    speed: 0,
    grounded: true,
    config: { radius: 0.34, height: 1.75 },
    group: rig.group,
    rig,
    dismount: null,
    setVanObstacles() {},
    setDynamicObstacles() {},
    beginDismount(info) { this.dismount = info; this.position.set(info.position.x, info.position.y, info.position.z); },
    reset(spawn) {
      this.dismount = null;
      this.position.set(spawn.x, spawn.y ?? 0, spawn.z);
      this.velocity.set(0, 0, 0);
      this.speed = 0;
      this.grounded = true;
    },
  };
}

test('SHUTTLE_CONFIG matches spec and VAN_CONFIG remains untouched', () => {
  assert.equal(SHUTTLE_CONFIG.halfWidth, 0.78);
  assert.equal(SHUTTLE_CONFIG.halfLength, 2.34);
  assert.equal(SHUTTLE_CONFIG.front, 2.34);
  assert.equal(SHUTTLE_CONFIG.rear, 2.34);
  assert.equal(SHUTTLE_CONFIG.height, 2.05);
  assert.equal(SHUTTLE_CONFIG.wheelRadius, 0.295);
  assert.equal(SHUTTLE_CONFIG.wheelbase, 2.60);
  assert.equal(SHUTTLE_CONFIG.maxSpeed, 6.9);
  assert.equal(SHUTTLE_CONFIG.reverseSpeed, 2.0);

  assert.equal(VAN_CONFIG.maxSpeed, 4.5);
  assert.equal(VAN_CONFIG.reverseSpeed, 1.5);
  assert.equal(VAN_CONFIG.halfWidth, 0.82);
  assert.equal(VAN_CONFIG.wheelRadius, 0.4);
});

test('resolveShuttleModelUrl handles local Vite dev and GitHub Pages BASE_URL subpaths', () => {
  assert.equal(resolveShuttleModelUrl('./'), `./${SHUTTLE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveShuttleModelUrl('/'), `/${SHUTTLE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveShuttleModelUrl('/Days-in-Islamic-Uni'), `/Days-in-Islamic-Uni/${SHUTTLE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveShuttleModelUrl('/Days-in-Islamic-Uni/'), `/Days-in-Islamic-Uni/${SHUTTLE_MODEL_RELATIVE_PATH}`);
});

test('real electric_campus_shuttle.glb parses all rigged nodes, shadows, seats, and shared-geometry cloning', async () => {
  const gltf = await parseRealShuttleGlb();
  assert.ok(gltf.scene);
  applyShuttleShadowFlags(gltf.scene);

  const a = cloneShuttleModel(gltf.scene);
  const b = cloneShuttleModel(gltf.scene);

  // Required steering, wheel, steering wheel, and 11 seat anchors
  for (const key of ['steerFL', 'steerFR', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR', 'steeringWheelPivot']) {
    assert.ok(a[key], `Missing rig node: ${key}`);
    assert.ok(b[key], `Missing rig node in clone: ${key}`);
  }
  assert.equal(SHUTTLE_SEAT_NAMES.length, 11);
  for (const seatName of SHUTTLE_SEAT_NAMES) {
    assert.ok(a.seats[seatName], `Missing seat anchor: ${seatName}`);
  }

  // Shadow flags: skip castShadow on Glass_Windshield and Decal_*, cast+receive on opaque meshes
  let glassCount = 0;
  let decalCount = 0;
  let opaqueCount = 0;
  a.visual.traverse(obj => {
    if (!obj.isMesh) return;
    assert.equal(obj.receiveShadow, true, `${obj.name} should receive shadows`);
    if (obj.name.startsWith('Glass_Windshield')) {
      glassCount++;
      assert.equal(obj.castShadow, false, `${obj.name} must not cast shadows`);
    } else if (obj.name.startsWith('Decal_')) {
      decalCount++;
      assert.equal(obj.castShadow, false, `${obj.name} must not cast shadows`);
    } else if (/^(Interior_DomeLights|Cockpit_DashCluster|SteeringWheel)|AmberLight|HeadlightBulb|RedTaillight/i.test(`${obj.name} ${obj.material?.name || ''}`)) {
      assert.equal(obj.castShadow, false, `${obj.name} interior/emissive detail must not cast shadows`);
    } else {
      opaqueCount++;
      assert.equal(obj.castShadow, true, `${obj.name} should cast shadows`);
    }
  });
  assert.ok(glassCount >= 1, 'Expected Glass_Windshield mesh');
  assert.ok(decalCount >= 1, 'Expected Decal_* meshes');
  assert.ok(opaqueCount >= 5, 'Expected opaque body + 4 wheel shadow-casting meshes');

  // Clones share geometries and materials before damage tinting
  const meshesA = [];
  const meshesB = [];
  a.visual.traverse(o => { if (o.isMesh) meshesA.push(o); });
  b.visual.traverse(o => { if (o.isMesh) meshesB.push(o); });
  assert.equal(meshesA.length, meshesB.length);
  for (let i = 0; i < meshesA.length; i++) {
    assert.equal(meshesA[i].geometry, meshesB[i].geometry, 'Clones must share geometries');
    assert.equal(meshesA[i].material, meshesB[i].material, 'Undamaged clones must share materials');
  }

  // Lazy copy-on-write isolation when damaged: tinting clone A must not alter clone B
  const sampleIdx = meshesA.findIndex(m => !Array.isArray(m.material) && m.material?.color && m.material.color.r > 0.2);
  assert.ok(sampleIdx >= 0);
  const colorBefore = meshesB[sampleIdx].material.color.clone();
  a.applyDamageTint(0.6);
  assert.notEqual(meshesA[sampleIdx].material, meshesB[sampleIdx].material, 'Damaged clone should isolate materials');
  assert.ok(Math.abs(meshesB[sampleIdx].material.color.r - colorBefore.r) < 1e-6);
  assert.ok(meshesA[sampleIdx].material.color.r < colorBefore.r);

  // Dimensions match SHUTTLE_CONFIG closely
  a.group.updateMatrixWorld(true);
  const bounds = new Box3().setFromObject(a.visual);
  const size = bounds.getSize(new Vector3());
  assert.ok(Math.abs(size.y - SHUTTLE_CONFIG.height) < 0.08, `height ${size.y}`);
  assert.ok(Math.abs(size.z - SHUTTLE_CONFIG.halfLength * 2) < 0.08, `length ${size.z}`);

  // Rear bench faces 180° relative to vehicle forward
  const rearQuat = new Quaternion();
  a.seats.Seat_Rear_C.getWorldQuaternion(rearQuat);
  const rearForward = new Vector3(0, 0, -1).applyQuaternion(rearQuat);
  assert.ok(rearForward.z > 0.99, `Seat_Rear_C should face +Z (rear), got ${rearForward.z}`);

  // Verify SteeringWheel_Pivot tilt base quaternion matches exported -34° X tilt
  const baseTiltDeg = Math.abs(2 * Math.atan2(a.steeringWheelBaseQuat.x, a.steeringWheelBaseQuat.w) * 180 / Math.PI);
  assert.ok(baseTiltDeg > 33 && baseTiltDeg < 35, `Expected ~34° tilt, got ${baseTiltDeg}`);

  // Swapping placeholder -> GLB via ElectricShuttle.attachGlbModel works cleanly
  const flatQueries = { groundHeight: () => 0, rectangleClear: () => true, segmentClear: () => true };
  const shuttle = new ElectricShuttle({ queries: flatQueries, spawn: { x: 0, z: 0, yaw: 0 } });
  const parent = new Group();
  parent.add(shuttle.group);
  assert.equal(shuttle.model.isPlaceholder, true);
  shuttle.attachGlbModel(a);
  assert.equal(shuttle.model.isPlaceholder, false);
  assert.equal(parent.children.length, 1);
  assert.equal(parent.children[0], shuttle.group);

  // Driving/steering animates Steer_FL/FR, Wheel_*, and SteeringWheel_Pivot around local Z while preserving tilt
  shuttle.occupied = true;
  const distStart = shuttle.position.clone();
  for (let i = 0; i < 60; i++) shuttle.update(1 / 60, { forward: true, left: true });
  shuttle.syncVisuals(1 / 60);
  const moved = shuttle.position.distanceTo(distStart);
  assert.ok(moved > 0.5);
  assert.equal(shuttle.model.steerFL.rotation.y, shuttle.steering);
  assert.equal(shuttle.model.steerFR.rotation.y, shuttle.steering);
  assert.ok(shuttle.steering > 0.1);
  for (const w of shuttle.model.wheels) {
    assert.ok(Math.abs(w.rotation.x - shuttle.wheelAngle) < 1e-6);
  }
  assert.ok(Math.abs(shuttle.wheelAngle + moved / SHUTTLE_CONFIG.wheelRadius) < 0.08);
  const relQuat = shuttle.model.steeringWheelBaseQuat.clone().invert().multiply(shuttle.model.steeringWheelPivot.quaternion);
  assert.ok(Math.abs(relQuat.x) < 1e-5 && Math.abs(relQuat.y) < 1e-5 && Math.abs(relQuat.z) > 0.1, 'Spin must be pure local Z around tilted column');

  shuttle.dispose();
  b.dispose();
});

test('3-shuttle fleet spawns clear on real campus map with >= 14m Main Gate separation and r >= 6.2m loop', () => {
  const vanFleet = createVanFleet(map, queries);
  const bus = new DoubleDeckerBus({ queries, spawn: { ...MAIN_GATE_CONFIG.busParking, y: 0 } });
  const existing = [...vanFleet.vans, bus];
  const fleet = createShuttleFleet(map, queries, existing);
  const routeInfo = buildShuttleServiceRoute(map, queries);

  try {
    assert.equal(fleet.shuttles.length, 3);
    assert.equal(vanFleet.vans.length, 8, 'Existing 8 three-wheel vans must remain intact');

    const [s1, s2, s3] = fleet.shuttles;
    assert.equal(s1.role, 'pickup');
    assert.equal(s2.role, 'service');
    assert.equal(s3.role, 'pickup');
    assert.ok(fleet.shuttles.every(s => s.isShuttle && s.durability === 100));

    // Shuttle 1 separation from Main Gate van 0 and Red Bus
    const dGateVan = Math.hypot(s1.position.x - vanFleet.vans[0].position.x, s1.position.z - vanFleet.vans[0].position.z);
    const dBus = Math.hypot(s1.position.x - bus.position.x, s1.position.z - bus.position.z);
    assert.ok(dGateVan >= 14, `Shuttle 1 should be >= 14m from gate van, got ${dGateVan.toFixed(2)}m`);
    assert.ok(dBus >= 14, `Shuttle 1 should be >= 14m from Red Bus, got ${dBus.toFixed(2)}m`);

    // Service loop radius >= 6.2m and swept clear for SHUTTLE_CONFIG
    assert.ok(fleet.serviceRoute, 'Shuttle 2 must have a service route');
    assert.ok(fleet.serviceRoute.radius >= 6.2, `Route radius ${fleet.serviceRoute.radius}`);
    assert.ok(sweptRouteClear(fleet.serviceRoute, queries, SHUTTLE_CONFIG));
    assert.ok(routeInfo.hubStops?.length >= 1, 'Expected hubStops for shuttle dwell pauses');

    // No building, van, bus, or shuttle-shuttle overlap
    for (const shuttle of fleet.shuttles) {
      assert.ok(queries.rectangleClear(shuttle.position, shuttle.yaw, SHUTTLE_CONFIG), `Shuttle ${shuttle.id} footprint blocked`);
      for (const other of existing) {
        assert.equal(vansOverlap(shuttle.position, shuttle.yaw, SHUTTLE_CONFIG, other), false,
          `Shuttle ${shuttle.id} overlaps existing vehicle`);
      }
      for (const other of fleet.shuttles) {
        if (other === shuttle) continue;
        assert.equal(vansOverlap(shuttle.position, shuttle.yaw, SHUTTLE_CONFIG, other), false,
          `Shuttle ${shuttle.id} overlaps shuttle ${other.id}`);
      }
    }

    console.log('[shuttle-fleet-info]', JSON.stringify({
      spawns: fleet.shuttles.map(s => ({
        id: s.id, role: s.role, hubId: s.pickupHubId,
        x: +s.position.x.toFixed(2), z: +s.position.z.toFixed(2), yaw: +s.yaw.toFixed(2),
      })),
      dGateVan: +dGateVan.toFixed(2),
      dBus: +dBus.toFixed(2),
      serviceRoute: {
        id: fleet.serviceRoute.id,
        fallback: !!fleet.serviceRoute.fallback,
        radius: +fleet.serviceRoute.radius.toFixed(2),
        length: +fleet.serviceRoute.length.toFixed(1),
        hubStops: fleet.serviceRoute.hubStops?.map(h => ({ hubId: h.hubId, s: +h.s.toFixed(1), distance: +h.distance.toFixed(1) })),
      },
    }));
  } finally {
    fleet.dispose();
    vanFleet.vans.forEach(v => v.dispose());
    bus.dispose();
  }
});

test('ElectricShuttle physics caps, damage, oriented collision, VehicleSession boarding/dismount/reset, occupants, and hub pause', () => {
  const flatQueries = {
    groundHeight: () => 0,
    rectangleClear: () => true,
    segmentClear: () => true,
  };
  const shuttle = new ElectricShuttle({ queries: flatQueries, spawn: { x: 0, z: 0, yaw: 0 } });
  const shuttle2 = new ElectricShuttle({ queries: flatQueries, spawn: { x: 20, z: 0, yaw: 0 } });
  shuttle2.id = 1;
  const shuttle3 = new ElectricShuttle({ queries: flatQueries, spawn: { x: 40, z: 0, yaw: 0 } });
  shuttle3.id = 2;

  // Forward speed cap <= 6.9 m/s (even with sprint held)
  shuttle.occupied = true;
  for (let i = 0; i < 600; i++) shuttle.update(1 / 60, { forward: true, sprint: true });
  assert.ok(shuttle.speed > 6 && shuttle.speed <= 6.9 + 1e-6, `Forward cap violated: ${shuttle.speed}`);

  // Brake to stop
  for (let i = 0; i < 180; i++) shuttle.update(1 / 60, { brake: true });
  assert.equal(shuttle.speed, 0);

  // Reverse cap <= 2.0 m/s
  for (let i = 0; i < 360; i++) shuttle.update(1 / 60, { back: true });
  assert.ok(shuttle.speed < -1.6 && shuttle.speed >= -2.0 - 1e-6, `Reverse cap violated: ${shuttle.speed}`);

  shuttle.reset();
  assert.equal(shuttle.speed, 0);
  assert.equal(shuttle.durability, 100);

  // Oriented octree box collision matches SHUTTLE_CONFIG (halfWidth 0.78, halfLength 2.34, height 2.05)
  const cap = new Capsule(new Vector3(0.95, 0.35, 0), new Vector3(0.95, 1.35, 0), 0.34);
  const vel = new Vector3(-2, 0, 0);
  resolveVanCapsule(cap, vel, shuttle);
  assert.ok(cap.start.x >= 0.78 + 0.34 - 1e-4, `Capsule should be pushed outside halfWidth + radius (1.12), got ${cap.start.x}`);

  // VehicleSession boarding thresholds, prompt, Seat_Front_L player seating, RHD driver, jump-off, and R reset
  const player = makeFakePlayer({ x: -1.65, y: 0, z: -1.12 }, 0);
  const session = new VehicleSession(player, [], flatQueries, { shuttles: [shuttle, shuttle2, shuttle3] });
  assert.equal(session.canEnter(shuttle), true);
  assert.equal(session.hint, 'Press E to board Electric Campus Shuttle');

  // Out of enterDist (3.6m)
  player.position.set(-4.5, 0, 0);
  assert.equal(session.canEnter(shuttle), false);
  // Out of heightDiff (0.9m)
  player.position.set(-1.65, 1.1, -1.12);
  assert.equal(session.canEnter(shuttle), false);
  // Back in range and enter
  player.position.set(-1.65, 0, -1.12);
  const enterRes = session.interact();
  assert.equal(enterRes.changed, true);
  assert.equal(session.driving, true);
  assert.equal(session.entity.isShuttle, true);
  assert.equal(session.hint, 'Press E to step off Electric Campus Shuttle');

  // Occupants seat visible RHD driver at Seat_Driver_RHD and player at Seat_Front_L
  const occupants = new VanOccupants([], player, { render: true, shuttles: [shuttle, shuttle2, shuttle3] });
  occupants.update(1 / 60, session);
  const [drvX, drvZ] = localToWorld(0.34, -1.12, shuttle.position, shuttle.yaw);
  const [plyX, plyZ] = localToWorld(-0.34, -1.12, shuttle.position, shuttle.yaw);
  assert.ok(Math.hypot(occupants.shuttleDrivers[0].group.position.x - drvX, occupants.shuttleDrivers[0].group.position.z - drvZ) < 1e-4);
  assert.ok(Math.hypot(player.group.position.x - plyX, player.group.position.z - plyZ) < 1e-4);
  assert.equal(occupants.shuttleDrivers.length, 3);

  // Moving jump-off preserves momentum & damage/disable works
  shuttle.speed = 5.0;
  assert.match(session.hint, /jump off/i);
  const exitRes = session.interact();
  assert.equal(exitRes.changed, true);
  assert.equal(session.driving, false);
  assert.ok(Math.abs(player.dismount.speed - 5.0) < 1e-6);

  shuttle.applyDamage(120, { speed: 9 });
  assert.equal(shuttle.disabled, true);
  assert.equal(shuttle.durability, 0);
  shuttle2.applyDamage(45, { speed: 6 });

  // R reset restores all 3 shuttles to full durability and initial spawns
  session.reset({ x: 5, y: 0, z: 5 });
  for (const s of [shuttle, shuttle2, shuttle3]) {
    assert.equal(s.durability, 100);
    assert.equal(s.disabled, false);
    assert.equal(s.position.x, s.spawn.x);
    assert.equal(s.position.z, s.spawn.z);
  }

  occupants.dispose();
  shuttle.dispose();
  shuttle2.dispose();
  shuttle3.dispose();
});

test('Minimap renders shuttles in teal-green #2ec4b6 (red #d9534f when disabled) without double-drawing', () => {
  const fillStyles = [];
  let rects = 0;
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, shadowColor: '', shadowBlur: 0,
    fillRect() { rects++; fillStyles.push(this.fillStyle); },
    strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    stroke() {}, fill() {}, arc() {}, drawImage() {}, save() {}, restore() {},
    translate() {}, rotate() {},
  };
  const fakeCanvas = { width: 256, height: 256, getContext: () => ctx };
  const origDoc = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 256, height: 256, getContext: () => ctx }) };
  try {
    const mm = new Minimap(fakeCanvas, map);
    const active = { isShuttle: true, position: new Vector3(10, 0, 10), yaw: 0, disabled: false };
    const disabled = { isShuttle: true, position: new Vector3(20, 0, 10), yaw: 0, disabled: true };
    fillStyles.length = 0; rects = 0;
    mm.draw(new Vector3(15, 0, 10), 0, { vans: [active, disabled], shuttles: [active, disabled] });
    assert.equal(fillStyles.filter(c => c === '#2ec4b6').length, 1, 'Active shuttle drawn exactly once in teal-green');
    assert.equal(fillStyles.filter(c => c === '#d9534f').length, 1, 'Disabled shuttle drawn exactly once in red');
  } finally {
    if (origDoc === undefined) delete globalThis.document;
    else globalThis.document = origDoc;
  }
});

test('DriverContinuation hub pause holds Shuttle 2 at hubStops for ~5 seconds', () => {
  const route = buildShuttleServiceRoute(map, queries);
  const fleet = createShuttleFleet(map, queries, []);
  const shuttle2 = fleet.shuttles[1];
  const driver = new DriverContinuation(map, queries, [shuttle2], {
    customRoutes: [route],
    allVehicles: () => [shuttle2],
    hubPauseSeconds: 5.0,
    hubPauseCooldown: 25.0,
  });
  try {
    driver.startServices();
    const state = driver.active.get(shuttle2);
    assert.ok(state?.service, 'Shuttle 2 should start in autonomous service mode');
    if (route.hubStops?.length) {
      // Place Shuttle 2 at the first hub stop to verify dwell pause triggers for ~5s and resumes.
      const stop = route.hubStops[0];
      const atStop = routeSample(route, stop.s);
      shuttle2.position.set(atStop.point[0], queries.groundHeight(atStop.point[0], atStop.point[1]), atStop.point[1]);
      shuttle2.yaw = atStop.yaw;
      state.progress = stop.s;
      state.index = 0;
      state.hubDwell = 0;
      state.lastHubStopAt.clear();
      let pausedTicks = 0;
      let resumedAfterPause = false;
      for (let i = 0; i < 60 * 7; i++) {
        driver.update(1 / 60, { pedestrians: [] });
        const cur = driver.active.get(shuttle2);
        if (cur.reason === 'hub-stop') pausedTicks++;
        else if (pausedTicks > 0) { resumedAfterPause = true; break; }
      }
      assert.ok(pausedTicks >= 60 * 4.5, `Expected ~5s hub dwell pause, got ${(pausedTicks / 60).toFixed(2)}s`);
      assert.equal(resumedAfterPause, true, 'Shuttle 2 should resume driving after hub dwell pause');
    }
  } finally {
    driver.dispose();
    fleet.dispose();
  }
});
