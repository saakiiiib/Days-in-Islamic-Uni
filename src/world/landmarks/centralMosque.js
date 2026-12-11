import * as THREE from 'three';
import { pointInPolygon, pointToSegmentDistance } from '../../map/geometry.js';
import { ringArea } from '../geometry.js';
import { wallEdges } from '../facades.js';

export const CENTRAL_MOSQUE_ID = '1317423259';
const REFERENCES = Object.freeze([
  'https://commons.wikimedia.org/wiki/File:Central_Mosque_architectures_of_Islamic_University,_Bangladesh.jpg',
  'https://commons.wikimedia.org/wiki/File:Islamic_University_Central_Mosque_main_dome_and_others.jpg',
  'https://thedailycampus.com/public-university/138124',
]);

const PALETTE = Object.freeze({
  plasterSun: 0xf1f5f7,
  plasterMid: 0xe6ecf0,
  plasterShade: 0xd5dde4,
  plasterSoffit: 0xbcc6cf,
  slateFront: 0x6c8296,
  slateSide: 0x576b7d,
  slateDark: 0x455666,
  domeShell: 0x5d6759,
  domeRib: 0x434c40,
  domeCollar: 0x7b8375,
  domeBand: 0x3b4338,
  glassBright: 0x5c84a3,
  glassDeep: 0x2b4557,
  mullion: 0xe4e9ee,
  marbleTread: 0xf2f5f7,
  marbleRiser: 0xd9e0e7,
  marbleCheek: 0xe6ecf0,
  graniteDark: 0x2a3137,
  steel: 0xd5dde4,
  iron: 0x22272d,
  finialDark: 0x5d655c,
  goldFinial: 0xc9a64d,
  cavityBack: 0x1e252c,
  cavityCeiling: 0x151b21,
  cavityFloor: 0xc2cbd3,
  shrubDark: 0x244d24,
  shrubLight: 0x356832,
});

function createTexture(width, height, draw) {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    draw(ctx, width, height);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createMosqueTextures() {
  const stucco = createTexture(256, 256, (ctx, w, h) => {
    const rand = makePrng(1317423259);
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const shade = 242 + Math.floor(rand() * 14);
      ctx.fillStyle = `rgb(${shade},${shade + 1},${shade + 2})`;
      ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 3, 1 + rand() * 2);
    }
    ctx.strokeStyle = 'rgba(185,196,208,0.22)';
    ctx.lineWidth = 1;
    for (let y = 64; y < h; y += 64) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
  });
  const marble = createTexture(256, 256, (ctx, w, h) => {
    const rand = makePrng(90279311);
    ctx.fillStyle = '#fbfcfd';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(186,196,208,0.26)';
    for (let i = 0; i < 18; i++) {
      ctx.lineWidth = 0.8 + rand() * 1.4;
      ctx.beginPath();
      let x = rand() * w, y = rand() * h;
      ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += 18 + rand() * 30;
        y += (rand() - 0.5) * 28;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(170,180,192,0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h / 2); ctx.stroke();
  });
  const domePatina = createTexture(256, 256, (ctx, w, h) => {
    const rand = makePrng(532464097);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#c6ccc0');
    grad.addColorStop(0.28, '#e3e7de');
    grad.addColorStop(0.72, '#cfd5c9');
    grad.addColorStop(1, '#aeb7a7');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const x = rand() * w, len = 30 + rand() * 160;
      const alpha = 0.08 + rand() * 0.16;
      ctx.fillStyle = rand() > 0.4 ? `rgba(48,56,46,${alpha})` : `rgba(218,224,212,${alpha})`;
      ctx.fillRect(x, rand() * (h - len), 1 + rand() * 4, len);
    }
    ctx.fillStyle = 'rgba(40,46,38,0.25)';
    for (let y = 24; y < h; y += 36) ctx.fillRect(0, y, w, 2);
  });
  return [stucco, marble, domePatina].filter(Boolean).reduce((acc, tex, idx) => {
    acc[['stucco', 'marble', 'domePatina'][idx]] = tex;
    return acc;
  }, {});
}

class MeshBatcher {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.col = [];
    this.uv = [];
  }

  tri(a, b, c, n, colorHex) {
    const color = colorHex instanceof THREE.Color ? colorHex : new THREE.Color(colorHex);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const ordered = cx * n[0] + cy * n[1] + cz * n[2] >= 0 ? [a, b, c] : [a, c, b];
    const horizontal = Math.abs(n[1]) > 0.72;
    const tx = -n[2], tz = n[0], tLen = Math.hypot(tx, tz) || 1;
    const uxP = tx / tLen, uzP = tz / tLen;
    for (const p of ordered) {
      this.pos.push(p[0], p[1], p[2]);
      this.norm.push(n[0], n[1], n[2]);
      this.col.push(color.r, color.g, color.b);
      if (horizontal) this.uv.push(p[0] * 0.25, -p[2] * 0.25);
      else this.uv.push((p[0] * uxP + p[2] * uzP) * 0.25, p[1] * 0.25);
    }
  }

  quad(a, b, c, d, n, colorHex) {
    this.tri(a, b, c, n, colorHex);
    this.tri(a, c, d, n, colorHex);
  }

  addGeometry(geometry, colorHex, matrix = null) {
    let g = geometry;
    if (matrix) g.applyMatrix4(matrix);
    if (g.index) {
      const nonIndexed = g.toNonIndexed();
      g.dispose();
      g = nonIndexed;
    }
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    const cAttr = g.getAttribute('color');
    const fallback = colorHex instanceof THREE.Color ? colorHex : new THREE.Color(colorHex);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
      this.pos.push(x, y, z);
      this.norm.push(nx, ny, nz);
      if (cAttr) this.col.push(cAttr.getX(i), cAttr.getY(i), cAttr.getZ(i));
      else this.col.push(fallback.r, fallback.g, fallback.b);
      if (u) this.uv.push(u.getX(i), u.getY(i));
      else this.uv.push(x * 0.25, y * 0.25);
    }
    g.dispose();
  }

  toGeometry() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const uvAttr = new THREE.Float32BufferAttribute(this.uv, 2);
    g.setAttribute('uv', uvAttr);
    g.setAttribute('uv1', uvAttr.clone());
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

function clearance(point, polygon) {
  if (!pointInPolygon(point, polygon)) return -1;
  let distance = Infinity;
  for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
    distance = Math.min(distance, pointToSegmentDistance(point, ring[i - 1], ring[i]));
  }
  return distance;
}

function candidates(polygon) {
  const ring = polygon[0], xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const points = [];
  for (let ix = 0; ix <= 32; ix++) for (let iz = 0; iz <= 32; iz++) {
    const center = [minX + (maxX - minX) * ix / 32, minZ + (maxZ - minZ) * iz / 32];
    const room = clearance(center, polygon);
    if (room > 0.1) points.push({ center, room });
  }
  return points;
}

/** World point from edge-local coordinates: d along edge, y vertical, o outward normal. */
function edgePt(edge, d, y, o) {
  return [edge.a[0] + edge.ux * d + edge.nx * o, y, edge.a[1] + edge.uz * d + edge.nz * o];
}

/** Horizontal outward/tangential box in edge space [d0..d1] x [y0..y1] x [o0..o1]. */
function pushEdgeBox(batcher, edge, d0, d1, y0, y1, o0, o1, {
  front = PALETTE.plasterSun,
  back = PALETTE.plasterMid,
  left = PALETTE.plasterMid,
  right = PALETTE.plasterMid,
  top = PALETTE.plasterSun,
  bottom = PALETTE.plasterSoffit,
  includeFront = true,
  includeBack = true,
  includeLeft = true,
  includeRight = true,
  includeTop = true,
  includeBottom = true,
} = {}) {
  if (d1 - d0 < 1e-4 || y1 - y0 < 1e-4 || o1 - o0 < 1e-4) return;
  const p = (d, y, o) => edgePt(edge, d, y, o);
  const f00 = p(d0, y0, o1), f10 = p(d1, y0, o1), f11 = p(d1, y1, o1), f01 = p(d0, y1, o1);
  const b00 = p(d0, y0, o0), b10 = p(d1, y0, o0), b11 = p(d1, y1, o0), b01 = p(d0, y1, o0);
  const nOut = [edge.nx, 0, edge.nz], nIn = [-edge.nx, 0, -edge.nz];
  const nLeft = [-edge.ux, 0, -edge.uz], nRight = [edge.ux, 0, edge.uz];
  if (includeFront) batcher.quad(f00, f10, f11, f01, nOut, front);
  if (includeBack) batcher.quad(b10, b00, b01, b11, nIn, back);
  if (includeLeft) batcher.quad(b00, f00, f01, b01, nLeft, left);
  if (includeRight) batcher.quad(f10, b10, b11, f11, nRight, right);
  if (includeTop) batcher.quad(f01, f11, b11, b01, [0, 1, 0], top);
  if (includeBottom) batcher.quad(b00, b10, f10, f00, [0, -1, 0], bottom);
}

/** World axis-aligned/local box in world coordinates around (cx, cz) with basis (ux, uz) and (nx, nz). */
function pushBasisBox(batcher, cx, cz, ux, uz, nx, nz, u0, u1, y0, y1, n0, n1, colors = {}) {
  const edge = { a: [cx, cz], ux, uz, nx, nz };
  pushEdgeBox(batcher, edge, u0, u1, y0, y1, n0, n1, colors);
}

/** Compute pointed-arch contour points relative to arch horizontal center `0` and height `[botY..topY]`. */
function pointedArchCurve(halfW, botY, topY, springFrac = 0.52, segments = 6) {
  const springY = botY + (topY - botY) * springFrac;
  const ctrlY = topY - (topY - botY) * 0.14;
  const left = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, u = 1 - t;
    const x = u * u * (-halfW) + 2 * u * t * (-halfW);
    const y = u * u * springY + 2 * u * t * ctrlY + t * t * topY;
    left.push([x, y]);
  }
  const right = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, u = 1 - t;
    const x = 2 * u * t * halfW + t * t * halfW;
    const y = u * u * topY + 2 * u * t * ctrlY + t * t * springY;
    right.push([x, y]);
  }
  return { springY, left, right };
}

/** Evaluate pointed arch height at offset |dx| <= halfW matching pointedArchCurve. */
function archHeightAtOffset(dx, halfW, botY, topY, springFrac = 0.52) {
  const adx = Math.min(halfW, Math.abs(dx));
  const springY = botY + (topY - botY) * springFrac;
  const ctrlY = topY - (topY - botY) * 0.14;
  const frac = adx / (halfW || 1);
  const t = Math.sqrt(Math.max(0, 1 - frac));
  const u = 1 - t;
  return u * u * springY + 2 * u * t * ctrlY + t * t * topY;
}

/**
 * Watertight pointed-arch spandrel wall + slate-blue archivolt molding + 3D recessed vaulted chamber.
 */
function addPointedArchBay(batches, edge, {
  dCenter, bayW, botY, panelTopY, archW, archTopY,
  oWall = 0, recessDepth = 2.4, archivoltW = 0.28, archivoltProj = 0.14,
  frameArchColor = PALETTE.slateFront, wallColor = PALETTE.plasterSun,
  sideColor = PALETTE.plasterMid, shadowColor = PALETTE.cavityCeiling,
  springFrac = 0.52, segments = 6, openFloor = false,
}) {
  const { plaster, slateTrim, shadowInterior } = batches;
  const halfBay = bayW / 2, halfArch = Math.min(halfBay - 0.08, archW / 2);
  const pt = (dx, y, o) => edgePt(edge, dCenter + dx, y, o);
  const nOut = [edge.nx, 0, edge.nz], nIn = [-edge.nx, 0, -edge.nz];
  const nLeft = [-edge.ux, 0, -edge.uz], nRight = [edge.ux, 0, edge.uz];
  const { left, right } = pointedArchCurve(halfArch, botY, archTopY, springFrac, segments);

  // Left & right solid wall piers beside opening
  if (halfBay > halfArch + 0.01) {
    plaster.quad(pt(-halfBay, botY, oWall), pt(-halfArch, botY, oWall), pt(-halfArch, panelTopY, oWall), pt(-halfBay, panelTopY, oWall), nOut, wallColor);
    plaster.quad(pt(halfArch, botY, oWall), pt(halfBay, botY, oWall), pt(halfBay, panelTopY, oWall), pt(halfArch, panelTopY, oWall), nOut, wallColor);
  }
  // Upper spandrel beam above arch apex
  if (panelTopY > archTopY + 0.01) {
    plaster.quad(pt(-halfArch, archTopY, oWall), pt(halfArch, archTopY, oWall), pt(halfArch, panelTopY, oWall), pt(-halfArch, panelTopY, oWall), nOut, wallColor);
  }
  // Curved arch head spandrels filling [archCurve .. archTopY] cleanly with zero gaps
  for (let i = 0; i < left.length - 1; i++) {
    const a = left[i], b = left[i + 1];
    plaster.quad(pt(a[0], a[1], oWall), pt(b[0], b[1], oWall), pt(b[0], archTopY, oWall), pt(a[0], archTopY, oWall), nOut, wallColor);
  }
  for (let i = 0; i < right.length - 1; i++) {
    const a = right[i], b = right[i + 1];
    plaster.quad(pt(a[0], a[1], oWall), pt(b[0], b[1], oWall), pt(b[0], archTopY, oWall), pt(a[0], archTopY, oWall), nOut, wallColor);
  }

  // Deep 3D recessed arch jambs, floor, and curved pointed vault soffit
  if (recessDepth > 0.05) {
    const oBack = oWall - recessDepth;
    const oMid = oWall - Math.min(0.6, recessDepth * 0.35);
    const springY = left[0][1];
    // Side vertical jamb returns (outer lip plaster -> deep dark inner shadow)
    plaster.quad(pt(-halfArch, botY, oMid), pt(-halfArch, botY, oWall), pt(-halfArch, springY, oWall), pt(-halfArch, springY, oMid), nRight, sideColor);
    plaster.quad(pt(halfArch, botY, oWall), pt(halfArch, botY, oMid), pt(halfArch, springY, oMid), pt(halfArch, springY, oWall), nLeft, sideColor);
    shadowInterior.quad(pt(-halfArch, botY, oBack), pt(-halfArch, botY, oMid), pt(-halfArch, springY, oMid), pt(-halfArch, springY, oBack), nRight, PALETTE.cavityBack);
    shadowInterior.quad(pt(halfArch, botY, oMid), pt(halfArch, botY, oBack), pt(halfArch, springY, oBack), pt(halfArch, springY, oMid), nLeft, PALETTE.cavityBack);
    // Floor inside opening
    if (openFloor) {
      plaster.quad(pt(-halfArch, botY, oWall), pt(halfArch, botY, oWall), pt(halfArch, botY, oBack), pt(-halfArch, botY, oBack), [0, 1, 0], PALETTE.cavityFloor);
    }
    // Curved pointed vault soffit from lip back into dark chamber
    const fullCurve = [...left, ...right.slice(1)];
    for (let i = 0; i < fullCurve.length - 1; i++) {
      const a = fullCurve[i], b = fullCurve[i + 1];
      const tdx = b[0] - a[0], tdy = b[1] - a[1], len = Math.hypot(tdx, tdy) || 1;
      const nx2d = tdy / len, ny2d = -tdx / len; // points into arch opening center
      const soffitNormal = [edge.ux * nx2d, ny2d, edge.uz * nx2d];
      plaster.quad(pt(a[0], a[1], oWall), pt(b[0], b[1], oWall), pt(b[0], b[1], oMid), pt(a[0], a[1], oMid), soffitNormal, PALETTE.plasterSoffit);
      shadowInterior.quad(pt(a[0], a[1], oMid), pt(b[0], b[1], oMid), pt(b[0], b[1], oBack), pt(a[0], a[1], oBack), soffitNormal, shadowColor);
    }
    // Inner dark back chamber wall
    shadowInterior.quad(pt(-halfArch - 0.02, botY, oBack), pt(halfArch + 0.02, botY, oBack), pt(halfArch + 0.02, archTopY, oBack), pt(-halfArch - 0.02, archTopY, oBack), nOut, PALETTE.cavityBack);
  }

  // Proud slate-blue-grey pointed archivolt surround
  if (archivoltW > 0.02 && archivoltProj > 0.01) {
    const outerHalf = Math.min(halfBay, halfArch + archivoltW);
    const outerTop = archTopY + archivoltW * 1.15;
    const { left: oL, right: oR } = pointedArchCurve(outerHalf, botY, outerTop, springFrac, segments);
    const oCurve = [[ -outerHalf, botY ], ...oL, ...oR.slice(1), [ outerHalf, botY ]];
    const iCurve = [[ -halfArch, botY ], ...left, ...right.slice(1), [ halfArch, botY ]];
    const oFront = oWall + archivoltProj;
    for (let i = 0; i < iCurve.length - 1; i++) {
      const o0 = oCurve[i], o1 = oCurve[i + 1], i0 = iCurve[i], i1 = iCurve[i + 1];
      slateTrim.quad(pt(o0[0], o0[1], oFront), pt(o1[0], o1[1], oFront), pt(i1[0], i1[1], oFront), pt(i0[0], i0[1], oFront), nOut, frameArchColor);
      // Outer bevel return
      const odx = o1[0] - o0[0], ody = o1[1] - o0[1], olen = Math.hypot(odx, ody) || 1;
      const onx2 = -ody / olen, ony2 = odx / olen;
      slateTrim.quad(pt(o0[0], o0[1], oWall), pt(o1[0], o1[1], oWall), pt(o1[0], o1[1], oFront), pt(o0[0], o0[1], oFront), [edge.ux * onx2, ony2, edge.uz * onx2], PALETTE.slateSide);
      // Inner reveal soffit
      const idx = i1[0] - i0[0], idy = i1[1] - i0[1], ilen = Math.hypot(idx, idy) || 1;
      const inx2 = idy / ilen, iny2 = -idx / ilen;
      slateTrim.quad(pt(i0[0], i0[1], oFront), pt(i1[0], i1[1], oFront), pt(i1[0], i1[1], oWall), pt(i0[0], i0[1], oWall), [edge.ux * inx2, iny2, edge.uz * inx2], PALETTE.slateDark);
    }
    // Unused parameter nIn kept explicit for future interior-facing return extensions
    void nIn;
  }
}

/** Add pointed-arch glazing panel with slim mullions on an edge plane at depth oGlass. */
function addPointedWindowGlass(batches, edge, dCenter, winW, botY, topY, oGlass, {
  glazeColor = PALETTE.glassBright, frameW = 0.05, mullions = 1, segments = 5, springFrac = 0.52,
} = {}) {
  const { glass, slateTrim, plaster } = batches;
  const halfW = winW / 2;
  const pt = (dx, y, o) => edgePt(edge, dCenter + dx, y, o);
  const nOut = [edge.nx, 0, edge.nz];
  const { springY, left, right } = pointedArchCurve(halfW, botY, topY, springFrac, segments);
  const curve = [[-halfW, botY], ...left, ...right.slice(1), [halfW, botY]];
  const center = pt(0, botY + (topY - botY) * 0.42, oGlass);
  for (let i = 0; i < curve.length - 1; i++) {
    glass.tri(center, pt(curve[i][0], curve[i][1], oGlass), pt(curve[i + 1][0], curve[i + 1][1], oGlass), nOut, glazeColor);
  }
  glass.tri(center, pt(curve.at(-1)[0], curve.at(-1)[1], oGlass), pt(curve[0][0], curve[0][1], oGlass), nOut, glazeColor);

  // Mullions & horizontal transom bar
  const mDepth = 0.035;
  for (let m = 0; m < mullions; m++) {
    const fx = mullions === 1 ? 0 : -halfW * 0.5 + (m / (mullions - 1)) * halfW;
    const maxY = archHeightAtOffset(fx, halfW, botY, topY, springFrac) - 0.04;
    pushEdgeBox(plaster, edge, dCenter + fx - frameW * 0.4, dCenter + fx + frameW * 0.4, botY, maxY, oGlass, oGlass + mDepth, {
      front: PALETTE.mullion, left: PALETTE.plasterShade, right: PALETTE.plasterShade, includeBack: false, includeTop: false, includeBottom: false,
    });
  }
  pushEdgeBox(plaster, edge, dCenter - halfW, dCenter + halfW, springY - frameW * 0.45, springY + frameW * 0.45, oGlass, oGlass + mDepth, {
    front: PALETTE.mullion, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit, includeBack: false,
  });
  void slateTrim;
}

/** Rectangular framed glass window (for stacked tower windows) sitting inside a recessed reveal. */
function addRectTowerWindow(batches, edge, dCenter, winW, botY, topY, oWall, mullions = 1, glazeColor = PALETTE.glassBright) {
  const { plaster, glass, slateTrim } = batches;
  const hw = winW / 2, oGlass = oWall - 0.14;
  // Glass pane
  const pt = (dx, y, o) => edgePt(edge, dCenter + dx, y, o);
  glass.quad(pt(-hw, botY, oGlass), pt(hw, botY, oGlass), pt(hw, topY, oGlass), pt(-hw, topY, oGlass), [edge.nx, 0, edge.nz], glazeColor);
  // Crisp white reveal cheeks & projecting slate-tinted sill
  pushEdgeBox(slateTrim, edge, dCenter - hw - 0.12, dCenter + hw + 0.12, botY - 0.08, botY + 0.02, oGlass, oWall + 0.10, {
    front: PALETTE.slateFront, top: PALETTE.slateSide, bottom: PALETTE.slateDark, includeBack: false,
  });
  pushEdgeBox(slateTrim, edge, dCenter - hw - 0.10, dCenter + hw + 0.10, topY, topY + 0.09, oGlass, oWall + 0.08, {
    front: PALETTE.slateFront, top: PALETTE.slateSide, bottom: PALETTE.slateDark, includeBack: false,
  });
  pushEdgeBox(plaster, edge, dCenter - hw - 0.07, dCenter - hw, botY, topY, oGlass, oWall + 0.05, {
    front: PALETTE.plasterSun, right: PALETTE.plasterSoffit, includeBack: false,
  });
  pushEdgeBox(plaster, edge, dCenter + hw, dCenter + hw + 0.07, botY, topY, oGlass, oWall + 0.05, {
    front: PALETTE.plasterSun, left: PALETTE.plasterSoffit, includeBack: false,
  });
  // Mullions
  for (let m = 0; m < mullions; m++) {
    const dx = mullions === 1 ? 0 : -hw * 0.45 + (m / (mullions - 1)) * hw * 0.9;
    pushEdgeBox(plaster, edge, dCenter + dx - 0.025, dCenter + dx + 0.025, botY + 0.02, topY, oGlass, oGlass + 0.035, {
      front: PALETTE.mullion, includeBack: false, includeTop: false, includeBottom: false,
    });
  }
  const midY = botY + (topY - botY) * 0.52;
  pushEdgeBox(plaster, edge, dCenter - hw, dCenter + hw, midY - 0.025, midY + 0.025, oGlass, oGlass + 0.035, {
    front: PALETTE.mullion, includeBack: false,
  });
}

/** Graceful Islamic pointed dome shell for roof/minaret crowns (Lathe profile). */
function minaretDomeProfile(radius, rise, steps = 12) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const swell = 0.94 + 0.14 * Math.sin(s * Math.PI * 0.82);
    const taper = i === steps ? 0 : Math.pow(Math.cos(s * Math.PI * 0.5), 0.72);
    const r = i === steps ? 0 : radius * swell * taper;
    const y = i === steps ? rise : rise * (0.58 * Math.sin(s * Math.PI * 0.5) + 0.42 * s);
    pts.push(new THREE.Vector2(r, y));
  }
  return pts;
}

/** Sculpted vertical dome ribs clinging smoothly along any dome profile. */
function addDomeRibs(batcher, profile, cx, cz, baseY, ribCount, ribWidth, ribDepth, colorHex) {
  const endStep = Math.max(2, profile.length - 1);
  for (let r = 0; r < ribCount; r++) {
    const theta = (r / ribCount) * Math.PI * 2;
    const cos = Math.cos(theta), sin = Math.sin(theta), tx = -sin, tz = cos;
    for (let i = 0; i < endStep; i++) {
      const p0 = profile[i], p1 = profile[i + 1];
      const hw0 = ribWidth * 0.5 * Math.min(1, p0.x / (profile[0].x || 1) + 0.22);
      const hw1 = ribWidth * 0.5 * Math.min(1, p1.x / (profile[0].x || 1) + 0.22);
      const r0 = p0.x + ribDepth, r1 = p1.x + ribDepth;
      const a = [cx + cos * r0 - tx * hw0, baseY + p0.y, cz + sin * r0 - tz * hw0];
      const b = [cx + cos * r0 + tx * hw0, baseY + p0.y, cz + sin * r0 + tz * hw0];
      const c = [cx + cos * r1 + tx * hw1, baseY + p1.y, cz + sin * r1 + tz * hw1];
      const d = [cx + cos * r1 - tx * hw1, baseY + p1.y, cz + sin * r1 - tz * hw1];
      const dr = p1.x - p0.x, dy = p1.y - p0.y, len = Math.hypot(dr, dy) || 1;
      batcher.quad(a, b, c, d, [cos * (dy / len), -dr / len, sin * (dy / len)], colorHex);
    }
  }
}

/** Delicate crescent finial spire whose tip sits at exact topY. */
function addCrescentSpire(batcher, x, z, baseY, topY, radius, colorHex, mastColor = PALETTE.iron) {
  const h = topY - baseY;
  if (h <= 0.1) return;
  const baseR = Math.min(0.28, Math.max(0.11, radius * 0.12));
  const neckH = h * 0.14;
  batcher.addGeometry(new THREE.CylinderGeometry(baseR * 0.65, baseR, neckH, 8).translate(x, baseY + neckH / 2, z), colorHex);
  const mastR = Math.max(0.022, radius * 0.02);
  batcher.addGeometry(new THREE.CylinderGeometry(mastR * 0.55, mastR, h * 0.88, 6).translate(x, baseY + h * 0.44, z), mastColor);
  const s1 = Math.max(0.07, radius * 0.085);
  batcher.addGeometry(new THREE.SphereGeometry(s1, 8, 6).translate(x, baseY + h * 0.30, z), colorHex);
  batcher.addGeometry(new THREE.SphereGeometry(s1 * 0.72, 8, 5).translate(x, baseY + h * 0.52, z), colorHex);

  // Delicate crescent near apex, keeping tip exactly at topY
  const rOut = Math.min(radius * 0.24, h * 0.22);
  const cy = topY - rOut * 0.92;
  const rIn = rOut * 0.74, inCy = cy + rOut * 0.24;
  const segs = 8, hz = 0.028;
  const outer = [], inner = [];
  for (let i = 0; i <= segs; i++) {
    const angle = (-Math.PI * 0.5 - Math.PI * 0.72) + (i / segs) * Math.PI * 1.44;
    const oy = Math.min(topY - 0.02, cy + Math.sin(angle) * rOut);
    outer.push([Math.cos(angle) * rOut, oy]);
    inner.push([
      Math.cos(angle) * (i === 0 || i === segs ? rOut : rIn),
      i === 0 || i === segs ? oy : Math.min(topY - 0.02, inCy + Math.sin(angle) * rIn),
    ]);
  }
  for (let i = 0; i < segs; i++) {
    const o0 = outer[i], o1 = outer[i + 1], i0 = inner[i], i1 = inner[i + 1];
    batcher.quad([x + o0[0], o0[1], z + hz], [x + o1[0], o1[1], z + hz], [x + i1[0], i1[1], z + hz], [x + i0[0], i0[1], z + hz], [0, 0, 1], colorHex);
    batcher.quad([x + i0[0], i0[1], z - hz], [x + i1[0], i1[1], z - hz], [x + o1[0], o1[1], z - hz], [x + o0[0], o0[1], z - hz], [0, 0, -1], colorHex);
  }
  const sw = Math.max(0.015, rOut * 0.14);
  batcher.tri([x - sw, baseY + h * 0.72, z], [x + sw, baseY + h * 0.72, z], [x, topY, z], [0, 0, 1], mastColor);
  batcher.tri([x, baseY + h * 0.72, z - sw], [x, baseY + h * 0.72, z + sw], [x, topY, z], [1, 0, 0], mastColor);
}

/** Complete Octagonal Lantern + Banded Collar + Weathered Ribbed Dome Crown on top of a tower shaft. */
function buildMinaretCrown(batches, cx, cz, shaftTopY, crownTotalH, lanternRadius, {
  ux, uz, nx, nz, domeFinialColor = PALETTE.finialDark, ribCount = 16,
} = {}) {
  const { plaster, slateTrim, weatheredDome, glass, metal } = batches;
  const collarBaseH = Math.min(0.42, crownTotalH * 0.06);
  const lowerDrumH = Math.min(0.75, crownTotalH * 0.10);
  const lanternH = Math.min(2.65, crownTotalH * 0.30);
  const lanternCorniceH = Math.min(0.38, crownTotalH * 0.05);
  const stoneDrumH = Math.min(0.75, crownTotalH * 0.09);
  const finialH = Math.min(1.45, Math.max(0.65, crownTotalH * 0.16));
  const domeRise = Math.max(1.0, crownTotalH - collarBaseH - lowerDrumH - lanternH - lanternCorniceH - stoneDrumH - finialH);

  // Octagonal flared cornice sitting atop square shaft
  const cY = shaftTopY;
  plaster.addGeometry(
    new THREE.CylinderGeometry(lanternRadius * 1.15, lanternRadius * 1.05, collarBaseH, 8)
      .rotateY(Math.PI / 8)
      .translate(cx, cY + collarBaseH / 2, cz),
    PALETTE.plasterSun
  );
  slateTrim.addGeometry(
    new THREE.CylinderGeometry(lanternRadius * 1.19, lanternRadius * 1.19, collarBaseH * 0.32, 8)
      .rotateY(Math.PI / 8)
      .translate(cx, cY + collarBaseH * 0.84, cz),
    PALETTE.slateFront
  );

  // Lower blind-panel octagonal skirt
  const lowerY = cY + collarBaseH;
  plaster.addGeometry(
    new THREE.CylinderGeometry(lanternRadius * 0.96, lanternRadius * 0.98, lowerDrumH, 8)
      .rotateY(Math.PI / 8)
      .translate(cx, lowerY + lowerDrumH / 2, cz),
    PALETTE.plasterMid
  );

  // Open-pier octagonal lantern with 8 glazed pointed-arch openings
  const lanY = lowerY + lowerDrumH;
  const pierR = lanternRadius * 0.94;
  const sideAngle = Math.atan2(ux, uz);
  for (let i = 0; i < 8; i++) {
    const a0 = sideAngle + i * (Math.PI / 4) - Math.PI / 8;
    const a1 = a0 + Math.PI / 4;
    const midA = (a0 + a1) / 2;
    const dirX = Math.sin(midA), dirZ = Math.cos(midA);
    const tanX = Math.cos(midA), tanZ = -Math.sin(midA);
    const faceR = pierR * Math.cos(Math.PI / 8);
    const faceWidth = 2 * pierR * Math.sin(Math.PI / 8);
    const fx = cx + dirX * faceR, fz = cz + dirZ * faceR;
    const fEdge = { a: [fx - tanX * (faceWidth / 2), fz - tanZ * (faceWidth / 2)], ux: tanX, uz: tanZ, nx: dirX, nz: dirZ };

    // Left & right octagonal white corner piers + pointed spandrel arch bay
    addPointedArchBay(batches, fEdge, {
      dCenter: faceWidth / 2, bayW: faceWidth * 1.04, botY: lanY, panelTopY: lanY + lanternH,
      archW: faceWidth * 0.72, archTopY: lanY + lanternH * 0.84,
      oWall: 0.02, recessDepth: 0.08, archivoltW: 0.08, archivoltProj: 0.04,
      frameArchColor: PALETTE.slateFront, wallColor: PALETTE.plasterSun,
      sideColor: PALETTE.plasterMid, shadowColor: PALETTE.plasterSoffit, segments: 4,
    });
    addPointedWindowGlass(batches, fEdge, faceWidth / 2, faceWidth * 0.68, lanY + 0.06, lanY + lanternH * 0.82, -0.02, {
      glazeColor: PALETTE.glassBright, frameW: 0.028, mullions: 1, segments: 3,
    });

    // Subtle recessed slate accent on lower octagonal skirt face
    pushEdgeBox(slateTrim, fEdge, faceWidth * 0.14, faceWidth * 0.86, lowerY + 0.12, lowerY + lowerDrumH - 0.12, -0.02, 0.04, {
      front: PALETTE.slateFront, top: PALETTE.slateSide, bottom: PALETTE.slateDark, includeBack: false,
    });
  }

  // Overhanging flared octagonal cornice above lantern
  const cornY = lanY + lanternH;
  plaster.addGeometry(
    new THREE.CylinderGeometry(lanternRadius * 1.18, lanternRadius * 0.96, lanternCorniceH * 0.62, 8)
      .rotateY(Math.PI / 8)
      .translate(cx, cornY + lanternCorniceH * 0.31, cz),
    PALETTE.plasterShade
  );
  slateTrim.addGeometry(
    new THREE.CylinderGeometry(lanternRadius * 1.22, lanternRadius * 1.20, lanternCorniceH * 0.38, 8)
      .rotateY(Math.PI / 8)
      .translate(cx, cornY + lanternCorniceH * 0.81, cz),
    PALETTE.slateSide
  );

  // Banded cylindrical transition drum beneath dome (distinct multi-ring collar in photo!)
  const drumY = cornY + lanternCorniceH;
  const drumR = lanternRadius * 0.96;
  weatheredDome.addGeometry(
    new THREE.CylinderGeometry(drumR * 0.98, drumR * 1.02, stoneDrumH, 16)
      .translate(cx, drumY + stoneDrumH / 2, cz),
    PALETTE.domeCollar
  );
  for (const frac of [0.28, 0.68]) {
    weatheredDome.addGeometry(
      new THREE.CylinderGeometry(drumR * 1.035, drumR * 1.035, 0.11, 16)
        .translate(cx, drumY + stoneDrumH * frac, cz),
      PALETTE.domeBand
    );
  }

  // Weathered olive-moss ribbed pointed dome + finial spire
  const domeBaseY = drumY + stoneDrumH;
  const profile = minaretDomeProfile(drumR, domeRise, 12);
  weatheredDome.addGeometry(
    new THREE.LatheGeometry(profile, 22).translate(cx, domeBaseY, cz),
    PALETTE.domeShell
  );
  addDomeRibs(weatheredDome, profile, cx, cz, domeBaseY, ribCount, Math.max(0.055, drumR * 0.05), 0.038, PALETTE.domeRib);
  weatheredDome.addGeometry(
    new THREE.CylinderGeometry(drumR * 0.14, drumR * 0.22, 0.16, 10)
      .translate(cx, domeBaseY + domeRise - 0.04, cz),
    PALETTE.domeBand
  );
  addCrescentSpire(metal, cx, cz, domeBaseY + domeRise, domeBaseY + domeRise + finialH, drumR, domeFinialColor, PALETTE.iron);
  void glass;
}

/** Front Minaret Tower (Inner Portal Tower or Outer Corner Tower) matching reference photo. */
function buildMinaretTower(batches, cornerOrigin, {
  ux, uz, nx, nz, width, depth, podiumH, shaftTopY, crownTopY,
  lanternRadius, isOuterCorner = false, exposeLeftSide = false, exposeRightSide = false,
}) {
  const { plaster, slateTrim } = batches;
  const halfW = width / 2;
  const u0 = -halfW, u1 = halfW;
  const n1 = 0, n0 = -depth; // n1 = front face, n0 = rear embedded inside mass
  const [cx, cz] = cornerOrigin;

  // 1. Dark granite kickplate (0 -> 0.35m) + Podium plinth (0.35 -> podiumH) + Full tower shaft (podiumH -> shaftTopY)
  pushBasisBox(batches.marble, cx, cz, ux, uz, nx, nz, u0 - 0.04, u1 + 0.04, 0, 0.36, n0, n1 + 0.04, {
    front: PALETTE.graniteDark, left: PALETTE.graniteDark, right: PALETTE.graniteDark, back: PALETTE.graniteDark, includeBottom: false, includeTop: false,
  });
  pushBasisBox(plaster, cx, cz, ux, uz, nx, nz, u0, u1, 0.36, shaftTopY, n0, n1, {
    front: PALETTE.plasterSun, left: PALETTE.plasterMid, right: PALETTE.plasterMid, back: PALETTE.plasterMid, top: PALETTE.plasterSun, includeBottom: false,
  });

  // Podium ledge belt
  pushBasisBox(plaster, cx, cz, ux, uz, nx, nz, u0 - 0.05, u1 + 0.05, podiumH - 0.14, podiumH, n0 - 0.02, n1 + 0.06, {
    front: PALETTE.plasterSun, left: PALETTE.plasterMid, right: PALETTE.plasterMid, includeBack: false,
  });

  // Top shaft transition cornice collar (white + slate-blue fillet)
  pushBasisBox(plaster, cx, cz, ux, uz, nx, nz, u0 - 0.16, u1 + 0.16, shaftTopY - 0.34, shaftTopY, n0 - 0.12, n1 + 0.16, {
    front: PALETTE.plasterSun, left: PALETTE.plasterMid, right: PALETTE.plasterMid, back: PALETTE.plasterMid, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit,
  });
  pushBasisBox(slateTrim, cx, cz, ux, uz, nx, nz, u0 - 0.12, u1 + 0.12, shaftTopY - 0.44, shaftTopY - 0.34, n0 - 0.08, n1 + 0.12, {
    front: PALETTE.slateFront, left: PALETTE.slateSide, right: PALETTE.slateSide, back: PALETTE.slateSide, bottom: PALETTE.slateDark, includeTop: false,
  });

  // Helper to dress any visible vertical face of the tower with slate-blue pointed-arch niche & stacked windows
  const dressFace = (faceOriginX, faceOriginZ, fux, fuz, fnx, fnz) => {
    const fEdge = { a: [faceOriginX - fux * halfW, faceOriginZ - fuz * halfW], ux: fux, uz: fuz, nx: fnx, nz: fnz };
    const panelArchTop = shaftTopY - 0.72;
    const panelW = width * 0.74;
    const winW = isOuterCorner ? width * 0.46 : width * 0.38;
    const mullions = isOuterCorner ? 2 : 1;

    // Tall outer slate-blue pointed-arch decorative frame spanning podiumH -> panelArchTop
    const { left, right } = pointedArchCurve(panelW / 2, podiumH + 0.08, panelArchTop, 0.78, 5);
    const frameW = isOuterCorner ? 0.24 : 0.20;
    const innerHalf = panelW / 2 - frameW;
    const { left: iL, right: iR } = pointedArchCurve(innerHalf, podiumH + 0.08, panelArchTop - frameW * 1.15, 0.78, 5);
    const oPts = [[-panelW / 2, podiumH + 0.08], ...left, ...right.slice(1), [panelW / 2, podiumH + 0.08]];
    const iPts = [[-innerHalf, podiumH + 0.08], ...iL, ...iR.slice(1), [innerHalf, podiumH + 0.08]];
    const oF = 0.09, fNorm = [fnx, 0, fnz];
    const pAt = (dx, y, o) => edgePt(fEdge, halfW + dx, y, o);
    for (let i = 0; i < iPts.length - 1; i++) {
      const o0 = oPts[i], o1 = oPts[i + 1], i0 = iPts[i], i1 = iPts[i + 1];
      slateTrim.quad(pAt(o0[0], o0[1], oF), pAt(o1[0], o1[1], oF), pAt(i1[0], i1[1], oF), pAt(i0[0], i0[1], oF), fNorm, PALETTE.slateFront);
      const odx = o1[0] - o0[0], ody = o1[1] - o0[1], ol = Math.hypot(odx, ody) || 1;
      slateTrim.quad(pAt(o0[0], o0[1], 0), pAt(o1[0], o1[1], 0), pAt(o1[0], o1[1], oF), pAt(o0[0], o0[1], oF), [fux * (-ody / ol), odx / ol, fuz * (-ody / ol)], PALETTE.slateSide);
      const idx = i1[0] - i0[0], idy = i1[1] - i0[1], il = Math.hypot(idx, idy) || 1;
      slateTrim.quad(pAt(i0[0], i0[1], oF), pAt(i1[0], i1[1], oF), pAt(i1[0], i1[1], 0), pAt(i0[0], i0[1], 0), [fux * (idy / il), -idx / il, fuz * (idy / il)], PALETTE.slateDark);
    }

    // Stacked glazed storeys inside the pointed niche
    const usableH = panelArchTop - podiumH - 1.1;
    if (isOuterCorner) {
      // 2 wide lower storeys + monumental upper pointed-arch glass window
      const hUnit = usableH / 3.2;
      addRectTowerWindow(batches, fEdge, halfW, winW, podiumH + 0.45, podiumH + 0.45 + hUnit * 0.78, 0.01, mullions, PALETTE.glassDeep);
      addRectTowerWindow(batches, fEdge, halfW, winW, podiumH + 0.45 + hUnit * 1.05, podiumH + 0.45 + hUnit * 1.85, 0.01, mullions, PALETTE.glassBright);
      const apexBot = podiumH + 0.45 + hUnit * 2.08;
      addPointedWindowGlass(batches, fEdge, halfW, winW, apexBot, panelArchTop - frameW * 1.45, 0.02, {
        glazeColor: PALETTE.glassBright, frameW: 0.045, mullions, segments: 5,
      });
    } else {
      // 3 stacked rectangular blue windows + tall slender pointed-arch apex window
      const hUnit = usableH / 4.05;
      addRectTowerWindow(batches, fEdge, halfW, winW, podiumH + 0.40, podiumH + 0.40 + hUnit * 0.72, 0.01, 1, PALETTE.glassDeep);
      addRectTowerWindow(batches, fEdge, halfW, winW, podiumH + 0.40 + hUnit * 1.0, podiumH + 0.40 + hUnit * 1.72, 0.01, 1, PALETTE.glassBright);
      addRectTowerWindow(batches, fEdge, halfW, winW, podiumH + 0.40 + hUnit * 2.0, podiumH + 0.40 + hUnit * 2.72, 0.01, 1, PALETTE.glassBright);
      addPointedWindowGlass(batches, fEdge, halfW, winW * 0.96, podiumH + 0.40 + hUnit * 2.95, panelArchTop - frameW * 1.45, 0.02, {
        glazeColor: PALETTE.glassBright, frameW: 0.04, mullions: 1, segments: 5,
      });
    }
  };

  // Front face (+n)
  dressFace(cx, cz, ux, uz, nx, nz);
  // Side faces where exposed toward lawn or wing setback
  const midDepth = (n0 + n1) / 2;
  if (exposeLeftSide) {
    dressFace(cx - ux * halfW + nx * midDepth, cz - uz * halfW + nz * midDepth, -nx, -nz, -ux, -uz);
  }
  if (exposeRightSide) {
    dressFace(cx + ux * halfW + nx * midDepth, cz + uz * halfW + nz * midDepth, nx, nz, ux, uz);
  }

  // Octagonal lantern + banded drum + weathered ribbed dome centered on square shaft
  const centerN = (n0 + n1) / 2;
  buildMinaretCrown(batches, cx + nx * centerN, cz + nz * centerN, shaftTopY, crownTopY - shaftTopY, lanternRadius, {
    ux, uz, nx, nz,
  });
}

/** Projecting Central Pishtaq Portal + Deep Recessed Iwan + Broad Grand White Marble Staircase. */
function buildCentralPishtaqAndStairs(batches, edge, {
  podiumH, pishtaqTopY, innerTowerW, stairColliders, stairObstacles, includeFacadeArches = true,
}) {
  const { plaster, slateTrim, glass, marble, metal, shadowInterior, foliage } = batches;
  const edgeLen = edge.length, dMid = edgeLen / 2;
  const pishtaqW = Math.max(6, edgeLen - innerTowerW * 2);
  const halfP = pishtaqW / 2;

  // 1. Podium plinth under Pishtaq (continuous granite kickplate + crisp white plinth wall flush with stairs)
  pushEdgeBox(batches.marble, edge, 0, edgeLen, 0, 0.36, -0.5, 0.12, {
    front: PALETTE.graniteDark, includeBack: false, includeBottom: false, includeTop: false,
  });
  pushEdgeBox(plaster, edge, dMid - halfP, dMid + halfP, 0.36, podiumH, -0.5, 0.10, {
    front: PALETTE.plasterSun, top: PALETTE.plasterSun, includeBack: false, includeBottom: false,
  });

  // 2. Central Pishtaq Face + Giant Recessed Iwan Arch (3.8 m deep shaded portal chamber!)
  const iwanW = Math.min(7.8, pishtaqW * 0.58);
  const iwanTopY = Math.min(pishtaqTopY - 2.35, podiumH + 10.2);
  const recessD = 3.8;
  if (includeFacadeArches) {
    addPointedArchBay(batches, edge, {
      dCenter: dMid, bayW: pishtaqW, botY: podiumH, panelTopY: pishtaqTopY,
      archW: iwanW, archTopY: iwanTopY, oWall: 0.06, recessDepth: recessD,
      archivoltW: 0.42, archivoltProj: 0.16,
      frameArchColor: PALETTE.slateFront, wallColor: PALETTE.plasterSun,
      sideColor: PALETTE.plasterMid, shadowColor: PALETTE.cavityCeiling,
      springFrac: 0.50, segments: 8, openFloor: true,
    });

    // Outer large rectangular slate-blue Pishtaq border surrounding the iwan arch
    const frameHalfW = Math.min(halfP - 0.85, iwanW * 0.68);
    const frameTopY = Math.min(pishtaqTopY - 1.05, iwanTopY + 1.35);
    const bar = 0.32, proj = 0.14;
    // Left & right vertical bars
    pushEdgeBox(slateTrim, edge, dMid - frameHalfW - bar, dMid - frameHalfW, podiumH, frameTopY, 0.06, 0.06 + proj, {
      front: PALETTE.slateFront, left: PALETTE.slateSide, right: PALETTE.slateDark, includeBack: false, includeBottom: false,
    });
    pushEdgeBox(slateTrim, edge, dMid + frameHalfW, dMid + frameHalfW + bar, podiumH, frameTopY, 0.06, 0.06 + proj, {
      front: PALETTE.slateFront, left: PALETTE.slateDark, right: PALETTE.slateSide, includeBack: false, includeBottom: false,
    });
    // Horizontal lintel bar
    pushEdgeBox(slateTrim, edge, dMid - frameHalfW - bar, dMid + frameHalfW + bar, frameTopY - bar, frameTopY, 0.06, 0.06 + proj, {
      front: PALETTE.slateFront, top: PALETTE.slateSide, bottom: PALETTE.slateDark, includeBack: false,
    });

    // Interior recessed details inside deep iwan chamber (gallery mezzanine beams, dark iron grilles, glass doors)
    const oGallery = 0.06 - recessD * 0.58;
    const oThreshold = 0.06 - recessD * 0.68;
    // Ground-floor dark wrought-iron entrance grille across 3 bays (y = podiumH -> podiumH + 3.1 m)
    const grilleTop = podiumH + 3.15;
    pushEdgeBox(metal, edge, dMid - iwanW * 0.46, dMid + iwanW * 0.46, grilleTop, grilleTop + 0.14, oThreshold - 0.06, oThreshold + 0.06, {
      front: PALETTE.iron, back: PALETTE.iron, top: PALETTE.iron, bottom: PALETTE.iron,
    });
    const postCount = 13;
    for (let i = 0; i < postCount; i++) {
      const dx = -iwanW * 0.44 + (i / (postCount - 1)) * iwanW * 0.88;
      pushEdgeBox(metal, edge, dMid + dx - 0.035, dMid + dx + 0.035, podiumH, grilleTop, oThreshold - 0.03, oThreshold + 0.03, {
        front: PALETTE.iron, back: PALETTE.iron, includeTop: false, includeBottom: false,
      });
    }
    // Upper mezzanine floor gallery beam & parapet railing visible in shadow inside iwan
    const gal1Y = podiumH + 3.45, gal2Y = podiumH + 6.45;
    pushEdgeBox(shadowInterior, edge, dMid - iwanW * 0.48, dMid + iwanW * 0.48, gal1Y, gal1Y + 0.45, 0.06 - recessD, oGallery, {
      front: PALETTE.plasterSoffit, top: PALETTE.cavityFloor, bottom: PALETTE.cavityCeiling, includeBack: false,
    });
    pushEdgeBox(metal, edge, dMid - iwanW * 0.47, dMid + iwanW * 0.47, gal1Y + 1.05, gal1Y + 1.12, oGallery - 0.03, oGallery + 0.03, {
      front: PALETTE.iron, back: PALETTE.iron,
    });
    pushEdgeBox(shadowInterior, edge, dMid - iwanW * 0.46, dMid + iwanW * 0.46, gal2Y, gal2Y + 0.40, 0.06 - recessD, oGallery - 0.25, {
      front: PALETTE.plasterSoffit, bottom: PALETTE.cavityCeiling, includeBack: false,
    });
    // Subtle vertical interior columns & shadowed ground doorway inside deep vestibule
    for (const dx of [-iwanW * 0.16, iwanW * 0.16]) {
      pushEdgeBox(shadowInterior, edge, dMid + dx - 0.18, dMid + dx + 0.18, podiumH, iwanTopY - 0.8, 0.06 - recessD, 0.06 - recessD + 0.45, {
        front: PALETTE.plasterSoffit, left: PALETTE.cavityBack, right: PALETTE.cavityBack, includeBack: false, includeTop: false, includeBottom: false,
      });
    }
    pushEdgeBox(glass, edge, dMid - iwanW * 0.34, dMid + iwanW * 0.34, podiumH + 0.08, podiumH + 3.05, 0.06 - recessD + 0.05, 0.06 - recessD + 0.08, {
      front: 0x1a2630, includeBack: false, includeTop: false, includeBottom: false,
    });
  } else {
    pushEdgeBox(plaster, edge, dMid - halfP, dMid + halfP, podiumH, pishtaqTopY, -0.5, 0.06, {
      front: PALETTE.plasterSun, top: PALETTE.plasterSun, includeBack: false, includeBottom: false,
    });
  }

  // 3. Pishtaq Rooftop Stepped Cornice + Slate Trim Strip + Crescent Spire
  pushEdgeBox(slateTrim, edge, dMid - halfP - 0.08, dMid + halfP + 0.08, pishtaqTopY - 0.34, pishtaqTopY - 0.16, -0.6, 0.28, {
    front: PALETTE.slateFront, bottom: PALETTE.slateDark, includeBack: false,
  });
  pushEdgeBox(plaster, edge, dMid - halfP - 0.12, dMid + halfP + 0.12, pishtaqTopY - 0.16, pishtaqTopY + 0.08, -0.8, 0.34, {
    front: PALETTE.plasterSun, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit,
  });
  const spirePos = edgePt(edge, dMid, pishtaqTopY + 0.08, 0.05);
  addCrescentSpire(metal, spirePos[0], spirePos[2], pishtaqTopY + 0.08, pishtaqTopY + 1.35, 1.0, PALETTE.finialDark, PALETTE.iron);

  // 4. Grand White Marble Staircase + 4 Brushed-Steel Handrails + Flanking Masonry Planter Wings
  const topPorchO = 1.65;
  const stairRunO = 7.75; // total stairs outward: o = 1.65 -> 9.40
  const stairEndO = topPorchO + stairRunO;
  const stepCount = 15;
  const topHalfW = Math.min(halfP + 0.55, 7.15);
  const botHalfW = Math.min(edgeLen * 0.48, topHalfW + 2.35);

  // Solid podium porch deck & front apron base
  pushEdgeBox(marble, edge, dMid - topHalfW, dMid + topHalfW, podiumH - 0.14, podiumH, 0.02, topPorchO, {
    front: PALETTE.marbleRiser, left: PALETTE.marbleCheek, right: PALETTE.marbleCheek, top: PALETTE.marbleTread, bottom: PALETTE.plasterSoffit, includeBack: false,
  });
  pushEdgeBox(plaster, edge, dMid - topHalfW + 0.15, dMid + topHalfW - 0.15, 0, podiumH - 0.14, 0.02, topPorchO - 0.06, {
    front: PALETTE.plasterMid, left: PALETTE.plasterMid, right: PALETTE.plasterMid, includeBack: false, includeBottom: false, includeTop: false,
  });

  // 15 wide marble steps flaring gracefully down to lawn
  for (let s = 0; s < stepCount; s++) {
    const f0 = s / stepCount, f1 = (s + 1) / stepCount;
    const stepTop = podiumH * (1 - f0);
    const stepNextTop = podiumH * (1 - f1);
    const stepO0 = topPorchO + f0 * stairRunO;
    const stepO1 = topPorchO + f1 * stairRunO;
    const stepHalfW = topHalfW + (botHalfW - topHalfW) * f1;
    // Concrete structural backing under step (keeps zero gaps underneath)
    pushEdgeBox(marble, edge, dMid - stepHalfW, dMid + stepHalfW, 0, stepTop - 0.04, stepO0, stepO1, {
      front: PALETTE.marbleRiser, left: PALETTE.marbleCheek, right: PALETTE.marbleCheek, top: PALETTE.marbleTread, includeBack: false, includeBottom: false,
    });
    // Projecting bullnose marble tread lip
    pushEdgeBox(marble, edge, dMid - stepHalfW - 0.06, dMid + stepHalfW + 0.06, Math.max(0.02, stepTop - 0.05), stepTop + 0.005, stepO0 - 0.02, stepO1 + 0.05, {
      front: PALETTE.marbleTread, left: PALETTE.marbleCheek, right: PALETTE.marbleCheek, top: PALETTE.marbleTread, bottom: PALETTE.marbleRiser, includeBack: false,
    });
    void stepNextTop;
  }

  // Left & right flanking planter boxes (matching the square white/dark-granite planters beside the stairs in reference photo)
  const planterW = 2.35;
  const planterO0 = stairEndO - 4.15;
  const planterO1 = stairEndO + 0.45;
  const planterTop = 1.48;
  for (const side of [-1, 1]) {
    const pD0 = side < 0 ? dMid - botHalfW - planterW : dMid + botHalfW;
    const pD1 = side < 0 ? dMid - botHalfW : dMid + botHalfW + planterW;
    // Granite kickplate base
    pushEdgeBox(marble, edge, pD0 - 0.04, pD1 + 0.04, 0, 0.35, planterO0 - 0.04, planterO1 + 0.04, {
      front: PALETTE.graniteDark, back: PALETTE.graniteDark, left: PALETTE.graniteDark, right: PALETTE.graniteDark, includeTop: false, includeBottom: false,
    });
    // White plastered masonry box
    pushEdgeBox(plaster, edge, pD0, pD1, 0.35, planterTop - 0.12, planterO0, planterO1, {
      front: PALETTE.plasterSun, back: PALETTE.plasterMid, left: PALETTE.plasterMid, right: PALETTE.plasterMid, top: PALETTE.plasterSun, includeBottom: false,
    });
    // Projecting marble/slate coping lip
    pushEdgeBox(marble, edge, pD0 - 0.08, pD1 + 0.08, planterTop - 0.12, planterTop, planterO0 - 0.08, planterO1 + 0.08, {
      front: PALETTE.marbleTread, back: PALETTE.marbleCheek, left: PALETTE.marbleCheek, right: PALETTE.marbleCheek, top: PALETTE.marbleTread, bottom: PALETTE.plasterSoffit,
    });
    // Subtle dark soil + trimmed low green shrubs inside top of planter
    pushEdgeBox(foliage, edge, pD0 + 0.16, pD1 - 0.16, planterTop - 0.02, planterTop + 0.24, planterO0 + 0.18, planterO1 - 0.18, {
      front: PALETTE.shrubDark, back: PALETTE.shrubDark, left: PALETTE.shrubDark, right: PALETTE.shrubDark, top: PALETTE.shrubLight, includeBottom: false,
    });
    // Solid sloped triangular/stepped parapet shoulder connecting planter back to main facade podium behind stairs
    pushEdgeBox(plaster, edge, pD0 + 0.08, pD1 - 0.08, 0.35, podiumH - 0.10, 0.05, planterO0 + 0.04, {
      front: PALETTE.plasterMid, left: PALETTE.plasterMid, right: PALETTE.plasterMid, top: PALETTE.plasterSun, includeBack: false, includeBottom: false,
    });
    pushEdgeBox(marble, edge, pD0 + 0.04, pD1 - 0.04, 0, 0.35, 0.05, planterO0 + 0.04, {
      front: PALETTE.graniteDark, left: PALETTE.graniteDark, right: PALETTE.graniteDark, includeBack: false, includeTop: false, includeBottom: false,
    });
  }

  // 4 Brushed Stainless-Steel Handrail Balustrades down the stairs (center narrow bay + outer bays like photo)
  const railOffsets = [-topHalfW * 0.64, -topHalfW * 0.22, topHalfW * 0.22, topHalfW * 0.64];
  const railHeight = 0.92;
  for (const rOff of railOffsets) {
    const postStations = [0, 0.34, 0.68, 1.0];
    for (const f of postStations) {
      const sy = podiumH * (1 - f);
      const so = topPorchO + f * stairRunO;
      const postPos = edgePt(edge, dMid + rOff, sy + railHeight / 2, so);
      metal.addGeometry(
        new THREE.CylinderGeometry(0.024, 0.026, railHeight, 6).translate(postPos[0], postPos[1], postPos[2]),
        PALETTE.steel
      );
    }
    const pStart = new THREE.Vector3(...edgePt(edge, dMid + rOff, podiumH + railHeight, topPorchO));
    const pEnd = new THREE.Vector3(...edgePt(edge, dMid + rOff, railHeight, stairEndO));
    const dir = pEnd.clone().sub(pStart);
    const len = dir.length();
    const mid = pStart.clone().add(pEnd).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    for (const dy of [0, -0.34]) {
      const bar = new THREE.CylinderGeometry(0.028, 0.028, len + 0.06, 6);
      bar.applyQuaternion(quat);
      bar.translate(mid.x, mid.y + dy, mid.z);
      metal.addGeometry(bar, PALETTE.steel);
    }
  }

  // Walkable Staircase Collider + Planter Colliders (attached to scenery.collisionGroup so world.collisionGroup stays intact!)
  const makeColliderMat = () => new THREE.MeshBasicMaterial();
  const cMat = makeColliderMat();
  const midStair = edgePt(edge, dMid, podiumH / 2 - 0.14, (topPorchO + stairEndO) / 2);
  const rampSlope = Math.atan2(podiumH, stairRunO);
  const rampLen = Math.hypot(stairRunO, podiumH);
  const rampGeo = new THREE.BoxGeometry(botHalfW * 2, 0.28, rampLen + 0.3);
  const rampMesh = new THREE.Mesh(rampGeo, cMat);
  rampMesh.name = 'central-mosque-staircase-ramp';
  const basisMat = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(edge.ux, 0, edge.uz),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-edge.nx, 0, -edge.nz)
  );
  rampMesh.quaternion.setFromRotationMatrix(basisMat);
  rampMesh.rotateX(-rampSlope);
  rampMesh.position.set(midStair[0], midStair[1], midStair[2]);
  stairColliders.push(rampMesh);

  // Top landing collider
  const topPos = edgePt(edge, dMid, podiumH - 0.15, topPorchO / 2);
  const topGeo = new THREE.BoxGeometry(topHalfW * 2, 0.30, topPorchO + 0.1);
  const topMesh = new THREE.Mesh(topGeo, cMat);
  topMesh.name = 'central-mosque-staircase-landing';
  topMesh.quaternion.setFromRotationMatrix(basisMat);
  topMesh.position.set(topPos[0], topPos[1], topPos[2]);
  stairColliders.push(topMesh);

  // Left & Right planter wing colliders + AI obstacle footprints
  for (const side of [-1, 1]) {
    const pCenterD = side < 0 ? dMid - botHalfW - planterW / 2 : dMid + botHalfW + planterW / 2;
    const pCenterO = (planterO0 + planterO1) / 2;
    const pCenter = edgePt(edge, pCenterD, planterTop / 2, pCenterO);
    const pMesh = new THREE.Mesh(new THREE.BoxGeometry(planterW + 0.16, planterTop + 0.3, planterO1 - planterO0 + 0.16), cMat);
    pMesh.name = `central-mosque-planter-${side < 0 ? 'north' : 'south'}`;
    pMesh.quaternion.setFromRotationMatrix(basisMat);
    pMesh.position.set(pCenter[0], pCenter[1], pCenter[2]);
    stairColliders.push(pMesh);
  }

  // Register full staircase footprint polygon so AI pedestrians/vans route around planters & stairs
  const stairOuterRing = [
    edgePt(edge, dMid - botHalfW - planterW, 0, 0),
    edgePt(edge, dMid + botHalfW + planterW, 0, 0),
    edgePt(edge, dMid + botHalfW + planterW, 0, planterO1 + 0.4),
    edgePt(edge, dMid - botHalfW - planterW, 0, planterO1 + 0.4),
  ].map(p => [p[0], p[2]]);
  stairOuterRing.push([...stairOuterRing[0]]);
  if (ringArea(stairOuterRing) < 0) stairOuterRing.reverse();
  const minX = Math.min(...stairOuterRing.map(p => p[0])), maxX = Math.max(...stairOuterRing.map(p => p[0]));
  const minZ = Math.min(...stairOuterRing.map(p => p[1])), maxZ = Math.max(...stairOuterRing.map(p => p[1]));
  stairObstacles.push({
    id: 'central-mosque-grand-staircase',
    kind: 'landmark-staircase',
    polygon: stairOuterRing,
    minX, maxX, minZ, maxZ,
  });
}

/** Recessed Double-Arch Wing Loggia matching North-East & South-East wings of reference photo. */
function buildWingLoggia(batches, edge, spanStart, spanEnd, {
  podiumH, wingTopY, includeFacadeArches = true,
}) {
  const { plaster, slateTrim } = batches;
  const spanLen = spanEnd - spanStart;
  if (spanLen < 4) return;

  // Raised podium base (granite kickplate + clean white masonry + projecting podium terrace lip)
  pushEdgeBox(batches.marble, edge, spanStart, spanEnd, 0, 0.36, -0.5, 0.08, {
    front: PALETTE.graniteDark, includeBack: false, includeBottom: false, includeTop: false,
  });
  pushEdgeBox(plaster, edge, spanStart, spanEnd, 0.36, podiumH - 0.12, -0.5, 0.06, {
    front: PALETTE.plasterSun, includeBack: false, includeBottom: false,
  });
  pushEdgeBox(plaster, edge, spanStart, spanEnd, podiumH - 0.12, podiumH, -0.5, 0.16, {
    front: PALETTE.plasterSun, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit, includeBack: false,
  });

  if (!includeFacadeArches) {
    pushEdgeBox(plaster, edge, spanStart, spanEnd, podiumH, wingTopY, -0.5, 0.02, {
      front: PALETTE.plasterSun, includeBack: false, includeBottom: false,
    });
    return;
  }

  // Two monumental full-height deep recessed pointed-arch loggia bays along the wing
  const bays = 2;
  const bayW = spanLen / bays;
  const archW = bayW * 0.80;
  const archTopY = wingTopY - 0.92;
  const recessD = 2.45;
  for (let b = 0; b < bays; b++) {
    const dCenter = spanStart + (b + 0.5) * bayW;
    addPointedArchBay(batches, edge, {
      dCenter, bayW, botY: podiumH, panelTopY: wingTopY,
      archW, archTopY, oWall: 0.02, recessDepth: recessD,
      archivoltW: 0.32, archivoltProj: 0.13,
      frameArchColor: PALETTE.slateFront, wallColor: PALETTE.plasterSun,
      sideColor: PALETTE.plasterMid, shadowColor: PALETTE.cavityCeiling,
      springFrac: 0.56, segments: 6, openFloor: true,
    });

    // Two tall vertical white concrete fin-columns inside each giant arch creating 3 dark vertical slots
    const halfArch = Math.min(bayW / 2 - 0.08, archW / 2);
    const finOffsets = [-archW * 0.17, archW * 0.17];
    const finHalfW = Math.min(0.22, archW * 0.032);
    for (const fOff of finOffsets) {
      const topH = archHeightAtOffset(Math.abs(fOff) + finHalfW, halfArch, podiumH, archTopY, 0.56);
      pushEdgeBox(plaster, edge, dCenter + fOff - finHalfW, dCenter + fOff + finHalfW, podiumH, topH, 0.02 - recessD + 0.10, -0.08, {
        front: PALETTE.plasterSun, left: PALETTE.plasterMid, right: PALETTE.plasterMid, includeBack: false, includeTop: false, includeBottom: false,
      });
    }

    // Recessed interior multi-storey slabs & dark glazing deep inside the 3 loggia slots
    const loggiaSpan = wingTopY - podiumH;
    for (const floorFrac of [0.33, 0.66]) {
      const slabY = podiumH + loggiaSpan * floorFrac;
      const halfSpanAtY = halfArch * (slabY <= podiumH + (archTopY - podiumH) * 0.56 ? 1 : 0.72);
      pushEdgeBox(plaster, edge, dCenter - halfSpanAtY, dCenter + halfSpanAtY, slabY - 0.16, slabY + 0.16, 0.02 - recessD + 0.06, -1.15, {
        front: PALETTE.plasterShade, top: PALETTE.cavityFloor, bottom: PALETTE.cavityCeiling, includeBack: false,
      });
    }
    addPointedWindowGlass(batches, edge, dCenter, archW * 0.90, podiumH + 0.1, archTopY - 0.35, 0.02 - recessD + 0.09, {
      glazeColor: 0x1b2b36, frameW: 0.045, mullions: 2, segments: 4,
    });
  }

  // Crisp vertical slate-blue pier pilasters between/flanking bays + wing roofline cornice
  for (let b = 0; b <= bays; b++) {
    const pd = spanStart + b * bayW;
    const clampedD = Math.max(spanStart + 0.18, Math.min(spanEnd - 0.18, pd));
    pushEdgeBox(slateTrim, edge, clampedD - 0.12, clampedD + 0.12, podiumH, wingTopY - 0.38, 0.02, 0.14, {
      front: PALETTE.slateFront, left: PALETTE.slateSide, right: PALETTE.slateSide, includeBack: false, includeBottom: false,
    });
  }
  pushEdgeBox(slateTrim, edge, spanStart, spanEnd, wingTopY - 0.38, wingTopY - 0.22, -0.4, 0.22, {
    front: PALETTE.slateFront, bottom: PALETTE.slateDark, includeBack: false,
  });
  pushEdgeBox(plaster, edge, spanStart, spanEnd, wingTopY - 0.22, wingTopY + 0.14, -0.5, 0.28, {
    front: PALETTE.plasterSun, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit, includeBack: false,
  });
}

/** Side, shoulder-return & Qibla rear elevations harmonized in white stucco + slate-blue pointed arcades. */
function buildStandardMosqueWall(batches, edge, {
  podiumH, roofY, includeFacadeArches = true, trimStart = 0, trimEnd = 0,
}) {
  const { plaster, slateTrim } = batches;
  const startD = Math.max(0, trimStart);
  const endD = Math.max(startD, edge.length - Math.max(0, trimEnd));
  const len = endD - startD;
  if (len < 0.25) return;

  // Ground granite plinth + podium masonry
  pushEdgeBox(batches.marble, edge, startD, endD, 0, 0.36, -0.4, 0.07, {
    front: PALETTE.graniteDark, includeBack: false, includeBottom: false, includeTop: false,
  });
  pushEdgeBox(plaster, edge, startD, endD, 0.36, podiumH, -0.4, 0.06, {
    front: PALETTE.plasterMid, top: PALETTE.plasterSun, includeBack: false, includeBottom: false,
  });

  if (!includeFacadeArches || len < 4.0) {
    pushEdgeBox(plaster, edge, startD, endD, podiumH, roofY, -0.4, 0.04, {
      front: PALETTE.plasterMid, includeBack: false, includeBottom: false,
    });
  } else {
    const bays = Math.max(1, Math.floor((len - 0.8) / 5.2));
    const margin = Math.min(1.4, len * 0.08);
    const activeW = len - margin * 2;
    const bayW = activeW / bays;
    if (margin > 0.02) {
      pushEdgeBox(plaster, edge, startD, startD + margin, podiumH, roofY, -0.4, 0.04, {
        front: PALETTE.plasterMid, includeBack: false, includeBottom: false,
      });
      pushEdgeBox(plaster, edge, endD - margin, endD, podiumH, roofY, -0.4, 0.04, {
        front: PALETTE.plasterMid, includeBack: false, includeBottom: false,
      });
    }
    const archW = Math.min(3.2, bayW * 0.62);
    const floor1Top = podiumH + (roofY - podiumH) * 0.45;
    const floor2Bot = floor1Top + 0.55;
    const floor2Top = roofY - 1.0;
    for (let b = 0; b < bays; b++) {
      const dc = startD + margin + (b + 0.5) * bayW;
      // Clean solid wall around upper pointed-arch + lower recessed window bay
      addPointedArchBay(batches, edge, {
        dCenter: dc, bayW, botY: floor2Bot, panelTopY: roofY,
        archW, archTopY: floor2Top, oWall: 0.04, recessDepth: 0.32,
        archivoltW: 0.20, archivoltProj: 0.09,
        frameArchColor: PALETTE.slateFront, wallColor: PALETTE.plasterMid,
        sideColor: PALETTE.plasterShade, shadowColor: PALETTE.cavityCeiling,
        segments: 4, openFloor: false,
      });
      addPointedWindowGlass(batches, edge, dc, archW * 0.94, floor2Bot + 0.06, floor2Top - 0.14, -0.22, {
        glazeColor: PALETTE.glassBright, frameW: 0.038, mullions: 1, segments: 4,
      });
      // Lower storey wall + framed rectangular window
      const halfBay = bayW / 2, halfWin = archW * 0.46;
      const pt = (dx, y, o) => edgePt(edge, dc + dx, y, o);
      const nOut = [edge.nx, 0, edge.nz];
      if (halfBay > halfWin) {
        plaster.quad(pt(-halfBay, podiumH, 0.04), pt(-halfWin, podiumH, 0.04), pt(-halfWin, floor2Bot, 0.04), pt(-halfBay, floor2Bot, 0.04), nOut, PALETTE.plasterMid);
        plaster.quad(pt(halfWin, podiumH, 0.04), pt(halfBay, podiumH, 0.04), pt(halfBay, floor2Bot, 0.04), pt(halfWin, floor2Bot, 0.04), nOut, PALETTE.plasterMid);
      }
      plaster.quad(pt(-halfWin, podiumH, 0.04), pt(halfWin, podiumH, 0.04), pt(halfWin, podiumH + 0.45, 0.04), pt(-halfWin, podiumH + 0.45, 0.04), nOut, PALETTE.plasterMid);
      plaster.quad(pt(-halfWin, floor1Top, 0.04), pt(halfWin, floor1Top, 0.04), pt(halfWin, floor2Bot, 0.04), pt(-halfWin, floor2Bot, 0.04), nOut, PALETTE.plasterMid);
      addRectTowerWindow(batches, edge, dc, archW * 0.92, podiumH + 0.45, floor1Top, 0.04, 1, PALETTE.glassDeep);
      // Vertical slate-blue pier strip between bays
      pushEdgeBox(slateTrim, edge, dc - halfBay - 0.08, dc - halfBay + 0.08, podiumH, roofY - 0.35, 0.04, 0.11, {
        front: PALETTE.slateFront, left: PALETTE.slateSide, right: PALETTE.slateSide, includeBack: false, includeBottom: false,
      });
    }
  }

  // Rooftop cornice + parapet along exposed span
  pushEdgeBox(slateTrim, edge, startD, endD, roofY - 0.35, roofY - 0.20, -0.35, 0.20, {
    front: PALETTE.slateFront, bottom: PALETTE.slateDark, includeBack: false,
  });
  pushEdgeBox(plaster, edge, startD - 0.04, endD + 0.04, roofY - 0.20, roofY + 0.32, -0.45, 0.26, {
    front: PALETTE.plasterMid, back: PALETTE.plasterShade, top: PALETTE.plasterSun, bottom: PALETTE.plasterSoffit,
  });
}

/** Identify East-facing Central Portal, North Wing & South Wing edges from polygon geometry. */
function analyzeFrontElevation(polygon) {
  const outer = wallEdges(polygon).filter(e => !e.ringIndex);
  const eastCandidates = outer.filter(e => e.nx > 0.7 && e.length > 8);
  if (eastCandidates.length < 3) return null;
  const eastSorted = [...eastCandidates].sort((a, b) => {
    const ma = a.at(a.length / 2, 0, 0), mb = b.at(b.length / 2, 0, 0);
    return mb[0] - ma[0];
  });
  const portalEdge = eastSorted[0];
  const portalZ = portalEdge.at(portalEdge.length / 2, 0, 0)[2];
  const northWing = eastSorted.slice(1).find(e => e.at(e.length / 2, 0, 0)[2] < portalZ);
  const southWing = eastSorted.slice(1).find(e => e.at(e.length / 2, 0, 0)[2] > portalZ);
  if (!portalEdge || !northWing || !southWing) return null;
  return { outer, portalEdge, northWing, southWing };
}

/**
 * Photo-accurate 3D Central Mosque model anchored to OSM way/1317423259.
 * Replaces the raw OSM visual extrusion (hidden via `visual: false` in buildWorld.js)
 * while preserving the caller's exact Phase 1 building collision triangles and adding
 * walkable grand staircase colliders via `collisionGroup`.
 */
export function buildCentralMosque(building, options = {}) {
  if (String(building?.id) !== CENTRAL_MOSQUE_ID || (building.osmType && building.osmType !== 'way')) {
    throw new TypeError('Central Mosque model requires OSM way 1317423259');
  }
  const polygon = building.polygons?.[0];
  if (building.polygons?.length !== 1 || !polygon?.[0]?.length || polygon.some(ring =>
    ring.length < 4 || ring.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) ||
    ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1])) {
    throw new TypeError('Central Mosque requires one finite closed mapped polygon');
  }
  const baseHeight = options.baseHeight ?? building.height ?? 9.6;
  const mainDomeTopMeters = options.mainDomeTopMeters ?? 27.4;
  if (!Number.isFinite(baseHeight) || baseHeight < 3 || !Number.isFinite(mainDomeTopMeters) ||
    mainDomeTopMeters <= baseHeight + 4 || mainDomeTopMeters > 100) {
    throw new RangeError('Mosque roof and provisional ground-to-finial height must leave room for the dome');
  }
  const points = candidates(polygon).sort((a, b) => b.room - a.room);
  if (!points.length || points[0].room < 3) throw new RangeError('Mosque footprint has no usable dome placement');
  const front = analyzeFrontElevation(polygon);
  const portalAxisCenter = front ? front.portalEdge.at(front.portalEdge.length / 2, 0, -36.5) : null;
  const symmetricCandidate = portalAxisCenter && clearance([portalAxisCenter[0], portalAxisCenter[2]], polygon) >= 12
    ? [portalAxisCenter[0], portalAxisCenter[2]]
    : points[0].center;
  const requested = options.mainDomeCenter;
  const mainCenter = requested ? [...requested] : [...symmetricCandidate];
  if (mainCenter.length !== 2 || !mainCenter.every(Number.isFinite) || clearance(mainCenter, polygon) < 3) {
    throw new RangeError('Main dome center must be safely inside the mapped footprint');
  }

  const roofY = options.baseHeight ?? 12.2;
  const podiumH = 2.45;
  const pishtaqTopY = Math.min(mainDomeTopMeters - 4.0, Math.max(roofY + 3.2, roofY * 1.28));
  const includeFacadeArches = options.includeFacadeArches !== false;

  const batches = {
    plaster: new MeshBatcher(),
    slateTrim: new MeshBatcher(),
    weatheredDome: new MeshBatcher(),
    glass: new MeshBatcher(),
    marble: new MeshBatcher(),
    metal: new MeshBatcher(),
    shadowInterior: new MeshBatcher(),
    foliage: new MeshBatcher(),
  };

  // 1. Flat roof slab sealing entire polygon footprint cleanly at roofY
  const roofShape = new THREE.Shape(polygon[0].map(([x, z]) => new THREE.Vector2(x, -z)));
  for (const hole of polygon.slice(1)) {
    roofShape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
  }
  const roofExtrude = new THREE.ExtrudeGeometry(roofShape, { depth: 0.42, bevelEnabled: false });
  roofExtrude.rotateX(-Math.PI / 2);
  roofExtrude.translate(0, roofY - 0.42, 0);
  batches.plaster.addGeometry(roofExtrude, PALETTE.plasterMid);

  // 2. Front Elevation (Central Pishtaq + 4 Minaret Towers + Wing Loggias + Grand Staircase) & Perimeter Walls
  const stairColliders = [];
  const stairObstacles = [];
  let minaretsPlaced = 0;

  if (front) {
    const { outer, portalEdge, northWing, southWing } = front;
    const innerTowerW = 3.35, innerTowerD = 3.35, innerProj = 0.55;
    const outerTowerW = 4.60, outerTowerD = 4.60, outerProj = 0.65;
    const innerShaftTop = Math.min(mainDomeTopMeters - 3.0, pishtaqTopY + 0.45);
    const innerCrownTop = Math.min(mainDomeTopMeters - 0.8, Math.max(innerShaftTop + 5.2, 24.2));
    const outerShaftTop = Math.min(mainDomeTopMeters - 3.5, roofY + 1.15);
    const outerCrownTop = Math.min(mainDomeTopMeters - 1.2, Math.max(outerShaftTop + 6.0, 22.8));

    // Inner Portal Towers flanking Edge 5 (projecting slightly past lateral shoulders so return walls butt cleanly)
    const northInnerCenter = edgePt(portalEdge, innerTowerW / 2 - 0.08, 0, innerProj);
    buildMinaretTower(batches, [northInnerCenter[0], northInnerCenter[2]], {
      ux: portalEdge.ux, uz: portalEdge.uz, nx: portalEdge.nx, nz: portalEdge.nz,
      width: innerTowerW, depth: innerTowerD, podiumH, shaftTopY: innerShaftTop,
      crownTopY: innerCrownTop, lanternRadius: 1.54, isOuterCorner: false,
      exposeLeftSide: true, exposeRightSide: false,
    });
    const southInnerCenter = edgePt(portalEdge, portalEdge.length - innerTowerW / 2 + 0.08, 0, innerProj);
    buildMinaretTower(batches, [southInnerCenter[0], southInnerCenter[2]], {
      ux: portalEdge.ux, uz: portalEdge.uz, nx: portalEdge.nx, nz: portalEdge.nz,
      width: innerTowerW, depth: innerTowerD, podiumH, shaftTopY: innerShaftTop,
      crownTopY: innerCrownTop, lanternRadius: 1.54, isOuterCorner: false,
      exposeLeftSide: false, exposeRightSide: true,
    });
    minaretsPlaced += 2;

    // Outer Corner Towers at far North end of Edge 3 and far South end of Edge 7
    const northAtStart = northWing.a[1] < northWing.b[1];
    const outerNorthD = northAtStart ? outerTowerW / 2 - 0.16 : northWing.length - outerTowerW / 2 + 0.16;
    const outerNorthCorner = northAtStart ? northWing.a : northWing.b;
    const outerNorthPt = edgePt(northWing, outerNorthD, 0, outerProj);
    buildMinaretTower(batches, [outerNorthPt[0], outerNorthPt[2]], {
      ux: northWing.ux, uz: northWing.uz, nx: northWing.nx, nz: northWing.nz,
      width: outerTowerW, depth: outerTowerD, podiumH, shaftTopY: outerShaftTop,
      crownTopY: outerCrownTop, lanternRadius: 2.04, isOuterCorner: true,
      exposeLeftSide: northAtStart, exposeRightSide: !northAtStart,
    });

    const southAtEnd = southWing.b[1] > southWing.a[1];
    const outerSouthD = southAtEnd ? southWing.length - outerTowerW / 2 + 0.16 : outerTowerW / 2 - 0.16;
    const outerSouthCorner = southAtEnd ? southWing.b : southWing.a;
    const outerSouthPt = edgePt(southWing, outerSouthD, 0, outerProj);
    buildMinaretTower(batches, [outerSouthPt[0], outerSouthPt[2]], {
      ux: southWing.ux, uz: southWing.uz, nx: southWing.nx, nz: southWing.nz,
      width: outerTowerW, depth: outerTowerD, podiumH, shaftTopY: outerShaftTop,
      crownTopY: outerCrownTop, lanternRadius: 2.04, isOuterCorner: true,
      exposeLeftSide: !southAtEnd, exposeRightSide: southAtEnd,
    });
    minaretsPlaced += 2;

    // Central Pishtaq + Deep Iwan + Grand Staircase
    buildCentralPishtaqAndStairs(batches, portalEdge, {
      podiumH, pishtaqTopY, innerTowerW, stairColliders, stairObstacles, includeFacadeArches,
    });

    // Wing Loggias between Outer Corner Towers and Portal Return Shoulders
    const nwSpan0 = northAtStart ? outerTowerW - 0.16 : 0;
    const nwSpan1 = northAtStart ? northWing.length : northWing.length - outerTowerW + 0.16;
    buildWingLoggia(batches, northWing, nwSpan0, nwSpan1, { podiumH, wingTopY: roofY, includeFacadeArches });

    const swSpan0 = southAtEnd ? 0 : outerTowerW - 0.16;
    const swSpan1 = southAtEnd ? southWing.length - outerTowerW + 0.16 : southWing.length;
    buildWingLoggia(batches, southWing, swSpan0, swSpan1, { podiumH, wingTopY: roofY, includeFacadeArches });

    // Side, return, and West Qibla walls — trimmed cleanly where they meet tower bastions
    const nearPt = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.2;
    const towerTrims = [
      { corner: outerNorthCorner, trim: outerTowerD - outerProj },
      { corner: outerSouthCorner, trim: outerTowerD - outerProj },
      { corner: portalEdge.a, trim: innerTowerD - innerProj },
      { corner: portalEdge.b, trim: innerTowerD - innerProj },
    ];
    for (const edge of outer) {
      if (edge === portalEdge || edge === northWing || edge === southWing) continue;
      let trimStart = 0, trimEnd = 0;
      for (const { corner, trim } of towerTrims) {
        if (nearPt(edge.a, corner)) trimStart = Math.max(trimStart, trim);
        if (nearPt(edge.b, corner)) trimEnd = Math.max(trimEnd, trim);
      }
      buildStandardMosqueWall(batches, edge, { podiumH, roofY, includeFacadeArches, trimStart, trimEnd });
    }
  } else {
    for (const edge of wallEdges(polygon).filter(e => !e.ringIndex)) {
      buildStandardMosqueWall(batches, edge, { podiumH, roofY, includeFacadeArches });
    }
  }

  // 3. Harmonized Main Rear Prayer-Hall Dome (above West prayer hall, matching tests & 360° silhouette)
  const components = [];
  const [mx, mz] = mainCenter;
  const mainRadius = Math.min(8.6, clearance(mainCenter, polygon) * 0.52);
  const remaining = mainDomeTopMeters - roofY;
  const mainDrumH = Math.min(4.0, Math.max(1.2, remaining * 0.27));
  const collarH = Math.min(0.45, Math.max(0.18, remaining * 0.038));
  const mainFinialH = Math.min(1.45, Math.max(0.65, remaining * 0.092));
  const mainRise = Math.max(1.2, remaining - mainDrumH - collarH - mainFinialH);

  // Clean octagonal white & slate-trimmed clerestory drum
  const plinthH = mainDrumH * 0.16;
  const corniceH = Math.min(0.22, mainDrumH * 0.08);
  batches.plaster.addGeometry(
    new THREE.CylinderGeometry(mainRadius * 1.05, mainRadius * 1.07, plinthH, 8).translate(mx, roofY + plinthH / 2, mz),
    PALETTE.plasterMid
  );
  batches.plaster.addGeometry(
    new THREE.CylinderGeometry(mainRadius * 0.99, mainRadius * 0.99, mainDrumH - plinthH - corniceH, 8, 1, true)
      .translate(mx, roofY + plinthH + (mainDrumH - plinthH - corniceH) / 2, mz),
    PALETTE.plasterSun
  );
  batches.plaster.addGeometry(
    new THREE.CylinderGeometry(mainRadius * 1.07, mainRadius * 1.03, corniceH, 8)
      .translate(mx, roofY + mainDrumH - corniceH / 2, mz),
    PALETTE.plasterSun
  );
  batches.slateTrim.addGeometry(
    new THREE.CylinderGeometry(mainRadius * 1.08, mainRadius * 1.06, 0.14, 8).translate(mx, roofY + mainDrumH - 0.12, mz),
    PALETTE.slateFront
  );

  // Clerestory arched windows on all 8 octagonal faces of main drum
  const drumFaceR = mainRadius * 0.99 * Math.cos(Math.PI / 8);
  const winW = mainRadius * 0.42, winH = (mainDrumH - plinthH - corniceH) * 0.72;
  const winY = roofY + plinthH + (mainDrumH - plinthH - corniceH) * 0.12;
  for (let i = 0; i < 8; i++) {
    const angle = (i + 0.5) * (Math.PI / 4);
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const fEdge = { a: [mx + sin * drumFaceR - cos * (winW / 2), mz + cos * drumFaceR + sin * (winW / 2)], ux: cos, uz: -sin, nx: sin, nz: cos };
    addPointedWindowGlass(batches, fEdge, winW / 2, winW * 0.85, winY, winY + winH, 0.03, {
      glazeColor: PALETTE.glassBright, frameW: 0.04, mullions: 1, segments: 3,
    });
  }

  // Banded stone drum collar + weathered olive-moss main ribbed dome + gilded bronze-gold spire
  batches.weatheredDome.addGeometry(
    new THREE.CylinderGeometry(mainRadius * 0.95, mainRadius * 0.985, collarH, 20).translate(mx, roofY + mainDrumH + collarH / 2, mz),
    PALETTE.domeCollar
  );
  const mainDomeBaseY = roofY + mainDrumH + collarH;
  const mainProfile = minaretDomeProfile(mainRadius, mainRise, 14);
  batches.weatheredDome.addGeometry(
    new THREE.LatheGeometry(mainProfile, 24).translate(mx, mainDomeBaseY, mz),
    PALETTE.domeShell
  );
  addDomeRibs(batches.weatheredDome, mainProfile, mx, mz, mainDomeBaseY, 16, Math.min(0.14, mainRadius * 0.024), 0.05, PALETTE.domeRib);
  addCrescentSpire(batches.metal, mx, mz, mainDomeBaseY + mainRise, mainDomeTopMeters, mainRadius * 0.35, PALETTE.goldFinial, PALETTE.finialDark);
  components.push({ kind: 'main-dome', center: [...mainCenter], radius: mainRadius * 1.07, bottom: roofY, top: mainDomeTopMeters });

  // 4. Finalize Multi-Material PBR Meshes & Textures
  const textures = createMosqueTextures();
  const matSpecs = {
    plaster: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.78, metalness: 0.02, envMapIntensity: 0.42,
      map: textures.stucco ?? null,
    }),
    slateTrim: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.66, metalness: 0.05, envMapIntensity: 0.5,
      map: textures.stucco ?? null,
    }),
    weatheredDome: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.64, metalness: 0.08, envMapIntensity: 0.52,
      map: textures.domePatina ?? null,
    }),
    glass: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.14, metalness: 0.42, envMapIntensity: 1.35,
    }),
    marble: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.36, metalness: 0.04, envMapIntensity: 0.6,
      map: textures.marble ?? null,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.30, metalness: 0.72, envMapIntensity: 1.05,
    }),
    shadowInterior: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.96, metalness: 0.0,
    }),
    foliage: new THREE.MeshStandardMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.90, metalness: 0.0,
    }),
  };

  const meshNames = {
    plaster: 'central-mosque-plaster-facade',
    slateTrim: 'central-mosque-slate-trim',
    weatheredDome: 'central-mosque-weathered-domes',
    glass: 'central-mosque-glazing',
    marble: 'central-mosque-marble-and-stairs',
    metal: 'central-mosque-metal-and-spires',
    shadowInterior: 'central-mosque-interior-recess',
    foliage: 'central-mosque-planter-greenery',
  };

  const group = new THREE.Group();
  group.name = 'central-mosque-landmark';
  const meshes = [], materials = [], geometries = [], occluderMeshes = [];

  for (const [key, batcher] of Object.entries(batches)) {
    const geometry = batcher.toGeometry();
    const material = matSpecs[key];
    if (!geometry) { material.dispose(); continue; }
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = meshNames[key];
    mesh.castShadow = key !== 'shadowInterior' && key !== 'glass';
    mesh.receiveShadow = true;
    group.add(mesh);
    meshes.push(mesh);
    materials.push(material);
    geometries.push(geometry);
    if (key === 'plaster' || key === 'weatheredDome') occluderMeshes.push(mesh);
  }

  const collisionGroup = new THREE.Group();
  collisionGroup.name = 'central-mosque-staircase-colliders';
  collisionGroup.visible = false;
  for (const collider of stairColliders) collisionGroup.add(collider);
  collisionGroup.updateMatrixWorld(true);

  const diagnostics = {
    osmType: 'way',
    osmId: CENTRAL_MOSQUE_ID,
    baseHeight,
    roofY,
    pishtaqTopY,
    mainDomeTopMeters,
    heightStatus: 'photo-matched-massing-and-tower-cascade',
    physicalDatum: 'reference-photo facade matched to OSM way/1317423259 footprint',
    layoutStatus: requested ? 'caller-supplied-main-center' : 'photo-matched-east-front-and-west-hall',
    components,
    minaretTowers: minaretsPlaced,
    wingArchBays: includeFacadeArches && front ? 4 : 0,
    drawCalls: meshes.length,
    collisionObjects: stairColliders.length,
    sourceUrls: [...REFERENCES],
    observedAt: '2026-12-11',
  };
  group.userData.centralMosque = diagnostics;

  let disposed = false;
  return {
    group,
    collisionGroup,
    obstacles: stairObstacles,
    occluderMeshes,
    diagnostics,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const tex of Object.values(textures)) tex.dispose();
      for (const c of stairColliders) {
        c.geometry?.dispose();
        c.material?.dispose();
      }
      collisionGroup.removeFromParent();
      collisionGroup.clear();
      group.removeFromParent();
      group.clear();
    },
  };
}
