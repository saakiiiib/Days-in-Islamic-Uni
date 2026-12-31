import * as THREE from 'three';
import { getCampusLandmark } from '../data/campus-landmarks.js';
import { buildCentralMosque, CENTRAL_MOSQUE_ID } from './landmarks/centralMosque.js';
import { buildCentralLibrary, CENTRAL_LIBRARY_ID } from './landmarks/centralLibrary.js';
import { createCentralLibraryHeroSwap, CENTRAL_LIBRARY_GLB_NAME } from './landmarks/centralLibraryHeroSwap.js';
import { buildMedicalCentre, isMedicalCentreLandmark } from './landmarks/medicalCentre.js';
import { academicFacadeGeometry } from './academicFacades.js';
import { buildAuditorium, AUDITORIUM_ID } from './landmarks/auditorium.js';
import { createAuditoriumHeroSwap, AUDITORIUM_GLB_NAME } from './landmarks/auditoriumHeroSwap.js';
import { buildMonumentsPlaza } from './landmarks/monumentsPlaza.js';
import { isAcademicLandmark, buildAcademicLandmark, ACADEMIC_LANDMARK_IDS } from './landmarks/academicLandmarks.js';
import { createAdministrationHeroSwap, ADMINISTRATION_GLB_NAME } from './landmarks/administrationHeroSwap.js';
import { isResidentialHallLandmark, buildResidentialHall, buildShahAzizurPondGhat } from './landmarks/residentialHalls.js';
import { buildMirMosharrafLandmark, MIR_MOSHARRAF_ID } from './landmarks/mirMosharraf.js';
import { buildIUArchKit } from './iuArchKit.js';
import { buildSportsFields } from './sportsFields.js';
import { buildingArchitectureGeometry } from './buildingKit.js';
import { addCampusFoliage } from './foliage.js';
import { enhanceWaterMaterial } from './waterShader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildingGeometry, surfaceGeometry, geometryMaterialPart, polygonCenter, lineSegmentsGeometry } from './geometry.js';
import { makeBridgeGeometries } from './bridge.js';
import { buildRoadAppearance, ROAD_LEVELS, subtract } from './roads.js';
import { GATE_FORECOURT_CUTOUT_LOCAL } from './gateStreetscape.js';
import { buildingPalette, LAND_COLORS } from './appearance.js';
import { facadeGeometry, tintGeometry, chooseEntries } from './facades.js';
import { planReferenceVegetation } from './referenceVegetation.js';
import { horizontalUVs, facadeUVs, ensureBatchUVs, disposeWorldTextures } from './assets.js';
import { buildScenery } from './scenery.js';
import { buildMainGate, MAIN_GATE_CONFIG } from './mainGate.js';
import { buildWaterDetails } from './waterDetail.js';
import { createOverhaulUniforms, syncOverhaulUniformsFromLighting } from './overhaulUniforms.js';
import { getQualityPreset } from './qualityPresets.js';
import { applyGroundMacroShader } from './shaders/groundMacroShader.js';
import { createOverhaulTextureBundle } from './proceduralTextures.js';
import { attachVolumetricFogAndHooks } from './shaders/parallaxRelief.js';
import { buildLivingCampus } from './livingCampus.js';
import { createWaterPlanarReflector } from './waterReflection.js';
import { ringBounds } from '../map/geometry.js';

export { bridgeHeightAt } from './bridge.js';

class SpatialBatches {
  constructor(group, collisionGroup) {
    this.group = group;
    this.collisionGroup = collisionGroup;
    this.buckets = new Map();
    this.collisionBuckets = new Map();
    this.buildingMeshes = [];
    this.bridgeMeshes = [];
  }
  add(geometry, material, x, z, { collision = false, visual = true, kind = 'surface' } = {}) {
    if (!geometry.getAttribute('position')?.count) { geometry.dispose(); return; }
    // Preserve metre-scaled UVs while standardising independently generated
    // surfaces, facade quads and caps for the shared spatial batches.
    ensureBatchUVs(geometry);
    if (geometry.index) {
      const nonIndexed = geometry.toNonIndexed();
      geometry.dispose();
      geometry = nonIndexed;
    }
    const key = `${material.uuid},${collision},${visual},${kind}`;
    if (!this.buckets.has(key)) this.buckets.set(key, { geometries: [], material, collision, visual, kind });
    this.buckets.get(key).geometries.push(geometry);
  }
  finish() {
    for (const { geometries, material, collision, visual, kind } of this.buckets.values()) {
      const geometry = mergeGeometries(geometries, false);
      geometries.forEach(item => item.dispose());
      if (!geometry) throw new Error(`Could not merge ${kind} geometry`);
      geometry.computeBoundingSphere();
      if (visual) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = `${kind}-chunk`;
        mesh.receiveShadow = true;
        mesh.castShadow = kind === 'building' || kind === 'building-trim' || kind === 'bridge';
        if (kind === 'road') mesh.renderOrder = 1;
        this.group.add(mesh);
        if (kind === 'building') this.buildingMeshes.push(mesh);
        if (kind === 'bridge') this.bridgeMeshes.push(mesh);
      }
      if (collision) {
        const collider = new THREE.Mesh(geometry, material);
        collider.name = `collision-${kind}`;
        this.collisionGroup.add(collider);
      }
    }
    this.buckets.clear();
  }
}

export function buildWorld(mapData, { onProgress = () => {}, preparedData = null, qualityId = 'high' } = {}) {
  const qualityPreset = getQualityPreset(qualityId);
  const overhaulUniforms = createOverhaulUniforms();
  const overhaulTextures = createOverhaulTextureBundle(qualityPreset);
  const group = new THREE.Group(); group.name = 'islamic-university-map';
  const collisionGroup = new THREE.Group(); collisionGroup.name = 'campus-colliders'; collisionGroup.visible = false;
  const standard = (color, options = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.94, ...options });
  const materials = {
    ground: standard(0xffffff, { vertexColors: true, roughness: 0.95, envMapIntensity: 0.22 }),
    pavement: standard(0xffffff, { vertexColors: true, roughness: 0.90, envMapIntensity: 0.28, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    asphalt: standard(0x2f3538, { roughness: 0.82, envMapIntensity: 0.28, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    paths: standard(0xd3cebc, { roughness: 0.90, envMapIntensity: 0.28, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    edges: standard(0xaeb5aa, { vertexColors: true, roughness: 0.90, envMapIntensity: 0.28, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    building: standard(0xffffff, { vertexColors: true, roughness: 0.86, envMapIntensity: 0.35 }),
    roof: standard(0xffffff, { vertexColors: true }),
    brick: standard(0xffffff, { vertexColors: true, roughness: 0.86, envMapIntensity: 0.35 }),
    shedRoof: standard(0xffffff, { vertexColors: true, metalness: .35, roughness: 0.62 }),
    windows: standard(0x2a4554, { roughness: 0.12, metalness: 0.45, envMapIntensity: 1.25 }),
    decor: standard(0xffffff, { vertexColors: true, roughness: 0.86, envMapIntensity: 0.35 }),
    water: standard(LAND_COLORS.water, { roughness: 0.14, metalness: 0.16, envMapIntensity: 1.05 }),
    garden: standard(LAND_COLORS.garden, { roughness: 0.95, envMapIntensity: 0.22 }),
    park: standard(LAND_COLORS.park, { roughness: 0.95, envMapIntensity: 0.22 }),
    grass: standard(LAND_COLORS.grass, { roughness: 0.95, envMapIntensity: 0.22 }),
    forest: standard(LAND_COLORS.forest, { roughness: 0.95, envMapIntensity: 0.22 }),
    orchard: standard(LAND_COLORS.orchard, { roughness: 0.95, envMapIntensity: 0.22 }),
    pitch: standard(LAND_COLORS.pitch, { roughness: 0.95, envMapIntensity: 0.22 }),
    bridge: standard(0xc0bca6, { roughness: 0.90, envMapIntensity: 0.28 }),
    rail: standard(0x525e61, { metalness: 0.4, roughness: 0.55 }),
    foliage: standard(0xffffff, { vertexColors: true, roughness: 0.92, envMapIntensity: 0.25 }),
    pitchLine: new THREE.LineBasicMaterial({ color: 0xd8dcc1, transparent: true, opacity: 0.7 }),
    debugRoad: new THREE.LineBasicMaterial({ color: 0x49e7f0, transparent: true, opacity: .8, depthTest: false }),
    debugBuilding: new THREE.LineBasicMaterial({ color: 0xffbd54, transparent: true, opacity: .9, depthTest: false }),
  };
  for (const key of ['ground', 'grass', 'park', 'garden']) applyGroundMacroShader(materials[key], { colorAmp: 0.11, roughAmp: 0.08 });
  for (const key of ['forest', 'orchard']) applyGroundMacroShader(materials[key], { colorAmp: 0.14, roughAmp: 0.06 });
  applyGroundMacroShader(materials.pitch, { colorAmp: 0.07, roughAmp: 0.06, stripes: 0.045 });
  applyGroundMacroShader(materials.asphalt, { colorAmp: 0.07, roughAmp: 0.09, scaleA: 0.07, scaleB: 0.018 });
  // Concrete roof/wall appearance is carried by their own UVs and vertex tints;
  // sharing the material retains batching instead of doubling academic chunks.
  materials.roof.dispose(); materials.roof = materials.building;
  // Attach procedural overhaul shaders only when running with a browser canvas (preserves Node tests cleanly).
  if (overhaulTextures.active) {
    attachVolumetricFogAndHooks(materials.ground, overhaulUniforms, { cacheKey: 'iu-ground', macroGrass: true });
    attachVolumetricFogAndHooks(materials.asphalt, overhaulUniforms, { cacheKey: 'iu-asphalt', wetPlaza: true });
    attachVolumetricFogAndHooks(materials.paths, overhaulUniforms, { cacheKey: 'iu-paths', parallaxSteps: qualityPreset.parallaxSteps, wetPlaza: true });
    attachVolumetricFogAndHooks(materials.pavement, overhaulUniforms, { cacheKey: 'iu-pavement', parallaxSteps: qualityPreset.parallaxSteps, wetPlaza: true });
    attachVolumetricFogAndHooks(materials.edges, overhaulUniforms, { cacheKey: 'iu-edges', wetPlaza: true });
    attachVolumetricFogAndHooks(materials.building, overhaulUniforms, { cacheKey: 'iu-building', groundAO: true, weathering: true });
    attachVolumetricFogAndHooks(materials.brick, overhaulUniforms, { cacheKey: 'iu-brick', parallaxSteps: qualityPreset.parallaxSteps, groundAO: true, weathering: true });
    attachVolumetricFogAndHooks(materials.decor, overhaulUniforms, { cacheKey: 'iu-decor', groundAO: true, weathering: true });
    attachVolumetricFogAndHooks(materials.bridge, overhaulUniforms, { cacheKey: 'iu-bridge', groundAO: true, weathering: true });
    attachVolumetricFogAndHooks(materials.windows, overhaulUniforms, {
      cacheKey: 'iu-windows',
      interiorParallax: Boolean(qualityPreset.interiorParallax),
      windowEmissiveMap: overhaulTextures.windowEmissive,
    });
    if (overhaulTextures.checkeredBrick?.map) {
      materials.paths.map = overhaulTextures.checkeredBrick.map;
      materials.paths.normalMap = overhaulTextures.checkeredBrick.normalMap;
      materials.paths.normalScale.set(0.45, 0.45);
      materials.paths.roughnessMap = overhaulTextures.checkeredBrick.ormMap;
      materials.paths.roughness = 1.0;
    }
    if (overhaulTextures.redBrick?.map) {
      materials.brick.map = overhaulTextures.redBrick.map;
      materials.brick.normalMap = overhaulTextures.redBrick.normalMap;
      materials.brick.normalScale.set(0.5, 0.5);
      materials.brick.roughnessMap = overhaulTextures.redBrick.ormMap;
      materials.brick.roughness = 1.0;
    }
  }
  const waterEnhancer = enhanceWaterMaterial(materials.water, { uniforms: overhaulTextures.active ? overhaulUniforms : null });
  // Keep calibrated lake sheen even after the browser ripple normal-map enhancer attaches.
  materials.water.roughness = 0.14;
  materials.water.metalness = 0.16;
  materials.water.envMapIntensity = 1.05;
  const waterBoxes = [];
  for (const w of mapData.water ?? []) {
    for (const poly of w.polygons ?? []) {
      if (poly?.[0]?.length >= 4) waterBoxes.push(ringBounds(poly[0]));
    }
  }
  const waterReflector = overhaulTextures.active
    ? createWaterPlanarReflector({
        waterY: 0.021,
        maxDistance: 100,
        waterBoxes,
        scale: qualityPreset.waterReflectScale,
        interval: qualityPreset.waterReflectInterval,
        useHalfFloat: qualityPreset.bloomEnabled,
      })
    : null;
  const waterMeshes = [];
  const batches = new SpatialBatches(group, collisionGroup);
  const bounds = mapData.bounds;
  const ground = new THREE.PlaneGeometry(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  ground.rotateX(-Math.PI / 2);
  ground.translate((bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
  horizontalUVs(ground, 5);
  batches.add(tintGeometry(ground, LAND_COLORS.ground), materials.ground, 0, 0, { collision: true, kind: 'ground' });
  onProgress('Rendering mapped landscape');
  for (const green of mapData.greens ?? []) {
    const key = /forest|wood/.test(green.kind) ? 'forest' : /orchard/.test(green.kind) ? 'orchard' : /pitch|recreation_ground/.test(green.kind) ? 'pitch' : /garden/.test(green.kind) ? 'garden' : /park/.test(green.kind) ? 'park' : 'grass';
    for (const polygon of green.polygons) {
      const [x, z] = polygonCenter(polygon);
      const geo = horizontalUVs(surfaceGeometry(polygon, 0.012), key === 'pitch' ? 6 : 4);
      const landTint = (key === 'pitch' && overhaulTextures.active) ? LAND_COLORS.ground : LAND_COLORS[key];
      batches.add(tintGeometry(geo, landTint), materials.ground, x, z, { kind: 'ground' });
      if (key === 'pitch' && !overhaulTextures.active) {
        const line = new THREE.LineSegments(lineSegmentsGeometry(polygon, 0.025), materials.pitchLine);
        line.name = 'mapped-pitch-boundary'; group.add(line);
      }
    }
  }
  for (const water of mapData.water ?? []) {
    for (const polygon of water.polygons) {
      const [x, z] = polygonCenter(polygon);
      batches.add(horizontalUVs(surfaceGeometry(polygon, 0.021), 14), materials.water, x, z, { kind: 'water' });
    }
  }
  onProgress('Joining roads and opening walking connections');
  const roadAppearance = preparedData?.roads ?? buildRoadAppearance(mapData);
  // Visually suppress obsolete base Y-fork curbs/edges inside the satellite-aligned Main Gate forecourt
  // and widened N704 highway corridor (source map.roads, collision, and navigation stay untouched).
  const gateCos = Math.cos(MAIN_GATE_CONFIG.yaw), gateSin = Math.sin(MAIN_GATE_CONFIG.yaw);
  const gateToWorld = ([lx, lz]) => [
    MAIN_GATE_CONFIG.position.x + lx * gateCos + lz * gateSin,
    MAIN_GATE_CONFIG.position.z - lx * gateSin + lz * gateCos,
  ];
  const closeRing = (pts) => {
    const r = pts.map(gateToWorld);
    r.push(r[0]);
    return [[r]];
  };
  const forecourtCutout = closeRing(GATE_FORECOURT_CUTOUT_LOCAL);
  const highwayMarkingCutout = closeRing([[-158, 28], [158, 28], [158, 52], [-158, 52]]);
  const visualRoads = {
    asphalt: roadAppearance.asphalt,
    paths: roadAppearance.paths,
    edges: subtract(roadAppearance.edges, forecourtCutout, highwayMarkingCutout),
    curbs: subtract(roadAppearance.curbs, forecourtCutout, highwayMarkingCutout),
    markings: subtract(roadAppearance.markings, highwayMarkingCutout),
  };
  for (const [key, level, color] of [['asphalt', ROAD_LEVELS.asphalt, 0x343e43], ['paths', ROAD_LEVELS.path, 0xd2c29c], ['edges', ROAD_LEVELS.edge, 0xbac2ad], ['markings', ROAD_LEVELS.marking, 0xeae4b6]]) {
    for (const polygon of visualRoads[key]) {
      const [x, z] = polygonCenter(polygon);
      const material = key === 'asphalt' ? materials.asphalt : key === 'paths' ? materials.paths : key === 'edges' ? materials.edges : materials.pavement;
      const geometry = horizontalUVs(surfaceGeometry(polygon, level), key === 'asphalt' ? 4 : 2.4);
      // Keep vertex colours consistent within a batch, without darkening photos twice.
      batches.add(tintGeometry(geometry, key === 'asphalt' || key === 'paths' ? 0xffffff : color), material, x, z, { kind: 'road' });
    }
  }
  for (const polygon of visualRoads.curbs) {
    const [x, z] = polygonCenter(polygon), geometry = buildingGeometry(polygon, ROAD_LEVELS.curbTop - ROAD_LEVELS.curbBase);
    geometry.translate(0, ROAD_LEVELS.curbBase, 0);
    batches.add(tintGeometry(geometry, 0xc2c5b8), materials.edges, x, z, { kind: 'road' });
  }
  onProgress('Extruding campus buildings');
  const entryTreatments = [], landmarkModels = [], academicFacadeProfiles = [];
  let centralMosqueEntries = [], centralMosqueBodyGroup = null;
  let auditoriumBodyGroup = null, auditoriumModel = null, auditoriumBuilding = null;
  let centralLibraryBodyGroup = null, centralLibraryModel = null, centralLibraryBuilding = null;
  let administrationBodyGroup = null, administrationModel = null, administrationBuilding = null;
  for (const building of mapData.buildings ?? []) {
    const isCentralMosque = building.osmType === 'way' && building.id === CENTRAL_MOSQUE_ID;
    const isCentralLibrary = building.osmType === 'way' && building.id === CENTRAL_LIBRARY_ID;
    const isAuditorium = building.osmType === 'relation' && building.id === AUDITORIUM_ID;
    const isAdministration = building.osmType === 'relation' && building.id === ACADEMIC_LANDMARK_IDS.administration;
    const isAcademic = isAcademicLandmark(building);
    const isHall = isResidentialHallLandmark(building);
    const isMedicalCentre = isMedicalCentreLandmark(building);
    const palette = buildingPalette(building), entries = chooseEntries(building, mapData.roads, mapData.entrances);
    if (isCentralMosque) centralMosqueEntries = entries;
    const academicFacade = academicFacadeGeometry(building, palette, entries);
    entryTreatments.push(...entries.map(e => ({ buildingId: building.id, source: e.source, nodeId: e.nodeId, position: e.edge.at(e.distance, 0, 0) })));
    for (const polygon of building.polygons) {
      const [x, z] = polygonCenter(polygon);
      const geometry = buildingGeometry(polygon, building.height);
      const roofMaterial = /^(shed|garage|grarage)$/.test(building.tags?.building ?? '') ? materials.shedRoof : materials.roof;
      const wallMaterial = palette.kind === 'residential' || palette.kind === 'construction' ? materials.brick : materials.building;
      // Only UV/material attributes change; the original collision positions and
      // triangle winding remain those of the unmodified OSM extrusion.
      const roofGeom = tintGeometry(horizontalUVs(geometryMaterialPart(geometry, 0), 3), palette.roof);
      const wallGeom = tintGeometry(facadeUVs(geometryMaterialPart(geometry, 1), polygon, wallMaterial === materials.brick ? 2.5 : 3.5), palette.wall);
      if (isCentralMosque) {
        // Keep collision mesh unchanged while putting visual box in a toggleable
        // fallback group so the Blender GLB swap leaves zero double mosque geometry.
        batches.add(roofGeom.clone(), roofMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        batches.add(wallGeom.clone(), wallMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        centralMosqueBodyGroup ??= new THREE.Group();
        centralMosqueBodyGroup.name = 'central-mosque-procedural-body';
        const roofMesh = new THREE.Mesh(roofGeom, roofMaterial);
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        roofMesh.name = 'central-mosque-procedural-roof';
        wallMesh.name = 'central-mosque-procedural-wall';
        roofMesh.castShadow = roofMesh.receiveShadow = true;
        wallMesh.castShadow = wallMesh.receiveShadow = true;
        centralMosqueBodyGroup.add(roofMesh, wallMesh);
      } else if (isAuditorium) {
        // Keep collision mesh unchanged while placing visual box in a toggleable
        // fallback group so the hero GLB swap leaves zero double auditorium geometry.
        batches.add(roofGeom.clone(), roofMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        batches.add(wallGeom.clone(), wallMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        auditoriumBodyGroup ??= new THREE.Group();
        auditoriumBodyGroup.name = 'auditorium-procedural-body';
        const roofMesh = new THREE.Mesh(roofGeom, roofMaterial);
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        roofMesh.name = 'auditorium-procedural-roof';
        wallMesh.name = 'auditorium-procedural-wall';
        roofMesh.castShadow = roofMesh.receiveShadow = true;
        wallMesh.castShadow = wallMesh.receiveShadow = true;
        auditoriumBodyGroup.add(roofMesh, wallMesh);
      } else if (isCentralLibrary) {
        // Keep collision mesh unchanged while placing visual box in a toggleable
        // fallback group so the hero GLB swap leaves zero double library geometry.
        batches.add(roofGeom.clone(), roofMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        batches.add(wallGeom.clone(), wallMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        centralLibraryBodyGroup ??= new THREE.Group();
        centralLibraryBodyGroup.name = 'central-library-procedural-body';
        const roofMesh = new THREE.Mesh(roofGeom, roofMaterial);
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        roofMesh.name = 'central-library-procedural-roof';
        wallMesh.name = 'central-library-procedural-wall';
        roofMesh.castShadow = roofMesh.receiveShadow = true;
        wallMesh.castShadow = wallMesh.receiveShadow = true;
        centralLibraryBodyGroup.add(roofMesh, wallMesh);
      } else if (isAdministration) {
        // Keep collision mesh unchanged while placing visual box in a toggleable
        // fallback group so the hero GLB swap leaves zero double administration geometry.
        batches.add(roofGeom.clone(), roofMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        batches.add(wallGeom.clone(), wallMaterial, x, z, { collision: true, visual: false, kind: 'building' });
        administrationBodyGroup ??= new THREE.Group();
        administrationBodyGroup.name = 'administration-procedural-body';
        const roofMesh = new THREE.Mesh(roofGeom, roofMaterial);
        const wallMesh = new THREE.Mesh(wallGeom, wallMaterial);
        roofMesh.name = 'administration-procedural-roof';
        wallMesh.name = 'administration-procedural-wall';
        roofMesh.castShadow = roofMesh.receiveShadow = true;
        wallMesh.castShadow = wallMesh.receiveShadow = true;
        administrationBodyGroup.add(roofMesh, wallMesh);
      } else {
        batches.add(roofGeom, roofMaterial, x, z, { collision: true, kind: 'building' });
        batches.add(wallGeom, wallMaterial, x, z, { collision: true, kind: 'building' });
      }
      geometry.dispose();
      const facade = isCentralMosque || isCentralLibrary || isAuditorium || isAcademic || isHall || isMedicalCentre || academicFacade ? null : facadeGeometry(polygon, building.height, palette, entries);
      if (facade) {
        batches.add(facade.windows, materials.windows, x, z, { kind: 'facade' });
        batches.add(facade.details, materials.decor, x, z, { kind: 'facade' });
      }
    }
    if (academicFacade) {
      const [x, z] = polygonCenter(building.polygons[0]);
      batches.add(academicFacade.windows, materials.windows, x, z, { kind: 'facade' });
      batches.add(academicFacade.details, materials.decor, x, z, { kind: 'facade' });
      academicFacadeProfiles.push(academicFacade.diagnostics);
    }
    const architecture = buildingArchitectureGeometry(building, palette, entries);
    if (architecture?.trim) {
      const [x, z] = polygonCenter(building.polygons[0]);
      batches.add(architecture.trim, materials.decor, x, z, { collision: false, kind: 'building-trim' });
    }
    if (isAuditorium) {
      const model = buildAuditorium(building, {
        entrances: entries.length ? entries : undefined,
        baseHeight: building.height,
        redBrickMaps: overhaulTextures.active ? overhaulTextures.redBrick : null,
      });
      if (overhaulTextures.active) {
        model.group.traverse((o) => {
          if (!o.isMesh || !o.material?.isMeshStandardMaterial || !o.material.vertexColors) return;
          if (o.name.endsWith('-glass')) {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-landmark-glass',
              groundAO: true,
              weathering: true,
              interiorParallax: Boolean(qualityPreset.interiorParallax),
              useWindowMaskAttr: true,
            });
          } else {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, { cacheKey: 'iu-solid-weathered', groundAO: true, weathering: true });
          }
        });
      }
      landmarkModels.push(model); group.add(model.group);
      auditoriumModel = model;
      auditoriumBuilding = building;
    }
    if (isCentralLibrary) {
      const model = buildCentralLibrary(building, { entrances: entries.length ? entries : undefined, baseHeight: building.height });
      if (overhaulTextures.active) {
        model.group.traverse((o) => {
          if (!o.isMesh || !o.material?.isMeshStandardMaterial || !o.material.vertexColors) return;
          if (o.name.endsWith('-glass')) {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-landmark-glass',
              groundAO: true,
              weathering: true,
              interiorParallax: Boolean(qualityPreset.interiorParallax),
              useWindowMaskAttr: true,
            });
          } else {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, { cacheKey: 'iu-solid-weathered', groundAO: true, weathering: true });
          }
        });
      }
      landmarkModels.push(model); group.add(model.group);
      centralLibraryModel = model;
      centralLibraryBuilding = building;
    }
    if (isMedicalCentre) {
      const model = buildMedicalCentre(building, { entrances: entries.length ? entries : undefined, baseHeight: building.height });
      if (overhaulTextures.active) {
        model.group.traverse((o) => {
          if (!o.isMesh || !o.material?.isMeshStandardMaterial || !o.material.vertexColors) return;
          if (o.name.endsWith('-glass')) {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-landmark-glass',
              groundAO: true,
              weathering: true,
              interiorParallax: Boolean(qualityPreset.interiorParallax),
              useWindowMaskAttr: true,
            });
          } else {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-solid-weathered',
              groundAO: true,
              weathering: true,
            });
          }
        });
      }
      landmarkModels.push(model); group.add(model.group);
    }
    if (isAcademic) {
      const model = buildAcademicLandmark(building, { entrances: entries.length ? entries : undefined, baseHeight: building.height });
      if (overhaulTextures.active) {
        model.group.traverse((o) => {
          if (!o.isMesh || !o.material?.isMeshStandardMaterial || !o.material.vertexColors) return;
          if (o.name.endsWith('-glass')) {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-landmark-glass',
              groundAO: true,
              weathering: true,
              interiorParallax: Boolean(qualityPreset.interiorParallax),
              useWindowMaskAttr: true,
            });
          } else {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, { cacheKey: 'iu-solid-weathered', groundAO: true, weathering: true });
          }
        });
      }
      landmarkModels.push(model); group.add(model.group);
      if (isAdministration) {
        administrationModel = model;
        administrationBuilding = building;
      }
    }
    if (isHall) {
      const model = buildResidentialHall(building, { entrances: entries.length ? entries : undefined, palette, baseHeight: building.height });
      if (overhaulTextures.active) {
        model.group.traverse((o) => {
          if (!o.isMesh || !o.material?.isMeshStandardMaterial || !o.material.vertexColors) return;
          if (o.name.endsWith('-glass')) {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-landmark-glass',
              groundAO: true,
              weathering: true,
              interiorParallax: Boolean(qualityPreset.interiorParallax),
              useWindowMaskAttr: true,
            });
          } else {
            attachVolumetricFogAndHooks(o.material, overhaulUniforms, {
              cacheKey: 'iu-solid-weathered',
              groundAO: true,
              weathering: true,
            });
          }
        });
      }
      landmarkModels.push(model); group.add(model.group);
    }
  }
  if (centralMosqueBodyGroup) group.add(centralMosqueBodyGroup);
  if (auditoriumBodyGroup) group.add(auditoriumBodyGroup);
  if (centralLibraryBodyGroup) group.add(centralLibraryBodyGroup);
  if (administrationBodyGroup) group.add(administrationBodyGroup);
  const auditoriumHeroSwap = auditoriumModel
    ? createAuditoriumHeroSwap({
        building: auditoriumBuilding,
        proceduralBodyGroup: auditoriumBodyGroup,
        proceduralModel: auditoriumModel,
        parentGroup: group,
      })
    : null;
  const centralLibraryHeroSwap = centralLibraryModel
    ? createCentralLibraryHeroSwap({
        building: centralLibraryBuilding,
        proceduralBodyGroup: centralLibraryBodyGroup,
        proceduralModel: centralLibraryModel,
        targetGroup: group,
        parentGroup: group,
      })
    : null;
  const administrationHeroSwap = administrationModel
    ? createAdministrationHeroSwap({
        building: administrationBuilding,
        proceduralBodyGroup: administrationBodyGroup,
        proceduralModel: administrationModel,
        targetGroup: group,
        parentGroup: group,
      })
    : null;
  for (const building of mapData.buildings ?? []) {
    if (building.osmType === 'way' && building.id === CENTRAL_MOSQUE_ID) {
      const model = buildCentralMosque(building, { entries: centralMosqueEntries, proceduralBodyGroup: centralMosqueBodyGroup });
      landmarkModels.push(model); group.add(model.group);
    }
  }
  for (const bridge of mapData.bridges ?? []) {
    const geometries = makeBridgeGeometries(bridge);
    const centre = bridge.paths?.[0]?.[0] ?? [0, 0];
    for (const deck of geometries.decks) batches.add(deck, materials.bridge, ...centre, { collision: true, kind: 'bridge' });
    for (const rail of geometries.rails) batches.add(rail, materials.rail, ...centre, { kind: 'bridge-rail' });
  }
  batches.finish();
  group.traverse((obj) => {
    if (obj.isMesh && obj.name === 'water-chunk') waterMeshes.push(obj);
  });
  const waterDetails = buildWaterDetails(mapData);
  group.add(waterDetails.group);
  const monumentsPlaza = buildMonumentsPlaza(mapData, {
    includeZeroPointMural: false,
    alpanaTextures: overhaulTextures.active ? overhaulTextures.alpana : null,
    checkeredTextures: overhaulTextures.active ? overhaulTextures.checkeredBrick : null,
  });
  landmarkModels.push(monumentsPlaza);
  group.add(monumentsPlaza.group);
  const pondGhat = buildShahAzizurPondGhat(mapData);
  landmarkModels.push(pondGhat);
  group.add(pondGhat.group);
  // Batch untextured opaque vertex-colored meshes of non-WaveB static landmarks into 1 draw call
  // while leaving original meshes intact (hidden) so every landmark.dispose() stays safe.
  {
    const batchTargets = [
      'academic-landmark-rabindraNazrul',
      'academic-landmark-ibnSina',
      'medical-centre-landmark',
      'shah-azizur-pond-ghat',
    ];
    const parts = [];
    const hiddenOriginals = [];
    const mMat = new THREE.Matrix4();
    group.updateMatrixWorld(true);
    for (const gName of batchTargets) {
      const lg = group.getObjectByName(gName);
      if (!lg) continue;
      lg.traverse((obj) => {
        if (!obj.isMesh || !obj.geometry || Array.isArray(obj.material) || !obj.material) return;
        const m = obj.material;
        if (!m.isMeshStandardMaterial || !m.vertexColors || m.map || m.normalMap || m.transparent) return;
        const geo = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
        mMat.copy(obj.matrixWorld);
        geo.applyMatrix4(mMat);
        for (const attr of Object.keys(geo.attributes)) {
          if (!['position', 'normal', 'color', 'uv', 'aWinSeed', 'aGlass'].includes(attr)) geo.deleteAttribute(attr);
        }
        const vCount = geo.getAttribute('position').count;
        if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
        if (!geo.getAttribute('aWinSeed')) geo.setAttribute('aWinSeed', new THREE.BufferAttribute(new Float32Array(vCount * 2), 2));
        if (!geo.getAttribute('aGlass')) geo.setAttribute('aGlass', new THREE.BufferAttribute(new Float32Array(vCount), 1));
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        parts.push(geo);
        hiddenOriginals.push(obj);
      });
    }
    if (parts.length >= 2) {
      const merged = mergeGeometries(parts, false);
      parts.forEach((p) => p.dispose());
      if (merged) {
        merged.computeBoundingSphere();
        const sharedLandmarkMat = standard(0xffffff, { vertexColors: true, roughness: 0.78, metalness: 0.08, envMapIntensity: 0.35, side: THREE.DoubleSide });
        if (overhaulTextures.active) {
          attachVolumetricFogAndHooks(sharedLandmarkMat, overhaulUniforms, {
            cacheKey: 'iu-landmark-glass',
            groundAO: true,
            weathering: true,
            interiorParallax: Boolean(qualityPreset.interiorParallax),
            useWindowMaskAttr: true,
          });
        }
        materials._batchedLandmarks = sharedLandmarkMat;
        const batchMesh = new THREE.Mesh(merged, sharedLandmarkMat);
        batchMesh.name = 'campus-untextured-landmarks-batch';
        batchMesh.castShadow = true;
        batchMesh.receiveShadow = true;
        group.add(batchMesh);
        for (const orig of hiddenOriginals) orig.visible = false;
      }
    } else {
      parts.forEach((p) => p.dispose());
    }
  }
  const vegetation = preparedData?.vegetation ?? planReferenceVegetation(mapData);
  addCampusFoliage(mapData, group, materials, vegetation, {
    textures: overhaulTextures,
    uniforms: overhaulUniforms,
    preset: qualityPreset,
  });
  const livingCampus = overhaulTextures.active
    ? buildLivingCampus(mapData, { textures: overhaulTextures, uniforms: overhaulUniforms, preset: qualityPreset })
    : null;
  if (livingCampus) group.add(livingCampus.group);
  const iuArchKit = overhaulTextures.active
    ? buildIUArchKit(mapData, { uniforms: overhaulUniforms, preset: qualityPreset })
    : null;
  if (iuArchKit) group.add(iuArchKit.group);
  const mirMosharrafBuilding = (mapData.buildings ?? []).find(b => b.osmType === 'way' && String(b.id) === MIR_MOSHARRAF_ID);
  const mirMosharraf = (overhaulTextures.active && mirMosharrafBuilding)
    ? buildMirMosharrafLandmark(mirMosharrafBuilding, { uniforms: overhaulUniforms, preset: qualityPreset })
    : null;
  if (mirMosharraf) group.add(mirMosharraf.group);
  const sportsFields = overhaulTextures.active
    ? buildSportsFields(mapData, { textures: overhaulTextures, uniforms: overhaulUniforms })
    : null;
  if (sportsFields) group.add(sportsFields.group);
  const scenery = buildScenery(mapData, { vegetation, preparedProps: preparedData?.scenery });
  group.add(scenery.group);
  if (scenery.lightGroup) group.add(scenery.lightGroup);
  const mainGate = buildMainGate({ mapData });
  group.add(mainGate.group);
  scenery.collisionGroup.add(mainGate.collisionGroup);
  let trackedGateObstacles = [];
  const syncMainGateColliders = () => {
    if (!scenery.obstacles || !mainGate.obstacles) return;
    if (trackedGateObstacles.length) {
      const prev = new Set(trackedGateObstacles);
      for (let i = scenery.obstacles.length - 1; i >= 0; i--) {
        if (prev.has(scenery.obstacles[i])) scenery.obstacles.splice(i, 1);
      }
    }
    trackedGateObstacles = [...mainGate.obstacles];
    scenery.obstacles.push(...trackedGateObstacles);
  };
  syncMainGateColliders();
  const footprintDebug = new THREE.Group(); footprintDebug.name = 'osm-alignment-debug'; footprintDebug.visible = false;
  const debugLines = (rings, elevation, material) => {
    if (!rings.length) return;
    const line = new THREE.LineSegments(lineSegmentsGeometry(rings, elevation), material); line.renderOrder = 20; line.frustumCulled = false; footprintDebug.add(line);
  };
  debugLines((mapData.roads ?? []).flatMap(r => [...r.polygons.flatMap(p => p), ...r.paths]), .17, materials.debugRoad);
  debugLines((mapData.buildings ?? []).flatMap(b => b.polygons.flatMap(p => p)), .17, materials.debugBuilding);
  group.add(footprintDebug);
  group.updateMatrixWorld(true); collisionGroup.updateMatrixWorld(true);
  // Precompute Box3 center/radius once for distance culling of every landmark (none expose diagnostics.bounds).
  const tmpCullBox = new THREE.Box3();
  const tmpCullCenter = new THREE.Vector3();
  const tmpCullSize = new THREE.Vector3();
  const computeCullBounds = (obj) => {
    if (!obj) return null;
    tmpCullBox.setFromObject(obj);
    if (tmpCullBox.isEmpty()) return null;
    tmpCullBox.getCenter(tmpCullCenter);
    tmpCullBox.getSize(tmpCullSize);
    return { cx: tmpCullCenter.x, cz: tmpCullCenter.z, radius: Math.hypot(tmpCullSize.x, tmpCullSize.z) * 0.5 };
  };
  const landmarkCullEntries = landmarkModels
    .filter((model) => model && model !== monumentsPlaza && model !== pondGhat && model.group)
    .map((model) => ({ model, bounds: computeCullBounds(model.group) }));
  const ghatCullBounds = computeCullBounds(pondGhat?.group)
    ?? (pondGhat?.diagnostics?.anchor ? { cx: pondGhat.diagnostics.anchor[0], cz: pondGhat.diagnostics.anchor[1], radius: 12 } : null);
  const mirCullBounds = computeCullBounds(mirMosharraf?.group);
  onProgress('Campus geometry ready');
  let elapsed = 0, disposed = false;
  let currentQuality = qualityPreset;
  const world = {
    group, collisionGroup, materials, scenery, bridgeMeshes: batches.bridgeMeshes, buildingMeshes: batches.buildingMeshes,
    landmarkModels, academicFacadeProfiles, waterDetails, mainGate, syncMainGateColliders, monumentsPlaza, pondGhat,
    auditoriumBodyGroup, auditoriumHeroSwap,
    centralLibraryBodyGroup, centralLibraryHeroSwap,
    administrationBodyGroup, administrationHeroSwap,
    livingCampus, iuArchKit, mirMosharraf, sportsFields,
    overhaul: {
      uniforms: overhaulUniforms,
      textures: overhaulTextures,
      waterEnhancer,
      waterReflector,
      waterMeshes,
      waterBoxes,
      get quality() { return currentQuality; },
      applyTimeOfDay(config = {}, overrides = {}) {
        syncOverhaulUniformsFromLighting(overhaulUniforms, config, {
          ...overrides,
          aerialPerspective: currentQuality.aerialPerspective !== false,
        });
        livingCampus?.applyTimeOfDay?.(config, overrides.campusLights !== false);
      },
      setQuality(nextPreset) {
        currentQuality = nextPreset;
        waterReflector?.setQuality?.({
          scale: nextPreset.waterReflection ? nextPreset.waterReflectScale : 0,
          interval: nextPreset.waterReflectInterval,
        });
      },
    },
    landmarkRecords: (mapData.buildings ?? []).map(getCampusLandmark).filter(Boolean),
    decoration: { roads: roadAppearance, vegetation, entryTreatments }, footprintDebug, labelAnchors: mapData.places ?? [],
    update(dt, viewerPos = null, { playerPos = null, agents = [] } = {}) {
      elapsed += Math.max(0, dt);
      overhaulUniforms.uTime.value = elapsed;
      waterEnhancer.update(dt);
      livingCampus?.update?.(viewerPos, { playerPos, agents });
      iuArchKit?.update?.(viewerPos);
      for (const model of landmarkModels) model.update?.(dt, viewerPos);
      if (viewerPos && Number.isFinite(viewerPos.x) && Number.isFinite(viewerPos.z)) {
        // Cull distant lakeside reed/lotus details (> 260 m from IU Lake) and far residential/pond props
        const lakeDist = Math.hypot(viewerPos.x + 337, viewerPos.z + 222);
        if (waterDetails?.group) waterDetails.group.visible = lakeDist < 260;
        if (pondGhat?.group && ghatCullBounds) {
          const gd = Math.hypot(viewerPos.x - ghatCullBounds.cx, viewerPos.z - ghatCullBounds.cz);
          if (pondGhat.group.visible && gd > 240) pondGhat.group.visible = false;
          else if (!pondGhat.group.visible && gd < 210) pondGhat.group.visible = true;
        }
        if (sportsFields?.group && sportsFields.fieldCenters?.length) {
          sportsFields.group.visible = sportsFields.fieldCenters.some(([fx, fz]) => Math.hypot(viewerPos.x - fx, viewerPos.z - fz) < 170);
        }
        if (mirMosharraf?.group && mirCullBounds) {
          const md = Math.hypot(viewerPos.x - mirCullBounds.cx, viewerPos.z - mirCullBounds.cz);
          if (mirMosharraf.group.visible && md > 340) mirMosharraf.group.visible = false;
          else if (!mirMosharraf.group.visible && md < 310) mirMosharraf.group.visible = true;
        }
        for (const entry of landmarkCullEntries) {
          const { model } = entry;
          // Once the Central Library hero GLB mounts onto world.group, keep the hidden procedural model culled.
          if (model === centralLibraryModel && centralLibraryHeroSwap?.state.loaded) {
            if (model.group.visible) model.group.visible = false;
            const libHero = centralLibraryHeroSwap.getRoot();
            if (libHero) {
              if (!entry.centralLibraryBoundsRefreshed) {
                entry.centralLibraryHeroBounds = computeCullBounds(libHero);
                entry.centralLibraryBoundsRefreshed = true;
              }
              const hb = entry.centralLibraryHeroBounds;
              if (hb) {
                const hd = Math.hypot(viewerPos.x - hb.cx, viewerPos.z - hb.cz);
                if (libHero.visible && hd > 345 + hb.radius) libHero.visible = false;
                else if (!libHero.visible && hd < 310 + hb.radius) libHero.visible = true;
              }
            }
            continue;
          }
          // Once the Administration hero GLB mounts onto world.group, keep GLB + live poles + live flags culled together.
          if (model === administrationModel && administrationHeroSwap?.state.loaded) {
            const adminHero = administrationHeroSwap.getRoot();
            const adminPoles = administrationHeroSwap.getPolesRoot();
            if (adminHero) {
              if (!entry.administrationBoundsRefreshed) {
                entry.administrationHeroBounds = computeCullBounds(adminHero);
                entry.administrationBoundsRefreshed = true;
              }
              const hb = entry.administrationHeroBounds;
              if (hb) {
                const hd = Math.hypot(viewerPos.x - hb.cx, viewerPos.z - hb.cz);
                const nextVis = adminHero.visible ? hd <= 345 + hb.radius : hd < 310 + hb.radius;
                adminHero.visible = nextVis;
                model.group.visible = nextVis;
                if (adminPoles) adminPoles.visible = nextVis;
              }
            }
            continue;
          }
          // Refresh bounds lazily if an async GLB (e.g. centralMosque, auditorium) replaced the procedural group.
          const isMosqueSwap = model.group.children.some((c) => c.name === 'central-mosque-glb-v2');
          const isAuditoriumSwap = model.group.children.some((c) => c.name === AUDITORIUM_GLB_NAME);
          const isLibrarySwap = model.group.children.some((c) => c.name === CENTRAL_LIBRARY_GLB_NAME);
          const isAdminSwap = model.group.children.some((c) => c.name === ADMINISTRATION_GLB_NAME);
          if (!entry.bounds || (isMosqueSwap && !entry.mosqueBoundsRefreshed) || (isAuditoriumSwap && !entry.auditoriumBoundsRefreshed) || (isLibrarySwap && !entry.centralLibraryBoundsRefreshed) || (isAdminSwap && !entry.administrationBoundsRefreshed)) {
            entry.bounds = computeCullBounds(model.group);
            if (isMosqueSwap) entry.mosqueBoundsRefreshed = true;
            if (isAuditoriumSwap) entry.auditoriumBoundsRefreshed = true;
            if (isLibrarySwap) entry.centralLibraryBoundsRefreshed = true;
            if (isAdminSwap) entry.administrationBoundsRefreshed = true;
          }
          if (!entry.bounds) continue;
          const d = Math.hypot(viewerPos.x - entry.bounds.cx, viewerPos.z - entry.bounds.cz);
          const showDist = 310 + entry.bounds.radius;
          const hideDist = 345 + entry.bounds.radius;
          if (model.group.visible && d > hideDist) model.group.visible = false;
          else if (!model.group.visible && d < showDist) model.group.visible = true;
        }
      }
      // Restrained tonal movement suggests a breeze on the water, with no
      // per-vertex work and no animated world geometry in the collision tree.
      const lightness = 1 + Math.sin(elapsed * 0.55) * 0.018;
      const baseWaterHex = world.waterBaseHex ?? LAND_COLORS.water;
      materials.water.color.setHex(baseWaterHex).multiplyScalar(lightness);
      world.waveCResources?.update?.(dt);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      waterEnhancer.dispose();
      waterReflector?.dispose();
      livingCampus?.dispose();
      iuArchKit?.dispose();
      mirMosharraf?.dispose();
      sportsFields?.dispose();
      overhaulTextures.dispose();
      auditoriumHeroSwap?.dispose();
      centralLibraryHeroSwap?.dispose();
      administrationHeroSwap?.dispose();
      landmarkModels.forEach(model => model.dispose());
      waterDetails.dispose();
      world.waveAResources?.dispose?.();
      world.waveBResources?.dispose?.();
      world.waveCResources?.dispose?.();
      disposeWorldTextures(world); scenery.dispose(); mainGate?.dispose();
      const geometries = new Set();
      group.traverse(object => { if (object.isInstancedMesh) object.dispose(); if (object.geometry) geometries.add(object.geometry); });
      collisionGroup.traverse(object => { if (object.geometry) geometries.add(object.geometry); });
      geometries.forEach(geometry => geometry.dispose());
      const allMaterials = new Set(Object.values(materials).flat());
      allMaterials.forEach(material => material.dispose());
      group.clear(); collisionGroup.clear();
    },
  };
  return world;
}
