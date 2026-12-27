import * as THREE from 'three';
import { ROAD_LEVELS } from './roads.js';
import { bridgeElevation, measurePath, samplePath } from './bridge.js';
import { MONUMENT_PLACEMENTS } from './landmarks/monumentsPlaza.js';
import { CENTRAL_MOSQUE_ID } from './landmarks/centralMosque.js';
import { pointInPolygon, pointToSegmentDistance, ringBounds } from '../map/geometry.js';

/**
 * Generates planar/triplanar UVs in-place when a merged procedural landmark geometry
 * stripped `uv` attributes during synthesis so Three.js PBR normal/roughness maps sample cleanly.
 */
export function ensureTriplanarUVs(geometry, scale = 4.0) {
  if (!geometry || geometry.getAttribute('uv')) return geometry;
  return forceTriplanarUVs(geometry, scale);
}

export function forceTriplanarUVs(geometry, scale = 4.0) {
  if (!geometry) return geometry;
  const pos = geometry.getAttribute('position');
  if (!pos) return geometry;
  let norm = geometry.getAttribute('normal');
  if (!norm) {
    geometry.computeVertexNormals();
    norm = geometry.getAttribute('normal');
  }
  const uvs = new Float32Array(pos.count * 2);
  const invScale = 1 / Math.max(0.01, scale);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 0;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;
    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * invScale;
      uvs[i * 2 + 1] = z * invScale;
    } else if (nx >= nz) {
      uvs[i * 2] = z * invScale;
      uvs[i * 2 + 1] = y * invScale;
    } else {
      uvs[i * 2] = x * invScale;
      uvs[i * 2 + 1] = y * invScale;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Crops a normalized top-down sub-rectangle `[x0, y0, x1, y1]` from loaded `.webp` PBR maps
 * into clean tileable `CanvasTexture`s so banners, sky, or foliage never bleed across meshes.
 * Falls back safely to the source textures when running under Node without Canvas 2D.
 */
export function createCroppedPBRTextureSet(sourceMaps, boxNorm, options = {}, trackInto = null) {
  const { size = 256, repeat = [1, 1], brightLift = 0, saturationScale = 1 } = options;
  const [x0, y0, x1, y1] = boxNorm;

  const cropOne = (srcTex, isSRGB) => {
    if (!srcTex) return null;
    const img = srcTex.image;
    const canDraw =
      typeof document !== 'undefined' &&
      img &&
      ((img.width ?? img.naturalWidth ?? 0) > 0) &&
      ((img.height ?? img.naturalHeight ?? 0) > 0);
    if (!canDraw) return srcTex;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return srcTex;

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const sx = Math.max(0, Math.min(w - 2, Math.floor(x0 * w)));
    const sy = Math.max(0, Math.min(h - 2, Math.floor(y0 * h)));
    const sw = Math.max(2, Math.min(w - sx, Math.ceil((x1 - x0) * w)));
    const sh = Math.max(2, Math.min(h - sy, Math.ceil((y1 - y0) * h)));
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);

    if (isSRGB && (brightLift > 0 || saturationScale !== 1)) {
      const imgData = ctx.getImageData(0, 0, size, size);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];
        if (saturationScale !== 1) {
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          r = luma + (r - luma) * saturationScale;
          g = luma + (g - luma) * saturationScale;
          b = luma + (b - luma) * saturationScale;
        }
        if (brightLift > 0) {
          r = r + (255 - r) * brightLift;
          g = g + (255 - g) * brightLift;
          b = b + (255 - b) * brightLift;
        }
        data[i] = Math.max(0, Math.min(255, Math.round(r)));
        data[i + 1] = Math.max(0, Math.min(255, Math.round(g)));
        data[i + 2] = Math.max(0, Math.min(255, Math.round(b)));
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const out = new THREE.CanvasTexture(canvas);
    out.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    out.wrapS = THREE.RepeatWrapping;
    out.wrapT = THREE.RepeatWrapping;
    out.repeat.set(repeat[0] ?? 1, repeat[1] ?? 1);
    out.anisotropy = srcTex.anisotropy ?? 4;
    out.needsUpdate = true;
    trackInto?.add(out);
    return out;
  };

  return {
    albedo: cropOne(sourceMaps?.albedo ?? null, true),
    normal: cropOne(sourceMaps?.normal ?? null, false),
    roughness: cropOne(sourceMaps?.roughness ?? null, false),
  };
}

async function safeLoadDecalTexture(assetLoader, stem) {
  const record = assetLoader?.assetsByStem?.get(stem);
  const url = record?.webgl_urls?.decal ?? record?.webgl_urls?.albedo;
  if (!url) return null;
  try {
    return await assetLoader.loadTexture(url, { isSRGB: true, clamp: true });
  } catch {
    return null;
  }
}

async function safeLoadPBRMaps(assetLoader, stem, options = {}) {
  const { includeAlbedo = false, repeat, clamp = false } = options;
  const record = assetLoader?.assetsByStem?.get(stem);
  const urls = record?.webgl_urls;
  if (!urls) return { albedo: null, normal: null, roughness: null };

  const loadOpt = (url, isSRGB) =>
    url ? assetLoader.loadTexture(url, { isSRGB, repeat, clamp }).catch(() => null) : Promise.resolve(null);

  const [albedo, normal, roughness] = await Promise.all([
    includeAlbedo ? loadOpt(urls.albedo, true) : Promise.resolve(null),
    loadOpt(urls.normal, false),
    loadOpt(urls.roughness, false),
  ]);
  return { albedo, normal, roughness };
}

function boundaryDistanceXZ(point, polygon) {
  let minD = Infinity;
  for (const ring of polygon) {
    for (let i = 0, prev = ring.length - 1; i < ring.length; prev = i++) {
      minD = Math.min(minD, pointToSegmentDistance(point, ring[prev], ring[i]));
    }
  }
  return minD;
}

function computeMosqueInteriorRect(mosqueBuilding, mosqueModel) {
  const mainComp = mosqueModel?.diagnostics?.components?.find((c) => c.kind === 'main-dome');
  const polygon = mosqueBuilding?.polygons?.[0];
  if (!polygon || !polygon[0]?.length) {
    if (mainComp?.center) {
      return {
        cx: mainComp.center[0],
        cz: mainComp.center[1],
        halfW: 5.5,
        halfD: 5.5,
        domeCenter: mainComp.center,
        domeBottom: mainComp.bottom ?? 9.6,
        domeRadius: mainComp.radius ?? 5.5,
      };
    }
    return null;
  }

  const bounds = ringBounds(polygon[0]);
  const cx = mainComp?.center?.[0] ?? (bounds.minX + bounds.maxX) * 0.5;
  const cz = mainComp?.center?.[1] ?? (bounds.minZ + bounds.maxZ) * 0.5;
  let halfW = Math.max(2.6, Math.min(11.0, (bounds.maxX - bounds.minX) * 0.5 - 4.0));
  let halfD = Math.max(2.6, Math.min(11.0, (bounds.maxZ - bounds.minZ) * 0.5 - 4.0));

  for (let step = 0; step < 6; step++) {
    const corners = [
      [cx - halfW, cz - halfD],
      [cx + halfW, cz - halfD],
      [cx + halfW, cz + halfD],
      [cx - halfW, cz + halfD],
    ];
    const safe = corners.every(
      (pt) => pointInPolygon(pt, polygon) && boundaryDistanceXZ(pt, polygon) >= 3.8
    );
    if (safe) break;
    halfW *= 0.85;
    halfD *= 0.85;
  }

  return {
    cx,
    cz,
    halfW: Math.max(2.4, halfW),
    halfD: Math.max(2.4, halfD),
    domeCenter: mainComp?.center ?? [cx, cz],
    domeBottom: mainComp?.bottom ?? 9.6,
    domeRadius: mainComp?.radius ?? 5.5,
  };
}

/**
 * Applies Wave A photographic decals, street markings, Central Mosque exterior/interior,
 * South Monuments plaques & stone PBR textures, and Mofiz Lake steel bridge upgrades.
 * Non-destructive: zero collider changes, zero building/monument position shifts, idempotent dispose().
 */
export async function applyWaveAPhotoEnhancements(world, assetLoader, options = {}) {
  if (!world || !assetLoader || assetLoader.disposed) return null;

  const { mapData } = options;
  if (!assetLoader.manifest) {
    await assetLoader.init();
  }
  if (assetLoader.disposed) return null;

  const overlayGroup = new THREE.Group();
  overlayGroup.name = 'wave-a-visual-enhancements';

  const ownedGeometries = new Set();
  const ownedMaterials = new Set();
  const ownedTextures = new Set();
  const trackMesh = (mesh) => {
    if (mesh?.geometry) ownedGeometries.add(mesh.geometry);
    if (mesh?.material) ownedMaterials.add(mesh.material);
    return mesh;
  };

  // =========================================================================
  // 1. MAIN GATE PHOTO DECALS (Kalima Calligraphy, Trilingual Signboard, Graffiti)
  // =========================================================================
  const applyMainGateDecals = async () => {
    const gateRig = world.mainGate?.group?.getObjectByName('main-gate-rig') ?? world.mainGate?.group;
    if (!gateRig) return;

    const [graffitiTex, kalimaTex, signTex] = await Promise.all([
      safeLoadDecalTexture(assetLoader, 'main-gate__decal-signage__01'),
      safeLoadDecalTexture(assetLoader, 'main-gate__decal-signage__02'),
      safeLoadDecalTexture(assetLoader, 'main-gate__decal-signage__03'),
    ]);
    if (assetLoader.disposed) return;

    const graffitiMesh = gateRig.getObjectByName('graffiti-decal');
    if (graffitiMesh && graffitiTex && graffitiMesh.material) {
      graffitiMesh.material.color.setHex(0xffffff);
      graffitiMesh.material.map = graffitiTex;
      graffitiMesh.material.transparent = true;
      graffitiMesh.material.alphaTest = 0.14;
      graffitiMesh.material.depthWrite = false;
      graffitiMesh.material.needsUpdate = true;
      graffitiMesh.visible = true;
    }

    const kalimaMesh = gateRig.getObjectByName('rooftop-kalima-calligraphy');
    if (kalimaMesh && kalimaTex && kalimaMesh.material) {
      kalimaMesh.material.color.setHex(0xffffff);
      kalimaMesh.material.map = kalimaTex;
      kalimaMesh.material.emissiveMap = kalimaTex;
      kalimaMesh.material.emissive.setHex(0xd99b1e);
      kalimaMesh.material.emissiveIntensity = 0.42;
      kalimaMesh.material.transparent = true;
      kalimaMesh.material.alphaTest = 0.18;
      kalimaMesh.material.depthWrite = false;
      kalimaMesh.material.needsUpdate = true;
    }

    const signMesh = gateRig.getObjectByName('central-signboard');
    if (signMesh && signTex && signMesh.material) {
      signMesh.material.color.setHex(0xffffff);
      signMesh.material.map = signTex;
      signMesh.material.emissiveMap = signTex;
      signMesh.material.emissive.setHex(0xffe2a3);
      signMesh.material.emissiveIntensity = 0.22;
      signMesh.material.transparent = true;
      signMesh.material.alphaTest = 0.10;
      signMesh.material.needsUpdate = true;
    }
  };

  // =========================================================================
  // 2. ALPANA AVENUE & N704 HIGHWAY SURFACE UPGRADES
  // =========================================================================
  const applyRoadUpgrades = async () => {
    const [alpanaMaps, n704Maps, roadPbrMaps] = await Promise.all([
      safeLoadPBRMaps(assetLoader, '00-roads-streetview__road-projection__01', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, '00-roads__road-projection__10', { includeAlbedo: true, repeat: [4, 1] }),
      safeLoadPBRMaps(assetLoader, '00-roads__road-projection__01', { repeat: [8, 8] }),
    ]);
    if (assetLoader.disposed) return;

    if (alpanaMaps.albedo) {
      const geo = new THREE.PlaneGeometry(9.0, 4.5);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: alpanaMaps.albedo,
        normalMap: alpanaMaps.normal,
        roughnessMap: alpanaMaps.roughness,
        roughness: 0.86,
        metalness: 0.02,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'alpana-main-avenue';
      mesh.position.set(282.0, ROAD_LEVELS.marking + 0.005, -61.0);
      mesh.rotation.y = 1.65;
      mesh.receiveShadow = true;
      overlayGroup.add(trackMesh(mesh));
    }

    if (n704Maps.albedo) {
      const geo = new THREE.PlaneGeometry(36.0, 8.2);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: n704Maps.albedo,
        normalMap: n704Maps.normal,
        roughnessMap: n704Maps.roughness,
        roughness: 0.94,
        metalness: 0.02,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'n704-highway-surface';
      mesh.position.set(344.2, ROAD_LEVELS.asphalt + 0.004, -70.8);
      mesh.rotation.y = 0.34;
      mesh.receiveShadow = true;
      overlayGroup.add(trackMesh(mesh));
    }

    if (world.materials?.paths && (roadPbrMaps.normal || roadPbrMaps.roughness)) {
      if (roadPbrMaps.normal) {
        world.materials.paths.normalMap = roadPbrMaps.normal;
        world.materials.paths.normalScale?.set(0.45, 0.45);
      }
      if (roadPbrMaps.roughness) {
        world.materials.paths.roughnessMap = roadPbrMaps.roughness;
      }
      world.materials.paths.needsUpdate = true;
    }
  };

  // =========================================================================
  // 3. CENTRAL MOSQUE EXTERIOR PBR + INTERIOR PRAYER CARPET, QIBLA & DOME
  // =========================================================================
  const applyCentralMosqueUpgrades = async () => {
    const mosqueModel = world.landmarkModels?.find(
      (m) =>
        String(m.diagnostics?.id) === CENTRAL_MOSQUE_ID ||
        m.group?.name === 'central-mosque' ||
        Boolean(m.group?.getObjectByName?.('central-mosque-domes-and-arches'))
    );
    const mosqueBuilding = mapData?.buildings?.find((b) => String(b.id) === CENTRAL_MOSQUE_ID);
    const mosqueMesh = mosqueModel?.group?.getObjectByName?.('central-mosque-domes-and-arches');

    const [extMaps, carpetMaps, domeMaps, qiblaTex] = await Promise.all([
      safeLoadPBRMaps(assetLoader, 'central-mosque__albedo-facade__07', { repeat: [2, 2] }),
      safeLoadPBRMaps(assetLoader, 'central-mosque__interior-mesh__04', { includeAlbedo: true, repeat: [4, 4] }),
      safeLoadPBRMaps(assetLoader, 'central-mosque__interior-mesh__02', { includeAlbedo: true, clamp: true }),
      safeLoadDecalTexture(assetLoader, 'central-mosque__decal-signage__01'),
    ]);
    if (assetLoader.disposed) return;

    if (mosqueMesh && (extMaps.normal || extMaps.roughness)) {
      ensureTriplanarUVs(mosqueMesh.geometry, 6.0);
      if (extMaps.normal && mosqueMesh.material) {
        mosqueMesh.material.normalMap = extMaps.normal;
        mosqueMesh.material.normalScale?.set(0.38, 0.38);
      }
      if (extMaps.roughness && mosqueMesh.material) {
        mosqueMesh.material.roughnessMap = extMaps.roughness;
      }
      if (mosqueMesh.material) mosqueMesh.material.needsUpdate = true;
    }

    const interior = computeMosqueInteriorRect(mosqueBuilding, mosqueModel);
    if (!interior) return;
    const hideForGlb = Boolean(mosqueModel?.diagnostics?.externalModelLoaded);

    if (carpetMaps.albedo) {
      const geo = new THREE.PlaneGeometry(interior.halfW * 2, interior.halfD * 2);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshStandardMaterial({
        map: carpetMaps.albedo,
        normalMap: carpetMaps.normal,
        roughnessMap: carpetMaps.roughness,
        roughness: 0.92,
        metalness: 0.0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const carpetMesh = new THREE.Mesh(geo, mat);
      carpetMesh.name = 'central-mosque-prayer-carpet';
      carpetMesh.position.set(interior.cx, 0.08, interior.cz);
      carpetMesh.receiveShadow = true;
      carpetMesh.visible = !hideForGlb;
      overlayGroup.add(trackMesh(carpetMesh));
    }

    if (qiblaTex) {
      const panelW = Math.min(5.2, interior.halfD * 1.15);
      const geo = new THREE.PlaneGeometry(panelW, 1.65);
      const mat = new THREE.MeshStandardMaterial({
        map: qiblaTex,
        emissive: 0xffe4b2,
        emissiveMap: qiblaTex,
        emissiveIntensity: 0.18,
        roughness: 0.55,
        metalness: 0.08,
        transparent: true,
        alphaTest: 0.08,
      });
      const qiblaMesh = new THREE.Mesh(geo, mat);
      qiblaMesh.name = 'central-mosque-qibla-calligraphy';
      qiblaMesh.position.set(interior.cx - interior.halfW + 0.35, 3.0, interior.cz);
      qiblaMesh.rotation.y = Math.PI / 2;
      qiblaMesh.visible = !hideForGlb;
      overlayGroup.add(trackMesh(qiblaMesh));
    }

    if (domeMaps.albedo) {
      const radius = Math.min(4.8, interior.halfW * 0.85, (interior.domeRadius || 5.2) * 0.72);
      const geo = new THREE.CircleGeometry(radius, 32);
      geo.rotateX(Math.PI / 2); // face -Y downward inside ceiling
      const mat = new THREE.MeshStandardMaterial({
        map: domeMaps.albedo,
        emissive: 0xfff0d0,
        emissiveMap: domeMaps.albedo,
        emissiveIntensity: 0.14,
        roughness: 0.7,
        metalness: 0.05,
      });
      const domeMesh = new THREE.Mesh(geo, mat);
      domeMesh.name = 'central-mosque-dome-medallion';
      domeMesh.position.set(
        interior.domeCenter[0],
        Math.max(4.5, interior.domeBottom - 0.14),
        interior.domeCenter[1]
      );
      domeMesh.visible = !hideForGlb;
      overlayGroup.add(trackMesh(domeMesh));
    }
  };

  // =========================================================================
  // 4. SOUTH MONUMENTS, MUKTA BANGLA, ZERO-POINT MURAL & SOTOTA FOUNTAIN
  // =========================================================================
  const applyMonumentsUpgrades = async () => {
    const plaza = world.monumentsPlaza;
    const placements = plaza?.placements ?? MONUMENT_PLACEMENTS;
    const byId = Object.fromEntries(placements.map((p) => [p.id, p]));
    const zeroPointMesh = plaza?.group?.getObjectByName?.('zero-point-mural-monument') ?? null;

    const [
      muktaPlaqueTex,
      zeroPointTex,
      smriti03Raw,
      shaheed02Raw,
      fountain03Raw,
      mukto03Raw,
    ] = await Promise.all([
      safeLoadDecalTexture(assetLoader, 'mukto-bangla__decal-signage__01'),
      zeroPointMesh
        ? safeLoadDecalTexture(assetLoader, 'islamic-university-main__decal-signage__01')
        : Promise.resolve(null),
      safeLoadPBRMaps(assetLoader, 'smriti-soudho__prop-sculpture__03', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, 'shaheed-minar__prop-sculpture__02', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, 'sotota-fountain__prop-sculpture__03', { includeAlbedo: true, clamp: true }),
      safeLoadPBRMaps(assetLoader, 'mukto-bangla__prop-sculpture__03', { includeAlbedo: true, clamp: true }),
    ]);
    if (assetLoader.disposed) return;

    const brickWallMaps = createCroppedPBRTextureSet(
      smriti03Raw,
      [0.454, 0.71, 0.474, 0.85],
      { size: 256, repeat: [1, 1], brightLift: 0.08 },
      ownedTextures
    );
    const plazaStoneMaps = createCroppedPBRTextureSet(
      smriti03Raw,
      [0.46, 0.935, 0.66, 0.98],
      { size: 256, repeat: [1, 1], brightLift: 0.14 },
      ownedTextures
    );
    const shaheedStoneMaps = createCroppedPBRTextureSet(
      shaheed02Raw,
      [0.416, 0.355, 0.432, 0.475],
      { size: 256, repeat: [1, 1], brightLift: 0.10 },
      ownedTextures
    );
    const fountainStoneMaps = createCroppedPBRTextureSet(
      fountain03Raw,
      [0.44, 0.768, 0.66, 0.812],
      { size: 256, repeat: [1, 1], brightLift: 0.08 },
      ownedTextures
    );
    const muktoStoneMaps = createCroppedPBRTextureSet(
      mukto03Raw,
      [0.42, 0.886, 0.64, 0.908],
      { size: 256, repeat: [1, 1], brightLift: 0.12 },
      ownedTextures
    );

    const mukta = byId['mukta-bangla'];
    if (mukta && muktaPlaqueTex) {
      const anchor = new THREE.Group();
      anchor.name = 'mukta-bangla-plaque-anchor';
      anchor.position.set(mukta.x, 0.045, mukta.z);
      anchor.rotation.y = mukta.yaw;

      const geo = new THREE.PlaneGeometry(0.98, 0.34);
      const mat = new THREE.MeshStandardMaterial({
        map: muktaPlaqueTex,
        roughness: 0.62,
        metalness: 0.04,
        transparent: true,
        alphaTest: 0.14,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const plaque = new THREE.Mesh(geo, mat);
      plaque.name = 'mukta-bangla-plaque-decal';
      plaque.position.set(0, 0.54, 4.966);
      anchor.add(trackMesh(plaque));
      overlayGroup.add(anchor);
    }

    const zp = byId['zero-point-mural'];
    if (zeroPointMesh && zp && zeroPointTex) {
      const anchor = new THREE.Group();
      anchor.name = 'zero-point-mural-anchor';
      anchor.position.set(zp.x, 0.045, zp.z);
      anchor.rotation.y = zp.yaw;
      if (plaza?.zeroPointMuralSuppressed) anchor.visible = false;

      const geo = new THREE.PlaneGeometry(1.65, 1.65);
      const mat = new THREE.MeshStandardMaterial({
        map: zeroPointTex,
        roughness: 0.52,
        metalness: 0.06,
        transparent: true,
        alphaTest: 0.12,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const portrait = new THREE.Mesh(geo, mat);
      portrait.name = 'zero-point-mural-decal';
      portrait.position.set(0, 4.22, 0.265);
      anchor.add(trackMesh(portrait));
      overlayGroup.add(anchor);
      plaza?.registerZeroPointOverlay?.(anchor);
    }

    const attachMonumentPBR = (mesh, maps, scale, normalStrength = 0.35) => {
      if (!mesh || !mesh.geometry || !mesh.material) return;
      if (!maps?.albedo && !maps?.normal && !maps?.roughness) return;
      ensureTriplanarUVs(mesh.geometry, scale);
      if (maps.albedo) {
        const colorAttr = mesh.geometry.getAttribute?.('color');
        if (colorAttr && !mesh.geometry.userData.liftedForAlbedo) {
          for (let i = 0; i < colorAttr.count; i++) {
            colorAttr.setXYZ(
              i,
              colorAttr.getX(i) * 0.62 + 0.38,
              colorAttr.getY(i) * 0.62 + 0.38,
              colorAttr.getZ(i) * 0.62 + 0.38
            );
          }
          colorAttr.needsUpdate = true;
          mesh.geometry.userData.liftedForAlbedo = true;
        }
        mesh.material.color.setHex(0xffffff);
        mesh.material.map = maps.albedo;
      }
      if (maps.normal) {
        mesh.material.normalMap = maps.normal;
        mesh.material.normalScale?.set(normalStrength, normalStrength);
      }
      if (maps.roughness) {
        mesh.material.roughnessMap = maps.roughness;
      }
      mesh.material.needsUpdate = true;
    };

    if (zeroPointMesh) attachMonumentPBR(zeroPointMesh, plazaStoneMaps, 2.4, 0.40);

    const muktaMesh = plaza?.group?.getObjectByName?.('mukta-bangla-monument');
    attachMonumentPBR(muktaMesh, muktoStoneMaps, 2.6, 0.36);

    const fountainStone = plaza?.group?.getObjectByName?.('sotota-fountain-stonework');
    attachMonumentPBR(fountainStone, fountainStoneMaps, 2.2, 0.38);

    const shaheedMesh = plaza?.group?.getObjectByName?.('shaheed-minar')?.children?.[0];
    attachMonumentPBR(shaheedMesh, shaheedStoneMaps, 2.5, 0.34);

    const memorialMesh = plaza?.group?.getObjectByName?.('martyrs-memorial')?.children?.[0];
    attachMonumentPBR(memorialMesh, brickWallMaps, 2.6, 0.40);

    const apronsMesh = plaza?.group?.getObjectByName?.('heritage-plaza-aprons');
    attachMonumentPBR(apronsMesh, plazaStoneMaps, 3.2, 0.34);
  };

  // =========================================================================
  // 5. MOFIZ LAKE BRIDGES STEEL ARCHES & MATERIAL UPGRADES
  // =========================================================================
  const applyBridgeUpgrades = async () => {
    const bridgeMaps = await safeLoadPBRMaps(assetLoader, 'lake-bridge__prop-sculpture__01', {
      repeat: [3, 1],
    });
    if (assetLoader.disposed) return;

    if (world.materials?.bridge && (bridgeMaps.normal || bridgeMaps.roughness)) {
      if (bridgeMaps.normal) {
        world.materials.bridge.normalMap = bridgeMaps.normal;
        world.materials.bridge.normalScale?.set(0.42, 0.42);
      }
      if (bridgeMaps.roughness) {
        world.materials.bridge.roughnessMap = bridgeMaps.roughness;
      }
      world.materials.bridge.needsUpdate = true;
    }

    if (world.materials?.rail) {
      world.materials.rail.color?.setHex(0x9cb8c9);
      world.materials.rail.roughness = 0.42;
      world.materials.rail.metalness = 0.58;
      world.materials.rail.needsUpdate = true;
    }

    const bridges = mapData?.bridges ?? [];
    if (bridges.length === 0) return;

    const archMaterial = new THREE.MeshStandardMaterial({
      color: 0x8eaec2,
      roughness: 0.38,
      metalness: 0.64,
    });
    let archCount = 0;

    for (const bridge of bridges) {
      for (const path of bridge.paths ?? []) {
        if (!Array.isArray(path) || path.length < 2) continue;
        const { distances, length } = measurePath(path);
        if (length < 10) continue;

        const halfW = (bridge.width ?? 2.2) * 0.5 + 0.08;
        const steps = 12;

        for (const side of [-1, 1]) {
          const pts = [];
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const d = t * length;
            const p = samplePath(path, distances, d);
            if (!p) continue;
            const deckY = bridgeElevation(d, length, bridge);
            const archLift = Math.sin(t * Math.PI) * 1.45;
            pts.push(
              new THREE.Vector3(
                p.x + side * p.nx * halfW,
                deckY + 0.85 + archLift,
                p.z + side * p.nz * halfW
              )
            );
          }
          if (pts.length < 3) continue;
          const curve = new THREE.CatmullRomCurve3(pts);
          const archGeo = new THREE.TubeGeometry(curve, 16, 0.045, 6, false);
          const archMesh = new THREE.Mesh(archGeo, archMaterial);
          archMesh.name = `mofiz-lake-bridge-arch-${bridge.id ?? archCount}-${side > 0 ? 'r' : 'l'}`;
          archMesh.castShadow = true;
          overlayGroup.add(archMesh);
          ownedGeometries.add(archGeo);
          ownedMaterials.add(archMaterial);
          archCount++;
        }
      }
    }
    if (archCount === 0) {
      archMaterial.dispose();
    }
  };

  await Promise.allSettled([
    applyMainGateDecals(),
    applyRoadUpgrades(),
    applyCentralMosqueUpgrades(),
    applyMonumentsUpgrades(),
    applyBridgeUpgrades(),
  ]);

  if (assetLoader.disposed) {
    for (const tex of ownedTextures) tex.dispose();
    for (const geo of ownedGeometries) geo.dispose();
    for (const mat of ownedMaterials) mat.dispose();
    ownedTextures.clear();
    overlayGroup.clear();
    return null;
  }

  world.group?.add(overlayGroup);

  let disposed = false;
  const waveAResources = {
    overlayGroup,
    assetLoader,
    dispose() {
      if (disposed) return;
      disposed = true;
      assetLoader.dispose();
      for (const tex of ownedTextures) tex.dispose();
      for (const geo of ownedGeometries) geo.dispose();
      for (const mat of ownedMaterials) mat.dispose();
      ownedTextures.clear();
      ownedGeometries.clear();
      ownedMaterials.clear();
      overlayGroup.removeFromParent();
      overlayGroup.clear();
    },
  };
  world.waveAResources = waveAResources;
  return waveAResources;
}
