import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { pointInPolygon, pointToSegmentDistance } from '../src/map/geometry.js';
import { wallEdges } from '../src/world/facades.js';
import { buildCentralMosque } from '../src/world/landmarks/centralMosque.js';

const rawMap = readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8');
const building = buildMapData(parseOsm(rawMap), { trimToCampus: true })
  .buildings.find(b => b.id === '1317423259');

test('photo-accurate mosque fits the actual OSM footprint with bounded multi-material geometry', () => {
  const snapshot = JSON.stringify(building), model = buildCentralMosque(building);
  const { diagnostics, group, collisionGroup, obstacles, occluderMeshes } = model;
  assert.equal(JSON.stringify(building), snapshot, 'source map data remains caller-owned');
  assert.ok(diagnostics.drawCalls >= 4 && diagnostics.drawCalls <= 8, 'batched by material into <= 8 draw calls');
  assert.equal(diagnostics.minaretTowers, 4, 'builds 2 inner portal towers + 2 outer corner towers');
  assert.equal(diagnostics.wingArchBays, 4, 'builds 2 giant loggia arch bays on each flanking wing');
  assert.equal(diagnostics.collisionObjects, 4, 'walkable ramp, landing, and 2 planter colliders');
  assert.equal(collisionGroup.children.length, 4);
  assert.equal(obstacles.length, 1);
  assert.ok(occluderMeshes.length >= 2);
  assert.ok(diagnostics.components.some(c => c.kind === 'main-dome'));
  assert.equal(diagnostics.components.filter(c => c.kind === 'main-dome').length, 1);
  const polygon = building.polygons[0];
  for (const c of diagnostics.components) {
    assert.ok(pointInPolygon(c.center, polygon));
    for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      assert.ok(pointToSegmentDistance(c.center, ring[i - 1], ring[i]) >= c.radius - 1e-5);
    }
    assert.ok(c.bottom >= building.height);
    assert.ok(c.top <= diagnostics.mainDomeTopMeters + 1e-6);
  }
  let totalVerts = 0;
  for (const mesh of group.children) {
    const positions = mesh.geometry.getAttribute('position');
    const uvs = mesh.geometry.getAttribute('uv');
    const uv1s = mesh.geometry.getAttribute('uv1');
    totalVerts += positions.count;
    assert.ok([...positions.array].every(Number.isFinite));
    assert.equal(mesh.geometry.groups.length, 0);
    assert.equal(mesh.geometry.getAttribute('color').count, positions.count);
    assert.equal(uvs.count, positions.count);
    assert.equal(uv1s.count, positions.count);
  }
  assert.ok(totalVerts > 10000 && totalVerts < 120000, 'bounded real-time vertex count');
  const box = new THREE.Box3().setFromObject(group);
  assert.ok(Math.abs(box.max.y - 27.4) < 1e-4);
  assert.match(diagnostics.layoutStatus, /photo-matched/);
  model.dispose();
});

test('central iwan portal and flanking wing loggia arches have deep 3D recessed chambers', () => {
  const model = buildCentralMosque(building);
  model.group.updateMatrixWorld(true);
  const eastEdges = wallEdges(building.polygons[0])
    .filter(e => !e.ringIndex && e.nx > 0.7 && e.length > 8)
    .sort((a, b) => b.at(b.length / 2, 0, 0)[0] - a.at(a.length / 2, 0, 0)[0]);
  const portalEdge = eastEdges[0];
  // Cast straight into the central iwan opening above the podium (y = 4.2 m)
  const origin = new THREE.Vector3(...portalEdge.at(portalEdge.length / 2, 4.2, 1.0));
  const dir = new THREE.Vector3(-portalEdge.nx, 0, -portalEdge.nz);
  const ray = new THREE.Raycaster(origin, dir, 0, 6);
  const hits = ray.intersectObject(model.group, true);
  assert.ok(hits.length > 0, 'central iwan eventually hits deep recessed threshold grilles/wall');
  assert.ok(hits[0].distance > 2.5, `iwan entrance is recessed > 2.5 m inside the portal (hit distance ${hits[0].distance.toFixed(2)} m)`);
  model.dispose();
});

test('roof height and optional main center can be changed without moving or mutating the footprint', () => {
  const first = buildCentralMosque(building, { includeFacadeArches: false });
  const center = first.diagnostics.components[0].center;
  const next = buildCentralMosque(building, { baseHeight: 12.8, mainDomeTopMeters: 30, mainDomeCenter: center });
  assert.deepEqual(next.diagnostics.components[0].center, center);
  assert.equal(next.diagnostics.baseHeight, 12.8);
  assert.equal(first.diagnostics.wingArchBays, 0);
  assert.equal(next.diagnostics.wingArchBays, 4);
  assert.ok(Math.abs(new THREE.Box3().setFromObject(next.group).max.y - 30) < 1e-4);
  assert.equal(next.diagnostics.layoutStatus, 'caller-supplied-main-center');
  first.dispose(); next.dispose();
});

test('resources are disposed exactly once and detached without disposing caller resources', () => {
  const model = buildCentralMosque(building), parent = new THREE.Group(), mesh = model.group.children[0];
  const colliderParent = new THREE.Group();
  parent.add(model.group);
  colliderParent.add(model.collisionGroup);
  let geometryDisposals = 0, materialDisposals = 0;
  mesh.geometry.addEventListener('dispose', () => geometryDisposals++);
  mesh.material.addEventListener('dispose', () => materialDisposals++);
  model.dispose(); model.dispose();
  assert.equal(geometryDisposals, 1); assert.equal(materialDisposals, 1);
  assert.equal(model.group.children.length, 0); assert.equal(parent.children.length, 0);
  assert.equal(model.collisionGroup.children.length, 0); assert.equal(colliderParent.children.length, 0);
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

test('world integrates one mosque model, hides dummy extrusion visually, preserves Phase 1 colliders, and owns lifetime', async () => {
  const { buildWorld } = await import('../src/world/buildWorld.js');
  const { collisionFingerprint } = await import('./helpers/integrity.js');
  const { phase1HeightMap } = await import('./helpers/phase1-height-policy.js');
  const baseline = JSON.parse(readFileSync(new URL('./phase1-baseline.json', import.meta.url), 'utf8'));
  const rawParsed = buildMapData(parseOsm(rawMap));
  const phase1World = buildWorld(phase1HeightMap(rawParsed));
  assert.deepEqual(collisionFingerprint(phase1World.collisionGroup), baseline.collision);
  phase1World.dispose();

  const map = buildMapData(parseOsm(rawMap), { trimToCampus: true });
  const world = buildWorld(map);
  assert.equal(world.landmarkModels.filter(m => m.diagnostics.osmId === '1317423259').length, 1);
  assert.ok(world.group.getObjectByName('central-mosque-landmark'));
  assert.equal(world.collisionGroup.getObjectByName('central-mosque-staircase-colliders'), undefined);
  assert.ok(world.scenery.collisionGroup.getObjectByName('central-mosque-staircase-colliders'));
  assert.ok(world.scenery.obstacles.some(o => o.id === 'central-mosque-grand-staircase'));
  const model = world.landmarkModels.find(m => m.diagnostics.osmId === '1317423259');
  const mesh = model.group.children[0];
  let disposals = 0; mesh.geometry.addEventListener('dispose', () => disposals++);
  world.dispose(); assert.equal(disposals, 1); assert.equal(model.group.parent, null);
});
