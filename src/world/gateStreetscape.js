import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Satellite-measured Main Gate streetscape (gate-local coordinates:
 * origin (304.91, -64.49), yaw 1.8850, +lx NNW along boundary, +lz ENE toward highway).
 *
 * Phase 3a + 3b:
 * - Continuous pitch/asphalt forecourt plaza, 2026 photo tone (eliminates artificial triangular
 *   median & split Y-forks visually while leaving map.roads nav/collision intact).
 * - Widened Kushtia-Jhenaidah Highway N704 (10.6 m wide, +/-300 m context with +/-150 m
 *   detailed asphalt, worn dusty shoulders, and faded dashed centerline along exact
 *   OSM way/276712534 polyline, including the -1.4 deg pass and -5.5 deg north bend).
 * - Northern wall connector closing rotated Wall_R_Pier_6 (26.26, 12.14) -> (35.0, 12.14).
 * - Enlarged Krishnachura brick/concrete outer curb collar around OSM 1317423293 (-2.19, 21.23).
 * - Sagging catenary overhead wires linking relocated poles (lz = 32.5).
 * - Opposite-side low-rise Bangladeshi shop row (lz ~47..60, lx -100..+100), reusing all
 *   7 untrimmed OSM building polygons read-only (trimmedMap.buildings.length stays 57).
 * - White-roofed elongated stall at (5.35, 26.5), moved back toward highway end of pitch (Boss 2026-12-31), 7.0 x 2.6 m.
 * - Southern vendor pad & tea/snack stalls (2021 aerial commons photo).
 * - Illustrative roadside CNG auto-rickshaws, cycle-rickshaws, motorcycles & waiting bay
 *   near (19.3, 31.8) & (33.5, 30.2), clear of widened highway & gate opening.
 * - Flush roadside drains/grates/culverts, benches, bins, bollards, bicycle rack.
 * - Shared 1024x512 Bengali/English signage atlas (northern wall billboard, OSM shop
 *   "ই বি স্ন্যাক্ স", opposite shop fascias, directional board, stall sign).
 *
 * Total cost: EXACTLY 5 batched draw calls (plaza, highway, shoulders+markings, solid, signs).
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
export const GATE_WHITE_STALL = Object.freeze({
  cx: 5.35, cz: 26.5, length: 7.0, width: 2.6, yaw: -Math.atan2(3.3, 6.2),
});
export const GATE_HIGHWAY_POLES = Object.freeze([
  [-60.0, 34.2],
  [-29.0, 32.5],
  [-15.5, 32.5],
  [16.5, 32.5],
  [30.0, 32.5],
  [60.0, 29.6],
]);

// 7 untrimmed OSM building polygons across the highway (read-only reference from public/data/map.osm).
export const GATE_OPPOSITE_OSM_BUILDINGS = Object.freeze([
  { id: '929202902', h: 5.8, wall: 0xd9cfc0, roof: 0x625a52, pts: [[128.5, 52.95], [124.04, 63.34], [116.67, 60.17], [121.14, 49.78]] },
  { id: '930108552', h: 7.2, wall: 0xc9b9a3, roof: 0x5c6368, pts: [[124.49, 74.31], [102.1, 63.58], [94.45, 81.79], [114.6, 94.09]] },
  { id: '930108553', h: 7.8, wall: 0xd6d1c4, roof: 0x5a5f64, pts: [[55.55, 81.22], [40.34, 105.02], [19.17, 92.39], [28.67, 70.19]] },
  { id: '930108554', h: 6.4, wall: 0xcfc4b0, roof: 0x6a554c, pts: [[73.17, 55.33], [56.87, 71.88], [44.87, 62.8], [55.82, 46.82]] },
  { id: '951295074', h: 4.5, wall: 0xd2c4af, roof: 0x6a6e73, pts: [[-125.46, 80.91], [-128.67, 85.85], [-132.7, 83.21], [-130.51, 79.85], [-132.15, 78.78], [-131.13, 77.22]] },
  { id: '951295077', h: 5.2, wall: 0xc8bfa8, roof: 0x5f544e, pts: [[-85.01, 62.97], [-89.56, 68.57], [-96.08, 63.27], [-91.53, 57.67]] },
  { id: '951295080', h: 5.0, wall: 0xd4cbc0, roof: 0x61676d, pts: [[-119.19, 82.63], [-124.88, 78.78], [-119.59, 70.93], [-113.9, 74.78]] },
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

export function sampleHighwayTangentAngle(lx) {
  const z0 = sampleHighwayCenterLz(lx - 1.5);
  const z1 = sampleHighwayCenterLz(lx + 1.5);
  return Math.atan2(z1 - z0, 3.0);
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
  const finish = (canvas, repeatX = 1, repeatY = 1, clamp = false) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = size >= 512 ? 8 : 2;
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  // Pitch/asphalt forecourt matching recent 2026 gate photo: grey-brown
  // worn pitch like the highway, dusty patches and dark repairs, not white concrete.
  const plazaSurf = makeCanvas(size, size);
  let plazaMap = null;
  if (plazaSurf) {
    const { canvas, ctx } = plazaSurf;
    ctx.fillStyle = '#5a554e';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 90; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const rad = size * (0.05 + rng() * 0.16);
      const g = ctx.createRadialGradient(px, py, 2, px, py, rad);
      const tone = rng();
      g.addColorStop(0, tone < 0.4 ? 'rgba(62, 59, 55, 0.34)' : tone < 0.75 ? 'rgba(122, 108, 88, 0.28)' : 'rgba(88, 82, 74, 0.30)');
      g.addColorStop(1, 'rgba(90, 85, 78, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }
    // Dark pitch repair patches and cracks
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(48, 46, 43, ${0.18 + rng() * 0.22})`;
      ctx.fillRect(rng() * size, rng() * size, size * (0.04 + rng() * 0.12), size * (0.02 + rng() * 0.05));
    }
    ctx.strokeStyle = 'rgba(40, 38, 35, 0.35)';
    for (let i = 0; i < 34; i++) {
      ctx.lineWidth = 1 + rng() * 1.5;
      ctx.beginPath();
      let x = rng() * size;
      let y = rng() * size;
      ctx.moveTo(x, y);
      for (let s = 0; s < 4; s++) {
        x += (rng() - 0.5) * size * 0.16;
        y += (rng() - 0.5) * size * 0.16;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < Math.round(size * 9); i++) {
      const v = Math.floor(70 + rng() * 85);
      ctx.fillStyle = `rgba(${v},${v - 4},${v - 12},0.18)`;
      ctx.fillRect(rng() * size, rng() * size, 2, 2);
    }
    plazaMap = finish(canvas, 4, 3);
  }

  // Worn Bangladeshi highway asphalt with twin wheel tracks and dusty edge fade
  const hwySurf = makeCanvas(size, size);
  let hwyMap = null;
  if (hwySurf) {
    const { canvas, ctx } = hwySurf;
    ctx.fillStyle = '#474a4d';
    ctx.fillRect(0, 0, size, size);
    for (const frac of [0.22, 0.36, 0.64, 0.78]) {
      const y = frac * size;
      const band = ctx.createLinearGradient(0, y - size * 0.055, 0, y + size * 0.055);
      band.addColorStop(0, 'rgba(42,44,46,0)');
      band.addColorStop(0.5, 'rgba(34,36,38,0.42)');
      band.addColorStop(1, 'rgba(42,44,46,0)');
      ctx.fillStyle = band;
      ctx.fillRect(0, y - size * 0.055, size, size * 0.11);
    }
    for (const top of [true, false]) {
      const g = ctx.createLinearGradient(0, top ? 0 : size, 0, top ? size * 0.11 : size * 0.89);
      g.addColorStop(0, 'rgba(138, 126, 108, 0.55)');
      g.addColorStop(1, 'rgba(138, 126, 108, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, top ? 0 : size * 0.89, size, size * 0.11);
    }
    for (let i = 0; i < Math.round(size * 9); i++) {
      const v = Math.floor(48 + rng() * 68);
      ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
      ctx.fillRect(rng() * size, rng() * size, 2, 2);
    }
    hwyMap = finish(canvas, 1, 1);
  }

  // Shared 1024x512 Bengali/English streetscape signage atlas (1 draw call for all signs!)
  const sw = size >= 512 ? 1024 : 512;
  const sh = size >= 512 ? 512 : 256;
  const signSurf = makeCanvas(sw, sh);
  let signMap = null;
  if (signSurf) {
    const { canvas, ctx } = signSurf;
    ctx.fillStyle = '#f2efe6';
    ctx.fillRect(0, 0, sw, sh);
    const drawCell = (col, row, bg, border, line1, c1, line2, c2) => {
      const cw = sw / 2;
      const ch = sh / 2;
      const x = col * cw;
      const y = row * ch;
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, cw, ch);
      ctx.strokeStyle = border;
      ctx.lineWidth = Math.max(4, Math.round(sw * 0.008));
      ctx.strokeRect(x + 8, y + 8, cw - 16, ch - 16);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = c1;
      ctx.font = `bold ${Math.round(ch * 0.24)}px "Noto Sans Bengali", "Hind Siliguri", sans-serif`;
      ctx.fillText(line1, x + cw * 0.5, y + ch * 0.40, cw - 40);
      ctx.fillStyle = c2;
      ctx.font = `bold ${Math.round(ch * 0.14)}px sans-serif`;
      ctx.fillText(line2, x + cw * 0.5, y + ch * 0.72, cw - 40);
    };
    // Cell (0,0): Northern wall welcome billboard (matches 2021 aerial)
    drawCell(0, 0, '#f4f2eb', '#0f4c2b', 'ইসলামী বিশ্ববিদ্যালয়', '#0f4c2b', 'KUSHTIA · WELCOME TO IU', '#7c241d');
    // Cell (1,0): Real OSM shop node 5166876831 "ই বি স্ন্যাক্ স"
    drawCell(1, 0, '#1e4b3c', '#e8c45c', 'ই বি স্ন্যাক্ স', '#fff4cc', 'EB SNACKS · TEA & FAST FOOD', '#e5cf8b');
    // Cell (0,1): Tea/Store shop fascia
    drawCell(0, 1, '#7c241d', '#f0d788', 'মদিনা টি স্টল', '#fff3cf', 'MADINA TEA & BHAI BHAI STORE', '#f0d788');
    // Cell (1,1): Highway directional sign
    drawCell(1, 1, '#0e4d2d', '#f2f4f0', '← কুষ্টিয়া   |   ঝিনাইদহ →', '#ffffff', '↑ ISLAMIC UNIVERSITY · N704', '#d8f0dc');
    signMap = finish(canvas, 1, 1, true);
  }

  return {
    plazaMap,
    hwyMap,
    signMap,
    dispose() {
      for (const tex of created) {
        tex.dispose?.();
        tex.image?.close?.();
      }
      created.length = 0;
    },
  };
}

function buildRibbonGeometry(points, halfWidth, y, { uScale = 12 } = {}) {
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
    if (i > 0) accDist += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    frames.push({ x: points[i][0], z: points[i][1], nx: -dz, nz: dx, hw: halfWidth, dist: accDist });
  }
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1];
    const b = frames[i];
    const alx = a.x + a.nx * a.hw, alz = a.z + a.nz * a.hw;
    const arx = a.x - a.nx * a.hw, arz = a.z - a.nz * a.hw;
    const blx = b.x + b.nx * b.hw, blz = b.z + b.nz * b.hw;
    const brx = b.x - b.nx * b.hw, brz = b.z - b.nz * b.hw;
    const ua = a.dist / uScale;
    const ub = b.dist / uScale;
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

function buildShouldersAndMarkingsGeometry() {
  const parts = [];
  const halfW = GATE_HIGHWAY_WIDTH * 0.5;
  // Dusty sandy shoulders
  const farPts = GATE_HIGHWAY_POLYLINE.map(([lx, lz]) => [lx, lz + halfW + 1.0]);
  parts.push(prepColorPart(buildRibbonGeometry(farPts, 1.25, GATE_SHOULDER_Y, { uScale: 10 }), 0xa89b84));
  const southPts = GATE_HIGHWAY_POLYLINE.filter(([lx]) => lx <= -26).concat([[-26.5, sampleHighwayCenterLz(-26.5)]]);
  parts.push(prepColorPart(buildRibbonGeometry(southPts.map(([lx, lz]) => [lx, lz - halfW - 0.95]), 1.15, GATE_SHOULDER_Y, { uScale: 10 }), 0xa89b84));
  const northPts = [[36.0, sampleHighwayCenterLz(36.0)]].concat(GATE_HIGHWAY_POLYLINE.filter(([lx]) => lx >= 36));
  parts.push(prepColorPart(buildRibbonGeometry(northPts.map(([lx, lz]) => [lx, lz - halfW - 0.95]), 1.15, GATE_SHOULDER_Y, { uScale: 10 }), 0xa89b84));

  // Dashed highway centerline & near-edge dashes
  const y = GATE_MARKING_Y;
  const halfDash = 0.085;
  for (let lx = -148; lx <= 146; lx += 9.0) {
    const x0 = lx;
    const x1 = Math.min(149, lx + 3.2);
    const z0 = sampleHighwayCenterLz(x0);
    const z1 = sampleHighwayCenterLz(x1);
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      x0 + nx * halfDash, y, z0 + nz * halfDash,
      x1 - nx * halfDash, y, z1 - nz * halfDash,
      x0 - nx * halfDash, y, z0 - nz * halfDash,
      x0 + nx * halfDash, y, z0 + nz * halfDash,
      x1 + nx * halfDash, y, z1 + nz * halfDash,
      x1 - nx * halfDash, y, z1 - nz * halfDash,
    ], 3));
    g.computeVertexNormals();
    parts.push(prepColorPart(g, 0xe8e2d0));
  }
  for (const [startX, endX] of [[-148, -28], [36, 146]]) {
    for (let lx = startX; lx < endX; lx += 8.0) {
      const x0 = lx;
      const x1 = Math.min(endX, lx + 4.5);
      const z0 = sampleHighwayCenterLz(x0) - (halfW - 0.35);
      const z1 = sampleHighwayCenterLz(x1) - (halfW - 0.35);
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

function pushCatenaryWire(parts, a, b, sag = 0.35, radius = 0.018, segs = 10, hex = 0x202326) {
  const curvePts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curvePts.push(new THREE.Vector3(
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t),
      a[2] + (b[2] - a[2]) * t,
    ));
  }
  parts.push(prepColorPart(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curvePts), segs, radius, 4, false), hex));
}

function buildExtrudedBuildingGeo(pts, height, wallHex, roofHex) {
  const shape = new THREE.Shape();
  pts.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  const non = geo.index ? geo.toNonIndexed() : geo;
  if (non !== geo) geo.dispose();
  non.computeVertexNormals();
  const norm = non.getAttribute('normal');
  const pos = non.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const cW = new THREE.Color(wallHex);
  const cR = new THREE.Color(roofHex);
  for (let i = 0; i < pos.count; i++) {
    const c = Math.abs(norm.getY(i)) > 0.65 ? cR : cW;
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  if (non.getAttribute('uv')) non.deleteAttribute('uv');
  non.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return non;
}

function buildSolidStreetscapeGeometry() {
  const parts = [];
  const rng = createRng(90279311);
  const pushBox = (w, h, d, x, y, z, hex, rotY = 0, rotX = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rotX) g.rotateX(rotX);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    parts.push(prepColorPart(g, hex));
  };
  const pushCyl = (rt, rb, h, segs, x, y, z, hex, rotZ = 0, rotX = 0, rotY = 0) => {
    const g = new THREE.CylinderGeometry(rt, rb, h, segs);
    if (rotX) g.rotateX(rotX);
    if (rotZ) g.rotateZ(rotZ);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    parts.push(prepColorPart(g, hex));
  };

  // --- 1. Northern wall connector: Wall_R_Pier_6 (26.26, 12.14) -> (35.0, 12.14) ---
  const { x0, z0, x1, z1 } = GATE_WALL_CONNECTOR;
  const connLen = Math.hypot(x1 - x0, z1 - z0);
  const connCx = (x0 + x1) * 0.5;
  const connCz = (z0 + z1) * 0.5;
  const connYaw = -Math.atan2(z1 - z0, x1 - x0);
  pushBox(connLen + 0.35, 0.32, 0.42, connCx, 0.16, connCz, 0x3b3e42, connYaw);
  pushBox(connLen + 0.25, 1.02, 0.30, connCx, 0.83, connCz, 0xe8e0d0, connYaw);
  pushBox(connLen + 0.32, 0.14, 0.38, connCx, 1.40, connCz, 0xd8d0bf, connYaw);
  for (let i = 1; i <= 3; i++) {
    const t = i / 3;
    const px = x0 + (x1 - x0) * t;
    const pz = z0 + (z1 - z0) * t;
    pushBox(0.46, 0.30, 0.46, px, 0.15, pz, 0x3b3e42);
    pushBox(0.38, 2.00, 0.38, px, 1.15, pz, 0xebe4d6);
    pushBox(0.46, 0.14, 0.46, px, 2.22, pz, 0xdfd7c6);
  }
  pushBox(connLen, 0.045, 0.045, connCx, 1.62, connCz, 0x1d2024, connYaw);
  pushBox(connLen, 0.045, 0.045, connCx, 2.12, connCz, 0x1d2024, connYaw);
  const picketCount = Math.floor(connLen / 0.28);
  for (let i = 1; i < picketCount; i++) {
    const t = i / picketCount;
    pushBox(0.03, 0.78, 0.03, x0 + (x1 - x0) * t, 1.86, z0 + (z1 - z0) * t, 0x1d2024);
  }

  // --- 2. Low flush plaza edge curbs & island collar ---
  pushBox(18.0, 0.11, 0.28, 35.8, 0.095, 22.0, 0xc8c0b0, -Math.PI * 0.5);
  pushBox(12.0, 0.11, 0.28, -26.8, 0.095, 16.0, 0xc8c0b0, -Math.PI * 0.5);
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const r = GATE_ISLAND_CENTER.radius + 0.16;
    const segLen = (2 * Math.PI * r) / 28 + 0.04;
    pushBox(segLen, 0.12, 0.22, GATE_ISLAND_CENTER.lx + Math.cos(a) * r, 0.09, GATE_ISLAND_CENTER.lz + Math.sin(a) * r, i % 2 === 0 ? 0xe5dfd1 : 0x3b3e40, -a + Math.PI * 0.5);
  }

  // --- 3. Sagging catenary power wires (outer pole spans; clear of Kalima) ---
  for (const [p0, p1, sag] of [
    [[-60.0, 34.2], [-29.0, 32.5], 0.48],
    [[-29.0, 32.5], [-15.5, 32.5], 0.28],
    [[16.5, 32.5], [30.0, 32.5], 0.28],
    [[30.0, 32.5], [60.0, 29.6], 0.48],
  ]) {
    for (const zOff of [-0.65, 0.0, 0.65]) {
      pushCatenaryWire(parts, [p0[0], 8.04, p0[1] + zOff], [p1[0], 8.04, p1[1] + zOff], sag, 0.020, 10, 0x1f2226);
    }
    pushCatenaryWire(parts, [p0[0], 7.18, p0[1] + 0.45], [p1[0], 7.18, p1[1] + 0.45], sag * 1.15, 0.015, 8, 0x2a2e33);
  }

  // --- 4. Opposite-side 7 untrimmed OSM buildings + roadside Bangladeshi shopfront row ---
  for (const b of GATE_OPPOSITE_OSM_BUILDINGS) {
    parts.push(buildExtrudedBuildingGeo(b.pts, b.h, b.wall, b.roof));
    // Perimeter roof parapet wall along every footprint edge
    for (let i = 0; i < b.pts.length; i++) {
      const [ax, az] = b.pts[i];
      const [bx, bz] = b.pts[(i + 1) % b.pts.length];
      const edgeLen = Math.hypot(bx - ax, bz - az);
      if (edgeLen < 0.8) continue;
      const edgeYaw = -Math.atan2(bz - az, bx - ax);
      pushBox(edgeLen + 0.14, 0.56, 0.28, (ax + bx) * 0.5, b.h + 0.28, (az + bz) * 0.5, 0x8f887c, edgeYaw);
    }
    // Rooftop water tank + compact stairhead (mumty) on taller structures
    const cx = b.pts.reduce((a, p) => a + p[0], 0) / b.pts.length;
    const cz = b.pts.reduce((a, p) => a + p[1], 0) / b.pts.length;
    pushCyl(0.58, 0.58, 1.05, 8, cx + 1.1, b.h + 0.52, cz, 0x1d2329);
    if (b.h >= 5.5) {
      const stairYaw = -Math.atan2(b.pts[1][1] - b.pts[0][1], b.pts[1][0] - b.pts[0][0]);
      pushBox(3.1, 2.2, 2.6, cx - 1.4, b.h + 1.1, cz - 0.5, b.wall, stairYaw);
      pushBox(3.35, 0.18, 2.85, cx - 1.4, b.h + 2.29, cz - 0.5, b.roof, stairYaw);
    }
  }
  const shopWallPalette = [0xd8ccb8, 0xc9b59c, 0xc6d1cb, 0xd4c2b8, 0xdfd8c7, 0xbec7ce];
  const awningPalette = [0x1f5c41, 0x8b2f24, 0x2b4e70, 0x5c646a, 0x9c6e2d];
  let cursor = -82;
  let shopIdx = 0;
  while (cursor < 44) {
    const w = 7.2 + rng() * 3.8;
    const d = 8.4 + rng() * 2.4;
    const h = (shopIdx % 3 === 1 ? 6.4 : 4.0) + rng() * 0.7;
    const cx = cursor + w * 0.5;
    const czRoad = sampleHighwayCenterLz(cx);
    const tangentYaw = -sampleHighwayTangentAngle(cx);
    const cz = czRoad + GATE_HIGHWAY_WIDTH * 0.5 + 3.0 + d * 0.5;
    const wallHex = shopWallPalette[shopIdx % shopWallPalette.length];
    const awningHex = awningPalette[shopIdx % awningPalette.length];
    // Leave small alley gaps every 4 shops for natural Bangladeshi street frontage
    if (shopIdx % 5 === 4) {
      cursor += 3.8;
      shopIdx++;
      continue;
    }
    const sinT = Math.sin(tangentYaw), cosT = Math.cos(tangentYaw);
    const shopAt = (sx, sy, sz) => [cx + sx * cosT + sz * sinT, sy, cz - sx * sinT + sz * cosT];
    pushBox(w - 0.18, h, d, cx, h * 0.5, cz, wallHex, tangentYaw);
    // Roof parapet cap + slab overhang + full 4-sided raised rim edges
    pushBox(w + 0.15, 0.24, d + 0.25, cx, h + 0.12, cz, 0x736c62, tangentYaw);
    for (const side of [-1, 1]) {
      pushBox(w - 0.18, 0.42, 0.22, ...shopAt(0, h + 0.45, side * (d * 0.5 - 0.14)), 0x8f887d, tangentYaw);
      pushBox(0.22, 0.42, d - 0.18, ...shopAt(side * (w * 0.5 - 0.18), h + 0.45, 0), 0x8f887d, tangentYaw);
    }
    // Front facing (-lz) corrugated awning + support posts + recessed steel shutter bays aligned to highway tangent
    pushBox(w - 0.4, 0.12, 1.55, ...shopAt(0, 2.75, -d * 0.5 - 0.65), awningHex, tangentYaw, 0.18);
    for (const sx of [-(w * 0.5 - 0.35), w * 0.5 - 0.35]) {
      pushBox(0.08, 2.65, 0.08, ...shopAt(sx, 1.325, -d * 0.5 - 1.30), 0x2d3236, tangentYaw);
    }
    const bays = w > 9.0 ? 3 : 2;
    for (let b = 0; b < bays; b++) {
      const sx = ((b + 0.5) / bays - 0.5) * (w - 1.4);
      pushBox((w - 1.8) / bays - 0.35, 2.45, 0.16, ...shopAt(sx, 1.24, -d * 0.5 - 0.04), b % 2 === 0 ? 0x454e54 : 0x5c666d, tangentYaw);
    }
    // Second-floor window band on taller shops (front + rear) + rooftop water tank
    if (h > 5.5) {
      pushBox(w - 1.6, 0.95, 0.14, ...shopAt(0, 4.7, -d * 0.5 - 0.05), 0x26343c, tangentYaw);
      pushBox(w - 2.0, 0.85, 0.14, ...shopAt(0, 4.7, d * 0.5 + 0.04), 0x26343c, tangentYaw);
      pushCyl(0.45, 0.45, 0.9, 6, ...shopAt(-w * 0.22, h + 0.66, 0.8), 0x1a1f24);
    }
    cursor += w;
    shopIdx++;
  }

  // --- 5. White-roofed elongated stall at (5.35, 26.5), back toward end of pitch ---
  {
    const { cx, cz, length, width, yaw } = GATE_WHITE_STALL;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const localToStall = (sx, sy, sz) => [cx + sx * cosY + sz * sinY, sy, cz - sx * sinY + sz * cosY];
    pushBox(width, 0.12, length, cx, 0.09, cz, 0x9c9282, yaw); // low base pad
    pushBox(width + 0.42, 0.10, length + 0.45, cx, 2.68, cz, 0xf2f2ec, yaw, 0); // white flat/tin roof
    pushBox(width * 0.65, 0.14, length + 0.42, cx, 2.78, cz, 0xe6e7e0, yaw); // raised ridge
    pushBox(width - 0.35, 0.92, length - 1.2, cx, 0.56, cz, 0x5a4636, yaw); // wood counter
    pushBox(width - 0.15, 0.08, length - 1.0, cx, 1.05, cz, 0xc8c0b2, yaw); // counter top
    for (const sx of [-width * 0.44, width * 0.44]) {
      for (const sz of [-length * 0.44, 0, length * 0.44]) {
        const [px, py, pz] = localToStall(sx, 1.38, sz);
        pushBox(0.09, 2.62, 0.09, px, py, pz, 0x3b444a, yaw);
      }
    }
    // Side customer benches
    for (const sz of [-1.4, 1.4]) {
      const [bx, by, bz] = localToStall(-width * 0.72, 0.42, sz);
      pushBox(0.42, 0.07, 1.65, bx, by, bz, 0x7b5e41, yaw);
    }
  }

  // --- 6. Southern vendor pad & tea/snack stalls (2021 aerial photo; illustrative) ---
  pushBox(9.0, 0.12, 13.0, -20.8, 0.09, 22.5, 0xb8a894);
  for (const [sx, sz, col, yaw] of [
    [-22.2, 18.8, 0x1d5d3f, 0.08],
    [-21.8, 25.0, 0x8e2e25, -0.04],
  ]) {
    pushBox(2.4, 0.95, 3.6, sx, 0.58, sz, 0x6c5844, yaw);
    pushBox(3.0, 0.12, 4.2, sx + 0.15, 2.45, sz, col, yaw);
    for (const dx of [-1.1, 1.1]) for (const dz of [-1.7, 1.7]) {
      pushBox(0.08, 2.38, 0.08, sx + dx, 1.25, sz + dz, 0x393e42);
    }
  }
  // Colorful street-vendor umbrella (2021 aerial south side!)
  pushCyl(0.04, 0.04, 2.35, 6, -17.8, 1.25, 24.5, 0x383d40);
  pushCyl(0.05, 1.65, 0.55, 8, -17.8, 2.42, 24.5, 0xd8432e);
  pushBox(1.2, 0.42, 0.65, -17.8, 0.32, 24.5, 0x70573d);

  // --- 7. Illustrative rickshaw / CNG auto-rickshaw / motorcycle bay (clear of traffic) ---
  const addCng = (x, z, yaw) => {
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const p = (lx, ly, lz) => [x + lx * cosY + lz * sinY, ly, z - lx * sinY + lz * cosY];
    pushBox(1.25, 0.62, 2.35, ...p(0, 0.55, 0), 0x166b3a, yaw); // green lower body
    pushBox(1.20, 0.58, 1.95, ...p(0, 1.15, 0.12), 0x1c7843, yaw); // canopy side
    pushBox(1.26, 0.12, 2.20, ...p(0, 1.56, 0.04), 0x1f2428, yaw); // black roof
    pushBox(1.12, 0.36, 0.08, ...p(0, 1.12, -0.96), 0x8fb4c9, yaw); // windshield
    pushBox(1.28, 0.08, 2.38, ...p(0, 0.68, 0), 0xe8c436, yaw); // yellow trim stripe
    for (const [wx, wz] of [[0, -0.92], [-0.58, 0.78], [0.58, 0.78]]) {
      pushCyl(0.24, 0.24, 0.14, 8, ...p(wx, 0.26, wz), 0x1b1d20, Math.PI / 2, 0, yaw);
    }
  };
  const addRickshaw = (x, z, yaw, hoodHex) => {
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const p = (lx, ly, lz) => [x + lx * cosY + lz * sinY, ly, z - lx * sinY + lz * cosY];
    pushBox(0.95, 0.45, 1.15, ...p(0, 0.68, 0.35), 0x3b3532, yaw); // passenger deck
    pushBox(1.02, 0.72, 0.85, ...p(0, 1.32, 0.48), hoodHex, yaw); // folded hood
    pushBox(0.18, 0.58, 1.10, ...p(0, 0.58, -0.58), 0x26292e, yaw); // front fork/frame
    for (const [wx, wz] of [[0, -0.82], [-0.52, 0.46], [0.52, 0.46]]) {
      pushCyl(0.32, 0.32, 0.06, 8, ...p(wx, 0.34, wz), 0x242629, Math.PI / 2, 0, yaw);
    }
  };
  addCng(18.6, 30.8, 1.48);
  addCng(24.5, 30.2, 1.52);
  addRickshaw(30.4, 29.5, 1.55, 0x9c2824);
  addRickshaw(33.2, 29.2, 1.50, 0x26548a);
  // Subtle motorcycle pair near northern stall edge (wheels + frame + sloped seat + handlebars)
  for (const [mx, mz, bodyCol] of [[13.2, 27.2, 0xb82c24], [14.5, 27.0, 0x244c80]]) {
    const yaw = 0.25;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const mp = (lx, ly, lz) => [mx + lx * cosY + lz * sinY, ly, mz - lx * sinY + lz * cosY];
    pushCyl(0.28, 0.28, 0.08, 8, ...mp(0, 0.28, -0.52), 0x1c1f22, Math.PI / 2, 0, yaw);
    pushCyl(0.28, 0.28, 0.08, 8, ...mp(0, 0.28, 0.52), 0x1c1f22, Math.PI / 2, 0, yaw);
    pushBox(0.16, 0.24, 0.90, ...mp(0, 0.44, 0), 0x282c32, yaw); // engine/frame
    pushBox(0.22, 0.20, 0.36, ...mp(0, 0.72, -0.18), bodyCol, yaw); // fuel tank
    pushBox(0.20, 0.10, 0.58, ...mp(0, 0.66, 0.26), 0x1d2024, yaw); // seat
    pushBox(0.56, 0.04, 0.04, ...mp(0, 0.90, -0.36), 0x3b4046, yaw); // handlebar
    pushBox(0.05, 0.52, 0.05, ...mp(0, 0.60, -0.44), 0x62686e, yaw, -0.28); // fork
  }

  // --- 8. Flush roadside drains, grates & culverts outside entrance opening ---
  for (const [startX, endX] of [[-78, -28.5], [37.0, 82.0]]) {
    for (let lx = startX; lx < endX; lx += 6.5) {
      const cz = sampleHighwayCenterLz(lx) - (GATE_HIGHWAY_WIDTH * 0.5 + 0.38);
      const yaw = -sampleHighwayTangentAngle(lx);
      pushBox(6.2, 0.06, 0.68, lx, 0.052, cz, 0x9a958b, yaw); // concrete drain cover slab
      pushBox(1.1, 0.072, 0.46, lx, 0.054, cz, 0x2c3034, yaw); // iron grate slot
    }
  }

  // --- 9. Benches, waste bins, bollards, northern wall billboard frame & bike rack ---
  for (const [bx, bz, yaw] of [[-13.5, 6.2, 0.0], [18.5, 9.8, -0.62], [21.5, 12.0, -0.62]]) {
    pushBox(1.7, 0.09, 0.46, bx, 0.46, bz, 0x7c5f42, yaw);
    pushBox(1.7, 0.32, 0.07, bx, 0.72, bz - 0.18, 0x6f5338, yaw);
    pushBox(0.14, 0.44, 0.38, bx - 0.65, 0.22, bz, 0x565a5e, yaw);
    pushBox(0.14, 0.44, 0.38, bx + 0.65, 0.22, bz, 0x565a5e, yaw);
  }
  for (const [gx, gz] of [[-14.8, 12.5], [9.2, 16.2], [6.8, 15.2]]) {
    pushCyl(0.22, 0.19, 0.68, 8, gx, 0.38, gz, 0x1e5c37);
  }
  // Slender safety bollards tucked tightly beside the white-roofed stall corners
  for (const [px, pz] of [[5.1, 14.4], [6.4, 15.0], [7.8, 22.0]]) {
    pushCyl(0.065, 0.065, 0.78, 8, px, 0.42, pz, 0x26292e);
    pushCyl(0.070, 0.070, 0.12, 8, px, 0.68, pz, 0xe8b824);
  }
  // Northern wall billboard support frame (shifted outward past Tree_R so text reads cleanly)
  pushBox(0.14, 3.8, 0.14, 19.8, 1.9, 9.3, 0x454a4f);
  pushBox(0.14, 3.8, 0.14, 25.0, 1.9, 13.1, 0x454a4f);
  pushBox(6.6, 2.7, 0.18, 22.4, 3.35, 11.2, 0x3b4046, -0.628);
  // Highway directional sign posts near (-22, 31.8)
  pushBox(0.10, 2.8, 0.10, -21.8, 1.4, 31.8, 0x52575c);
  pushBox(0.10, 2.8, 0.10, -24.8, 1.4, 31.8, 0x52575c);
  // Simple bicycle rack inside northern wall corner
  pushBox(2.8, 0.06, 0.55, 29.8, 0.10, 14.2, 0x3a3f44);
  for (let i = 0; i < 6; i++) {
    pushBox(0.04, 0.56, 0.42, 28.6 + i * 0.46, 0.36, 14.2, 0x23272c);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function buildSignageGeometry() {
  const parts = [];
  const pushQuad = (w, h, x, y, z, yaw, u0, v0, u1, v1) => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) > 0.5 ? u1 : u0, uv.getY(i) > 0.5 ? v1 : v0);
    }
    g.rotateY(yaw);
    g.translate(x, y, z);
    const non = g.index ? g.toNonIndexed() : g;
    if (non !== g) g.dispose();
    parts.push(non);
  };
  // Note: Canvas y=0 maps to UV v=1 in Three.js!
  // Cell (0,0): Northern wall welcome billboard (faces forecourt plaza, clear of Tree_R)
  pushQuad(6.3, 2.4, 22.28, 3.35, 11.36, -0.628, 0.0, 0.5, 0.5, 1.0);
  // Cell (1,0): OSM shop node 5166876831 "ই বি স্ন্যাক্ স" facing gate across highway (-Z -> yaw PI + tangent)
  pushQuad(5.2, 1.15, -12.24, 3.35, sampleHighwayCenterLz(-12.24) + GATE_HIGHWAY_WIDTH * 0.5 + 2.8, Math.PI - sampleHighwayTangentAngle(-12.24), 0.5, 0.5, 1.0, 1.0);
  // Cell (0,1): Opposite shop fascias facing gate, tangent-aligned to highway
  pushQuad(4.8, 1.05, 6.1, 3.35, sampleHighwayCenterLz(6.1) + GATE_HIGHWAY_WIDTH * 0.5 + 2.8, Math.PI - sampleHighwayTangentAngle(6.1), 0.0, 0.0, 0.5, 0.5);
  pushQuad(4.8, 1.05, 22.0, 3.35, sampleHighwayCenterLz(22.0) + GATE_HIGHWAY_WIDTH * 0.5 + 2.8, Math.PI - sampleHighwayTangentAngle(22.0), 0.5, 0.5, 1.0, 1.0);
  // Cell (1,1): Highway directional sign facing highway & forecourt
  pushQuad(3.6, 1.35, -23.3, 2.55, 31.72, Math.PI, 0.5, 0.0, 1.0, 0.5);
  pushQuad(3.6, 1.35, -23.3, 2.55, 31.88, 0.0, 0.5, 0.0, 1.0, 0.5);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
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
    color: textures.plazaMap ? 0xffffff : 0x5a554e,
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
  const hwyGeo = buildRibbonGeometry(GATE_HIGHWAY_POLYLINE, GATE_HIGHWAY_WIDTH * 0.5, GATE_HIGHWAY_NEAR_EDGE_Y, { uScale: 12 });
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

  // 3. Combined dusty shoulders + dashed centerline & edge markings (1 draw call)
  const mkGeo = buildShouldersAndMarkingsGeometry();
  const mkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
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

  // 4. Solid streetscape: wall connector, shops, stalls, rickshaws, CNGs, drains, furniture, wires (1 draw call)
  const solidGeo = buildSolidStreetscapeGeometry();
  const solidMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.08,
    envMapIntensity: 0.28,
  });
  const solidMesh = new THREE.Mesh(solidGeo, solidMat);
  solidMesh.name = 'gate-streetscape-solid';
  solidMesh.castShadow = false;
  solidMesh.receiveShadow = true;
  group.add(solidMesh);
  ownedGeos.push(solidGeo);
  ownedMats.push(solidMat);

  // 5. Shared Bengali/English signage atlas (1 draw call)
  const signGeo = buildSignageGeometry();
  const signMat = new THREE.MeshStandardMaterial({
    color: textures.signMap ? 0xffffff : 0xf0ece0,
    map: textures.signMap ?? null,
    roughness: 0.72,
    metalness: 0.04,
    side: THREE.DoubleSide,
    envMapIntensity: 0.25,
  });
  const signMesh = new THREE.Mesh(signGeo, signMat);
  signMesh.name = 'gate-streetscape-signs';
  signMesh.castShadow = false;
  signMesh.receiveShadow = true;
  group.add(signMesh);
  ownedGeos.push(signGeo);
  ownedMats.push(signMat);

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
