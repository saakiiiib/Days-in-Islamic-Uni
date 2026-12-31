import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachVolumetricFogAndHooks } from '../shaders/parallaxRelief.js';

export const CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH = 'assets/models/central-library-hero.glb';
export const CENTRAL_LIBRARY_GLB_NAME = 'central-library-hero-glb';
export const CENTRAL_LIBRARY_DEFAULT_CENTER = Object.freeze({
  x: -46.25864895619554,
  y: 0,
  z: -193.9352508857114,
});
const NIGHT_GLOW_PREFIX = 'central-library-night-glow-';
const COLLIDER_NAME_RE = /^col(?:lider)?[_-]/i;

/** Resolve the hero GLB URL relative to Vite's BASE_URL (safe for GitHub Pages subpaths). */
export function resolveCentralLibraryHeroUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${CENTRAL_LIBRARY_HERO_MODEL_RELATIVE_PATH}`;
}

/**
 * Compute exact 1:1 placement for central-library-hero.glb.
 * The GLB is authored in exact OSM world meters (glTF Y-up) with origin (0, 0, 0)
 * at the OSM way/532464097 ground center and entrance normal (1.000, -0.0057) /
 * yaw 90.33 deg baked directly into the geometry, so scale = 1 and rotationY = 0.
 */
export function computeCentralLibraryHeroTransform(building, modelRoot) {
  let centerX = CENTRAL_LIBRARY_DEFAULT_CENTER.x;
  let centerZ = CENTRAL_LIBRARY_DEFAULT_CENTER.z;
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
    throw new RangeError('Central Library hero GLB has invalid bounding box');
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

function setWaveCNightGlowVisible(searchRoot, visible) {
  if (!searchRoot?.traverse) return;
  searchRoot.traverse((obj) => {
    if (typeof obj.name === 'string' && obj.name.startsWith(NIGHT_GLOW_PREFIX)) {
      obj.visible = visible;
    }
  });
}

/**
 * Non-destructive async GLB swap controller for King Fahad Bin Abdul Aziz Central Library.
 * Keeps `buildCentralLibrary` and `centralLibraryBodyGroup` intact as fallback on failure,
 * hides Wave C box-aligned night glow strips when the hero GLB is active, mounts the GLB
 * onto `world.group` (`targetGroup`), and disposes GLB GPU resources strictly once without
 * touching caller-owned fallback resources.
 */
export function createCentralLibraryHeroSwap({
  building = null,
  proceduralBodyGroup = null,
  proceduralModel = null,
  targetGroup = null,
  parentGroup = null,
} = {}) {
  const proceduralChildren = proceduralModel?.group ? [...proceduralModel.group.children] : [];
  const state = {
    modelSource: 'procedural',
    loaded: false,
    error: null,
    transform: null,
    url: null,
  };
  let disposed = false;
  let heroRoot = null;
  let loadPromise = null;

  const getMountGroup = () => targetGroup ?? parentGroup ?? proceduralModel?.group ?? null;
  const getOverlayRoot = () => parentGroup ?? proceduralModel?.group?.parent ?? targetGroup ?? null;

  const setProceduralVisible = (visible) => {
    const mount = getMountGroup();
    if (proceduralModel?.group && proceduralModel.group !== mount) {
      proceduralModel.group.visible = visible;
    } else {
      for (const child of proceduralChildren) {
        if (child !== heroRoot) child.visible = visible;
      }
    }
    if (proceduralBodyGroup) proceduralBodyGroup.visible = visible;
    setWaveCNightGlowVisible(getOverlayRoot(), visible);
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

    const resolvedUrl = url ?? resolveCentralLibraryHeroUrl(baseURL);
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
        if (!sceneRoot) throw new Error('Loaded central library hero GLB contains no scene');
        if (disposed) {
          disposeObjectTree(sceneRoot);
          return { status: 'disposed', url: resolvedUrl };
        }

        // Guard against accidental collider nodes inside the hero GLB.
        sceneRoot.traverse((obj) => {
          if (typeof obj.name === 'string' && COLLIDER_NAME_RE.test(obj.name)) {
            throw new Error(`Central Library hero GLB must contain zero colliders (found ${obj.name})`);
          }
        });

        const transform = computeCentralLibraryHeroTransform(building, sceneRoot);
        sceneRoot.name = CENTRAL_LIBRARY_GLB_NAME;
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
              const isGlass = mat.name === 'Mat_LibraryGlass' || /glass|window|glaz/i.test(`${obj.name} ${mat.name}`);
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
        if (!mount) throw new Error('Central Library hero swap has no target mount group');
        heroRoot = sceneRoot;
        mount.add(sceneRoot);
        setProceduralVisible(false);

        state.modelSource = 'glb-hero';
        state.loaded = true;
        state.error = null;
        state.transform = transform;
        onLoad?.({ url: resolvedUrl, transform, scene: sceneRoot });
        return { status: 'loaded', url: resolvedUrl, transform, scene: sceneRoot };
      })
      .catch((error) => {
        if (heroRoot) {
          heroRoot.removeFromParent();
          disposeObjectTree(heroRoot);
          heroRoot = null;
        }
        if (!disposed) {
          setProceduralVisible(true);
          state.modelSource = 'procedural-fallback';
          state.loaded = false;
          state.error = String(error?.message ?? error);
          console.warn('Central Library hero GLB unavailable; keeping procedural fallback:', error);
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
    dispose() {
      if (disposed) return;
      disposed = true;
      if (heroRoot) {
        heroRoot.removeFromParent();
        disposeObjectTree(heroRoot);
        heroRoot = null;
      }
    },
  };
}
