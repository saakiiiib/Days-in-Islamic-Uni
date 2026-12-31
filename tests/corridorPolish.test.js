import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { MAIN_GATE_CONFIG, buildMainGate } from '../src/world/mainGate.js';
import { MURAL_CENTER, EXCAVATOR_START_POS, TOOL_TABLE_POS } from '../src/bongo/muralMission.js';
import { buildMonumentsPlaza } from '../src/world/landmarks/monumentsPlaza.js';
import { buildScenery } from '../src/world/scenery.js';
import { parseOsm, buildMapData } from '../src/map/index.js';
import {
  CORRIDOR_GLB_PLACEMENTS,
  CORRIDOR_PERF_PRESETS,
  DIANA_CHATTAR_LAWN_OFFSET_Y,
  DIANA_CHATTAR_PRELOAD_DIST,
  MAIN_GATE_GLB_RELATIVE_PATH,
  MAIN_GATE_PLASTER_MAX_ENV_INTENSITY,
  MAIN_GATE_PLASTER_MIN_ROUGHNESS,
  MAIN_GATE_SIGN_EMISSIVE_DAY,
  MAIN_GATE_SIGN_Z_OFFSET,
  MAIN_GATE_WINDOW_GLASS_Z_OFFSET,
  MAIN_GATE_WINDOW_GRILLE_Z_OFFSET,
  MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH,
  DIANA_CHATTAR_GLB_RELATIVE_PATH,
  applyGlbPolishRules,
  createCorridorPolish,
  isCorridorPointClear,
  planCorridorDecals,
  planCorridorGreenery,
  resolveCorridorAssetUrl,
  resolveCorridorPreset,
} from '../src/world/corridorPolish.js';

const RAW_SIZES = Object.freeze({
  'main-gate.glb': 4_716_204,
  'main-gate-surroundings.glb': 9_364_080,
  'diana-chattar.glb': 5_565_352,
});

const UNSUPPORTED_DECODER_RE = /draco|meshopt|basisu|ktx2|ktx_basis/i;

function readGlbJson(relativePath) {
  const buf = readFileSync(new URL(relativePath, import.meta.url));
  assert.ok(buf.byteLength >= 20, `${relativePath}: GLB shorter than 20 bytes`);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, `${relativePath}: invalid GLB magic`);
  assert.equal(buf.readUInt32LE(4), 2, `${relativePath}: expected glTF version 2`);
  const totalLen = buf.readUInt32LE(8);
  assert.equal(totalLen, buf.byteLength, `${relativePath}: header length mismatch`);
  assert.equal(totalLen & 3, 0, `${relativePath}: total length not 4-byte aligned`);

  const jsonLen = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, `${relativePath}: missing JSON chunk`);
  assert.equal(jsonLen & 3, 0, `${relativePath}: JSON chunk not 4-byte aligned`);
  assert.ok(20 + jsonLen <= buf.byteLength, `${relativePath}: JSON chunk out of bounds`);

  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen;
  let binLen = 0;
  if (binOff + 8 <= buf.byteLength) {
    binLen = buf.readUInt32LE(binOff);
    assert.equal(buf.readUInt32LE(binOff + 4), 0x004e4942, `${relativePath}: invalid BIN chunk`);
    assert.equal(binLen & 3, 0, `${relativePath}: BIN chunk not 4-byte aligned`);
    assert.equal(binOff + 8 + binLen, buf.byteLength, `${relativePath}: BIN chunk length mismatch`);
  }
  return { gltf, byteLength: buf.byteLength, binLength: binLen };
}

function makeMesh(name, { x = 0, y = 0, z = 0, w = 1, h = 1, d = 1, metalness = 0.05, roughness = 0.85, emissiveIntensity = 0 } = {}) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({ metalness, roughness, emissiveIntensity });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  return mesh;
}

function makeMockMainGateGltf() {
  const scene = new THREE.Group();
  scene.add(makeMesh('COL_center_pavilion'));
  scene.add(makeMesh('COL_pillar_VR_in'));
  scene.add(makeMesh('VehArch_L_Col_01'));
  scene.add(makeMesh('Floodlight_L_Bulb', { emissiveIntensity: 2.5 }));
  const leftGlass = makeMesh('Center_WinGlass_-1.3_1.15', { x: -1.3, y: 1.62, z: -1.18 });
  leftGlass.material.name = 'Gate_WindowGlass';
  leftGlass.material.side = THREE.DoubleSide;
  scene.add(leftGlass);
  scene.add(makeMesh('Center_WinGrilleV_-1.3_1.15_0.00', { x: -1.3, y: 1.62, z: -1.205 }));
  return { scene, animations: [] };
}

function makeMockSurroundingsGltf() {
  const scene = new THREE.Group();
  scene.add(makeMesh('COL_ground_floor'));
  scene.add(makeMesh('COL_boundary_wall_L'));
  scene.add(makeMesh('Floor_HighwayN704'));
  scene.add(makeMesh('Floor_AsphaltRoadPlaza'));
  scene.add(makeMesh('Highway_Shoulder_Near'));
  scene.add(makeMesh('Env_HedgesAndBushes_01'));
  scene.add(makeMesh('Wall_L_Bay01'));
  return { scene, animations: [] };
}

function makeMockDianaGltf() {
  const scene = new THREE.Group();
  scene.add(makeMesh('COL_Diana_Ground'));
  scene.add(makeMesh('COL_Bench_01'));
  scene.add(makeMesh('Diana_Mural_WhitePlinthDeck'));
  scene.add(makeMesh('Diana_Mural_TerracottaApron'));
  scene.add(makeMesh('Diana_Island1_Lawn', { y: 0.2 }));
  scene.add(makeMesh('Diana_AsphaltRoad_SCurveNetwork'));
  scene.add(makeMesh('Diana_Central_DirtWalkway'));
  scene.add(makeMesh('Diana_Admin_DropoffBay'));
  scene.add(makeMesh('Diana_Bollards_Body', { x: 16, y: 0.5, z: 4 }));
  scene.add(makeMesh('Diana_Bollards_LanternGlow', { x: 16, y: 0.9, z: 4, emissiveIntensity: 3.0 }));
  scene.add(makeMesh('Diana_Trees_ShirishCanopy', { x: 16, y: 4, z: 6 }));
  // Outer prop > 58 m from local corridor center (16, 0)
  scene.add(makeMesh('Diana_Outer_Bench', { x: -60, y: 0.5, z: 0 }));
  return { scene, animations: [] };
}

function makeDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('Step 7 real GLBs: valid glTF 2.0, WebP + quantization, FLOAT32 positions, required node names, and <=50% budget', () => {
  const specs = [
    {
      name: 'main-gate.glb',
      rel: '../public/assets/models/main-gate.glb',
      requiredNodes: ['COL_center_pavilion', 'COL_front_planter', 'COL_pillar_VR_in', 'COL_pillar_VR_out'],
      maxBytes: RAW_SIZES['main-gate.glb'] * 0.58,
    },
    {
      name: 'main-gate-surroundings.glb',
      rel: '../public/assets/models/main-gate-surroundings.glb',
      requiredNodes: ['COL_ground_floor', 'COL_boundary_wall_L', 'Floor_AsphaltRoadPlaza', 'Floor_AlponaMandala'],
      removedSceneNodes: ['Floor_CampusGrassBase', 'Floor_HighwayN704', 'Highway_Shoulder_Near', 'Highway_Shoulder_Far', 'Front_BrickTreeRing_L', 'Front_BrickTreeSoil_L'],
      maxBytes: RAW_SIZES['main-gate-surroundings.glb'] * 0.45,
    },
    {
      name: 'diana-chattar.glb',
      rel: '../public/assets/models/diana-chattar.glb',
      requiredNodes: ['COL_Diana_Ground', 'Diana_Mural_WhitePlinthDeck', 'Diana_Mural_TerracottaApron', 'Diana_Island1_Lawn', 'Diana_AsphaltRoad_SCurveNetwork'],
      maxBytes: RAW_SIZES['diana-chattar.glb'] * 0.45,
    },
  ];

  let mgCombined = 0;
  let totalCombined = 0;

  for (const spec of specs) {
    const { gltf, byteLength } = readGlbJson(spec.rel);
    totalCombined += byteLength;
    if (spec.name !== 'diana-chattar.glb') mgCombined += byteLength;

    assert.ok(byteLength <= spec.maxBytes, `${spec.name}: ${byteLength} B exceeds cap ${Math.floor(spec.maxBytes)} B`);

    const used = gltf.extensionsUsed ?? [];
    const required = gltf.extensionsRequired ?? [];
    assert.ok(used.includes('EXT_texture_webp'), `${spec.name}: missing EXT_texture_webp`);
    assert.ok(required.includes('EXT_texture_webp'), `${spec.name}: EXT_texture_webp not required`);
    assert.ok(used.includes('KHR_mesh_quantization'), `${spec.name}: missing KHR_mesh_quantization`);
    for (const ext of [...used, ...required]) {
      assert.equal(UNSUPPORTED_DECODER_RE.test(ext), false, `${spec.name}: unsupported decoder extension ${ext}`);
    }

    for (const im of gltf.images ?? []) {
      assert.equal(im.mimeType, 'image/webp', `${spec.name}: image ${im.name ?? ''} must be image/webp`);
    }

    // Verify all POSITION accessors remain FLOAT32 VEC3 (5126) and NORMALs are quantized INT8 (5120)
    const compSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
    const typeCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    for (const mesh of gltf.meshes ?? []) {
      for (const prim of mesh.primitives ?? []) {
        const posAcc = gltf.accessors[prim.attributes.POSITION];
        assert.equal(posAcc.componentType, 5126, `${spec.name}: POSITION must stay FLOAT32`);
        assert.equal(posAcc.type, 'VEC3', `${spec.name}: POSITION must be VEC3`);
        if (typeof prim.attributes.NORMAL === 'number') {
          const nAcc = gltf.accessors[prim.attributes.NORMAL];
          assert.equal(nAcc.componentType, 5120, `${spec.name}: NORMAL must be quantized INT8`);
          assert.equal(nAcc.normalized, true, `${spec.name}: NORMAL must be normalized`);
        }
      }
    }
    for (const acc of gltf.accessors ?? []) {
      if (typeof acc.bufferView !== 'number') continue;
      const bv = gltf.bufferViews[acc.bufferView];
      const elemSize = compSizes[acc.componentType] * typeCounts[acc.type];
      const stride = bv.byteStride ?? elemSize;
      const end = (acc.byteOffset ?? 0) + (acc.count > 0 ? (acc.count - 1) * stride + elemSize : 0);
      assert.ok(end <= bv.byteLength, `${spec.name}: accessor exceeds bufferView`);
    }

    const nodeNames = new Set((gltf.nodes ?? []).map((n) => n.name));
    for (const reqNode of spec.requiredNodes) {
      assert.ok(nodeNames.has(reqNode), `${spec.name}: missing required node ${reqNode}`);
    }
    if (spec.removedSceneNodes?.length) {
      const sceneNodeNames = new Set((gltf.scenes?.[0]?.nodes ?? []).map((ni) => gltf.nodes[ni]?.name));
      for (const rem of spec.removedSceneNodes) {
        assert.equal(sceneNodeNames.has(rem), false, `${spec.name}: removed node ${rem} must not be attached to scene`);
      }
    }
  }

  const rawMg = RAW_SIZES['main-gate.glb'] + RAW_SIZES['main-gate-surroundings.glb'];
  const rawAll = rawMg + RAW_SIZES['diana-chattar.glb'];
  assert.ok(mgCombined <= rawMg * 0.45, `Main Gate + Surroundings combined ${mgCombined} B exceeds 45% of ${rawMg} B`);
  assert.ok(totalCombined <= rawAll * 0.45, `All 3 corridor GLBs combined ${totalCombined} B exceeds 45% of ${rawAll} B`);
});

test('Placement parity and URL resolution match MAIN_GATE_CONFIG and MURAL_CENTER', () => {
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGate.x, MAIN_GATE_CONFIG.position.x);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGate.y, MAIN_GATE_CONFIG.position.y);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGate.z, MAIN_GATE_CONFIG.position.z);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGate.yaw, MAIN_GATE_CONFIG.yaw);

  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGateSurroundings.x, MAIN_GATE_CONFIG.position.x);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGateSurroundings.z, MAIN_GATE_CONFIG.position.z);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.mainGateSurroundings.yaw, MAIN_GATE_CONFIG.yaw);

  assert.equal(CORRIDOR_GLB_PLACEMENTS.dianaChattar.x, MURAL_CENTER.x);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.dianaChattar.y, 0);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.dianaChattar.z, MURAL_CENTER.z);
  assert.equal(CORRIDOR_GLB_PLACEMENTS.dianaChattar.yaw, 0);

  assert.equal(
    resolveCorridorAssetUrl(MAIN_GATE_GLB_RELATIVE_PATH, '/Days-in-Islamic-Uni/'),
    '/Days-in-Islamic-Uni/assets/models/main-gate.glb'
  );
  assert.equal(resolveCorridorAssetUrl(DIANA_CHATTAR_GLB_RELATIVE_PATH, './'), './assets/models/diana-chattar.glb');
});

test('applyGlbPolishRules hides COL_*/mural decks, shifts Diana_Island1_Lawn, gates shadows, and collects sprayables', () => {
  const mg = makeMockMainGateGltf();
  const surr = makeMockSurroundingsGltf();
  const diana = makeMockDianaGltf();

  const mgStats = applyGlbPolishRules('main-gate', mg.scene, CORRIDOR_PERF_PRESETS.desktop);
  assert.equal(mgStats.hiddenCount, 2);
  assert.equal(mg.scene.getObjectByName('COL_center_pavilion').visible, false);
  assert.equal(mg.scene.getObjectByName('COL_pillar_VR_in').visible, false);
  assert.equal(mg.scene.getObjectByName('VehArch_L_Col_01').castShadow, true);
  assert.equal(mg.scene.getObjectByName('Floodlight_L_Bulb').material.emissiveIntensity, 0.85);
  const leftGlass = mg.scene.getObjectByName('Center_WinGlass_-1.3_1.15');
  const leftGrille = mg.scene.getObjectByName('Center_WinGrilleV_-1.3_1.15_0.00');
  assert.ok(Math.abs(leftGlass.position.z - (-1.18 - MAIN_GATE_WINDOW_GLASS_Z_OFFSET)) < 1e-6);
  assert.ok(Math.abs(leftGrille.position.z - (-1.205 - MAIN_GATE_WINDOW_GRILLE_Z_OFFSET)) < 1e-6);
  assert.equal(leftGlass.receiveShadow, false);
  assert.equal(leftGlass.material.side, THREE.FrontSide);
  assert.equal(leftGlass.material.polygonOffset, true);
  applyGlbPolishRules('main-gate', mg.scene, CORRIDOR_PERF_PRESETS.desktop);
  assert.ok(Math.abs(leftGlass.position.z - (-1.18 - MAIN_GATE_WINDOW_GLASS_Z_OFFSET)) < 1e-6);

  const surrStats = applyGlbPolishRules('main-gate-surroundings', surr.scene, CORRIDOR_PERF_PRESETS.desktop);
  assert.equal(surrStats.hiddenCount, 2);
  assert.equal(surrStats.sprayableMeshes.length, 3);
  for (const name of ['Floor_HighwayN704', 'Floor_AsphaltRoadPlaza', 'Highway_Shoulder_Near']) {
    const mesh = surr.scene.getObjectByName(name);
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.receiveShadow, true);
    assert.equal(mesh.material.polygonOffset, true);
  }
  assert.equal(surr.scene.getObjectByName('Env_HedgesAndBushes_01').castShadow, false);

  const dianaStats = applyGlbPolishRules('diana-chattar', diana.scene, CORRIDOR_PERF_PRESETS.desktop);
  assert.equal(dianaStats.hiddenCount, 4);
  assert.equal(diana.scene.getObjectByName('COL_Diana_Ground').visible, false);
  assert.equal(diana.scene.getObjectByName('Diana_Mural_WhitePlinthDeck').visible, false);
  assert.equal(diana.scene.getObjectByName('Diana_Mural_TerracottaApron').visible, false);

  const lawn = diana.scene.getObjectByName('Diana_Island1_Lawn');
  assert.ok(Math.abs(lawn.position.y - (0.2 + DIANA_CHATTAR_LAWN_OFFSET_Y)) < 1e-6);
  // Idempotent on second call
  applyGlbPolishRules('diana-chattar', diana.scene, CORRIDOR_PERF_PRESETS.desktop);
  assert.ok(Math.abs(lawn.position.y - (0.2 + DIANA_CHATTAR_LAWN_OFFSET_Y)) < 1e-6);

  assert.equal(diana.scene.getObjectByName('Diana_AsphaltRoad_SCurveNetwork').castShadow, false);
  assert.equal(diana.scene.getObjectByName('Diana_Central_DirtWalkway').castShadow, false);
  assert.equal(diana.scene.getObjectByName('Diana_Admin_DropoffBay').castShadow, false);
  assert.equal(diana.scene.getObjectByName('Diana_Outer_Bench').castShadow, false);
  assert.equal(diana.scene.getObjectByName('Diana_Bollards_Body').castShadow, false);

  // Phone preset disables decorative/small-prop shadow casting
  const phoneDiana = makeMockDianaGltf();
  applyGlbPolishRules('diana-chattar', phoneDiana.scene, CORRIDOR_PERF_PRESETS.phone);
  assert.equal(phoneDiana.scene.getObjectByName('Diana_Bollards_Body').castShadow, false);
  assert.equal(phoneDiana.scene.getObjectByName('Diana_Trees_ShirishCanopy').castShadow, true);

  for (const root of [mg.scene, surr.scene, diana.scene, phoneDiana.scene]) {
    root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
});

test('Procedural fallback, partial failure rollback, single-flight dedupe, retry cooldown, and swap-in preserve Days colliders', async (t) => {
  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const mainGate = buildMainGate({ mapData: map });
  const scenery = buildScenery(map);
  const plaza = buildMonumentsPlaza(map);
  const scene = new THREE.Scene();
  const world = { mainGate, scenery, monumentsPlaza: plaza, materials: { asphalt: new THREE.MeshStandardMaterial() } };

  const gateColliderCount = mainGate.collisionGroup.children.length;
  const sprayables = new Set();
  let mode = 'partial-fail';
  let loadCalls = { gate: 0, surr: 0, diana: 0 };

  const polish = createCorridorPolish({
    scene,
    world,
    mapData: map,
    touch: false,
    retryCooldownSec: 2.0,
    onSprayableChange: (op, meshes) => {
      for (const m of meshes) {
        if (op === 'add') sprayables.add(m);
        else sprayables.delete(m);
      }
    },
    loadGlb: async (rel) => {
      if (rel === MAIN_GATE_GLB_RELATIVE_PATH) {
        loadCalls.gate++;
        if (mode === 'partial-fail') return makeMockMainGateGltf();
        return makeMockMainGateGltf();
      }
      if (rel === MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH) {
        loadCalls.surr++;
        if (mode === 'partial-fail') throw new Error('network drop');
        return makeMockSurroundingsGltf();
      }
      if (rel === DIANA_CHATTAR_GLB_RELATIVE_PATH) {
        loadCalls.diana++;
        if (mode === 'partial-fail') return null;
        return makeMockDianaGltf();
      }
      return null;
    },
  });

  t.after(() => {
    polish.dispose();
    mainGate.dispose();
    scenery.dispose();
    plaza.dispose();
    world.materials.asphalt.dispose();
  });

  // Partial failure keeps procedural Main Gate visible and leaves zero orphaned GLBs
  const partialRes = await polish.loadMainGatePack();
  assert.equal(partialRes.status, 'fallback');
  assert.equal(polish.mainGateStatus, 'failed');
  assert.equal(mainGate.proceduralVisualsVisible, true);
  assert.equal(polish.glbMainGateGroup.children.length, 0);

  // Diana failure respects retry cooldown via update()
  polish.update({ x: MURAL_CENTER.x + 10, z: MURAL_CENTER.z }, 0.1);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(polish.dianaStatus, 'failed');
  assert.equal(scenery.dianaChattarSuppressed, false);
  assert.equal(loadCalls.diana, 1);

  polish.update({ x: MURAL_CENTER.x + 10, z: MURAL_CENTER.z }, 0.5);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(loadCalls.diana, 1, 'retry cooldown prevents immediate thrashing');

  // Full success swaps Main Gate and Diana Chattar cleanly while preserving colliders
  mode = 'ok';
  const [p1, p2] = [polish.loadMainGatePack(), polish.loadMainGatePack()];
  assert.ok(p1 === p2, 'single-flight dedupe for loadMainGatePack');
  const mgRes = await p1;
  assert.equal(mgRes.status, 'loaded');
  assert.equal(mainGate.proceduralVisualsVisible, false);
  assert.equal(mainGate.colliderProfile, 'bongo');
  assert.equal(mainGate.collisionGroup.children.length, 16);
  assert.equal(polish.glbMainGateGroup.children.length, 2);

  // After cooldown passes (stepped in clamped <=0.25s frames), update() loads Diana Chattar lazily
  for (let i = 0; i < 10; i++) {
    polish.update({ x: MURAL_CENTER.x + DIANA_CHATTAR_PRELOAD_DIST - 5, z: MURAL_CENTER.z }, 0.25);
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(polish.dianaStatus, 'loaded');
  assert.equal(scenery.dianaChattarSuppressed, true);
  assert.ok(sprayables.size >= 6, `expected >= 6 sprayables, got ${sprayables.size}`);

  // Zero-Point mural suppression helper keeps drawCalls at 8 and toggles cleanly
  assert.equal(plaza.diagnostics.drawCalls, 8);
  assert.equal(plaza.setZeroPointMuralSuppressed(true), true);
  assert.equal(plaza.group.getObjectByName('zero-point-mural').visible, false);
  assert.equal(plaza.setZeroPointMuralSuppressed(false), false);
  assert.equal(plaza.group.getObjectByName('zero-point-mural').visible, true);

  // Dispose restores fallback visibility, v4 colliders, and unregisters sprayables
  polish.dispose();
  assert.equal(mainGate.proceduralVisualsVisible, true);
  assert.equal(mainGate.colliderProfile, 'v4');
  assert.equal(mainGate.collisionGroup.children.length, gateColliderCount);
  assert.equal(scenery.dianaChattarSuppressed, false);
  assert.equal(sprayables.size, 0);
});

test('Desktop vs phone presets strictly enforce lower budgets, clearances, and decal flags', (t) => {
  const desktopPreset = resolveCorridorPreset(false);
  const phonePreset = resolveCorridorPreset(true);
  assert.equal(desktopPreset.name, 'desktop');
  assert.equal(phonePreset.name, 'phone');
  assert.ok(phonePreset.textureSize < desktopPreset.textureSize);
  assert.ok(phonePreset.shrubCount < desktopPreset.shrubCount);
  assert.ok(phonePreset.hedgeCount < desktopPreset.hedgeCount);
  assert.ok(phonePreset.grassTuftCount < desktopPreset.grassTuftCount);
  assert.ok(phonePreset.planterCount < desktopPreset.planterCount);
  assert.ok(phonePreset.decalWeatherCount < desktopPreset.decalWeatherCount);
  assert.ok(phonePreset.decalBorderCount < desktopPreset.decalBorderCount);
  assert.equal(phonePreset.decorativeCastShadow, false);
  assert.equal(phonePreset.smallPropCastShadow, false);
  assert.ok(phonePreset.maxGlbShadowDist < desktopPreset.maxGlbShadowDist);

  const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });
  const deskGreenery = planCorridorGreenery(map, null, desktopPreset);
  const phoneGreenery = planCorridorGreenery(map, null, phonePreset);
  assert.ok(phoneGreenery.shrubs.length <= phonePreset.shrubCount);
  assert.ok(phoneGreenery.shrubs.length < deskGreenery.shrubs.length);
  assert.ok(phoneGreenery.grassTufts.length < deskGreenery.grassTufts.length);

  // Key spawns/parking/mural footprint stay completely clear of greenery
  assert.equal(isCorridorPointClear(MAIN_GATE_CONFIG.exteriorSpawn.x, MAIN_GATE_CONFIG.exteriorSpawn.z, map), false);
  assert.equal(isCorridorPointClear(MAIN_GATE_CONFIG.busParking.x, MAIN_GATE_CONFIG.busParking.z, map), false);
  assert.equal(isCorridorPointClear(MURAL_CENTER.x, MURAL_CENTER.z, map), false);
  assert.equal(isCorridorPointClear(EXCAVATOR_START_POS.x, EXCAVATOR_START_POS.z, map), false);
  assert.equal(isCorridorPointClear(TOOL_TABLE_POS.x, TOOL_TABLE_POS.z, map), false);

  const scene = new THREE.Scene();
  const polish = createCorridorPolish({ scene, mapData: map, touch: true });
  t.after(() => polish.dispose());

  assert.ok(polish.drawCallOverhead <= phonePreset.maxDrawCallOverhead);
  const shrubMesh = polish.greeneryGroup.getObjectByName('corridor-shrubs');
  const hedgeMesh = polish.greeneryGroup.getObjectByName('corridor-hedges');
  const planterMesh = polish.greeneryGroup.getObjectByName('corridor-plaza-planters');
  assert.equal(shrubMesh.castShadow, false);
  assert.equal(hedgeMesh.castShadow, false);
  assert.equal(planterMesh, undefined, 'boxy plaza planters must stay clear of Diana Chattar apron');
  assert.equal(shrubMesh.matrixAutoUpdate, false);

  const decals = planCorridorDecals(phonePreset);
  assert.ok(decals.crosswalks.length <= phonePreset.decalCrosswalkCount);
  for (const child of polish.decalsGroup.children) {
    assert.equal(child.castShadow, false);
    assert.equal(child.receiveShadow, true);
    assert.equal(child.material.polygonOffset, true);
    assert.equal(child.material.polygonOffsetFactor, -1);
    assert.equal(child.material.polygonOffsetUnits, -1);
    assert.equal(child.material.depthWrite, false);
    assert.equal(child.matrixAutoUpdate, false);
  }
});

test('In-flight dispose releases late-arriving GLBs and restores backed-up materials idempotently', async (t) => {
  const gateDef = makeDeferred();
  const surrDef = makeDeferred();
  const dianaDef = makeDeferred();
  const scene = new THREE.Scene();
  const asphalt = new THREE.MeshStandardMaterial({ roughness: 0.77, envMapIntensity: 0.19 });
  const world = { materials: { asphalt } };

  const polish = createCorridorPolish({
    scene,
    world,
    touch: false,
    loadGlb: (rel) => {
      if (rel === MAIN_GATE_GLB_RELATIVE_PATH) return gateDef.promise;
      if (rel === MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH) return surrDef.promise;
      return dianaDef.promise;
    },
  });
  t.after(() => {
    polish.dispose();
    asphalt.dispose();
  });

  // Start async loads, then dispose BEFORE promises resolve
  const gateP = polish.loadMainGatePack();
  const dianaP = polish.loadDianaChattar();

  const lateGate = makeMockMainGateGltf();
  const lateSurr = makeMockSurroundingsGltf();
  const lateDiana = makeMockDianaGltf();
  let disposedLateGeos = 0;
  let disposedLateMats = 0;
  for (const root of [lateGate.scene, lateSurr.scene, lateDiana.scene]) {
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.addEventListener('dispose', () => { disposedLateGeos++; });
      o.material.addEventListener('dispose', () => { disposedLateMats++; });
    });
  }

  polish.dispose();
  polish.dispose();
  assert.equal(asphalt.roughness, 0.77);
  assert.equal(asphalt.envMapIntensity, 0.19);
  assert.equal(scene.children.length, 0);

  gateDef.resolve(lateGate);
  surrDef.resolve(lateSurr);
  dianaDef.resolve(lateDiana);

  const [r1, r2] = await Promise.all([gateP, dianaP]);
  assert.equal(r1.status, 'disposed');
  assert.equal(r2.status, 'disposed');
  assert.equal(disposedLateGeos, 25, 'every late-arriving geometry disposed');
  assert.equal(disposedLateMats, 25, 'every late-arriving material disposed');
  assert.equal(polish.glbMainGateGroup.children.length, 0);
  assert.equal(polish.glbDianaGroup.children.length, 0);
});

test('Main Gate signage decals harden depth/shadow/backlight and Diana ground enables polygonOffset', async (t) => {
  const texSign = new THREE.Texture();
  const texPlaque = new THREE.Texture();
  const signMesh = makeMesh('Center_SignFront', { z: 1.218 });
  signMesh.material.map = texSign;
  const plaqueMesh = makeMesh('Center_PlaquePhoto', { z: 1.215 });
  plaqueMesh.material.map = texPlaque;
  const floodlight = makeMesh('Floodlight_L_Bulb', { emissiveIntensity: 2.5 });

  const gateScene = new THREE.Group();
  gateScene.add(signMesh, plaqueMesh, floodlight);

  applyGlbPolishRules('main-gate', gateScene, CORRIDOR_PERF_PRESETS.desktop);
  applyGlbPolishRules('main-gate', gateScene, CORRIDOR_PERF_PRESETS.desktop);

  for (const [mesh, baseZ, tex] of [[signMesh, 1.218, texSign], [plaqueMesh, 1.215, texPlaque]]) {
    assert.equal(mesh.castShadow, false);
    assert.ok(Math.abs(mesh.position.z - (baseZ + MAIN_GATE_SIGN_Z_OFFSET)) < 1e-6);
    assert.equal(mesh.material.polygonOffset, true);
    assert.equal(mesh.material.polygonOffsetFactor, -2);
    assert.equal(mesh.material.polygonOffsetUnits, -2);
    assert.equal(mesh.material.emissiveMap, tex);
    assert.equal(mesh.material.emissive.getHex(), 0xffffff);
    assert.equal(mesh.material.emissiveIntensity, MAIN_GATE_SIGN_EMISSIVE_DAY);
  }
  assert.equal(floodlight.material.emissiveIntensity, 0.85);

  const diana = makeMockDianaGltf();
  applyGlbPolishRules('diana-chattar', diana.scene, CORRIDOR_PERF_PRESETS.desktop);
  for (const name of ['Diana_AsphaltRoad_SCurveNetwork', 'Diana_Central_DirtWalkway', 'Diana_Admin_DropoffBay']) {
    const mesh = diana.scene.getObjectByName(name);
    assert.equal(mesh.material.polygonOffset, true);
    assert.equal(mesh.material.polygonOffsetFactor, -1);
    assert.equal(mesh.material.polygonOffsetUnits, -1);
  }

  const polish = createCorridorPolish({
    scene: new THREE.Scene(),
    loadGlb: async (rel) => {
      if (rel === MAIN_GATE_GLB_RELATIVE_PATH) return { scene: gateScene, animations: [] };
      if (rel === MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH) return makeMockSurroundingsGltf();
      return null;
    },
  });
  t.after(() => {
    polish.dispose();
    diana.scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  });

  await polish.loadMainGatePack();
  polish.applyTimeOfDay({ timeOfDay: 'golden', emissiveBoost: 0 });
  assert.equal(signMesh.material.emissiveIntensity, MAIN_GATE_SIGN_EMISSIVE_DAY);
  assert.equal(plaqueMesh.material.emissiveIntensity, MAIN_GATE_SIGN_EMISSIVE_DAY);
  assert.equal(floodlight.material.emissiveIntensity, 0.08);

  polish.applyTimeOfDay({ timeOfDay: 'dusk', emissiveBoost: 1 });
  assert.equal(signMesh.material.emissiveIntensity, 0.42);
  assert.equal(floodlight.material.emissiveIntensity, 0.65);

  polish.applyTimeOfDay({ timeOfDay: 'night', emissiveBoost: 1 });
  assert.equal(signMesh.material.emissiveIntensity, 0.62);
  assert.equal(floodlight.material.emissiveIntensity, 0.85);
});

test('Main Gate Gate_WeatheredPlaster enforces roughness >= 0.88 and restrained envMapIntensity', (t) => {
  const { gltf } = readGlbJson('../public/assets/models/main-gate.glb');
  const plasterGlbMat = (gltf.materials ?? []).find((m) => m.name === 'Gate_WeatheredPlaster');
  assert.ok(plasterGlbMat, 'Gate_WeatheredPlaster material missing from main-gate.glb');
  assert.equal(plasterGlbMat.pbrMetallicRoughness?.metallicFactor ?? 1, 0);
  const glbRoughnessFactor = plasterGlbMat.pbrMetallicRoughness?.roughnessFactor ?? 1;
  assert.ok(glbRoughnessFactor >= MAIN_GATE_PLASTER_MIN_ROUGHNESS);

  const texRough = new THREE.Texture();
  const mappedArch = makeMesh('VehArch_L_ArchFront', { roughness: 0.72, metalness: 0 });
  mappedArch.material.name = 'Gate_WeatheredPlaster';
  mappedArch.material.roughnessMap = texRough;
  mappedArch.material.envMapIntensity = 1.0;

  const plainArch = makeMesh('PedArch_L_ArchFront', { roughness: 0.72, metalness: 0 });
  plainArch.material.name = 'Gate_WeatheredPlaster';
  plainArch.material.envMapIntensity = 1.0;

  const gateScene = new THREE.Group();
  gateScene.add(mappedArch, plainArch);

  t.after(() => {
    texRough.dispose();
    gateScene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  });

  applyGlbPolishRules('main-gate', gateScene, CORRIDOR_PERF_PRESETS.desktop);
  applyGlbPolishRules('main-gate', gateScene, CORRIDOR_PERF_PRESETS.desktop);

  assert.equal(mappedArch.material.roughness, 1.0);
  assert.ok(mappedArch.material.envMapIntensity <= MAIN_GATE_PLASTER_MAX_ENV_INTENSITY);
  assert.ok(plainArch.material.roughness >= MAIN_GATE_PLASTER_MIN_ROUGHNESS);
  assert.ok(plainArch.material.envMapIntensity <= MAIN_GATE_PLASTER_MAX_ENV_INTENSITY);
});
