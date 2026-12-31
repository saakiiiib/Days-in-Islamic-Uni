import { buildActivityHubs } from '../activity/hubs.js';
import { routeSample } from '../vehicle/routes.js';
import { vansOverlap, overlapBound } from '../vehicle/contacts.js';
import { VAN_CONFIG } from '../vehicle/controller.js';
import { SHUTTLE_CONFIG } from '../vehicle/shuttleModel.js';
import * as THREE from 'three';
import { LAND_COLORS } from './appearance.js';
import { wallEdges, chooseEntries } from './facades.js';
import { findPickupCandidates } from '../vehicle/fleet.js';
import { pointInMultiPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { MAIN_GATE_CONFIG } from './mainGate.js';
import { AUDITORIUM_ID } from './landmarks/auditorium.js';
import { CENTRAL_LIBRARY_ID } from './landmarks/centralLibrary.js';
import { createCroppedPBRTextureSet, forceTriplanarUVs } from './waveAVisuals.js';
import {
  createBangladeshiCycleVanProp,
  createParkedCampusCoachProp,
} from './waveCVehicleProps.js';

const PLACE_BUILDING_ID_TO_SLUG = Object.freeze({
  [AUDITORIUM_ID]: 'birshreshtha-hamidur-rahman-auditorium',
  '18079379': 'faculty-of-applied-science-and-technology',
  '18079380': 'administration-building',
  '18079381': 'faculty-building',
  '18079382': 'rabindra-nazrul-arts-building',
  '18079384': 'ibn-sina-science-building',
  '18079386': 'business-administration-building',
  [CENTRAL_LIBRARY_ID]: 'central-library',
  '532464636': 'central-cafeteria',
  '532464712': 'saddam-hossain-hall',
  '532464760': 'lalon-shah-hall',
  '532464837': 'shah-azizur-rahman-hall',
  '532464846': 'july-36-hall',
  '929202651': 'new-administrative-building',
  '930117137': 'teacher-dormitory-2',
  '967967197': 'shahid-ziaur-rahman-hall',
  '967967198': 'shahid-anas-hall',
  '970015480': 'khaleda-zia-hall',
  '970015482': 'ummul-mumineen-aisha-siddiqa-hall',
  '970122772': 'central-gymnasium',
  '1317423240': 'mir-mosharraf-hossain-academic-building',
  '1317423241': 'iier-building',
  '1317423257': 'vc-residency',
  '1317423259': 'central-mosque',
  '1468680463': 'islamic-university-medical-centre',
});

const PLACE_KEYWORD_TO_SLUG = [
  [/main gate|প্রধান ফটক/i, 'main-gate'],
  [/diana chattar|ডায়না চত্বর/i, 'diana-chattar'],
  [/mukto bangla|মুক্ত বাংলা/i, 'mukto-bangla'],
  [/shaheed minar|শহীদ মিনার/i, 'shaheed-minar'],
  [/smriti soudho|স্মৃতিসৌধ/i, 'smriti-soudho'],
  [/sotota fountain|সততা/i, 'sotota-fountain'],
  [/mofiz lake|iu lake|lake road|পুকুর/i, 'mofiz-lake'],
  [/kushtia-jhenaidah|highway|paradise road/i, '00-roads'],
  [/banyan|bottola|garden|orchard|cricket|football/i, '00-campus-life'],
  [/central mosque|কেন্দ্রীয় মসজিদ/i, 'central-mosque'],
  [/central library|কেন্দ্রীয় গ্রন্থাগার/i, 'central-library'],
  [/auditorium|মিলনায়তন/i, 'birshreshtha-hamidur-rahman-auditorium'],
  [/cafeteria|ক্যাফেটেরিয়া/i, 'central-cafeteria'],
  [/gymnasium/i, 'central-gymnasium'],
  [/medical centre|মেডিকেল/i, 'islamic-university-medical-centre'],
  [/business administration|bba/i, 'business-administration-building'],
  [/applied science|fast/i, 'faculty-of-applied-science-and-technology'],
  [/ibn sina|ইবনে সিনা/i, 'ibn-sina-science-building'],
  [/rabindra|রবীন্দ্র/i, 'rabindra-nazrul-arts-building'],
  [/mir mosharraf|মীর মোশাররফ/i, 'mir-mosharraf-hossain-academic-building'],
  [/faculty building|অনুষদ ভবন/i, 'faculty-building'],
  [/new administrative|নতুন প্রশাসন/i, 'new-administrative-building'],
  [/admin building|প্রশাসন ভবন/i, 'administration-building'],
  [/shah azizur|bangabandhu/i, 'shah-azizur-rahman-hall'],
  [/lalon shah|লালন শাহ/i, 'lalon-shah-hall'],
  [/shahid ziaur|জিয়াউর রহমান/i, 'shahid-ziaur-rahman-hall'],
  [/saddam hossain|সাদ্দাম হোসেন/i, 'saddam-hossain-hall'],
  [/khaleda zia|খালেদা জিয়া/i, 'khaleda-zia-hall'],
  [/july-36|জুলাই-৩৬|hasina/i, 'july-36-hall'],
  [/shahid anas|আনাছ|আনাস/i, 'shahid-anas-hall'],
  [/aisha siddiqa|আয়েশা সিদ্দিকা/i, 'ummul-mumineen-aisha-siddiqa-hall'],
];

/** Maps an OSM place object cleanly to its baked texture `landmark_slug`. */
export function resolvePlaceAssetSlug(place) {
  if (!place) return null;
  if (place.landmarkSlug) return place.landmarkSlug;
  const bid = place.buildingId != null ? String(place.buildingId) : null;
  if (bid && PLACE_BUILDING_ID_TO_SLUG[bid]) return PLACE_BUILDING_ID_TO_SLUG[bid];
  const text = [place.name, place.displayName, place.names?.en, place.names?.bn, ...(place.aliases ?? [])]
    .filter(Boolean)
    .join(' ');
  for (const [pattern, slug] of PLACE_KEYWORD_TO_SLUG) {
    if (pattern.test(text)) return slug;
  }
  if (place.kind === 'water') return 'mofiz-lake';
  if (place.kind === 'roads') return '00-roads';
  if (place.kind === 'greens') return '00-campus-life';
  return 'islamic-university-main';
}

/** Resolves a GitHub Pages-safe relative/subpath `.webp` URL for a landmark card / place-finder thumbnail. */
export function getPlaceThumbnailUrl(place, assetLoader) {
  if (!assetLoader || assetLoader.disposed || !assetLoader.manifest) return null;
  const slug = resolvePlaceAssetSlug(place);
  if (!slug) return null;
  const preferredRoles = place.kind === 'roads'
    ? ['road-projection', 'aerial-layout']
    : place.kind === 'entrance'
      ? ['albedo-facade', 'decal-signage']
      : ['albedo-facade', 'prop-sculpture', 'aerial-facade'];
  let record = null;
  for (const role of preferredRoles) {
    record = assetLoader.getPrimaryAsset(slug, role);
    if (record) break;
  }
  if (!record) record = assetLoader.getPrimaryAsset(slug);
  if (!record?.webgl_urls) return null;
  const raw = record.webgl_urls.albedo ?? record.webgl_urls.decal ?? record.webgl_urls.skybox;
  return raw ? assetLoader.resolveTextureUrl(raw) : null;
}

async function safeLoadTex(assetLoader, stem, field = 'albedo', opts = {}) {
  const rec = assetLoader?.assetsByStem?.get(stem);
  const url = rec?.webgl_urls?.[field] ?? rec?.webgl_urls?.albedo;
  if (!url) return null;
  try {
    return await assetLoader.loadTexture(url, { paceUpload: true, ...opts });
  } catch {
    return null;
  }
}

async function safeLoadPBR(assetLoader, stem, opts = {}) {
  const { includeAlbedo = true, repeat, clamp = false, paceUpload = true } = opts;
  const rec = assetLoader?.assetsByStem?.get(stem);
  const urls = rec?.webgl_urls;
  if (!urls) return { albedo: null, normal: null, roughness: null };
  const load = (u, isSRGB) =>
    u ? assetLoader.loadTexture(u, { isSRGB, repeat, clamp, paceUpload }).catch(() => null) : Promise.resolve(null);
  const [albedo, normal, roughness] = await Promise.all([
    includeAlbedo ? load(urls.albedo, true) : Promise.resolve(null),
    load(urls.normal, false),
    load(urls.roughness, false),
  ]);
  return { albedo, normal, roughness };
}

const PARKED_COACH = Object.freeze({ halfWidth: 1.26, front: 4.75, rear: 4.75, height: 3 });
const PARKED_CYCLE_VAN = Object.freeze({ halfWidth: 0.76, front: 1.55, rear: 1.3, height: 1.2 });

function selectRoadsideProps(mapData, queries, occupiedSpots, count, { minDistToOccupied = 9.0, shoulderInset = false, fits = () => true, near = null } = {}) {
  const selected = [];
  const clearOfAll = (x, z, minD) =>
    occupiedSpots.every((s) => Math.hypot(s.x - x, s.z - z) >= minD) &&
    selected.every((s) => Math.hypot(s.x - x, s.z - z) >= Math.max(8.5, minD * 0.9));

  if (queries && mapData) {
    const candidates = findPickupCandidates(mapData, queries);
    if (near) candidates.sort((a, b) => Math.hypot(a.x - near.x, a.z - near.z) - Math.hypot(b.x - near.x, b.z - near.z));
    for (const c of candidates) {
      if (selected.length >= count) break;
      const distGate = Math.hypot(c.x - MAIN_GATE_CONFIG.position.x, c.z - MAIN_GATE_CONFIG.position.z);
      if (distGate < 18 || !fits(c)) continue;
      if (clearOfAll(c.x, c.z, minDistToOccupied)) {
        selected.push({ x: c.x, z: c.z, yaw: c.yaw });
      }
    }
  }

  // Dedicated shoulder sampling for Bangladeshi cycle vans along campus road edges
  if (shoulderInset && selected.length < count && mapData?.roads?.length) {
    for (const road of mapData.roads) {
      if (selected.length >= count) break;
      if (/^(path|footway|steps|cycleway)$/.test(road.kind)) continue;
      for (const path of road.paths ?? []) {
        for (let i = 1; i < path.length && selected.length < count; i++) {
          const a = path[i - 1], b = path[i];
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const len = Math.hypot(dx, dz);
          if (len < 16) continue;
          const t = len * 0.5;
          const offset = Math.max(1.4, ((road.width ?? 6) * 0.5) - 0.85);
          for (const side of [-1, 1]) {
            const x = a[0] + (dx * t) / len - (dz / len) * offset * side;
            const z = a[1] + (dz * t) / len + (dx / len) * offset * side;
            if (mapData.campus?.polygons && !pointInMultiPolygon([x, z], mapData.campus.polygons)) continue;
            if (queries && !queries.rectangleClear({ x, z }, Math.atan2(-dx, -dz), { halfWidth: 0.65, front: 1.25, rear: 1.3 }, 0.12)) continue;
            if (Math.hypot(x - MAIN_GATE_CONFIG.position.x, z - MAIN_GATE_CONFIG.position.z) < 16) continue;
            if ((mapData.buildings ?? []).some((bl) => bl.polygons?.[0]?.[0]?.some((pt) => pointToSegmentDistance([x, z], pt, pt) < 3.5))) continue;
            if (clearOfAll(x, z, minDistToOccupied) && fits({ x, z, yaw: Math.atan2(-dx, -dz) })) {
              selected.push({ x, z, yaw: Math.atan2(-dx, -dz) });
              break;
            }
          }
        }
      }
    }
  }
  return selected;
}

function buildFacadeGlowStrips(building, roads, entrances, material, { offset = 0.024, bands = 2 } = {}) {
  if (!building?.polygons?.length || !material) return null;
  const edges = building.polygons.flatMap(wallEdges);
  const ent = chooseEntries(building, roads, entrances);
  const meshes = [];
  const topY = Math.max(3.6, building.height - 0.45);
  const lowY = Math.min(topY - 0.8, 3.05);

  for (let ei = 0; ei < edges.length; ei++) {
    const edge = edges[ei];
    if (edge.ringIndex || edge.length < 4.5) continue;
    const hasEntry = ent.some((e) => e.edge === edge);
    if (!hasEntry && ei % 2 === 1) continue;
    const spanW = Math.min(edge.length - 1.2, 16);
    if (spanW < 2.2) continue;

    for (let b = 0; b < bands; b++) {
      const yMid = bands === 1 ? (lowY + topY) * 0.5 : lowY + ((b + 0.5) / bands) * (topY - lowY);
      const bandH = Math.min(1.65, (topY - lowY) * 0.44);
      const geo = new THREE.PlaneGeometry(spanW, bandH);
      const m = new THREE.Mesh(geo, material);
      const [px, py, pz] = edge.at(edge.length * 0.5, yMid, offset);
      m.position.set(px, py, pz);
      m.rotation.y = Math.atan2(edge.nx, edge.nz);
      meshes.push(m);
    }
  }
  return meshes;
}

/**
 * Applies Wave C enhancements:
 * 1. IU Red BRTC Double-Decker bus PBR liveries (`__01`, `__02`, `__04`) + parked White/Orange IU Coach (`__06`).
 * 2. Electric Campus Shuttles (`electric-shuttle-car__turnaround-sheet__01` + `__02`/`__05`) & Bangladeshi Cycle Vans (`bangladeshi-cycle-van__turnaround-sheet__01`).
 * 3. 4096x2048 equirectangular 360 skybox + PMREM IBL + dusk/night lighting & emissives (`night-exteriors__01..04`).
 * 4. Frame-paced texture uploads and complete `world.waveCResources.dispose()` cleanup.
 */
export async function applyWaveCPhotoEnhancements(world, assetLoader, options = {}) {
  if (!world || !assetLoader || assetLoader.disposed) return null;

  const { mapData, renderer, scene, simulation, atmosphere, lightingConfig } = options;
  if (!assetLoader.manifest) {
    await assetLoader.init();
  }
  if (assetLoader.disposed) return null;

  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'wave-c-visual-enhancements';

  const ownedGeometries = new Set();
  const ownedMaterials = new Set();
  const ownedTextures = new Set();
  const materialBackups = new Map();
  const backupMaterial = (mat) => {
    if (!mat || materialBackups.has(mat)) return;
    materialBackups.set(mat, {
      colorHex: mat.color?.getHex?.() ?? 0xffffff,
      map: mat.map ?? null,
      normalMap: mat.normalMap ?? null,
      roughnessMap: mat.roughnessMap ?? null,
      normalScaleX: mat.normalScale?.x ?? 1,
      normalScaleY: mat.normalScale?.y ?? 1,
    });
  };
  const trackGeo = (g) => {
    if (g) ownedGeometries.add(g);
    return g;
  };
  const trackMat = (m) => {
    if (m) ownedMaterials.add(m);
    return m;
  };
  const trackProp = (prop, targetGroup) => {
    for (const g of prop.geometries ?? []) ownedGeometries.add(g);
    for (const m of prop.materials ?? []) ownedMaterials.add(m);
    targetGroup.add(prop.group);
    return prop.group;
  };

  let daytimeSkyTex = null;
  let daytimeEnvRT = null;
  let defaultSceneBgColor =
    scene?.background?.isColor ? scene.background.getHex() : (lightingConfig?.skyColor ?? 0x9bb8d6);
  let lastAppliedTimeOfDay = lightingConfig?.timeOfDay ?? 'golden';

  const bus = simulation?.bus ?? null;
  const busOverlayGroup = new THREE.Group();
  busOverlayGroup.name = 'wave-c-bus-livery-overlay';
  const busBodyOverlay = new THREE.Group();
  busOverlayGroup.add(busBodyOverlay);

  const vanOverlayList = [];

  // -------------------------------------------------------------------------
  // 1. IU RED BRTC DOUBLE-DECKER BUS + PARKED WHITE/ORANGE IU COACH (__06)
  // -------------------------------------------------------------------------
  const applyTransitVehicles = async () => {
    const [bus08Maps, coach06Maps, ev02Tex, ev05Tex] =
      await Promise.all([
        safeLoadPBR(assetLoader, 'iu-red-double-decker-bus__vehicle-livery__08', { includeAlbedo: true, clamp: true }),
        safeLoadPBR(assetLoader, 'iu-red-double-decker-bus__vehicle-livery__06', { clamp: true }),
        safeLoadTex(assetLoader, 'electric-shuttle-car__vehicle-livery__02', 'albedo', { clamp: true }),
        safeLoadTex(assetLoader, 'electric-shuttle-car__vehicle-livery__05', 'albedo', { clamp: true }),
      ]);
    if (assetLoader.disposed) return;

    // 1A. Replace flat plastic crimson/cream colors on the drivable bus body with cropped .webp PBR albedo + clean BRTC flanks
    if (bus?.model?.body) {
      const crimsonMaps = createCroppedPBRTextureSet(
        bus08Maps,
        [0.686, 0.735, 0.725, 0.822],
        { size: 256, repeat: [1, 1], brightLift: 0.06 },
        ownedTextures
      );
      const redShellMesh = bus.model.body.getObjectByName?.('bus-red-shell');
      if (redShellMesh?.material && crimsonMaps.albedo) {
        forceTriplanarUVs(redShellMesh.geometry, 1.4);
        backupMaterial(redShellMesh.material);
        redShellMesh.material.color.setHex(0xffffff);
        redShellMesh.material.map = crimsonMaps.albedo;
        if (crimsonMaps.normal) {
          redShellMesh.material.normalMap = crimsonMaps.normal;
          redShellMesh.material.normalScale?.set(0.28, 0.28);
        }
        if (crimsonMaps.roughness) {
          redShellMesh.material.roughnessMap = crimsonMaps.roughness;
        }
        redShellMesh.material.needsUpdate = true;
      }

      const beltMaps = createCroppedPBRTextureSet(
        bus08Maps,
        [0.490, 0.460, 0.540, 0.515],
        { size: 256, repeat: [1, 1], brightLift: 0.42, saturationScale: 0.45 },
        ownedTextures
      );
      const creamBeltMesh = bus.model.body.getObjectByName?.('bus-cream-livery');
      if (creamBeltMesh?.material && beltMaps.albedo) {
        forceTriplanarUVs(creamBeltMesh.geometry, 1.4);
        backupMaterial(creamBeltMesh.material);
        creamBeltMesh.material.color.setHex(0xffffff);
        creamBeltMesh.material.map = beltMaps.albedo;
        if (beltMaps.normal) {
          creamBeltMesh.material.normalMap = beltMaps.normal;
          creamBeltMesh.material.normalScale?.set(0.22, 0.22);
        }
        if (beltMaps.roughness) {
          creamBeltMesh.material.roughnessMap = beltMaps.roughness;
        }
        creamBeltMesh.material.needsUpdate = true;
      }

      const cleanFlankMaps = createCroppedPBRTextureSet(
        bus08Maps,
        [0.455, 0.455, 0.562, 0.562],
        { size: 256, repeat: [1, 1] },
        ownedTextures
      );
      if (cleanFlankMaps.albedo) {
        const flankMat = trackMat(
          new THREE.MeshStandardMaterial({
            map: cleanFlankMaps.albedo,
            normalMap: cleanFlankMaps.normal,
            roughnessMap: cleanFlankMaps.roughness,
            roughness: 0.36,
            metalness: 0.18,
            polygonOffset: true,
            polygonOffsetFactor: -2,
          })
        );
        for (const sign of [-1, 1]) {
          const sGeo = trackGeo(new THREE.PlaneGeometry(3.2, 0.31));
          const sMesh = new THREE.Mesh(sGeo, flankMat);
          sMesh.name = sign < 0 ? 'bus-wave-c-banner-left' : 'bus-wave-c-banner-right';
          sMesh.position.set(sign * 1.352, 2.35, 0.80);
          sMesh.rotation.y = sign < 0 ? -Math.PI / 2 : Math.PI / 2;
          busBodyOverlay.add(sMesh);
        }
      }

      if (busBodyOverlay.children.length > 0) {
        overlayGroup.add(busOverlayGroup);
      }
    }

    // Collect existing vehicle positions so parked props never collide or overlap routes
    const occupied = [
      ...(bus?.position ? [{ x: bus.position.x, z: bus.position.z }] : []),
      ...((simulation?.vans ?? []).map((v) => ({ x: v.position.x, z: v.position.z }))),
      ...((simulation?.shuttles ?? []).map((v) => ({ x: v.position.x, z: v.position.z }))),
      ...(simulation?.ambulance?.position
        ? [{ x: simulation.ambulance.position.x, z: simulation.ambulance.position.z }]
        : []),
    ];

    const queries = simulation?.queries ?? null;

    // Parked props must be solid, clear of walls and off every traffic circuit (sized per lane vehicle).
    const lanes = queries && simulation.driverController
      ? [
          ...simulation.driverController.network.routes.map((route) => ({ route, vehicleConfig: VAN_CONFIG })),
          ...(simulation.shuttleServiceRoute ? [{ route: simulation.shuttleServiceRoute, vehicleConfig: SHUTTLE_CONFIG }] : []),
        ]
      : [];
    const fitsAs = (config) => (spot) => {
      if (!queries) return true;
      if (!queries.rectangleClear(spot, spot.yaw, config, 0.1)) return false;
      const parked = { position: spot, yaw: spot.yaw, config };
      return lanes.every(({ route, vehicleConfig }) => {
        const bound = overlapBound(vehicleConfig, config, 0.5);
        for (let s = 0; s < route.length; s += 1) {
          const { point, yaw } = routeSample(route, s);
          if (Math.hypot(point[0] - spot.x, point[1] - spot.z) < bound
            && vansOverlap({ x: point[0], z: point[1] }, yaw, vehicleConfig, parked, 0.25)) return false;
        }
        return true;
      });
    };

    // 1B. Parked White/Orange Single-Decker IU Coach (__06)
    const coachSpots = selectRoadsideProps(mapData, queries, occupied, 1, {
      minDistToOccupied: 13.0, fits: fitsAs(PARKED_COACH), near: MAIN_GATE_CONFIG.busParking,
    });
    const coachSpawn = coachSpots[0] ?? (queries ? null : { x: 252, z: -32, yaw: -0.78 });
    if (coachSpawn) {
      occupied.push(coachSpawn);
      const coach = createParkedCampusCoachProp({
        liveryTex: coach06Maps.albedo,
        name: 'iu-white-orange-coach-01',
      });
      coach.group.position.set(coachSpawn.x, 0, coachSpawn.z);
      coach.group.rotation.y = coachSpawn.yaw;
      trackProp(coach, overlayGroup);
      simulation?.addParkedVehicle?.(coachSpawn, PARKED_COACH);
    }

    // Subtle "EV · নিরাপদ ক্যাম্পাস বাহন" front/side livery badges synced to the 8 drivable vans
    if (ev05Tex && simulation?.vans?.length) {
      const evBadgeMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: ev05Tex,
          roughness: 0.36,
          metalness: 0.08,
        })
      );
      const vanBadgeGeo = trackGeo(new THREE.PlaneGeometry(0.95, 0.24));
      assetLoader.applyUVSubRect(vanBadgeGeo, { u0: 0.24, v0: 0.16, u1: 0.56, v1: 0.38 });

      for (const van of simulation.vans) {
        if (!van?.model?.group) continue;
        const vg = new THREE.Group();
        vg.name = `van-wave-c-livery-${van.id ?? vanOverlayList.length}`;
        const plate = new THREE.Mesh(vanBadgeGeo, evBadgeMat);
        plate.position.set(0, 0.96, 1.76);
        vg.add(plate);
        overlayGroup.add(vg);
        vanOverlayList.push({ van, overlay: vg });
      }
    }

    // 1D. Four 5-View Turnaround Bangladeshi Cycle Vans with Van Puller & Passenger
    // One cycle van waits at each place people actually gather.
    const hubs = queries && mapData ? buildActivityHubs(mapData) : [];
    const anchors = queries
      ? [mapData.spawn, ...['library', 'cafeteria', 'administration'].map((kind) => hubs.find((h) => h.kind === kind))].filter(Boolean)
      : [];
    const cycleSpots = [];
    for (const near of anchors) {
      const [spot] = selectRoadsideProps(mapData, queries, [...occupied, ...cycleSpots], 1, {
        minDistToOccupied: 8.5,
        shoulderInset: true,
        fits: fitsAs(PARKED_CYCLE_VAN),
        near,
      });
      if (spot) cycleSpots.push(spot);
    }
    const fallbackCycles = queries
      ? []
      : [
          { x: 285, z: -56, yaw: 1.88 },
          { x: 165, z: -96, yaw: -1.2 },
          { x: -35, z: -156, yaw: 0.2 },
          { x: -165, z: -120, yaw: 2.6 },
        ];
    const finalCycleSpots = cycleSpots.length ? cycleSpots : fallbackCycles;
    finalCycleSpots.forEach((spot, idx) => {
      occupied.push(spot);
      const cv = createBangladeshiCycleVanProp({
        name: `bangladeshi-cycle-van-${idx + 1}`,
      });
      cv.group.position.set(spot.x, 0, spot.z);
      cv.group.rotation.y = spot.yaw;
      trackProp(cv, overlayGroup);
      simulation?.addParkedVehicle?.(spot, PARKED_CYCLE_VAN);
    });
  };

  // -------------------------------------------------------------------------
  // 2. 360° EQUIRECTANGULAR SKYBOX + DUSK/NIGHT EMISSIVES (`night-exteriors__01..04`)
  // -------------------------------------------------------------------------
  const applySkyboxAndNightLighting = async () => {
    const hasGL = Boolean(renderer?.getContext?.());
    const [skyTex, gateNightTex, libNightTex, audiNightTex, lakeDuskTex] = await Promise.all([
      safeLoadTex(assetLoader, 'skybox-360__skybox-360__01', 'skybox', { clamp: true }),
      safeLoadTex(assetLoader, 'night-exteriors__night-emissive__03', 'emissive', { clamp: true }),
      safeLoadTex(assetLoader, 'night-exteriors__night-emissive__02', 'emissive', { clamp: true }),
      safeLoadTex(assetLoader, 'night-exteriors__night-emissive__01', 'emissive', { clamp: true }),
      safeLoadTex(assetLoader, 'night-exteriors__night-emissive__04', 'albedo', { clamp: true }),
    ]);
    if (assetLoader.disposed) return;

    if (skyTex) {
      skyTex.mapping = THREE.EquirectangularReflectionMapping;
      daytimeSkyTex = skyTex;
      if (hasGL && scene) {
        try {
          const pmrem = new THREE.PMREMGenerator(renderer);
          pmrem.compileEquirectangularShader();
          daytimeEnvRT = pmrem.fromEquirectangular(skyTex);
          assetLoader.trackedRenderTargets.add(daytimeEnvRT);
          pmrem.dispose();
        } catch {
          daytimeEnvRT = null;
        }
      }
    }

    // Main Gate Night Illuminations (`night-exteriors__night-emissive__03`)
    const gateRig = world.mainGate?.group?.getObjectByName('main-gate-rig') ?? world.mainGate?.group;
    if (gateRig && gateNightTex && !gateRig.userData?.usesGlbModel) {
      const signMesh = gateRig.getObjectByName('central-signboard');
      if (signMesh?.material) {
        signMesh.material.emissiveMap = gateNightTex;
        signMesh.material.emissive.setHex(0xffffff);
        signMesh.material.needsUpdate = true;
        assetLoader.nightMaterials.push(signMesh.material);
      }

      // Illuminated emerald LED fascia garland along Main Gate upper cornice (stays strictly y <= 8.1m)
      const garlandMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: gateNightTex,
          emissiveMap: gateNightTex,
          emissive: new THREE.Color(0x5aff9c),
          emissiveIntensity: 0.0,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      assetLoader.nightMaterials.push(garlandMat);

      const garlandGeo = trackGeo(new THREE.PlaneGeometry(14.5, 2.2));
      assetLoader.applyUVSubRect(garlandGeo, { u0: 0.14, v0: 0.34, u1: 0.86, v1: 0.68 });
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      gateRig.updateMatrixWorld?.(true);
      gateRig.getWorldPosition(pos);
      gateRig.getWorldQuaternion(quat);

      for (const localZ of [0.68, -0.68]) {
        const gMesh = new THREE.Mesh(garlandGeo, garlandMat);
        gMesh.name = `main-gate-night-led-${localZ > 0 ? 'ext' : 'int'}`;
        gMesh.position.set(0, 6.25, localZ).applyQuaternion(quat).add(pos);
        gMesh.quaternion.copy(quat);
        if (localZ < 0) gMesh.rotateY(Math.PI);
        overlayGroup.add(gMesh);
      }
    }

    const buildings = mapData?.buildings ?? [];
    const roads = mapData?.roads ?? [];
    const entrances = mapData?.entrances ?? [];

    // Central Library Night Warm Window Glow (`night-exteriors__night-emissive__02`)
    const libBuilding = buildings.find((b) => String(b.id) === String(CENTRAL_LIBRARY_ID));
    if (libBuilding && libNightTex) {
      const libGlowMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: libNightTex,
          emissiveMap: libNightTex,
          emissive: new THREE.Color(0xffd088),
          emissiveIntensity: 0.0,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        })
      );
      assetLoader.nightMaterials.push(libGlowMat);
      const strips = buildFacadeGlowStrips(libBuilding, roads, entrances, libGlowMat, { offset: 0.032, bands: 2 });
      for (const [idx, m] of (strips ?? []).entries()) {
        m.name = `central-library-night-glow-${idx}`;
        assetLoader.applyUVSubRect(m.geometry, { u0: 0.30, v0: 0.38, u1: 0.62, v1: 0.56 });
        ownedGeometries.add(m.geometry);
        overlayGroup.add(m);
      }
    }

    // Birshreshtha Hamidur Rahman Auditorium Colored Floodlights (`night-exteriors__night-emissive__01`)
    const audiBuilding = buildings.find((b) => String(b.id) === String(AUDITORIUM_ID));
    if (audiBuilding && audiNightTex) {
      const audiGlowMat = trackMat(
        new THREE.MeshStandardMaterial({
          map: audiNightTex,
          emissiveMap: audiNightTex,
          emissive: new THREE.Color(0x88f5e0),
          emissiveIntensity: 0.0,
          transparent: true,
          opacity: 0.90,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        })
      );
      assetLoader.nightMaterials.push(audiGlowMat);
      const strips = buildFacadeGlowStrips(audiBuilding, roads, entrances, audiGlowMat, { offset: 0.034, bands: 1 });
      for (const [idx, m] of (strips ?? []).entries()) {
        m.name = `auditorium-night-floodlight-${idx}`;
        assetLoader.applyUVSubRect(m.geometry, { u0: 0.34, v0: 0.12, u1: 0.70, v1: 0.52 });
        ownedGeometries.add(m.geometry);
        overlayGroup.add(m);
      }
    }

    // Keep reference to lakeDuskTex on water material dusk calibration metadata
    if (lakeDuskTex && world.materials?.water) {
      world.materials.water.userData = {
        ...(world.materials.water.userData ?? {}),
        duskCalibrationMap: lakeDuskTex,
      };
    }
  };

  await Promise.allSettled([
    applyTransitVehicles(),
    applySkyboxAndNightLighting(),
  ]);

  if (assetLoader.disposed) {
    for (const geo of ownedGeometries) geo.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    overlayGroup.clear();
    return null;
  }

  world.group?.add(overlayGroup);

  function applyTimeOfDay(config = {}) {
    const tod = config?.timeOfDay ?? lastAppliedTimeOfDay ?? 'golden';
    lastAppliedTimeOfDay = tod;
    if (Number.isFinite(config?.skyColor)) {
      defaultSceneBgColor = config.skyColor;
    }

    const mode = tod === 'night' ? 'night' : tod === 'dusk' ? 'dusk' : 'day';
    assetLoader.setTimeOfDayMode(mode);

    // Synchronize 360 skybox / IBL in daytime vs calibrated twilight/night domes
    if (scene) {
      if (mode === 'day' && daytimeSkyTex && config?.preset !== 'overcast') {
        scene.background = daytimeSkyTex;
        if (daytimeEnvRT) scene.environment = daytimeEnvRT.texture;
        atmosphere?.setSkyAlpha?.(0.76);
      } else {
        if (!scene.background?.isColor) {
          scene.background = new THREE.Color(defaultSceneBgColor);
        } else {
          scene.background.setHex(defaultSceneBgColor);
        }
        atmosphere?.setSkyAlpha?.(1.0);
        if (atmosphere?.envMap) {
          scene.environment = atmosphere.envMap;
        }
      }
    }

    // Calibrate Mofiz Lake dusk/night water sheen (`night-exteriors__night-emissive__04`)
    if (world.materials?.water) {
      if (tod === 'night') {
        world.waterBaseHex = 0x0e1a2e;
        world.materials.water.roughness = 0.08;
        world.materials.water.envMapIntensity = 1.15;
      } else if (tod === 'dusk') {
        world.waterBaseHex = 0x1e334d;
        world.materials.water.roughness = 0.09;
        world.materials.water.envMapIntensity = 1.30;
      } else {
        world.waterBaseHex = LAND_COLORS.water;
        world.materials.water.roughness = 0.14;
        world.materials.water.envMapIntensity = 1.05;
      }
      world.materials.water.needsUpdate = true;
    }
  }

  let disposed = false;

  function update() {
    if (disposed) return;
    if (bus?.model?.group && busOverlayGroup.parent) {
      busOverlayGroup.position.copy(bus.model.group.position);
      busOverlayGroup.quaternion.copy(bus.model.group.quaternion);
      if (bus.model.body) {
        busBodyOverlay.position.copy(bus.model.body.position);
        busBodyOverlay.rotation.copy(bus.model.body.rotation);
      }
    }
    for (const item of vanOverlayList) {
      if (item.van?.model?.group) {
        item.overlay.position.copy(item.van.model.group.position);
        item.overlay.quaternion.copy(item.van.model.group.quaternion);
      }
    }
  }

  applyTimeOfDay(lightingConfig ?? { timeOfDay: lastAppliedTimeOfDay });
  update();

  const waveCResources = {
    overlayGroup,
    busOverlayGroup,
    assetLoader,
    applyTimeOfDay,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scene) {
        if (daytimeSkyTex && scene.background === daytimeSkyTex) {
          scene.background = new THREE.Color(defaultSceneBgColor);
        }
        if (daytimeEnvRT && scene.environment === daytimeEnvRT.texture) {
          scene.environment = atmosphere?.envMap ?? null;
        }
      }
      atmosphere?.setSkyAlpha?.(1.0);
      if (world.materials?.water) {
        world.waterBaseHex = LAND_COLORS.water;
        world.materials.water.roughness = 0.14;
        world.materials.water.envMapIntensity = 1.05;
      }
      for (const [mat, backup] of materialBackups) {
        mat.color?.setHex?.(backup.colorHex);
        mat.map = backup.map;
        mat.normalMap = backup.normalMap;
        mat.roughnessMap = backup.roughnessMap;
        mat.normalScale?.set(backup.normalScaleX, backup.normalScaleY);
        mat.needsUpdate = true;
      }
      materialBackups.clear();
      assetLoader.dispose();
      for (const tex of ownedTextures) tex.dispose();
      for (const geo of ownedGeometries) geo.dispose();
      for (const mat of ownedMaterials) mat.dispose();
      ownedTextures.clear();
      ownedGeometries.clear();
      ownedMaterials.clear();
      vanOverlayList.length = 0;
      overlayGroup.removeFromParent();
      overlayGroup.clear();
    },
  };
  world.waveCResources = waveCResources;
  return waveCResources;
}
