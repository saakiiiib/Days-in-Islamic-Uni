import * as THREE from 'three';
import { pointInPolygon, pointToSegmentDistance } from '../../map/geometry.js';
import { wallEdges, tintGeometry } from '../facades.js';
import { attachVolumetricFogAndHooks } from '../shaders/parallaxRelief.js';
import { buildLandmarkMeshSet } from './landmarkMaterials.js';

export const MIR_MOSHARRAF_ID = '1317423240';

const PALETTE = Object.freeze({
  wallCream: 0xe6dcc4,
  ochreAccent: 0xd1b36b,
  parapetWhite: 0xf4f2eb,
  roofWhite: 0xebeae4,
  bridgeRoof: 0x9b7a62,
  soffit: 0x9e9584,
  glass: 0x22333b,
  louver: 0xd8d2c2,
});

function pushTri(pos, norm, col, uv, seed, glass, a, b, c, n, colorHex, uvs, sd, gl) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
  const pts = flip ? [a, c, b] : [a, b, c];
  const tuvs = flip ? [uvs[0], uvs[2], uvs[1]] : uvs;
  const cObj = new THREE.Color(colorHex);
  for (let i = 0; i < 3; i++) {
    pos.push(pts[i][0], pts[i][1], pts[i][2]);
    norm.push(n[0], n[1], n[2]);
    col.push(cObj.r, cObj.g, cObj.b);
    uv.push(tuvs[i][0], tuvs[i][1]);
    seed.push(sd[0], sd[1]);
    glass.push(gl);
  }
}

function pushQuad(pos, norm, col, uv, seed, glass, a, b, c, d, n, colorHex, sd = [0, 0], gl = 0) {
  pushTri(pos, norm, col, uv, seed, glass, a, b, c, n, colorHex, [[0, 0], [1, 0], [1, 1]], sd, gl);
  pushTri(pos, norm, col, uv, seed, glass, a, c, d, n, colorHex, [[0, 0], [1, 1], [0, 1]], sd, gl);
}

function findSafeCenter(polygon) {
  const ring = polygon[0];
  let sx = 0, sz = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sx += ring[i][0];
    sz += ring[i][1];
  }
  const n = Math.max(1, ring.length - 1);
  return [sx / n, sz / n];
}

/**
 * Standalone single-draw-call architectural overlay for Mir Mosharraf Hossain
 * Academic Building (way/1317423240, 45° pinwheel 4-square blocks joined by diagonal
 * skybridges — verified from `photos/mir-mosharraf-hossain-academic-01.jpg`).
 *
 * Kept separate from `academicLandmarks.js` so `tests/academicLandmarks.test.js`
 * (`matched.length === 5`) stays untouched and green. Zero added colliders.
 */
export function buildMirMosharrafLandmark(building, { baseHeight, uniforms = null, preset = {}, wallMaps = null } = {}) {
  if (!building || String(building.id) !== MIR_MOSHARRAF_ID || (building.osmType && building.osmType !== 'way')) {
    throw new TypeError('Mir Mosharraf landmark requires OSM way/1317423240');
  }
  const polygon = building.polygons?.[0];
  if (!polygon?.[0]?.length) throw new TypeError('Mir Mosharraf requires a valid footprint polygon');
  const height = Number.isFinite(baseHeight) ? baseHeight : (building.height ?? 12.8);
  const floors = Math.max(2, Math.round(height / 3.2));
  const floorH = height / floors;

  const pos = [], norm = [], col = [], uv = [], seed = [], glass = [];
  const edges = wallEdges(polygon);

  // 1. White-parapet 45° facade coping, ochre vertical pilasters, recessed parallax glazing & floor bands
  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (e.length < 1.2) continue;
    // White parapet crown rim along every outer & courtyard edge
    const pBot = height + 0.02, pTop = height + 0.92;
    pushQuad(pos, norm, col, uv, seed, glass, e.at(0, pBot, 0.08), e.at(e.length, pBot, 0.08), e.at(e.length, pTop, 0.08), e.at(0, pTop, 0.08), [e.nx, 0, e.nz], PALETTE.parapetWhite);
    pushQuad(pos, norm, col, uv, seed, glass, e.at(0, pTop, 0.14), e.at(e.length, pTop, 0.14), e.at(e.length, pTop, -0.28), e.at(0, pTop, -0.28), [0, 1, 0], PALETTE.roofWhite);

    if (e.length >= 4.0) {
      const bays = Math.max(1, Math.floor(e.length / 4.2));
      const step = e.length / bays;
      for (let b = 0; b <= bays; b++) {
        const d = b === 0 ? 0.25 : b === bays ? e.length - 0.25 : b * step;
        pushQuad(pos, norm, col, uv, seed, glass, e.at(d - 0.16, 0.45, 0.11), e.at(d + 0.16, 0.45, 0.11), e.at(d + 0.16, height, 0.11), e.at(d - 0.16, height, 0.11), [e.nx, 0, e.nz], PALETTE.parapetWhite);
      }
      for (let f = 0; f < floors; f++) {
        const fy = f * floorH;
        // Subtle ochre/cream horizontal spandrel louver ribbon
        if (f > 0) {
          pushQuad(pos, norm, col, uv, seed, glass, e.at(0.1, fy - 0.14, 0.14), e.at(e.length - 0.1, fy - 0.14, 0.14), e.at(e.length - 0.1, fy + 0.12, 0.14), e.at(0.1, fy + 0.12, 0.14), [e.nx, 0, e.nz], PALETTE.ochreAccent);
        }
        // Recessed parallax glass bays between pilasters
        for (let b = 0; b < bays; b++) {
          const dc = (b + 0.5) * step;
          const hw = Math.min(1.25, step * 0.34);
          const y0 = fy + 0.92;
          const y1 = Math.min(height - 0.42, fy + floorH - 0.55);
          if (y1 - y0 < 0.65) continue;
          pushQuad(
            pos, norm, col, uv, seed, glass,
            e.at(dc - hw, y0, 0.065), e.at(dc + hw, y0, 0.065), e.at(dc + hw, y1, 0.065), e.at(dc - hw, y1, 0.065),
            [e.nx, 0, e.nz], PALETTE.glass, [ei * 3.1 + b, f * 5.7 + 1.2], 1.0,
          );
          // Projecting white concrete sun-breaker ledge above window bay
          pushQuad(pos, norm, col, uv, seed, glass, e.at(dc - hw - 0.12, y1 + 0.04, 0.32), e.at(dc + hw + 0.12, y1 + 0.04, 0.32), e.at(dc + hw + 0.12, y1 + 0.14, 0.08), e.at(dc - hw - 0.12, y1 + 0.14, 0.08), [e.nx * 0.35, 0.94, e.nz * 0.35], PALETTE.louver);
        }
      }
    }
  }

  // 2. Iconic pinwheel rooftop central hub & diagonal skybridge canopies (strictly inside polygon!)
  const [cx, cz] = findSafeCenter(polygon);
  const crossAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
  if (pointInPolygon([cx, cz], polygon)) {
    // Central hub cap
    const r = 4.6, y0 = height + 0.05, y1 = height + 2.35;
    const hubPts = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, z]) => [cx + x, cz + z]);
    if (hubPts.every((pt) => pointInPolygon(pt, polygon))) {
      for (let i = 0; i < 4; i++) {
        const a = hubPts[i], b = hubPts[(i + 1) % 4];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
        pushQuad(pos, norm, col, uv, seed, glass, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [dz / len, 0, -dx / len], PALETTE.wallCream);
      }
      pushQuad(pos, norm, col, uv, seed, glass, [hubPts[0][0], y1, hubPts[0][1]], [hubPts[1][0], y1, hubPts[1][1]], [hubPts[2][0], y1, hubPts[2][1]], [hubPts[3][0], y1, hubPts[3][1]], [0, 1, 0], PALETTE.bridgeRoof);
    }
  }
  // Diagonal walkway roof canopies connecting hub outward toward the 4 square wings
  for (const ang of crossAngles) {
    const ux = Math.cos(ang + Math.PI * 0.25), uz = Math.sin(ang + Math.PI * 0.25);
    const nx = -uz, nz = ux;
    const len = 14.0, hw = 1.65, yRoof = height + 1.15;
    const p0 = [cx + ux * 4.4 - nx * hw, cz + uz * 4.4 - nz * hw];
    const p1 = [cx + ux * (4.4 + len) - nx * hw, cz + uz * (4.4 + len) - nz * hw];
    const p2 = [cx + ux * (4.4 + len) + nx * hw, cz + uz * (4.4 + len) + nz * hw];
    const p3 = [cx + ux * 4.4 + nx * hw, cz + uz * 4.4 + nz * hw];
    if ([p0, p1, p2, p3].every((pt) => pointInPolygon(pt, polygon) && polygon.every((r) => r.slice(1).every((q, i) => pointToSegmentDistance(pt, r[i], q) > 0.25)))) {
      pushQuad(pos, norm, col, uv, seed, glass, [p0[0], yRoof, p0[1]], [p1[0], yRoof, p1[1]], [p2[0], yRoof, p2[1]], [p3[0], yRoof, p3[1]], [0, 1, 0], PALETTE.bridgeRoof);
      pushQuad(pos, norm, col, uv, seed, glass, [p0[0], yRoof - 0.16, p0[1]], [p1[0], yRoof - 0.16, p1[1]], [p1[0], yRoof, p1[1]], [p0[0], yRoof, p0[1]], [-nx, 0, -nz], PALETTE.parapetWhite);
      pushQuad(pos, norm, col, uv, seed, glass, [p2[0], yRoof - 0.16, p2[1]], [p3[0], yRoof - 0.16, p3[1]], [p3[0], yRoof, p3[1]], [p2[0], yRoof, p2[1]], [nx, 0, nz], PALETTE.parapetWhite);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aWinSeed', new THREE.Float32BufferAttribute(seed, 2));
  geo.setAttribute('aGlass', new THREE.Float32BufferAttribute(glass, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const meshSet = buildLandmarkMeshSet('mir-mosharraf-pinwheel', geo, {
    partition: {
      glassColors: [PALETTE.glass],
      metalColors: [PALETTE.louver],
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
  geo.dispose();

  if (uniforms) {
    if (meshSet.meshes.wall) {
      attachVolumetricFogAndHooks(meshSet.meshes.wall.material, uniforms, {
        cacheKey: 'iu-solid-weathered',
        groundAO: true,
        weathering: true,
      });
    }
    if (meshSet.meshes.glass) {
      attachVolumetricFogAndHooks(meshSet.meshes.glass.material, uniforms, {
        cacheKey: 'iu-landmark-glass',
        groundAO: true,
        weathering: true,
        interiorParallax: preset.interiorParallax !== false,
        useWindowMaskAttr: true,
      });
    }
    if (meshSet.meshes.metal) {
      attachVolumetricFogAndHooks(meshSet.meshes.metal.material, uniforms, {
        cacheKey: 'iu-solid-weathered',
        groundAO: true,
      });
    }
  }

  const group = new THREE.Group();
  group.name = 'mir-mosharraf-hossain-academic';
  for (const m of meshSet.meshList) group.add(m);

  const diagnostics = {
    osmType: 'way',
    osmId: MIR_MOSHARRAF_ID,
    center: [cx, cz],
    drawCalls: meshSet.drawCalls,
    collisionObjects: 0,
    vertexCount: meshSet.vertexCount,
  };
  group.userData.mirMosharraf = diagnostics;

  let disposed = false;
  return {
    group,
    diagnostics,
    dispose() {
      if (disposed) return;
      disposed = true;
      meshSet.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
