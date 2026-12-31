import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { batchStaticGlb } from '../world/batchStaticGlb.js';

export const SHUTTLE_MODEL_RELATIVE_PATH = 'models/electric_campus_shuttle.glb';

export const SHUTTLE_CONFIG = Object.freeze({
  maxSpeed: 6.9,            // ~25 km/h, typical campus electric cart
  reverseSpeed: 2.0,        // ~7 km/h reverse cap
  acceleration: 1.6,
  reverseAcceleration: 1.2,
  braking: 4.0,
  lateralAccel: 2.5,
  rolling: 0.22,
  drag: 0.017,
  wheelbase: 2.60,          // Axle_RL/RR z=1.24 minus Steer_FL/FR z=-1.36
  maxSteer: 0.44,           // Min turn radius ~5.5 m (fits r >= 6.2 m loops)
  wheelRadius: 0.295,
  halfWidth: 0.78,
  halfLength: 2.34,
  front: 2.34,              // Alias for rectangleFootprint / SAT contact helpers
  rear: 2.34,
  height: 2.05,
  steeringWheelRatio: 3.2,
});

export const SHUTTLE_SEAT_NAMES = Object.freeze([
  'Seat_Driver_RHD',
  'Seat_Front_L',
  'Seat_Row2_L', 'Seat_Row2_C', 'Seat_Row2_R',
  'Seat_Row3_L', 'Seat_Row3_C', 'Seat_Row3_R',
  'Seat_Rear_L', 'Seat_Rear_C', 'Seat_Rear_R',
]);

const DEFAULT_SEAT_TRANSFORMS = Object.freeze({
  Seat_Driver_RHD: { pos: [0.34, 0.84, -1.12], rot: [0, 0, 0, 1] },
  Seat_Front_L: { pos: [-0.34, 0.84, -1.12], rot: [0, 0, 0, 1] },
  Seat_Row2_L: { pos: [-0.4, 0.84, -0.22], rot: [0, 0, 0, 1] },
  Seat_Row2_C: { pos: [0, 0.84, -0.22], rot: [0, 0, 0, 1] },
  Seat_Row2_R: { pos: [0.4, 0.84, -0.22], rot: [0, 0, 0, 1] },
  Seat_Row3_L: { pos: [-0.4, 0.84, 0.72], rot: [0, 0, 0, 1] },
  Seat_Row3_C: { pos: [0, 0.84, 0.72], rot: [0, 0, 0, 1] },
  Seat_Row3_R: { pos: [0.4, 0.84, 0.72], rot: [0, 0, 0, 1] },
  Seat_Rear_L: { pos: [-0.4, 0.84, 1.52], rot: [0, -1, 0, 0] },
  Seat_Rear_C: { pos: [0, 0.84, 1.52], rot: [0, -1, 0, 0] },
  Seat_Rear_R: { pos: [0.4, 0.84, 1.52], rot: [0, -1, 0, 0] },
});

const NO_CAST_SHADOW_RE = /^(Glass_Windshield|Decal_|Interior_DomeLights|Cockpit_DashCluster|SteeringWheel)|AmberLight|HeadlightBulb|RedTaillight|Mat_DomeLight|Mat_DashScreen/i;

/** Resolve the shuttle GLB URL relative to Vite's BASE_URL (safe for GitHub Pages subpaths). */
export function resolveShuttleModelUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${SHUTTLE_MODEL_RELATIVE_PATH}`;
}

export function applyShuttleShadowFlags(root) {
  root.traverse(obj => {
    if (!obj.isMesh) return;
    const tag = `${obj.name || ''} ${obj.material?.name || ''}`;
    const isTransparentOrDecal = NO_CAST_SHADOW_RE.test(tag);
    obj.castShadow = !isTransparentOrDecal;
    obj.receiveShadow = true;
  });
}

/**
 * Bind all rigged nodes in a shuttle scene root without mutating geometry.
 * Captures SteeringWheel_Pivot's exported -34° tilt quaternion so spinning
 * around its steering-column axis never overwrites the tilt.
 */
export function bindShuttleRig(root) {
  const byName = name => root.getObjectByName(name) ?? null;
  const steerFL = byName('Steer_FL');
  const steerFR = byName('Steer_FR');
  const wheelFL = byName('Wheel_FL');
  const wheelFR = byName('Wheel_FR');
  const wheelRL = byName('Wheel_RL');
  const wheelRR = byName('Wheel_RR');
  const steeringWheelPivot = byName('SteeringWheel_Pivot');
  const steeringWheelBaseQuat = steeringWheelPivot ? steeringWheelPivot.quaternion.clone() : new THREE.Quaternion();
  const seats = {};
  for (const name of SHUTTLE_SEAT_NAMES) seats[name] = byName(name);
  return {
    steerFL,
    steerFR,
    steers: [steerFL, steerFR].filter(Boolean),
    wheelFL,
    wheelFR,
    wheelRL,
    wheelRR,
    wheels: [wheelFL, wheelFR, wheelRL, wheelRR].filter(Boolean),
    steeringWheelPivot,
    steeringWheelBaseQuat,
    seats,
  };
}

let cachedTemplatePromise = null;
let cachedTemplateScene = null;
let cachedTemplateUrl = null;

function disposeObjectTree(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse(obj => {
    if (obj.geometry) geometries.add(obj.geometry);
    for (const mat of [obj.material].flat().filter(Boolean)) {
      materials.add(mat);
      for (const value of Object.values(mat)) {
        if (value?.isTexture) textures.add(value);
      }
    }
  });
  geometries.forEach(g => g.dispose());
  materials.forEach(m => m.dispose());
  textures.forEach(t => t.dispose());
}

/** Load and cache the GLB template once across all shuttle instances. */
export function loadShuttleTemplate({ url, baseURL, gltfLoader } = {}) {
  const resolvedUrl = url ?? resolveShuttleModelUrl(baseURL);
  if (cachedTemplatePromise && cachedTemplateUrl === resolvedUrl && !gltfLoader) {
    return cachedTemplatePromise;
  }
  const loader = gltfLoader ?? new GLTFLoader();
  const promise = Promise.resolve()
    .then(() => loader.loadAsync(resolvedUrl))
    .then(gltf => {
      const scene = gltf?.scene;
      if (!scene) throw new Error('Loaded electric_campus_shuttle.glb contains no scene');
      applyShuttleShadowFlags(scene);
      const dynamicNodes = new Set(['Steer_FL', 'Steer_FR', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR', 'SteeringWheel_Pivot']);
      const isDynamicChild = (obj) => {
        let cur = obj;
        while (cur && cur !== scene) {
          if (dynamicNodes.has(cur.name)) return true;
          cur = cur.parent;
        }
        return false;
      };
      batchStaticGlb(scene, { pruneHidden: false, skipMesh: isDynamicChild, mergeUntexturedSolid: true, solidMode: 'coarse', singleSolid: true, prefix: 'shuttle-static-batch' });
      for (const dynName of ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR', 'SteeringWheel_Pivot']) {
        const node = scene.getObjectByName(dynName);
        if (!node) continue;
        if (node.isMesh && node.parent) {
          // Wrap mesh node in a Group pivot of the same name so batchStaticGlb merges tire+rim+disc safely without detaching the wheel!
          const pivot = new THREE.Group();
          pivot.name = dynName;
          pivot.position.copy(node.position);
          pivot.quaternion.copy(node.quaternion);
          pivot.scale.copy(node.scale);
          node.parent.add(pivot);
          node.position.set(0, 0, 0);
          node.quaternion.identity();
          node.scale.set(1, 1, 1);
          node.name = `${dynName}_Tire`;
          pivot.add(node);
          batchStaticGlb(pivot, { pruneHidden: false, mergeUntexturedSolid: true, solidMode: 'coarse', singleSolid: dynName.startsWith('Wheel_'), prefix: `shuttle-${dynName}-batch` });
        } else {
          batchStaticGlb(node, { pruneHidden: false, mergeUntexturedSolid: true, solidMode: 'coarse', singleSolid: dynName.startsWith('Wheel_'), prefix: `shuttle-${dynName}-batch` });
        }
      }
      if (!gltfLoader) {
        cachedTemplateScene = scene;
      }
      return scene;
    })
    .catch(err => {
      if (!gltfLoader && cachedTemplateUrl === resolvedUrl) {
        cachedTemplatePromise = null;
        cachedTemplateScene = null;
      }
      throw err;
    });
  if (!gltfLoader) {
    cachedTemplateUrl = resolvedUrl;
    cachedTemplatePromise = promise;
  }
  return promise;
}

export function disposeShuttleTemplateCache() {
  if (cachedTemplateScene) disposeObjectTree(cachedTemplateScene);
  cachedTemplateScene = null;
  cachedTemplatePromise = null;
  cachedTemplateUrl = null;
}

/**
 * Clone a parsed template scene while sharing geometries and immutable materials.
 * Damage tinting clones materials lazily per-instance only when damaged.
 */
export function cloneShuttleModel(template) {
  const group = new THREE.Group();
  group.name = 'electric-campus-shuttle';
  const body = new THREE.Group();
  body.name = 'shuttle-body';
  const visual = template.clone(true);
  applyShuttleShadowFlags(visual);
  body.add(visual);
  group.add(body);

  const rig = bindShuttleRig(visual);
  const sharedMaterials = new Set();
  const clonedMaterials = new Set();
  let materialsIsolated = false;

  const ensureUniqueMaterials = () => {
    if (materialsIsolated) return;
    materialsIsolated = true;
    const map = new Map();
    visual.traverse(obj => {
      if (!obj.isMesh || !obj.material) return;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(m => {
          if (!map.has(m)) {
            const c = m.clone();
            clonedMaterials.add(c);
            map.set(m, c);
          }
          return map.get(m);
        });
      } else {
        if (!map.has(obj.material)) {
          const c = obj.material.clone();
          clonedMaterials.add(c);
          map.set(obj.material, c);
        }
        obj.material = map.get(obj.material);
      }
    });
  };

  visual.traverse(obj => {
    if (!obj.isMesh || !obj.material) return;
    for (const m of [obj.material].flat()) sharedMaterials.add(m);
  });

  const baseColors = new Map();
  for (const m of sharedMaterials) {
    if (m.color) baseColors.set(m, m.color.clone());
  }

  let disposed = false;
  return {
    group,
    body,
    visual,
    isPlaceholder: false,
    ...rig,
    applyDamageTint(damage) {
      if (damage <= 0 && !materialsIsolated) return;
      if (damage > 0) ensureUniqueMaterials();
      const targetMats = materialsIsolated ? clonedMaterials : sharedMaterials;
      for (const m of targetMats) {
        if (!m.color) continue;
        // Look up original color by matching material name if isolated.
        let orig = baseColors.get(m);
        if (!orig) {
          for (const [sm, col] of baseColors.entries()) {
            if (sm.name === m.name) { orig = col; break; }
          }
        }
        if (orig) {
          m.color.setRGB(
            orig.r * (1 - damage * 0.45),
            orig.g * (1 - damage * 0.58),
            orig.b * (1 - damage * 0.62)
          );
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clonedMaterials.forEach(m => m.dispose());
      clonedMaterials.clear();
      group.removeFromParent();
      group.clear();
    },
  };
}

/**
 * Synchronous lightweight placeholder matching the exact GLB node hierarchy & anchors
 * so headless Node tests and pre-GLB frames work identically with zero errors.
 */
export function createShuttlePlaceholderModel() {
  const group = new THREE.Group();
  group.name = 'electric-campus-shuttle';
  const body = new THREE.Group();
  body.name = 'shuttle-body';
  const visual = new THREE.Group();
  visual.name = 'ElectricCampusShuttle';
  body.add(visual);
  group.add(body);

  const shellGeo = new THREE.BoxGeometry(SHUTTLE_CONFIG.halfWidth * 2, 0.55, SHUTTLE_CONFIG.halfLength * 2);
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xdfe4e0, roughness: 0.55 });
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.name = 'Body_Placeholder';
  shell.position.set(0, 0.57, 0);
  shell.castShadow = shell.receiveShadow = true;
  visual.add(shell);

  const roofGeo = new THREE.BoxGeometry(1.46, 0.08, 3.84);
  const roof = new THREE.Mesh(roofGeo, shellMat);
  roof.name = 'Body_RoofCanopy';
  roof.position.set(0, 2.0, 0.32);
  roof.castShadow = roof.receiveShadow = true;
  visual.add(roof);

  const wheelGeo = new THREE.CylinderGeometry(SHUTTLE_CONFIG.wheelRadius, SHUTTLE_CONFIG.wheelRadius, 0.18, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222628, roughness: 0.9 });

  const makeWheelNode = (pivotName, wheelName, pos) => {
    const pivot = new THREE.Group();
    pivot.name = pivotName;
    pivot.position.set(...pos);
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.name = wheelName;
    wheel.castShadow = wheel.receiveShadow = true;
    pivot.add(wheel);
    visual.add(pivot);
  };
  makeWheelNode('Steer_FL', 'Wheel_FL', [-0.675, 0.295, -1.36]);
  makeWheelNode('Steer_FR', 'Wheel_FR', [0.675, 0.295, -1.36]);
  makeWheelNode('Axle_RL', 'Wheel_RL', [-0.675, 0.295, 1.24]);
  makeWheelNode('Axle_RR', 'Wheel_RR', [0.675, 0.295, 1.24]);

  const swPivot = new THREE.Group();
  swPivot.name = 'SteeringWheel_Pivot';
  swPivot.position.set(0.34, 0.98, -1.61);
  swPivot.quaternion.set(-0.2923716902732849, 0, 0, 0.9563047885894775);
  visual.add(swPivot);

  for (const name of SHUTTLE_SEAT_NAMES) {
    const anchor = new THREE.Group();
    anchor.name = name;
    const def = DEFAULT_SEAT_TRANSFORMS[name];
    anchor.position.set(...def.pos);
    anchor.quaternion.set(...def.rot);
    visual.add(anchor);
  }

  const rig = bindShuttleRig(visual);
  let disposed = false;
  return {
    group,
    body,
    visual,
    isPlaceholder: true,
    ...rig,
    applyDamageTint(damage) {
      shellMat.color.setRGB(
        0.875 * (1 - damage * 0.45),
        0.894 * (1 - damage * 0.58),
        0.878 * (1 - damage * 0.62)
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      shellGeo.dispose();
      roofGeo.dispose();
      wheelGeo.dispose();
      shellMat.dispose();
      wheelMat.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
