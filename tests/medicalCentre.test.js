import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { chooseEntries } from '../src/world/facades.js';
import { buildMedicalCentre, isMedicalCentreLandmark, MEDICAL_CENTRE_ID } from '../src/world/landmarks/medicalCentre.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
const medBuilding = map.buildings.find((b) => b.osmType === 'way' && b.id === MEDICAL_CENTRE_ID);

test('Medical Centre renders 3-storey stacked segmental arches with zero colliders and clean disposal', () => {
  assert.ok(medBuilding, 'Medical Centre way/1468680463 present in trimmed campus map');
  assert.equal(isMedicalCentreLandmark(medBuilding), true);
  assert.equal(isMedicalCentreLandmark({ osmType: 'relation', id: MEDICAL_CENTRE_ID }), false);

  const entries = chooseEntries(medBuilding, map.roads, map.entrances);
  const model = buildMedicalCentre(medBuilding, { entrances: entries, baseHeight: medBuilding.height });
  assert.equal(model.group.name, 'medical-centre-landmark');
  assert.equal(model.diagnostics.collisionObjects, 0);
  assert.equal(model.diagnostics.floors, 3);
  assert.ok(model.diagnostics.archCount >= 12, `expected stacked segmental arches, got ${model.diagnostics.archCount}`);
  const mesh = model.group.children[0];
  assert.ok(mesh.isMesh);
  for (const attr of ['position', 'normal', 'color', 'uv', 'aGlass', 'aWinSeed']) {
    assert.ok(mesh.geometry.getAttribute(attr), `missing attribute ${attr}`);
  }
  const pos = mesh.geometry.getAttribute('position').array;
  const norm = mesh.geometry.getAttribute('normal').array;
  assert.ok(pos.every(Number.isFinite) && norm.every(Number.isFinite));

  model.dispose();
  model.dispose();
  assert.equal(model.group.children.length, 0);
});
