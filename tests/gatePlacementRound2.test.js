import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { MAIN_GATE_CONFIG, buildMainGate } from '../src/world/mainGate.js';
import { planCorridorDecals, CORRIDOR_PERF_PRESETS } from '../src/world/corridorPolish.js';

function readGlb(rel) {
  const buf = readFileSync(new URL(rel, import.meta.url));
  assert.equal(buf.readUInt32LE(0), 0x46546c67);
  assert.equal(buf.readUInt32LE(4), 2);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const sceneNodes = new Set((gltf.scenes?.[0]?.nodes ?? []).map((i) => gltf.nodes[i]?.name));
  const byName = new Map(gltf.nodes.map((n) => [n.name, n]));
  return { gltf, sceneNodes, byName, byteLength: buf.byteLength };
}

function worldToGateLocal(wx, wz) {
  const dx = wx - MAIN_GATE_CONFIG.position.x;
  const dz = wz - MAIN_GATE_CONFIG.position.z;
  const c = Math.cos(MAIN_GATE_CONFIG.yaw);
  const s = Math.sin(MAIN_GATE_CONFIG.yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}

test('Satellite Round 2 placement fixes match MEASUREMENTS.md within <= 1 m in main-gate-surroundings.glb', () => {
  const { sceneNodes, byName, gltf } = readGlb('../public/assets/models/main-gate-surroundings.glb');

  // 1. Duplicate highway, old shoulders, rectangular grass seam, and fake southern ring are detached
  for (const name of [
    'Floor_CampusGrassBase',
    'Floor_HighwayN704',
    'Highway_Shoulder_Near',
    'Highway_Shoulder_Far',
    'Front_BrickTreeRing_L',
    'Front_BrickTreeSoil_L',
  ]) {
    assert.equal(sceneNodes.has(name), false, `${name} must be removed from scene`);
  }

  // 2. Alpona Mandala moved from (2.2, -11.2) -> (-0.8, -19.8)
  const alpona = byName.get('Floor_AlponaMandala');
  assert.ok(Math.abs(alpona.translation[0] - (-0.8)) < 0.25, `alpona lx=${alpona.translation[0]}`);
  assert.ok(Math.abs(alpona.translation[2] - (-19.8)) < 0.25, `alpona lz=${alpona.translation[2]}`);

  // 3. Hero Krishnachura island moved from (9.8, 11.6) -> OSM 1317423293 (-2.19, 21.23) and enlarged (~7.5 m)
  const curb = byName.get('Front_KrishnachuraCurbOuter');
  assert.ok(Math.abs(curb.translation[0] - (-2.19)) < 0.25, `island lx=${curb.translation[0]}`);
  assert.ok(Math.abs(curb.translation[2] - 21.23) < 0.25, `island lz=${curb.translation[2]}`);
  const curbPosAcc = gltf.accessors[gltf.meshes[curb.mesh].primitives[0].attributes.POSITION];
  const curbDiaX = curbPosAcc.max[0] - curbPosAcc.min[0];
  assert.ok(curbDiaX >= 7.0 && curbDiaX <= 8.0, `island diameter ${curbDiaX.toFixed(2)} m should be ~7.5 m`);

  // 4. Tree_L_Front1 tucked sideways into southern belt (lx <= -20)
  const lFront = byName.get('Tree_L_Front1_BaseWhite');
  assert.ok(lFront.translation[0] <= -20.5, `Tree_L_Front1 lx=${lFront.translation[0]}`);

  // 5. Highway utility poles moved outward to roadside shoulder (~32.5 m)
  for (let i = 0; i < 4; i++) {
    const pole = byName.get(`Highway_Pole_${i}`);
    assert.ok(Math.abs(pole.translation[2] - 32.5) < 0.25, `Highway_Pole_${i} lz=${pole.translation[2]}`);
  }

  // 6. Highway-edge trees Far3 & Far4 cleared from entrance opening & 34 m east camera
  const far3 = byName.get('Tree_HW_Far3_Trunk');
  const far4 = byName.get('Tree_HW_Far4_Trunk');
  assert.ok(far3.translation[0] <= -22, `Tree_HW_Far3 lx=${far3.translation[0]}`);
  assert.ok(far4.translation[0] >= 24, `Tree_HW_Far4 lx=${far4.translation[0]}`);
  assert.ok(Math.hypot(far3.translation[0] - (-10.51), far3.translation[2] - 32.34) > 10, '34m east camera clear');
  for (let i = 1; i <= 6; i++) {
    const tr = byName.get(`Tree_HW_Far${i}_Trunk`);
    assert.ok(tr.translation[2] < 32.2, `Tree_HW_Far${i} lz=${tr.translation[2]} must stay clear of highway near edge 33.8`);
  }

  // 7. Northern Wall_R_* rotated ~36° outward around (9.55, 0)
  const pier6 = byName.get('Wall_R_Pier_6');
  assert.ok(pier6.translation[2] > 10.5 && pier6.translation[0] > 24 && pier6.translation[0] < 28,
    `Wall_R_Pier_6 should angle outward to ~(26.3, 12.1), got (${pier6.translation[0].toFixed(2)}, ${pier6.translation[2].toFixed(2)})`);
  assert.ok(Array.isArray(pier6.rotation), 'Wall_R_Pier_6 carries outward rotation quaternion');
});

test('Highway boundary barrier stays outside widened N704 [33.8..44.6] and crosswalk moves to highway ~(29, 36)', () => {
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const gate = buildMainGate({ mapData: map });
  const barrier = gate.obstacles.find((o) => o.id === 'highway-boundary-barrier');
  assert.ok(barrier);
  const [, bz] = worldToGateLocal(barrier.x, barrier.z);
  assert.ok(bz >= 44.8, `barrier lz=${bz.toFixed(2)} must sit clear past highway far edge 44.6`);
  gate.dispose();

  const decals = planCorridorDecals(CORRIDOR_PERF_PRESETS.desktop);
  assert.ok(decals.crosswalks.length >= 4);
  for (const s of decals.crosswalks) {
    const [lx, lz] = worldToGateLocal(s.x, s.z);
    assert.ok(Math.abs(lx - 29.0) < 1.0, `zebra lx=${lx.toFixed(2)} should sit near 29`);
    assert.ok(lz >= 34.0 && lz <= 44.0, `zebra lz=${lz.toFixed(2)} must sit on highway`);
  }
});
