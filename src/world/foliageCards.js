import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Alpha-cut botanical card geometry builders (zero blobby icosahedra!).
 * Uses a single shared 4-quadrant foliage atlas + a separate 2-half accent flora atlas:
 * - Foliage atlas UV quadrants:
 *   Q0 [0.00..0.50, 0.50..1.00]: Mango / Rain-tree leaf cluster
 *   Q1 [0.50..1.00, 0.50..1.00]: Krishnachura bipinnate fern-like leaf spray
 *   Q2 [0.00..0.50, 0.00..0.50]: Krishnachura scarlet-orange flame blossoms
 *   Q3 [0.50..1.00, 0.00..0.50]: Royal palm serrated pinnate frond
 * - Bark parts use opaque center pixel of Q0 (u=0.25, v=0.75) tinted via vertex color!
 *   Wait: even better, bark uses a separate solid material OR a tiny solid UV patch;
 *   to keep 1 draw call per tree species we pass bark as vertex-colored opaque texels
 *   via a tiny dedicated 1-pixel solid patch? Even cleaner: draw opaque bark into Q0? No —
 *   just keep `bark` as 1 shared `InstancedMesh` OR use opaque trunk `color` with UV=(0.24,0.74)?
 *   We instead use a 2-channel approach: dedicated `barkMaterial` would be +1 call total for ALL trees,
 *   AND gives crisp whitewashed royal palm trunks! That's 1 extra draw call for 100% crisp bark+leaves!
 */
const ATLAS_QUAD = Object.freeze({
  mango: [0.01, 0.51, 0.49, 0.99],
  krishnaLeaf: [0.51, 0.51, 0.99, 0.99],
  krishnaBloom: [0.01, 0.01, 0.49, 0.49],
  palmFrond: [0.51, 0.01, 0.99, 0.49],
});

function setQuadAttributes(geo, u0, v0, u1, v1, colorHex, swayBase = 0.25, swayTip = 1.0, sss = 1.0) {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const col = new Float32Array(pos.count * 3);
  const sway = new Float32Array(pos.count);
  const sssArr = new Float32Array(pos.count);
  const c = new THREE.Color(colorHex);
  for (let i = 0; i < pos.count; i++) {
    const tu = uv.getX(i);
    const tv = uv.getY(i);
    uv.setXY(i, u0 + tu * (u1 - u0), v0 + tv * (v1 - v0));
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    sway[i] = swayBase + (swayTip - swayBase) * tv;
    sssArr[i] = sss;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aSss', new THREE.Float32BufferAttribute(sssArr, 1));
  uv.needsUpdate = true;
}

function makeCurvedCard(width, height, arch, uBounds, colorHex, { swayBase = 0.2, swayTip = 1.0, sss = 1.0, segX = 2, segY = 2 } = {}) {
  const g = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / Math.max(0.01, width * 0.5);
    const ny = (y + height * 0.5) / Math.max(0.01, height);
    pos.setZ(i, -arch * (nx * nx * 0.35 + (ny - 0.5) * (ny - 0.5) * 0.9));
  }
  g.computeVertexNormals();
  const non = g.toNonIndexed();
  g.dispose();
  setQuadAttributes(non, uBounds[0], uBounds[1], uBounds[2], uBounds[3], colorHex, swayBase, swayTip, sss);
  return non;
}

function makeBarkPart(source, cBot, cTop, whitewash = false) {
  const g = source.index ? source.toNonIndexed() : source;
  if (g !== source) source.dispose();
  g.computeBoundingBox();
  const y0 = g.boundingBox.min.y;
  const y1 = g.boundingBox.max.y;
  const span = Math.max(0.001, y1 - y0);
  const pos = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const col = new Float32Array(pos.count * 3);
  const sway = new Float32Array(pos.count);
  const sss = new Float32Array(pos.count);
  const a = new THREE.Color(cBot);
  const b = new THREE.Color(cTop);
  const out = new THREE.Color();
  const wash = new THREE.Color(0xeae6d9);
  const stripe = new THREE.Color(0x9b3e2e);

  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - y0) / span));
    out.copy(a).lerp(b, t);
    if (whitewash) {
      if (pos.getY(i) < 1.35) out.copy(wash);
      else if (pos.getY(i) < 1.56) out.copy(stripe);
    }
    col[i * 3] = out.r;
    col[i * 3 + 1] = out.g;
    col[i * 3 + 2] = out.b;
    sway[i] = 0.0;
    sss[i] = 0.0;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  g.setAttribute('aSss', new THREE.Float32BufferAttribute(sss, 1));
  if (!uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  g.computeVertexNormals();
  return g;
}

function finalizeMerged(parts) {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge alpha-cut foliage geometry');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function pushCrossedCluster(parts, cx, cy, cz, w, h, uBounds, darkHex, lightHex, cards = 3, swayBase = 0.25) {
  for (let i = 0; i < cards; i++) {
    const yaw = (i / cards) * Math.PI + (cx * 0.7 + cz * 0.5);
    const tilt = ((i % 2 === 0 ? 1 : -1) * 0.24) + (cy > 4.2 ? -0.18 : 0.1);
    const c = i === cards - 1 ? lightHex : darkHex;
    const card = makeCurvedCard(w, h, 0.28, uBounds, c, { swayBase, swayTip: 1.0, sss: 1.0 });
    card.rotateX(tilt);
    card.rotateY(yaw);
    card.translate(cx, cy, cz);
    parts.push(card);
  }
}

/** 1. Lush Mango / Rain Tree: alpha-cut foliage cards + separate bark mesh (zero blobby spheres!). */
export function buildAlphaCutMango() {
  const bark = [];
  const flare = new THREE.CylinderGeometry(0.32, 0.48, 0.55, 7, 1, true).translate(0, 0.275, 0);
  bark.push(makeBarkPart(flare, 0x3e2d20, 0x5d4634));
  const trunk = new THREE.CylinderGeometry(0.18, 0.33, 2.85, 7, 1, true).translate(0, 1.5, 0);
  bark.push(makeBarkPart(trunk, 0x4b3828, 0x6e5640));
  for (const a of [0.2, 2.3, 4.4]) {
    const br = new THREE.CylinderGeometry(0.08, 0.14, 1.75, 5, 1, true);
    br.translate(0, 0.87, 0);
    br.rotateZ(-0.68);
    br.rotateY(a);
    br.translate(0, 2.25, 0);
    bark.push(makeBarkPart(br, 0x4f3c2b, 0x6c543e));
  }

  const leaves = [];
  const anchors = [
    [0.0, 4.55, 0.0, 3.4, 2.8, 0x7ab854, 0x9bd164],
    [1.35, 3.85, 0.65, 2.9, 2.5, 0x6ba649, 0x8cc45b],
    [-1.30, 3.95, 0.55, 2.8, 2.4, 0x6ea84b, 0x8fc95d],
    [-0.15, 3.90, -1.30, 2.9, 2.4, 0x639a44, 0x84bb56],
    [0.85, 4.45, -0.85, 2.6, 2.2, 0x72b04e, 0x96ce62],
    [-0.90, 4.50, -0.60, 2.6, 2.2, 0x70ac4c, 0x94ca60],
    [0.0, 5.15, 0.1, 2.5, 2.0, 0x88c45e, 0xa8de6c],
    [0.2, 3.35, 0.95, 2.3, 1.9, 0x56873b, 0x72a34b],
  ];
  for (const [x, y, z, w, h, dHex, lHex] of anchors) {
    pushCrossedCluster(leaves, x, y, z, w, h, ATLAS_QUAD.mango, dHex, lHex, 3, 0.25);
  }
  return { bark: finalizeMerged(bark), foliage: finalizeMerged(leaves) };
}

/** 2. Royal Palm (IU signature whitewashed base!) + 12 curved serrated alpha-cut fronds. */
export function buildAlphaCutRoyalPalm() {
  const bark = [];
  const rings = [
    { y0: 0.0, y1: 1.56, r0: 0.29, r1: 0.26 },
    { y0: 1.56, y1: 3.1, r0: 0.26, r1: 0.28 },
    { y0: 3.1, y1: 4.7, r0: 0.27, r1: 0.22 },
    { y0: 4.7, y1: 6.2, r0: 0.22, r1: 0.18 },
  ];
  for (const r of rings) {
    const seg = new THREE.CylinderGeometry(r.r1, r.r0, r.y1 - r.y0, 7, 1, true).translate(0.05, (r.y0 + r.y1) * 0.5, 0);
    bark.push(makeBarkPart(seg, 0x7b7f78, 0xa3a79e, true));
  }
  const crown = new THREE.CylinderGeometry(0.16, 0.20, 1.35, 7, 1, true).translate(0.05, 6.82, 0);
  bark.push(makeBarkPart(crown, 0x357234, 0x62a446, false));

  const fronds = [];
  const frondCount = 12;
  for (let i = 0; i < frondCount; i++) {
    const tier = i % 3;
    const yaw = (i / frondCount) * Math.PI * 2 + tier * 0.12;
    const len = tier === 0 ? 3.1 : tier === 1 ? 3.4 : 2.7;
    const width = tier === 0 ? 1.5 : 1.75;
    const pitch = tier === 0 ? -0.95 : tier === 1 ? -1.28 : -0.58;
    const g = new THREE.PlaneGeometry(width, len, 2, 4);
    const pos = g.getAttribute('position');
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k);
      const y = pos.getY(k) + len * 0.5; // 0 at hub -> len at tip
      const t = y / len;
      const vFold = -Math.abs(x) * 0.18;
      const droop = -t * t * (tier === 2 ? 0.55 : 1.25);
      pos.setXYZ(k, x, y, droop + vFold);
    }
    g.computeVertexNormals();
    const non = g.toNonIndexed();
    g.dispose();
    const shade = tier === 2 ? 0xaee07a : tier === 0 ? 0x90cb64 : 0x78b252;
    setQuadAttributes(non, ATLAS_QUAD.palmFrond[0], ATLAS_QUAD.palmFrond[1], ATLAS_QUAD.palmFrond[2], ATLAS_QUAD.palmFrond[3], shade, 0.08, 1.0, 1.0);
    non.rotateX(pitch);
    non.rotateY(yaw);
    non.translate(0.05, 7.36 + (tier === 2 ? 0.12 : 0), 0);
    fronds.push(non);
  }
  return { bark: finalizeMerged(bark), foliage: finalizeMerged(fronds) };
}

/** 3. Krishnachura Flame Tree (`krishnachura-01.jpg`): wide umbrella bipinnate fronds + scarlet-orange flame blossoms! */
export function buildAlphaCutKrishnachura() {
  const bark = [];
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.30, 0.48, 0.5, 7, 1, true).translate(0, 0.25, 0), 0x453930, 0x5d4f43));
  const trunk = new THREE.CylinderGeometry(0.18, 0.31, 2.4, 7, 1, true);
  trunk.rotateZ(0.07);
  trunk.translate(0.05, 1.35, 0);
  bark.push(makeBarkPart(trunk, 0x4b3f36, 0x6c5c4e));
  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI * 0.5) + 0.22;
    const limb = new THREE.CylinderGeometry(0.06, 0.13, 2.15, 5, 1, true);
    limb.translate(0, 1.07, 0);
    limb.rotateZ(-0.92);
    limb.rotateY(a);
    limb.translate(0.06, 2.12, 0);
    bark.push(makeBarkPart(limb, 0x4f4238, 0x6e5c4e));
  }

  const parts = [];
  // Lower feathery bipinnate green umbrella cards
  const leafSpots = [
    [0.0, 3.85, 0.0, 3.8, 2.1],
    [1.6, 3.65, 0.65, 3.0, 1.9],
    [-1.55, 3.70, 0.6, 3.0, 1.9],
    [-0.1, 3.65, -1.55, 3.1, 1.9],
    [1.05, 3.75, -1.05, 2.8, 1.8],
    [-1.1, 3.75, -1.0, 2.8, 1.8],
  ];
  for (const [x, y, z, w, h] of leafSpots) {
    pushCrossedCluster(parts, x, y, z, w, h, ATLAS_QUAD.krishnaLeaf, 0x7cb854, 0x99d064, 3, 0.25);
  }
  // Crowning fiery scarlet-orange flame blossom clusters (strong backlit SSS glow!)
  const bloomSpots = [
    [0.0, 4.42, 0.0, 3.3, 1.8],
    [1.45, 4.18, 0.55, 2.7, 1.65],
    [-1.4, 4.22, 0.55, 2.6, 1.6],
    [0.0, 4.20, -1.4, 2.7, 1.6],
    [0.5, 4.65, -0.45, 2.3, 1.45],
    [-0.6, 4.55, 0.3, 2.2, 1.4],
  ];
  for (const [x, y, z, w, h] of bloomSpots) {
    pushCrossedCluster(parts, x, y, z, w, h, ATLAS_QUAD.krishnaBloom, 0xffd0b8, 0xfff0e6, 3, 0.35);
  }
  return { bark: finalizeMerged(bark), foliage: finalizeMerged(parts) };
}

/** 4. Tall slender Debdaru / Ashoka: drooping lance-leaf skirt card tiers. */
export function buildAlphaCutDebdaru() {
  const bark = [makeBarkPart(new THREE.CylinderGeometry(0.10, 0.20, 2.6, 6, 1, true).translate(0, 1.3, 0), 0x4b3c2f, 0x6a5644)];
  const parts = [];
  const tiers = [
    [2.35, 2.5, 2.2, 0x4f8d42],
    [3.55, 2.2, 2.0, 0x569646],
    [4.70, 1.85, 1.8, 0x60a14c],
    [5.80, 1.45, 1.65, 0x6bab52],
    [6.85, 1.05, 1.5, 0x7cb85c],
  ];
  for (let t = 0; t < tiers.length; t++) {
    const [y, w, h, hex] = tiers[t];
    pushCrossedCluster(parts, 0, y, 0, w, h, ATLAS_QUAD.krishnaLeaf, hex, hex, 3, 0.12 + t * 0.14);
  }
  return { bark: finalizeMerged(bark), foliage: finalizeMerged(parts) };
}

/** 5. Clipped / flowering garden shrub card clusters. */
export function buildAlphaCutShrub() {
  const parts = [];
  pushCrossedCluster(parts, 0, 0.50, 0, 1.25, 1.05, ATLAS_QUAD.mango, 0x629944, 0x84bb58, 3, 0.1);
  pushCrossedCluster(parts, 0.38, 0.38, 0.22, 0.9, 0.78, ATLAS_QUAD.mango, 0x5a8f3e, 0x7ab250, 2, 0.1);
  pushCrossedCluster(parts, -0.35, 0.38, -0.22, 0.88, 0.76, ATLAS_QUAD.krishnaBloom, 0xf2a5bc, 0xffd088, 2, 0.15);
  return { bark: null, foliage: finalizeMerged(parts) };
}

/** 6. Marigold border clump (left half of accentFloraAtlas: u 0.01..0.49). */
export function buildMarigoldClusterGeometry() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const card = makeCurvedCard(0.85, 0.58, 0.08, [0.01, 0.02, 0.49, 0.98], 0xffffff, { swayBase: 0.0, swayTip: 0.65, sss: 1.0, segX: 1, segY: 2 });
    card.translate(0, 0.28, 0);
    card.rotateY((i / 3) * Math.PI);
    parts.push(card);
  }
  return finalizeMerged(parts);
}

/** 7. Curved grass tuft clump (right half of accentFloraAtlas: u 0.51..0.99). */
export function buildGrassTuftGeometry() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const card = makeCurvedCard(0.55, 0.38, 0.06, [0.51, 0.02, 0.99, 0.98], 0xffffff, { swayBase: 0.0, swayTip: 0.85, sss: 0.9, segX: 1, segY: 2 });
    card.translate(0, 0.18, 0);
    card.rotateY((i / 3) * Math.PI);
    parts.push(card);
  }
  return finalizeMerged(parts);
}
