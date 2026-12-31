import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { attachVolumetricFogAndHooks } from '../shaders/parallaxRelief.js';

export const AUDITORIUM_HERO_MODEL_RELATIVE_PATH = 'assets/models/auditorium-hero.glb';
export const AUDITORIUM_GLB_NAME = 'auditorium-hero-glb';
export const AUDITORIUM_DEFAULT_CENTER = Object.freeze({
  x: 83.70175894782295,
  y: 0,
  z: 88.50456115487297,
});
const FLOODLIGHT_PREFIX = 'auditorium-night-floodlight-';
const COLLIDER_NAME_RE = /^col(?:lider)?[_-]/i;

/** Resolve the hero GLB URL relative to Vite's BASE_URL (safe for GitHub Pages subpaths). */
export function resolveAuditoriumHeroUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${AUDITORIUM_HERO_MODEL_RELATIVE_PATH}`;
}

/**
 * Compute exact 1:1 placement for auditorium-hero.glb.
 * The GLB is authored in exact OSM world meters (glTF Y-up) with origin (0, 0, 0)
 * at the OSM relation/7650711 ground center and entrance normal (0.041, -0.999)
 * baked directly into the geometry, so scale = 1 and rotationY = 0.
 */
export function computeAuditoriumHeroTransform(building, modelRoot) {
  let centerX = AUDITORIUM_DEFAULT_CENTER.x;
  let centerZ = AUDITORIUM_DEFAULT_CENTER.z;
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
    throw new RangeError('Auditorium hero GLB has invalid bounding box');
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

function setWaveCFloodlightsVisible(searchRoot, visible) {
  if (!searchRoot?.traverse) return;
  searchRoot.traverse((obj) => {
    if (typeof obj.name === 'string' && obj.name.startsWith(FLOODLIGHT_PREFIX)) {
      obj.visible = visible;
    }
  });
}

/**
 * Non-destructive async GLB swap controller for Birshreshtha Hamidur Rahman Auditorium.
 * Keeps `buildAuditorium` and `auditoriumBodyGroup` intact as fallback on failure,
 * hides Wave C box-aligned floodlight strips when the hero GLB is active, and disposes
 * GLB GPU resources strictly once without touching caller-owned fallback resources.
 */
export function createAuditoriumHeroSwap({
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

  const getMountGroup = () => targetGroup ?? proceduralModel?.group ?? parentGroup ?? null;
  const getOverlayRoot = () => parentGroup ?? proceduralModel?.group?.parent ?? null;

  const setProceduralVisible = (visible) => {
    for (const child of proceduralChildren) {
      if (child !== heroRoot) child.visible = visible;
    }
    if (proceduralBodyGroup) proceduralBodyGroup.visible = visible;
    setWaveCFloodlightsVisible(getOverlayRoot(), visible);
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

    const resolvedUrl = url ?? resolveAuditoriumHeroUrl(baseURL);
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
        if (!sceneRoot) throw new Error('Loaded auditorium hero GLB contains no scene');
        if (disposed) {
          disposeObjectTree(sceneRoot);
          return { status: 'disposed', url: resolvedUrl };
        }

        // Guard against accidental collider nodes inside the hero GLB.
        sceneRoot.traverse((obj) => {
          if (typeof obj.name === 'string' && COLLIDER_NAME_RE.test(obj.name)) {
            throw new Error(`Auditorium hero GLB must contain zero colliders (found ${obj.name})`);
          }
        });

        const transform = computeAuditoriumHeroTransform(building, sceneRoot);
        sceneRoot.name = AUDITORIUM_GLB_NAME;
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
              const label = `${obj.name} ${mat.name}`;
              const isGlass = /glass|window|glaz/i.test(label);
              attachVolumetricFogAndHooks(mat, overhaulUniforms, {
                cacheKey: isGlass ? 'iu-auditorium-glass' : 'iu-auditorium-solid',
                groundAO: true,
                weathering: !isGlass,
                interiorParallax: Boolean(isGlass && interiorParallax),
                useWorldWindowGrid: Boolean(isGlass && interiorParallax),
              });
            }
          }
        });

        const mount = getMountGroup();
        if (!mount) throw new Error('Auditorium hero swap has no target mount group');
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
          console.warn('Auditorium hero GLB unavailable; keeping procedural fallback:', error);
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
