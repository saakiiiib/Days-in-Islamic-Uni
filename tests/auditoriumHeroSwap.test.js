import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { buildingGeometry } from '../src/world/geometry.js';
import { buildWorld } from '../src/world/buildWorld.js';
import {
  AUDITORIUM_HERO_MODEL_RELATIVE_PATH,
  AUDITORIUM_GLB_NAME,
  AUDITORIUM_DEFAULT_CENTER,
  resolveAuditoriumHeroUrl,
  computeAuditoriumHeroTransform,
  createAuditoriumHeroSwap,
} from '../src/world/landmarks/auditoriumHeroSwap.js';

const map = buildMapData(
  parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')),
  { trimToCampus: true }
);
const building = map.buildings.find((b) => b.id === '7650711');

async function parseRealAuditoriumGlb() {
  const glbBytes = readFileSync(new URL(`../public/${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`, import.meta.url));
  assert.ok(glbBytes.byteLength > 1000, 'GLB must be non-empty');
  assert.ok(glbBytes.byteLength <= 2 * 1024 * 1024, `GLB exceeds 2MB cap: ${glbBytes.byteLength}`);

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

test('resolveAuditoriumHeroUrl handles relative, root, and Pages subpath base URLs', () => {
  assert.equal(resolveAuditoriumHeroUrl('./'), `./${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveAuditoriumHeroUrl('/'), `/${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`);
  assert.equal(
    resolveAuditoriumHeroUrl('/Days-in-Islamic-Uni/'),
    `/Days-in-Islamic-Uni/${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`
  );
  assert.equal(
    resolveAuditoriumHeroUrl('/Days-in-Islamic-Uni'),
    `/Days-in-Islamic-Uni/${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`
  );
});

test('auditorium-hero.glb satisfies glTF2, Draco OFF, tri budget, 5 Principled materials, Y-up ground origin, and zero colliders', async () => {
  const { gltf, gltfJson, byteLength } = await parseRealAuditoriumGlb();
  assert.ok(byteLength <= 2 * 1024 * 1024);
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
      matNames.add(m.name);
    }
  });

  assert.equal(colliderNodes.length, 0, `expected zero colliders, found ${colliderNodes.join(', ')}`);
  assert.ok(tris >= 8000 && tris <= 14000, `expected 8000..14000 tris, got ${tris}`);
  assert.equal(matNames.size, 5, `expected 5 distinct materials, got ${[...matNames].join(', ')}`);
  for (const required of ['mat_red_brick', 'mat_white_plaster', 'mat_roof_metal', 'mat_teak', 'mat_dark_glass']) {
    assert.ok(matNames.has(required), `missing required material: ${required}`);
  }

  const transform = computeAuditoriumHeroTransform(building, gltf.scene);
  assert.ok(Math.abs(transform.minY) < 0.05, `GLB origin must be grounded at y=0, got minY=${transform.minY}`);
  assert.equal(transform.scale, 1);
  assert.equal(transform.rotationY, 0);
  assert.ok(Math.abs(transform.position.x - AUDITORIUM_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(transform.position.z - AUDITORIUM_DEFAULT_CENTER.z) < 0.01);
  assert.ok(transform.size.x >= 64.0 && transform.size.x <= 68.0, `unexpected X span ${transform.size.x}`);
  assert.ok(transform.size.y >= 11.5 && transform.size.y <= 13.5, `unexpected height ${transform.size.y}`);
  assert.ok(transform.size.z >= 45.0 && transform.size.z <= 60.0, `unexpected Z span ${transform.size.z}`);
});

test('auditoriumHeroSwap mounts GLB, hides procedural fallback and Wave C floodlights, and disposes GLB resources once', async () => {
  const parent = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'auditorium-procedural-body';
  const procMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
  const procGroup = new THREE.Group();
  procGroup.add(procMesh);
  const floodlight = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  floodlight.name = 'auditorium-night-floodlight-0';
  parent.add(bodyGroup, procGroup, floodlight);

  const swap = createAuditoriumHeroSwap({
    building,
    proceduralBodyGroup: bodyGroup,
    proceduralModel: { group: procGroup },
    parentGroup: parent,
  });

  const mockScene = new THREE.Group();
  const geo = new THREE.BoxGeometry(65.6, 12.2, 46.1);
  geo.translate(0, 6.1, 0);
  const tex = new THREE.Texture();
  const mat = new THREE.MeshStandardMaterial({ map: tex });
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
    url: './mock-auditorium.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(res.status, 'loaded');
  assert.equal(swap.state.modelSource, 'glb-hero');
  assert.equal(swap.state.loaded, true);
  assert.equal(bodyGroup.visible, false);
  assert.equal(procMesh.visible, false);
  assert.equal(floodlight.visible, false);
  assert.equal(mesh.castShadow, true);
  assert.equal(mesh.receiveShadow, true);
  const mounted = procGroup.getObjectByName(AUDITORIUM_GLB_NAME);
  assert.ok(mounted);
  assert.ok(Math.abs(mounted.position.x - AUDITORIUM_DEFAULT_CENTER.x) < 0.01);
  assert.ok(Math.abs(mounted.position.z - AUDITORIUM_DEFAULT_CENTER.z) < 0.01);

  // Idempotent double-dispose releases GLB resources exactly once and leaves fallback untouched.
  swap.dispose();
  swap.dispose();
  assert.equal(geoDisp, 1);
  assert.equal(matDisp, 1);
  assert.equal(texDisp, 1);
  assert.equal(procGeoDisp, 0);
  assert.equal(procGroup.getObjectByName(AUDITORIUM_GLB_NAME), undefined);

  procMesh.geometry.dispose();
  procMesh.material.dispose();
  floodlight.geometry.dispose();
  floodlight.material.dispose();
});

test('auditoriumHeroSwap retains procedural fallback on load error', async () => {
  const parent = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const procMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  const procGroup = new THREE.Group();
  procGroup.add(procMesh);
  const floodlight = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  floodlight.name = 'auditorium-night-floodlight-0';
  parent.add(bodyGroup, procGroup, floodlight);

  const swap = createAuditoriumHeroSwap({
    building,
    proceduralBodyGroup: bodyGroup,
    proceduralModel: { group: procGroup },
    parentGroup: parent,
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
    assert.equal(procMesh.visible, true);
    assert.equal(floodlight.visible, true);
  } finally {
    console.warn = origWarn;
    swap.dispose();
    procMesh.geometry.dispose();
    procMesh.material.dispose();
    floodlight.geometry.dispose();
    floodlight.material.dispose();
  }
});

test('auditoriumHeroSwap disposes in-flight GLB once without attaching after early dispose', async () => {
  const parent = new THREE.Group();
  const procGroup = new THREE.Group();
  parent.add(procGroup);
  const swap = createAuditoriumHeroSwap({ building, proceduralModel: { group: procGroup }, parentGroup: parent });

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
  assert.equal(procGroup.children.length, 0);
});

test('buildWorld keeps exact auditorium collision geometry unchanged and wires auditoriumBodyGroup + hero swap', () => {
  const world = buildWorld({
    bounds: { minX: -200, minZ: -200, maxX: 200, maxZ: 200 },
    buildings: [building],
    roads: [],
    bridges: [],
    greens: [],
    water: [],
  });

  assert.ok(world.auditoriumBodyGroup, 'auditoriumBodyGroup exposed on world');
  assert.equal(world.auditoriumBodyGroup.name, 'auditorium-procedural-body');
  assert.ok(world.group.getObjectByName('auditorium-procedural-body'));
  assert.ok(world.auditoriumBodyGroup.getObjectByName('auditorium-procedural-roof'));
  assert.ok(world.auditoriumBodyGroup.getObjectByName('auditorium-procedural-wall'));
  assert.ok(world.auditoriumHeroSwap, 'auditoriumHeroSwap exposed on world');
  assert.equal(world.auditoriumHeroSwap.state.modelSource, 'procedural');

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
  assert.equal(colliderVerts, expectedVerts, 'auditorium collision vertex count must remain exact unchanged');
  if (expectedNonIndexed !== expectedGeo) expectedNonIndexed.dispose();
  expectedGeo.dispose();

  world.dispose();
});
