import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createMuralHero } from '../src/bongo/muralHero.js';
import { createHujurCharacter, disposeCampusCharacter } from '../src/player/campusCharacters.js';
import {
  batchMuralStructure,
  MURAL_HIDE_PATTERN,
  MURAL_SPRAYABLE_PATTERN,
} from '../src/bongo/world/batchMuralStructure.js';

const MATERIAL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
];

function disposeGltf(gltf) {
  if (!gltf?.scene) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  gltf.scene.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        materials.add(mat);
        for (const key of MATERIAL_TEX_KEYS) {
          if (mat[key]?.dispose) textures.add(mat[key]);
        }
      }
    }
  });
  for (const tex of textures) {
    tex.image?.close?.();
    tex.dispose();
  }
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
  gltf.scene.clear?.();
  if (Array.isArray(gltf.animations)) gltf.animations.length = 0;
}

/**
 * Parse a real GLB in Node without retaining embedded WebP Blobs in Node's global
 * Blob registry or triggering undici's HTTP/Stream stack via fetch(blob:...).
 */
async function parseRealGlb(relativePath) {
  let glbBuffer = readFileSync(new URL(relativePath, import.meta.url));
  const arrayBuffer = glbBuffer.buffer.slice(glbBuffer.byteOffset, glbBuffer.byteOffset + glbBuffer.byteLength);
  glbBuffer = null;

  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevImage = globalThis.Image;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  const prevFetch = globalThis.fetch;

  const trackedUrls = new Set();
  let urlSeq = 0;

  // Node has no DOM image decoder; stub createImageBitmap and Image (for EXT_texture_webp detectSupport).
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  globalThis.Image = class MockImage {
    constructor() {
      this.width = 1;
      this.height = 1;
      this.onload = null;
      this.onerror = null;
      this._src = '';
    }
    get src() { return this._src; }
    set src(value) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
  };
  URL.createObjectURL = () => {
    const url = `blob:mural-test-${++urlSeq}`;
    trackedUrls.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    if (trackedUrls.delete(url)) return;
    if (typeof prevRevokeObjectURL === 'function') {
      return prevRevokeObjectURL.call(URL, url);
    }
  };
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url;
    if (typeof url === 'string' && trackedUrls.has(url)) {
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: { get: () => 'image/webp' },
        blob: async () => ({ size: 0, type: 'image/webp' }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    if (typeof prevFetch === 'function') return prevFetch(input, init);
    throw new Error(`Unexpected fetch during parseRealGlb: ${url}`);
  };
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;

  try {
    const loader = new GLTFLoader();
    return await loader.parseAsync(arrayBuffer, '');
  } finally {
    for (const url of trackedUrls) {
      URL.revokeObjectURL(url);
    }
    trackedUrls.clear();
    THREE.Cache.clear();
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
    if (prevFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = prevFetch;
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevImage === undefined) delete globalThis.Image;
    else globalThis.Image = prevImage;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

/**
 * Inspect a GLB v2 binary header and JSON chunk directly without instantiating
 * hundreds of Three.js Mesh/BufferGeometry objects in Node RAM.
 */
function readGlbJson(relativePath) {
  const buf = readFileSync(new URL(relativePath, import.meta.url));
  assert.ok(buf.byteLength >= 20, `${relativePath}: GLB shorter than 20 bytes`);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const totalLen = buf.readUInt32LE(8);
  assert.equal(magic, 0x46546c67, `${relativePath}: invalid GLB magic`);
  assert.equal(version, 2, `${relativePath}: expected glTF version 2`);
  assert.equal(totalLen, buf.byteLength, `${relativePath}: header length mismatch`);
  assert.equal(totalLen & 3, 0, `${relativePath}: total length not 4-byte aligned`);

  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  assert.equal(jsonType, 0x4e4f534a, `${relativePath}: missing JSON chunk`);
  assert.equal(jsonLen & 3, 0, `${relativePath}: JSON chunk not 4-byte aligned`);
  assert.ok(20 + jsonLen <= buf.byteLength, `${relativePath}: JSON chunk out of bounds`);

  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binOff = 20 + jsonLen;
  let binLen = 0;
  if (binOff + 8 <= buf.byteLength) {
    binLen = buf.readUInt32LE(binOff);
    const binType = buf.readUInt32LE(binOff + 4);
    assert.equal(binType, 0x004e4942, `${relativePath}: invalid BIN chunk`);
    assert.equal(binLen & 3, 0, `${relativePath}: BIN chunk not 4-byte aligned`);
    assert.equal(binOff + 8 + binLen, buf.byteLength, `${relativePath}: BIN chunk length mismatch`);
  }
  return { gltf, byteLength: buf.byteLength, binLength: binLen };
}

function assertUnitScale(node, label) {
  if (!node.scale) return;
  assert.ok(Math.abs(node.scale[0] - 1) < 1e-6, `${label} scale[0]=${node.scale[0]}`);
  assert.ok(Math.abs(node.scale[1] - 1) < 1e-6, `${label} scale[1]=${node.scale[1]}`);
  assert.ok(Math.abs(node.scale[2] - 1) < 1e-6, `${label} scale[2]=${node.scale[2]}`);
}

function assertFloat32PositionRecursive(gltf, nodeIdx, label) {
  const node = gltf.nodes[nodeIdx];
  if (typeof node.mesh === 'number') {
    const mesh = gltf.meshes[node.mesh];
    assert.ok(mesh, `${label} missing mesh index ${node.mesh}`);
    for (const prim of mesh.primitives ?? []) {
      const posIdx = prim.attributes?.POSITION;
      assert.equal(typeof posIdx, 'number', `${label} primitive missing POSITION accessor`);
      const acc = gltf.accessors[posIdx];
      assert.ok(acc, `${label} missing POSITION accessor ${posIdx}`);
      assert.equal(acc.componentType, 5126, `${label} POSITION must remain FLOAT32 (5126)`);
      assert.equal(acc.type, 'VEC3', `${label} POSITION must be VEC3`);
      const bv = gltf.bufferViews[acc.bufferView];
      assert.ok(bv, `${label} POSITION missing bufferView ${acc.bufferView}`);
      assert.ok((acc.byteOffset ?? 0) + acc.count * 12 <= bv.byteLength, `${label} POSITION exceeds bufferView`);
    }
  }
  for (const childIdx of node.children ?? []) {
    assertFloat32PositionRecursive(gltf, childIdx, `${label}/child_${childIdx}`);
  }
}

test('real mural-structure.glb strips dead nodes and batches 94 nodes (83 visible) down to <=16 draw calls preserving COL_* and Step/Plinth sprayables, and mural-shards.json has 936 shards', async () => {
  const gltf = await parseRealGlb('../public/assets/models/mural-structure.glb');
  const extraGeos = new Set();
  try {
    const colliders = [];
    const sprayableMeshes = [];
    const deadNodes = [];

    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      if (/^COL_/i.test(obj.name)) {
        colliders.push(obj.name);
        obj.visible = false;
        return;
      }
      if (/^(Mural_Tile_|Mural_Backing|Rubble_Prefab)/i.test(obj.name)) {
        deadNodes.push(obj.name);
      }
      if (MURAL_HIDE_PATTERN.test(obj.name)) {
        obj.visible = false;
        return;
      }
      if (MURAL_SPRAYABLE_PATTERN.test(obj.name)) sprayableMeshes.push(obj);
    });

    const { sprayableMeshes: batchedSprayable, stats } = batchMuralStructure(gltf.scene, {
      sprayableMeshes,
    });
    for (const mesh of sprayableMeshes) {
      if (mesh?.geometry) extraGeos.add(mesh.geometry);
    }
    for (const mesh of batchedSprayable) {
      if (mesh?.geometry) extraGeos.add(mesh.geometry);
    }

    assert.equal(deadNodes.length, 0, `expected 0 dead nodes in mural-structure.glb, found ${deadNodes.slice(0, 5)}`);
    assert.equal(colliders.length, 11);
    assert.equal(stats.rawNodes, 94);
    assert.equal(stats.hiddenNodesSkipped, 11);
    assert.equal(stats.hiddenSkipped, 11);
    assert.equal(stats.visibleInputMeshes, 83);
    assert.ok(stats.visibleMergedDrawCalls <= 16, `expected <= 16 draw calls, got ${stats.visibleMergedDrawCalls}`);
    assert.ok(batchedSprayable.length >= 1, `expected >= 1 sprayable mesh, got ${batchedSprayable.length}`);

    let visibleMeshes = 0;
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      let cur = obj;
      let visible = true;
      while (cur) {
        if (cur.visible === false) { visible = false; break; }
        if (cur === gltf.scene) break;
        cur = cur.parent;
      }
      if (!visible) return;
      visibleMeshes++;
      assert.equal(obj.castShadow, true);
      assert.equal(obj.receiveShadow, true);
    });
    assert.equal(visibleMeshes, stats.visibleMergedDrawCalls);

    const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/mural-shards.json', import.meta.url), 'utf8'));
    assert.equal(manifest.count, 936);
    assert.equal(manifest.shards.length, 936);
  } finally {
    disposeGltf(gltf);
    for (const geo of extraGeos) geo.dispose();
  }
});

test('Step 2 real assets: Hujur has Hand_R_Socket and Weapon_Socket and mounts sledgehammer.glb with shadows (no student-hero.glb)', async () => {
  let hujur = null;
  let hammerGltf = null;
  let hero = null;
  try {
    hujur = createHujurCharacter({ scale: 0.81 });
    hujur.rotation.y = Math.PI;
    const playerGroup = new THREE.Group();
    playerGroup.name = 'HujurStudent';
    playerGroup.add(hujur);
    hammerGltf = await parseRealGlb('../public/assets/models/sledgehammer.glb');

    assert.ok(playerGroup.getObjectByName('Hand_R_Socket'), 'Hand_R_Socket exists on Hujur');
    assert.ok(playerGroup.getObjectByName('Weapon_Socket'), 'Weapon_Socket exists on Hujur');

    hero = createMuralHero({ playerGroup, hammerGltf });
    assert.ok(hero);
    assert.equal(hero.socketName, 'Weapon_Socket');
    assert.equal(hero.hammerHolder.parent === hero.socket, true);

    let hammerMeshes = 0;
    hammerGltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      hammerMeshes++;
      assert.equal(obj.castShadow, true);
      assert.equal(obj.receiveShadow, true);
    });
    assert.ok(hammerMeshes >= 1, 'sledgehammer.glb contains meshes with shadows enabled');
  } finally {
    hero?.dispose?.();
    disposeGltf(hammerGltf);
    disposeCampusCharacter(hujur);
  }
});

test('Step 3 real assets: tool-table, concrete-breaker, spray-can mount on Hujur sockets with shadows', async () => {
  const tableGltf = await parseRealGlb('../public/assets/models/tool-table.glb');
  try {
    for (const name of ['ToolTable_Mesh', 'Slot_Hammer', 'Slot_Breaker', 'Slot_Spray', 'COL_ToolTable']) {
      assert.ok(tableGltf.scene.getObjectByName(name), `tool-table.glb missing node ${name}`);
    }
  } finally {
    disposeGltf(tableGltf);
  }

  let hujur = null;
  let hammerGltf = null;
  let breakerGltf = null;
  let sprayGltf = null;
  let hero = null;
  try {
    hujur = createHujurCharacter({ scale: 0.81 });
    hujur.rotation.y = Math.PI;
    const playerGroup = new THREE.Group();
    playerGroup.name = 'HujurStudent';
    playerGroup.add(hujur);
    hammerGltf = await parseRealGlb('../public/assets/models/sledgehammer.glb');
    breakerGltf = await parseRealGlb('../public/assets/models/concrete-breaker.glb');
    sprayGltf = await parseRealGlb('../public/assets/models/spray-can.glb');

    assert.ok(breakerGltf.scene.getObjectByName('ConcreteBreaker_Root'), 'concrete-breaker.glb missing ConcreteBreaker_Root');
    assert.ok(sprayGltf.scene.getObjectByName('SprayCan_Root'), 'spray-can.glb missing SprayCan_Root');

    hero = createMuralHero({ playerGroup, hammerGltf, breakerGltf, sprayGltf });
    assert.ok(hero);
    assert.equal(hero.socketName, 'Weapon_Socket');
    assert.equal(hero.breakerSocketName, 'Weapon_Socket');
    assert.equal(hero.spraySocketName, 'Hand_R_Socket');
    assert.equal(hero.hammerHolder.parent.name, 'Weapon_Socket');
    assert.equal(hero.breakerHolder.parent.name, 'Weapon_Socket');
    assert.equal(hero.sprayHolder.parent.name, 'Hand_R_Socket');
    assert.equal(hero.activeTool, 'none');
    assert.equal(hero.hammerHolder.visible, false);
    assert.equal(hero.breakerHolder.visible, false);
    assert.equal(hero.sprayHolder.visible, false);

    for (const [label, root] of [
      ['concrete-breaker.glb', breakerGltf.scene],
      ['spray-can.glb', sprayGltf.scene],
    ]) {
      let meshCount = 0;
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        meshCount++;
        assert.equal(obj.castShadow, true, `${label} mesh castShadow`);
        assert.equal(obj.receiveShadow, true, `${label} mesh receiveShadow`);
      });
      assert.ok(meshCount >= 1, `${label} contains meshes`);
    }
  } finally {
    hero?.dispose?.();
    disposeGltf(sprayGltf);
    disposeGltf(breakerGltf);
    disposeGltf(hammerGltf);
    disposeCampusCharacter(hujur);
  }
});

test('Step 4 real assets: beco-excavator.glb has Beco_Idle, Beco_WallSmash, Beco_HighReachRip, Beco_ScoopRubble, Bucket_Tip_Socket, and collider nodes', async () => {
  const excavGltf = await parseRealGlb('../public/assets/models/beco-excavator.glb');
  try {
    const clipNames = excavGltf.animations.map((a) => a.name);
    for (const clip of ['Beco_Idle', 'Beco_WallSmash', 'Beco_HighReachRip', 'Beco_ScoopRubble']) {
      assert.ok(clipNames.includes(clip), `beco-excavator.glb missing clip ${clip}`);
    }

    for (const nodeName of [
      'BecoRig',
      'Bucket_Tip_Socket',
      'Turret_Swing',
      'Boom',
      'Stick',
      'Bucket',
      'BoomCyl_Barrel',
      'BoomCyl_Rod',
      'StickCyl_Barrel',
      'StickCyl_Rod',
      'BucketCyl_Barrel',
      'BucketCyl_Rod',
      'COL_Beco_Tracks',
      'COL_Beco_House',
      'COL_Beco_Bucket',
    ]) {
      assert.ok(excavGltf.scene.getObjectByName(nodeName), `beco-excavator.glb missing node ${nodeName}`);
    }

    const rig = excavGltf.scene.getObjectByName('BecoRig');
    assert.equal(rig.userData.mass_kg, 20500);
    assert.equal(rig.userData.track_width_m, 2.98);
    assert.equal(rig.userData.track_length_m, 4.45);
  } finally {
    disposeGltf(excavGltf);
  }
});

const CORRIDOR_GLBS = new Set([
  'main-gate.glb',
  'main-gate-surroundings.glb',
  'diana-chattar.glb',
  'auditorium-hero.glb',
  'central-library-hero.glb',
  'administration-hero.glb',
]);

const HERO_GLBS = new Set([
  'hujur-hero.glb',
]);

test('Step 8B GLB budget: 8 mural GLBs + hujur-hero.glb (student-hero.glb removed, corridor GLBs excluded) total <= 9.5 MB, 936 shards keep unit scale and Float32 POSITION', () => {
  const modelsDir = new URL('../public/assets/models/', import.meta.url);
  const allGlbs = readdirSync(modelsDir)
    .filter((name) => name.endsWith('.glb') && !CORRIDOR_GLBS.has(name))
    .sort();
  assert.equal(allGlbs.includes('student-hero.glb'), false, 'student-hero.glb must be removed');
  const muralGlbs = allGlbs.filter((name) => !HERO_GLBS.has(name));
  const heroGlbs = allGlbs.filter((name) => HERO_GLBS.has(name));
  assert.equal(muralGlbs.length, 8, `expected 8 mural GLBs, found ${muralGlbs.length}`);
  assert.equal(heroGlbs.length, 1, `expected 1 hero GLB (hujur-hero.glb), found ${heroGlbs.length}`);

  let totalBytes = 0;
  for (const name of allGlbs) {
    totalBytes += statSync(new URL(name, modelsDir)).size;
  }
  assert.ok(totalBytes <= 9_500_000, `expected total hero + mural GLBs <= 9,500,000 B, got ${totalBytes}`);
  assert.ok(totalBytes <= 19_475_704 * 0.5, `expected >= 50% reduction from 19,475,704 B, got ${totalBytes}`);

  // Verify rescaled sledgehammer.glb & realistic hujur-hero.glb uncompressed budgets
  const hammerBytes = statSync(new URL('sledgehammer.glb', modelsDir)).size;
  assert.ok(hammerBytes <= 400_000, `sledgehammer.glb must be <= 400 KB, got ${hammerBytes}`);
  const { gltf: hammerJson } = readGlbJson('../public/assets/models/sledgehammer.glb');
  assert.equal((hammerJson.extensionsUsed ?? []).includes('KHR_draco_mesh_compression'), false);
  assert.equal((hammerJson.extensionsUsed ?? []).includes('EXT_meshopt_compression'), false);

  const heroBytes = statSync(new URL('hujur-hero.glb', modelsDir)).size;
  assert.ok(heroBytes <= 1_500_000, `hujur-hero.glb must be <= 1.50 MB, got ${heroBytes}`);
  const { gltf: heroJson } = readGlbJson('../public/assets/models/hujur-hero.glb');
  assert.equal((heroJson.extensionsUsed ?? []).includes('KHR_draco_mesh_compression'), false);
  assert.equal((heroJson.extensionsUsed ?? []).includes('EXT_meshopt_compression'), false);
  assert.ok((heroJson.skins?.[0]?.joints?.length ?? 0) <= 60, 'hero skin joints <= 60');

  const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/mural-shards.json', import.meta.url), 'utf8'));
  assert.equal(manifest.count, 936);

  const { gltf: fractured } = readGlbJson('../public/assets/models/mural-fractured.glb');
  const fracturedScene = fractured.scenes[fractured.scene ?? 0];
  const shardNodes = new Map();
  for (const nodeIdx of fracturedScene.nodes ?? []) {
    const node = fractured.nodes[nodeIdx];
    const m = /^Shard_(\d+)$/i.exec(node?.name ?? '');
    if (m) shardNodes.set(parseInt(m[1], 10), nodeIdx);
  }
  assert.equal(shardNodes.size, 936, `expected 936 Shard_* nodes, got ${shardNodes.size}`);
  for (let id = 0; id < 936; id++) {
    const nodeIdx = shardNodes.get(id);
    assert.equal(typeof nodeIdx, 'number', `missing Shard_${String(id).padStart(3, '0')}`);
    const node = fractured.nodes[nodeIdx];
    assertUnitScale(node, node.name);
    assertFloat32PositionRecursive(fractured, nodeIdx, node.name);
  }

  const { gltf: subChunks } = readGlbJson('../public/assets/models/rubble-subchunks.glb');
  const subChunksScene = subChunks.scenes[subChunks.scene ?? 0];
  assert.equal((subChunksScene.nodes ?? []).length, 10);
  for (const nodeIdx of subChunksScene.nodes ?? []) {
    const node = subChunks.nodes[nodeIdx];
    const label = node?.name ?? `node_${nodeIdx}`;
    assertUnitScale(node, label);
    assertFloat32PositionRecursive(subChunks, nodeIdx, label);
  }
});
