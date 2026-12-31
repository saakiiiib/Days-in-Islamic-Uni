import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { buildingGeometry } from '../src/world/geometry.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { CENTRAL_LIBRARY_ID } from '../src/world/landmarks/centralLibrary.js';
import {
  CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH,
  CENTRAL_LIBRARY_GLB_NAME,
  CENTRAL_LIBRARY_DEFAULT_CENTER,
  resolveCentralLibraryHeroUrl,
  computeCentralLibraryHeroTransform,
  createCentralLibraryHeroSwap,
} from '../src/world/landmarks/centralLibraryHeroSwap.js';

const map = buildMapData(
  parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')),
  { trimToCampus: true }
);
const building = map.buildings.find((b) => b.id === CENTRAL_LIBRARY_ID);

async function parseRealCentralLibraryGlb() {
  const glbBytes = readFileSync(new URL(`../public/${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`, import.meta.url));
  assert.ok(glbBytes.byteLength > 1000, 'GLB must be non-empty');
  assert.ok(glbBytes.byteLength <= 1.5 * 1024 * 1024, `GLB exceeds 1.5MB cap: ${glbBytes.byteLength}`);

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

test('resolveCentralLibraryHeroUrl handles relative, root, and Pages subpath base URLs', () => {
  assert.equal(resolveCentralLibraryHeroUrl('./'), `./${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveCentralLibraryHeroUrl('/'), `/${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(
    resolveCentralLibraryHeroUrl('/Days-in-Islamic-Uni/'),
    `/Days-in-Islamic-Uni/${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`
  );
  assert.equal(
    resolveCentralLibraryHeroUrl('/Days-in-Islamic-Uni'),
    `/Days-in-Islamic-Uni/${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`
  );
});

test('central-library-hero.glb satisfies glTF2, Draco OFF, <=1.5MB, tri budget, 5 Principled materials, Y-up ground origin, and zero colliders', async () => {
  const { gltf, gltfJson, byteLength } = await parseRealCentralLibraryGlb();
  assert.ok(byteLength <= 1.5 * 1024 * 1024);
  assert.equal((gltfJson.materials ?? []).length, 5, 'expected exactly 5 glTF materials');

  let tris = 0;
  const matNames = new Set();
  const colliderNodes = [];
  gltf.scene.traverse((obj) => {
    if (/^col(?:lider)?[_-]/i.test(obj.name || '')) colliderNodes.push(obj.name);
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
  assert.ok(tris >= 8000 && tris <= 14000, `expected 8000..14000 tris, got ${tris}`);
  assert.equal(matNames.size, 5, `expected 5 distinct materials, got ${[...matNames].join(', ')}`);
  for (const required of [
    'Mat_LibraryOchre',
    'Mat_LibraryWhiteBand',
    'Mat_LibraryPlinth',
    'Mat_LibraryGlass',
    'Mat_LibraryGrille',
  ]) {
    assert.ok(matNames.has(required), `missing required material: ${required}`);
  }

  const transform = computeCentralLibraryHeroTransform(building, gltf.scene);
  assert.ok(Math.abs(transform.minY) < 0.05, `GLB origin must be grounded at y=0, got minY=${transform.minY}`);
  assert.equal(transform.scale, 1);
  assert.equal(transform.rotationY, 0);
  assert.ok(Math.abs(transform.position.x - CENTRAL_LIBRARY_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(transform.position.z - CENTRAL_LIBRARY_DEFAULT_CENTER.z) < 0.01);
  assert.ok(transform.size.x >= 41.0 && transform.size.x <= 45.0, `unexpected X span ${transform.size.x}`);
  assert.ok(transform.size.y >= 11.1 && transform.size.y <= 11.6, `unexpected height ${transform.size.y}`);
  assert.ok(transform.size.z >= 39.8 && transform.size.z <= 44.0, `unexpected Z span ${transform.size.z}`);
});

test('centralLibraryHeroSwap mounts GLB onto world group, hides procedural body + landmark + Wave C glow without altering collisionGroup, and disposes GLB resources once', async () => {
  const worldGroup = new THREE.Group();
  const collisionGroup = new THREE.Group();
  collisionGroup.add(new THREE.Mesh(new THREE.BoxGeometry(40, 9.6, 39), new THREE.MeshBasicMaterial()));
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'central-library-procedural-body';
  const procMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
  const procGroup = new THREE.Group();
  procGroup.name = 'central-library-landmark';
  procGroup.add(procMesh);
  const nightGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  nightGlow.name = 'central-library-night-glow-0';
  worldGroup.add(bodyGroup, procGroup, nightGlow);

  const beforeCol = collisionFingerprint(collisionGroup);
  const swap = createCentralLibraryHeroSwap({
    building,
    proceduralBodyGroup: bodyGroup,
    proceduralModel: { group: procGroup },
    targetGroup: worldGroup,
    parentGroup: worldGroup,
  });

  const mockScene = new THREE.Group();
  const geo = new THREE.BoxGeometry(43.8, 11.34, 42.5);
  geo.translate(0, 5.67, 0);
  const tex = new THREE.Texture();
  const mat = new THREE.MeshStandardMaterial({ name: 'Mat_LibraryOchre', map: tex });
  const mesh = new THREE.Mesh(geo, mat);
  mockScene.add(mesh);

  let geoDisp = 0;
  let matDisp = 0;
  let texDisp = 0;
  let procGeoDisp = 0;
  geo.addEventListener('dispose', () => geoDisp++);
  mat.addEventListener('dispose', () => matDisp++);
  tex.addEventListener('dispose', () => texDisp++);
  procMesh.geometry.addEventListener('dispose', () => procGeoDisp++);

  const res = await swap.load({
    url: './mock-central-library.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(res.status, 'loaded');
  assert.equal(swap.state.modelSource, 'glb-hero');
  assert.equal(swap.state.loaded, true);
  assert.equal(bodyGroup.visible, false);
  assert.equal(procGroup.visible, false);
  assert.equal(nightGlow.visible, false);
  assert.equal(mesh.castShadow, true);
  assert.equal(mesh.receiveShadow, true);
  const mounted = worldGroup.getObjectByName(CENTRAL_LIBRARY_GLB_NAME);
  assert.ok(mounted, 'GLB must be mounted onto targetGroup (world.group)');
  assert.equal(mounted.parent, worldGroup);
  assert.ok(Math.abs(mounted.position.x - CENTRAL_LIBRARY_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(mounted.position.z - CENTRAL_LIBRARY_DEFAULT_CENTER.z) < 0.01);
  assert.deepEqual(collisionFingerprint(collisionGroup), beforeCol, 'collisionGroup must remain byte-identical');

  // Idempotent double-dispose releases GLB resources exactly once and leaves fallback untouched.
  swap.dispose();
  swap.dispose();
  assert.equal(geoDisp, 1);
  assert.equal(matDisp, 1);
  assert.equal(texDisp, 1);
  assert.equal(procGeoDisp, 0);
  assert.equal(worldGroup.getObjectByName(CENTRAL_LIBRARY_GLB_NAME), undefined);

  procMesh.geometry.dispose();
  procMesh.material.dispose();
  nightGlow.geometry.dispose();
  nightGlow.material.dispose();
  collisionGroup.children[0].geometry.dispose();
  collisionGroup.children[0].material.dispose();
});

test('centralLibraryHeroSwap retains procedural fallback and Wave C glow on load error', async () => {
  const worldGroup = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const procMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  const procGroup = new THREE.Group();
  procGroup.add(procMesh);
  const nightGlow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  nightGlow.name = 'central-library-night-glow-0';
  worldGroup.add(bodyGroup, procGroup, nightGlow);

  const swap = createCentralLibraryHeroSwap({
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
    assert.equal(procGroup.visible, true);
    assert.equal(procMesh.visible, true);
    assert.equal(nightGlow.visible, true);
  } finally {
    console.warn = origWarn;
    swap.dispose();
    procMesh.geometry.dispose();
    procMesh.material.dispose();
    nightGlow.geometry.dispose();
    nightGlow.material.dispose();
  }
});

test('centralLibraryHeroSwap disposes in-flight GLB once without attaching after early dispose', async () => {
  const worldGroup = new THREE.Group();
  const procGroup = new THREE.Group();
  worldGroup.add(procGroup);
  const swap = createCentralLibraryHeroSwap({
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
  assert.equal(worldGroup.getObjectByName(CENTRAL_LIBRARY_GLB_NAME), undefined);
});

test('buildWorld keeps exact central library collision geometry unchanged and wires centralLibraryBodyGroup + hero swap', async () => {
  const world = buildWorld({
    bounds: { minX: -200, minZ: -300, maxX: 200, maxZ: 200 },
    buildings: [building],
    roads: [],
    bridges: [],
    greens: [],
    water: [],
  });

  assert.ok(world.centralLibraryBodyGroup, 'centralLibraryBodyGroup exposed on world');
  assert.equal(world.centralLibraryBodyGroup.name, 'central-library-procedural-body');
  assert.ok(world.group.getObjectByName('central-library-procedural-body'));
  assert.ok(world.centralLibraryBodyGroup.getObjectByName('central-library-procedural-roof'));
  assert.ok(world.centralLibraryBodyGroup.getObjectByName('central-library-procedural-wall'));
  assert.ok(world.centralLibraryHeroSwap, 'centralLibraryHeroSwap exposed on world');
  assert.equal(world.centralLibraryHeroSwap.state.modelSource, 'procedural');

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
  assert.equal(colliderVerts, expectedVerts, 'central library collision vertex count must remain exact unchanged');
  if (expectedNonIndexed !== expectedGeo) expectedNonIndexed.dispose();
  expectedGeo.dispose();

  // Verify world.update does not re-show hidden procedural landmark after GLB mounts
  const mockScene = new THREE.Group();
  const mockGeo = new THREE.BoxGeometry(43.8, 11.34, 42.5);
  mockGeo.translate(0, 5.67, 0);
  mockScene.add(new THREE.Mesh(mockGeo, new THREE.MeshStandardMaterial({ name: 'Mat_LibraryOchre' })));
  const procModelGroup = world.group.getObjectByName('central-library-landmark');
  const beforeCol = collisionFingerprint(world.collisionGroup);
  await world.centralLibraryHeroSwap.load({
    url: './mock-central-library.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(procModelGroup.visible, false);
  world.update(0.016, new THREE.Vector3(-46, 0, -194));
  assert.equal(procModelGroup.visible, false, 'procedural landmark must stay hidden during distance-culling updates');
  assert.equal(world.centralLibraryHeroSwap.getRoot().visible, true);
  assert.deepEqual(collisionFingerprint(world.collisionGroup), beforeCol);

  world.dispose();
});
