import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { wallEdges, chooseEntries, tintGeometry } from './facades.js';
import { hashId, buildingPalette } from './appearance.js';
import { CENTRAL_MOSQUE_ID } from './landmarks/centralMosque.js';
import { CENTRAL_LIBRARY_ID } from './landmarks/centralLibrary.js';
import { AUDITORIUM_ID } from './landmarks/auditorium.js';
import { isAcademicLandmark, ACADEMIC_LANDMARK_IDS } from './landmarks/academicLandmarks.js';
import { isResidentialHallLandmark } from './landmarks/residentialHalls.js';
import { MIR_MOSHARRAF_ID } from './landmarks/mirMosharraf.js';
import { createBuildingSignAtlas } from './proceduralTextures.js';
import { attachVolumetricFogAndHooks } from './shaders/parallaxRelief.js';

const SKIP_SIGN_RE = /^(shed|hut|kiosk|toilets)$/i;
const TALL_ARCADE_KEYS = new Set(['relation/18079379', 'relation/18079381']);
const TELECOM_MAST_IDS = new Set(['18079381', '18079384', '18079379']);

// Authentic Bangla + English titles mapped strictly to OSM building IDs inside campus
const SIGN_LABELS = Object.freeze({
  '532464837': { bn: 'শাহ আজিজুর রহমান হল', en: 'SHAH AZIZUR RAHMAN HALL', bg: '#7b2c2a' },
  '532464846': { bn: 'জুলাই-৩৬ হল', en: 'JULY-36 HALL', bg: '#20523c' },
  '967967197': { bn: 'শহীদ জিয়াউর রহমান হল', en: 'SHAHID ZIAUR RAHMAN HALL', bg: '#1e4663' },
  '532464760': { bn: 'লালন শাহ হল', en: 'LALON SHAH HALL', bg: '#69342e' },
  '532464712': { bn: 'সাদ্দাম হোসেন হল', en: 'SADDAM HOSSAIN HALL', bg: '#73352f' },
  '970015482': { bn: 'উম্মুল মু\'মিনীন আয়েশা সিদ্দিকা হল', en: 'AISHA SIDDIQA HALL', bg: '#7d3b4d' },
  '970015480': { bn: 'খালেদা জিয়া হল', en: 'KHALEDA ZIA HALL', bg: '#204e68' },
  '967967198': { bn: 'শহীদ আনাস হল', en: 'SHAHID ANAS HALL', bg: '#7d4b24' },
  '18079382': { bn: 'রবীন্দ্র-নজরুল কলা ভবন', en: 'RABINDRA-NAZRUL ARTS BLDG', bg: '#5e2329' },
  '18079379': { bn: 'ফলিত বিজ্ঞান ও প্রযুক্তি অনুষদ', en: 'APPLIED SCIENCE & TECH', bg: '#124839' },
  '18079384': { bn: 'ইবনে সিনা বিজ্ঞান ভবন', en: 'IBN SINA SCIENCE BLDG', bg: '#1b4754' },
  '18079381': { bn: 'অনুষদ ভবন', en: 'FACULTY BUILDING', bg: '#6f1f26' },
  '1317423240': { bn: 'মীর মশাররফ হোসেন একাডেমিক ভবন', en: 'MIR MOSHARRAF HOSSAIN BLDG', bg: '#184438' },
  '18079386': { bn: 'ব্যবসায় প্রশাসন অনুষদ', en: 'BUSINESS ADMINISTRATION', bg: '#1c3b5e' },
  '7650711': { bn: 'বীরশ্রেষ্ঠ হামিদুর রহমান মিলনায়তন', en: 'CENTRAL AUDITORIUM (TSC)', bg: '#752925' },
  '18079380': { bn: 'প্রশাসন ভবন', en: 'ADMINISTRATION BUILDING', bg: '#0e4134' },
  '929202651': { bn: 'নতুন প্রশাসন ভবন', en: 'NEW ADMIN BUILDING', bg: '#0e4134' },
  '532464097': { bn: 'কেন্দ্রীয় গ্রন্থাগার', en: 'CENTRAL LIBRARY', bg: '#6b1d24' },
  '532464636': { bn: 'কেন্দ্রীয় ক্যাফেটেরিয়া', en: 'CENTRAL CAFETERIA', bg: '#7a3326' },
  '970122772': { bn: 'কেন্দ্রীয় জিমনেসিয়াম', en: 'CENTRAL GYMNASIUM', bg: '#1d4c5c' },
  '1468680463': { bn: 'মেডিকেল সেন্টার', en: 'IU MEDICAL CENTRE', bg: '#4c6278' },
  '1317423241': { bn: 'আইআইইআর ভবন', en: 'IIER BUILDING', bg: '#1c445c' },
  '1317423257': { bn: 'উপাচার্যের বাসভবন', en: 'VC RESIDENCY', bg: '#164538' },
  '929434313': { bn: 'অতিথি ভবন', en: 'IU GUEST HOUSE', bg: '#1d4942' },
  '929433965': { bn: 'নতুন শিক্ষক ডরমিটরি', en: 'TEACHER DORMITORY', bg: '#2d3f54' },
  '930117137': { bn: 'শিক্ষক ডরমিটরি-২', en: 'TEACHER DORMITORY 2', bg: '#2d3f54' },
  '1317423300': { bn: 'জিয়া হল মসজিদ', en: 'JIA HALL MOSQUE', bg: '#14523c' },
  '532465115': { bn: 'ডাকঘর', en: 'IU POST OFFICE', bg: '#6f2e24' },
  '532464653': { bn: 'বাস গ্যারেজ', en: 'IU BUS GARAGE', bg: '#2e3e4d' },
  '1317423253': { bn: 'নির্মাণাধীন নতুন ভবন', en: 'NEW BUILDING', bg: '#3e4a52' },
  '1317423254': { bn: 'নির্মাণাধীন নতুন ভবন', en: 'NEW BUILDING', bg: '#3e4a52' },
  '1317423259': { bn: 'কেন্দ্রীয় মসজিদ', en: 'CENTRAL MOSQUE', bg: '#0d4e36' },
});

function prepPart(geo, colorHex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (g.getAttribute('uv1')) g.deleteAttribute('uv1');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  tintGeometry(g, colorHex);
  return g;
}

function mergeParts(parts) {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge IU arch kit part');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** 1. Split AC outdoor condenser unit (+Z faces outward away from wall; origin on wall plane). */
function buildACUnitGeometry() {
  const parts = [];
  // Wall mounting L-brackets
  for (const sx of [-0.28, 0.28]) {
    parts.push(prepPart(new THREE.BoxGeometry(0.05, 0.05, 0.34).translate(sx, -0.26, 0.17), 0x626b70));
    parts.push(prepPart(new THREE.BoxGeometry(0.05, 0.32, 0.04).translate(sx, -0.40, 0.02), 0x626b70));
  }
  // Cabinet body (slightly weathered off-white)
  parts.push(prepPart(new THREE.BoxGeometry(0.84, 0.56, 0.30).translate(0, 0.04, 0.19), 0xe6e3da));
  // Recessed dark fan grille disc + outer frame ring
  parts.push(prepPart(new THREE.CylinderGeometry(0.21, 0.21, 0.03, 10).rotateX(Math.PI / 2).translate(-0.14, 0.04, 0.335), 0x262c30));
  parts.push(prepPart(new THREE.BoxGeometry(0.24, 0.42, 0.02).translate(0.24, 0.04, 0.345), 0xd4d0c4));
  // Insulated copper/foam drip pipe stub curving back to wall
  parts.push(prepPart(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 5).rotateX(Math.PI / 2).translate(0.36, -0.14, 0.10), 0x3b3f42));
  return mergeParts(parts);
}

/** 2. Gazi/RFL ribbed HDPE cylindrical overhead water tank on steel/brick riser frame (y=0 base). */
function buildWaterTankGeometry() {
  const parts = [];
  // Steel riser legs + cross brace deck (height 0.42 m)
  for (const [lx, lz] of [[-0.50, -0.50], [0.50, -0.50], [0.50, 0.50], [-0.50, 0.50]]) {
    parts.push(prepPart(new THREE.BoxGeometry(0.09, 0.44, 0.09).translate(lx, 0.22, lz), 0x6e7375));
  }
  parts.push(prepPart(new THREE.BoxGeometry(1.18, 0.09, 1.18).translate(0, 0.44, 0), 0x8e928f));
  // Ribbed HDPE tank body (tinted via instanceColor to black/cobalt-blue/concrete!)
  parts.push(prepPart(new THREE.CylinderGeometry(0.60, 0.60, 1.18, 8).translate(0, 1.07, 0), 0xffffff));
  for (const ry of [0.72, 1.07, 1.42]) {
    parts.push(prepPart(new THREE.CylinderGeometry(0.635, 0.635, 0.08, 8).translate(0, ry, 0), 0xebebeb));
  }
  // Stepped dome shoulder + inspection lid
  parts.push(prepPart(new THREE.CylinderGeometry(0.50, 0.60, 0.16, 8).translate(0, 1.74, 0), 0xffffff));
  parts.push(prepPart(new THREE.CylinderGeometry(0.24, 0.24, 0.09, 6).translate(0, 1.86, 0), 0xdadada));
  return mergeParts(parts);
}

/** 3. Concrete brise-soleil sun-breaker louver screen (+Z outward, mounted on wall plane). */
function buildBriseSoleilGeometry() {
  const parts = [];
  // Side frame rails
  for (const sx of [-0.90, 0.90]) {
    parts.push(prepPart(new THREE.BoxGeometry(0.10, 1.56, 0.28).translate(sx, 0, 0.14), 0xded9cc));
  }
  // Top & bottom frame sills
  parts.push(prepPart(new THREE.BoxGeometry(1.90, 0.09, 0.30).translate(0, 0.78, 0.15), 0xe6e1d4));
  parts.push(prepPart(new THREE.BoxGeometry(1.90, 0.08, 0.26).translate(0, -0.78, 0.13), 0xcac4b6));
  // 4 angled horizontal louver blades
  for (let i = 0; i < 4; i++) {
    const y = -0.46 + i * 0.31;
    parts.push(prepPart(new THREE.BoxGeometry(1.74, 0.055, 0.22).rotateX(0.32).translate(0, y, 0.14), 0xd8d3c6));
  }
  // 2 slender vertical divider mullions
  for (const vx of [-0.30, 0.30]) {
    parts.push(prepPart(new THREE.BoxGeometry(0.05, 1.48, 0.18).translate(vx, 0, 0.09), 0xcbc6b8));
  }
  return mergeParts(parts);
}

/** 4. Ground entrance approach stairs/threshold landing (rise <= 0.30 m, flush skirt at y = -0.02). */
function buildEntryStairsGeometry() {
  const parts = [];
  // Wide top threshold landing flush with entrance plinth (height 0.28 m)
  parts.push(prepPart(new THREE.BoxGeometry(3.2, 0.30, 0.72).translate(0, 0.13, 0.36), 0x9c988d));
  // Middle step
  parts.push(prepPart(new THREE.BoxGeometry(3.4, 0.20, 0.42).translate(0, 0.08, 0.90), 0xada99e));
  // Bottom step skirt buried -0.02 m into ground (zero air gap!)
  parts.push(prepPart(new THREE.BoxGeometry(3.6, 0.11, 0.40).translate(0, 0.035, 1.28), 0xbbb6aa));
  // Low side cheek curbs
  for (const sx of [-1.66, 1.66]) {
    parts.push(prepPart(new THREE.BoxGeometry(0.16, 0.32, 1.38).translate(sx, 0.14, 0.69), 0x868277));
  }
  return mergeParts(parts);
}

/** 5. Rooftop detail cluster: telecom lattice mast + parabolic dish + vent pipe (y=0 base). */
function buildRooftopClusterGeometry() {
  const parts = [];
  // Concrete footing pad
  parts.push(prepPart(new THREE.BoxGeometry(1.5, 0.18, 1.5).translate(0, 0.09, 0), 0xa8a498));
  // 4-leg tapered galvanized telecom lattice mast (matches science-faculty-01 & arts-faculty-01!)
  for (const [lx, lz, tx, tz] of [
    [-0.42, -0.42, -0.14, -0.14],
    [0.42, -0.42, 0.14, -0.14],
    [0.42, 0.42, 0.14, 0.14],
    [-0.42, 0.42, -0.14, 0.14],
  ]) {
    const leg = new THREE.CylinderGeometry(0.035, 0.055, 5.2, 5);
    leg.translate((lx + tx) * 0.5, 2.75, (lz + tz) * 0.5);
    parts.push(prepPart(leg, 0x9aa2a8));
  }
  for (const y of [1.1, 2.3, 3.5, 4.7]) {
    const w = 0.84 - (y / 5.2) * 0.52;
    parts.push(prepPart(new THREE.BoxGeometry(w, 0.05, 0.05).translate(0, y, w * 0.5), 0x7e878e));
    parts.push(prepPart(new THREE.BoxGeometry(w, 0.05, 0.05).translate(0, y, -w * 0.5), 0x7e878e));
    parts.push(prepPart(new THREE.BoxGeometry(0.05, 0.05, w).translate(w * 0.5, y, 0), 0x7e878e));
    parts.push(prepPart(new THREE.BoxGeometry(0.05, 0.05, w).translate(-w * 0.5, y, 0), 0x7e878e));
  }
  // White parabolic microwave dish mounted on mast side
  parts.push(prepPart(new THREE.CylinderGeometry(0.46, 0.10, 0.16, 10).rotateX(Math.PI * 0.42).translate(0.48, 2.8, 0.28), 0xebeae4));
  // Small red aviation warning beacon finial
  parts.push(prepPart(new THREE.SphereGeometry(0.09, 6, 5).translate(0, 5.45, 0), 0xcc3024));
  return mergeParts(parts);
}

/** Checks a 2D point + corner clearance box strictly inside solid building roof (never in courtyard holes). */
function isSafeRoofSpot(cx, cz, polygon, clearance) {
  const probe = [
    [cx, cz],
    [cx - clearance, cz - clearance],
    [cx + clearance, cz - clearance],
    [cx + clearance, cz + clearance],
    [cx - clearance, cz + clearance],
  ];
  for (const pt of probe) {
    if (!pointInPolygon(pt, polygon)) return false;
  }
  for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      if (pointToSegmentDistance([cx, cz], ring[i - 1], ring[i]) < clearance) return false;
    }
  }
  return true;
}

function collectRoofSpots(polygon, count, clearance, avoid = []) {
  const outer = polygon[0];
  if (!outer || outer.length < 4) return [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of outer) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (maxX - minX < clearance * 2 || maxZ - minZ < clearance * 2) return [];
  const candidates = [];
  const steps = 14;
  for (let ix = 1; ix < steps; ix++) {
    for (let iz = 1; iz < steps; iz++) {
      const cx = minX + ((maxX - minX) * ix) / steps;
      const cz = minZ + ((maxZ - minZ) * iz) / steps;
      if (!isSafeRoofSpot(cx, cz, polygon, clearance)) continue;
      if (avoid.some((a) => Math.hypot(cx - a[0], cz - a[1]) < clearance + 1.8)) continue;
      let room = Infinity;
      for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
        room = Math.min(room, pointToSegmentDistance([cx, cz], ring[i - 1], ring[i]));
      }
      candidates.push({ x: cx, z: cz, room });
    }
  }
  candidates.sort((a, b) => b.room - a.room);
  const chosen = [];
  for (const c of candidates) {
    if (chosen.length >= count) break;
    if (chosen.some((o) => Math.hypot(c.x - o.x, c.z - o.z) < clearance * 2.2)) continue;
    chosen.push(c);
  }
  return chosen;
}

/**
 * Instanced IU Architectural Kit — EXACTLY 6 draw calls total covering all 57 campus footprints:
 * 1. `iu-kit-ac-units`
 * 2. `iu-kit-water-tanks`
 * 3. `iu-kit-brise-soleil`
 * 4. `iu-kit-entry-stairs`
 * 5. `iu-kit-rooftop-details`
 * 6. `iu-kit-signboards` (single Bangla + English UV atlas across 32 named + 4 generic slots!)
 */
export function buildIUArchKit(mapData = {}, { uniforms = null, preset = {} } = {}) {
  const group = new THREE.Group();
  group.name = 'iu-architectural-kit';
  const buildings = mapData.buildings ?? [];
  const roads = mapData.roads ?? [];
  const entrances = mapData.entrances ?? [];
  const density = Number.isFinite(preset.archKitDensity) ? preset.archKitDensity : 1.0;

  const acTransforms = [];
  const tankTransforms = [];
  const briseTransforms = [];
  const stairTransforms = [];
  const rooftopTransforms = [];
  const signTransforms = [];

  const dummy = new THREE.Object3D();
  const pushEdgeMatrix = (list, edge, d, y, outward, scale = 1, extra = null) => {
    const p = edge.at(d, y, outward);
    dummy.position.set(p[0], p[1], p[2]);
    dummy.rotation.set(0, Math.atan2(edge.nx, edge.nz), 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    list.push({ matrix: dummy.matrix.clone(), extra });
  };

  for (const building of buildings) {
    if (!Array.isArray(building.polygons) || !building.polygons.length) continue;
    const id = String(building.id ?? '');
    const tag = String(building.tags?.building ?? '');
    const isCentralMosque = building.osmType === 'way' && id === CENTRAL_MOSQUE_ID;
    const isAuditorium = building.osmType === 'relation' && id === AUDITORIUM_ID;
    const isCentralLibrary = building.osmType === 'way' && id === CENTRAL_LIBRARY_ID;
    const isAdministration = building.osmType === 'relation' && id === ACADEMIC_LANDMARK_IDS.administration;
    const isTallArcade = building.osmType ? TALL_ARCADE_KEYS.has(`${building.osmType}/${id}`) : false;
    const height = Number.isFinite(building.height) ? building.height : 6.4;
    const floors = Math.max(1, Math.floor((height + 1e-4) / 3.2));
    const seed = hashId(id);
    const entries = chooseEntries(building, roads, entrances);
    const primaryEntry = entries[0] ?? null;

    // 1. Entry stairs (skip Central Mosque, Auditorium, Central Library & Administration GLBs which carry their own entrances)
    if (!isCentralMosque && !isAuditorium && !isCentralLibrary && !isAdministration && height >= 4.5 && primaryEntry && !SKIP_SIGN_RE.test(tag)) {
      const e = primaryEntry.edge;
      const room = Math.min(primaryEntry.distance, e.length - primaryEntry.distance);
      if (room >= 1.7) {
        pushEdgeMatrix(stairTransforms, e, primaryEntry.distance, 0, 0.02, Math.min(1.15, room / 2.2));
      }
    }

    // 2. Bangla + English Building Signboard strictly above entrance canopy (y >= 3.35 m)
    if (!isCentralMosque && !isAuditorium && !isCentralLibrary && !isAdministration && primaryEntry && height >= 4.2 && !SKIP_SIGN_RE.test(tag)) {
      const e = primaryEntry.edge;
      const room = Math.min(primaryEntry.distance, e.length - primaryEntry.distance);
      if (room >= 1.8) {
        const signKey = SIGN_LABELS[id] ? id : (
          /hall|dorm/i.test(building.name ?? '') ? '__generic_hall'
            : /admin|office/i.test(building.name ?? '') ? '__generic_admin'
              : /faculty|academic|science|arts|iier/i.test(building.name ?? '') ? '__generic_academic'
                : '__generic_campus'
        );
        const signY = Math.min(height - 0.55, Math.max(3.55, 3.35 + (id === '532464097' ? 0.35 : 0.15)));
        pushEdgeMatrix(signTransforms, e, primaryEntry.distance, signY, 0.96, Math.min(1.08, Math.max(0.75, room / 2.6)), signKey);
      }
    }

    // 3. AC outdoor condensers & brise-soleil louvers — strictly aligned to regular facades.js window bays!
    // Never paste generic kit props onto bespoke landmarks (Auditorium, Library, Halls, Academic Landmarks, Mir Mosharraf).
    const isBespokeLandmark = isCentralMosque || isTallArcade
      || (building.osmType === 'way' && (id === CENTRAL_LIBRARY_ID || id === MIR_MOSHARRAF_ID))
      || (building.osmType === 'relation' && id === AUDITORIUM_ID)
      || isAcademicLandmark(building) || isResidentialHallLandmark(building);
    if (!isBespokeLandmark && floors >= 2 && !SKIP_SIGN_RE.test(tag)) {
      const polygon = building.polygons[0];
      const palette = buildingPalette(building);
      const bay = palette.kind === 'academic' ? 3.4 : palette.kind === 'residential' ? 2.9 : 3.2;
      const edges = wallEdges(polygon).filter((e) => !e.ringIndex && e.length >= 6.8);
      for (let ei = 0; ei < edges.length; ei++) {
        const e = edges[ei];
        const count = Math.max(1, Math.floor((e.length - 1) / bay));
        if (count < 2) continue;
        const spacing = e.length / count;
        const half = Math.min(0.62, spacing * 0.25);
        const edgeDoors = entries.filter(en => en.edge.ringIndex === e.ringIndex && en.edge.a[0] === e.a[0] && en.edge.a[1] === e.a[1]);
        for (let w = 0; w < count; w++) {
          const center = (w + 0.5) * spacing;
          if (edgeDoors.some(dr => Math.abs(dr.distance - center) < half + 1.4)) continue;
          const roll = ((seed + ei * 17 + w * 31) >>> 0) % 100;
          const f = 1 + ((seed + w + ei) % Math.max(1, floors - 1));
          const y0 = f * 3.2 + 1.05;
          const y1 = Math.min(height - 0.55, y0 + 1.35);
          if (y1 - y0 < 0.9) continue;
          if (roll < Math.round(28 * density) && acTransforms.length < 240) {
            // Tucked neatly beneath the window sill, centered on the bay
            pushEdgeMatrix(acTransforms, e, center, y0 - 0.42, 0.045, 0.85);
          } else if (roll >= 62 && roll < Math.round(62 + 24 * density) && Math.abs(e.nx) > 0.45 && briseTransforms.length < 180) {
            // Aligned squarely over the actual window opening on sun-facing east/west walls
            pushEdgeMatrix(briseTransforms, e, center, (y0 + y1) * 0.5, 0.055, Math.min(1.0, (half * 2 + 0.12) / 1.45));
          }
        }
      }
    }

    // 4. Rooftop ribbed black/blue overhead water tanks & telecom lattice masts (strictly inside solid roof!)
    if (!isCentralMosque && height >= 6.4 && !SKIP_SIGN_RE.test(tag)) {
      const polygon = building.polygons[0];
      const tankCount = height >= 12 ? 3 : height >= 9 ? 2 : 1;
      const tankSpots = collectRoofSpots(polygon, tankCount, 1.65);
      tankSpots.forEach((spot, ti) => {
        // Offset away from exact center where buildingKit seats single mumty core
        const ox = spot.x + ((ti % 2 === 0 ? 1 : -1) * 0.45);
        const oz = spot.z + (ti > 1 ? 0.55 : -0.45);
        if (!isSafeRoofSpot(ox, oz, polygon, 1.15)) return;
        dummy.position.set(ox, height, oz);
        dummy.rotation.set(0, ((seed + ti * 7) % 8) * (Math.PI / 4), 0);
        dummy.scale.setScalar(0.92 + (ti % 2) * 0.14);
        dummy.updateMatrix();
        const colorRoll = (seed + ti * 5) % 3;
        const tankHex = colorRoll === 0 ? 0x1e252c : colorRoll === 1 ? 0x1c549a : 0xb8b5ab;
        tankTransforms.push({ matrix: dummy.matrix.clone(), extra: tankHex });
      });

      const wantMast = TELECOM_MAST_IDS.has(id) || (height >= 12.8 && (seed % 4 === 0));
      if (wantMast && rooftopTransforms.length < 85) {
        const mastSpots = collectRoofSpots(polygon, 1, 2.25, tankSpots.map((t) => [t.x, t.z]));
        if (mastSpots.length) {
          const s = mastSpots[0];
          dummy.position.set(s.x, height, s.z);
          dummy.rotation.set(0, (seed % 4) * (Math.PI / 2), 0);
          dummy.scale.setScalar(TELECOM_MAST_IDS.has(id) ? 1.25 : 0.85);
          dummy.updateMatrix();
          rooftopTransforms.push({ matrix: dummy.matrix.clone(), extra: null });
        }
      }
    }
  }

  const ownedGeos = [];
  const ownedMats = [];
  const meshes = [];
  const solidMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.18,
    envMapIntensity: 0.38,
  });
  if (uniforms) {
    attachVolumetricFogAndHooks(solidMat, uniforms, {
      cacheKey: 'iu-solid-weathered',
      groundAO: true,
      weathering: true,
    });
  }
  ownedMats.push(solidMat);

  const makeInstanced = (name, geo, list, { castShadow = false, receiveShadow = true, colorByExtra = false } = {}) => {
    if (!list.length) {
      geo.dispose();
      return null;
    }
    const mesh = new THREE.InstancedMesh(geo, solidMat, list.length);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    const c = new THREE.Color();
    for (let i = 0; i < list.length; i++) {
      mesh.setMatrixAt(i, list[i].matrix);
      if (colorByExtra && list[i].extra != null) {
        c.setHex(list[i].extra);
        mesh.setColorAt(i, c);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    group.add(mesh);
    ownedGeos.push(geo);
    meshes.push(mesh);
    return mesh;
  };

  const acMesh = makeInstanced('iu-kit-ac-units', buildACUnitGeometry(), acTransforms, { castShadow: false });
  makeInstanced('iu-kit-water-tanks', buildWaterTankGeometry(), tankTransforms, { castShadow: false, colorByExtra: true });
  const briseMesh = makeInstanced('iu-kit-brise-soleil', buildBriseSoleilGeometry(), briseTransforms, { castShadow: false });
  const stairMesh = makeInstanced('iu-kit-entry-stairs', buildEntryStairsGeometry(), stairTransforms, { castShadow: false });
  makeInstanced('iu-kit-rooftop-details', buildRooftopClusterGeometry(), rooftopTransforms, { castShadow: false });

  // Precompute wall-detail positions once for cheap distance gating (hides tiny AC/louvers/stairs when far from buildings).
  const detailCenters = [];
  const tmpPos = new THREE.Vector3();
  for (const list of [acTransforms, briseTransforms, stairTransforms]) {
    for (let i = 0; i < list.length; i += 2) {
      tmpPos.setFromMatrixPosition(list[i].matrix);
      detailCenters.push([tmpPos.x, tmpPos.z]);
    }
  }

  // 6. Single-draw-call Bangla + English Signboard Atlas
  let signAtlasTex = null;
  if (signTransforms.length) {
    const atlasEntries = Object.entries(SIGN_LABELS).map(([key, v]) => ({ key, bn: v.bn, en: v.en, bg: v.bg }));
    const signW = (preset.textureSize ?? 512) >= 1024 ? 2048 : 1024;
    const signH = 1024;
    const atlas = createBuildingSignAtlas(atlasEntries, signW, signH, preset.anisotropy ?? 4);
    const signGeo = new THREE.PlaneGeometry(3.4, 0.86);
    const rectArr = new Float32Array(signTransforms.length * 4);
    for (let i = 0; i < signTransforms.length; i++) {
      const k = signTransforms[i].extra;
      const r = atlas?.rects?.get(k) ?? atlas?.rects?.get('__generic_campus') ?? [0, 0, 1, 1];
      rectArr[i * 4] = r[0];
      rectArr[i * 4 + 1] = r[1];
      rectArr[i * 4 + 2] = r[2];
      rectArr[i * 4 + 3] = r[3];
    }
    signGeo.setAttribute('aAtlasRect', new THREE.InstancedBufferAttribute(rectArr, 4));
    signAtlasTex = atlas?.texture ?? null;
    const signMat = new THREE.MeshStandardMaterial({
      color: signAtlasTex ? 0xffffff : 0x6b1d24,
      map: signAtlasTex,
      roughness: 0.42,
      metalness: 0.14,
      side: THREE.DoubleSide,
    });
    if (signAtlasTex) {
      signMat.customProgramCacheKey = () => 'iu-signboard-atlas';
      signMat.onBeforeCompile = (shader) => {
        shader.vertexShader = `attribute vec4 aAtlasRect;\nvarying vec2 vSignUv;\n` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>\nvSignUv = mix(aAtlasRect.xy, aAtlasRect.zw, uv);`
        );
        shader.fragmentShader = `varying vec2 vSignUv;\n` + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP\n  vec4 sampledDiffuseColor = texture2D( map, vSignUv );\n  diffuseColor *= sampledDiffuseColor;\n#endif`
        );
      };
    }
    const signMesh = new THREE.InstancedMesh(signGeo, signMat, signTransforms.length);
    signMesh.name = 'iu-kit-signboards';
    signMesh.castShadow = false;
    signMesh.receiveShadow = true;
    for (let i = 0; i < signTransforms.length; i++) signMesh.setMatrixAt(i, signTransforms[i].matrix);
    signMesh.instanceMatrix.needsUpdate = true;
    signMesh.computeBoundingBox();
    signMesh.computeBoundingSphere();
    group.add(signMesh);
    ownedGeos.push(signGeo);
    ownedMats.push(signMat);
    meshes.push(signMesh);
  }

  let disposed = false;
  function update(viewerPos) {
    if (disposed || !viewerPos || !Number.isFinite(viewerPos.x) || !Number.isFinite(viewerPos.z)) return;
    if (!detailCenters.length) return;
    const near = detailCenters.some(([cx, cz]) => Math.hypot(viewerPos.x - cx, viewerPos.z - cz) < 130);
    if (acMesh) acMesh.visible = near;
    if (briseMesh) briseMesh.visible = near;
    if (stairMesh) stairMesh.visible = near;
  }
  return {
    group,
    meshes,
    update,
    diagnostics: {
      drawCalls: meshes.length,
      acUnits: acTransforms.length,
      waterTanks: tankTransforms.length,
      briseSoleil: briseTransforms.length,
      entryStairs: stairTransforms.length,
      rooftopDetails: rooftopTransforms.length,
      signboards: signTransforms.length,
      collisionObjects: 0,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of meshes) m.dispose?.();
      for (const g of ownedGeos) g.dispose?.();
      for (const m of ownedMats) m.dispose?.();
      signAtlasTex?.dispose?.();
      group.removeFromParent();
      group.clear();
    },
  };
}
