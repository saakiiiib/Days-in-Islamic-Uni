import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGateStreetscape,
  GATE_HIGHWAY_WIDTH,
  GATE_WALL_CONNECTOR,
  GATE_ISLAND_CENTER,
  GATE_OPPOSITE_OSM_BUILDINGS,
  GATE_WHITE_STALL,
  sampleHighwayCenterLz,
} from '../src/world/gateStreetscape.js';
import { buildMainGate } from '../src/world/mainGate.js';

test('gateStreetscape builds <= 5 batched meshes including shops, stall, and signs', () => {
  const streetscape = createGateStreetscape({ textureSize: 256 });
  assert.ok(streetscape.drawCalls <= 5);
  let meshCount = 0;
  let solidTris = 0;
  streetscape.group.traverse((o) => {
    if (o.isMesh) {
      meshCount++;
      assert.equal(o.castShadow, false);
      if (o.name === 'gate-streetscape-solid') {
        solidTris = o.geometry.getAttribute('position').count / 3;
      }
    }
  });
  assert.equal(meshCount, 5);
  assert.ok(solidTris > 1500, `expected opposite shops/stalls/vehicles in solid batch, got ${solidTris} tris`);
  assert.equal(GATE_OPPOSITE_OSM_BUILDINGS.length, 7);
  assert.ok(Math.abs(GATE_WHITE_STALL.cx - 5.35) < 0.1 && Math.abs(GATE_WHITE_STALL.cz - 26.5) < 0.1);
  streetscape.dispose();
  assert.equal(streetscape.group.children.length, 0);
});

test('widened N704 highway matches satellite centerline, width, and north bend', () => {
  assert.ok(GATE_HIGHWAY_WIDTH >= 10.0 && GATE_HIGHWAY_WIDTH <= 11.0);
  const lz0 = sampleHighwayCenterLz(0);
  assert.ok(Math.abs(lz0 - 38.99) < 0.2, `expected lz ~39.0 at lx=0, got ${lz0}`);
  const lzNorth = sampleHighwayCenterLz(50);
  assert.ok(lzNorth < lz0 - 3.0, `expected north bend past lx=12, got lz(50)=${lzNorth}`);
  const lzSouth = sampleHighwayCenterLz(-100);
  assert.ok(lzSouth > lz0 + 1.5, `expected south drift toward +lz, got lz(-100)=${lzSouth}`);
});

test('northern wall connector bridges Wall_R_Pier_6 to boundary without gap', () => {
  assert.ok(Math.abs(GATE_WALL_CONNECTOR.x0 - 26.26) < 0.1);
  assert.ok(Math.abs(GATE_WALL_CONNECTOR.z0 - 12.14) < 0.1);
  assert.ok(Math.abs(GATE_WALL_CONNECTOR.x1 - 35.0) < 0.1);
  assert.ok(Math.abs(GATE_ISLAND_CENTER.lx - -2.19) < 0.05);
  assert.ok(Math.abs(GATE_ISLAND_CENTER.lz - 21.23) < 0.05);
});

test('mainGate adds matching colliders for relocated island and white-roofed stall', () => {
  const gate = buildMainGate();
  const islandObs = gate.obstacles.find((o) => o.id === 'forecourt-krishnachura-island');
  const stallObs = gate.obstacles.find((o) => o.id === 'forecourt-white-stall');
  assert.ok(islandObs, 'missing forecourt-krishnachura-island obstacle');
  assert.ok(stallObs, 'missing forecourt-white-stall obstacle');
  gate.dispose();
});
