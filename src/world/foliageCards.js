import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Alpha-cut botanical card geometry builders (zero blobby icosahedra!):
 * - Shared 4-quadrant foliage atlas:
 *   Q0 [0.01..0.49, 0.51..0.99]: Mango / Rain-tree / Banyan ovate leaf cluster
 *   Q1 [0.51..0.99, 0.51..0.99]: Krishnachura bipinnate fern-like leaf spray / Debdaru lance leaves
 *   Q2 [0.01..0.49, 0.01..0.49]: Krishnachura fiery scarlet-orange flame blossoms
 *   Q3 [0.51..0.99, 0.01..0.49]: Royal / Coconut palm serrated pinnate frond
 *
 * Every geometry emits `position`, `normal`, `uv`, `color`, `aSway`, `aSss`,
 * `aTrunkSway`, `aCrownAO`, and `aCrownNormal` (for spherical 3D canopy lighting!).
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
  const trunkSway = new Float32Array(pos.count);
  const crownAO = new Float32Array(pos.count);
  const crownNormal = new Float32Array(pos.count * 3);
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
    trunkSway[i] = 0.0;
    crownAO[i] = 1.0;
    crownNormal[i * 3] = 0;
    crownNormal[i * 3 + 1] = 1;
    crownNormal[i * 3 + 2] = 0;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aSss', new THREE.Float32BufferAttribute(sssArr, 1));
  geo.setAttribute('aTrunkSway', new THREE.Float32BufferAttribute(trunkSway, 1));
  geo.setAttribute('aCrownAO', new THREE.Float32BufferAttribute(crownAO, 1));
  geo.setAttribute('aCrownNormal', new THREE.Float32BufferAttribute(crownNormal, 3));
  uv.needsUpdate = true;
}

/** Stamps spherical/ellipsoidal bent crown normals, radial crown AO, and Tier-1 trunk sway. */
function applyCrownVolumeAttrs(merged, centerY, radX, radY, radZ, treeHeight, isBark = false) {
  const pos = merged.getAttribute('position');
  const norm = merged.getAttribute('normal');
  const trunkSway = new Float32Array(pos.count);
  const crownAO = new Float32Array(pos.count);
  const crownNormal = new Float32Array(pos.count * 3);
  const hDenom = Math.max(1.0, treeHeight);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const hT = Math.max(0, Math.min(1, y / hDenom));
    trunkSway[i] = Math.pow(hT, 1.45);
    if (isBark) {
      crownAO[i] = 1.0;
      crownNormal[i * 3] = norm.getX(i);
      crownNormal[i * 3 + 1] = norm.getY(i);
      crownNormal[i * 3 + 2] = norm.getZ(i);
    } else {
      const dx = x / Math.max(0.2, radX);
      const dy = (y - centerY) / Math.max(0.2, radY);
      const dz = z / Math.max(0.2, radZ);
      const d = Math.hypot(dx, dy, dz);
      const inv = d > 1e-4 ? 1 / d : 0;
      const rx = d > 1e-4 ? dx * inv : 0;
      const ry = d > 1e-4 ? Math.max(-0.25, dy * inv) : 1;
      const rz = d > 1e-4 ? dz * inv : 0;
      const rLen = Math.hypot(rx, ry, rz) || 1;
      crownNormal[i * 3] = rx / rLen;
      crownNormal[i * 3 + 1] = ry / rLen;
      crownNormal[i * 3 + 2] = rz / rLen;
      crownAO[i] = Math.max(0.38, Math.min(1.0, 0.36 + 0.68 * d));
    }
  }
  merged.setAttribute('aTrunkSway', new THREE.Float32BufferAttribute(trunkSway, 1));
  merged.setAttribute('aCrownAO', new THREE.Float32BufferAttribute(crownAO, 1));
  merged.setAttribute('aCrownNormal', new THREE.Float32BufferAttribute(crownNormal, 3));
  return merged;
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

function makeBarkPart(source, cBot, cTop, { whitewash = false, swayMask = 0.0 } = {}) {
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
  const trunkSway = new Float32Array(pos.count);
  const crownAO = new Float32Array(pos.count);
  const crownNormal = new Float32Array(pos.count * 3);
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
    sway[i] = swayMask;
    sss[i] = 0.0;
    trunkSway[i] = 0.0;
    crownAO[i] = 1.0;
    crownNormal[i * 3] = 0;
    crownNormal[i * 3 + 1] = 1;
    crownNormal[i * 3 + 2] = 0;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  g.setAttribute('aSss', new THREE.Float32BufferAttribute(sss, 1));
  g.setAttribute('aTrunkSway', new THREE.Float32BufferAttribute(trunkSway, 1));
  g.setAttribute('aCrownAO', new THREE.Float32BufferAttribute(crownAO, 1));
  g.setAttribute('aCrownNormal', new THREE.Float32BufferAttribute(crownNormal, 3));
  if (!uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  g.computeVertexNormals();
  return g;
}

function finalizeMerged(parts, crownMeta = null) {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge alpha-cut foliage geometry');
  if (crownMeta) {
    applyCrownVolumeAttrs(merged, crownMeta.centerY, crownMeta.radX, crownMeta.radY, crownMeta.radZ, crownMeta.treeHeight, crownMeta.isBark);
  }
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

/** 1. Lush Mango / Rain Tree: branching primary+secondary limbs + 10 layered asymmetric card clusters. */
export function buildAlphaCutMango() {
  const bark = [];
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.32, 0.50, 0.58, 7, 1, true).translate(0, 0.29, 0), 0x3a2a1e, 0x5c4634));
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.18, 0.33, 2.85, 7, 1, true).translate(0, 1.5, 0), 0x4b3828, 0x6e5640));
  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI * 0.5) + 0.25;
    const br = new THREE.CylinderGeometry(0.08, 0.14, 1.85, 5, 1, true);
    br.translate(0, 0.92, 0);
    br.rotateZ(-0.68);
    br.rotateY(a);
    br.translate(0, 2.22, 0);
    bark.push(makeBarkPart(br, 0x4f3c2b, 0x6c543e));
    // Secondary branch stub
    const sub = new THREE.CylinderGeometry(0.045, 0.08, 1.05, 4, 1, true);
    sub.translate(0, 0.52, 0);
    sub.rotateZ(-0.45);
    sub.rotateY(a + 0.55);
    sub.translate(Math.sin(a) * 0.95, 3.15, Math.cos(a) * 0.95);
    bark.push(makeBarkPart(sub, 0x54402f, 0x705842));
  }

  const leaves = [];
  const anchors = [
    [0.0, 4.55, 0.0, 3.4, 2.8, 0x78b652, 0x9bd164],
    [1.42, 3.85, 0.65, 2.9, 2.5, 0x6ba649, 0x8cc45b],
    [-1.35, 3.95, 0.55, 2.8, 2.4, 0x6ea84b, 0x8fc95d],
    [-0.15, 3.90, -1.38, 2.9, 2.4, 0x639a44, 0x84bb56],
    [0.92, 4.45, -0.88, 2.6, 2.2, 0x72b04e, 0x96ce62],
    [-0.95, 4.50, -0.62, 2.6, 2.2, 0x70ac4c, 0x94ca60],
    [0.05, 5.25, 0.10, 2.6, 2.1, 0x88c45e, 0xa8de6c],
    [0.25, 3.32, 1.05, 2.3, 1.9, 0x56873b, 0x72a34b],
    [1.08, 3.55, -0.55, 2.4, 1.9, 0x5e9440, 0x7db352],
    [-1.08, 3.50, 0.85, 2.3, 1.85, 0x5a8d3e, 0x76aa4e],
  ];
  for (const [x, y, z, w, h, dHex, lHex] of anchors) {
    pushCrossedCluster(leaves, x, y, z, w, h, ATLAS_QUAD.mango, dHex, lHex, 3, 0.22);
  }
  return {
    bark: finalizeMerged(bark, { centerY: 4.3, radX: 2.5, radY: 1.9, radZ: 2.5, treeHeight: 6.2, isBark: true }),
    foliage: finalizeMerged(leaves, { centerY: 4.3, radX: 2.5, radY: 1.9, radZ: 2.5, treeHeight: 6.2, isBark: false }),
  };
}

/** 2. Royal / Coconut Palm (whitewashed avenue base, ringed trunk, 14 arched serrated pinnate fronds). */
export function buildAlphaCutRoyalPalm({ curved = true } = {}) {
  const bark = [];
  const curveAmp = curved ? 0.58 : 0.12;
  const segs = 6;
  const totalH = curved ? 6.8 : 6.2;
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs;
    const y0 = t0 * totalH, y1 = t1 * totalH;
    const x0 = Math.sin(t0 * Math.PI * 0.65) * curveAmp;
    const x1 = Math.sin(t1 * Math.PI * 0.65) * curveAmp;
    const r0 = 0.29 - t0 * 0.10 + Math.sin(t0 * Math.PI) * 0.03;
    const r1 = 0.29 - t1 * 0.10 + Math.sin(t1 * Math.PI) * 0.03;
    const seg = new THREE.CylinderGeometry(r1, r0, y1 - y0 + 0.04, 7, 1, true);
    const tilt = Math.atan2(x1 - x0, y1 - y0);
    seg.rotateZ(-tilt);
    seg.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, 0);
    bark.push(makeBarkPart(seg, 0x7b7f78, 0xa3a79e, { whitewash: true }));
  }
  const topX = Math.sin(Math.PI * 0.65) * curveAmp;
  const crownY = totalH + 0.62;
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.16, 0.20, 1.32, 7, 1, true).translate(topX, crownY, 0), 0x357234, 0x62a446));

  const fronds = [];
  const frondCount = 14;
  for (let i = 0; i < frondCount; i++) {
    const tier = i % 3;
    const yaw = (i / frondCount) * Math.PI * 2 + tier * 0.14;
    const len = tier === 0 ? 3.2 : tier === 1 ? 3.5 : 2.8;
    const width = tier === 0 ? 1.5 : 1.78;
    const pitch = tier === 0 ? -0.92 : tier === 1 ? -1.32 : -0.54;
    const g = new THREE.PlaneGeometry(width, len, 2, 4);
    const pos = g.getAttribute('position');
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k);
      const y = pos.getY(k) + len * 0.5;
      const t = y / len;
      const vFold = -Math.abs(x) * 0.20;
      const droop = -t * t * (tier === 2 ? 0.58 : 1.35);
      pos.setXYZ(k, x, y, droop + vFold);
    }
    g.computeVertexNormals();
    const non = g.toNonIndexed();
    g.dispose();
    const shade = tier === 2 ? 0xb4e37c : tier === 0 ? 0x90cb64 : 0x74ad4e;
    setQuadAttributes(non, ATLAS_QUAD.palmFrond[0], ATLAS_QUAD.palmFrond[1], ATLAS_QUAD.palmFrond[2], ATLAS_QUAD.palmFrond[3], shade, 0.08, 1.0, 1.0);
    non.rotateX(pitch);
    non.rotateY(yaw);
    non.translate(topX, crownY + 0.52 + (tier === 2 ? 0.12 : 0), 0);
    fronds.push(non);
  }
  return {
    bark: finalizeMerged(bark, { centerY: crownY + 0.6, radX: 3.0, radY: 1.5, radZ: 3.0, treeHeight: crownY + 1.2, isBark: true }),
    foliage: finalizeMerged(fronds, { centerY: crownY + 0.4, radX: 3.2, radY: 1.6, radZ: 3.2, treeHeight: crownY + 1.2, isBark: false }),
  };
}

/** 3. Krishnachura Flame Tree (`krishnachura-01.jpg`): wide spreading gnarled limbs + visible forks + layered airy umbrella! */
export function buildAlphaCutKrishnachura() {
  const bark = [];
  // Flared root collar & slightly crooked gnarled trunk
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.32, 0.56, 0.58, 7, 1, true).translate(0, 0.29, 0), 0x3e332a, 0x594a3e));
  const trunk = new THREE.CylinderGeometry(0.20, 0.33, 2.35, 7, 1, true);
  trunk.rotateZ(0.11);
  trunk.translate(0.10, 1.35, 0);
  bark.push(makeBarkPart(trunk, 0x6d5b4b, 0x917c69));

  // 6 wide primary spreading limbs + 6 forked secondary sub-branches visible beneath the airy canopy!
  const limbAngles = [0.15, 1.18, 2.22, 3.30, 4.32, 5.38];
  for (let i = 0; i < limbAngles.length; i++) {
    const a = limbAngles[i];
    const len = 3.05 + (i % 2) * 0.55;
    const tilt = 1.06 + (i % 3) * 0.07;
    const limb = new THREE.CylinderGeometry(0.065, 0.14, len, 5, 1, true);
    limb.translate(0, len * 0.5, 0);
    limb.rotateZ(-tilt);
    limb.rotateY(a);
    limb.translate(0.12, 2.15, 0);
    bark.push(makeBarkPart(limb, 0x725f4f, 0x96806c));

    // Forked secondary branch extending outward and slightly upward
    const midR = len * 0.62 * Math.sin(tilt);
    const midY = 2.15 + len * 0.62 * Math.cos(tilt);
    const fx = 0.12 + Math.cos(a) * midR;
    const fz = -Math.sin(a) * midR;
    const subLen = 1.75 + (i % 2) * 0.35;
    const sub = new THREE.CylinderGeometry(0.032, 0.068, subLen, 5, 1, true);
    sub.translate(0, subLen * 0.5, 0);
    sub.rotateZ(-1.18);
    sub.rotateY(a + (i % 2 === 0 ? 0.38 : -0.38));
    sub.translate(fx, midY, fz);
    bark.push(makeBarkPart(sub, 0x786554, 0x9b8571));
  }

  const parts = [];
  // Staggered multi-tier wide airy bipinnate fern-green foliage (not a flat lollipop dome!)
  const leafSpots = [
    // Lower spreading outer bough tiers (y = 3.05..3.55)
    [2.75, 3.25, -0.55, 3.4, 1.55],
    [-2.65, 3.30, 0.85, 3.5, 1.60],
    [0.85, 3.18, 2.55, 3.3, 1.50],
    [-1.15, 3.28, -2.45, 3.4, 1.55],
    [2.20, 3.42, 1.85, 3.1, 1.50],
    [-2.30, 3.38, -1.75, 3.1, 1.50],
    // Mid airy layered crown tiers (y = 3.75..4.15)
    [0.15, 3.92, 0.05, 4.3, 1.85],
    [1.65, 3.85, -1.45, 3.3, 1.65],
    [-1.55, 3.95, 1.35, 3.2, 1.60],
    [-0.10, 3.88, -1.60, 3.2, 1.60],
    // Upper crown tuft breaking silhouette
    [0.35, 4.48, -0.25, 3.0, 1.45],
  ];
  for (const [x, y, z, w, h] of leafSpots) {
    pushCrossedCluster(parts, x, y, z, w, h, ATLAS_QUAD.krishnaLeaf, 0x5f9a42, 0x8cc658, 3, 0.24);
  }
  // Irregular scattered fiery scarlet-orange blossom clusters interleaved across outer/upper branches!
  const bloomSpots = [
    [2.85, 3.65, -0.60, 2.6, 1.25],
    [-2.70, 3.75, 0.90, 2.7, 1.30],
    [0.90, 3.58, 2.60, 2.5, 1.20],
    [-1.25, 3.72, -2.50, 2.6, 1.25],
    [1.95, 4.18, 1.55, 2.5, 1.25],
    [-2.05, 4.15, -1.55, 2.4, 1.20],
    [1.45, 4.35, -1.25, 2.4, 1.25],
    [-0.35, 4.72, 0.35, 2.6, 1.30],
    [0.65, 4.65, -0.45, 2.3, 1.20],
  ];
  for (const [x, y, z, w, h] of bloomSpots) {
    pushCrossedCluster(parts, x, y, z, w, h, ATLAS_QUAD.krishnaBloom, 0xf4a882, 0xffece0, 3, 0.34);
  }
  return {
    bark: finalizeMerged(bark, { centerY: 3.9, radX: 4.5, radY: 1.4, radZ: 4.5, treeHeight: 5.2, isBark: true }),
    foliage: finalizeMerged(parts, { centerY: 3.9, radX: 4.5, radY: 1.4, radZ: 4.5, treeHeight: 5.2, isBark: false }),
  };
}

/** 4. Tall slender Debdaru / Ashoka: 6 drooping tapering lance-leaf skirt tiers. */
export function buildAlphaCutDebdaru() {
  const bark = [makeBarkPart(new THREE.CylinderGeometry(0.10, 0.21, 2.8, 6, 1, true).translate(0, 1.4, 0), 0x4b3c2f, 0x6a5644)];
  const parts = [];
  const tiers = [
    [2.15, 2.55, 2.1, 0x48823c],
    [3.20, 2.28, 1.95, 0x4f8e42],
    [4.25, 1.95, 1.80, 0x569646],
    [5.25, 1.60, 1.65, 0x60a14c],
    [6.20, 1.25, 1.50, 0x6bab52],
    [7.05, 0.90, 1.35, 0x7cb85c],
  ];
  for (let t = 0; t < tiers.length; t++) {
    const [y, w, h, hex] = tiers[t];
    pushCrossedCluster(parts, 0, y, 0, w, h, ATLAS_QUAD.krishnaLeaf, hex, hex, 3, 0.12 + t * 0.13);
  }
  return {
    bark: finalizeMerged(bark, { centerY: 4.6, radX: 1.5, radY: 2.8, radZ: 1.5, treeHeight: 7.7, isBark: true }),
    foliage: finalizeMerged(parts, { centerY: 4.6, radX: 1.5, radY: 2.8, radZ: 1.5, treeHeight: 7.7, isBark: false }),
  };
}

/** 5. Heritage Banyan Tree (`Bot tola` Ficus benghalensis): fluted buttressed trunk + spreading boughs + grounded aerial prop-root clusters + broad layered canopy! */
export function buildAlphaCutBanyan() {
  const bark = [];
  // Massive fluted/buttressed core trunk anchored wide into soil
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.68, 1.25, 0.95, 9, 1, true).translate(0, 0.47, 0), 0x675647, 0x8a7663));
  bark.push(makeBarkPart(new THREE.CylinderGeometry(0.50, 0.74, 2.65, 9, 1, true).translate(0, 1.95, 0), 0x705e4d, 0x947f6b));

  // 7 flared ground-hugging buttress roots radiating from trunk base
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.14;
    const ribLen = 1.45 + (i % 2) * 0.35;
    const rib = new THREE.CylinderGeometry(0.14, 0.34, ribLen, 6, 1, true);
    rib.translate(0, ribLen * 0.5, 0);
    rib.rotateZ(-0.62);
    rib.rotateY(a);
    rib.translate(Math.cos(a) * 0.38, 0.0, -Math.sin(a) * 0.38);
    bark.push(makeBarkPart(rib, 0x645344, 0x85715f));
  }

  // 6 massive wide horizontal gnarled primary boughs (note: rotateZ(-tilt) tilts along +X, rotateY(a) maps +X -> (cos a, 0, -sin a)!)
  const limbEnds = [];
  const boughTilt = 1.12;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    const len = 3.75 + (i % 2) * 0.65;
    const bough = new THREE.CylinderGeometry(0.13, 0.28, len, 6, 1, true);
    bough.translate(0, len * 0.5, 0);
    bough.rotateZ(-boughTilt);
    bough.rotateY(a);
    bough.translate(0, 2.75, 0);
    bark.push(makeBarkPart(bough, 0x736150, 0x96826e));
    limbEnds.push({ a, len });
  }

  // Irregular, slender, organic aerial prop roots & hanging tendrils (natural asymmetry, NOT a uniform cage!):
  // Only select boughs carry established grounded prop roots with subtle 2-segment bends; others carry fine hanging tendrils.
  const rootSpecs = [
    // [boughIdx, frac, grounded, rTop, rBot, lateralOff, leanX, leanZ, hangFrac]
    [0, 0.48, true,  0.042, 0.068,  0.05,  0.09, -0.05, 1.0],
    [0, 0.78, false, 0.018, 0.009, -0.14,  0.05,  0.04, 0.58],
    [1, 0.56, true,  0.036, 0.058, -0.08, -0.07,  0.08, 1.0],
    [1, 0.62, false, 0.016, 0.008,  0.12, -0.04,  0.06, 0.44],
    [2, 0.44, true,  0.046, 0.074,  0.04,  0.06,  0.09, 1.0],
    [2, 0.74, false, 0.020, 0.010,  0.16,  0.08, -0.04, 0.72],
    [3, 0.64, true,  0.034, 0.054, -0.10, -0.08, -0.06, 1.0],
    [3, 0.82, false, 0.015, 0.008,  0.09, -0.05,  0.05, 0.48],
    [4, 0.52, true,  0.040, 0.064,  0.06,  0.07, -0.08, 1.0],
    [4, 0.58, false, 0.017, 0.009, -0.15,  0.04, -0.05, 0.65],
    [5, 0.70, false, 0.022, 0.011,  0.08, -0.06,  0.07, 0.76],
    [5, 0.46, false, 0.015, 0.008, -0.12,  0.05,  0.04, 0.42],
  ];
  for (const [bi, frac, grounded, rTop, rBot, lat, lx, lz, hangFrac] of rootSpecs) {
    const { a, len } = limbEnds[bi];
    const cosA = Math.cos(a), sinA = Math.sin(a);
    const tanX = sinA, tanZ = cosA;
    const rDist = len * frac * Math.sin(boughTilt);
    const topY = 2.75 + len * frac * Math.cos(boughTilt);
    const bx = cosA * rDist + tanX * lat;
    const bz = -sinA * rDist + tanZ * lat;
    if (grounded) {
      // Two slightly kinked segments for an organic fibrous prop root reaching soil
      const midY = topY * 0.48;
      const kinkX = bx + lx * 1.15;
      const kinkZ = bz + lz * 1.15;
      const rMid = (rTop + rBot) * 0.48;
      const upperLen = Math.hypot(kinkX - bx, topY - midY, kinkZ - bz);
      const upper = new THREE.CylinderGeometry(rTop, rMid, upperLen, 5, 1, true);
      upper.rotateZ(-Math.atan2(kinkX - bx, topY - midY));
      upper.rotateX(Math.atan2(kinkZ - bz, topY - midY));
      upper.translate((bx + kinkX) * 0.5, (topY + midY) * 0.5, (bz + kinkZ) * 0.5);
      bark.push(makeBarkPart(upper, 0x6b5a4a, 0x8b7865, { swayMask: 0.02 }));

      const baseX = kinkX + lx * 0.55;
      const baseZ = kinkZ + lz * 0.55;
      const lowerLen = Math.hypot(baseX - kinkX, midY + 0.08, baseZ - kinkZ);
      const lower = new THREE.CylinderGeometry(rMid, rBot, lowerLen, 5, 1, true);
      lower.rotateZ(-Math.atan2(baseX - kinkX, midY + 0.08));
      lower.rotateX(Math.atan2(baseZ - kinkZ, midY + 0.08));
      lower.translate((kinkX + baseX) * 0.5, (midY - 0.08) * 0.5, (kinkZ + baseZ) * 0.5);
      bark.push(makeBarkPart(lower, 0x635344, 0x826f5d, { swayMask: 0.01 }));
    } else {
      const rootH = topY * hangFrac;
      const tendril = new THREE.CylinderGeometry(rTop, rBot, rootH, 4, 1, true);
      tendril.rotateZ(lx * 0.7);
      tendril.rotateX(lz * 0.7);
      tendril.translate(bx, topY - rootH * 0.5, bz);
      bark.push(makeBarkPart(tendril, 0x746352, 0x95826e, { swayMask: 0.20 }));
    }
  }

  // Broad, asymmetric, multi-tiered dark-emerald Banyan canopy (14 lush layered clusters!)
  const leaves = [];
  const anchors = [
    [0.0, 5.5, 0.0, 5.2, 3.2, 0x386935, 0x599546],
    [2.8, 4.6, -0.7, 4.2, 2.7, 0x315f30, 0x4f8740],
    [-2.7, 4.7, 0.9, 4.1, 2.7, 0x336231, 0x528b42],
    [0.4, 4.5, -2.8, 4.2, 2.6, 0x2d592c, 0x49803d],
    [-0.3, 4.4, 2.8, 4.1, 2.6, 0x315f30, 0x4e863f],
    [2.2, 4.9, 2.1, 3.8, 2.5, 0x356633, 0x558f44],
    [-2.2, 4.8, -2.1, 3.8, 2.5, 0x356633, 0x558f44],
    [2.1, 5.0, -2.2, 3.6, 2.4, 0x366734, 0x569044],
    [-2.1, 5.1, 2.0, 3.6, 2.4, 0x366734, 0x569044],
    [1.6, 6.0, 0.5, 3.5, 2.3, 0x457c3d, 0x69a64d],
    [-1.7, 6.1, -0.4, 3.4, 2.2, 0x467e3e, 0x6ba84e],
    [0.1, 6.6, -0.2, 3.6, 2.2, 0x4e8841, 0x74b252],
    [3.6, 4.1, 0.4, 3.0, 2.0, 0x2c562a, 0x467b3b],
    [-3.5, 4.1, -0.5, 3.0, 2.0, 0x2c562a, 0x467b3b],
  ];
  for (const [x, y, z, w, h, dHex, lHex] of anchors) {
    pushCrossedCluster(leaves, x, y, z, w, h, ATLAS_QUAD.mango, dHex, lHex, 3, 0.18);
  }
  return {
    bark: finalizeMerged(bark, { centerY: 5.0, radX: 4.8, radY: 2.4, radZ: 4.8, treeHeight: 7.6, isBark: true }),
    foliage: finalizeMerged(leaves, { centerY: 5.0, radX: 4.8, radY: 2.4, radZ: 4.8, treeHeight: 7.6, isBark: false }),
  };
}

/** 6. Clipped / flowering garden shrub card clusters. */
export function buildAlphaCutShrub() {
  const parts = [];
  pushCrossedCluster(parts, 0, 0.50, 0, 1.25, 1.05, ATLAS_QUAD.mango, 0x629944, 0x84bb58, 3, 0.1);
  pushCrossedCluster(parts, 0.38, 0.38, 0.22, 0.9, 0.78, ATLAS_QUAD.mango, 0x5a8f3e, 0x7ab250, 2, 0.1);
  pushCrossedCluster(parts, -0.35, 0.38, -0.22, 0.88, 0.76, ATLAS_QUAD.krishnaBloom, 0xf2a5bc, 0xffd088, 2, 0.15);
  return {
    bark: null,
    foliage: finalizeMerged(parts, { centerY: 0.45, radX: 0.85, radY: 0.6, radZ: 0.85, treeHeight: 1.05, isBark: false }),
  };
}

/** 7. Marigold border clump (left half of accentFloraAtlas: u 0.01..0.49). */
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

/** 8. Curved grass tuft clump (right half of accentFloraAtlas: u 0.51..0.99). */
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

/** 9. Fallen red Krishnachura petals & dry leaf scatter disc (1 single InstancedMesh draw call). */
export function buildFallenPetalsGeometry() {
  const parts = [];
  const offsets = [
    [-0.14, 0.008, -0.09, 0.16, 0.09, 0.4],
    [0.12, 0.009, 0.08, 0.14, 0.08, -0.7],
    [0.02, 0.010, -0.16, 0.15, 0.09, 1.1],
    [-0.08, 0.008, 0.15, 0.13, 0.08, 2.2],
  ];
  for (const [ox, oy, oz, w, d, rot] of offsets) {
    const p = new THREE.PlaneGeometry(w, d);
    p.rotateX(-Math.PI / 2);
    p.rotateY(rot);
    p.translate(ox, oy, oz);
    const non = p.toNonIndexed();
    p.dispose();
    parts.push(non);
  }
  return finalizeMerged(parts);
}
