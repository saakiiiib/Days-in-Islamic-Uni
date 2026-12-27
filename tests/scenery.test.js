import { phase1HeightMap } from './helpers/phase1-height-policy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseOsm, buildMapData, pointToSegmentDistance } from '../src/map/index.js';
import { planScenery, sceneryAllowed, buildScenery, PROP_DIMENSIONS } from '../src/world/scenery.js';
import { horizontalUVs, facadeUVs, ensureBatchUVs, applyWorldAssets } from '../src/world/assets.js';
import { buildingGeometry, geometryMaterialPart } from '../src/world/geometry.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { collisionFingerprint, checksum } from './helpers/integrity.js';

import { MAIN_GATE_CONFIG, computeMainGateReturnWallHits } from '../src/world/mainGate.js';
const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));

test('solid scenery is deterministic, capped, source-hub anchored and outside exclusion corridors', () => {
  const result = planScenery(map);
  assert.deepEqual(result, planScenery(map)); assert.ok(result.length > 80 && result.length <= 340);
  const lamps = result.filter(p => p.kind === 'lamp');
  assert.ok(lamps.length >= 60, `expected expanded roadside/plaza lamps, got ${lamps.length}`);
  const diana = (map.greens ?? []).find(g => /diana\s*chattar/i.test(g.name ?? ''));
  assert.ok(diana, 'Diana Chattar should exist in map greens');
  assert.ok(lamps.some(l => diana.polygons.some(poly => poly[0].some(pt => Math.hypot(pt[0] - l.x, pt[1] - l.z) < 40))), 'Diana Chattar area should have lamp coverage');
  for (const kind of Object.keys(PROP_DIMENSIONS)) assert.ok(result.some(p => p.kind === kind), kind);
  for (const p of result) {
    assert.equal(p.source, 'illustrative'); assert.ok(sceneryAllowed(p, map));
    assert.deepEqual(p.polygon[0], p.polygon.at(-1)); assert.equal(p.height, PROP_DIMENSIONS[p.kind].height);
    assert.ok(p.kind === 'fence' ? p.boundaryId === map.campus.id : p.hubId);
  }
  assert.ok(planScenery(map, { cap: 12 }).length <= 12);
});

test('continuous illustrative masonry perimeter wall follows OSM 237819447 at y=0 with road/entrance openings', () => {
  const trimmed = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const props = planScenery(trimmed);
  const fences = props.filter(p => p.kind === 'fence');
  assert.ok(fences.length >= 80, `expected continuous perimeter segments, got ${fences.length}`);
  assert.equal(new Set(fences.map(f => f.edgeIndex)).size, 22, 'all 22 boundary edges covered');

  for (const prop of fences) {
    const distance = Math.min(...trimmed.campus.polygons.flatMap(p => p[0].slice(1).map((b, i) => pointToSegmentDistance([prop.x, prop.z], p[0][i], b))));
    assert.ok(distance < 1e-6);
    assert.ok(Math.abs(prop.x - trimmed.bounds.minX) > 1 && Math.abs(prop.z - trimmed.bounds.maxZ) > 1);
  }

  // Opening around OSM entrance Node 12193096330 and Main Gate frontage between return intersections
  const node12193096330 = trimmed.entrances.find(e => String(e.id) === '12193096330');
  assert.ok(node12193096330, 'OSM entrance node 12193096330 must exist');
  const minDistToEntrance = Math.min(...fences.map(f => pointToSegmentDistance([node12193096330.x, node12193096330.z], f.start, f.end)));
  assert.ok(minDistToEntrance > 4.0, `Node 12193096330 opening must stay clear, got ${minDistToEntrance.toFixed(2)} m`);

  const hits = computeMainGateReturnWallHits(trimmed, MAIN_GATE_CONFIG, 35.0);
  const cornerDist = Math.hypot(hits.left.world[0] - MAIN_GATE_CONFIG.position.x, hits.left.world[1] - MAIN_GATE_CONFIG.position.z);
  assert.ok(cornerDist > 40);
  assert.equal(
    fences.some(f => pointToSegmentDistance([MAIN_GATE_CONFIG.position.x, MAIN_GATE_CONFIG.position.z], f.start, f.end) < 25),
    false,
    'eastern Main Gate frontage must stay open between return intersections'
  );
});

test('scenery remains a separate solid collider layer and nearby furniture uses hysteresis', () => {
  const scenery = buildScenery(map);
  assert.equal(scenery.collisionGroup.children.length, scenery.obstacles.length);
  assert.equal(scenery.group.children.some(m => !m.isInstancedMesh), false);
  assert.ok(scenery.meshes.length < scenery.obstacles.length);
  const fenceMesh = scenery.group.getObjectByName('scenery-fence');
  assert.ok(fenceMesh?.geometry, 'wall instanced mesh present');
  fenceMesh.geometry.computeBoundingBox();
  assert.ok(Math.abs(fenceMesh.geometry.boundingBox.min.y) < 1e-6, 'wall prototype rests cleanly at y=0');
  assert.ok(scenery.group.getObjectByName('scenery-fence-piers'), 'corner/interval masonry piers instanced');
  const bulbMesh = scenery.group.getObjectByName('scenery-lamp-bulbs');
  const poolMesh = scenery.group.getObjectByName('scenery-lamp-pools');
  assert.ok(bulbMesh?.isInstancedMesh, 'lamp bulbs rendered as InstancedMesh');
  assert.ok(poolMesh?.isInstancedMesh, 'lamp ground pools rendered as InstancedMesh');
  assert.ok(scenery.lightGroup?.isGroup && scenery.lightGroup.name === 'scenery-lamp-lights');
  const pointLights = scenery.lightGroup.children.filter(c => c.isPointLight);
  assert.equal(pointLights.length, 10, '10 pooled PointLights');
  scenery.setNightLighting(0);
  assert.equal(bulbMesh.material.emissiveIntensity, 0);
  assert.equal(poolMesh.visible, false);
  assert.ok(pointLights.every(l => l.intensity === 0));
  const lampTarget = scenery.obstacles.find(o => o.kind === 'lamp');
  scenery.setNightLighting(1);
  scenery.update(lampTarget);
  assert.equal(bulbMesh.material.emissiveIntensity, 3.0);
  assert.equal(poolMesh.material.opacity, 0.72);
  assert.equal(poolMesh.material.polygonOffset, true);
  assert.equal(poolMesh.visible, true);
  const activeLights = pointLights.filter(l => l.visible && l.intensity === 62.0 && Math.abs(l.position.y - 3.75) < 1e-6);
  const dormantLights = pointLights.filter(l => !l.visible && l.intensity === 0);
  assert.equal(activeLights.length, 4, 'caps active PointLights at 4 for shader performance');
  assert.equal(dormantLights.length, 6, 'hides unused pooled PointLights');
  const expectedTipX = lampTarget.x + Math.cos(lampTarget.yaw) * 2.2;
  const expectedTipZ = lampTarget.z - Math.sin(lampTarget.yaw) * 2.2;
  assert.ok(pointLights.some(l => Math.hypot(l.position.x - expectedTipX, l.position.z - expectedTipZ) < 1e-4), 'nearest PointLight snaps to lamp arm tip');
  scenery.update({ x: 10000, z: 10000 }); assert.ok(scenery.meshes.every(m => !m.visible));
  const p = scenery.obstacles[0]; scenery.update(p); assert.ok(scenery.meshes.some(m => m.visible));
  scenery.dispose();
  assert.equal(scenery.lightGroup.children.length, 0);
});

test('surface and facade UVs retain metre-scaled texture coordinates without moving vertices', () => {
  const plane = new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), before = [...plane.attributes.position.array];
  horizontalUVs(plane, 4); assert.deepEqual([...plane.attributes.position.array], before);
  assert.equal(Math.abs(plane.attributes.uv.getX(0) - plane.attributes.uv.getX(1)), 2);
  const polygon = [[[0, 0], [12, 0], [12, 8], [0, 8], [0, 0]]];
  const extrusion = buildingGeometry(polygon, 9.6), walls = geometryMaterialPart(extrusion, 1);
  const wallPositions = [...walls.attributes.position.array]; facadeUVs(walls, polygon, 2);
  assert.deepEqual([...walls.attributes.position.array], wallPositions);
  assert.ok([...walls.attributes.uv.array].every(Number.isFinite));
  assert.ok(Math.max(...walls.attributes.uv.array) > 4);
  walls.deleteAttribute('uv1'); ensureBatchUVs(walls); assert.equal(walls.attributes.uv1.count, walls.attributes.position.count);
  plane.dispose(); extrusion.dispose(); walls.dispose();
});

test('batched textured world preserves the canonical map collider and roof/wall UV attributes', () => {
  const baseline = JSON.parse(readFileSync(new URL('./phase1-baseline.json', import.meta.url)));
  const world = buildWorld(phase1HeightMap(map));
  assert.deepEqual(collisionFingerprint(world.collisionGroup), baseline.collision);
  assert.ok(world.scenery.collisionGroup.children.length > 40);
  for (const mesh of world.buildingMeshes) {
    assert.equal(mesh.geometry.attributes.uv.count, mesh.geometry.attributes.position.count);
    assert.equal(mesh.geometry.attributes.uv1.count, mesh.geometry.attributes.position.count);
  }
  world.dispose();
});

test('CC0 runtime asset variants and local glTF dependencies are present, checksummed and within budget', () => {
  const root = new URL('../public/visual/', import.meta.url), manifest = JSON.parse(readFileSync(new URL('manifest.json', root)));
  assert.equal(manifest.license, 'CC0-1.0'); assert.ok(manifest.sources.length >= 10);
  assert.ok(manifest.variants['1024'] < 12_000_000 && manifest.variants['512'] < 6_000_000);
  for (const file of manifest.files) { const bytes = readFileSync(new URL(file.path, root)); assert.equal(checksum(bytes), file.sha256); assert.equal(bytes.length, file.bytes); }
  for (const variant of ['1024', '512']) {
    const gltf = JSON.parse(readFileSync(new URL(`${variant}/painted-wooden-bench.gltf`, root)));
    const folder = new URL(`${variant}/`, root);
    for (const entry of [...gltf.buffers, ...gltf.images]) { assert.equal(/^https?:/.test(entry.uri), false); assert.ok(readFileSync(new URL(entry.uri, folder)).length); }
    assert.equal(gltf.accessors[gltf.meshes[0].primitives[0].indices].count / 3, 630);
  }
});

test('missing optional visual assets preserve visible fallback materials and furniture without document access', async () => {
  const world = { materials: {}, scenery: {} };
  const state = await applyWorldAssets(world, { baseURL: './missing/', mobile: true });
  assert.equal(state.variant, '512'); assert.equal(state.failed.length, 6); assert.equal(state.loaded.length, 0);
});
