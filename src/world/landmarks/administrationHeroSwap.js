import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachVolumetricFogAndHooks } from '../shaders/parallaxRelief.js';

export const ADMINISTRATION_HERO_MODEL_RELATIVE_PATH = 'assets/models/administration-hero.glb';
export const ADMINISTRATION_GLB_NAME = 'administration-hero-glb';
export const ADMINISTRATION_POLES_GROUP_NAME = 'administration-live-flagpoles';
export const ADMINISTRATION_DEFAULT_CENTER = Object.freeze({
  x: 174.5731498727034,
  y: 0,
  z: -145.5558001869354,
});
const STATIC_MESH_SUFFIX_RE = /-(?:architecture|glass|metal|signboard)$/;
const COLLIDER_NAME_RE = /^col(?:lider)?[_-]/i;

/** Resolve the hero GLB URL relative to Vite's BASE_URL (safe for GitHub Pages subpaths). */
export function resolveAdministrationHeroUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${ADMINISTRATION_HERO_MODEL_RELATIVE_PATH}`;
}

/**
 * Compute exact 1:1 placement for administration-hero.glb.
 * The GLB is authored in exact OSM world meters (glTF Y-up) with origin (0, 0, 0)
 * at the OSM relation/18079380 ground center and South entrance normal (0.0266, 0.9996) /
 * yaw 1.52 deg baked directly into the geometry, so scale = 1 and rotationY = 0.
 */
export function computeAdministrationHeroTransform(building, modelRoot) {
  let centerX = ADMINISTRATION_DEFAULT_CENTER.x;
  let centerZ = ADMINISTRATION_DEFAULT_CENTER.z;
  let footprint = null;
  const ring = building?.polygons?.[0]?.[0];
  if (ring?.length) {
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    centerX = (minX + maxX) * 0.5;
    centerZ = (minZ + maxZ) * 0.5;
    footprint = {
      width: maxX - minX,
      depth: maxZ - minZ,
      centerX,
      centerZ,
    };
  }

  modelRoot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(modelRoot);
  const size = box.getSize(new THREE.Vector3());
  if (
    !Number.isFinite(size.x) || size.x <= 0.1 ||
    !Number.isFinite(size.y) || size.y <= 0.1 ||
    !Number.isFinite(size.z) || size.z <= 0.1
  ) {
    throw new RangeError('Administration hero GLB has invalid bounding box');
  }

  const positionY = -box.min.y;
  return {
    position: { x: centerX, y: positionY, z: centerZ },
    scale: 1,
    rotationY: 0,
    minY: box.min.y,
    size: { x: size.x, y: size.y, z: size.z },
    footprint,
  };
}

function disposeObjectTree(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    for (const mat of [obj.material].flat().filter(Boolean)) {
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value?.isTexture) textures.add(value);
      }
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  textures.forEach((t) => t.dispose());
}

/**
 * Rebuild lightweight non-colliding twin ceremonial masts & stone pedestals at the live
 * flag coordinates reported by `academicLandmarks.js`, since the procedural poles are
 * baked inside `-architecture`/`-metal` and the hero GLB intentionally excludes static poles.
 */
function buildLiveFlagpolesGroup(flags = []) {
  const valid = (Array.isArray(flags) ? flags : []).filter(
    (f) => Array.isArray(f?.position) && f.position.length === 3 && Number.isFinite(f?.poleHeight)
  );
  if (!valid.length) return null;

  const group = new THREE.Group();
  group.name = ADMINISTRATION_POLES_GROUP_NAME;

  const stoneMat = new THREE.MeshStandardMaterial({
    name: 'Mat_AdminFlagPedestal',
    color: 0xe6dfd0,
    roughness: 0.84,
    metalness: 0.04,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    name: 'Mat_AdminFlagMast',
    color: 0xd0d8dd,
    roughness: 0.30,
    metalness: 0.85,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    name: 'Mat_AdminFlagFinial',
    color: 0xe2b963,
    roughness: 0.28,
    metalness: 0.90,
  });

  const baseGeo = new THREE.CylinderGeometry(0.26, 0.28, 0.44, 8);
  const collarGeo = new THREE.CylinderGeometry(0.18, 0.21, 0.14, 8);
  const truckGeo = new THREE.CylinderGeometry(0.064, 0.064, 0.10, 8);
  const finialGeo = new THREE.OctahedronGeometry(0.11, 1);

  for (const fs of valid) {
    const [px, py, pz] = fs.position;
    const h = fs.poleHeight;
    const mastH = Math.max(2.0, h - 0.74);

    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.name = `${fs.name ?? 'admin-flag'}-pedestal`;
    base.position.set(px, py + 0.22, pz);
    base.castShadow = base.receiveShadow = true;

    const collar = new THREE.Mesh(collarGeo, stoneMat);
    collar.name = `${fs.name ?? 'admin-flag'}-collar`;
    collar.position.set(px, py + 0.51, pz);
    collar.castShadow = collar.receiveShadow = true;

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.072, mastH, 8), steelMat);
    mast.name = `${fs.name ?? 'admin-flag'}-mast`;
    mast.position.set(px, py + 0.58 + mastH * 0.5, pz);
    mast.castShadow = mast.receiveShadow = true;

    const truck = new THREE.Mesh(truckGeo, steelMat);
    truck.name = `${fs.name ?? 'admin-flag'}-truck`;
    truck.position.set(px, py + h - 0.17, pz);
    truck.castShadow = truck.receiveShadow = true;

    const finial = new THREE.Mesh(finialGeo, brassMat);
    finial.name = `${fs.name ?? 'admin-flag'}-finial`;
    finial.position.set(px, py + h - 0.02, pz);
    finial.castShadow = finial.receiveShadow = true;

    group.add(base, collar, mast, truck, finial);
  }
  return group;
}

/**
 * Non-destructive async GLB swap controller for the IU Administration Building (relation/18079380).
 * Keeps `buildAcademicLandmark` and `administrationBodyGroup` intact as fallback on failure,
 * hides ONLY static meshes (`-architecture`, `-glass`, `-metal`, `-signboard`) inside
 * `administrationModel.group` so the twin live animated flags remain visible & waving on
 * matching runtime masts, and disposes swap-owned GPU resources strictly once.
 */
export function createAdministrationHeroSwap({
  building = null,
  proceduralBodyGroup = null,
  proceduralModel = null,
  targetGroup = null,
  parentGroup = null,
} = {}) {
  const staticMeshes = [];
  if (proceduralModel?.group?.traverse) {
    proceduralModel.group.traverse((obj) => {
      if (typeof obj.name === 'string' && STATIC_MESH_SUFFIX_RE.test(obj.name)) {
        staticMeshes.push(obj);
      }
    });
  }

  const state = {
    modelSource: 'procedural',
    loaded: false,
    error: null,
    transform: null,
    url: null,
  };
  let disposed = false;
  let heroRoot = null;
  let polesRoot = null;
  let loadPromise = null;

  const getMountGroup = () => targetGroup ?? parentGroup ?? proceduralModel?.group ?? null;

  const setProceduralVisible = (visible) => {
    for (const mesh of staticMeshes) {
      mesh.visible = visible;
    }
    if (proceduralBodyGroup) proceduralBodyGroup.visible = visible;
  };

  const cleanupSwapNodes = () => {
    if (heroRoot) {
      heroRoot.removeFromParent();
      disposeObjectTree(heroRoot);
      heroRoot = null;
    }
    if (polesRoot) {
      polesRoot.removeFromParent();
      disposeObjectTree(polesRoot);
      polesRoot = null;
    }
  };

  const load = ({
    url,
    baseURL,
    gltfLoader,
    overhaulUniforms = null,
    interiorParallax = false,
    onLoad,
    onError,
  } = {}) => {
    if (disposed) return Promise.resolve({ status: 'disposed' });
    if (loadPromise) return loadPromise;

    const resolvedUrl = url ?? resolveAdministrationHeroUrl(baseURL);
    state.url = resolvedUrl;
    const loader = gltfLoader ?? new GLTFLoader();

    loadPromise = Promise.resolve()
      .then(() => {
        if (disposed) return null;
        return loader.loadAsync(resolvedUrl);
      })
      .then((gltf) => {
        if (disposed && !gltf) return { status: 'disposed', url: resolvedUrl };
        const sceneRoot = gltf?.scene;
        if (!sceneRoot) throw new Error('Loaded administration hero GLB contains no scene');
        if (disposed) {
          disposeObjectTree(sceneRoot);
          return { status: 'disposed', url: resolvedUrl };
        }

        // Guard against accidental collider nodes inside the hero GLB.
        sceneRoot.traverse((obj) => {
          if (typeof obj.name === 'string' && COLLIDER_NAME_RE.test(obj.name)) {
            throw new Error(`Administration hero GLB must contain zero colliders (found ${obj.name})`);
          }
        });

        const transform = computeAdministrationHeroTransform(building, sceneRoot);
        sceneRoot.name = ADMINISTRATION_GLB_NAME;
        sceneRoot.position.set(transform.position.x, transform.position.y, transform.position.z);
        sceneRoot.scale.setScalar(transform.scale);
        sceneRoot.rotation.set(0, transform.rotationY, 0);

        const hookedMats = new Set();
        sceneRoot.traverse((obj) => {
          if (!obj.isMesh) return;
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (overhaulUniforms) {
            for (const mat of [obj.material].flat().filter(Boolean)) {
              if (hookedMats.has(mat) || !mat.isMeshStandardMaterial) continue;
              hookedMats.add(mat);
              const isGlass = mat.name === 'Mat_AdminGlass' || /glass|window|glaz/i.test(`${obj.name} ${mat.name}`);
              attachVolumetricFogAndHooks(mat, overhaulUniforms, {
                cacheKey: isGlass ? 'iu-landmark-glass' : 'iu-solid-weathered',
                groundAO: true,
                weathering: !isGlass,
                interiorParallax: Boolean(isGlass && interiorParallax),
                useWorldWindowGrid: Boolean(isGlass && interiorParallax),
              });
            }
          }
        });

        const mount = getMountGroup();
        if (!mount) throw new Error('Administration hero swap has no target mount group');
        heroRoot = sceneRoot;
        mount.add(sceneRoot);

        // Keep live animated flags grounded with lightweight runtime masts (0 static poles in GLB).
        polesRoot = buildLiveFlagpolesGroup(proceduralModel?.diagnostics?.features?.flags);
        if (polesRoot) mount.add(polesRoot);

        setProceduralVisible(false);

        state.modelSource = 'glb-hero';
        state.loaded = true;
        state.error = null;
        state.transform = transform;
        onLoad?.({ url: resolvedUrl, transform, scene: sceneRoot });
        return { status: 'loaded', url: resolvedUrl, transform, scene: sceneRoot };
      })
      .catch((error) => {
        cleanupSwapNodes();
        if (!disposed) {
          setProceduralVisible(true);
          state.modelSource = 'procedural-fallback';
          state.loaded = false;
          state.error = String(error?.message ?? error);
          console.warn('Administration hero GLB unavailable; keeping procedural fallback:', error);
          onError?.(error);
        }
        return { status: 'fallback', url: resolvedUrl, error };
      });

    return loadPromise;
  };

  return {
    state,
    load,
    setProceduralVisible,
    getRoot: () => heroRoot,
    getPolesRoot: () => polesRoot,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanupSwapNodes();
    },
  };
}
