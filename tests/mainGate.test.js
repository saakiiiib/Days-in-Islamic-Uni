import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { IUCampusAssetLoader } from '../src/assets/iuAssetLoader.js';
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
  assert.equal(MAIN_GATE_CONFIG.busParking.x, 271.0);
  assert.equal(MAIN_GATE_CONFIG.busParking.z, -45.0);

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

test('Open right vehicular arch stays collider-free while piers, guardhouse, planter, and closed leaves block', () => {
  const gate = buildMainGate();

  // Right vehicular arch [4.20..8.40] (4.20m wide x 5.60m tall) stays clear for player, van, shuttle & Red Bus
  for (const x of [4.5, 5.2, 6.3, 7.4, 8.1]) {
    for (const y of [1.2, 2.5, 4.2, 5.2]) {
      const { colliderHits } = castThroughGate(gate, x, y);
      assert.equal(colliderHits.length, 0, `open right arch at x=${x}, y=${y} must have zero collider hits`);
    }
  }

  // Closed left vehicular gate leaf, both pedestrian iron grilles, all piers & central guardhouse block rays
  for (const [label, x, y] of [
    ['closed-left-veh-leaf', -6.3, 1.5],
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
    'gate-leaf-closed-left', 'gate-leaf-ped-left', 'gate-leaf-ped-right',
  ]) {
    const o = gate.obstacles.find(item => item.id === name);
    assert.ok(o, `missing obstacle ${name}`);
    assert.equal(queries.discClear(o.x, o.z, 0.32), false, `${name} must block CampusQueries.discClear`);
  }

  // Open right vehicular arch center (6.30) fits Red Bus halfWidth (1.35 m) cleanly
  const openPortal = gateLocalToWorld(6.30, 0, 0);
  assert.equal(queries.discClear(openPortal.x, openPortal.z, 1.35), true);

  gate.dispose();
});
