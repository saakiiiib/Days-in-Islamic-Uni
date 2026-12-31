import * as THREE from 'three';
import { ensureTriplanarUVs } from './waveAVisuals.js';
import { wallEdges, chooseEntries } from './facades.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInPolygon, pointToSegmentDistance, ringBounds } from '../map/geometry.js';
import { geometryFromTriangles, pushQuad } from './geometry.js';
import { AUDITORIUM_ID } from './landmarks/auditorium.js';
import { CENTRAL_LIBRARY_ID } from './landmarks/centralLibrary.js';
import { ACADEMIC_LANDMARK_IDS } from './landmarks/academicLandmarks.js';
import { RESIDENTIAL_HALL_IDS } from './landmarks/residentialHalls.js';
import { createLandmarkSignboard } from './landmarks/landmarkMaterials.js';

const ACADEMIC_OSM_IDS = Object.freeze({
  BBA: ACADEMIC_LANDMARK_IDS.businessAdmin,
  AUDITORIUM: AUDITORIUM_ID,
  FACULTY: '18079381',
  MIR_MOSHARRAF: '1317423240',
  FAST: '18079379',
  CENTRAL_LIBRARY: CENTRAL_LIBRARY_ID,
  CENTRAL_CAFETERIA: '532464636',
  NEW_ADMIN: ACADEMIC_LANDMARK_IDS.newAdministration,
  CENTRAL_GYMNASIUM: '970122772',
});

async function safeLoadPBRMaps(assetLoader, stem, options = {}) {
  const { includeAlbedo = true, repeat, clamp = false, paceUpload = true } = options;
  const record = assetLoader?.assetsByStem?.get(stem);
  const urls = record?.webgl_urls;
  if (!urls) return { albedo: null, normal: null, roughness: null };

  const loadOpt = (url, isSRGB) =>
    url
      ? assetLoader.loadTexture(url, { isSRGB, repeat, clamp, paceUpload }).catch(() => null)
      : Promise.resolve(null);

  const [albedo, normal, roughness] = await Promise.all([
    includeAlbedo ? loadOpt(urls.albedo, true) : Promise.resolve(null),
    loadOpt(urls.normal, false),
    loadOpt(urls.roughness, false),
  ]);
  return { albedo, normal, roughness };
}

async function safeLoadDecalTex(assetLoader, stem, { paceUpload = true } = {}) {
  const record = assetLoader?.assetsByStem?.get(stem);
  const url = record?.webgl_urls?.decal ?? record?.webgl_urls?.albedo;
  if (!url) return null;
  try {
    return await assetLoader.loadTexture(url, { isSRGB: true, clamp: true, paceUpload });
  } catch {
    return null;
  }
}

function isNonWallLandmarkMesh(mesh) {
  const name = String(mesh?.name ?? '');
  return name.endsWith('-glass') || name.endsWith('-metal') || name.endsWith('-signboard');
}

function attachPBRMapsToMesh(mesh, maps, uvScale = 4.5, normalStrength = 0.4) {
  if (!mesh?.geometry || !mesh?.material || isNonWallLandmarkMesh(mesh)) return false;
  if (!maps?.normal && !maps?.roughness) return false;
  ensureTriplanarUVs(mesh.geometry, uvScale);
  if (maps.normal) {
    mesh.material.normalMap = maps.normal;
    mesh.material.normalScale?.set(normalStrength, normalStrength);
  }
  if (maps.roughness) {
    mesh.material.roughnessMap = maps.roughness;
  }
  mesh.material.needsUpdate = true;
  return true;
}

function splitSpans(lo, hi, blocked) {
  let spans = [[lo, hi]];
  for (const [bLo, bHi] of blocked) {
    spans = spans.flatMap(([a, b]) => {
      if (bHi <= a || bLo >= b) return [[a, b]];
      return [
        [a, Math.min(bLo, b)],
        [Math.max(bHi, a), b],
      ].filter(([x, y]) => y - x > 0.25);
    });
  }
  return spans.filter(([x, y]) => y - x > 0.25);
}

/**
 * Builds metric-UV cladding strips across a single building's walls (offset strictly <= 0.016 m,
 * leaving ground entry apertures [0..2.9 m] 100% open) so shared building-chunk extrusions
 * retain exact colliders while per-building photo albedo+normal+roughness maps render cleanly.
 */
function buildWallZoneCladding(building, entries, material, { offset = 0.016, minY = 0.45, tileMeters = 4.2 } = {}) {
  if (!building?.polygons?.length || !material) return null;
  const positions = [];
  const uvs = [];
  const groundTop = Math.min(building.height - 0.15, 2.9);

  const emitQuad = (edge, d0, d1, y0, y1) => {
    if (d1 - d0 < 0.25 || y1 - y0 < 0.25) return;
    const pa = edge.at(d0, y0, offset);
    const pb = edge.at(d1, y0, offset);
    const pc = edge.at(d1, y1, offset);
    const pd = edge.at(d0, y1, offset);
    const ux = pb[0] - pa[0], uy = pb[1] - pa[1], uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0], vy = pc[1] - pa[1], vz = pc[2] - pa[2];
    const dot = (uy * vz - uz * vy) * edge.nx + (ux * vy - uy * vx) * edge.nz;
    const u0 = d0 / tileMeters, u1 = d1 / tileMeters;
    const v0 = y0 / tileMeters, v1 = y1 / tileMeters;
    if (dot >= 0) {
      pushQuad(positions, pa, pb, pc, pd);
      uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    } else {
      pushQuad(positions, pd, pc, pb, pa);
      uvs.push(u0, v1, u1, v1, u1, v0, u0, v1, u1, v0, u0, v0);
    }
  };

  for (const polygon of building.polygons) {
    for (const edge of wallEdges(polygon)) {
      if (edge.length < 0.5) continue;
      const edgeEntries = edge.ringIndex
        ? []
        : entries.filter(
            (e) =>
              !e.edge.ringIndex &&
              Math.hypot(e.edge.a[0] - edge.a[0], e.edge.a[1] - edge.a[1]) < 0.05 &&
              Math.hypot(e.edge.b[0] - edge.b[0], e.edge.b[1] - edge.b[1]) < 0.05
          );
      const blocked = edgeEntries.map((e) => [e.distance - 1.45, e.distance + 1.45]);
      if (blocked.length && groundTop > minY + 0.25) {
        for (const [d0, d1] of splitSpans(0, edge.length, blocked)) {
          emitQuad(edge, d0, d1, minY, groundTop);
        }
        if (building.height - 0.12 > groundTop + 0.25) {
          emitQuad(edge, 0, edge.length, groundTop, building.height - 0.12);
        }
      } else {
        emitQuad(edge, 0, edge.length, minY, building.height - 0.12);
      }
    }
  }

  if (!positions.length) return null;
  const geo = geometryFromTriangles(positions);
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = `wave-b-cladding-${building.osmType}-${building.id}`;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

function makeFramedWallDecal(name, tex, edge, distance, y, offset, width, height, opts = {}) {
  const {
    uvRect = null,
    alphaTest = 0.12,
    doubleSided = false,
    frameColor = null,
    frameMargin = 0.06,
    frameDepth = 0.04,
  } = opts;

  const group = new THREE.Group();
  group.name = name;
  const pt = edge.at(distance, y, offset);
  group.position.set(pt[0], pt[1], pt[2]);
  group.rotation.y = Math.atan2(edge.nx, edge.nz);

  const createdGeometries = [];
  const createdMaterials = [];

  if (frameColor !== null) {
    const fGeo = new THREE.BoxGeometry(width + frameMargin * 2, height + frameMargin * 2, frameDepth);
    fGeo.translate(0, 0, -frameDepth * 0.52);
    const fMat = new THREE.MeshStandardMaterial({
      color: frameColor,
      roughness: 0.72,
      metalness: 0.08,
    });
    const frameMesh = new THREE.Mesh(fGeo, fMat);
    frameMesh.name = `${name}-frame`;
    group.add(frameMesh);
    createdGeometries.push(fGeo);
    createdMaterials.push(fMat);
  }

  const pGeo = new THREE.PlaneGeometry(width, height);
  if (uvRect) {
    const uvAttr = pGeo.getAttribute('uv');
    const uSpan = uvRect.u1 - uvRect.u0;
    const vSpan = uvRect.v1 - uvRect.v0;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvRect.u0 + uvAttr.getX(i) * uSpan, uvRect.v0 + uvAttr.getY(i) * vSpan);
    }
    uvAttr.needsUpdate = true;
  }

  const pMat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.56,
    metalness: 0.04,
    transparent: true,
    alphaTest,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const planeMesh = new THREE.Mesh(pGeo, pMat);
  planeMesh.name = `${name}-face`;
  group.add(planeMesh);
  createdGeometries.push(pGeo);
  createdMaterials.push(pMat);

  return { group, geometries: createdGeometries, materials: createdMaterials };
}

function makeFramedSignboardPlaque(name, signSpec, edge, distance, y, offset, width, height, opts = {}) {
  const { frameColor = 0xebe7d8, frameMargin = 0.05, frameDepth = 0.035 } = opts;
  const group = new THREE.Group();
  group.name = name;
  const pt = edge.at(distance, y, offset);
  group.position.set(pt[0], pt[1], pt[2]);
  group.rotation.y = Math.atan2(edge.nx, edge.nz);

  const createdGeometries = [];
  const createdMaterials = [];
  const createdTextures = [];

  if (frameColor !== null) {
    const fGeo = new THREE.BoxGeometry(width + frameMargin * 2, height + frameMargin * 2, frameDepth);
    fGeo.translate(0, 0, -frameDepth * 0.52);
    const fMat = new THREE.MeshStandardMaterial({
      color: frameColor,
      roughness: 0.72,
      metalness: 0.08,
    });
    const frameMesh = new THREE.Mesh(fGeo, fMat);
    frameMesh.name = `${name}-frame`;
    group.add(frameMesh);
    createdGeometries.push(fGeo);
    createdMaterials.push(fMat);
  }

  const signTex = createLandmarkSignboard({
    title: signSpec.title,
    subtitle: signSpec.subtitle ?? '',
    bgColor: signSpec.bgColor ?? '#1c3b2e',
    textColor: signSpec.textColor ?? '#f7f4eb',
    accentColor: signSpec.accentColor ?? '#e2b963',
  });
  if (signTex) createdTextures.push(signTex);

  const pGeo = new THREE.PlaneGeometry(width, height);
  const pMat = new THREE.MeshStandardMaterial({
    color: signTex ? 0xffffff : (signSpec.bgColor ?? '#1c3b2e'),
    map: signTex ?? null,
    roughness: 0.44,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const planeMesh = new THREE.Mesh(pGeo, pMat);
  planeMesh.name = `${name}-face`;
  group.add(planeMesh);
  createdGeometries.push(pGeo);
  createdMaterials.push(pMat);

  return { group, geometries: createdGeometries, materials: createdMaterials, textures: createdTextures };
}

function boundaryDistanceXZ(point, polygon) {
  let minD = Infinity;
  for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      minD = Math.min(minD, pointToSegmentDistance(point, ring[i - 1], ring[i]));
    }
  }
  return minD;
}

function findSafeInteriorRect(polygon, minMargin = 4.0) {
  if (!polygon?.[0]?.length) return null;
  const bounds = ringBounds(polygon[0]);
  let bestPt = null;
  let bestClearance = 0;
  const steps = 16;
  for (let ix = 1; ix < steps; ix++) {
    for (let iz = 1; iz < steps; iz++) {
      const pt = [
        bounds.minX + ((bounds.maxX - bounds.minX) * ix) / steps,
        bounds.minZ + ((bounds.maxZ - bounds.minZ) * iz) / steps,
      ];
      if (!pointInPolygon(pt, polygon)) continue;
      const dist = boundaryDistanceXZ(pt, polygon);
      if (dist > bestClearance) {
        bestClearance = dist;
        bestPt = pt;
      }
    }
  }
  if (!bestPt || bestClearance < minMargin) return null;

  let halfW = Math.min(9.5, bestClearance - minMargin * 0.45);
  let halfD = Math.min(9.5, bestClearance - minMargin * 0.45);
  for (let k = 0; k < 6; k++) {
    const corners = [
      [bestPt[0] - halfW, bestPt[1] - halfD],
      [bestPt[0] + halfW, bestPt[1] - halfD],
      [bestPt[0] + halfW, bestPt[1] + halfD],
      [bestPt[0] - halfW, bestPt[1] + halfD],
    ];
    if (corners.every((c) => pointInPolygon(c, polygon) && boundaryDistanceXZ(c, polygon) >= minMargin * 0.5)) {
      break;
    }
    halfW *= 0.84;
    halfD *= 0.84;
  }
  return { cx: bestPt[0], cz: bestPt[1], halfW: Math.max(2.2, halfW), halfD: Math.max(2.2, halfD) };
}

/**
 * Applies Wave B visual upgrades:
 * 1. Academic & Admin PBR zoning, Central Cafeteria decals/doors, New Admin scaffolding & billboard,
 *    Central Gymnasium & Faculty Classroom non-colliding interiors.
 * 2. 2026 Residential Hall entrance nameplates, Bijoy-24 / July-36 signage, and brick/concrete PBR maps.
 */
export async function applyWaveBPhotoEnhancements(world, assetLoader, options = {}) {
  if (!world || !assetLoader || assetLoader.disposed) return null;
  const { mapData } = options;
  if (!assetLoader.manifest) {
    await assetLoader.init();
  }
  if (assetLoader.disposed) return null;

  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'wave-b-visual-enhancements';

  const ownedGeometries = new Set();
  const ownedMaterials = new Set();
  const ownedTextures = new Set();
  const track = (mesh) => {
    if (mesh?.geometry) ownedGeometries.add(mesh.geometry);
    if (mesh?.material) ownedMaterials.add(mesh.material);
    return mesh;
  };
  const trackFramed = (item) => {
    for (const g of item.geometries) ownedGeometries.add(g);
    for (const m of item.materials) ownedMaterials.add(m);
    for (const t of item.textures ?? []) ownedTextures.add(t);
    overlayGroup.add(item.group);
    return item.group;
  };

  const plasterMapsPromise = Promise.all([
    assetLoader
      .loadTexture('assets/textures/landmarks/campus_plaster_normal.webp', { isSRGB: false, repeat: [2, 2], paceUpload: true })
      .catch(() => null),
    assetLoader
      .loadTexture('assets/textures/landmarks/campus_plaster_roughness.webp', { isSRGB: false, repeat: [2, 2], paceUpload: true })
      .catch(() => null),
  ]).then(([normal, roughness]) => (normal || roughness ? { normal, roughness } : null));

  const buildings = mapData?.buildings ?? [];
  const roads = mapData?.roads ?? [];
  const entrances = mapData?.entrances ?? [];
  const findBuilding = (osmType, id) =>
    buildings.find((b) => (!osmType || b.osmType === osmType) && String(b.id) === String(id));
  const findLandmarkMesh = (meshName) => {
    for (const model of world.landmarkModels ?? []) {
      const m = model.group?.getObjectByName?.(meshName);
      if (m) return m;
    }
    return world.group?.getObjectByName?.(meshName) ?? null;
  };

  // =========================================================================
  // 1. ACADEMIC & ADMIN MATERIAL ZONING
  // =========================================================================
  const applyAcademicZoning = async () => {
    const [
      bbaMaps,
      audiMaps,
      facultyMaps,
      mmhMaps,
      fastMaps,
      libMaps,
      cafeWallMaps,
      cafeDecalTex,
      newAdminMaps,
      newAdminBillboardTex,
    ] = await Promise.all([
      safeLoadPBRMaps(assetLoader, 'business-administration-building__albedo-facade__04', { includeAlbedo: false, repeat: [2, 2] }),
      safeLoadPBRMaps(assetLoader, 'birshreshtha-hamidur-rahman-auditorium__albedo-facade__03', { includeAlbedo: false, repeat: [2, 2] }),
      safeLoadPBRMaps(assetLoader, 'faculty-building__albedo-facade__05', { includeAlbedo: true }),
      safeLoadPBRMaps(assetLoader, 'mir-mosharraf-hossain-academic-building__albedo-facade__01', { includeAlbedo: true }),
      safeLoadPBRMaps(assetLoader, 'faculty-of-applied-science-and-technology__albedo-facade__02', { includeAlbedo: true }),
      safeLoadPBRMaps(assetLoader, 'central-library__albedo-facade__05', { includeAlbedo: false, repeat: [2, 2] }),
      safeLoadPBRMaps(assetLoader, 'central-cafeteria__albedo-facade__03', { includeAlbedo: true }),
      safeLoadDecalTex(assetLoader, 'central-cafeteria__decal-signage__01'),
      safeLoadPBRMaps(assetLoader, 'new-administrative-building__albedo-facade__01', { includeAlbedo: false, repeat: [2, 2] }),
      safeLoadDecalTex(assetLoader, 'new-administrative-building__decal-signage__01'),
    ]);
    if (assetLoader.disposed) return;

    // 1A. Dedicated 3D Landmark Wall Meshes (Brick, Concrete, and Campus Plaster — never glass/metal)
    const plasterMaps = await plasterMapsPromise;
    if (assetLoader.disposed) return;
    attachPBRMapsToMesh(findLandmarkMesh('academic-landmark-businessAdmin-architecture'), bbaMaps?.normal ? bbaMaps : plasterMaps, 4.5, 0.42);
    attachPBRMapsToMesh(findLandmarkMesh('auditorium-layered-roof-and-arches'), audiMaps?.normal ? audiMaps : plasterMaps, 4.5, 0.42);
    attachPBRMapsToMesh(findLandmarkMesh('central-library-architecture'), libMaps?.normal ? libMaps : plasterMaps, 4.5, 0.36);
    attachPBRMapsToMesh(findLandmarkMesh('mir-mosharraf-pinwheel-wall'), mmhMaps?.normal ? mmhMaps : plasterMaps, 4.5, 0.38);
    if (plasterMaps) {
      for (const key of ['administration', 'rabindraNazrul', 'ibnSina']) {
        attachPBRMapsToMesh(findLandmarkMesh(`academic-landmark-${key}-architecture`), plasterMaps, 4.5, 0.34);
      }
      attachPBRMapsToMesh(findLandmarkMesh('medical-centre-wall'), plasterMaps, 4.5, 0.34);
    }

    // 1B. Cladding Skins on Shared Chunk Extrusions (Faculty, Mir Mosharraf, FAST, Central Cafeteria)
    const addCladBuilding = (osmType, id, maps, name, { normalScale = 0.4, tint = 0xffffff, tileMeters = 4.2 } = {}) => {
      const b = findBuilding(osmType, id);
      if (!b || !maps?.albedo) return null;
      const ent = chooseEntries(b, roads, entrances);
      const mat = new THREE.MeshStandardMaterial({
        color: tint,
        map: maps.albedo,
        normalMap: maps.normal,
        normalScale: new THREE.Vector2(normalScale, normalScale),
        roughnessMap: maps.roughness,
        roughness: maps.roughness ? 1.0 : 0.85,
        metalness: 0.03,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const mesh = buildWallZoneCladding(b, ent, mat, { offset: 0.016, minY: 0.45, tileMeters });
      if (!mesh) {
        mat.dispose();
        return null;
      }
      mesh.name = name;
      overlayGroup.add(track(mesh));
      return { building: b, entries: ent, mesh };
    };

    addCladBuilding('relation', ACADEMIC_OSM_IDS.FACULTY, facultyMaps, 'wave-b-cladding-faculty-ochre', {
      tint: 0xf4ead2,
      normalScale: 0.42,
    });
    addCladBuilding('way', ACADEMIC_OSM_IDS.MIR_MOSHARRAF, mmhMaps, 'wave-b-cladding-mir-mosharraf-ochre', {
      tint: 0xf5ebd5,
      normalScale: 0.40,
    });
    addCladBuilding('relation', ACADEMIC_OSM_IDS.FAST, fastMaps, 'wave-b-cladding-fast-concrete', {
      tint: 0xf5f4ef,
      normalScale: 0.36,
    });
    const cafeInfo = addCladBuilding('way', ACADEMIC_OSM_IDS.CENTRAL_CAFETERIA, cafeWallMaps, 'wave-b-cladding-central-cafeteria', {
      tint: 0xf6f3ee,
      normalScale: 0.35,
    });

    // 1C. Central Cafeteria (way/532464636): Signboard header, red wooden double doors & alpana mural
    const cafeBuilding = cafeInfo?.building ?? findBuilding('way', ACADEMIC_OSM_IDS.CENTRAL_CAFETERIA);
    const cafeEntry = (cafeInfo?.entries ?? (cafeBuilding ? chooseEntries(cafeBuilding, roads, entrances) : []))[0];
    if (cafeEntry && cafeDecalTex) {
      // Header sign "কেন্দ্রীয় ক্যাফেটেরিয়া" mounted cleanly above portal (y = 3.15 m, clear of 0.08..2.6 m entrance rays)
      trackFramed(
        makeFramedWallDecal(
          'cafeteria-signboard-decal',
          cafeDecalTex,
          cafeEntry.edge,
          cafeEntry.distance,
          3.22,
          0.16,
          3.4,
          0.95,
          {
            uvRect: { u0: 0.34, v0: 0.68, u1: 0.96, v1: 0.98 },
            frameColor: 0xf3efe4,
            alphaTest: 0.08,
          }
        )
      );
      // Left & Right red wooden double-door leaves tucked cleanly beside the clear [ -1.0, +1.0 ] doorway passage
      for (const side of [-1, 1]) {
        trackFramed(
          makeFramedWallDecal(
            `cafeteria-wooden-door-${side < 0 ? 'left' : 'right'}`,
            cafeDecalTex,
            cafeEntry.edge,
            cafeEntry.distance + side * 1.48,
            1.28,
            0.09,
            0.84,
            2.42,
            {
              uvRect:
                side < 0
                  ? { u0: 0.35, v0: 0.02, u1: 0.64, v1: 0.72 }
                  : { u0: 0.64, v0: 0.02, u1: 0.94, v1: 0.72 },
              alphaTest: 0.05,
              doubleSided: true,
            }
          )
        );
      }
      // Colorful bird/floral alpana wall art adjacent to the entrance
      if (cafeEntry.distance > 3.6) {
        trackFramed(
          makeFramedWallDecal(
            'cafeteria-alpana-mural-decal',
            cafeDecalTex,
            cafeEntry.edge,
            cafeEntry.distance - 2.95,
            1.48,
            0.055,
            1.48,
            1.88,
            {
              uvRect: { u0: 0.01, v0: 0.05, u1: 0.30, v1: 0.56 },
              alphaTest: 0.14,
            }
          )
        );
      }
    }

    // 1D. New Administrative Building (way/929202651): PBR concrete + Scaffolding + Architectural Render Billboard
    const newAdminBuilding = findBuilding('way', ACADEMIC_OSM_IDS.NEW_ADMIN);
    const newAdminMesh = findLandmarkMesh('academic-landmark-newAdministration-architecture');
    attachPBRMapsToMesh(newAdminMesh, newAdminMaps?.normal ? newAdminMaps : plasterMaps, 4.5, 0.45);

    if (newAdminBuilding) {
      const naEntries = chooseEntries(newAdminBuilding, roads, entrances);
      const naPrimary = naEntries[0];
      const scaffoldParts = [];
      const polyEdges = newAdminBuilding.polygons.flatMap(wallEdges).filter((e) => !e.ringIndex && e.length >= 16);

      for (const edge of polyEdges.slice(0, 2)) {
        const isPrimaryEdge =
          naPrimary &&
          Math.hypot(naPrimary.edge.a[0] - edge.a[0], naPrimary.edge.a[1] - edge.a[1]) < 0.05;
        const blocked = isPrimaryEdge ? [[naPrimary.distance - 3.6, naPrimary.distance + 3.6]] : [];
        const hLevels = [3.1, 6.2, 9.2];
        const postStep = 4.2;

        for (const [s0, s1] of splitSpans(2.0, edge.length - 2.0, blocked)) {
          const spanLen = s1 - s0;
          if (spanLen < 4.5) continue;
          const postCount = Math.max(2, Math.floor(spanLen / postStep) + 1);
          for (const outD of [0.68, 1.38]) {
            for (let i = 0; i < postCount; i++) {
              const d = s0 + (spanLen * i) / (postCount - 1);
              const pt = edge.at(d, 4.9, outD);
              const pole = new THREE.BoxGeometry(0.075, 9.8, 0.075);
              pole.translate(pt[0], pt[1], pt[2]);
              scaffoldParts.push(pole);
            }
            for (const ly of hLevels) {
              const mid = edge.at((s0 + s1) * 0.5, ly, outD);
              const rail = new THREE.BoxGeometry(spanLen, 0.065, 0.065);
              rail.rotateY(Math.atan2(edge.nx, edge.nz));
              rail.translate(mid[0], mid[1], mid[2]);
              scaffoldParts.push(rail);
            }
          }
          for (const ly of [3.05, 6.15]) {
            const plankMid = edge.at((s0 + s1) * 0.5, ly, 1.03);
            const plank = new THREE.BoxGeometry(spanLen, 0.05, 0.62);
            plank.rotateY(Math.atan2(edge.nx, edge.nz));
            plank.translate(plankMid[0], plankMid[1], plankMid[2]);
            scaffoldParts.push(plank);
          }
        }
      }

      if (scaffoldParts.length) {
        const scaffoldGeo = mergeGeometries(scaffoldParts, false);
        scaffoldParts.forEach((g) => g.dispose());
        if (scaffoldGeo) {
          const scaffoldMat = new THREE.MeshStandardMaterial({
            color: 0x7a858d,
            roughness: 0.48,
            metalness: 0.62,
          });
          const scaffoldMesh = new THREE.Mesh(scaffoldGeo, scaffoldMat);
          scaffoldMesh.name = 'new-admin-construction-scaffolding';
          overlayGroup.add(track(scaffoldMesh));
        }
      }

      if (naPrimary && newAdminBillboardTex) {
        const boardDist = Math.min(naPrimary.edge.length - 3.0, naPrimary.distance + 6.2);
        const boardAnchor = naPrimary.edge.at(boardDist, 0, 2.05);
        const yaw = Math.atan2(naPrimary.edge.nx, naPrimary.edge.nz);
        const boardGroup = new THREE.Group();
        boardGroup.name = 'new-admin-architectural-billboard';
        boardGroup.position.set(boardAnchor[0], 0, boardAnchor[2]);
        boardGroup.rotation.y = yaw;

        const postMat = new THREE.MeshStandardMaterial({ color: 0x455056, roughness: 0.42, metalness: 0.72 });
        const faceMat = new THREE.MeshStandardMaterial({
          map: newAdminBillboardTex,
          roughness: 0.5,
          metalness: 0.05,
        });
        ownedMaterials.add(postMat);
        ownedMaterials.add(faceMat);

        for (const sx of [-1.8, 1.8]) {
          const pGeo = new THREE.CylinderGeometry(0.065, 0.065, 4.1, 8);
          pGeo.translate(sx, 2.05, 0);
          ownedGeometries.add(pGeo);
          boardGroup.add(new THREE.Mesh(pGeo, postMat));
        }
        const backGeo = new THREE.BoxGeometry(4.5, 2.3, 0.09);
        backGeo.translate(0, 3.05, 0);
        ownedGeometries.add(backGeo);
        boardGroup.add(new THREE.Mesh(backGeo, postMat));

        const faceGeo = new THREE.PlaneGeometry(4.32, 2.16);
        faceGeo.translate(0, 3.05, 0.055);
        ownedGeometries.add(faceGeo);
        const faceMesh = new THREE.Mesh(faceGeo, faceMat);
        faceMesh.name = 'new-admin-billboard-face';
        boardGroup.add(faceMesh);

        overlayGroup.add(boardGroup);
      }
    }
  };

  // =========================================================================
  // 2. NON-COLLIDING INTERIORS (Central Gymnasium & Faculty Classroom)
  // =========================================================================
  const applyInteriors = async () => {
    const [gymCourtMaps, gymWallMaps, classroomMaps] = await Promise.all([
      safeLoadPBRMaps(assetLoader, 'central-gymnasium__interior-mesh__01', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, 'central-gymnasium__interior-mesh__02', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, 'faculty-building__interior-mesh__01', { includeAlbedo: true, clamp: true }),
    ]);
    if (assetLoader.disposed) return;

    const gymBuilding = findBuilding('way', ACADEMIC_OSM_IDS.CENTRAL_GYMNASIUM);
    const gymRect = gymBuilding?.polygons?.[0] ? findSafeInteriorRect(gymBuilding.polygons[0], 4.5) : null;
    if (gymRect && gymCourtMaps.albedo) {
      const courtGeo = new THREE.PlaneGeometry(gymRect.halfW * 2, gymRect.halfD * 2);
      courtGeo.rotateX(-Math.PI / 2);
      const courtMat = new THREE.MeshStandardMaterial({
        map: gymCourtMaps.albedo,
        normalMap: gymCourtMaps.normal,
        roughnessMap: gymCourtMaps.roughness,
        roughness: 0.36,
        metalness: 0.06,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const courtMesh = new THREE.Mesh(courtGeo, courtMat);
      courtMesh.name = 'central-gymnasium-court-floor';
      courtMesh.position.set(gymRect.cx, 0.08, gymRect.cz);
      courtMesh.receiveShadow = true;
      overlayGroup.add(track(courtMesh));

      if (gymWallMaps.albedo) {
        const wallGeo = new THREE.PlaneGeometry(gymRect.halfW * 1.4, 3.2);
        const wallMat = new THREE.MeshStandardMaterial({
          map: gymWallMaps.albedo,
          normalMap: gymWallMaps.normal,
          roughnessMap: gymWallMaps.roughness,
          roughness: 0.72,
          side: THREE.DoubleSide,
        });
        const wallMesh = new THREE.Mesh(wallGeo, wallMat);
        wallMesh.name = 'central-gymnasium-interior-wall';
        wallMesh.position.set(gymRect.cx, 1.85, gymRect.cz - gymRect.halfD + 0.25);
        overlayGroup.add(track(wallMesh));
      }
    }

    const facultyBuilding = findBuilding('relation', ACADEMIC_OSM_IDS.FACULTY);
    const classRect = facultyBuilding?.polygons?.[0]
      ? findSafeInteriorRect(facultyBuilding.polygons[0], 2.8)
      : null;
    if (classRect && classroomMaps.albedo) {
      const floorGeo = new THREE.PlaneGeometry(classRect.halfW * 2, classRect.halfD * 2);
      floorGeo.rotateX(-Math.PI / 2);
      const classMat = new THREE.MeshStandardMaterial({
        map: classroomMaps.albedo,
        normalMap: classroomMaps.normal,
        roughnessMap: classroomMaps.roughness,
        roughness: 0.78,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const floorMesh = new THREE.Mesh(floorGeo, classMat);
      floorMesh.name = 'faculty-classroom-interior-floor';
      floorMesh.position.set(classRect.cx, 0.08, classRect.cz);
      overlayGroup.add(track(floorMesh));

      // Lightweight merged classroom wooden desk rows strictly inside classRect (collisionObjects: 0)
      const deskParts = [];
      for (let r = -1; r <= 1; r++) {
        for (let c = -1; c <= 1; c++) {
          const dGeo = new THREE.BoxGeometry(1.15, 0.74, 0.56);
          dGeo.translate(classRect.cx + c * 1.45, 0.45, classRect.cz + r * 1.35);
          deskParts.push(dGeo);
        }
      }
      const desksGeo = mergeGeometries(deskParts, false);
      deskParts.forEach((g) => g.dispose());
      if (desksGeo) {
        const deskMesh = new THREE.Mesh(desksGeo, classMat);
        deskMesh.name = 'faculty-classroom-desks';
        overlayGroup.add(track(deskMesh));
      }
    }
  };

  const findHallMesh = (osmId, meshName) => {
    const direct = findLandmarkMesh(meshName);
    if (direct) return direct;
    for (const model of world.landmarkModels ?? []) {
      if (String(model.diagnostics?.osmId) === String(osmId) && model.diagnostics?.osmType === 'way') {
        const found = model.group?.children?.find?.((c) => c.isMesh && !isNonWallLandmarkMesh(c));
        if (found) return found;
      }
    }
    return null;
  };

  // =========================================================================
  // 3. RESIDENTIAL HALLS — 2026 UPDATED NAMEPLATES & FACADES (ALL 9 LANDMARKS)
  // =========================================================================
  const applyResidentialHallUpgrades = async () => {
    const hallSpecs = [
      {
        id: RESIDENTIAL_HALL_IDS.SHAH_AZIZUR,
        meshName: 'shah-azizur-architecture',
        facadeStem: 'shah-azizur-rahman-hall__albedo-facade__01',
        decalStem: 'shah-azizur-rahman-hall__decal-signage__01',
        decalName: 'hall-signboard-shah-azizur-bijoy24',
        y: 4.18,
        offset: 2.38,
        width: 3.72,
        height: 1.82,
        frameColor: null,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.LALON_SHAH,
        meshName: 'lalon-shah-architecture',
        facadeStem: 'lalon-shah-hall__albedo-facade__01',
        decalStem: 'lalon-shah-hall__decal-signage__01',
        decalName: 'hall-signboard-lalon-shah',
        y: 5.14,
        offset: 2.24,
        width: 3.20,
        height: 0.78,
        frameColor: 0xebe7d8,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.SHAHID_ZIAUR,
        meshName: 'shahid-ziaur-architecture',
        facadeStem: 'shahid-ziaur-rahman-hall__albedo-facade__01',
        decalStem: 'shahid-ziaur-rahman-hall__decal-signage__01',
        decalName: 'hall-signboard-shahid-ziaur',
        y: 4.98,
        offset: 2.98,
        width: 3.85,
        height: 0.92,
        frameColor: 0xeae5d6,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.SADDAM_HOSSAIN,
        meshName: 'saddam-hossain-architecture',
        facadeStem: 'saddam-hossain-hall__albedo-facade__05',
        decalStem: null,
        decalName: 'hall-signboard-saddam-hossain',
        signboard: { title: 'SADDAM HOSSAIN HALL', subtitle: 'সাদ্দাম হোসেন হল', bgColor: '#243a2e' },
        y: 4.95,
        offset: 2.74,
        width: 3.45,
        height: 0.88,
        frameColor: 0xe6e1d3,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.KHALEDA_ZIA,
        meshName: 'khaleda-zia-architecture',
        facadeStem: 'khaleda-zia-hall__albedo-facade__07',
        decalStem: null,
        decalName: 'hall-signboard-khaleda-zia',
        signboard: { title: 'KHALEDA ZIA HALL', subtitle: 'খালেদা জিয়া হল', bgColor: '#4d2732' },
        y: 5.02,
        offset: 3.02,
        width: 3.45,
        height: 0.92,
        frameColor: 0xf4eff0,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.JULY_36,
        meshName: 'july-36-architecture',
        facadeStem: 'july-36-hall__albedo-facade__01',
        decalStem: 'july-36-hall__decal-signage__01',
        decalName: 'hall-signboard-july-36',
        y: 3.92,
        offset: 2.52,
        width: 3.60,
        height: 0.90,
        frameColor: null,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.SHAHID_ANAS,
        meshName: 'shahid-anas-architecture',
        facadeStem: 'shahid-anas-hall__albedo-facade__01',
        decalStem: 'shahid-anas-hall__decal-signage__01',
        decalName: 'hall-signboard-shahid-anas',
        y: 4.10,
        offset: 2.34,
        width: 3.30,
        height: 1.25,
        frameColor: 0xf1eee6,
        uvScale: 4.2,
        normalStrength: 0.38,
      },
      {
        id: RESIDENTIAL_HALL_IDS.AISHA_SIDDIQA,
        meshName: 'aisha-siddiqa-architecture',
        facadeStem: 'ummul-mumineen-aisha-siddiqa-hall__albedo-facade__01',
        decalStem: 'ummul-mumineen-aisha-siddiqa-hall__decal-signage__01',
        decalName: 'hall-signboard-aisha-siddiqa',
        y: 5.02,
        offset: 3.21,
        width: 3.45,
        height: 1.15,
        frameColor: 0xf4eff0,
        uvScale: 4.5,
        normalStrength: 0.36,
      },
      {
        id: RESIDENTIAL_HALL_IDS.JIA_HALL_MOSQUE,
        meshName: 'jia-hall-mosque-architecture',
        facadeStem: null,
        usePlasterMaps: true,
        decalStem: null,
        decalName: 'hall-signboard-jia-hall-mosque',
        signboard: { title: 'JIA HALL MOSQUE', subtitle: 'জিয়া হল মসজিদ', bgColor: '#1c3b2e' },
        y: 3.65,
        offset: 0.42,
        width: 2.95,
        height: 0.64,
        frameColor: 0xf2ede1,
        uvScale: 4.5,
        normalStrength: 0.34,
      },
    ];

    const [plasterMaps, loaded] = await Promise.all([
      plasterMapsPromise,
      Promise.all(
        hallSpecs.map(async (spec) => ({
          spec,
          facadeMaps: spec.facadeStem
            ? await safeLoadPBRMaps(assetLoader, spec.facadeStem, { includeAlbedo: false, repeat: [2, 2] })
            : null,
          decalTex: spec.decalStem ? await safeLoadDecalTex(assetLoader, spec.decalStem) : null,
        }))
      ),
    ]);
    if (assetLoader.disposed) return;

    for (const { spec, facadeMaps, decalTex } of loaded) {
      const hallMesh = findHallMesh(spec.id, spec.meshName);
      const effectiveMaps = spec.usePlasterMaps
        ? plasterMaps
        : (facadeMaps?.normal || facadeMaps?.roughness ? facadeMaps : plasterMaps);
      attachPBRMapsToMesh(hallMesh, effectiveMaps, spec.uvScale ?? 4.5, spec.normalStrength ?? 0.36);

      if (spec.decalName) {
        const b = findBuilding('way', spec.id);
        const primary = b ? chooseEntries(b, roads, entrances)[0] : null;
        if (primary) {
          if (decalTex) {
            trackFramed(
              makeFramedWallDecal(
                spec.decalName,
                decalTex,
                primary.edge,
                primary.distance,
                spec.y,
                spec.offset,
                spec.width,
                spec.height,
                {
                  alphaTest: 0.10,
                  frameColor: spec.frameColor,
                  frameMargin: 0.05,
                  frameDepth: 0.035,
                }
              )
            );
          } else if (spec.signboard) {
            trackFramed(
              makeFramedSignboardPlaque(
                spec.decalName,
                spec.signboard,
                primary.edge,
                primary.distance,
                spec.y,
                spec.offset,
                spec.width,
                spec.height,
                {
                  frameColor: spec.frameColor,
                  frameMargin: 0.05,
                  frameDepth: 0.035,
                }
              )
            );
          }
        }
      }
    }
  };

  await Promise.allSettled([
    applyAcademicZoning(),
    applyInteriors(),
    applyResidentialHallUpgrades(),
  ]);

  if (assetLoader.disposed) {
    for (const geo of ownedGeometries) geo.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    for (const tex of ownedTextures) tex.dispose();
    overlayGroup.clear();
    return null;
  }

  world.group?.add(overlayGroup);

  let disposed = false;
  const waveBResources = {
    overlayGroup,
    assetLoader,
    dispose() {
      if (disposed) return;
      disposed = true;
      assetLoader.dispose();
      for (const geo of ownedGeometries) geo.dispose();
      for (const mat of ownedMaterials) mat.dispose();
      for (const tex of ownedTextures) tex.dispose();
      ownedGeometries.clear();
      ownedMaterials.clear();
      ownedTextures.clear();
      overlayGroup.removeFromParent();
      overlayGroup.clear();
    },
  };
  world.waveBResources = waveBResources;
  return waveBResources;
}
