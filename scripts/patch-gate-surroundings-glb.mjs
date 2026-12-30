#!/usr/bin/env node
/**
 * Patches public/assets/models/main-gate-surroundings.glb in place (with backup support)
 * to fix all satellite-measured Main Gate placement mismatches without Blender,
 * preserving EXT_texture_webp bytes, KHR_mesh_quantization normals, and 4-byte GLB alignment.
 *
 * Usage:
 *   node scripts/patch-gate-surroundings-glb.mjs --input <backup.glb> --output public/assets/models/main-gate-surroundings.glb
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : fallback;
};

const inputPath = resolve(getArg('input', 'public/assets/models/main-gate-surroundings.glb'));
const outputPath = resolve(getArg('output', 'public/assets/models/main-gate-surroundings.glb'));

const buf = readFileSync(inputPath);
if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Invalid GLB magic');
const version = buf.readUInt32LE(4);
if (version !== 2) throw new Error(`Expected glTF 2, got ${version}`);

const jsonLen = buf.readUInt32LE(12);
if (buf.readUInt32LE(16) !== 0x4e4f534a) throw new Error('Missing JSON chunk');
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const binChunkHeaderOff = 20 + jsonLen;
const binLen = buf.readUInt32LE(binChunkHeaderOff);
if (buf.readUInt32LE(binChunkHeaderOff + 4) !== 0x004e4942) throw new Error('Missing BIN chunk');
const bin = Buffer.from(buf.subarray(binChunkHeaderOff + 8, binChunkHeaderOff + 8 + binLen));

function getAccessorView(accIdx) {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const compSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
  const typeCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
  const stride = bv.byteStride ?? (compSizes[acc.componentType] * typeCounts[acc.type]);
  const off = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return { acc, bv, off, stride, count: acc.count, numComp: typeCounts[acc.type] };
}

function readPosFloat32(accIdx) {
  const v = getAccessorView(accIdx);
  if (v.acc.componentType !== 5126 || v.numComp !== 3 || v.stride !== 12) {
    throw new Error(`Expected tightly packed FLOAT32 VEC3 accessor ${accIdx}`);
  }
  return new Float32Array(bin.buffer, bin.byteOffset + v.off, v.count * 3);
}

function readIndices(accIdx) {
  const v = getAccessorView(accIdx);
  if (v.acc.componentType === 5123) {
    return new Uint16Array(bin.buffer, bin.byteOffset + v.off, v.count);
  }
  if (v.acc.componentType === 5125) {
    return new Uint32Array(bin.buffer, bin.byteOffset + v.off, v.count);
  }
  throw new Error(`Unsupported index componentType ${v.acc.componentType}`);
}

function updateAccessorBounds(accIdx, arr) {
  const acc = gltf.accessors[accIdx];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2];
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
  }
  if (Number.isFinite(min[0])) {
    acc.min = min;
    acc.max = max;
  }
}

function unionFindComponents(pos, ind) {
  const nVerts = pos.length / 3;
  const parent = new Int32Array(nVerts);
  for (let i = 0; i < nVerts; i++) parent[i] = i;
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const unite = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let t = 0; t < ind.length; t += 3) {
    unite(ind[t], ind[t + 1]);
    unite(ind[t + 1], ind[t + 2]);
  }
  const comps = new Map();
  for (let i = 0; i < nVerts; i++) {
    const r = find(i);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(i);
  }
  return [...comps.values()];
}

function findNode(name) {
  return gltf.nodes.find((n) => n.name === name);
}

function removeNodeFromScene(name) {
  const idx = gltf.nodes.findIndex((n) => n.name === name);
  if (idx < 0) return false;
  for (const scene of gltf.scenes ?? []) {
    if (scene.nodes) scene.nodes = scene.nodes.filter((ni) => ni !== idx);
  }
  for (const node of gltf.nodes) {
    if (node.children) node.children = node.children.filter((ci) => ci !== idx);
  }
  console.log(`  removed node: ${name}`);
  return true;
}

function translateNode(name, dx, dy, dz) {
  const n = findNode(name);
  if (!n) return false;
  const t = n.translation ?? [0, 0, 0];
  n.translation = [t[0] + dx, t[1] + dy, t[2] + dz];
  return true;
}

function scaleMeshVertsXZ(nodeName, scaleXZ) {
  const n = findNode(nodeName);
  if (!n || n.mesh == null) return false;
  const p = gltf.meshes[n.mesh].primitives[0];
  const pos = readPosFloat32(p.attributes.POSITION);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] *= scaleXZ;
    pos[i + 2] *= scaleXZ;
  }
  updateAccessorBounds(p.attributes.POSITION, pos);
  return true;
}

function moveCanopyTriangles(meshName, trunkTargets, rules) {
  const n = findNode(meshName);
  if (!n || n.mesh == null) throw new Error(`Missing mesh node ${meshName}`);
  const p = gltf.meshes[n.mesh].primitives[0];
  const pos = readPosFloat32(p.attributes.POSITION);
  const ind = readIndices(p.indices);
  const comps = unionFindComponents(pos, ind);
  const movedCounts = {};
  for (const verts of comps) {
    let cx = 0, cy = 0, cz = 0;
    for (const vi of verts) {
      cx += pos[vi * 3];
      cy += pos[vi * 3 + 1];
      cz += pos[vi * 3 + 2];
    }
    cx /= verts.length; cy /= verts.length; cz /= verts.length;
    let best = null, bd = Infinity;
    for (const tr of trunkTargets) {
      const d = Math.hypot(cx - tr.x, cz - tr.z);
      if (d < bd) { bd = d; best = tr.name; }
    }
    if (!best || !rules[best]) continue;
    const rule = rules[best];
    const sXZ = rule.scaleXZ ?? 1.0;
    const anchor = trunkTargets.find((t) => t.name === best);
    for (const vi of verts) {
      const lx = pos[vi * 3] - anchor.x;
      const lz = pos[vi * 3 + 2] - anchor.z;
      pos[vi * 3] = anchor.x + lx * sXZ + rule.dx;
      pos[vi * 3 + 1] = pos[vi * 3 + 1] + (rule.dy ?? 0);
      pos[vi * 3 + 2] = anchor.z + lz * sXZ + rule.dz;
    }
    movedCounts[best] = (movedCounts[best] ?? 0) + verts.length;
  }
  updateAccessorBounds(p.attributes.POSITION, pos);
  console.log(`  canopy ${meshName} moved verts:`, movedCounts);
}

console.log(`Patching ${inputPath} -> ${outputPath}`);

// Record original trunk anchors BEFORE translating any tree nodes
const origTrunks = gltf.nodes
  .filter((n) => /^Tree_.*_(TrunkUp|Trunk)$/.test(n.name ?? ''))
  .map((n) => ({
    name: n.name.replace(/_(TrunkUp|Trunk)$/, ''),
    x: n.translation?.[0] ?? 0,
    z: n.translation?.[2] ?? 0,
  }));

// 1. Remove duplicate Highway N704 slab, its old shoulders, rectangular grass seam, and misplaced southern brick tree ring
for (const name of [
  'Floor_CampusGrassBase',
  'Floor_HighwayN704',
  'Highway_Shoulder_Near',
  'Highway_Shoulder_Far',
  'Front_BrickTreeRing_L',
  'Front_BrickTreeSoil_L',
  'Front_KrishnachuraPetals',
]) {
  removeNodeFromScene(name);
}

// 2. Move Floor_AlponaMandala from (2.2, -11.2) to (-0.8, -19.8) -> delta (-3.0, 0, -8.6)
translateNode('Floor_AlponaMandala', -3.0, 0, -8.6);
console.log('  moved Floor_AlponaMandala -> (-0.8, -19.8)');

// 3. Move Front_Krishnachura* & Tree_HeroKrishnachura* from (9.8, 11.6) to OSM 1317423293 (-2.19, 21.23)
//    Enlarge curb ring from ~4.5 m to 7.5 m diameter (scaleXZ = 1.66) and raise the canopy
//    above spawn/Kalima camera sightlines (y=2.9..4.0 m) like the 2021 aerial photo.
const heroDx = -2.19 - 9.8;
const heroDz = 21.23 - 11.6;
for (const name of [
  'Front_KrishnachuraCurbOuter',
  'Front_KrishnachuraCoping',
  'Front_KrishnachuraSoilGrass',
]) {
  translateNode(name, heroDx, 0, heroDz);
  scaleMeshVertsXZ(name, 1.66);
}
translateNode('COL_krishnachura_island', heroDx, 0, heroDz);
let heroTrunkMoved = 0;
for (const n of gltf.nodes) {
  if ((n.name ?? '').startsWith('Tree_HeroKrishnachura_')) {
    const t = n.translation ?? [0, 0, 0];
    if (n.name === 'Tree_HeroKrishnachura_BaseWhite') {
      n.translation = [t[0] + heroDx, t[1], t[2] + heroDz];
    } else if (n.name === 'Tree_HeroKrishnachura_TrunkUp') {
      // Extend trunk cleanly up to meet the raised limbs at y ~ 4.45 m
      n.translation = [t[0] + heroDx, t[1] + 0.72, t[2] + heroDz];
      const s = n.scale ?? [1, 1, 1];
      n.scale = [s[0], s[1] * 1.85, s[2]];
    } else if (/^Tree_HeroKrishnachura_Limb_/.test(n.name)) {
      n.translation = [t[0] + heroDx, t[1] + 1.48, t[2] + heroDz];
    } else {
      n.translation = [t[0] + heroDx, t[1], t[2] + heroDz];
    }
    heroTrunkMoved++;
  }
}
console.log(`  moved Front_Krishnachura island + ${heroTrunkMoved} raised trunk/limb nodes -> (-2.19, 21.23), scaleXZ=1.66`);

// Move forecourt hedge cluster (x ~ 9..13, z ~ 8..13) in Env_HedgesAndBushes_0..2 to follow the island
for (const nm of ['Env_HedgesAndBushes_0', 'Env_HedgesAndBushes_1', 'Env_HedgesAndBushes_2']) {
  const n = findNode(nm);
  if (!n || n.mesh == null) continue;
  const p = gltf.meshes[n.mesh].primitives[0];
  const pos = readPosFloat32(p.attributes.POSITION);
  const ind = readIndices(p.indices);
  const comps = unionFindComponents(pos, ind);
  let moved = 0;
  for (const verts of comps) {
    let cx = 0, cz = 0;
    for (const vi of verts) { cx += pos[vi * 3]; cz += pos[vi * 3 + 2]; }
    cx /= verts.length; cz /= verts.length;
    if (cx > 6.5 && cx < 15.0 && cz > 7.5 && cz < 16.0) {
      for (const vi of verts) {
        const lx = pos[vi * 3] - 9.8;
        const lz = pos[vi * 3 + 2] - 11.6;
        pos[vi * 3] = 9.8 + lx * 1.45 + heroDx;
        pos[vi * 3 + 2] = 11.6 + lz * 1.45 + heroDz;
      }
      moved += verts.length;
    }
  }
  updateAccessorBounds(p.attributes.POSITION, pos);
  console.log(`  moved forecourt hedge verts in ${nm}: ${moved}`);
}

// 4. Move Tree_L_Front1 from (-15.2, 11.8) into southern boundary tree belt (dx = -6.8, dz = 0.0)
const lFrontDx = -6.8, lFrontDz = 0.0;
for (const n of gltf.nodes) {
  if ((n.name ?? '').startsWith('Tree_L_Front1_')) {
    const t = n.translation ?? [0, 0, 0];
    n.translation = [t[0] + lFrontDx, t[1], t[2] + lFrontDz];
  }
}

// 5. Move Highway_Pole_0..3 (+ crossarms PoleCrossarm1/2 & insulators) from lz=19.6 to roadside shoulder lz=32.5 (dz=+12.9)
let poleNodes = 0;
for (const n of gltf.nodes) {
  if (/^Highway_(Pole|PoleCrossarm\d*|Insulator)_/.test(n.name ?? '')) {
    const t = n.translation ?? [0, 0, 0];
    n.translation = [t[0], t[1], t[2] + 12.9];
    poleNodes++;
  }
}
console.log(`  moved ${poleNodes} highway pole/crossarm/insulator nodes dz=+12.9 -> lz~32.5`);

// 6. Move Tree_HW_Far3 (-6.51, 33.55) and Tree_HW_Far4 (8.49, 33.37) sideways into boundary belts
//    and tuck Tree_HW_Far1/2/5/6 slightly back off the widened highway near edge (lz=33.8 -> lz=31.0)
const hwMoves = {
  Tree_HW_Far1: { dx: -2.0, dz: -2.0 },
  Tree_HW_Far2: { dx: -4.5, dz: -2.3 },
  Tree_HW_Far3: { dx: -18.5, dz: -2.5 }, // -> (-25.0, 31.0), clears entrance & 34 m east camera!
  Tree_HW_Far4: { dx: 18.0, dz: -2.3 },  // -> (26.5, 31.1), clears entrance!
  Tree_HW_Far5: { dx: 4.5, dz: -2.2 },
  Tree_HW_Far6: { dx: 2.0, dz: -2.0 },
};
for (const [treeName, mv] of Object.entries(hwMoves)) {
  for (const n of gltf.nodes) {
    if ((n.name ?? '').startsWith(`${treeName}_`)) {
      const t = n.translation ?? [0, 0, 0];
      n.translation = [t[0] + mv.dx, t[1], t[2] + mv.dz];
    }
  }
}

// Move canopy triangles rigidly in Env_TreeCanopyBatch_0 and Env_TreeCanopyBatch_1
const canopyRules = {
  Tree_HeroKrishnachura: { dx: heroDx, dy: 1.78, dz: heroDz, scaleXZ: 1.18 },
  Tree_L_Front1: { dx: lFrontDx, dz: lFrontDz },
  ...hwMoves,
};
moveCanopyTriangles('Env_TreeCanopyBatch_0', origTrunks, canopyRules);
moveCanopyTriangles('Env_TreeCanopyBatch_1', origTrunks, {
  Tree_HeroKrishnachura: { dx: heroDx, dy: 1.78, dz: heroDz, scaleXZ: 1.18 },
});

// 7. Rotate northern Wall_R_* (~36 deg outward around pivot (9.55, 0) toward (19.5, 13.0))
//    Wait: keep exact rigid transform on each Wall_R_* node using quaternion + rotated position
//    (and rotate Wall_R_IronFence vertices directly so it stays clean with flat root nodes).
const pivotX = 9.55, pivotZ = 0.0;
const wallAngle = Math.atan2(13.0, 19.5 - 9.55); // +0.918 rad (~52.6 deg) - wait: angle to boundary!
// Target from MEASUREMENTS.md: rotate ~36 deg outward so wall connects smoothly toward (19.5, 13.0)
// From (9.55, 0) to (19.5, 13.0) is dx=9.95, dz=13.0; actual outer tip lx=30.2 -> clip cleanly at angle 36 deg (0.6283 rad)
const theta = 36 * Math.PI / 180; // rotate +X toward +Z by theta in XZ plane: (x', z') = (x*cos - z*sin, x*sin + z*cos)
// Note: in Three.js Y-up right-handed coords, rotating local +X toward +Z is rotation.y = -theta!
const cosT = Math.cos(theta), sinT = Math.sin(theta);
const qHalf = -theta * 0.5;
const rotQuat = [0, Math.sin(qHalf), 0, Math.cos(qHalf)];
const rotateVertsXZ = (nodeName, pred = null) => {
  const n = findNode(nodeName);
  if (!n || n.mesh == null) return 0;
  const p = gltf.meshes[n.mesh].primitives[0];
  const pos = readPosFloat32(p.attributes.POSITION);
  if (!pred) {
    for (let i = 0; i < pos.length; i += 3) {
      const rx = pos[i] - pivotX;
      const rz = pos[i + 2] - pivotZ;
      pos[i] = pivotX + rx * cosT - rz * sinT;
      pos[i + 2] = pivotZ + rx * sinT + rz * cosT;
    }
    updateAccessorBounds(p.attributes.POSITION, pos);
    return pos.length / 3;
  }
  const ind = readIndices(p.indices);
  const comps = unionFindComponents(pos, ind);
  let moved = 0;
  for (const verts of comps) {
    let cx = 0, cz = 0;
    for (const vi of verts) { cx += pos[vi * 3]; cz += pos[vi * 3 + 2]; }
    cx /= verts.length; cz /= verts.length;
    if (!pred(cx, cz)) continue;
    for (const vi of verts) {
      const rx = pos[vi * 3] - pivotX;
      const rz = pos[vi * 3 + 2] - pivotZ;
      pos[vi * 3] = pivotX + rx * cosT - rz * sinT;
      pos[vi * 3 + 2] = pivotZ + rx * sinT + rz * cosT;
    }
    moved += verts.length;
  }
  updateAccessorBounds(p.attributes.POSITION, pos);
  return moved;
};
let wallNodes = 0;
for (const n of gltf.nodes) {
  if (!/^Wall_R_/.test(n.name ?? '')) continue;
  if (n.name === 'Wall_R_IronFence') {
    rotateVertsXZ(n.name);
    wallNodes++;
    continue;
  }
  const t = n.translation ?? [0, 0, 0];
  const rx = t[0] - pivotX;
  const rz = t[2] - pivotZ;
  n.translation = [pivotX + rx * cosT - rz * sinT, t[1], pivotZ + rx * sinT + rz * cosT];
  n.rotation = rotQuat;
  wallNodes++;
}
const swMoved = rotateVertsXZ('Front_Sidewalk_R');
let hedgeWallMoved = 0;
for (const nm of ['Env_HedgesAndBushes_0', 'Env_HedgesAndBushes_1', 'Env_HedgesAndBushes_2']) {
  hedgeWallMoved += rotateVertsXZ(nm, (cx, cz) => cx > 10.2 && cx < 31.0 && cz > -1.5 && cz < 4.5);
}
console.log(`  rotated ${wallNodes} Wall_R_* nodes, Front_Sidewalk_R (${swMoved}v), wall hedges (${hedgeWallMoved}v) 36° outward around (9.55, 0)`);

// Re-pack valid GLB with strict 4-byte alignment
let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
const jsonPad = (4 - (jsonBuf.byteLength & 3)) & 3;
if (jsonPad > 0) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

let binBuf = bin;
const binPad = (4 - (binBuf.byteLength & 3)) & 3;
if (binPad > 0) binBuf = Buffer.concat([binBuf, Buffer.alloc(binPad, 0x00)]);

const totalLen = 12 + 8 + jsonBuf.byteLength + 8 + binBuf.byteLength;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);

const jsonHdr = Buffer.alloc(8);
jsonHdr.writeUInt32LE(jsonBuf.byteLength, 0);
jsonHdr.writeUInt32LE(0x4e4f534a, 4);

const binHdr = Buffer.alloc(8);
binHdr.writeUInt32LE(binBuf.byteLength, 0);
binHdr.writeUInt32LE(0x004e4942, 4);

const outBuf = Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]);
writeFileSync(outputPath, outBuf);
console.log(`Wrote ${outputPath}: ${outBuf.byteLength} bytes (JSON=${jsonBuf.byteLength}, BIN=${binBuf.byteLength})`);
