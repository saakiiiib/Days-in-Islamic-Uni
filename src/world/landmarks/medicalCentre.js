import * as THREE from 'three';
import { wallEdges } from '../facades.js';
import { pointInPolygon, pointToSegmentDistance } from '../../map/geometry.js';
import { buildLandmarkMeshSet, createLandmarkSignboard } from './landmarkMaterials.js';

export const MEDICAL_CENTRE_ID = '1468680463';

const PALETTE = Object.freeze({
  wallMain: 0xe7ecf0,
  wallRecess: 0xd0d7de,
  slateBand: 0x627080,
  slateDeep: 0x4c6278,
  slateParapet: 0x5d6c7d,
  soffit: 0x8d97a2,
  plinth: 0x727c86,
  glass: 0x223038,
  mullion: 0xdce2e8,
  acUnit: 0xc8cfd6,
});

const COLOR_CACHE = new Map();
function colorOf(hex) {
  let c = COLOR_CACHE.get(hex);
  if (!c) {
    c = new THREE.Color(hex);
    COLOR_CACHE.set(hex, c);
  }
  return c;
}

class MedicalMeshBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.col = [];
    this.glass = [];
    this.seed = [];
  }

  tri(a, b, c, n, hex, isGlass = 0, sA = 0, sB = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-12) return;
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) {
      this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    } else {
      this.pos.push(a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2]);
    }
    const col = colorOf(hex);
    for (let i = 0; i < 3; i++) {
      this.norm.push(n[0], n[1], n[2]);
      this.col.push(col.r, col.g, col.b);
      this.glass.push(isGlass);
      this.seed.push(sA, sB);
    }
  }

  quad(a, b, c, d, n, hex, isGlass = 0, sA = 0, sB = 0) {
    this.tri(a, b, c, n, hex, isGlass, sA, sB);
    this.tri(a, c, d, n, hex, isGlass, sA, sB);
  }

  edgeBox(edge, d0, d1, y0, y1, o0, o1, hex, { topHex = hex, sideHex = hex, botHex = PALETTE.soffit, back = false } = {}) {
    if (d1 - d0 < 1e-4 || y1 - y0 < 1e-4 || o1 - o0 < 1e-4) return;
    const p000 = edge.at(d0, y0, o0), p100 = edge.at(d1, y0, o0);
    const p110 = edge.at(d1, y1, o0), p010 = edge.at(d0, y1, o0);
    const p001 = edge.at(d0, y0, o1), p101 = edge.at(d1, y0, o1);
    const p111 = edge.at(d1, y1, o1), p011 = edge.at(d0, y1, o1);
    this.quad(p001, p101, p111, p011, [edge.nx, 0, edge.nz], hex);
    if (back) this.quad(p100, p000, p010, p110, [-edge.nx, 0, -edge.nz], hex);
    this.quad(p000, p001, p011, p010, [-edge.ux, 0, -edge.uz], sideHex);
    this.quad(p101, p100, p110, p111, [edge.ux, 0, edge.uz], sideHex);
    this.quad(p011, p111, p110, p010, [0, 1, 0], topHex);
    this.quad(p000, p100, p101, p001, [0, -1, 0], botHex);
  }

  wallQuad(edge, d0, d1, y0, y1, o, hex, isGlass = 0, sA = 0, sB = 0) {
    if (d1 - d0 < 1e-4 || y1 - y0 < 1e-4) return;
    this.quad(edge.at(d0, y0, o), edge.at(d1, y0, o), edge.at(d1, y1, o), edge.at(d0, y1, o), [edge.nx, 0, edge.nz], hex, isGlass, sA, sB);
  }

  toGeometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const count = this.pos.length / 3;
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i += 3) {
      const nx = this.norm[i * 3], ny = this.norm[i * 3 + 1], nz = this.norm[i * 3 + 2];
      const horizontal = Math.abs(ny) > 0.6;
      const us = [0, 0, 0], vs = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        const px = this.pos[(i + k) * 3], py = this.pos[(i + k) * 3 + 1], pz = this.pos[(i + k) * 3 + 2];
        us[k] = horizontal ? px * 0.25 : (px * nz - pz * nx) * 0.40;
        vs[k] = horizontal ? pz * 0.25 : py * 0.38;
      }
      const cu = Math.floor((us[0] + us[1] + us[2]) / 3);
      const cv = Math.floor((vs[0] + vs[1] + vs[2]) / 3);
      for (let k = 0; k < 3; k++) {
        uvs[(i + k) * 2] = Math.max(0, Math.min(1, us[k] - cu));
        uvs[(i + k) * 2 + 1] = Math.max(0, Math.min(1, vs[k] - cv));
      }
    }
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aGlass', new THREE.Float32BufferAttribute(this.glass, 1));
    g.setAttribute('aWinSeed', new THREE.Float32BufferAttribute(this.seed, 2));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

export function isMedicalCentreLandmark(building) {
  if (!building || typeof building !== 'object') return false;
  return building.osmType === 'way' && String(building.id ?? '') === MEDICAL_CENTRE_ID;
}

/**
 * Photo-faithful Islamic University Medical Centre (`way/1468680463`)
 * matching Wikimedia Commons `Medical_Center,_Islamic_University,_Bangladesh.jpg`:
 * - White/light-grey plaster shell with cool slate-blue-grey cornice bands & roof parapet
 * - Three stacked storeys of wide shallow segmental arched openings per bay
 * - Projecting slate-blue entrance portico canopy (clear ground aperture y=0..2.75 m)
 * - Zero extra collision volumes and 1 batchable vertex-colored mesh (0 extra draws in buildWorld).
 */
export function buildMedicalCentre(building, { entrances, baseHeight, wallMaps = null } = {}) {
  const polygon = building?.polygons?.[0];
  if (!Array.isArray(polygon) || !polygon.length) {
    throw new TypeError('Medical Centre requires a valid mapped polygon');
  }
  const height = baseHeight ?? building.height ?? 9.6;
  if (!Number.isFinite(height) || height < 4 || height > 40) {
    throw new RangeError('Medical Centre height must be finite within 4..40 m');
  }
  const floors = Math.max(2, Math.round(height / 3.2));
  const floorH = height / floors;
  const allEdges = wallEdges(polygon);
  const outerEdges = allEdges.filter((e) => !e.ringIndex && e.length >= 2.5);
  const entryList = Array.isArray(entrances) && entrances.length
    ? entrances
    : outerEdges.length
      ? [{ edge: [...outerEdges].sort((a, b) => b.length - a.length)[0], distance: [...outerEdges].sort((a, b) => b.length - a.length)[0].length * 0.5, source: 'illustrative-longest-edge' }]
      : [];

  const b = new MedicalMeshBuilder();
  let archCount = 0;
  const signboardAnchors = [];

  for (const [edgeIdx, edge] of allEdges.entries()) {
    const len = edge.length;
    const isOuter = !edge.ringIndex;
    const doors = isOuter
      ? entryList.filter((en) => en.edge && Math.hypot(en.edge.a[0] - edge.a[0], en.edge.a[1] - edge.a[1]) < 0.05 && Math.hypot(en.edge.b[0] - edge.b[0], en.edge.b[1] - edge.b[1]) < 0.05)
      : [];

    // Ground plinth skirt & cool slate-blue-grey cornice/parapet bands
    b.edgeBox(edge, 0, len, 0.02, 0.42, 0.01, 0.14, PALETTE.plinth, { topHex: PALETTE.slateBand });
    b.edgeBox(edge, 0, len, height - 0.12, height + 0.72, -0.14, 0.24, PALETTE.slateParapet, { topHex: PALETTE.slateDeep });

    // Horizontal slate-blue floor spandrel bands wrapping every storey
    for (let fl = 1; fl < floors; fl++) {
      const ySlab = fl * floorH;
      b.edgeBox(edge, 0, len, ySlab - 0.16, ySlab + 0.24, 0.01, 0.28, PALETTE.slateBand, { topHex: PALETTE.slateBand, botHex: PALETTE.soffit });
    }

    if (len < 3.6) continue;
    const bays = Math.max(1, Math.min(12, Math.floor((len - 1.2) / 5.4)));
    const baySpan = len / bays;
    const pierW = Math.min(0.68, baySpan * 0.14);

    for (let fl = 0; fl < floors; fl++) {
      const yBase = fl * floorH + (fl === 0 ? 0.42 : 0.24);
      const yTop = (fl + 1) * floorH - (fl === floors - 1 ? 0.12 : 0.16);
      const yArchSpring = yTop - Math.min(0.72, (yTop - yBase) * 0.28);

      for (let i = 0; i <= bays; i++) {
        const px = i * baySpan;
        const d0 = Math.max(0, px - (i === 0 ? 0 : pierW * 0.5));
        const d1 = Math.min(len, px + (i === bays ? 0 : pierW * 0.5));
        b.edgeBox(edge, d0, d1, yBase, yTop, 0.01, 0.22, PALETTE.wallMain, { sideHex: PALETTE.wallRecess });
      }

      for (let i = 0; i < bays; i++) {
        const left = i * baySpan + pierW * 0.5;
        const right = (i + 1) * baySpan - pierW * 0.5;
        const mid = (left + right) * 0.5;
        const halfW = (right - left) * 0.5;
        if (halfW < 0.7) continue;

        const doorHit = fl === 0 && doors.some((dr) => Math.abs(dr.distance - mid) < halfW + 1.0);

        // Shallow segmental arch spandrel (6 segments across wide span -> unmistakable Medical Centre silhouette!)
        const segs = 6;
        const archRise = yTop - yArchSpring;
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs, t1 = (s + 1) / segs;
          const x0 = left + (right - left) * t0;
          const x1 = left + (right - left) * t1;
          const curveY = (t) => yArchSpring + Math.sin(t * Math.PI) * archRise * 0.92;
          const ya0 = curveY(t0), ya1 = curveY(t1);
          // Front spandrel fill between curved arch soffit and horizontal floor slab above
          const f0 = edge.at(x0, ya0, 0.21), f1 = edge.at(x1, ya1, 0.21);
          const ft1 = edge.at(x1, yTop, 0.21), ft0 = edge.at(x0, yTop, 0.21);
          b.quad(f0, f1, ft1, ft0, [edge.nx, 0, edge.nz], PALETTE.slateBand);
          // Curved arch soffit lip returning into wall
          const r0 = edge.at(x0, ya0, 0.02), r1 = edge.at(x1, ya1, 0.02);
          b.quad(r0, r1, f1, f0, [0, -1, 0], PALETTE.soffit);
        }
        archCount++;

        // Recessed balcony backdrop & dark glazed window panes (skip glass across doorway opening)
        if (!doorHit) {
          b.wallQuad(edge, left, right, yBase, yArchSpring + 0.04, 0.032, PALETTE.wallRecess);
          const wHalf = Math.min(1.05, halfW * 0.56);
          const wy0 = yBase + (fl === 0 ? 0.62 : 0.72);
          const wy1 = Math.min(yArchSpring - 0.14, wy0 + 1.15);
          if (wy1 - wy0 > 0.4) {
            b.wallQuad(edge, mid - wHalf, mid + wHalf, wy0, wy1, 0.042, PALETTE.glass, 1, edgeIdx * 7 + i, fl * 13 + i);
            b.wallQuad(edge, mid - 0.03, mid + 0.03, wy0, wy1, 0.052, PALETTE.mullion);
            b.wallQuad(edge, mid - wHalf - 0.08, mid + wHalf + 0.08, wy0 - 0.08, wy0, 0.075, PALETTE.slateBand);
            if (fl >= 1 && (i + edgeIdx) % 3 === 1) {
              b.edgeBox(edge, mid - wHalf + 0.15, mid - wHalf + 0.72, wy0 - 0.52, wy0 - 0.14, 0.03, 0.24, PALETTE.acUnit);
            }
          }
        }
      }
    }

    // Projecting cool slate-blue entrance portico canopy (clear ground passage y=0..2.75 m)
    for (const door of doors) {
      const d = door.distance;
      const halfCanopy = Math.min(3.8, len * 0.22);
      const d0 = Math.max(0.2, d - halfCanopy);
      const d1 = Math.min(len - 0.2, d + halfCanopy);
      b.edgeBox(edge, d0, d1, 2.75, 3.45, 0.02, 2.45, PALETTE.slateDeep, { topHex: PALETTE.slateBand, botHex: PALETTE.soffit });
      // Twin white flanking portico columns strictly clear of center walk corridor
      for (const cd of [d0 + 0.24, d1 - 0.24]) {
        b.edgeBox(edge, cd - 0.18, cd + 0.18, 0.02, 2.75, 1.98, 2.34, PALETTE.wallMain, { sideHex: PALETTE.wallRecess });
      }
      signboardAnchors.push({ edge, center: (d0 + d1) * 0.5, width: Math.min(4.6, (d1 - d0) * 0.72) });
    }
  }

  // Subtle rooftop water tank & stairhead strictly inside polygon footprint
  const ring = polygon[0];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) * 0.5, cz = (minZ + maxZ) * 0.5;
  if (pointInPolygon([cx, cz], polygon) && allEdges.every((e) => pointToSegmentDistance([cx, cz], e.a, e.b) >= 3.2)) {
    const s = 1.9;
    const pts = [[cx - s, cz - s], [cx + s, cz - s], [cx + s, cz + s], [cx - s, cz + s]];
    for (let i = 0; i < 4; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % 4];
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
      b.quad([ax, height, az], [bx, height, bz], [bx, height + 2.3, bz], [ax, height + 2.3, az], [dz / l, 0, -dx / l], PALETTE.wallMain);
    }
    b.quad([cx - s, height + 2.3, cz - s], [cx + s, height + 2.3, cz - s], [cx + s, height + 2.3, cz + s], [cx - s, height + 2.3, cz + s], [0, 1, 0], PALETTE.slateParapet);
  }

  const rawGeometry = b.toGeometry();
  const meshSet = buildLandmarkMeshSet('medical-centre', rawGeometry, {
    partition: {
      glassColors: [PALETTE.glass],
      metalColors: [PALETTE.mullion, PALETTE.acUnit],
      bakePlinthAO: true,
      aoFloorY: 0,
      aoHeight: 0.85,
      aoMin: 0.8,
    },
    materials: {
      wallRoughness: 0.84,
      wallMaps,
    },
  });
  rawGeometry.dispose();

  const group = new THREE.Group();
  group.name = 'medical-centre-landmark';
  for (const m of meshSet.meshList) group.add(m);

  // Photo-faithful blue institutional portico fascia signboard (matches 1468680463-medical-centre-01.jpg)
  const extraGeometries = [];
  const extraMaterials = [];
  const extraTextures = [];
  const signTex = signboardAnchors.length
    ? createLandmarkSignboard({
        title: 'IU MEDICAL CENTRE',
        subtitle: 'চিকিৎসা কেন্দ্র · ইসলামী বিশ্ববিদ্যালয়',
        bgColor: '#194a7a',
        textColor: '#ffffff',
        accentColor: '#e2eef8',
      })
    : null;
  if (signTex) {
    extraTextures.push(signTex);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.42, metalness: 0.08 });
    extraMaterials.push(signMat);
    for (const [idx, anchor] of signboardAnchors.entries()) {
      const signGeo = new THREE.PlaneGeometry(anchor.width, 0.56);
      extraGeometries.push(signGeo);
      const signMesh = new THREE.Mesh(signGeo, signMat);
      signMesh.name = `medical-centre-signboard-${idx}`;
      const pos = anchor.edge.at(anchor.center, 3.12, 2.47);
      signMesh.position.set(pos[0], pos[1], pos[2]);
      signMesh.rotation.y = Math.atan2(anchor.edge.nx, anchor.edge.nz);
      group.add(signMesh);
    }
  }

  const diagnostics = {
    osmType: 'way',
    osmId: MEDICAL_CENTRE_ID,
    archCount,
    floors,
    height,
    drawCalls: meshSet.drawCalls + extraGeometries.length,
    collisionObjects: 0,
    vertexCount: meshSet.vertexCount,
  };
  group.userData.medicalCentre = diagnostics;

  let disposed = false;
  return {
    group,
    diagnostics,
    dispose() {
      if (disposed) return;
      disposed = true;
      meshSet.dispose();
      for (const g of extraGeometries) g.dispose();
      for (const m of extraMaterials) m.dispose();
      for (const t of extraTextures) t.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
