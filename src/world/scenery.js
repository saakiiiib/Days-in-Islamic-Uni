import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildActivityHubs } from '../activity/hubs.js';
import { pointInMultiPolygon, pointInRing, pointToSegmentDistance } from '../map/geometry.js';
import { hashId } from './appearance.js';
import { tintGeometry } from './facades.js';
import { placementIndexes } from './placementIndex.js';
import { MAIN_GATE_CONFIG, computeMainGateReturnWallHits } from './mainGate.js';
import { MONUMENT_PLACEMENTS } from './landmarks/monumentsPlaza.js';
import { segmentsIntersect } from '../navigation/campusQueries.js';
import { CAMPUS_BOUNDARY_EVIDENCE } from '../data/campus-boundary.js';

export const PROP_DIMENSIONS = Object.freeze({
  bench: { width: 1.25, depth: .55, height: .96 }, lamp: { width: .28, depth: .28, height: 4.2 },
  cyclestand: { width: 2.3, depth: .65, height: .8 }, noticeboard: { width: 1.65, depth: .25, height: 2.15 },
  fence: { width: 4.8, depth: .65, height: 2.6 },
});

const transformPoint = (x, z, yaw, px, pz) => [x + Math.cos(yaw) * px + Math.sin(yaw) * pz, z - Math.sin(yaw) * px + Math.cos(yaw) * pz];
export function propFootprint(kind, x, z, yaw = 0, margin = 0, dimensions = null) {
  const d = dimensions ?? PROP_DIMENSIONS[kind], w = (d.width ?? PROP_DIMENSIONS[kind].width) / 2 + margin, h = (d.depth ?? PROP_DIMENSIONS[kind].depth) / 2 + margin;
  const ring = [[-w, -h], [w, -h], [w, h], [-w, h]].map(p => transformPoint(x, z, yaw, ...p));
  return [...ring, [...ring[0]]];
}

function featureDistance(point, feature) {
  if (pointInMultiPolygon(point, feature.polygons ?? [])) return 0;
  let distance = Infinity;
  for (const polygon of feature.polygons ?? []) for (const ring of polygon) for (let i = 1; i < ring.length; i++) distance = Math.min(distance, pointToSegmentDistance(point, ring[i - 1], ring[i]));
  return distance;
}

function segmentCutInterval(a, b, polyRing, padM) {
  if (!polyRing || polyRing.length < 4) return null;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 1e-6) return null;
  const ts = [];
  if (pointInRing(a, polyRing)) ts.push(0);
  if (pointInRing(b, polyRing)) ts.push(1);
  const rx = b[0] - a[0], rz = b[1] - a[1];
  for (let i = 1; i < polyRing.length; i++) {
    const c = polyRing[i - 1], d = polyRing[i];
    if (!segmentsIntersect(a, b, c, d)) continue;
    const qx = d[0] - c[0], qz = d[1] - c[1];
    const denom = rx * qz - rz * qx;
    if (Math.abs(denom) <= 1e-9) {
      for (const pt of [c, d]) {
        const proj = ((pt[0] - a[0]) * rx + (pt[1] - a[1]) * rz) / (len * len);
        ts.push(Math.max(0, Math.min(1, proj)));
      }
      continue;
    }
    const t = ((c[0] - a[0]) * qz - (c[1] - a[1]) * qx) / denom;
    ts.push(Math.max(0, Math.min(1, t)));
  }
  if (ts.length < 2) {
    if (ts.length === 1) {
      const t = ts[0], padT = padM / len;
      return [Math.max(0, t - padT), Math.min(1, t + padT)];
    }
    return null;
  }
  const padT = padM / len;
  const t0 = Math.max(0, Math.min(...ts) - padT), t1 = Math.min(1, Math.max(...ts) + padT);
  return t1 > t0 ? [t0, t1] : null;
}

function ribbonCutInterval(a, b, polyRing, padM, halfW = 0.36) {
  const base = segmentCutInterval(a, b, polyRing, padM);
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
  if (len < 1e-6) return base;
  const nx = -dz / len * halfW, nz = dx / len * halfW;
  const hits = base ? [base] : [];
  for (const sign of [-1, 1]) {
    const sub = segmentCutInterval([a[0] + nx * sign, a[1] + nz * sign], [b[0] + nx * sign, b[1] + nz * sign], polyRing, padM);
    if (sub) hits.push(sub);
  }
  if (!hits.length) return null;
  return [Math.min(...hits.map(h => h[0])), Math.max(...hits.map(h => h[1]))];
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = intervals.slice().sort((a, b) => a[0] - b[0]);
  const out = [sorted[0].slice()];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], sorted[i][1]);
    else out.push(sorted[i].slice());
  }
  return out;
}

/** Furniture never consumes an existing walking corridor; the extra 1.5 m is
 * outside its footprint, not an assumed reduction in a mapped path's width. */
export function sceneryAllowed(prop, map, placed = []) {
  const index = placementIndexes(map);
  const ring = prop.polygon ?? propFootprint(prop.kind, prop.x, prop.z, prop.yaw, 0, prop);
  const points = [...ring.slice(0, -1), [prop.x, prop.z]];
  for (let i = 1; i < ring.length; i++) points.push([(ring[i - 1][0] + ring[i][0]) / 2, (ring[i - 1][1] + ring[i][1]) / 2]);
  if (prop.kind === 'fence') {
    for (const p of points) {
      if (p[0] < map.bounds.minX || p[0] > map.bounds.maxX || p[1] < map.bounds.minZ || p[1] > map.bounds.maxZ) return false;
      for (const entrance of index.entrances.near(p, 3.2)) {
        if (!entrance.buildingId && Math.hypot(p[0] - entrance.x, p[1] - entrance.z) < 3.2) return false;
      }
      for (const road of index.roads.near(p, 0.05)) if (pointInMultiPolygon(p, road.polygons ?? [])) return false;
      for (const feature of index.waters.near(p, 0.05)) if (pointInMultiPolygon(p, feature.polygons ?? [])) return false;
      for (const b of index.buildings.near(p, 0.05)) if (pointInMultiPolygon(p, b.polygons ?? [])) return false;
    }
    return true;
  }
  for (const p of points) {
    if (map.campus?.polygons && !pointInMultiPolygon(p, map.campus.polygons)) return false;
    if (p[0] < map.bounds.minX || p[0] > map.bounds.maxX || p[1] < map.bounds.minZ || p[1] > map.bounds.maxZ) return false;
    for (const road of index.roads.near(p, 1.5)) if (featureDistance(p, road) < 1.5) return false;
    for (const feature of index.waters.near(p, 2)) if (featureDistance(p, feature) < 2) return false;
    for (const b of index.buildings.near(p, 1.2)) {
      if (featureDistance(p, b) < 1.2 || b.polygons.some(polygon => polygon.slice(1).some(hole => pointInRing(p, hole)))) return false;
    }
    for (const entrance of index.entrances.near(p, 5)) if (Math.hypot(p[0] - entrance.x, p[1] - entrance.z) < 5) return false;
    for (const tree of index.trees.near(p, 2)) if (Math.hypot(p[0] - tree.x, p[1] - tree.z) < 2) return false;
    for (const row of index.rows.near(p, 2)) for (const path of row.paths ?? []) for (let i = 1; i < path.length; i++) if (pointToSegmentDistance(p, path[i - 1], path[i]) < 2) return false;
    for (const green of index.pitches.near(p, 2)) if (featureDistance(p, green) < 2) return false;
    for (const other of placed) {
      if (pointInRing(p, other.polygon)) return false;
      for (let i = 1; i < other.polygon.length; i++) if (pointToSegmentDistance(p, other.polygon[i - 1], other.polygon[i]) < 1.5) return false;
    }
  }
  return !placed.some(other => other.polygon.some(p => pointInRing(p, ring)));
}

function planPerimeterWalls(map, maxSegments = Infinity) {
  const ring = map.campus?.polygons?.[0]?.[0];
  if (!ring || ring.length < 4 || maxSegments <= 0) return [];
  const edgeCount = ring.length - 1;
  const edgeLengths = [];
  for (let i = 0; i < edgeCount; i++) {
    edgeLengths.push(Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]));
  }
  const totalLen = edgeLengths.reduce((s, v) => s + v, 0);

  // Compute exact Main Gate return-wall join points on way/237819447 and clip out the shorter eastern gate arc.
  const gateHits = computeMainGateReturnWallHits(map);
  const edgeExcluded = Array.from({ length: edgeCount }, () => []);
  if (gateHits.left && gateHits.right) {
    const posOnLoop = (hit) => {
      let d = 0;
      for (let i = 0; i < hit.edgeIndex; i++) d += edgeLengths[i];
      return d + hit.t * edgeLengths[hit.edgeIndex];
    };
    const pL = posOnLoop(gateHits.left), pR = posOnLoop(gateHits.right);
    const fwdDist = (pR - pL + totalLen) % totalLen;
    const startHit = fwdDist <= totalLen * 0.5 ? gateHits.left : gateHits.right;
    const endHit = fwdDist <= totalLen * 0.5 ? gateHits.right : gateHits.left;
    if (startHit.edgeIndex === endHit.edgeIndex) {
      edgeExcluded[startHit.edgeIndex].push([startHit.t, endHit.t]);
    } else {
      edgeExcluded[startHit.edgeIndex].push([startHit.t, 1]);
      for (let step = 1; step < edgeCount; step++) {
        const ei = (startHit.edgeIndex + step) % edgeCount;
        if (ei === endHit.edgeIndex) {
          edgeExcluded[ei].push([0, endHit.t]);
          break;
        }
        edgeExcluded[ei].push([0, 1]);
      }
    }
  }

  const nearGateCorner = (x, z) =>
    (gateHits.left && Math.hypot(x - gateHits.left.world[0], z - gateHits.left.world[1]) < 0.85) ||
    (gateHits.right && Math.hypot(x - gateHits.right.world[0], z - gateHits.right.world[1]) < 0.85);

  const walls = [];
  const maxSpan = 36;
  for (let i = 0; i < edgeCount && walls.length < maxSegments; i++) {
    const a = ring[i], b = ring[i + 1], len = edgeLengths[i];
    if (len < 1.0) continue;
    const cuts = [...edgeExcluded[i]];

    for (const road of [...(map.roads ?? []), ...(map.bridges ?? [])]) {
      for (const poly of road.polygons ?? []) {
        const cut = ribbonCutInterval(a, b, poly[0], 0.55);
        if (cut) cuts.push(cut);
      }
      for (const path of road.paths ?? []) {
        for (let k = 1; k < path.length; k++) {
          if (!segmentsIntersect(a, b, path[k - 1], path[k])) continue;
          const dx = b[0] - a[0], dz = b[1] - a[1], qx = path[k][0] - path[k - 1][0], qz = path[k][1] - path[k - 1][1];
          const denom = dx * qz - dz * qx;
          if (Math.abs(denom) > 1e-9) {
            const t = Math.max(0, Math.min(1, ((path[k - 1][0] - a[0]) * qz - (path[k - 1][1] - a[1]) * qx) / denom));
            const halfPad = ((road.width ?? 2.2) * 0.5 + 0.65) / len;
            cuts.push([Math.max(0, t - halfPad), Math.min(1, t + halfPad)]);
          }
        }
      }
    }
    for (const bl of map.buildings ?? []) {
      for (const poly of bl.polygons ?? []) {
        const cut = ribbonCutInterval(a, b, poly[0], 0.45);
        if (cut) cuts.push(cut);
      }
    }
    for (const wt of map.water ?? []) {
      for (const poly of wt.polygons ?? []) {
        const cut = ribbonCutInterval(a, b, poly[0], 0.45);
        if (cut) cuts.push(cut);
      }
    }
    for (const ent of map.entrances ?? []) {
      if (ent.buildingId || String(ent.id) === '9027931168') continue;
      if (pointToSegmentDistance([ent.x, ent.z], a, b) <= 12.0) {
        const tProj = Math.max(0, Math.min(1, ((ent.x - a[0]) * (b[0] - a[0]) + (ent.z - a[1]) * (b[1] - a[1])) / (len * len)));
        const padT = 3.6 / len;
        cuts.push([Math.max(0, tProj - padT), Math.min(1, tProj + padT)]);
      }
    }

    const merged = mergeIntervals(cuts);
    const solid = [];
    let curT = 0;
    for (const [c0, c1] of merged) {
      if ((c0 - curT) * len >= 1.2) solid.push([curT, c0]);
      curT = Math.max(curT, c1);
    }
    if ((1 - curT) * len >= 1.2) solid.push([curT, 1]);

    solid.forEach(([s0, s1], spanIdx) => {
      const spanLen = (s1 - s0) * len;
      const chunks = Math.max(1, Math.ceil(spanLen / maxSpan));
      for (let c = 0; c < chunks && walls.length < maxSegments; c++) {
        const tA = s0 + ((c / chunks) * (s1 - s0));
        const tB = s0 + (((c + 1) / chunks) * (s1 - s0));
        const sx0 = a[0] + (b[0] - a[0]) * tA, sz0 = a[1] + (b[1] - a[1]) * tA;
        const sx1 = a[0] + (b[0] - a[0]) * tB, sz1 = a[1] + (b[1] - a[1]) * tB;
        const chunkLen = Math.hypot(sx1 - sx0, sz1 - sz0);
        if (chunkLen < 0.8) continue;
        const x = (sx0 + sx1) * 0.5, z = (sz0 + sz1) * 0.5;
        const yaw = Math.atan2(-(sz1 - sz0), sx1 - sx0);
        const depth = PROP_DIMENSIONS.fence.depth, height = PROP_DIMENSIONS.fence.height;
        walls.push({
          id: `scenery:boundary:${i}:${spanIdx}:${c}`,
          kind: 'fence',
          source: 'illustrative',
          boundaryId: map.campus.id,
          edgeIndex: i,
          start: [sx0, sz0],
          end: [sx1, sz1],
          hasStartPier: c === 0 ? !nearGateCorner(sx0, sz0) : true,
          hasEndPier: c === chunks - 1 && !nearGateCorner(sx1, sz1),
          x, z, yaw,
          width: chunkLen,
          depth,
          height,
          polygon: propFootprint('fence', x, z, yaw, 0, { width: chunkLen, depth }),
        });
      }
    });
  }
  return walls;
}

function nearestHubId(x, z, hubs = []) {
  let bestId = hubs[0]?.id ?? 'campus';
  let bestDistSq = Infinity;
  for (const hub of hubs) {
    const dSq = (hub.x - x) ** 2 + (hub.z - z) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestId = hub.id;
    }
  }
  return bestId;
}

function planRoadsideAndPlazaLamps(map, hubs, existingProps, planting = [], maxLamps = 120) {
  if (maxLamps <= 0 || !hubs?.length) return [];
  const lamps = [];
  const allLampCoords = existingProps.filter(p => p.kind === 'lamp').map(p => ({ x: p.x, z: p.z }));
  const lampRadius = Math.hypot(PROP_DIMENSIONS.lamp.width, PROP_DIMENSIONS.lamp.depth) / 2;
  const minLampSpacing = 26;
  const spacing = 30;

  const tryAddLamp = (x, z, yaw, tag) => {
    if (lamps.length >= maxLamps) return false;
    if (!outsideCeremonialPlazas({ kind: 'lamp', x, z })) return false;
    if (allLampCoords.some(p => Math.hypot(p.x - x, p.z - z) < minLampSpacing)) return false;
    if (planting.some(p => Math.hypot(p.x - x, p.z - z) < (p.radius ?? 2) + lampRadius + .4)) return false;
    const candidate = {
      id: `scenery:lamp:${tag}`,
      kind: 'lamp',
      hubId: nearestHubId(x, z, hubs),
      source: 'illustrative',
      x,
      z,
      yaw,
      height: PROP_DIMENSIONS.lamp.height,
      polygon: propFootprint('lamp', x, z, yaw),
    };
    const placed = [...existingProps, ...lamps];
    if (!sceneryAllowed(candidate, map, placed)) return false;
    lamps.push(candidate);
    allLampCoords.push({ x, z });
    return true;
  };

  // Key plazas: Diana Chattar garden perimeter and monument plaza approaches
  for (const green of map.greens ?? []) {
    if (lamps.length >= maxLamps) break;
    if (!/diana\s*chattar/i.test(green.name ?? '')) continue;
    const ring = green.polygons?.[0]?.[0];
    if (!ring || ring.length < 4) continue;
    let carry = 10;
    for (let i = 1; i < ring.length && lamps.length < maxLamps; i++) {
      const a = ring[i - 1], b = ring[i];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      for (let d = carry; d < len && lamps.length < maxLamps; d += spacing) {
        const px = a[0] + (dx / len) * d, pz = a[1] + (dz / len) * d;
        for (const side of [-1, 1]) {
          const ox = px - (dz / len) * side * 2.6;
          const oz = pz + (dx / len) * side * 2.6;
          if (tryAddLamp(ox, oz, Math.atan2(dx * side, dz * side), `diana:${green.id}:${i}:${Math.round(d)}`)) break;
        }
      }
      carry = (spacing - ((len - carry) % spacing)) % spacing;
    }
  }

  for (const monument of MONUMENT_PLACEMENTS) {
    if (lamps.length >= maxLamps) break;
    const ringR = (monument.clearRadius ?? 10) + 2.5;
    for (let k = 0; k < 4 && lamps.length < maxLamps; k++) {
      const angle = (k * Math.PI) / 2 + 0.4;
      const x = monument.x + Math.cos(angle) * ringR;
      const z = monument.z + Math.sin(angle) * ringR;
      const yaw = Math.atan2(z - monument.z, monument.x - x);
      tryAddLamp(x, z, yaw, `plaza:${monument.id}:${k}`);
    }
  }

  // Main campus vehicular avenues (and named campus paths like Lake road)
  for (const road of map.roads ?? []) {
    if (lamps.length >= maxLamps) break;
    if (road.kind === 'trunk' || road.kind === 'steps' || road.kind === 'cycleway') continue;
    if (/^(path|footway)$/.test(road.kind) && !road.name) continue;
    const offset = (road.width ?? 6) * 0.5 + 2.0;
    let stepIdx = 0;
    for (let pIdx = 0; pIdx < (road.paths ?? []).length && lamps.length < maxLamps; pIdx++) {
      const path = road.paths[pIdx];
      let carry = 14;
      for (let i = 1; i < path.length && lamps.length < maxLamps; i++) {
        const a = path[i - 1], b = path[i];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        for (let d = carry; d < len && lamps.length < maxLamps; d += spacing) {
          const px = a[0] + (dx / len) * d, pz = a[1] + (dz / len) * d;
          const firstSide = stepIdx % 2 === 0 ? 1 : -1;
          stepIdx++;
          for (const side of [firstSide, -firstSide]) {
            const ox = px - (dz / len) * side * offset;
            const oz = pz + (dx / len) * side * offset;
            if (tryAddLamp(ox, oz, Math.atan2(dx * side, dz * side), `road:${road.id}:${pIdx}:${i}:${Math.round(d)}`)) break;
          }
        }
        carry = (spacing - ((len - carry) % spacing)) % spacing;
      }
    }
  }

  return lamps;
}

export function planScenery(map, { cap = 340, hubs = buildActivityHubs(map), vegetation = null } = {}) {
  const props = [], pattern = ['bench', 'lamp', 'bench', 'noticeboard', 'cyclestand', 'lamp', 'bench', 'lamp'];
  const furnitureCap = Math.min(72, Math.max(0, cap - 8));
  const planting = [...(vegetation?.trees ?? []), ...(vegetation?.shrubs ?? [])];
  const allowed = prop => sceneryAllowed(prop, map, props) && planting.every(p => Math.hypot(p.x - prop.x, p.z - prop.z) >= (p.radius ?? 2) + Math.hypot(PROP_DIMENSIONS[prop.kind].width, PROP_DIMENSIONS[prop.kind].depth) / 2 + .4);
  for (const hub of hubs.slice(0, 9)) {
    const candidates = [];
    for (const road of map.roads ?? []) for (const path of road.paths ?? []) for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
      if (length < 2) continue;
      for (let d = 2; d < length; d += 5) for (const side of [-1, 1]) {
        const offset = (road.width ?? 2.2) / 2 + 3.1;
        const x = a[0] + dx / length * d - dz / length * side * offset;
        const z = a[1] + dz / length * d + dx / length * side * offset;
        const distance = Math.hypot(x - hub.x, z - hub.z);
        if (distance < 80) candidates.push({ x, z, yaw: Math.atan2(-dz, dx), distance,
          seed: hashId(`${hub.id}:${road.id}:${i}:${d}:${side}`) });
      }
    }
    // Close pockets win, with deterministic variation rather than a row of copies.
    candidates.sort((a, b) => a.distance + a.seed % 21 - b.distance - b.seed % 21);
    for (let n = 0; n < pattern.length && props.length < furnitureCap; n++) {
      const kind = pattern[n];
      const candidate = candidates.find(p => allowed({ ...p, kind }));
      if (!candidate) continue;
      const prop = { id: `scenery:${hub.id}:${n}`, kind, hubId: hub.id, source: 'illustrative', ...candidate,
        height: PROP_DIMENSIONS[kind].height };
      prop.polygon = propFootprint(kind, prop.x, prop.z, prop.yaw); props.push(prop);
    }
  }
  const fenceReserve = Math.min(120, Math.floor(cap * 0.45));
  const lampCap = Math.max(0, cap - props.length - fenceReserve);
  props.push(...planRoadsideAndPlazaLamps(map, hubs, props, planting, lampCap));
  const remaining = Math.max(0, cap - props.length);
  props.push(...planPerimeterWalls(map, remaining));
  return props;
}

function prototype(kind) {
  const parts = [], add = (g, color) => { tintGeometry(g, color); if (g.index) { const n = g.toNonIndexed(); g.dispose(); g = n; } parts.push(g); };
  const box = (w, h, d, x, y, z, color) => add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
  const pole = (radius, h, x, y, z, color) => add(new THREE.CylinderGeometry(radius, radius, h, 6).translate(x, y, z), color);
  const metal = 0x64716d, wood = 0x8f7456, pale = 0xd4cfc0;
  if (kind === 'bench') {
    for (const x of [-.43, .43]) box(.09, .42, .48, x, .21, 0, metal);
    for (const z of [-.2, -.07, .07, .2]) box(1.25, .075, .1, 0, .46, z, wood);
    for (const y of [.64, .78]) box(1.25, .1, .05, 0, y, -.24, wood);
  } else if (kind === 'lamp') {
    pole(.09, 4, 0, 2, 0, metal); box(.28, .12, .28, 0, .06, 0, 0x797b70);
    box(1.15, 0.07, 0.12, 0.52, 4.03, 0, metal); box(0.42, 0.10, 0.24, 1.05, 3.98, 0, pale);
  } else if (kind === 'cyclestand') {
    for (const x of [-.95, -.32, .32, .95]) { pole(.035, .7, x, .35, -.23, metal); pole(.035, .7, x, .35, .23, metal); box(.07, .07, .46, x, .73, 0, metal); }
    box(2.3, .06, .06, 0, .04, -.23, metal); box(2.3, .06, .06, 0, .04, .23, metal);
  } else if (kind === 'noticeboard') {
    for (const x of [-.69, .69]) pole(.045, 2.05, x, 1.025, 0, metal);
    box(1.65, 1.04, .1, 0, 1.49, 0, wood); box(1.48, .88, .11, 0, 1.49, .01, 0x9aab99);
    for (const x of [-.46, -.04, .39]) for (const y of [1.31, 1.66]) box(.27, .28, .012, x, y, .073, x === -.04 ? 0xbdb69a : 0xdfd8bf);
    box(1.8, .08, .35, 0, 2.1, 0, metal);
  } else if (kind === 'fence-pier') {
    // Grounded masonry pier matching Main Gate wing piers (total height 2.74 m)
    box(0.64, 0.42, 0.64, 0, 0.21, 0, 0x2d3238);
    box(0.54, 1.98, 0.54, 0, 1.41, 0, 0xf1e8d6);
    box(0.66, 0.12, 0.66, 0, 2.46, 0, 0xf5f1e7);
    add(new THREE.ConeGeometry(0.42, 0.22, 4).rotateY(Math.PI / 4).translate(0, 2.63, 0), 0xf7f1e3);
  } else {
    // Unit-length (1.0 m along local X) masonry perimeter wall bay matching Main Gate wings, scaled by segment length
    box(1.0, 0.36, 0.48, 0, 0.18, 0, 0x2d3238);
    box(1.0, 1.32, 0.36, 0, 1.02, 0, 0xdfd7c5);
    for (const fSign of [-1, 1]) box(0.92, 0.86, 0.025, 0, 1.02, fSign * 0.19, 0xd8cab0);
    box(1.0, 0.14, 0.50, 0, 1.75, 0, 0xf5f1e7);
    box(1.0, 0.045, 0.045, 0, 1.94, 0, 0x1c2120);
    box(1.0, 0.045, 0.045, 0, 2.44, 0, 0x1c2120);
  }
  const merged = mergeGeometries(parts, false); parts.forEach(p => p.dispose()); return merged;
}

const MAIN_GATE_EXCLUSION_RADIUS = 22;
const MAIN_GATE_ISLAND_CLEARANCE = { x: 325.78, z: -69.04, radius: 5.5 };

function outsideCeremonialPlazas(prop) {
  if (prop.kind === 'fence') return true;
  const gatePos = MAIN_GATE_CONFIG.position;
  if (Math.hypot(prop.x - gatePos.x, prop.z - gatePos.z) < MAIN_GATE_EXCLUSION_RADIUS) return false;
  if (Math.hypot(prop.x - MAIN_GATE_ISLAND_CLEARANCE.x, prop.z - MAIN_GATE_ISLAND_CLEARANCE.z) < MAIN_GATE_ISLAND_CLEARANCE.radius) return false;
  for (const monument of MONUMENT_PLACEMENTS) {
    if (Math.hypot(prop.x - monument.x, prop.z - monument.z) < monument.clearRadius) return false;
  }
  return true;
}

function createLampPoolTexture(size = 128) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 228, 162, 1.0)');
  grad.addColorStop(0.42, 'rgba(255, 206, 122, 0.68)');
  grad.addColorStop(0.76, 'rgba(255, 184, 88, 0.24)');
  grad.addColorStop(1.0, 'rgba(255, 184, 88, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function buildScenery(map, options = {}) {
  const sourceProps = options.preparedProps ? structuredClone(options.preparedProps) : planScenery(map, options);
  const props = sourceProps.filter(outsideCeremonialPlazas), group = new THREE.Group(), collisionGroup = new THREE.Group();
  const lightGroup = new THREE.Group();
  lightGroup.name = 'scenery-lamp-lights';
  group.name = 'illustrative-campus-furniture'; collisionGroup.name = 'scenery-colliders'; collisionGroup.visible = false;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .82, metalness: .12 });
  const prototypes = new Map(), buckets = new Map(), colliderMaterial = new THREE.MeshBasicMaterial();
  const transform = new THREE.Object3D();
  for (const p of props) {
    const key = p.kind;
    if (!buckets.has(key)) buckets.set(key, { kind: p.kind, props: [] }); buckets.get(key).props.push(p);
    const d = PROP_DIMENSIONS[p.kind];
    const w = p.width ?? d.width, h = p.height ?? d.height, depth = p.depth ?? d.depth;
    const collider = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), colliderMaterial);
    collider.position.set(p.x, h / 2, p.z); collider.rotation.y = p.yaw; collider.name = p.id;
    collisionGroup.add(collider);
  }
  const meshes = [];
  const pierInstances = [];
  for (const bucket of buckets.values()) {
    if (!prototypes.has(bucket.kind)) prototypes.set(bucket.kind, prototype(bucket.kind));
    const mesh = new THREE.InstancedMesh(prototypes.get(bucket.kind), material, bucket.props.length);
    bucket.props.forEach((p, i) => {
      transform.position.set(p.x, 0, p.z);
      transform.rotation.set(0, p.yaw, 0);
      transform.scale.set(p.kind === 'fence' ? (p.width ?? PROP_DIMENSIONS.fence.width) : 1, 1, 1);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      if (p.kind === 'fence' && p.start && p.end) {
        const len = Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1]);
        const panels = Math.max(1, Math.round(len / 12));
        for (let k = 0; k <= panels; k++) {
          if (k === 0 && !p.hasStartPier) continue;
          if (k === panels && !p.hasEndPier) continue;
          const t = k / panels;
          pierInstances.push({
            x: p.start[0] + (p.end[0] - p.start[0]) * t,
            z: p.start[1] + (p.end[1] - p.start[1]) * t,
            yaw: p.yaw,
          });
        }
      }
    });
    mesh.computeBoundingSphere(); mesh.name = `scenery-${bucket.kind}`; mesh.receiveShadow = true;
    mesh.castShadow = bucket.kind === 'fence';
    mesh.userData.kind = bucket.kind; mesh.userData.props = bucket.props; mesh.userData.nearVisible = true;
    group.add(mesh); meshes.push(mesh);
  }
  if (pierInstances.length) {
    prototypes.set('fence-pier', prototype('fence-pier'));
    const pierMesh = new THREE.InstancedMesh(prototypes.get('fence-pier'), material, pierInstances.length);
    pierInstances.forEach((pier, i) => {
      transform.position.set(pier.x, 0, pier.z);
      transform.rotation.set(0, pier.yaw, 0);
      transform.scale.set(1, 1, 1);
      transform.updateMatrix();
      pierMesh.setMatrixAt(i, transform.matrix);
    });
    pierMesh.computeBoundingSphere();
    pierMesh.name = 'scenery-fence-piers';
    pierMesh.receiveShadow = true;
    pierMesh.castShadow = true;
    pierMesh.userData.kind = 'fence';
    pierMesh.userData.props = pierInstances;
    pierMesh.userData.nearVisible = true;
    group.add(pierMesh);
    meshes.push(pierMesh);
  }

  const lampProps = props.filter(p => p.kind === 'lamp');
  const lampTips = lampProps.map(p => {
    const [x, z] = transformPoint(p.x, p.z, p.yaw, 2.2, 0);
    return { x, y: 3.75, z };
  });
  const pointLights = Array.from({ length: 10 }, (_, idx) => {
    const light = new THREE.PointLight(0xffcf82, 0, 38, 1.45);
    light.name = `scenery-lamp-point-${idx}`;
    light.visible = false;
    if (lampTips[idx]) light.position.set(lampTips[idx].x, lampTips[idx].y, lampTips[idx].z);
    lightGroup.add(light);
    return light;
  });

  let bulbGeometry = null, bulbMaterial = null, bulbMesh = null;
  let poolGeometry = null, poolMaterial = null, poolTexture = null, poolMesh = null;
  let nightBoost = 0;
  let activeLightCount = Math.min(pointLights.length, lampTips.length);

  if (lampProps.length) {
    bulbGeometry = new THREE.BoxGeometry(0.36, 0.03, 0.20).translate(1.05, 3.92, 0);
    bulbMaterial = new THREE.MeshStandardMaterial({
      color: 0xfff0c8,
      emissive: 0xffc864,
      emissiveIntensity: 0,
      roughness: 0.25,
      metalness: 0.0,
    });
    bulbMesh = new THREE.InstancedMesh(bulbGeometry, bulbMaterial, lampProps.length);
    bulbMesh.name = 'scenery-lamp-bulbs';
    bulbMesh.userData.kind = 'lamp';
    bulbMesh.userData.props = lampProps;
    bulbMesh.userData.nearVisible = true;

    poolTexture = createLampPoolTexture();
    poolGeometry = new THREE.PlaneGeometry(15.0, 13.0).rotateX(-Math.PI / 2).translate(3.2, 0.145, 0);
    poolMaterial = new THREE.MeshBasicMaterial({
      color: 0xffd28a,
      map: poolTexture,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    poolMesh = new THREE.InstancedMesh(poolGeometry, poolMaterial, lampProps.length);
    poolMesh.name = 'scenery-lamp-pools';
    poolMesh.renderOrder = 5;
    poolMesh.visible = false;
    poolMesh.userData.kind = 'lamp';
    poolMesh.userData.isLampPool = true;
    poolMesh.userData.props = lampProps;
    poolMesh.userData.nearVisible = true;

    lampProps.forEach((p, i) => {
      transform.position.set(p.x, 0, p.z);
      transform.rotation.set(0, p.yaw, 0);
      transform.scale.set(1, 1, 1);
      transform.updateMatrix();
      bulbMesh.setMatrixAt(i, transform.matrix);
      poolMesh.setMatrixAt(i, transform.matrix);
    });
    bulbMesh.computeBoundingSphere();
    poolMesh.computeBoundingSphere();
    group.add(bulbMesh, poolMesh);
    meshes.push(bulbMesh, poolMesh);
  }

  function applyNightState() {
    const duskRamp = nightBoost > 0.45 ? Math.min(1, (nightBoost - 0.45) / 0.55) : 0;
    if (bulbMaterial) bulbMaterial.emissiveIntensity = duskRamp * 3.0;
    if (poolMaterial) poolMaterial.opacity = duskRamp * 0.72;
    if (poolMesh) poolMesh.visible = poolMesh.userData.nearVisible && duskRamp > 0.01;
    const lightIntensity = nightBoost * 62.0;
    for (let i = 0; i < pointLights.length; i++) {
      pointLights[i].intensity = i < activeLightCount ? lightIntensity : 0;
    }
  }

  const dianaMatrixBackups = [];
  const zeroScaleMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  const tmpRestoreMatrix = new THREE.Matrix4();
  let dianaSuppressed = false;
  let disposed = false;
  function setDianaChattarVisualsSuppressed(suppressed) {
    const next = Boolean(suppressed);
    if (next === dianaSuppressed || disposed) return dianaSuppressed;
    dianaSuppressed = next;
    if (next) {
      dianaMatrixBackups.length = 0;
      for (const mesh of meshes) {
        if (!mesh.isInstancedMesh) continue;
        const list = mesh.userData.props ?? [];
        let changed = false;
        for (let i = 0; i < list.length; i++) {
          const prop = list[i];
          if (!prop?.id || !/^scenery:lamp:diana:/i.test(prop.id)) continue;
          const saved = new THREE.Matrix4();
          mesh.getMatrixAt(i, saved);
          dianaMatrixBackups.push({ mesh, index: i, matrix: saved });
          mesh.setMatrixAt(i, zeroScaleMatrix);
          changed = true;
        }
        if (changed) mesh.instanceMatrix.needsUpdate = true;
      }
    } else {
      const touched = new Set();
      for (const entry of dianaMatrixBackups) {
        tmpRestoreMatrix.copy(entry.matrix);
        entry.mesh.setMatrixAt(entry.index, tmpRestoreMatrix);
        touched.add(entry.mesh);
      }
      dianaMatrixBackups.length = 0;
      for (const mesh of touched) mesh.instanceMatrix.needsUpdate = true;
    }
    return dianaSuppressed;
  }

  collisionGroup.updateMatrixWorld(true);
  return {
    group, lightGroup, collisionGroup, obstacles: props, meshes,
    get dianaChattarSuppressed() { return dianaSuppressed; },
    setDianaChattarVisualsSuppressed,
    boundaryEvidence: { ...structuredClone(CAMPUS_BOUNDARY_EVIDENCE),
      illustrativeFenceCount: props.filter(p => p.kind === 'fence' && p.source === 'illustrative').length,
      illustrativeFenceStatus: 'existing-art-not-verified-wall', physicalPerimeterVerified: false },
    replaceBenchGeometry(geometry, benchMaterial) {
      for (const mesh of meshes.filter(m => m.userData.kind === 'bench')) { mesh.geometry = geometry; mesh.material = benchMaterial; mesh.computeBoundingSphere(); }
      this.importedBench = { geometry, material: benchMaterial };
    },
    setNightLighting(emissiveBoost = 0) {
      nightBoost = Math.max(0, Math.min(1, Number.isFinite(emissiveBoost) ? emissiveBoost : 0));
      applyNightState();
    },
    update(position) {
      if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
      for (const mesh of meshes) {
        const distance = Math.min(...mesh.userData.props.map(p =>
          p.start && p.end ? pointToSegmentDistance([position.x, position.z], p.start, p.end) : Math.hypot(p.x - position.x, p.z - position.z)
        ));
        // Hysteresis prevents small furniture flickering at the detail boundary.
        const threshold = mesh.userData.kind === 'fence'
          ? 450
          : mesh.userData.kind === 'lamp'
            ? (mesh.userData.nearVisible ? 360 : 340)
            : (mesh.userData.nearVisible ? 205 : 180);
        mesh.userData.nearVisible = distance < threshold;
        mesh.visible = mesh.userData.isLampPool
          ? (mesh.userData.nearVisible && nightBoost > 0.45)
          : mesh.userData.nearVisible;
      }
      if (lampTips.length) {
        const nearest = lampTips
          .map((tip, idx) => ({ idx, distSq: (tip.x - position.x) ** 2 + (tip.z - position.z) ** 2 }))
          .sort((a, b) => a.distSq - b.distSq);
        activeLightCount = Math.min(4, pointLights.length, nearest.length);
        const lightsOn = nightBoost > 0.4;
        for (let i = 0; i < pointLights.length; i++) {
          if (lightsOn && i < activeLightCount) {
            const tip = lampTips[nearest[i].idx];
            pointLights[i].position.set(tip.x, tip.y, tip.z);
            pointLights[i].intensity = nightBoost * 62.0;
            pointLights[i].visible = true;
          } else {
            pointLights[i].intensity = 0;
            pointLights[i].visible = false;
          }
        }
      } else {
        activeLightCount = 0;
        for (const light of pointLights) { light.intensity = 0; light.visible = false; }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      meshes.forEach(mesh => mesh.dispose());
      dianaMatrixBackups.length = 0;
      prototypes.forEach(g => g.dispose()); this.importedBench?.geometry.dispose(); this.importedBench?.material.dispose();
      bulbGeometry?.dispose(); bulbMaterial?.dispose();
      poolGeometry?.dispose(); poolMaterial?.dispose(); poolTexture?.dispose();
      for (const light of pointLights) { light.dispose?.(); light.removeFromParent(); }
      lightGroup.clear(); lightGroup.removeFromParent();
      collisionGroup.traverse(m => m.geometry?.dispose()); material.dispose(); colliderMaterial.dispose(); group.clear(); collisionGroup.clear();
    },
  };
}
