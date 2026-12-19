import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { pointInPolygon, pointToSegmentDistance } from '../src/map/geometry.js';
import { wallEdges } from '../src/world/facades.js';
import {
  buildCentralMosque,
  CENTRAL_MOSQUE_GLB_NAME,
  CENTRAL_MOSQUE_MODEL_RELATIVE_PATH,
  resolveCentralMosqueModelUrl,
  computeCentralMosqueModelTransform,
} from '../src/world/landmarks/centralMosque.js';
import { chooseEntries } from '../src/world/facades.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const building = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')))
  .buildings.find(b => b.id === '1317423259');

test('mosque augmentation fits the actual OSM footprint and has finite, bounded geometry', () => {
  const snapshot = JSON.stringify(building), model = buildCentralMosque(building);
  const { diagnostics, group } = model;
  assert.equal(JSON.stringify(building), snapshot, 'source map data remains caller-owned');
  assert.equal(diagnostics.drawCalls, 1);
  assert.equal(diagnostics.plannedMinarets, 0);
  assert.equal(diagnostics.collisionObjects, 0);
  assert.ok(diagnostics.components.some(c => c.kind === 'secondary-dome'));
  assert.equal(diagnostics.components.filter(c => c.kind === 'roof-cupola').length, 4);
  const polygon = building.polygons[0];
  for (const c of diagnostics.components) {
    assert.ok(pointInPolygon(c.center, polygon));
    for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      assert.ok(pointToSegmentDistance(c.center, ring[i - 1], ring[i]) >= c.radius - 1e-5);
    }
    assert.ok(c.bottom >= building.height);
    assert.ok(c.top <= diagnostics.mainDomeTopMeters + 1e-6);
  }
  const mesh = group.children[0], positions = mesh.geometry.getAttribute('position');
  assert.ok(positions.count < 60000, 'landmark remains a modest procedural asset');
  assert.ok([...positions.array].every(Number.isFinite));
  assert.equal(mesh.geometry.groups.length, 0, 'one material and no hidden per-part draw groups');
  assert.equal(mesh.geometry.getAttribute('color').count, positions.count);
  assert.ok(Math.abs(mesh.geometry.boundingBox.max.y - 27.4) < 1e-4);
  assert.match(diagnostics.heightStatus, /ambiguous/);
  assert.match(diagnostics.layoutStatus, /illustrative/);
  model.dispose();
});

test('decorative facade arches leave their ground-level openings clear', () => {
  const model = buildCentralMosque(building);
  model.group.updateMatrixWorld(true);
  for (const edge of wallEdges(building.polygons[0]).filter(e => !e.ringIndex && e.length > 4)) {
    const bays = Math.max(1, Math.floor(edge.length / 4.8)), distance = edge.length / bays / 2;
    const at = edge.at(distance, .8, 1);
    const ray = new THREE.Raycaster(new THREE.Vector3(...at), new THREE.Vector3(-edge.nx, 0, -edge.nz), 0, 1.5);
    assert.equal(ray.intersectObject(model.group, true).length, 0, 'arch centers add no opaque entrance panel');
  }
  model.dispose();
});

test('roof height and optional main center can be changed without moving or mutating the footprint', () => {
  const first = buildCentralMosque(building, { includeFacadeArches: false });
  const center = first.diagnostics.components[0].center;
  const next = buildCentralMosque(building, { baseHeight: 12.8, mainDomeTopMeters: 30, mainDomeCenter: center });
  assert.deepEqual(next.diagnostics.components[0].center, center);
  assert.equal(next.diagnostics.baseHeight, 12.8);
  assert.equal(first.diagnostics.archCount, 0);
  assert.ok(next.diagnostics.archCount > 0);
  assert.ok(Math.abs(new THREE.Box3().setFromObject(next.group).max.y - 30) < 1e-4);
  assert.equal(next.diagnostics.layoutStatus, 'caller-supplied-main-center');
  first.dispose(); next.dispose();
});

test('resources are disposed exactly once and detached without disposing caller resources', () => {
  const model = buildCentralMosque(building), parent = new THREE.Group(), mesh = model.group.children[0];
  parent.add(model.group);
  let geometryDisposals = 0, materialDisposals = 0;
  mesh.geometry.addEventListener('dispose', () => geometryDisposals++);
  mesh.material.addEventListener('dispose', () => materialDisposals++);
  model.dispose(); model.dispose();
  assert.equal(geometryDisposals, 1); assert.equal(materialDisposals, 1);
  assert.equal(model.group.children.length, 0); assert.equal(parent.children.length, 0);
});

test('the dedicated mosque model rejects unrelated identities, invalid heights and unusable rings', () => {
  assert.throws(() => buildCentralMosque({ ...building, id: '1317423300' }), /way 1317423259/);
  assert.throws(() => buildCentralMosque({ ...building, osmType: 'relation' }), /way 1317423259/);
  for (const height of [NaN, Infinity, -1, 26]) {
    assert.throws(() => buildCentralMosque(building, { baseHeight: height }), /height|room/i);
  }
  assert.throws(() => buildCentralMosque(building, { mainDomeCenter: [0, 0] }), /inside/);
  assert.throws(() => buildCentralMosque({ ...building, polygons: [[[[0, 0], [1, 0], [NaN, 2], [0, 0]]]] }), /finite/);
});

test('world integrates one mosque model and owns its lifetime without adding collision', async () => {
  const { buildWorld } = await import('../src/world/buildWorld.js');
  const { buildingGeometry } = await import('../src/world/geometry.js');
  const { collisionFingerprint } = await import('./helpers/integrity.js');
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const world = buildWorld(map);
  assert.equal(world.landmarkModels.filter(m => m.diagnostics.osmId === '1317423259').length, 1);
  assert.ok(world.group.getObjectByName('central-mosque-landmark'));
  assert.equal(world.collisionGroup.getObjectByName('central-mosque-domes-and-arches'), undefined);
  const model = world.landmarkModels.find(m => m.diagnostics.osmId === '1317423259'), mesh = model.group.children[0];
  let disposals = 0; mesh.geometry.addEventListener('dispose', () => disposals++);
  world.dispose(); assert.equal(disposals, 1); assert.equal(model.group.parent, null);
});

test('resolveCentralMosqueModelUrl handles root, relative, and Pages subpath base URLs', () => {
  assert.equal(resolveCentralMosqueModelUrl('./'), `./${CENTRAL_MOSQUE_MODEL_RELATIVE_PATH}`);
  assert.equal(resolveCentralMosqueModelUrl('/'), `/${CENTRAL_MOSQUE_MODEL_RELATIVE_PATH}`);
  assert.equal(
    resolveCentralMosqueModelUrl('/Days-in-Islamic-Uni/'),
    `/Days-in-Islamic-Uni/${CENTRAL_MOSQUE_MODEL_RELATIVE_PATH}`
  );
  assert.equal(
    resolveCentralMosqueModelUrl('/Days-in-Islamic-Uni'),
    `/Days-in-Islamic-Uni/${CENTRAL_MOSQUE_MODEL_RELATIVE_PATH}`
  );
});

test('real GLB parses cleanly and transforms uniformly to OSM footprint at ground y=0 facing east toward Diana Chattar (mosque-v6)', async () => {
  const glbBytes = readFileSync(new URL(`../public/${CENTRAL_MOSQUE_MODEL_RELATIVE_PATH}`, import.meta.url));
  const arrayBuffer = glbBytes.buffer.slice(glbBytes.byteOffset, glbBytes.byteOffset + glbBytes.byteLength);
  const gltf = await new GLTFLoader().parseAsync(arrayBuffer, '');
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const entries = chooseEntries(building, map.roads, map.entrances);
  const transform = computeCentralMosqueModelTransform(building, gltf.scene, entries);

  assert.ok(Math.abs(transform.size.x - 56.94) < 0.05, `unexpected GLB width ${transform.size.x}`);
  assert.ok(Math.abs(transform.size.y - 26.33) < 0.05, `unexpected GLB height ${transform.size.y}`);
  assert.ok(Math.abs(transform.size.z - 47.40) < 0.05, `unexpected GLB depth ${transform.size.z}`);
  assert.ok(Math.abs(transform.scaledSize.x - transform.footprint.width) < 1e-4, 'fits OSM width uniformly');
  assert.ok(Math.abs(transform.scale - 56.20 / 56.94) < 0.002, `unexpected scale ${transform.scale}`);
  assert.ok(transform.scaledSize.y > 25.5 && transform.scaledSize.y < 26.5, `height not stretched: ${transform.scaledSize.y}`);
  assert.ok(Math.abs(transform.position.y) < 1e-4, 'grounded at y=0');
  // mosque-v6 (Boss pinned Diana Chattar): rotationY = Math.PI / 2, GLB +Z entrance faces East (+X).
  assert.equal(transform.rotationY, Math.PI / 2);
  const fwdX = Math.sin(transform.rotationY), fwdZ = Math.cos(transform.rotationY);
  assert.ok(Math.abs(fwdX - 1) < 1e-6 && Math.abs(fwdZ) < 1e-6, `front should face East (+X), got (${fwdX.toFixed(6)}, ${fwdZ.toFixed(6)})`);
  assert.ok(transform.scaledSize.z <= transform.footprint.width, `rotated E-W depth ${transform.scaledSize.z} exceeds ${transform.footprint.width}`);
  assert.ok(transform.scaledSize.x <= transform.footprint.depth, `rotated N-S width ${transform.scaledSize.x} exceeds ${transform.footprint.depth}`);
  assert.match(transform.orientationAssumption, /mosque-v6/);
  assert.match(transform.orientationAssumption, /Diana Chattar/);

  // Verify loadExternalModel batches 399 GLB meshes down to <= 20 draw calls with shadows & unchanged bounds
  const model = buildCentralMosque(building, { entries });
  const loadRes = await model.loadExternalModel({
    url: './real-mosque.glb',
    gltfLoader: { loadAsync: async () => gltf },
  });
  assert.equal(loadRes.status, 'loaded');
  assert.equal(model.diagnostics.externalModel.rawMeshCount, 399);
  assert.ok(model.diagnostics.externalModel.drawCalls <= 20, `expected <= 20 batched meshes, got ${model.diagnostics.externalModel.drawCalls}`);
  const glbRoot = model.group.getObjectByName(CENTRAL_MOSQUE_GLB_NAME);
  let meshCount = 0;
  glbRoot.traverse(obj => {
    if (!obj.isMesh) return;
    meshCount++;
    assert.equal(obj.castShadow, true);
    assert.equal(obj.receiveShadow, true);
  });
  assert.equal(meshCount, model.diagnostics.externalModel.drawCalls);
  model.dispose();
});

test('loadExternalModel swaps GLB in with shadows, hides procedural fallback and overlays, and disposes cleanly', async () => {
  const parent = new THREE.Group();
  const proceduralBody = new THREE.Group();
  proceduralBody.name = 'central-mosque-procedural-body';
  const overlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
  overlay.name = 'central-mosque-prayer-carpet';
  parent.add(proceduralBody, overlay);

  const model = buildCentralMosque(building, { proceduralBodyGroup: proceduralBody });
  parent.add(model.group);
  const procMesh = model.group.children[0];
  assert.equal(procMesh.visible, true);
  assert.equal(proceduralBody.visible, true);

  const mockScene = new THREE.Group();
  const mockGeo = new THREE.BoxGeometry(56.94, 26.33, 47.4);
  mockGeo.translate(0, 26.33 / 2, 3.7);
  const mockMat = new THREE.MeshStandardMaterial();
  const mockMesh = new THREE.Mesh(mockGeo, mockMat);
  mockScene.add(mockMesh);

  let geoDisposals = 0, matDisposals = 0;
  mockGeo.addEventListener('dispose', () => geoDisposals++);
  mockMat.addEventListener('dispose', () => matDisposals++);

  const result = await model.loadExternalModel({
    url: './fake-mosque.glb',
    gltfLoader: { loadAsync: async () => ({ scene: mockScene }) },
  });
  assert.equal(result.status, 'loaded');
  assert.equal(model.diagnostics.modelSource, 'glb-v2');
  assert.equal(model.diagnostics.externalModelLoaded, true);
  assert.equal(procMesh.visible, false, 'procedural domes/arches hidden after GLB load');
  assert.equal(proceduralBody.visible, false, 'procedural OSM body hidden after GLB load');
  assert.equal(overlay.visible, false, 'Wave A interior overlay hidden after GLB load');
  const glbRoot = model.group.getObjectByName(CENTRAL_MOSQUE_GLB_NAME);
  assert.ok(glbRoot, 'GLB root attached');
  assert.equal(mockMesh.castShadow, true);
  assert.equal(mockMesh.receiveShadow, true);

  model.dispose();
  assert.equal(geoDisposals, 1);
  assert.equal(matDisposals, 1);
  overlay.geometry.dispose();
  overlay.material.dispose();
});

test('loadExternalModel keeps procedural mosque visible when GLB load fails', async () => {
  const proceduralBody = new THREE.Group();
  const model = buildCentralMosque(building, { proceduralBodyGroup: proceduralBody });
  const procMesh = model.group.children[0];
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const result = await model.loadExternalModel({
      url: './missing.glb',
      gltfLoader: { loadAsync: async () => { throw new Error('404 Not Found'); } },
    });
    assert.equal(result.status, 'fallback');
    assert.equal(model.diagnostics.modelSource, 'procedural-fallback');
    assert.equal(model.diagnostics.externalModelLoaded, false);
    assert.match(model.diagnostics.externalModelError, /404/);
    assert.equal(procMesh.visible, true);
    assert.equal(proceduralBody.visible, true);
  } finally {
    console.warn = origWarn;
    model.dispose();
  }
});
