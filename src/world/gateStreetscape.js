import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Satellite-measured Main Gate streetscape (gate-local coordinates:
 * origin (304.91, -64.49), yaw 1.8850, +lx NNW along boundary, +lz ENE toward highway).
 *
 * Phase 3a:
 * - Continuous pale dusty/concrete forecourt plaza (eliminates artificial triangular
 *   median & split Y-forks visually while leaving map.roads nav/collision intact).
 * - Widened Kushtia-Jhenaidah Highway N704 (10.6 m wide, +/-300 m context with +/-150 m
 *   detailed asphalt, worn dusty shoulders, and faded dashed centerline along exact
 *   OSM way/276712534 polyline, including the -1.4 deg pass and -5.5 deg north bend).
 * - Northern wall connector closing the rotated Wall_R_Pier_6 (26.26, 12.14) to (35.0, 12.14).
 * - Enlarged Krishnachura brick/concrete outer curb collar around OSM 1317423293 (-2.19, 21.23).
 * - Low flush plaza edge curbs & sagging catenary wires linking relocated poles (lz = 32.5).
 *
 * Cost (Phase 3a): 5 batched draw calls total (plaza, highway, shoulders, markings, solid).
 */

export const GATE_HIGHWAY_WIDTH = 10.6;
export const GATE_HIGHWAY_NEAR_EDGE_Y = 0.048;
export const GATE_PLAZA_Y = 0.056;
export const GATE_MARKING_Y = 0.064;
export const GATE_SHOULDER_Y = 0.044;

// Exact OSM way/276712534 centerline in gate-local [lx, lz] spanning -300..+300 m.
export const GATE_HIGHWAY_POLYLINE = Object.freeze([
  [-300.0, 32.22],
  [-264.5, 36.5],
  [-155.72, 40.88],
  [-126.04, 42.07],
  [-24.17, 39.58],
  [12.01, 38.7],
  [300.0, 10.87],
]);

// Forecourt plaza polygon (gate-local [lx, lz]) aligned to rotated Wall_R, southern tree belt, and highway edge.
export const GATE_FORECOURT_POLYGON = Object.freeze([
  [-14.2, 1.8],
  [13.8, 1.8],
  [26.26, 12.14],
  [35.2, 12.14],
  [36.5, 31.05],
  [12.01, 33.4],
  [-24.17, 34.3],
  [-27.5, 34.4],
  [-27.0, 8.0],
]);

// World-cutout polygon used by buildWorld.js to suppress obsolete visual road edges/curbs inside the forecourt.
export const GATE_FORECOURT_CUTOUT_LOCAL = Object.freeze([
  [-28.0, 2.2],
  [14.2, 2.2],
  [26.5, 12.4],
  [35.6, 12.4],
  [36.8, 42.6],
  [-28.0, 45.2],
]);

export const GATE_ISLAND_CENTER = Object.freeze({ lx: -2.19, lz: 21.23, radius: 3.75 });
export const GATE_WALL_CONNECTOR = Object.freeze({ x0: 26.26, z0: 12.14, x1: 35.0, z1: 12.14 });
export const GATE_HIGHWAY_POLES = Object.freeze([
  [-60.0, 34.2],
  [-29.0, 32.5],
  [-15.5, 32.5],
  [16.5, 32.5],
  [30.0, 32.5],
  [60.0, 29.6],
]);

export function sampleHighwayCenterLz(lx) {
  const pts = GATE_HIGHWAY_POLYLINE;
  if (lx <= pts[0][0]) return pts[0][1];
  if (lx >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1];
    const [x1, z1] = pts[i];
    if (lx >= x0 && lx <= x1) {
      const t = (lx - x0) / Math.max(1e-6, x1 - x0);
      return z0 + (z1 - z0) * t;
    }
  }
  return 38.99;
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w, h) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext?.('2d');
    return ctx ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

function createStreetscapeTextures(size = 512) {
  const rng = createRng(20260415);
  const created = [];
  const finish = (canvas, repeatX = 1, repeatY = 1) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = size >= 512 ? 8 : 2;
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  // Pale dusty/sandy concrete forecourt plaza matching 2021 aerial commons photo
  const plazaSurf = makeCanvas(size, size);
  let plazaMap = null;
  if (plazaSurf) {
    const { canvas, ctx } = plazaSurf;
    ctx.fillStyle = '#c8bca6';
    ctx.fillRect(0, 0, size, size);
    // Broad worn sandy patches & subtle dust drift
    for (let i = 0; i < 65; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const rad = size * (0.06 + rng() * 0.14);
      const g = ctx.createRadialGradient(px, py, 2, px, py, rad);
      const warm = rng() < 0.55;
      g.addColorStop(0, warm ? 'rgba(176, 154, 128, 0.24)' : 'rgba(218, 210, 194, 0.22)');
      g.addColorStop(1, 'rgba(180, 165, 142, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    // Fine compacted aggregate grit
    const specks = Math.round(size * 7);
    for (let i = 0; i < specks; i++) {
      const v = Math.floor(145 + rng() * 75);
      ctx.fillStyle = `rgba(${v},${v - 10},${v - 26},0.16)`;
      ctx.fillRect(rng() * size, rng() * size, 2, 2);
    }
    plazaMap = finish(canvas, 3, 2);
  }

  // Worn Bangladeshi highway asphalt with twin wheel tracks and dusty edge fade
  const hwySurf = makeCanvas(size, size);
  let hwyMap = null;
  if (hwySurf) {
    const { canvas, ctx } = hwySurf;
    ctx.fillStyle = '#474a4d';
    ctx.fillRect(0, 0, size, size);
    // Darker polished wheel tracks across both lanes
    for (const frac of [0.22, 0.36, 0.64, 0.78]) {
      const y = frac * size;
      const band = ctx.createLinearGradient(0, y - size * 0.055, 0, y + size * 0.055);
      band.addColorStop(0, 'rgba(42,44,46,0)');
      band.addColorStop(0.5, 'rgba(34,36,38,0.42)');
      band.addColorStop(1, 'rgba(42,44,46,0)');
      ctx.fillStyle = band;
      ctx.fillRect(0, y - size * 0.055, size, size * 0.11);
    }
    // Subtle dusty shoulder edges at v=0 & v=1
    for (const top of [true, false]) {
      const g = ctx.createLinearGradient(0, top ? 0 : size, 0, top ? size * 0.11 : size * 0.89);
      g.addColorStop(0, 'rgba(138, 126, 108, 0.55)');
      g.addColorStop(1, 'rgba(138, 126, 108, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, top ? 0 : size * 0.89, size, size * 0.11);
    }
    const specks = Math.round(size * 9);
    for (let i = 0; i < specks; i++) {
      const v = Math.floor(48 + rng() * 68);
      ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
      ctx.fillRect(rng() * size, rng() * size, 2, 2);
    }
    hwyMap = finish(canvas, 1, 1);
  }

  return {
    plazaMap,
    hwyMap,
    dispose() {
      for (const tex of created) {
        tex.dispose?.();
        tex.image?.close?.();
      }
      created.length = 0;
    },
  };
}

function buildRibbonGeometry(points, halfWidth, y, { uScale = 12, taperEnds = false, widthAt = null } = {}) {
  const pos = [];
  const uvs = [];
  const norm = [];
  let accDist = 0;

  const frames = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(points.length - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const nx = -dz;
    const nz = dx;
    if (i > 0) accDist += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    const hw = widthAt ? widthAt(points[i][0], i) : halfWidth;
    frames.push({ x: points[i][0], z: points[i][1], nx, nz, hw, dist: accDist });
  }

  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const aw = taperEnds && i === 1 ? a.hw * 0.92 : a.hw;
    const bw = taperEnds && i === frames.length - 1 ? b.hw * 0.92 : b.hw;
    const alx = a.x + a.nx * aw, alz = a.z + a.nz * aw;
    const arx = a.x - a.nx * aw, arz = a.z - a.nz * aw;
    const blx = b.x + b.nx * bw, blz = b.z + b.nz * bw;
    const brx = b.x - b.nx * bw, brz = b.z - b.nz * bw;
    const ua = a.dist / uScale;
    const ub = b.dist / uScale;

    // Counter-clockwise viewed from +Y so FrontSide faces upward (+Y normal).
    pos.push(alx, y, alz, brx, y, brz, arx, y, arz);
    pos.push(alx, y, alz, blx, y, blz, brx, y, brz);
    uvs.push(ua, 0, ub, 1, ua, 1);
    uvs.push(ua, 0, ub, 0, ub, 1);
    for (let k = 0; k < 6; k++) norm.push(0, 1, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.computeBoundingSphere();
  return geo;
}

function buildForecourtPolygonGeometry(poly, y) {
  const shape = new THREE.Shape();
  poly.forEach(([lx, lz], i) => {
    // ShapeGeometry lies in XY; rotateX(-PI/2) maps (x, y) -> (x, 0, -y), so pass -lz.
    if (i === 0) shape.moveTo(lx, -lz);
    else shape.lineTo(lx, -lz);
  });
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, 0);
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + 30) / 14;
    uv[i * 2 + 1] = (pos.getZ(i) - 2) / 14;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const non = geo.index ? geo.toNonIndexed() : geo;
  if (non !== geo) geo.dispose();
  if (!non.getAttribute('normal')) non.computeVertexNormals();
  non.computeBoundingSphere();
  return non;
}

function prepColorPart(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (g.getAttribute('uv1')) g.deleteAttribute('uv1');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color(hex);
  for (let i = 0; i < pos.count; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function buildHighwayMarkingsGeometry(y) {
  const parts = [];
  const dashLen = 3.2;
  const gapLen = 5.8;
  const step = dashLen + gapLen;
  const halfW = 0.085;
  for (let lx = -148; lx <= 146; lx += step) {
    const x0 = lx;
    const x1 = Math.min(149, lx + dashLen);
    // Leave subtle clear junction fade right across the forecourt mouth (optional: thin faded line continues on highway)
    const z0 = sampleHighwayCenterLz(x0);
    const z1 = sampleHighwayCenterLz(x1);
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      x0 + nx * halfW, y, z0 + nz * halfW,
      x1 - nx * halfW, y, z1 - nz * halfW,
      x0 - nx * halfW, y, z0 - nz * halfW,
      x0 + nx * halfW, y, z0 + nz * halfW,
      x1 + nx * halfW, y, z1 + nz * halfW,
      x1 - nx * halfW, y, z1 - nz * halfW,
    ], 3));
    g.computeVertexNormals();
    parts.push(prepColorPart(g, 0xe8e2d0));
  }
  // Subtle broken highway near-edge lines outside the forecourt opening
  for (const [startX, endX] of [[-148, -28], [36, 146]]) {
    for (let lx = startX; lx < endX; lx += 8.0) {
      const x0 = lx;
      const x1 = Math.min(endX, lx + 4.5);
      const z0 = sampleHighwayCenterLz(x0) - (GATE_HIGHWAY_WIDTH * 0.5 - 0.35);
      const z1 = sampleHighwayCenterLz(x1) - (GATE_HIGHWAY_WIDTH * 0.5 - 0.35);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([
        x0, y, z0 + 0.06, x1, y, z1 - 0.06, x0, y, z0 - 0.06,
        x0, y, z0 + 0.06, x1, y, z1 + 0.06, x1, y, z1 - 0.06,
      ], 3));
      g.computeVertexNormals();
      parts.push(prepColorPart(g, 0xd8d2c2));
    }
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildShouldersGeometry(y) {
  const parts = [];
  const halfW = GATE_HIGHWAY_WIDTH * 0.5;
  // Far-side continuous dusty shoulder (lx -295..+295)
  const farPts = GATE_HIGHWAY_POLYLINE.map(([lx, lz]) => [lx, lz + halfW + 1.0]);
  parts.push(prepColorPart(buildRibbonGeometry(farPts, 1.25, y, { uScale: 10 }), 0xa89b84));
  // Near-side dusty shoulder outside the Main Gate forecourt opening
  const southPts = GATE_HIGHWAY_POLYLINE.filter(([lx]) => lx <= -26).concat([[-26.5, sampleHighwayCenterLz(-26.5)]]);
  parts.push(prepColorPart(buildRibbonGeometry(southPts.map(([lx, lz]) => [lx, lz - halfW - 0.95]), 1.15, y, { uScale: 10 }), 0xa89b84));
  const northPts = [[36.0, sampleHighwayCenterLz(36.0)]].concat(GATE_HIGHWAY_POLYLINE.filter(([lx]) => lx >= 36));
  parts.push(prepColorPart(buildRibbonGeometry(northPts.map(([lx, lz]) => [lx, lz - halfW - 0.95]), 1.15, y, { uScale: 10 }), 0xa89b84));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function pushCatenaryWire(parts, a, b, sag = 0.35, radius = 0.018, segs = 12, hex = 0x202326) {
  const curvePts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[2] + (b[2] - a[2]) * t;
    const baseY = a[1] + (b[1] - a[1]) * t;
    const y = baseY - 4 * sag * t * (1 - t);
    curvePts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const tube = new THREE.TubeGeometry(curve, segs, radius, 4, false);
  parts.push(prepColorPart(tube, hex));
}

function buildSolidStreetscapeGeometry() {
  const parts = [];
  const pushBox = (w, h, d, x, y, z, hex, rotY = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    parts.push(prepColorPart(g, hex));
  };

  // 1. Northern wall connector: bridges rotated Wall_R_Pier_6 (26.26, 12.14) to (35.0, 12.14)
  const { x0, z0, x1, z1 } = GATE_WALL_CONNECTOR;
  const connLen = Math.hypot(x1 - x0, z1 - z0);
  const connCx = (x0 + x1) * 0.5;
  const connCz = (z0 + z1) * 0.5;
  const connYaw = -Math.atan2(z1 - z0, x1 - x0);
  pushBox(connLen + 0.35, 0.32, 0.42, connCx, 0.16, connCz, 0x3b3e42, connYaw); // dark plinth
  pushBox(connLen + 0.25, 1.02, 0.30, connCx, 0.83, connCz, 0xe8e0d0, connYaw); // cream wall panel
  pushBox(connLen + 0.32, 0.14, 0.38, connCx, 1.40, connCz, 0xd8d0bf, connYaw); // coping
  // Intermediate piers + black iron spear fence along connector
  for (let i = 0; i <= 3; i++) {
    const t = i / 3;
    const px = x0 + (x1 - x0) * t;
    const pz = z0 + (z1 - z0) * t;
    if (i > 0) {
      pushBox(0.46, 0.30, 0.46, px, 0.15, pz, 0x3b3e42);
      pushBox(0.38, 2.00, 0.38, px, 1.15, pz, 0xebe4d6);
      pushBox(0.46, 0.14, 0.46, px, 2.22, pz, 0xdfd7c6);
    }
  }
  pushBox(connLen, 0.045, 0.045, connCx, 1.62, connCz, 0x1d2024, connYaw);
  pushBox(connLen, 0.045, 0.045, connCx, 2.12, connCz, 0x1d2024, connYaw);
  const picketCount = Math.floor(connLen / 0.28);
  for (let i = 1; i < picketCount; i++) {
    const t = i / picketCount;
    const px = x0 + (x1 - x0) * t;
    const pz = z0 + (z1 - z0) * t;
    pushBox(0.03, 0.78, 0.03, px, 1.86, pz, 0x1d2024);
  }

  // 2. Low flush plaza edge curbs along outer north & south forecourt boundaries (zero entrance snagging)
  pushBox(18.0, 0.11, 0.28, 35.8, 0.095, 22.0, 0xc8c0b0, -Math.PI * 0.5);
  pushBox(12.0, 0.11, 0.28, -26.8, 0.095, 16.0, 0xc8c0b0, -Math.PI * 0.5);

  // 3. Raised outer concrete collar framing enlarged Krishnachura island curb (-2.19, 21.23, r=3.75)
  const ringSegs = 28;
  for (let i = 0; i < ringSegs; i++) {
    const a = (i / ringSegs) * Math.PI * 2;
    const r = GATE_ISLAND_CENTER.radius + 0.16;
    const x = GATE_ISLAND_CENTER.lx + Math.cos(a) * r;
    const z = GATE_ISLAND_CENTER.lz + Math.sin(a) * r;
    const segLen = (2 * Math.PI * r) / ringSegs + 0.04;
    pushBox(segLen, 0.12, 0.22, x, 0.09, z, i % 2 === 0 ? 0xe5dfd1 : 0x3b3e40, -a + Math.PI * 0.5);
  }

  // 4. Sagging catenary power wires linking outer relocated poles at lz ~ 32.5
  //    (Leaves the central gate opening unobstructed so wires never slice across the Kalima!)
  const spans = [
    [[-60.0, 34.2], [-29.0, 32.5], 0.48],
    [[-29.0, 32.5], [-15.5, 32.5], 0.28],
    [[16.5, 32.5], [30.0, 32.5], 0.28],
    [[30.0, 32.5], [60.0, 29.6], 0.48],
  ];
  for (const [p0, p1, sag] of spans) {
    for (const zOff of [-0.65, 0.0, 0.65]) {
      pushCatenaryWire(parts, [p0[0], 8.04, p0[1] + zOff], [p1[0], 8.04, p1[1] + zOff], sag, 0.020, 10, 0x1f2226);
    }
    pushCatenaryWire(parts, [p0[0], 7.18, p0[1] + 0.45], [p1[0], 7.18, p1[1] + 0.45], sag * 1.15, 0.015, 8, 0x2a2e33);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Creates the modular Main Gate streetscape group in gate-local coordinates.
 * Mount directly inside `mainGateSurroundingsRoot` (which carries MAIN_GATE_CONFIG transform).
 */
export function createGateStreetscape({ textureSize = 512 } = {}) {
  const group = new THREE.Group();
  group.name = 'main-gate-streetscape';

  const textures = createStreetscapeTextures(textureSize);
  const ownedGeos = [];
  const ownedMats = [];

  // 1. Forecourt plaza (1 draw call)
  const plazaGeo = buildForecourtPolygonGeometry(GATE_FORECOURT_POLYGON, GATE_PLAZA_Y);
  const plazaMat = new THREE.MeshStandardMaterial({
    color: textures.plazaMap ? 0xffffff : 0xc8bca6,
    map: textures.plazaMap ?? null,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.22,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const plazaMesh = new THREE.Mesh(plazaGeo, plazaMat);
  plazaMesh.name = 'gate-streetscape-plaza';
  plazaMesh.castShadow = false;
  plazaMesh.receiveShadow = true;
  group.add(plazaMesh);
  ownedGeos.push(plazaGeo);
  ownedMats.push(plazaMat);

  // 2. Widened highway N704 +/-300 m (1 draw call)
  const hwyGeo = buildRibbonGeometry(GATE_HIGHWAY_POLYLINE, GATE_HIGHWAY_WIDTH * 0.5, GATE_HIGHWAY_NEAR_EDGE_Y, {
    uScale: 12,
  });
  const hwyMat = new THREE.MeshStandardMaterial({
    color: textures.hwyMap ? 0xffffff : 0x474a4d,
    map: textures.hwyMap ?? null,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.24,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const hwyMesh = new THREE.Mesh(hwyGeo, hwyMat);
  hwyMesh.name = 'gate-streetscape-highway';
  hwyMesh.castShadow = false;
  hwyMesh.receiveShadow = true;
  group.add(hwyMesh);
  ownedGeos.push(hwyGeo);
  ownedMats.push(hwyMat);

  // 3. Dusty shoulders (1 draw call)
  const shGeo = buildShouldersGeometry(GATE_SHOULDER_Y);
  const shMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.18,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const shMesh = new THREE.Mesh(shGeo, shMat);
  shMesh.name = 'gate-streetscape-shoulders';
  shMesh.castShadow = false;
  shMesh.receiveShadow = true;
  group.add(shMesh);
  ownedGeos.push(shGeo);
  ownedMats.push(shMat);

  // 4. Dashed centerline & edge dashes (1 draw call)
  const mkGeo = buildHighwayMarkingsGeometry(GATE_MARKING_Y);
  const mkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.18,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mkMesh = new THREE.Mesh(mkGeo, mkMat);
  mkMesh.name = 'gate-streetscape-markings';
  mkMesh.castShadow = false;
  mkMesh.receiveShadow = true;
  group.add(mkMesh);
  ownedGeos.push(mkGeo);
  ownedMats.push(mkMat);

  // 5. Wall connector, flush plaza curbs, island accent curb & catenary wires (1 draw call)
  const solidGeo = buildSolidStreetscapeGeometry();
  const solidMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.06,
    envMapIntensity: 0.28,
  });
  const solidMesh = new THREE.Mesh(solidGeo, solidMat);
  solidMesh.name = 'gate-streetscape-solid';
  solidMesh.castShadow = false;
  solidMesh.receiveShadow = true;
  group.add(solidMesh);
  ownedGeos.push(solidGeo);
  ownedMats.push(solidMat);

  return {
    group,
    drawCalls: 5,
    dispose() {
      group.removeFromParent();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      textures.dispose();
      ownedGeos.length = 0;
      ownedMats.length = 0;
      group.clear();
    },
  };
}
