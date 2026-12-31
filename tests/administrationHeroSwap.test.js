import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { buildingGeometry } from '../src/world/geometry.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { ACADEMIC_LANDMARK_IDS } from '../src/world/landmarks/academicLandmarks.js';
import {
  ADMINISTRATION_HERO_MODEL_RELATIVE_PATH,
  ADMINISTRATION_GLB_NAME,
  ADMINISTRATION_POLES_GROUP_NAME,
  ADMINISTRATION_DEFAULT_CENTER,
  resolveAdministrationHeroUrl,
  computeAdministrationHeroTransform,
  createAdministrationHeroSwap,
} from '../src/world/landmarks/administrationHeroSwap.js';

const map = buildMapData(
  parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')),
  { trimToCampus: true }
);
const building = map.buildings.find(
  (b) => b.osmType === 'relation' && b.id === ACADEMIC_LANDMARK_IDS.administration
);

async function parseRealAdministrationGlb() {
  const glbBytes = readFileSync(new URL(`../public/${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`, import.meta.url));
  assert.ok(glbBytes.byteLength > 1000, 'GLB must be non-empty');
  assert.ok(glbBytes.byteLength <= 1.4 * 1024 * 1024, `GLB exceeds 1.4MB cap: ${glbBytes.byteLength}`);

  // Validate glTF 2.0 binary header & JSON chunk (Draco OFF)
  const magic = glbBytes.toString('ascii', 0, 4);
  const version = glbBytes.readUInt32LE(4);
  assert.equal(magic, 'glTF');
  assert.equal(version, 2);
  const jsonLen = glbBytes.readUInt32LE(12);
  const jsonType = glbBytes.readUInt32LE(16);
  assert.equal(jsonType, 0x4e4f534a, 'first chunk must be JSON');
  const gltfJson = JSON.parse(glbBytes.toString('utf8', 20, 20 + jsonLen));
  const usedExt = gltfJson.extensionsUsed ?? [];
  const reqExt = gltfJson.extensionsRequired ?? [];
  assert.ok(!usedExt.includes('KHR_draco_mesh_compression'), 'Draco must stay OFF');
  assert.ok(!reqExt.includes('KHR_draco_mesh_compression'), 'Draco must stay OFF');

  const arrayBuffer = glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength);
  const prevCIB = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  // Stub DOM globals so GLTFLoader parses embedded WebP textures in Node.
  globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const gltf = await new GLTFLoader().parseAsync(arrayBuffer, '');
    return { gltf, gltfJson, byteLength: glbBytes.byteLength };
  } finally {
    if (prevCIB === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCIB;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

function collisionFingerprint(collisionGroup) {
  const hash = createHash('sha256');
  let meshCount = 0;
  let totalVerts = 0;
  collisionGroup.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount++;
    hash.update(String(obj.name ?? ''));
    const pos = obj.geometry.getAttribute('position');
    totalVerts += pos.count;
    hash.update(Buffer.from(pos.array.buffer, pos.array.byteOffset, pos.array.byteLength));
  });
  return { meshCount, totalVerts, sha256: hash.digest('hex') };
}

test('resolveAdministrationHeroUrl handles relative, root, and Pages subpath base URLs', () => {
  assert.equal(resolveAdministrationHeroUrl('./'), `./${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveAdministrationHeroUrl('/'), `/${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(
    resolveAdministrationHeroUrl('/Days-in-Islamic-Uni/'),
    `/Days-in-Islamic-Uni/${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`
  );
  assert.equal(
    resolveAdministrationHeroUrl('/Days-in-Islamic-Uni'),
    `/Days-in-Islamic-Uni/${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`
  );
});

test('administration-hero.glb satisfies glTF2, Draco OFF, <=1.4MB, 9k-13k tris, 5 Principled materials, Y-up ground origin, zero colliders, and no static flagpoles', async () => {
  assert.ok(building, 'OSM relation/18079380 must exist in map.osm');
  const { gltf, gltfJson, byteLength } = await parseRealAdministrationGlb();
  assert.ok(byteLength <= 1.4 * 1024 * 1024);
  assert.equal((gltfJson.materials ?? []).length, 5, 'expected exactly 5 glTF materials');

  let tris = 0;
  const matNames = new Set();
  const colliderNodes = [];
  const flagNodes = [];
  gltf.scene.traverse((obj) => {
    if (/^col(?:lider)?[_-]/i.test(obj.name || '')) colliderNodes.push(obj.name);
    if (/flag(?:pole)?/i.test(obj.name || '')) flagNodes.push(obj.name);
    if (!obj.isMesh) return;
    const idx = obj.geometry.getIndex();
    const count = idx ? idx.count : obj.geometry.getAttribute('position').count;
    tris += count / 3;
    for (const m of [obj.material].flat().filter(Boolean)) {
      assert.ok(m.isMeshStandardMaterial, `material ${m.name} should be Principled/MeshStandardMaterial`);
      assert.equal(m.side, THREE.FrontSide, `material ${m.name} must use FrontSide outward normals`);
      matNames.add(m.name);
    }
  });

  assert.equal(colliderNodes.length, 0, `expected zero colliders, found ${colliderNodes.join(', ')}`);
  assert.equal(flagNodes.length, 0, `GLB must contain zero static flagpoles/flags, found ${flagNodes.join(', ')}`);
  assert.ok(tris >= 9000 && tris <= 13000, `expected 9000..13000 tris, got ${tris}`);
  assert.equal(matNames.size, 5, `expected 5 distinct materials, got ${[...matNames].join(', ')}`);
  for (const required of [
    'Mat_AdminWhitewash',
    'Mat_AdminPlinth',
    'Mat_AdminGlass',
    'Mat_AdminMetal',
    'Mat_AdminSignage',
  ]) {
    assert.ok(matNames.has(required), `missing required material: ${required}`);
  }

  const transform = computeAdministrationHeroTransform(building, gltf.scene);
  assert.ok(Math.abs(transform.minY) < 0.05, `GLB origin must be grounded at y=0, got minY=${transform.minY}`);
  assert.equal(transform.scale, 1);
  assert.equal(transform.rotationY, 0);
  assert.ok(Math.abs(transform.position.x - ADMINISTRATION_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(transform.position.z - ADMINISTRATION_DEFAULT_CENTER.z) < 0.01);
  assert.ok(transform.size.x >= 53.0 && transform.size.x <= 55.0, `unexpected X span ${transform.size.x}`);
  assert.ok(transform.size.y >= 9.5 && transform.size.y <= 10.2, `unexpected height ${transform.size.y}`);
  assert.ok(transform.size.z >= 39.0 && transform.size.z <= 41.5, `unexpected Z span ${transform.size.z}`);
});

test('administrationHeroSwap hides only static meshes (-architecture/-glass/-metal/-signboard) + body group, keeps live flags visible & grounded on runtime poles, preserves collisionGroup, and disposes once', async () => {
  const worldGroup = new THREE.Group();
  const collisionGroup = new THREE.Group();
  collisionGroup.add(new THREE.Mesh(new THREE.BoxGeometry(52.4, 9.6, 37.7), new THREE.MeshBasicMaterial()));
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'administration-procedural-body';

  const makeProcMesh = (name) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    m.name = name;
    return m;
  };
  const archMesh = makeProcMesh('academic-landmark-administration-architecture');
  const glassMesh = makeProcMesh('academic-landmark-administration-glass');
  const metalMesh = makeProcMesh('academic-landmark-administration-metal');
  const signMesh = makeProcMesh('academic-landmark-administration-signboard');
  const bdFlag = makeProcMesh('admin-flag-bangladesh');
  const iuFlag = makeProcMesh('admin-flag-islamic-university');
  const procGroup = new THREE.Group();
  procGroup.name = 'academic-landmark-administration';
  procGroup.add(archMesh, glassMesh, metalMesh, signMesh, bdFlag, iuFlag);
  worldGroup.add(bodyGroup, procGroup);

  const beforeCol = collisionFingerprint(collisionGroup);
  const swap = createAdministrationHeroSwap({
    building,
    proceduralBodyGroup: bodyGroup,
    proceduralModel: {
      group: procGroup,
      diagnostics: {
        features: {
          flags: [
            { name: 'admin-flag-bangladesh', position: [170.614, 0, -125.074], poleHeight: 11.45 },
            { name: 'admin-flag-islamic-university', position: [179.611, 0, -125.313], poleHeight: 11.45 },
          ],
        },
      },
    },
    targetGroup: worldGroup,
    parentGroup: worldGroup,
  });

  const mockScene = new THREE.Group();
  const geo = new THREE.BoxGeometry(53.9, 9.82, 40.4);
  geo.translate(0, 4.91, 0);
  const tex = new THREE.Texture();
  const mat = new THREE.MeshStandardMaterial({ name: 'Mat_AdminWhitewash', map: tex });
  const mesh = new THREE.Mesh(geo, mat);
  mockScene.add(mesh);

  let geoDisp = 0;
  let matDisp = 0;
  let texDisp = 0;
  let archGeoDisp = 0;
  let flagGeoDisp = 0;
  geo.addEventListener('dispose', () => geoDisp++);
  mat.addEventListener('dispose', () => matDisp++);
  tex.addEventListener('dispose', () => texDisp++);
  archMesh.geometry.addEventListener('dispose', () => archGeoDisp++);
  bdFlag.geometry.addEventListener('dispose', () => flagGeoDisp++);

  const res = await swap.load({
    url: './mock-administration.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(res.status, 'loaded');
  assert.equal(swap.state.modelSource, 'glb-hero');
  assert.equal(swap.state.loaded, true);
  assert.equal(bodyGroup.visible, false);
  assert.equal(procGroup.visible, true, 'parent group must stay visible for live flags');
  assert.equal(archMesh.visible, false);
  assert.equal(glassMesh.visible, false);
  assert.equal(metalMesh.visible, false);
  assert.equal(signMesh.visible, false);
  assert.equal(bdFlag.visible, true, 'Bangladesh flag must stay visible');
  assert.equal(iuFlag.visible, true, 'IU flag must stay visible');
  assert.equal(mesh.castShadow, true);
  assert.equal(mesh.receiveShadow, true);

  const mounted = worldGroup.getObjectByName(ADMINISTRATION_GLB_NAME);
  assert.ok(mounted, 'GLB must be mounted onto targetGroup (world.group)');
  assert.equal(mounted.parent, worldGroup);
  assert.ok(Math.abs(mounted.position.x - ADMINISTRATION_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(mounted.position.z - ADMINISTRATION_DEFAULT_CENTER.z) < 0.01);

  const poles = worldGroup.getObjectByName(ADMINISTRATION_POLES_GROUP_NAME);
  assert.ok(poles, 'runtime live flagpole masts must mount when flags exist');
  assert.ok(poles.getObjectByName('admin-flag-bangladesh-mast'));
  assert.ok(poles.getObjectByName('admin-flag-islamic-university-mast'));
  assert.deepEqual(collisionFingerprint(collisionGroup), beforeCol, 'collisionGroup must remain byte-identical');

  // Idempotent double-dispose releases GLB & poles resources strictly once, leaving fallback + flags untouched.
  swap.dispose();
  swap.dispose();
  assert.equal(geoDisp, 1);
  assert.equal(matDisp, 1);
  assert.equal(texDisp, 1);
  assert.equal(archGeoDisp, 0);
  assert.equal(flagGeoDisp, 0);
  assert.equal(worldGroup.getObjectByName(ADMINISTRATION_GLB_NAME), undefined);
  assert.equal(worldGroup.getObjectByName(ADMINISTRATION_POLES_GROUP_NAME), undefined);

  for (const m of [archMesh, glassMesh, metalMesh, signMesh, bdFlag, iuFlag]) {
    m.geometry.dispose();
    m.material.dispose();
  }
  collisionGroup.children[0].geometry.dispose();
  collisionGroup.children[0].material.dispose();
});

test('administrationHeroSwap retains procedural fallback and static meshes on load error', async () => {
  const worldGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const makeProcMesh = (name) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    m.name = name;
    return m;
  };
  const archMesh = makeProcMesh('academic-landmark-administration-architecture');
  const glassMesh = makeProcMesh('academic-landmark-administration-glass');
  const metalMesh = makeProcMesh('academic-landmark-administration-metal');
  const signMesh = makeProcMesh('academic-landmark-administration-signboard');
  const bdFlag = makeProcMesh('admin-flag-bangladesh');
  const procGroup = new THREE.Group();
  procGroup.add(archMesh, glassMesh, metalMesh, signMesh, bdFlag);
  worldGroup.add(bodyGroup, procGroup);

  const swap = createAdministrationHeroSwap({
    building,
    proceduralBodyGroup: bodyGroup,
    proceduralModel: { group: procGroup },
    targetGroup: worldGroup,
    parentGroup: worldGroup,
  });

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const res = await swap.load({
      url: './missing.glb',
      gltfLoader: { loadAsync: async () => { throw new Error('404 Not Found'); } },
    });
    assert.equal(res.status, 'fallback');
    assert.equal(swap.state.modelSource, 'procedural-fallback');
    assert.equal(swap.state.loaded, false);
    assert.match(swap.state.error, /404/);
    assert.equal(bodyGroup.visible, true);
    assert.equal(archMesh.visible, true);
    assert.equal(glassMesh.visible, true);
    assert.equal(metalMesh.visible, true);
    assert.equal(signMesh.visible, true);
    assert.equal(bdFlag.visible, true);
    assert.equal(worldGroup.getObjectByName(ADMINISTRATION_POLES_GROUP_NAME), undefined);
  } finally {
    console.warn = origWarn;
    swap.dispose();
    for (const m of [archMesh, glassMesh, metalMesh, signMesh, bdFlag]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
});

test('administrationHeroSwap disposes in-flight GLB once without attaching after early dispose', async () => {
  const worldGroup = new THREE.Group();
  const procGroup = new THREE.Group();
  worldGroup.add(procGroup);
  const swap = createAdministrationHeroSwap({
    building,
    proceduralModel: { group: procGroup },
    targetGroup: worldGroup,
    parentGroup: worldGroup,
  });

  let resolveLoad;
  const loadPromise = swap.load({
    url: './slow.glb',
    gltfLoader: { loadAsync: () => new Promise((resolve) => { resolveLoad = resolve; }) },
  });
  await Promise.resolve();
  swap.dispose();

  const geo = new THREE.BoxGeometry(10, 10, 10);
  const mat = new THREE.MeshStandardMaterial();
  let geoDisp = 0;
  let matDisp = 0;
  geo.addEventListener('dispose', () => geoDisp++);
  mat.addEventListener('dispose', () => matDisp++);
  const lateScene = new THREE.Group();
  lateScene.add(new THREE.Mesh(geo, mat));
  resolveLoad({ scene: lateScene });

  const res = await loadPromise;
  assert.equal(res.status, 'disposed');
  assert.equal(geoDisp, 1);
  assert.equal(matDisp, 1);
  assert.equal(worldGroup.getObjectByName(ADMINISTRATION_GLB_NAME), undefined);
});

test('buildWorld keeps exact administration collision unchanged, excludes administration from batchTargets, keeps flags animated, and wires distance culling', async () => {
  const world = buildWorld({
    bounds: { minX: 100, minZ: -250, maxX: 300, maxZ: 0 },
    buildings: [building],
    roads: [],
    bridges: [],
    greens: [],
    water: [],
  });

  assert.ok(world.administrationBodyGroup, 'administrationBodyGroup exposed on world');
  assert.equal(world.administrationBodyGroup.name, 'administration-procedural-body');
  assert.ok(world.group.getObjectByName('administration-procedural-body'));
  assert.ok(world.administrationBodyGroup.getObjectByName('administration-procedural-roof'));
  assert.ok(world.administrationBodyGroup.getObjectByName('administration-procedural-wall'));
  assert.ok(world.administrationHeroSwap, 'administrationHeroSwap exposed on world');
  assert.equal(world.administrationHeroSwap.state.modelSource, 'procedural');

  // Verify academic-landmark-administration is NOT swallowed into campus-untextured-landmarks-batch
  assert.equal(
    world.group.getObjectByName('campus-untextured-landmarks-batch'),
    undefined,
    'single administration building must never be batched into campus-untextured-landmarks-batch'
  );
  const procModelGroup = world.group.getObjectByName('academic-landmark-administration');
  const procArch = procModelGroup.getObjectByName('academic-landmark-administration-architecture');
  const procGlass = procModelGroup.getObjectByName('academic-landmark-administration-glass');
  const procMetal = procModelGroup.getObjectByName('academic-landmark-administration-metal');
  const bdFlag = procModelGroup.getObjectByName('admin-flag-bangladesh');
  const iuFlag = procModelGroup.getObjectByName('admin-flag-islamic-university');
  assert.equal(procArch.visible, true);
  assert.ok(bdFlag && iuFlag, 'live flag meshes exist in administrationModel.group');

  // Verify exact unmodified OSM building extrusion vertex count in collisionGroup
  const expectedGeo = buildingGeometry(building.polygons[0], building.height);
  const expectedNonIndexed = expectedGeo.index ? expectedGeo.toNonIndexed() : expectedGeo;
  const expectedVerts = expectedNonIndexed.getAttribute('position').count;
  let colliderVerts = 0;
  world.collisionGroup.traverse((obj) => {
    if (obj.isMesh && obj.name === 'collision-building') {
      colliderVerts += obj.geometry.getAttribute('position').count;
    }
  });
  assert.equal(colliderVerts, expectedVerts, 'administration collision vertex count must remain exact unchanged');
  if (expectedNonIndexed !== expectedGeo) expectedNonIndexed.dispose();
  expectedGeo.dispose();

  // Mount mock hero GLB and verify static meshes hide while flags wave live & cull cleanly with GLB
  const mockScene = new THREE.Group();
  const mockGeo = new THREE.BoxGeometry(53.9, 9.82, 40.4);
  mockGeo.translate(0, 4.91, 0);
  mockScene.add(new THREE.Mesh(mockGeo, new THREE.MeshStandardMaterial({ name: 'Mat_AdminWhitewash' })));
  const beforeCol = collisionFingerprint(world.collisionGroup);
  const beforeFlagPos = Array.from(bdFlag.geometry.getAttribute('position').array);

  await world.administrationHeroSwap.load({
    url: './mock-administration.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(world.administrationBodyGroup.visible, false);
  assert.equal(procArch.visible, false);
  assert.equal(procGlass.visible, false);
  assert.equal(procMetal.visible, false);
  assert.equal(bdFlag.visible, true);
  assert.equal(iuFlag.visible, true);
  assert.ok(world.administrationHeroSwap.getPolesRoot(), 'live masts mounted alongside GLB');

  // Near update animates waving flags and keeps static meshes hidden
  world.update(0.35, new THREE.Vector3(175, 0, -120));
  const afterFlagPos = Array.from(bdFlag.geometry.getAttribute('position').array);
  assert.notDeepEqual(afterFlagPos, beforeFlagPos, 'Bangladesh flag must continue waving after GLB swap');
  assert.equal(procArch.visible, false);
  assert.equal(world.administrationHeroSwap.getRoot().visible, true);
  assert.equal(world.administrationHeroSwap.getPolesRoot().visible, true);
  assert.equal(procModelGroup.visible, true);

  // Far update culls hero GLB, poles, and flags together
  world.update(0.016, new THREE.Vector3(900, 0, 900));
  assert.equal(world.administrationHeroSwap.getRoot().visible, false);
  assert.equal(world.administrationHeroSwap.getPolesRoot().visible, false);
  assert.equal(procModelGroup.visible, false);

  // Moving back near restores hero GLB, poles, and flags together (static meshes stay hidden)
  world.update(0.016, new THREE.Vector3(175, 0, -120));
  assert.equal(world.administrationHeroSwap.getRoot().visible, true);
  assert.equal(world.administrationHeroSwap.getPolesRoot().visible, true);
  assert.equal(procModelGroup.visible, true);
  assert.equal(procArch.visible, false);
  assert.deepEqual(collisionFingerprint(world.collisionGroup), beforeCol);

  world.dispose();
});
