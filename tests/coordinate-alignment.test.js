import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseOsm, buildMapData, pointInMultiPolygon, pointToSegmentDistance } from '../src/map/index.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { CampusSideCharacters } from '../src/world/sideCharacters.js';
import { MONUMENT_OSM_WAYS } from '../src/world/landmarks/monumentsPlaza.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });

test('map.osm parses all five in-campus monument, fountain and artwork ways cleanly', () => {
  const byId = new Map((map.monuments ?? []).map(m => [m.id, m]));
  for (const wayId of Object.values(MONUMENT_OSM_WAYS)) {
    const feature = byId.get(wayId);
    assert.ok(feature, `expected way/${wayId} in map.monuments`);
    assert.ok(feature.polygons.length > 0 && feature.polygons[0][0].length >= 4);
    assert.ok(Number.isFinite(feature.center[0]) && Number.isFinite(feature.center[1]));
  }
});

test('heritage monuments and solid colliders match real OSM centroids and relative distances', () => {
  const world = buildWorld(map);
  const plaza = world.monumentsPlaza;
  const queries = new CampusQueries(map, { obstacles: world.scenery.obstacles });
  const byOsm = new Map(map.monuments.map(m => [m.id, m]));

  const meshByPlacement = {
    'mukta-bangla': 'mukta-bangla',
    'shaheed-minar': 'shaheed-minar',
    'martyrs-memorial': 'martyrs-memorial',
    'sotota-fountain': 'sotota-fountain',
  };

  for (const p of plaza.placements) {
    const osm = byOsm.get(p.osmWayId);
    const obj = plaza.group.getObjectByName(meshByPlacement[p.id]);
    assert.ok(obj, `object ${p.id} present in monumentsPlaza`);
    const pos = obj.position;
    assert.ok(Math.hypot(pos.x - osm.center[0], pos.z - osm.center[1]) < 0.05,
      `${p.id} world position matches OSM center`);
    assert.equal(queries.discClear(p.x, p.z, 0.35), false, `${p.id} solid collider blocks walking through monument core`);
  }

  // Verify southern monument complex relative distances match OSM polygons within 0.05 m
  const sm = byOsm.get(MONUMENT_OSM_WAYS.shaheedMinar).center;
  const sf = byOsm.get(MONUMENT_OSM_WAYS.sototaFountain).center;
  const mm = byOsm.get(MONUMENT_OSM_WAYS.martyrsMemorial).center;
  const smPlacement = plaza.placements.find(p => p.id === 'shaheed-minar');
  const sfPlacement = plaza.placements.find(p => p.id === 'sotota-fountain');
  const mmPlacement = plaza.placements.find(p => p.id === 'martyrs-memorial');
  assert.ok(Math.abs(Math.hypot(smPlacement.x - sfPlacement.x, smPlacement.z - sfPlacement.z) - Math.hypot(sm[0] - sf[0], sm[1] - sf[1])) < 0.05);
  assert.ok(Math.abs(Math.hypot(mmPlacement.x - sfPlacement.x, mmPlacement.z - sfPlacement.z) - Math.hypot(mm[0] - sf[0], mm[1] - sf[1])) < 0.05);
  assert.ok(Math.abs(Math.hypot(smPlacement.x - mmPlacement.x, smPlacement.z - mmPlacement.z) - Math.hypot(sm[0] - mm[0], sm[1] - mm[1])) < 0.05);

  // Verify Diana Chattar gardens (1317423287 & 1317423288) no longer hold misplaced vertical monuments
  const dianaNorth = map.greens.find(g => g.id === '1317423288');
  for (const p of plaza.placements) {
    assert.equal(pointInMultiPolygon([p.x, p.z], dianaNorth.polygons), false, `${p.id} must not be misplaced inside Diana Chattar`);
  }

  // Verify world.labelAnchors exposes monument labels at real OSM coords without mutating map.places
  for (const p of plaza.placements) {
    const label = world.labelAnchors.find(a => a.id === `monuments:${p.osmWayId}`);
    assert.ok(label, `labelAnchor for ${p.id} present`);
    assert.equal(label.x, p.x);
    assert.equal(label.z, p.z);
  }
  assert.equal(map.places.some(p => p.kind === 'monument'), false);

  world.dispose();
});

test('all side characters spawn and patrol clear of buildings and close to their anchored OSM landmarks', () => {
  const world = buildWorld(map);
  const queries = new CampusQueries(map, { obstacles: world.scenery.obstacles });
  const side = new CampusSideCharacters(queries, map);

  assert.equal(side.characters.length, 5);
  for (const ch of side.characters) {
    const x = ch.model.position.x, z = ch.model.position.z;
    assert.ok(queries.discClear(x, z, 0.4), `${ch.id} spawn (${x.toFixed(1)}, ${z.toFixed(1)}) must clear buildings/water/obstacles`);
    assert.equal(map.buildings.some(b => pointInMultiPolygon([x, z], b.polygons)), false, `${ch.id} must not spawn inside a building`);
    if (ch.waypointB) {
      assert.ok(queries.discClear(ch.waypointB.x, ch.waypointB.z, 0.4), `${ch.id} waypointB must clear obstacles`);
      assert.ok(queries.segmentClear([ch.waypointA.x, ch.waypointA.z], [ch.waypointB.x, ch.waypointB.z], 0.35),
        `${ch.id} patrol segment must not cross walls`);
    }

    const b = map.buildings.find(x2 => String(x2.id) === String(ch.anchorId));
    if (b) {
      let edgeDist = Infinity;
      for (const poly of b.polygons) for (const ring of poly) for (let i = 1; i < ring.length; i++) {
        edgeDist = Math.min(edgeDist, pointToSegmentDistance([x, z], ring[i - 1], ring[i]));
      }
      assert.ok(edgeDist <= 12, `${ch.id} must stand right outside OSM building ${ch.anchorId} (got ${edgeDist.toFixed(1)} m)`);
    } else {
      const e = map.entrances.find(x2 => String(x2.id) === String(ch.anchorId));
      const dist = Math.hypot(x - e.x, z - e.z);
      assert.ok(dist <= 30, `${ch.id} must be anchored near OSM entrance ${ch.anchorId} (got ${dist.toFixed(1)} m)`);
    }
  }

  side.dispose();
  world.dispose();
});

test('Main Gate aligns to OSM Entrance Node 9027931168 when built with mapData', () => {
  const world = buildWorld(map);
  const gateNode = map.entrances.find(e => e.id === '9027931168');
  const rig = world.mainGate.group.getObjectByName('main-gate-rig');
  assert.ok(gateNode && rig);
  assert.ok(Math.hypot(rig.position.x - gateNode.x, rig.position.z - gateNode.z) < 0.05);
  world.dispose();
});
