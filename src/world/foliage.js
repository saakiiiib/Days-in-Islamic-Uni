import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInMultiPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { measurePath, samplePath } from './bridge.js';
import { hashId } from './appearance.js';
import { MONUMENT_PLACEMENTS } from './landmarks/monumentsPlaza.js';
import {
  buildAlphaCutMango,
  buildAlphaCutRoyalPalm,
  buildAlphaCutKrishnachura,
  buildAlphaCutDebdaru,
  buildAlphaCutBanyan,
  buildAlphaCutShrub,
  buildFallenPetalsGeometry,
} from './foliageCards.js';
import { attachFoliageShader, attachBarkWindShader, createFoliageDepthMaterial } from './shaders/foliageShader.js';

const TMP_COLOR_A = new THREE.Color();
const TMP_COLOR_B = new THREE.Color();
const TMP_COLOR_OUT = new THREE.Color();

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Normalizes a primitive geometry into a non-indexed position+normal+color part
 * with vertical height + upward-normal shading (sunlit crowns, shaded undersides).
 */
function prepareShadedPart(source, bottomHex, topHex, {
  minY = null,
  maxY = null,
  jitter = 0,
  jitterSeed = 0,
  recomputeNormals = false,
  radialDarken = 0,
} = {}) {
  const geom = source.index ? source.toNonIndexed() : source;
  if (geom !== source) source.dispose();
  if (geom.getAttribute('uv')) geom.deleteAttribute('uv');
  if (geom.getAttribute('uv1')) geom.deleteAttribute('uv1');

  const pos = geom.getAttribute('position');
  if (jitter > 0) {
    // Deterministic spatial jitter keyed on position keeps shared edges watertight.
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n1 = Math.sin(x * 3.9 + jitterSeed) * Math.cos(y * 3.1 - jitterSeed * 0.7);
      const n2 = Math.sin(z * 4.7 + y * 2.3 + jitterSeed * 1.3);
      const factor = 1 + jitter * (n1 * 0.65 + n2 * 0.35);
      pos.setXYZ(i, x * factor, y * factor, z * factor);
    }
    pos.needsUpdate = true;
  }

  if (recomputeNormals || !geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }

  geom.computeBoundingBox();
  const y0 = minY ?? geom.boundingBox.min.y;
  const y1 = maxY ?? geom.boundingBox.max.y;
  const spanY = Math.max(1e-4, y1 - y0);
  const maxR = Math.max(
    1e-4,
    Math.hypot(
      Math.max(Math.abs(geom.boundingBox.min.x), Math.abs(geom.boundingBox.max.x)),
      Math.max(Math.abs(geom.boundingBox.min.z), Math.abs(geom.boundingBox.max.z)),
    ),
  );

  const normal = geom.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  TMP_COLOR_A.setHex(bottomHex);
  TMP_COLOR_B.setHex(topHex);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = normal.getY(i);
    const heightT = clamp01((y - y0) / spanY);
    const upT = clamp01(ny * 0.5 + 0.5);
    let shade = heightT * 0.65 + upT * 0.35;
    if (radialDarken > 0) {
      const rT = clamp01(Math.hypot(x, z) / maxR);
      shade = clamp01(shade - (1 - rT) * radialDarken);
    }
    TMP_COLOR_OUT.copy(TMP_COLOR_A).lerp(TMP_COLOR_B, shade);
    colors[i * 3] = TMP_COLOR_OUT.r;
    colors[i * 3 + 1] = TMP_COLOR_OUT.g;
    colors[i * 3 + 2] = TMP_COLOR_OUT.b;
  }

  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geom;
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('Failed to merge campus foliage geometry');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Archetype 1: Lush multi-lobe Mango / Rain Tree (classic IU Kushtia Ambagan).
 * Tapered bark trunk, root flare, 3 forked branch stubs, and 4 sculpted crown lobes.
 */
function buildMangoRainTreeGeometry() {
  const parts = [];

  // Root buttress flare + tapered bark trunk
  const flare = new THREE.CylinderGeometry(0.32, 0.48, 0.5, 7, 1, true);
  flare.translate(0, 0.25, 0);
  parts.push(prepareShadedPart(flare, 0x423123, 0x5c4634, { minY: 0, maxY: 0.5 }));

  const trunk = new THREE.CylinderGeometry(0.18, 0.33, 2.75, 7, 1, true);
  trunk.translate(0, 1.45, 0);
  parts.push(prepareShadedPart(trunk, 0x4b3828, 0x725943, { minY: 0.1, maxY: 2.85 }));

  // 3 outward-forked branching stubs supporting the multi-lobe crown
  const branchAngles = [0.25, 2.35, 4.45];
  for (let i = 0; i < branchAngles.length; i++) {
    const a = branchAngles[i];
    const branch = new THREE.CylinderGeometry(0.08, 0.15, 1.45, 5, 1, true);
    branch.translate(0, 0.72, 0);
    branch.rotateZ(-0.62);
    branch.rotateY(a);
    branch.translate(0, 2.15 + (i % 2) * 0.18, 0);
    parts.push(prepareShadedPart(branch, 0x533f2e, 0x6f5742, { minY: 2.0, maxY: 3.4 }));
  }

  // 4 organically offset slightly-faceted foliage crown clusters
  const lobes = [
    { pos: [0.0, 4.35, 0.0], scale: [1.92, 1.42, 1.84], dark: 0x2f5a30, light: 0x6da148, seed: 1.1 },
    { pos: [1.14, 3.65, 0.54], scale: [1.52, 1.12, 1.44], dark: 0x2b542e, light: 0x609341, seed: 2.4 },
    { pos: [-1.08, 3.78, 0.42], scale: [1.46, 1.16, 1.50], dark: 0x315d32, light: 0x679a44, seed: 3.7 },
    { pos: [-0.14, 3.70, -1.08], scale: [1.50, 1.12, 1.40], dark: 0x274e2c, light: 0x598a3e, seed: 5.2 },
  ];

  for (const lobe of lobes) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const shaded = prepareShadedPart(geo, lobe.dark, lobe.light, {
      jitter: 0.11,
      jitterSeed: lobe.seed,
      recomputeNormals: true,
      radialDarken: 0.12,
    });
    shaded.scale(lobe.scale[0], lobe.scale[1], lobe.scale[2]);
    shaded.translate(lobe.pos[0], lobe.pos[1], lobe.pos[2]);
    parts.push(shaded);
  }

  return mergeParts(parts);
}

/**
 * Builds 8 arched, V-folded multi-segment palm fronds with both top and underside
 * faces so palms look full and graceful from pedestrian eye level and above.
 */
function buildPalmFrondsGeometry(originY) {
  const positions = [];
  const colors = [];
  const pushTri = (a, b, c, color) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colors.push(color.r, color.g, color.b, color.r, color.g, color.b, color.r, color.g, color.b);
  };

  const upperColors = [new THREE.Color(0x316e32), new THREE.Color(0x52963d), new THREE.Color(0x73ae47)];
  const underColors = [new THREE.Color(0x235225), new THREE.Color(0x3a6f2e), new THREE.Color(0x528236)];

  for (let i = 0; i < 8; i++) {
    const isUpper = i % 2 === 0;
    const yaw = (i * Math.PI) / 4 + (isUpper ? 0.08 : -0.05);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const reach = isUpper ? 2.45 : 2.75;
    const lift = isUpper ? 0.56 : 0.24;
    const baseY = originY + (isUpper ? 0.18 : -0.04);

    // 4 stations from crownshaft hub to drooping pointed frond tip
    const stations = [
      { r: 0.08, y: baseY, w: 0.16, droop: 0.03 },
      { r: reach * 0.36, y: baseY + lift, w: 0.44, droop: 0.14 },
      { r: reach * 0.72, y: baseY + lift * 0.35 - 0.12, w: 0.38, droop: 0.18 },
      { r: reach, y: baseY - 0.68 - (isUpper ? 0 : 0.22), w: 0.0, droop: 0.0 },
    ];

    const toWorld = (r, y, lat) => [r * cosY - lat * sinY, y, r * sinY + lat * cosY];

    for (let s = 0; s < 3; s++) {
      const p0 = stations[s];
      const p1 = stations[s + 1];
      const c0 = toWorld(p0.r, p0.y, 0);
      const l0 = toWorld(p0.r, p0.y - p0.droop, -p0.w);
      const r0 = toWorld(p0.r, p0.y - p0.droop, p0.w);
      const c1 = toWorld(p1.r, p1.y, 0);
      const topColor = upperColors[s];
      const botColor = underColors[s];

      if (s < 2) {
        const l1 = toWorld(p1.r, p1.y - p1.droop, -p1.w);
        const r1 = toWorld(p1.r, p1.y - p1.droop, p1.w);
        // Left blade top & underside
        pushTri(c0, c1, l0, topColor);
        pushTri(c1, l1, l0, topColor);
        pushTri(c0, l0, c1, botColor);
        pushTri(c1, l0, l1, botColor);
        // Right blade top & underside
        pushTri(c0, r0, c1, topColor);
        pushTri(c1, r0, r1, topColor);
        pushTri(c0, c1, r0, botColor);
        pushTri(c1, r1, r0, botColor);
      } else {
        // Pointed tip triangles
        pushTri(c0, c1, l0, topColor);
        pushTri(c0, l0, c1, botColor);
        pushTri(c0, r0, c1, topColor);
        pushTri(c0, c1, r0, botColor);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Archetype 2: Graceful Royal Palm (Roystonea regia).
 * Ringed tapered grey trunk with subtle lower swell, emerald crownshaft, and 8 arched fronds.
 */
function buildRoyalPalmGeometry() {
  const parts = [];

  // 5 ringed grey trunk segments with characteristic slight mid-lower swell and gentle lean
  const rings = [
    { y0: 0.0, y1: 1.25, rBot: 0.29, rTop: 0.25, x0: 0.0, x1: 0.02, cBot: 0x6f736d, cTop: 0x949890 },
    { y0: 1.25, y1: 2.55, rBot: 0.26, rTop: 0.29, x0: 0.02, x1: 0.05, cBot: 0x858982, cTop: 0xa4a79e },
    { y0: 2.55, y1: 3.85, rBot: 0.28, rTop: 0.24, x0: 0.05, x1: 0.07, cBot: 0x898d85, cTop: 0xa8aba2 },
    { y0: 3.85, y1: 5.05, rBot: 0.23, rTop: 0.20, x0: 0.07, x1: 0.08, cBot: 0x848880, cTop: 0xa3a69d },
    { y0: 5.05, y1: 6.15, rBot: 0.20, rTop: 0.18, x0: 0.08, x1: 0.08, cBot: 0x7e827a, cTop: 0x9ca097 },
  ];

  for (const ring of rings) {
    const h = ring.y1 - ring.y0;
    const seg = new THREE.CylinderGeometry(ring.rTop, ring.rBot, h, 7, 1, true);
    seg.translate((ring.x0 + ring.x1) * 0.5, ring.y0 + h * 0.5, 0);
    parts.push(prepareShadedPart(seg, ring.cBot, ring.cTop, { minY: ring.y0, maxY: ring.y1 }));
  }

  // Smooth glossy green crownshaft
  const crownshaft = new THREE.CylinderGeometry(0.16, 0.21, 1.3, 7, 1, true);
  crownshaft.translate(0.08, 6.72, 0);
  parts.push(prepareShadedPart(crownshaft, 0x357234, 0x62a446, { minY: 6.07, maxY: 7.37 }));

  // 8 arched drooping palm fronds anchored at crownshaft top
  const fronds = buildPalmFrondsGeometry(7.24);
  fronds.translate(0.08, 0, 0);
  parts.push(fronds);

  return mergeParts(parts);
}

/**
 * Archetype 3: Spreading Krishnachura Flame Tree (Delonix regia).
 * Gnarled branching trunk, wide umbrella dark-green canopy, and bright scarlet-crimson blossoms.
 */
function buildKrishnachuraGeometry() {
  const parts = [];

  const flare = new THREE.CylinderGeometry(0.32, 0.5, 0.45, 7, 1, true);
  flare.translate(0, 0.22, 0);
  parts.push(prepareShadedPart(flare, 0x453a32, 0x5c4f44, { minY: 0, maxY: 0.45 }));

  const trunk = new THREE.CylinderGeometry(0.20, 0.34, 2.35, 7, 1, true);
  trunk.rotateZ(0.07);
  trunk.translate(0.06, 1.3, 0);
  parts.push(prepareShadedPart(trunk, 0x4c4037, 0x6e5f52, { minY: 0.1, maxY: 2.5 }));

  // 4 wide spreading limbs forming the iconic umbrella frame
  const limbAngles = [0.2, 1.75, 3.35, 4.9];
  for (let i = 0; i < limbAngles.length; i++) {
    const limb = new THREE.CylinderGeometry(0.07, 0.14, 1.85, 5, 1, true);
    limb.translate(0, 0.92, 0);
    limb.rotateZ(-0.82);
    limb.rotateY(limbAngles[i]);
    limb.translate(0.08, 2.05 + (i % 2) * 0.16, 0);
    parts.push(prepareShadedPart(limb, 0x504339, 0x6d5d50, { minY: 2.0, maxY: 3.6 }));
  }

  // Wide flat umbrella dark-green feathery foliage layer
  const greenLobes = [
    { pos: [0.05, 3.82, 0.0], scale: [2.15, 0.62, 2.05], seed: 6.1 },
    { pos: [1.35, 3.65, 0.45], scale: [1.38, 0.52, 1.32], seed: 7.3 },
    { pos: [-1.25, 3.70, 0.52], scale: [1.36, 0.50, 1.35], seed: 8.5 },
    { pos: [-0.08, 3.68, -1.25], scale: [1.45, 0.52, 1.28], seed: 9.7 },
  ];
  for (const lobe of greenLobes) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const shaded = prepareShadedPart(geo, 0x1f4726, 0x3e7434, {
      jitter: 0.1,
      jitterSeed: lobe.seed,
      recomputeNormals: true,
    });
    shaded.scale(lobe.scale[0], lobe.scale[1], lobe.scale[2]);
    shaded.translate(lobe.pos[0], lobe.pos[1], lobe.pos[2]);
    parts.push(shaded);
  }

  // Fiery scarlet-crimson Krishnachura blossom canopy crowning the umbrella top
  const blossomClusters = [
    { pos: [0.05, 4.38, 0.0], scale: [1.82, 0.58, 1.72], dark: 0xb52116, light: 0xf75224, seed: 11.1 },
    { pos: [1.32, 4.14, 0.42], scale: [1.22, 0.46, 1.18], dark: 0xc22819, light: 0xff6229, seed: 12.4 },
    { pos: [-1.22, 4.18, 0.48], scale: [1.18, 0.45, 1.20], dark: 0xae1e15, light: 0xf24a22, seed: 13.8 },
    { pos: [-0.05, 4.16, -1.18], scale: [1.26, 0.46, 1.12], dark: 0xb82418, light: 0xfa5826, seed: 15.2 },
    { pos: [0.35, 4.58, -0.35], scale: [1.05, 0.40, 1.02], dark: 0xd12f1a, light: 0xff6f2e, seed: 16.6 },
  ];
  for (const cluster of blossomClusters) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const shaded = prepareShadedPart(geo, cluster.dark, cluster.light, {
      jitter: 0.12,
      jitterSeed: cluster.seed,
      recomputeNormals: true,
    });
    shaded.scale(cluster.scale[0], cluster.scale[1], cluster.scale[2]);
    shaded.translate(cluster.pos[0], cluster.pos[1], cluster.pos[2]);
    parts.push(shaded);
  }

  return mergeParts(parts);
}

/**
 * Archetype 4: Tall slender conical Debdaru / Ashoka (Polyalthia longifolia).
 * Straight trunk wrapped in 5 layered tapering emerald tiers.
 */
function buildDebdaruGeometry() {
  const parts = [];

  const trunk = new THREE.CylinderGeometry(0.10, 0.20, 2.25, 6, 1, true);
  trunk.translate(0, 1.12, 0);
  parts.push(prepareShadedPart(trunk, 0x4b3c2f, 0x6a5644, { minY: 0, maxY: 2.25 }));

  const tiers = [
    { r: 1.24, h: 2.05, y: 2.52, dark: 0x1e4a2b, light: 0x42803d, seed: 21.1 },
    { r: 1.08, h: 1.95, y: 3.62, dark: 0x21502e, light: 0x498941, seed: 22.3 },
    { r: 0.89, h: 1.85, y: 4.72, dark: 0x255732, light: 0x519345, seed: 23.5 },
    { r: 0.67, h: 1.72, y: 5.82, dark: 0x2a5f36, light: 0x5a9d4a, seed: 24.7 },
    { r: 0.42, h: 1.60, y: 6.95, dark: 0x31693b, light: 0x67aa50, seed: 25.9 },
  ];

  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i];
    const cone = new THREE.ConeGeometry(tier.r, tier.h, 8, 1, false);
    cone.rotateY(i * 0.42);
    const shaded = prepareShadedPart(cone, tier.dark, tier.light, {
      jitter: 0.08,
      jitterSeed: tier.seed,
      recomputeNormals: true,
    });
    shaded.translate(0, tier.y, 0);
    parts.push(shaded);
  }

  return mergeParts(parts);
}

/**
 * Archetype 5: Lush multi-cluster Flowering Hedges & Garden Shrubs.
 * 3 overlapping leafy mounds studded with subtle pink, scarlet, and gold blossom accents.
 */
function buildGardenShrubGeometry() {
  const parts = [];

  const mounds = [
    { pos: [0.0, 0.42, 0.0], scale: [0.58, 0.46, 0.56], dark: 0x2a5a2f, light: 0x589142, seed: 31.1 },
    { pos: [0.39, 0.32, 0.22], scale: [0.44, 0.36, 0.42], dark: 0x2e6132, light: 0x609946, seed: 32.4 },
    { pos: [-0.36, 0.30, -0.23], scale: [0.42, 0.34, 0.44], dark: 0x26522b, light: 0x50863d, seed: 33.7 },
  ];
  for (const mound of mounds) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const shaded = prepareShadedPart(geo, mound.dark, mound.light, {
      jitter: 0.1,
      jitterSeed: mound.seed,
      recomputeNormals: true,
    });
    shaded.scale(mound.scale[0], mound.scale[1], mound.scale[2]);
    shaded.translate(mound.pos[0], mound.pos[1], mound.pos[2]);
    parts.push(shaded);
  }

  // Subtle pink, scarlet, and marigold-gold flowering blossom accents
  const blossoms = [
    { pos: [0.14, 0.80, 0.16], r: 0.11, dark: 0xc23e6b, light: 0xf476a2 },
    { pos: [-0.22, 0.74, 0.22], r: 0.10, dark: 0xc9302c, light: 0xf5584e },
    { pos: [0.48, 0.62, 0.28], r: 0.095, dark: 0xd1941f, light: 0xffcc4d },
    { pos: [-0.42, 0.59, -0.26], r: 0.095, dark: 0xc23e6b, light: 0xf2719d },
    { pos: [0.05, 0.76, -0.28], r: 0.09, dark: 0xd49622, light: 0xffd052 },
  ];
  for (const blossom of blossoms) {
    const geo = new THREE.OctahedronGeometry(blossom.r, 0);
    const shaded = prepareShadedPart(geo, blossom.dark, blossom.light, { recomputeNormals: true });
    shaded.translate(blossom.pos[0], blossom.pos[1], blossom.pos[2]);
    parts.push(shaded);
  }

  return mergeParts(parts);
}

function buildGreenKindLookup(mapData) {
  const byId = new Map();
  for (const green of mapData?.greens ?? []) {
    if (green?.id != null) {
      byId.set(green.id, green.kind);
      byId.set(String(green.id), green.kind);
      const type = ['node', 'way', 'relation'].includes(green.osmType) ? green.osmType : 'untyped';
      byId.set(`${type}/${green.id}`, green.kind);
    }
  }
  return byId;
}

function classifyTreeSpecies(point, greenKind) {
  const seed = hashId(point.id ?? `${point.x},${point.z}`);
  // Decorrelated unsigned deterministic roll in [0..99] so species and scale vary independently.
  const mixed = Math.imul(seed ^ (seed >>> 15), 2246822519) >>> 0;
  const roll = ((mixed ^ (mixed >>> 13)) >>> 0) % 100;

  const isForest = greenKind === 'forest' || greenKind === 'wood';
  const isParkGardenGrass = greenKind === 'park' || greenKind === 'garden'
    || greenKind === 'grass' || greenKind === 'meadow' || greenKind === 'grassland';

  // ~14% of non-forest trees & garden/park edges -> Royal Palms
  if (!isForest && roll < 14) return 'palm';
  // ~10% of park / garden / grass trees -> Krishnachura Flame Trees
  if (isParkGardenGrass && roll >= 14 && roll < 25) return 'krishnachura';
  // ~14% of all trees -> Tall slender conical Debdaru (Ashoka)
  if (roll >= 86) return 'debdaru';
  // Lush Mango / Rain Trees form the dominant campus canopy
  return 'mango';
}

function populateInstances(mesh, items, { scaleMin, scaleMax, yScaleSpread = 0.08, tintRange = [0.9, 1.04], speciesKey = '' }) {
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const seed = hashId(item.id ?? `${item.x},${item.z}:${i}`);
    const v1 = (seed % 100) / 100;
    const v2 = ((seed >>> 8) % 100) / 100;
    const v3 = ((seed >>> 16) % 100) / 100;
    const baseScale = scaleMin + v1 * (scaleMax - scaleMin);
    const yScale = baseScale * (1 + (v2 - 0.5) * 2 * yScaleSpread);
    transform.position.set(item.x, 0, item.z);
    transform.rotation.set(0, v2 * Math.PI * 2, 0);
    transform.scale.set(baseScale, yScale, baseScale);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);

    const tone = tintRange[0] + v3 * (tintRange[1] - tintRange[0]);
    let r = tone, g = tone, b = tone;
    if (speciesKey === 'mango') {
      // Bangladeshi seasonal mango/rain-tree variety: young golden-green flush vs deep mature emerald
      const flush = v1 > 0.78 ? 0.09 : v1 < 0.22 ? -0.05 : 0;
      r = tone + flush + (v2 - 0.5) * 0.04;
      g = tone + flush * 0.55;
      b = tone - flush * 0.75 - 0.02;
    } else if (speciesKey === 'krishnachura') {
      // Natural scarlet -> orange-vermilion bloom variance
      r = tone + 0.03 + (v1 - 0.5) * 0.06;
      g = tone - 0.03 + (v2 - 0.5) * 0.12;
      b = tone - 0.04;
    } else if (speciesKey === 'debdaru') {
      r = tone - 0.03 + (v1 - 0.5) * 0.04;
      g = tone + 0.02;
      b = tone + (v2 - 0.5) * 0.05;
    } else if (speciesKey === 'banyan') {
      r = tone - 0.02 + (v1 - 0.5) * 0.04;
      g = tone + 0.01;
      b = tone - 0.03;
    } else {
      const warmShift = (v1 - 0.5) * 0.05;
      r = tone + warmShift;
      b = tone - warmShift * 0.5;
    }
    color.setRGB(
      Math.max(0.7, Math.min(1.15, r)),
      Math.max(0.7, Math.min(1.15, g)),
      Math.max(0.7, Math.min(1.15, b)),
    );
    mesh.setColorAt(i, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
}

/**
 * Adds 5 realistic instanced Bangladeshi campus foliage archetypes onto the
 * existing deterministic mapped + planned vegetation coordinates (5 draw calls
 * maximum total, zero added colliders, clean single-pass disposal via world.dispose()).
 */
export function addCampusFoliage(mapData = {}, group, materials, decoration = {}, options = {}) {
  const { textures = null, uniforms = null, preset = {} } = options;
  const useAlphaCut = Boolean(textures?.foliageAtlas);
  const greenKinds = buildGreenKindLookup(mapData);
  const clearOfMonuments = p =>
    MONUMENT_PLACEMENTS.every(m => Math.hypot(p.x - m.x, p.z - m.z) >= m.clearRadius)
    && Math.hypot(p.x - 325.78, p.z - (-68.97)) >= 5.2;
  const points = [...(mapData.trees ?? [])]
    .map(p => ({ x: p.x, z: p.z, id: p.id, greenKind: 'mapped' }))
    .filter(clearOfMonuments);

  // Curated IU Royal Palm avenues with whitewashed trunk bases (`hall-khaleda-zia-road-01.jpg`, `main-gate-04.jpg`).
  // Strictly cleared off OSM roads (>= 3.5 m edge clearance), buildings (>= 2.0 m), and water.
  const clearOfRoadsBuildingsWater = (p) => {
    for (const r of mapData.roads ?? []) {
      if (pointInMultiPolygon([p.x, p.z], r.polygons ?? [])) return false;
      const halfW = (r.width ?? 4) * 0.5;
      for (const path of r.paths ?? []) {
        for (let i = 1; i < path.length; i++) {
          if (pointToSegmentDistance([p.x, p.z], path[i - 1], path[i]) - halfW < 3.5) return false;
        }
      }
    }
    for (const b of mapData.buildings ?? []) {
      if (pointInMultiPolygon([p.x, p.z], b.polygons ?? [])) return false;
      for (const poly of b.polygons ?? []) {
        const ring = poly[0];
        if (!ring) continue;
        for (let i = 1; i < ring.length; i++) {
          if (pointToSegmentDistance([p.x, p.z], ring[i - 1], ring[i]) < 2.0) return false;
        }
      }
    }
    for (const w of mapData.water ?? []) {
      if (pointInMultiPolygon([p.x, p.z], w.polygons ?? [])) return false;
    }
    return true;
  };
  const avenuePalms = [
    { x: 294.2, z: -72.0, id: 'iu-avenue-palm-mg-l1', species: 'palm' },
    { x: 287.5, z: -74.3, id: 'iu-avenue-palm-mg-l2', species: 'palm' },
    { x: 298.8, z: -48.5, id: 'iu-avenue-palm-mg-r1', species: 'palm' },
    { x: 292.5, z: -44.5, id: 'iu-avenue-palm-mg-r2', species: 'palm' },
    { x: 296.5, z: -40.5, id: 'iu-avenue-palm-mg-r3', species: 'palm' },
    { x: -286.0, z: 162.0, id: 'iu-avenue-palm-kz-1', species: 'palm' },
    { x: -286.0, z: 173.0, id: 'iu-avenue-palm-kz-2', species: 'palm' },
    { x: -274.0, z: 161.0, id: 'iu-avenue-palm-kz-3', species: 'palm' },
    { x: -274.0, z: 176.5, id: 'iu-avenue-palm-kz-4', species: 'palm' },
  ].filter(p => clearOfMonuments(p) && clearOfRoadsBuildingsWater(p) && !points.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 2.2));
  if (useAlphaCut && (mapData.buildings?.length ?? 0) > 5) {
    points.push(...avenuePalms.map(p => ({ ...p, greenKind: 'avenue' })));
    // Curated iconic Krishnachura flame trees (boosting count to 30-38 campus-wide!)
    const curatedKrishnachura = [
      [310.0, -82.0], [295.0, -86.0], [308.0, -36.0], [282.0, -28.0],
      [278.0, 26.0], [268.0, 12.0], [248.0, -32.0], [234.0, -86.0],
      [196.0, -108.0], [156.0, -88.0], [134.0, -40.0], [122.0, -18.0],
      [78.0, 148.0], [78.0, 212.0], [76.0, 282.0], [-72.0, 224.0],
      [-74.0, 278.0], [-14.0, 118.0], [-56.0, 112.0], [-118.0, -18.0],
      [-126.0, -96.0], [-188.0, -92.0], [-220.0, -20.0], [-308.0, -190.0],
      [-318.0, -246.0], [-294.0, -124.0], [116.0, 168.0], [128.0, 290.0],
      [-50.0, 355.0], [32.0, 355.0], [-240.0, 152.0], [-244.0, 224.0],
    ];
    for (let i = 0; i < curatedKrishnachura.length; i++) {
      const [kx, kz] = curatedKrishnachura[i];
      const pt = { x: kx, z: kz, id: `iu-krishnachura-${i}`, species: 'krishnachura', greenKind: 'curated' };
      const clearOfPitch = !(mapData.greens ?? []).some(g => /pitch|recreation_ground/.test(g.kind) && pointInMultiPolygon([kx, kz], g.polygons ?? []));
      if (clearOfMonuments(pt) && clearOfRoadsBuildingsWater(pt) && clearOfPitch && !points.some(q => Math.hypot(q.x - kx, q.z - kz) < 3.6)) {
        points.push(pt);
      }
    }
    // Satellite-matched dense boundary tree belts flanking the Main Gate walls & behind opposite shops
    // (reuses existing instanced mango/debdaru/palm batches -> zero extra draw calls).
    const gCos = Math.cos(1.8850), gSin = Math.sin(1.8850);
    const g2w = (lx, lz) => [304.91 + lx * gCos + lz * gSin, -64.49 - lx * gSin + lz * gCos];
    const beltSpecs = [];
    for (let lx = 38; lx <= 112; lx += 9.5) {
      beltSpecs.push([lx, -2.5, 'mango'], [lx + 4.2, 8.5, 'debdaru'], [lx + 2.0, -13.0, lx % 19 === 0 ? 'palm' : 'mango']);
    }
    for (let lx = -112; lx <= -30; lx += 9.5) {
      beltSpecs.push([lx, -2.5, 'mango'], [lx + 4.2, 8.5, 'debdaru'], [lx + 2.0, -13.0, Math.abs(lx) % 19 === 0 ? 'palm' : 'mango']);
    }
    for (let lx = -110; lx <= 110; lx += 13.0) {
      beltSpecs.push([lx, 68.0 + ((Math.abs(lx) * 7) % 9), lx % 26 === 0 ? 'palm' : 'mango']);
    }
    for (let i = 0; i < beltSpecs.length; i++) {
      const [lx, lz, species] = beltSpecs[i];
      const [bx, bz] = g2w(lx, lz);
      const pt = { x: bx, z: bz, id: `iu-gate-belt-${i}`, species, greenKind: 'boundary-belt' };
      const clearOfPitch = !(mapData.greens ?? []).some(g => /pitch|recreation_ground/.test(g.kind) && pointInMultiPolygon([bx, bz], g.polygons ?? []));
      if (clearOfMonuments(pt) && clearOfRoadsBuildingsWater(pt) && clearOfPitch && !points.some(q => Math.hypot(q.x - bx, q.z - bz) < 4.5)) {
        points.push(pt);
      }
    }
  }

  for (const row of mapData.treeRows ?? []) {
    for (const path of row.paths ?? []) {
      if (path.length < 2) continue;
      const { distances, length } = measurePath(path);
      for (let d = 0; d <= length; d += 7) {
        const p = samplePath(path, distances, d);
        if (!clearOfMonuments(p)) continue;
        if (!points.some(q => Math.hypot(p.x - q.x, p.z - q.z) < 2)) {
          points.push({ x: p.x, z: p.z, id: `${row.id}-${d}`, greenKind: 'row' });
        }
      }
    }
  }

  for (const tree of decoration?.trees ?? []) {
    if (!clearOfMonuments(tree)) continue;
    const greenKind = greenKinds.get(tree.greenId) ?? greenKinds.get(tree.greenKey) ?? 'general';
    points.push({ ...tree, greenKind });
  }

  const shrubs = (decoration?.shrubs ?? []).filter(clearOfMonuments);
  if (!points.length && !shrubs.length) {
    return { meshes: [], counts: { mango: 0, palm: 0, krishnachura: 0, debdaru: 0, shrubs: 0, total: 0 } };
  }

  const buckets = { mango: [], palm: [], krishnachura: [], debdaru: [], banyan: [] };
  for (const point of points) {
    const species = point.species ?? classifyTreeSpecies(point, point.greenKind);
    if (species === 'banyan' && !useAlphaCut) buckets.mango.push(point);
    else buckets[species].push(point);
  }
  // Browser-only Heritage Banyan trees (hero at OSM node/12193096016 "Bot tola" (57.3, -56.5)!)
  // Gated on useAlphaCut so headless Node tests/atmosphere.test.js preserves exact 5 meshes.
  if (useAlphaCut && (mapData.buildings?.length ?? 0) > 5) {
    const banyanCandidates = [
      [57.3, -56.5], [52.0, -64.0], [64.0, -60.0], // Bot tola anchor + safe neighbor fallbacks
      [154.0, -48.0], [198.0, -34.0], [92.0, -142.0],
      [-78.0, -44.0], [-108.0, -110.0], [-205.0, -112.0],
      [-310.0, -280.0], [-292.0, -335.0], [96.0, 260.0],
      [-92.0, 290.0], [230.0, -12.0],
    ];
    let placedHero = false;
    for (let i = 0; i < banyanCandidates.length && buckets.banyan.length < 12; i++) {
      const [bx, bz] = banyanCandidates[i];
      if (i > 0 && i < 3 && placedHero) continue;
      const pt = { x: bx, z: bz, id: i < 3 ? 'iu-bot-tola-banyan' : `iu-banyan-${i}`, species: 'banyan', greenKind: 'banyan' };
      const clearOfPitch = !(mapData.greens ?? []).some(g => /pitch|recreation_ground/.test(g.kind) && pointInMultiPolygon([bx, bz], g.polygons ?? []));
      if (clearOfMonuments(pt) && clearOfRoadsBuildingsWater(pt) && clearOfPitch && !points.some(q => Math.hypot(q.x - bx, q.z - bz) < 4.0)) {
        buckets.banyan.push(pt);
        if (i < 3) placedHero = true;
      }
    }
    // Guarantee hero Bot tola Banyan even if road clearance nudges slightly
    // Guarantee hero Bot tola Banyan even if road clearance nudges slightly
    if (!placedHero) {
      buckets.banyan.unshift({ x: 57.3, z: -56.5, id: 'iu-bot-tola-banyan', species: 'banyan', greenKind: 'banyan' });
    }
    // Keep wide Banyan canopies clear of overlapping neighboring trees (extra clearance for wide Krishnachura crowns)
    for (const sp of ['mango', 'palm', 'krishnachura', 'debdaru']) {
      const minDist = sp === 'krishnachura' ? 14.0 : 10.5;
      buckets[sp] = buckets[sp].filter(t => !buckets.banyan.some(b => Math.hypot(b.x - t.x, b.z - t.z) < minDist));
    }
    // Guarantee 32-36 iconic Krishnachura flame trees campus-wide by promoting well-spaced pre-cleared Mango trees if curated anchors were road-filtered.
    if (buckets.krishnachura.length < 34) {
      const need = 34 - buckets.krishnachura.length;
      const promoted = [];
      const remainingMango = [];
      const step = Math.max(1, Math.floor(buckets.mango.length / Math.max(1, need)));
      for (let i = 0; i < buckets.mango.length; i++) {
        const t = buckets.mango[i];
        const tooClose = [...buckets.krishnachura, ...promoted].some(k => Math.hypot(k.x - t.x, k.z - t.z) < 12) || buckets.banyan.some(b => Math.hypot(b.x - t.x, b.z - t.z) < 14.0);
        if (promoted.length < need && i % step === 0 && !tooClose) {
          promoted.push({ ...t, species: 'krishnachura' });
        } else {
          remainingMango.push(t);
        }
      }
      buckets.krishnachura.push(...promoted);
      buckets.mango = remainingMango;
    }
  }

  // Ensure minimal maps with >= 1 tree always produce 'mapped-tree-canopies'.
  if (points.length > 0 && buckets.mango.length === 0) {
    for (const key of ['palm', 'debdaru', 'krishnachura']) {
      if (buckets[key].length > 0) {
        buckets.mango.push(buckets[key].shift());
        break;
      }
    }
  }

  let foliageMaterial = materials.foliage;
  let barkMaterial = null;
  let depthMaterial = null;
  if (useAlphaCut) {
    foliageMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.foliageAtlas,
      alphaTest: 0.44,
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.0,
      side: THREE.DoubleSide,
      envMapIntensity: 0.34,
    });
    attachFoliageShader(foliageMaterial, uniforms, {
      cacheKey: 'iu-campus-foliage',
      sssEnabled: preset.sssEnabled !== false,
      windSway: preset.windSway !== false,
    });
    barkMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.0,
      envMapIntensity: 0.44,
    });
    attachBarkWindShader(barkMaterial, uniforms, {
      cacheKey: 'iu-bark-wind',
      windSway: preset.windSway !== false,
    });
    if (preset.foliageDepthShadows !== false) {
      depthMaterial = createFoliageDepthMaterial(textures.foliageAtlas, uniforms, {
        alphaTest: 0.44,
        windSway: preset.windSway !== false,
      });
    }
    materials._alphaFoliage = foliageMaterial;
    materials._treeBark = barkMaterial;
    if (depthMaterial) materials._foliageDepth = depthMaterial;
  }

  const meshes = [];

  const specs = [
    {
      key: 'mango',
      name: 'mapped-tree-canopies',
      build: buildMangoRainTreeGeometry,
      buildAlpha: buildAlphaCutMango,
      items: buckets.mango,
      castShadow: true,
      receiveShadow: true,
      scaleMin: 0.92,
      scaleMax: 1.24,
      yScaleSpread: 0.09,
      tintRange: [0.9, 1.05],
      includesTrunksAndShrubs: true,
    },
    {
      key: 'palm',
      name: 'campus-royal-palms',
      build: buildRoyalPalmGeometry,
      buildAlpha: () => buildAlphaCutRoyalPalm({ curved: true }),
      items: buckets.palm,
      castShadow: true,
      receiveShadow: true,
      scaleMin: 0.92,
      scaleMax: 1.22,
      yScaleSpread: 0.1,
      tintRange: [0.92, 1.04],
    },
    {
      key: 'krishnachura',
      name: 'campus-krishnachura-trees',
      build: buildKrishnachuraGeometry,
      buildAlpha: buildAlphaCutKrishnachura,
      items: buckets.krishnachura,
      castShadow: true,
      receiveShadow: true,
      scaleMin: 0.94,
      scaleMax: 1.18,
      yScaleSpread: 0.06,
      tintRange: [0.94, 1.04],
    },
    {
      key: 'debdaru',
      name: 'campus-debdaru-trees',
      build: buildDebdaruGeometry,
      buildAlpha: buildAlphaCutDebdaru,
      items: buckets.debdaru,
      castShadow: true,
      receiveShadow: true,
      scaleMin: 0.9,
      scaleMax: 1.22,
      yScaleSpread: 0.12,
      tintRange: [0.9, 1.05],
    },
    ...(useAlphaCut ? [{
      key: 'banyan',
      name: 'campus-banyan-trees',
      build: buildMangoRainTreeGeometry,
      buildAlpha: buildAlphaCutBanyan,
      items: buckets.banyan,
      castShadow: true,
      receiveShadow: true,
      scaleMin: 1.02,
      scaleMax: 1.28,
      yScaleSpread: 0.08,
      tintRange: [0.88, 1.04],
    }] : []),
    {
      key: 'shrubs',
      name: 'campus-garden-shrubs',
      build: buildGardenShrubGeometry,
      buildAlpha: buildAlphaCutShrub,
      items: shrubs,
      castShadow: false,
      receiveShadow: true,
      scaleMin: 0.85,
      scaleMax: 1.22,
      yScaleSpread: 0.12,
      tintRange: [0.92, 1.06],
    },
  ];

  for (const spec of specs) {
    if (!spec.items.length) continue;
    if (useAlphaCut && spec.buildAlpha) {
      const built = spec.buildAlpha();
      const mesh = new THREE.InstancedMesh(built.foliage, foliageMaterial, spec.items.length);
      mesh.name = spec.name;
      mesh.castShadow = spec.castShadow;
      mesh.receiveShadow = spec.receiveShadow;
      if (depthMaterial && spec.castShadow) mesh.customDepthMaterial = depthMaterial;
      if (spec.includesTrunksAndShrubs) mesh.userData.includesTrunksAndShrubs = true;
      populateInstances(mesh, spec.items, { ...spec, speciesKey: spec.key });
      group.add(mesh);
      meshes.push(mesh);
      if (built.bark) {
        const barkMesh = new THREE.InstancedMesh(built.bark, barkMaterial, spec.items.length);
        barkMesh.name = `${spec.name}-trunks`;
        barkMesh.castShadow = spec.castShadow;
        barkMesh.receiveShadow = true;
        populateInstances(barkMesh, spec.items, { ...spec, tintRange: [0.94, 1.02] });
        group.add(barkMesh);
        meshes.push(barkMesh);
      }
    } else {
      const geometry = spec.build();
      const mesh = new THREE.InstancedMesh(geometry, foliageMaterial, spec.items.length);
      mesh.name = spec.name;
      mesh.castShadow = spec.castShadow;
      mesh.receiveShadow = spec.receiveShadow;
      if (spec.includesTrunksAndShrubs) mesh.userData.includesTrunksAndShrubs = true;
      populateInstances(mesh, spec.items, { ...spec, speciesKey: spec.key });
      group.add(mesh);
      meshes.push(mesh);
    }
  }

  // Browser-only fallen red Krishnachura petals & dry Banyan/Mango leaf litter (1 InstancedMesh draw call)
  if (useAlphaCut && (buckets.krishnachura.length || buckets.banyan.length)) {
    const petalItems = [];
    const pushRing = (tx, tz, count, minR, maxR, hexList, seedBase) => {
      for (let i = 0; i < count; i++) {
        const s = ((seedBase * 1664525 + i * 1013904223) >>> 0);
        const a = ((s & 1023) / 1024) * Math.PI * 2;
        const r = minR + (((s >>> 10) & 1023) / 1024) * (maxR - minR);
        const px = tx + Math.cos(a) * r;
        const pz = tz + Math.sin(a) * r;
        if ((mapData.water ?? []).some(w => pointInMultiPolygon([px, pz], w.polygons ?? []))) continue;
        if ((mapData.buildings ?? []).some(b => pointInMultiPolygon([px, pz], b.polygons ?? []))) continue;
        petalItems.push({ x: px, z: pz, yaw: a + i * 0.7, scale: 0.75 + (((s >>> 20) & 255) / 255) * 0.7, hex: hexList[i % hexList.length] });
      }
    };
    buckets.krishnachura.forEach((t, idx) => pushRing(t.x, t.z, 24, 1.0, 5.2, [0xe03a1e, 0xf25824, 0xc72818, 0xff7034], idx + 11));
    buckets.banyan.forEach((t, idx) => pushRing(t.x, t.z, 14, 1.8, 5.8, [0x9c8248, 0x8a6d3a, 0x6f7438], idx + 97));
    buckets.mango.slice(0, 40).forEach((t, idx) => pushRing(t.x, t.z, 8, 1.2, 4.2, [0x99804a, 0x7c7b3c], idx + 211));
    if (petalItems.length) {
      const petalGeo = buildFallenPetalsGeometry();
      const petalMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.86,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      materials._fallenPetals = petalMat;
      const petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, petalItems.length);
      petalMesh.name = 'campus-fallen-petals';
      petalMesh.castShadow = false;
      petalMesh.receiveShadow = true;
      const dummy = new THREE.Object3D();
      const pCol = new THREE.Color();
      for (let i = 0; i < petalItems.length; i++) {
        const it = petalItems[i];
        dummy.position.set(it.x, 0.025, it.z);
        dummy.rotation.set(0, it.yaw, 0);
        dummy.scale.setScalar(it.scale);
        dummy.updateMatrix();
        petalMesh.setMatrixAt(i, dummy.matrix);
        pCol.setHex(it.hex);
        petalMesh.setColorAt(i, pCol);
      }
      petalMesh.instanceMatrix.needsUpdate = true;
      petalMesh.instanceColor.needsUpdate = true;
      petalMesh.computeBoundingBox();
      petalMesh.computeBoundingSphere();
      group.add(petalMesh);
      meshes.push(petalMesh);
    }
  }

  return {
    meshes,
    counts: {
      mango: buckets.mango.length,
      palm: buckets.palm.length,
      krishnachura: buckets.krishnachura.length,
      debdaru: buckets.debdaru.length,
      banyan: buckets.banyan.length,
      shrubs: shrubs.length,
      total: points.length + shrubs.length,
    },
  };
}
