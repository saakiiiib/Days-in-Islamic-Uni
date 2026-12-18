import { phase1HeightMap } from './helpers/phase1-height-policy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { buildRoadAppearance } from '../src/world/roads.js';
import { planVegetation } from '../src/world/vegetation.js';
import { planScenery } from '../src/world/scenery.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { buildPedestrianGraph } from '../src/navigation/graph.js';
import { buildVehicleRoutes, getVehicleNetwork } from '../src/vehicle/routes.js';
import { validateCampusPreparation, loadCampusPreparation, requestCampusPreparation } from '../src/world/prepared.js';
import { collisionFingerprint } from './helpers/integrity.js';

const bytes = readFileSync(new URL('../public/data/map.osm', import.meta.url));
const map = buildMapData(parseOsm(bytes.toString('utf8')));
map.sourceSha256 = createHash('sha256').update(bytes).digest('hex');
const trimmedMap = buildMapData(parseOsm(bytes.toString('utf8')), { trimToCampus: true });
trimmedMap.sourceSha256 = map.sourceSha256;
const packet = JSON.parse(readFileSync(new URL('../src/generated/campus-prepared.json', import.meta.url)));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

import { planReferenceVegetation } from '../src/world/referenceVegetation.js';
import { buildMainGate } from '../src/world/mainGate.js';

test('indexed planting and furniture preserve deterministic placements cleanly', () => {
  const vegetation = planVegetation(map), scenery = planScenery(map, { vegetation });
  // Vegetation fingerprint stays unchanged; scenery matches deterministic continuous perimeter generator.
  assert.equal(hash(vegetation), 'ba1b2d835451ecab15da8ba93f1ecb39b7ebccb7549e73df54721ac2ca1832e4');
  assert.deepEqual(scenery, planScenery(map, { vegetation }));
  const trimmedVegetation = planReferenceVegetation(trimmedMap);
  assert.deepEqual(packet.data.vegetation, trimmedVegetation);
  assert.deepEqual(packet.data.scenery, planScenery(trimmedMap, { vegetation: trimmedVegetation }));
});

test('prepared road polygons, walking graph and swept van routes match their source generators', () => {
  assert.deepEqual(packet.data.roads, buildRoadAppearance(trimmedMap));
  const gate = buildMainGate({ mapData: trimmedMap });
  const queries = new CampusQueries(trimmedMap, { obstacles: [...packet.data.scenery, ...gate.obstacles] });
  gate.dispose();
  const runtime = buildPedestrianGraph(trimmedMap, queries);
  const hydrated = buildPedestrianGraph(trimmedMap, queries, packet.data.pedestrianGraph);
  assert.deepEqual(hydrated.nodes, runtime.nodes);
  assert.deepEqual(hydrated.edges, runtime.edges);
  assert.deepEqual(hydrated.diagnostics, runtime.diagnostics);
  for (const node of runtime.nodes.filter((_, i) => i % 29 === 0)) {
    assert.equal(hydrated.isWalkable(node.x, node.z), runtime.isWalkable(node.x, node.z));
    const next = runtime.nodes[node.neighbors[0]?.to];
    if (next) assert.equal(hydrated.segmentWalkable([node.x, node.z], [next.x, next.z]), runtime.segmentWalkable([node.x, node.z], [next.x, next.z]));
  }
  queries.preparedVehicleNetwork = packet.data.vehicleNetwork;
  assert.deepEqual(getVehicleNetwork(trimmedMap, queries), buildVehicleRoutes(trimmedMap, queries));
});

test('prepared world preserves source collider triangles and does not mutate the cached plan', () => {
  const baseline = JSON.parse(readFileSync(new URL('./phase1-baseline.json', import.meta.url)));
  const world = buildWorld(trimmedMap, { preparedData: packet.data });
  const generated = buildWorld(trimmedMap);
  assert.deepEqual(collisionFingerprint(world.collisionGroup), collisionFingerprint(generated.collisionGroup));
  generated.dispose();
  const original = buildWorld(phase1HeightMap(map));
  assert.deepEqual(collisionFingerprint(original.collisionGroup), baseline.collision);
  original.dispose();
  assert.equal(hash(packet.data), packet.payloadSha256);
  world.dispose();
});

test('preparation requires exact map/schema identity and verifies cached payload bytes', async () => {
  assert.equal(validateCampusPreparation(packet, trimmedMap), true);
  assert.equal(validateCampusPreparation(packet, map), false);
  const fetcher = async () => new Response(JSON.stringify(packet));
  assert.deepEqual(await loadCampusPreparation(trimmedMap, { fetcher }), packet.data);
  assert.deepEqual(await loadCampusPreparation(trimmedMap, { pendingPacket: requestCampusPreparation({ fetcher }) }), packet.data);
  assert.equal(await loadCampusPreparation(map, { fetcher }), null);
  assert.equal(validateCampusPreparation({ ...packet, version: -1 }, trimmedMap), false);
  assert.equal(validateCampusPreparation(packet, { ...trimmedMap, sourceSha256: '0'.repeat(64) }), false);
  assert.equal(validateCampusPreparation(packet, { ...trimmedMap, spawn: { ...trimmedMap.spawn, x: trimmedMap.spawn.x + .01 } }), false);
  const corrupt = structuredClone(packet); corrupt.data.vegetation.trees[0].x += 1;
  assert.equal(await loadCampusPreparation(trimmedMap, { fetcher: async () => new Response(JSON.stringify(corrupt)) }), null);
  assert.equal(await loadCampusPreparation(trimmedMap, { fetcher: async () => new Response('broken') }), null);
  assert.equal(await loadCampusPreparation(trimmedMap, { fetcher: async () => new Response('', { status: 404 }) }), null);
  assert.equal(await loadCampusPreparation(trimmedMap, { fetcher: async () => { throw new Error('offline'); } }), null);
});

test('stalled optional preparation aborts and leaves runtime generation available', async () => {
  let aborted = false;
  const result = await loadCampusPreparation(trimmedMap, { timeoutMs: 10,
    fetcher: (_url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); })),
  });
  assert.equal(result, null); assert.equal(aborted, true);
});
