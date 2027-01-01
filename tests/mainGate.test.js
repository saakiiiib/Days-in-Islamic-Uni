import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { IUCampusAssetLoader } from '../src/assets/iuAssetLoader.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { CampusSimulation } from '../src/game/simulation.js';
import { CollisionWorld } from '../src/player/collision.js';
import {
  buildMainGate,
  computeMainGateReturnWallHits,
  MAIN_GATE_CONFIG,
  MAIN_GATE_EVIDENCE,
  MAIN_GATE_MODEL_RELATIVE_PATH,
  resolveMainGateModelUrl,
} from '../src/world/mainGate.js';

const gateGlbBuffer = readFileSync(new URL('../public/models/iu_main_gate_v4_optimized.glb', import.meta.url));

async function parseRealGateGlb() {
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  // Node has no DOM image decoder; stub createImageBitmap so GLTFLoader parses all 21 meshes, materials & bounds.
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader();
    const arrayBuffer = gateGlbBuffer.buffer.slice(gateGlbBuffer.byteOffset, gateGlbBuffer.byteOffset + gateGlbBuffer.byteLength);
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

function collectMeshes(root) {
  const meshes = [];
  root.traverse(obj => {
    if (obj.isMesh) meshes.push(obj);
  });
  return meshes;
}

function gateLocalToWorld(x, y, z) {
  return new THREE.Vector3(x, y, z)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), MAIN_GATE_CONFIG.yaw)
    .add(new THREE.Vector3(MAIN_GATE_CONFIG.position.x, MAIN_GATE_CONFIG.position.y, MAIN_GATE_CONFIG.position.z));
}

function castThroughGate(gate, localX, localY, fromZ = 10, toZ = -10) {
  const origin = gateLocalToWorld(localX, localY, fromZ);
  const target = gateLocalToWorld(localX, localY, toZ);
  const direction = target.clone().sub(origin);
  const distance = direction.length();
  const raycaster = new THREE.Raycaster(origin, direction.normalize(), 0, distance);
  return {
    visualHits: raycaster.intersectObjects(gate.group.children, true),
    colliderHits: raycaster.intersectObjects(gate.collisionGroup.children, true),
  };
}

test('resolveMainGateModelUrl resolves BASE_URL for dev and GitHub Pages subpaths', () => {
  assert.equal(resolveMainGateModelUrl('./'), `./${MAIN_GATE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveMainGateModelUrl('/'), `/${MAIN_GATE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveMainGateModelUrl('/Days-in-Islamic-Uni/'), `/Days-in-Islamic-Uni/${MAIN_GATE_MODEL_RELATIVE_PATH}`);
});

test('IUCampusAssetLoader binds globalThis.fetch to avoid Illegal invocation warnings', () => {
  const prevFetch = globalThis.fetch;
  try {
    let seenThis = null;
    globalThis.fetch = function mockFetch() {
      seenThis = this;
      return Promise.resolve({ ok: true, json: async () => ({}) });
    };
    const loader = new IUCampusAssetLoader();
    loader.fetchImpl('https://example.invalid/test.json');
    assert.equal(seenThis, globalThis);
    loader.dispose();
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Main Gate constructs v4 GLB anchor, lightweight box colliders, and exact OSM anchors', () => {
  const gate = buildMainGate();

  assert.ok(gate.group.isGroup);
  assert.equal(gate.group.name, 'islamic-university-main-gate');
  assert.deepEqual(gate.group.userData.referenceEvidence, MAIN_GATE_EVIDENCE);
  assert.ok(gate.collisionGroup.isGroup);
  const gateRig = gate.group.getObjectByName('main-gate-rig');
  assert.equal(gateRig.userData.usesGlbModel, true);
  assert.ok(gateRig.getObjectByName('main-gate-glb-slot'));

  // 9 pier/guardhouse + 3 closed iron leaf + 1 central island + 2 boundary walls + 2 return walls + 1 highway barrier
  assert.ok(gate.collisionGroup.children.length >= 16);
  assert.ok(gate.obstacles.length >= 16);

  assert.equal(MAIN_GATE_CONFIG.position.x, 304.91);
  assert.equal(MAIN_GATE_CONFIG.position.z, -64.49);
  assert.ok(Math.abs(MAIN_GATE_CONFIG.yaw - 1.8850) < 0.001);
  assert.equal(MAIN_GATE_CONFIG.exteriorSpawn.x, 317.75);
  assert.equal(MAIN_GATE_CONFIG.exteriorSpawn.z, -68.66);
  assert.equal(MAIN_GATE_CONFIG.busParking.x, 215.0);
  assert.equal(MAIN_GATE_CONFIG.busParking.z, -33.5);

  for (const lightName of [
    'gate-arch-light-left',
    'gate-arch-light-right',
    'gate-pavilion-light',
    'gate-interior-arch-light-left',
    'gate-interior-arch-light-right',
    'gate-interior-pavilion-light',
  ]) {
    assert.ok(gate.group.getObjectByName(lightName)?.isPointLight, `expected PointLight "${lightName}"`);
  }

  gate.dispose();
  assert.equal(gate.group.children.length, 0);
  assert.equal(gate.collisionGroup.children.length, 0);
});

test('real iu_main_gate_v4_optimized.glb loads with 21 meshes, single-sided Gate_kalima_gold, day/night glow, and idempotent dispose', async () => {
  const gltf = await parseRealGateGlb();
  const gate = buildMainGate();

  const result = await gate.loadExternalModel({
    gltfLoader: { loadAsync: async () => gltf },
  });
  assert.equal(result.status, 'loaded');
  assert.ok(gate.glbRoot);

  const glbMeshes = collectMeshes(gate.glbRoot);
  assert.equal(glbMeshes.length, 21, `expected 21 draw calls in v4 GLB, got ${glbMeshes.length}`);

  // Verify shadow flags & single-sided calligraphy
  const kalima = gate.glbRoot.getObjectByName('Gate_kalima_gold');
  assert.ok(kalima, 'Gate_kalima_gold must exist');
  assert.equal(kalima.castShadow, false);
  assert.equal(kalima.receiveShadow, false);
  assert.equal(kalima.material.side, THREE.FrontSide);
  assert.ok(kalima.material.alphaTest > 0);

  for (const m of glbMeshes) {
    if (m.name === 'Gate_kalima_gold') continue;
    assert.equal(m.receiveShadow, true, `${m.name} should receive shadows`);
    if (m.name === 'Gate_leaf_v3' || m.name === 'Gate_dark_glass') {
      assert.equal(m.castShadow, false, `${m.name} must not cast shadows`);
    } else {
      assert.equal(m.castShadow, true, `${m.name} should cast shadows`);
    }
  }

  // Overall local-space bounds flush on Y=0 (~27.6 x 8.35 x 7.55 m)
  const localBox = new THREE.Box3();
  const invRig = gate.glbRoot.parent.matrixWorld.clone().invert();
  const corner = new THREE.Vector3();
  gate.glbRoot.updateMatrixWorld(true);
  for (const m of glbMeshes) {
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox;
    const toLocal = invRig.clone().multiply(m.matrixWorld);
    for (const x of [b.min.x, b.max.x]) {
      for (const y of [b.min.y, b.max.y]) {
        for (const z of [b.min.z, b.max.z]) {
          localBox.expandByPoint(corner.set(x, y, z).applyMatrix4(toLocal));
        }
      }
    }
  }
  const size = localBox.getSize(new THREE.Vector3());
  assert.ok(localBox.min.y >= -0.05 && localBox.min.y <= 0.02, `minY ${localBox.min.y} should sit flush on Y=0`);
  assert.ok(Math.abs(size.x - 27.6) < 0.2, `width ${size.x}`);
  assert.ok(Math.abs(size.y - 8.35) < 0.2, `height ${size.y}`);
  assert.ok(Math.abs(size.z - 7.55) < 0.2, `depth ${size.z}`);

  // Day/Night glow hook on Gate_kalima_gold + arch PointLights
  gate.applyTimeOfDay({ timeOfDay: 'morning', emissiveBoost: 0 });
  const morningEm = kalima.material.emissiveIntensity;
  const morningLight = gate.archLights[0].intensity;
  assert.ok(morningEm <= 0.25);

  gate.applyTimeOfDay({ timeOfDay: 'golden', emissiveBoost: 0.25 });
  const goldenEm = kalima.material.emissiveIntensity;
  assert.ok(goldenEm > morningEm && goldenEm < 0.8);

  gate.applyTimeOfDay({ timeOfDay: 'dusk', emissiveBoost: 1.0 });
  const duskEm = kalima.material.emissiveIntensity;
  const duskLight = gate.archLights[0].intensity;
  assert.ok(duskEm >= 1.5 && duskLight > morningLight * 10);

  gate.applyTimeOfDay({ timeOfDay: 'night', emissiveBoost: 1.0 });
  const nightEm = kalima.material.emissiveIntensity;
  const nightLight = gate.archLights[0].intensity;
  assert.ok(nightEm > duskEm && nightLight > duskLight);

  // Idempotent dispose covers GLB geometries/materials/textures + colliders
  const disposeCounts = { geometry: 0, material: 0, texture: 0 };
  const wrapped = new Set();
  const track = (obj, kind) => {
    if (!obj || wrapped.has(obj)) return;
    wrapped.add(obj);
    const orig = obj.dispose.bind(obj);
    obj.dispose = () => { disposeCounts[kind]++; orig(); };
  };
  gate.group.traverse(obj => {
    if (!obj.isMesh) return;
    track(obj.geometry, 'geometry');
    for (const mat of [obj.material].flat().filter(Boolean)) {
      track(mat, 'material');
      for (const val of Object.values(mat)) if (val?.isTexture) track(val, 'texture');
    }
  });
  gate.collisionGroup.traverse(obj => {
    if (!obj.isMesh) return;
    track(obj.geometry, 'geometry');
    track(obj.material, 'material');
  });

  gate.dispose();
  const afterFirst = { ...disposeCounts };
  assert.ok(afterFirst.geometry >= 35);
  assert.ok(afterFirst.material >= 25);
  assert.ok(afterFirst.texture >= 6);
  gate.dispose();
  gate.dispose();
  assert.deepEqual(disposeCounts, afterFirst);
});

test('Both v4 vehicular arches stay collider-free while piers, guardhouse, planter, and pedestrian leaves block', () => {
  const gate = buildMainGate();
  assert.equal(gate.colliderProfile, 'v4');

  // Both vehicular arches [-8.40..-4.20] (center -6.30) and [4.20..8.40] (center +6.30) stay clear
  for (const x of [-8.1, -7.4, -6.3, -5.2, -4.5, 4.5, 5.2, 6.3, 7.4, 8.1]) {
    for (const y of [1.2, 2.5, 4.2, 5.2]) {
      const { colliderHits } = castThroughGate(gate, x, y);
      assert.equal(colliderHits.length, 0, `open v4 vehicular arch at x=${x}, y=${y} must have zero collider hits`);
    }
  }

  // Both pedestrian iron grilles, all 9 piers, central guardhouse & central brick planter block rays
  for (const [label, x, y] of [
    ['closed-left-ped-leaf', -11.8, 1.5],
    ['closed-right-ped-leaf', 11.8, 1.5],
    ['pier-left-ped-outer', -13.3, 2.2],
    ['pier-left-ped-inner', -10.4, 2.2],
    ['pier-left-veh-outer', -8.8, 2.2],
    ['pier-left-veh-inner', -3.8, 2.2],
    ['central-guardhouse', 0.0, 2.2],
    ['pier-right-veh-inner', 3.8, 2.2],
    ['pier-right-veh-outer', 8.8, 2.2],
    ['pier-right-ped-inner', 10.4, 2.2],
    ['pier-right-ped-outer', 13.3, 2.2],
    ['central-brick-planter', 0.0, 0.6],
  ]) {
    const { colliderHits } = castThroughGate(gate, x, y);
    assert.ok(colliderHits.length > 0, `${label} at (${x}, ${y}) must block colliders`);
  }

  gate.dispose();
});

test('Main Gate boundary walls start flush at 13.60 m and CampusQueries matches return/barrier/leaf bounds', () => {
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const gate = buildMainGate({ mapData: map });
  const hits = gate.returnWallHits ?? computeMainGateReturnWallHits(map);

  assert.equal(hits.left.edgeIndex, 1);
  assert.ok(Math.abs(hits.left.lz - 30.9303) < 0.01);
  assert.equal(hits.right.edgeIndex, 2);
  assert.ok(Math.abs(hits.right.lz - 28.9397) < 0.01);

  for (const sideName of ['boundary-wall-left', 'boundary-wall-right']) {
    const col = gate.collisionGroup.children.find(c => c.name === sideName);
    const obs = gate.obstacles.find(o => o.id === sideName);
    assert.ok(col && obs, `${sideName} must exist`);
    assert.ok(Math.abs(obs.width - 21.73) < 0.01, `expected width 21.73 (13.60..35.33), got ${obs.width}`);
    assert.equal(obs.depth, 0.65);
    assert.equal(obs.height, 2.74);
    assert.equal(obs.polygon?.length, 5);
  }
  assert.ok(gate.collisionGroup.children.find(c => c.name === 'return-wall-left'));
  assert.ok(gate.collisionGroup.children.find(c => c.name === 'return-wall-right'));

  const barrierObs = gate.obstacles.find(o => o.id === 'highway-boundary-barrier');
  assert.equal(barrierObs.height, 1.46);
  assert.equal(barrierObs.depth, 0.68);

  const queries = new CampusQueries(map, { obstacles: gate.obstacles });
  for (const name of [
    'boundary-wall-left', 'boundary-wall-right', 'return-wall-left', 'return-wall-right',
    'main-gate-central-island', 'highway-boundary-barrier', 'gate-pillar-4',
    'gate-leaf-ped-left', 'gate-leaf-ped-right',
  ]) {
    const o = gate.obstacles.find(item => item.id === name);
    assert.ok(o, `missing obstacle ${name}`);
    assert.equal(queries.discClear(o.x, o.z, 0.32), false, `${name} must block CampusQueries.discClear`);
  }
  assert.equal(gate.obstacles.find(item => item.id === 'gate-leaf-closed-left'), undefined);

  // Both open v4 vehicular arch centers (-6.30 and +6.30) fit Red Bus halfWidth (1.35 m) cleanly
  for (const lx of [-6.30, 6.30]) {
    const openPortal = gateLocalToWorld(lx, 0, 0);
    assert.equal(queries.discClear(openPortal.x, openPortal.z, 1.35), true, `v4 arch at lx=${lx} must fit Red Bus`);
  }

  gate.dispose();
});

test('bongo collider profile matches main-gate.glb COL_* bounds, leaves both arches (-4.55/+4.55) open, and blocks piers/planters', () => {
  const bongoBuf = readFileSync(new URL('../public/assets/models/main-gate.glb', import.meta.url));
  const jsonLen = bongoBuf.readUInt32LE(12);
  const gltf = JSON.parse(bongoBuf.subarray(20, 20 + jsonLen).toString('utf8'));
  const colBoxes = new Map();
  const visit = (idx, parentMat) => {
    const n = gltf.nodes[idx];
    const m = new THREE.Matrix4();
    if (n.matrix) m.fromArray(n.matrix);
    else m.compose(
      new THREE.Vector3(...(n.translation ?? [0, 0, 0])),
      new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
      new THREE.Vector3(...(n.scale ?? [1, 1, 1])),
    );
    const wm = parentMat.clone().multiply(m);
    if (n.mesh !== undefined && /^COL_/.test(n.name || '')) {
      const box = new THREE.Box3();
      const corner = new THREE.Vector3();
      for (const p of gltf.meshes[n.mesh].primitives) {
        const acc = gltf.accessors[p.attributes.POSITION];
        if (!acc?.min || !acc?.max) continue;
        for (const x of [acc.min[0], acc.max[0]])
          for (const y of [acc.min[1], acc.max[1]])
            for (const z of [acc.min[2], acc.max[2]])
              box.expandByPoint(corner.set(x, y, z).applyMatrix4(wm));
      }
      colBoxes.set(n.name, box);
    }
    for (const c of n.children ?? []) visit(c, wm);
  };
  for (const idx of gltf.scenes[0].nodes) visit(idx, new THREE.Matrix4());

  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const gate = buildMainGate({ mapData: map });
  assert.equal(gate.setColliderProfile('bongo'), 'bongo');
  assert.equal(gate.colliderProfile, 'bongo');
  assert.equal(gate.collisionGroup.children.length, 16);
  assert.equal(gate.obstacles.length, 16);

  const queries = new CampusQueries(map, { obstacles: gate.obstacles });

  // Every main-gate.glb COL_* box center must be blocked by the synced 'bongo' colliders
  for (const [colName, box] of colBoxes.entries()) {
    const center = box.getCenter(new THREE.Vector3());
    const worldC = gateLocalToWorld(center.x, center.y, center.z);
    assert.equal(queries.discClear(worldC.x, worldC.z, 0.05), false, `${colName} must be covered by bongo collider`);
  }

  // Both live vehicular arches [-6.37..-2.73] (center -4.55) and [2.73..6.37] (center +4.55) stay clear
  for (const x of [-6.0, -5.3, -4.55, -3.8, -3.1, 3.1, 3.8, 4.55, 5.3, 6.0]) {
    for (const y of [0.6, 1.2, 2.5, 4.0]) {
      const { colliderHits } = castThroughGate(gate, x, y);
      assert.equal(colliderHits.length, 0, `open bongo arch at x=${x}, y=${y} must have zero collider hits`);
    }
  }
  for (const lx of [-4.55, 4.55]) {
    const openPortal = gateLocalToWorld(lx, 0, 0);
    assert.equal(queries.discClear(openPortal.x, openPortal.z, 1.35), true, `bongo arch at lx=${lx} must fit Red Bus`);
  }

  // Piers, central pavilion, front planter, and back planter all block rays
  for (const [label, x, y] of [
    ['bongo-ped-outer-L', -9.355, 2.0],
    ['bongo-veh-outer-L', -6.895, 2.0],
    ['bongo-veh-inner-L', -2.44, 2.0],
    ['bongo-center-pavilion', 0.0, 2.2],
    ['bongo-veh-inner-R', 2.44, 2.0],
    ['bongo-veh-outer-R', 6.895, 2.0],
    ['bongo-ped-outer-R', 9.355, 2.0],
    ['bongo-front-planter', 0.0, 0.6],
    ['bongo-back-planter', 0.0, 0.6],
  ]) {
    const { colliderHits } = castThroughGate(gate, x, y);
    assert.ok(colliderHits.length > 0, `${label} at (${x}, ${y}) must block colliders`);
  }

  // Reverting back to v4 restores 19 colliders cleanly
  assert.equal(gate.setColliderProfile('v4'), 'v4');
  assert.equal(gate.collisionGroup.children.length, 19);
  gate.dispose();
  gate.dispose();
});

test('PlayerController capsule walks cleanly through both Main Gate vehicular arches in v4 and bongo profiles while piers/guardhouse block', () => {
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const prepared = JSON.parse(readFileSync(new URL('../src/generated/campus-prepared.json', import.meta.url), 'utf8'));
  const world = buildWorld(map, { preparedData: prepared });
  const sim = new CampusSimulation(map, world.collisionGroup, { renderCrowd: false, scenery: world.scenery, preparedData: prepared });

  const toLocal = (wx, wz) => {
    const dx = wx - MAIN_GATE_CONFIG.position.x;
    const dz = wz - MAIN_GATE_CONFIG.position.z;
    const c = Math.cos(MAIN_GATE_CONFIG.yaw), s = Math.sin(MAIN_GATE_CONFIG.yaw);
    return [dx * c - dz * s, dx * s + dz * c];
  };
  const walkLocal = (lx, fromZ, toZ) => {
    const start = gateLocalToWorld(lx, 0, fromZ);
    const target = gateLocalToWorld(lx, 0, toZ);
    const dir = target.clone().sub(start).normalize();
    const moveYaw = Math.atan2(-dir.x, -dir.z);
    sim.player.teleport({ x: start.x, y: 0, z: start.z }, moveYaw);
    for (let i = 0; i < 60 * 6; i++) {
      sim.player.update(1 / 60, { forward: true, sprint: true }, moveYaw);
      const [, curZ] = toLocal(sim.player.position.x, sim.player.position.z);
      if ((toZ < fromZ && curZ < toZ) || (toZ > fromZ && curZ > toZ)) break;
    }
    return toLocal(sim.player.position.x, sim.player.position.z);
  };

  try {
    // 1. v4 fallback profile: both -6.30 and +6.30 pass; piers, guardhouse, ped leaves block
    for (const lx of [-6.3, 6.3]) {
      const [endX, endZ] = walkLocal(lx, 13.5, -6.5);
      assert.ok(endZ < -6.0, `v4 capsule at lx=${lx} must pass inside campus, ended at lz=${endZ.toFixed(2)}`);
      assert.ok(Math.abs(endX - lx) < 0.05, `v4 capsule at lx=${lx} drifted to lx=${endX.toFixed(2)}`);
    }
    for (const [label, lx] of [
      ['v4-ped-leaf-L', -11.8], ['v4-pier-2', -8.8], ['v4-pier-3', -3.8],
      ['v4-guardhouse', 0.0], ['v4-pier-5', 3.8], ['v4-pier-6', 8.8], ['v4-ped-leaf-R', 11.8],
    ]) {
      const [, endZ] = walkLocal(lx, 13.5, -6.5);
      assert.ok(endZ > 0.5, `${label} must block capsule from outside, ended at lz=${endZ.toFixed(2)}`);
    }

    // 2. Live bongo profile (main-gate.glb): sync obstacles + rebuild scenery octree
    const baseSceneryCount = world.scenery.obstacles.length - world.mainGate.obstacles.length;
    world.mainGate.setColliderProfile('bongo');
    world.syncMainGateColliders();
    assert.equal(world.scenery.obstacles.length, baseSceneryCount + world.mainGate.obstacles.length);
    sim.queries.setSceneryObstacles(world.scenery.obstacles);
    sim.player.sceneryWorld = new CollisionWorld(world.scenery.collisionGroup);
    sim.scooter?.recomputePlacement?.({
      mapData: map,
      gateConfig: MAIN_GATE_CONFIG,
      gateObstacles: world.mainGate.obstacles,
      avoidVehicles: [...sim.vans, ...sim.shuttles, sim.bus].filter(Boolean),
    });

    for (const lx of [-5.6, -4.55, -3.5, 3.5, 4.55, 5.6]) {
      const [endX, endZ] = walkLocal(lx, 13.5, -6.5);
      assert.ok(endZ < -6.0, `bongo capsule at lx=${lx} must pass inside campus, ended at lz=${endZ.toFixed(2)}`);
      assert.ok(Math.abs(endX - lx) < 0.05, `bongo capsule at lx=${lx} drifted to lx=${endX.toFixed(2)}`);
    }
    for (const [label, lx] of [
      ['bongo-ped-outer-L', -9.355], ['bongo-veh-outer-L', -6.895], ['bongo-veh-inner-L', -2.44],
      ['bongo-pavilion-front-planter', 0.0], ['bongo-veh-inner-R', 2.44], ['bongo-veh-outer-R', 6.895],
      ['bongo-ped-outer-R', 9.355],
    ]) {
      const [, endZ] = walkLocal(lx, 13.5, -6.5);
      assert.ok(endZ > 0.5, `${label} must block capsule from outside, ended at lz=${endZ.toFixed(2)}`);
    }
    // Verify back planter blocks approach from inside campus (+Z direction)
    const [, backEndZ] = walkLocal(0.0, -8.5, 6.0);
    assert.ok(backEndZ < -2.9, `bongo back planter must block capsule from inside, ended at lz=${backEndZ.toFixed(2)}`);
  } finally {
    sim.dispose();
    world.dispose();
  }
});
