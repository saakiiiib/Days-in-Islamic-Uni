import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { batchStaticGlb } from '../world/batchStaticGlb.js';
import {
  CAMPUS_STUDENT_VARIANTS,
  createCampusStudentCharacter,
  updateCampusStudent,
  disposeCampusStudent,
} from './campusStudents.js';

export const RIGGED_PEDESTRIAN_MODEL_RELATIVE_PATH = '';
export const RIGGED_WALK_MIN_SPEED = 0.08;
export const RIGGED_CROSSFADE_SEC = 0.20;
export const RIGGED_DEFAULT_WALK_REF_SPEED = 1.7644;
export const RIGGED_WALK_TIME_SCALE_MIN = 0.25;
export const RIGGED_WALK_TIME_SCALE_MAX = 1.60;
// Days pedestrian yaw faces local -Z; procedural students & skinned rigs face local +Z -> yaw + Math.PI.
export const RIGGED_DEFAULT_FACING_OFFSET = Math.PI;
export const RIGGED_DEFAULT_RETRY_COOLDOWN_SEC = 30.0;

/**
 * Device-profile presets mirroring MURAL_PERF_PRESETS (touch -> phone, else desktop).
 * Shadow flags never exceed CrowdRenderer's existing castShadow=true / receiveShadow=true;
 * the phone preset disables shadow casting entirely to protect mobile frame times.
 */
export const RIGGED_PEDESTRIAN_PRESETS = Object.freeze({
  desktop: Object.freeze({
    name: 'desktop',
    nearEnterRadius: 22,
    nearExitRadius: 28,
    maxRigged: 6,
    castShadow: true,
    receiveShadow: true,
  }),
  phone: Object.freeze({
    name: 'phone',
    nearEnterRadius: 14,
    nearExitRadius: 19,
    maxRigged: 2,
    castShadow: false,
    receiveShadow: true,
  }),
});

const MATERIAL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'lightMap',
];

export const RIGGED_OUTFIT_PALETTES = CAMPUS_STUDENT_VARIANTS;

function pickOutfitIndex(agentId, instances) {
  const used = new Set();
  for (const inst of instances.values()) {
    if (Number.isInteger(inst.outfitIndex)) used.add(inst.outfitIndex);
  }
  const base = Math.abs((Number(agentId) || 0) * 5 + 1) % CAMPUS_STUDENT_VARIANTS.length;
  for (let step = 0; step < CAMPUS_STUDENT_VARIANTS.length; step++) {
    const candidate = (base + step) % CAMPUS_STUDENT_VARIANTS.length;
    if (!used.has(candidate)) return candidate;
  }
  return base;
}

export function resolveRiggedPedestrianUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return RIGGED_PEDESTRIAN_MODEL_RELATIVE_PATH
    ? `${envBase.replace(/\/?$/, '/')}${RIGGED_PEDESTRIAN_MODEL_RELATIVE_PATH}`
    : '';
}

function findClip(animations, targetName) {
  const list = Array.isArray(animations) ? animations : [];
  const exact = list.find(clip => clip?.name === targetName);
  if (exact) return exact;
  const lower = targetName.toLowerCase();
  return list.find(clip => typeof clip?.name === 'string' && clip.name.toLowerCase() === lower) ?? null;
}

function readWalkRefSpeed(sceneRoot) {
  const rigNode = sceneRoot?.getObjectByName?.('StudentRig') ?? sceneRoot;
  const value = rigNode?.userData?.walk_anim_ref_speed_mps;
  return typeof value === 'number' && Number.isFinite(value) && value > 0.05
    ? value
    : RIGGED_DEFAULT_WALK_REF_SPEED;
}

function normalizeTemplate(gltf) {
  if (!gltf?.scene) throw new Error('Rigged pedestrian GLB is missing a scene root.');
  const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
  return {
    scene: gltf.scene,
    animations,
    walkRefSpeed: readWalkRefSpeed(gltf.scene),
    idleClip: findClip(animations, 'Idle'),
    walkClip: findClip(animations, 'Walk'),
  };
}

function disposeTemplateResources(template) {
  const root = template?.scene;
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const skeletons = new Set();
  root.traverse(node => {
    if (node.isSkinnedMesh && node.skeleton) skeletons.add(node.skeleton);
    if (node.geometry) geometries.add(node.geometry);
    if (node.material) {
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of list) {
        if (!mat) continue;
        materials.add(mat);
        for (const key of MATERIAL_TEX_KEYS) {
          if (mat[key]?.dispose) textures.add(mat[key]);
        }
      }
    }
  });
  for (const skeleton of skeletons) skeleton.dispose?.();
  for (const tex of textures) {
    tex.image?.close?.();
    tex.dispose();
  }
  for (const mat of materials) mat.dispose?.();
  for (const geo of geometries) geo.dispose?.();
  root.clear?.();
}

export async function loadRiggedPedestrianTemplate({ url, baseURL, gltfLoader } = {}) {
  const resolvedUrl = url ?? resolveRiggedPedestrianUrl(baseURL);
  if (!resolvedUrl) return null;
  const loader = gltfLoader ?? new GLTFLoader();
  const gltf = await loader.loadAsync(resolvedUrl);
  return gltf;
}

/**
 * Per-pedestrian near/far LOD manager.
 * By default upgrades the nearest capped pedestrians inside the near radius to clean,
 * normal-proportioned procedural shirt-and-pants campus students (plus modest female
 * variants) with zero external GLB fetch. Still supports an optional `loadTemplate`
 * override for tests/external rigged templates.
 */
export class RiggedPedestrianLod {
  constructor({
    touch = false,
    preset = null,
    nearEnterRadius,
    nearExitRadius,
    maxRigged,
    castShadow,
    receiveShadow,
    facingOffset = RIGGED_DEFAULT_FACING_OFFSET,
    walkMinSpeed = RIGGED_WALK_MIN_SPEED,
    crossFadeSec = RIGGED_CROSSFADE_SEC,
    retryCooldownSec = RIGGED_DEFAULT_RETRY_COOLDOWN_SEC,
    loadTemplate = null,
    disposeTemplate = true,
    baseURL,
    gltfLoader,
  } = {}) {
    const requested = preset ?? (touch ? 'phone' : 'desktop');
    const presetKey = Object.prototype.hasOwnProperty.call(RIGGED_PEDESTRIAN_PRESETS, requested)
      ? requested
      : touch
        ? 'phone'
        : 'desktop';
    this.preset = RIGGED_PEDESTRIAN_PRESETS[presetKey];

    const resolvedEnter = Number.isFinite(nearEnterRadius) ? Math.max(0, nearEnterRadius) : this.preset.nearEnterRadius;
    const resolvedExit = Number.isFinite(nearExitRadius) ? nearExitRadius : this.preset.nearExitRadius;
    this.nearEnterRadius = resolvedEnter;
    this.nearExitRadius = Math.max(resolvedEnter, resolvedExit);
    this.maxRigged = Number.isFinite(maxRigged) ? Math.max(0, Math.floor(maxRigged)) : this.preset.maxRigged;
    this.castShadow = typeof castShadow === 'boolean' ? castShadow : this.preset.castShadow;
    this.receiveShadow = typeof receiveShadow === 'boolean' ? receiveShadow : this.preset.receiveShadow;
    this.facingOffset = Number.isFinite(facingOffset) ? facingOffset : RIGGED_DEFAULT_FACING_OFFSET;
    this.walkMinSpeed = Number.isFinite(walkMinSpeed) ? Math.max(0, walkMinSpeed) : RIGGED_WALK_MIN_SPEED;
    this.crossFadeSec = Number.isFinite(crossFadeSec) ? Math.max(0, crossFadeSec) : RIGGED_CROSSFADE_SEC;
    this.retryCooldownSec = Number.isFinite(retryCooldownSec) ? Math.max(0, retryCooldownSec) : RIGGED_DEFAULT_RETRY_COOLDOWN_SEC;

    this._loadTemplate = typeof loadTemplate === 'function' ? loadTemplate : null;
    this._procedural = !this._loadTemplate;
    this._disposeTemplate = Boolean(disposeTemplate);
    this._baseURL = baseURL;
    this._gltfLoader = gltfLoader;

    this.group = new THREE.Group();
    this.group.name = 'campus-pedestrians-rigged';
    this.status = this._procedural ? 'loaded' : 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
    this.template = null;
    this.instances = new Map();
    this.activeIds = new Set();
    this.loadCalls = 0;
    this.elapsed = 0;
    this.failedAt = -Infinity;
    this.disposed = false;
    this._loadPromise = null;
  }

  get activeCount() {
    return this.instances.size;
  }

  isRigged(agentId) {
    return this.instances.has(agentId);
  }

  getRiggedInstance(agentId) {
    return this.instances.get(agentId) ?? null;
  }

  shouldUseRigged(agentId, distance) {
    if (!Number.isFinite(distance)) return false;
    return this.instances.has(agentId)
      ? distance <= this.nearExitRadius
      : distance <= this.nearEnterRadius;
  }

  selectCandidates(agents, viewer) {
    if (!viewer || !Array.isArray(agents) || this.maxRigged <= 0) {
      return { hasAnyWithinEnter: false, selected: [] };
    }
    let hasAnyWithinEnter = false;
    const eligible = [];
    for (const agent of agents) {
      if (!agent?.position) continue;
      const distance = Math.hypot(agent.position.x - viewer.x, agent.position.z - viewer.z);
      if (distance <= this.nearEnterRadius) hasAnyWithinEnter = true;
      if (this.shouldUseRigged(agent.id, distance)) {
        eligible.push({ agent, distance });
      }
    }
    eligible.sort((a, b) => a.distance - b.distance || (a.agent.id ?? 0) - (b.agent.id ?? 0));
    return {
      hasAnyWithinEnter,
      selected: eligible.slice(0, this.maxRigged),
    };
  }

  ensureTemplateLoaded() {
    if (this._procedural || this.disposed || this.status === 'loading' || this.status === 'loaded') {
      return this._loadPromise;
    }
    if (this.status === 'failed' && this.elapsed - this.failedAt < this.retryCooldownSec) {
      return null;
    }
    this.status = 'loading';
    this.loadCalls += 1;
    const invoke = () => Promise.resolve().then(() => this._loadTemplate({ baseURL: this._baseURL, gltfLoader: this._gltfLoader }));

    this._loadPromise = invoke()
      .then(gltf => {
        const normalized = normalizeTemplate(gltf);
        if (this.disposed) {
          if (this._disposeTemplate) disposeTemplateResources(normalized);
          return null;
        }
        this.template = normalized;
        this.status = 'loaded';
        return normalized;
      })
      .catch(error => {
        if (!this.disposed) {
          this.status = 'failed';
          this.failedAt = this.elapsed;
          console.warn('Rigged pedestrian template unavailable; keeping instanced crowd fallback:', error);
        }
        return null;
      })
      .finally(() => {
        this._loadPromise = null;
      });

    return this._loadPromise;
  }

  createProceduralInstance(agent) {
    const outfitIndex = pickOutfitIndex(agent.id, this.instances);
    const model = createCampusStudentCharacter(outfitIndex);
    // Collapse dozens of untextured sub-parts inside each animating pivot so a nearby student costs ~8-12 draws instead of 71.
    const batchGeos = [];
    const batchMats = [];
    const groups = [];
    const skipSet = new Set();
    const cRig = model.userData?.campusRig;
    for (const key of ['standingParts', 'seatedParts']) {
      if (Array.isArray(cRig?.[key])) for (const p of cRig[key]) skipSet.add(p);
    }
    model.traverse((n) => { if (n.isGroup || n === model) groups.push(n); });
    for (const grp of groups) {
      if (grp.children.filter((c) => c.isMesh && !skipSet.has(c)).length < 2) continue;
      const before = new Set(grp.children);
      batchStaticGlb(grp, {
        mergeUntexturedSolid: true,
        solidMode: 'coarse',
        singleSolid: true,
        disposeReplaced: false,
        directChildrenOnly: true,
        skipMesh: (obj) => skipSet.has(obj),
        prefix: 'rigged-student-batch',
      });
      for (const ch of grp.children) {
        if (!before.has(ch) && ch.isMesh) {
          if (ch.geometry) batchGeos.push(ch.geometry);
          if (ch.material) batchMats.push(ch.material);
        }
      }
    }
    model.traverse(node => {
      if (!node.isMesh) return;
      node.castShadow = this.castShadow;
      node.receiveShadow = this.receiveShadow;
      node.frustumCulled = false;
    });

    const root = new THREE.Group();
    root.name = `rigged-pedestrian-${agent.id}`;
    root.add(model);
    this.group.add(root);

    const visualSpeed = Math.max(agent.speed ?? 0, agent.avoidSpeed ?? 0);
    const instance = {
      id: agent.id,
      procedural: true,
      outfitIndex,
      batchGeos,
      batchMats,
      root,
      scene: model,
      mixer: null,
      actions: {},
      skeletons: new Set(),
      currentClip: visualSpeed > this.walkMinSpeed ? 'Walk' : 'Idle',
      currentAction: null,
      walkTimeScale: 1,
    };
    this.instances.set(agent.id, instance);
    this.activeIds.add(agent.id);
    return instance;
  }

  createInstance(agent) {
    if (this._procedural) return this.createProceduralInstance(agent);

    const clonedScene = cloneSkinned(this.template.scene);
    const skeletons = new Set();
    clonedScene.traverse(node => {
      if (node.isSkinnedMesh && node.skeleton) skeletons.add(node.skeleton);
      if (!node.isMesh) return;
      node.castShadow = this.castShadow;
      node.receiveShadow = this.receiveShadow;
      node.frustumCulled = false;
    });

    const root = new THREE.Group();
    root.name = `rigged-pedestrian-${agent.id}`;
    root.scale.setScalar(0.95 + ((agent.id ?? 0) % 4) * 0.025);
    root.add(clonedScene);
    this.group.add(root);

    const mixer = new THREE.AnimationMixer(clonedScene);
    const actions = {
      Idle: this.template.idleClip ? mixer.clipAction(this.template.idleClip) : null,
      Walk: this.template.walkClip ? mixer.clipAction(this.template.walkClip) : null,
    };

    const instance = {
      id: agent.id,
      procedural: false,
      root,
      scene: clonedScene,
      mixer,
      actions,
      skeletons,
      currentClip: null,
      currentAction: null,
      walkTimeScale: 1,
    };

    const visualSpeed = Math.max(agent.speed ?? 0, agent.avoidSpeed ?? 0);
    this.applyAnimationState(instance, visualSpeed, 0);
    this.instances.set(agent.id, instance);
    this.activeIds.add(agent.id);
    return instance;
  }

  playAction(instance, clipName, fadeSec) {
    const next = clipName ? instance.actions[clipName] : null;
    if (!next) return false;
    if (instance.currentAction === next) return true;

    next.enabled = true;
    next.paused = false;
    next.setEffectiveWeight(1);
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = false;
    next.reset();
    next.play();

    if (instance.currentAction && instance.currentAction !== next) {
      if (fadeSec > 0) {
        instance.currentAction.crossFadeTo(next, fadeSec, false);
      } else {
        instance.currentAction.stop();
      }
    }
    instance.currentAction = next;
    instance.currentClip = clipName;
    return true;
  }

  applyAnimationState(instance, visualSpeed, fadeSec) {
    const safeSpeed = Number.isFinite(visualSpeed) && visualSpeed > 0 ? visualSpeed : 0;
    const wantWalk = safeSpeed > this.walkMinSpeed;
    const targetClip = wantWalk
      ? (instance.actions.Walk ? 'Walk' : instance.actions.Idle ? 'Idle' : null)
      : (instance.actions.Idle ? 'Idle' : instance.actions.Walk ? 'Walk' : null);
    if (!targetClip) return;

    this.playAction(instance, targetClip, fadeSec);
    const action = instance.actions[targetClip];
    if (!action) return;
    if (targetClip === 'Walk') {
      const rate = THREE.MathUtils.clamp(
        safeSpeed / this.template.walkRefSpeed,
        RIGGED_WALK_TIME_SCALE_MIN,
        RIGGED_WALK_TIME_SCALE_MAX
      );
      instance.walkTimeScale = rate;
      action.setEffectiveTimeScale(rate);
    } else {
      instance.walkTimeScale = 1;
      action.setEffectiveTimeScale(1);
    }
  }

  applyReactionPose(instance, renderState) {
    const fallen = renderState?.reactionBlend ?? 0;
    const state = renderState?.reactionState;
    const duration = Math.max(0.01, renderState?.reactionDuration ?? 0.01);
    const stumble = state === 'stumble'
      ? Math.sin((1 - (renderState?.reactionTime ?? 0) / duration) * Math.PI) * (renderState?.reactionStrength ?? 1)
      : 0;
    instance.scene.position.y = fallen * 0.23 - stumble * 0.045;
    instance.scene.rotation.x = stumble * 0.36;
    instance.scene.rotation.z = fallen * 1.28 + stumble * 0.18;
  }

  releaseInstance(agentId) {
    const instance = this.instances.get(agentId);
    if (!instance) return false;
    this.instances.delete(agentId);
    this.activeIds.delete(agentId);

    if (instance.procedural) {
      for (const g of instance.batchGeos ?? []) g.dispose?.();
      for (const m of instance.batchMats ?? []) m.dispose?.();
      disposeCampusStudent(instance.scene);
    } else {
      for (const action of Object.values(instance.actions)) {
        action?.stop?.();
      }
      instance.mixer?.uncacheRoot?.(instance.scene);
      instance.currentAction = null;
      instance.currentClip = null;
      for (const skeleton of instance.skeletons) {
        skeleton.dispose?.();
      }
      instance.skeletons.clear();
    }
    instance.root.removeFromParent?.();
    this.group.remove(instance.root);
    return true;
  }

  removeAgent(agentId) {
    return this.releaseInstance(agentId);
  }

  releaseAllInstances() {
    for (const id of [...this.instances.keys()]) {
      this.releaseInstance(id);
    }
  }

  update(dt, agents, { viewer = null, isVisible = null, getRenderState = null } = {}) {
    if (this.disposed) return this.activeIds;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.elapsed += safeDt;

    if (!viewer || !Array.isArray(agents) || this.maxRigged <= 0) {
      this.releaseAllInstances();
      return this.activeIds;
    }

    const { hasAnyWithinEnter, selected } = this.selectCandidates(agents, viewer);
    if (this.status !== 'loaded') {
      if (hasAnyWithinEnter) this.ensureTemplateLoaded();
      this.releaseAllInstances();
      return this.activeIds;
    }

    const selectedIds = new Set(selected.map(item => item.agent.id));
    for (const id of [...this.instances.keys()]) {
      if (!selectedIds.has(id)) this.releaseInstance(id);
    }

    for (const { agent } of selected) {
      const instance = this.instances.get(agent.id) ?? this.createInstance(agent);
      const visible = isVisible ? Boolean(isVisible(agent)) : true;
      instance.root.visible = visible;
      instance.root.position.copy(agent.position);

      const renderState = getRenderState ? getRenderState(agent) : null;
      const yaw = renderState?.renderYaw ?? agent.yaw ?? 0;
      instance.root.rotation.set(0, yaw + this.facingOffset, 0);

      if (!visible) continue;
      const visualSpeed = Math.max(agent.speed ?? 0, agent.avoidSpeed ?? 0);
      if (instance.procedural) {
        instance.currentClip = visualSpeed > this.walkMinSpeed ? 'Walk' : 'Idle';
        updateCampusStudent(instance.scene, safeDt, {
          speed: visualSpeed,
          elapsed: this.elapsed,
          id: agent.id ?? 0,
          conversation: agent.behavior === 'conversation' && !agent.reactionTime && !agent.yielding,
          lookYawOffset: renderState?.lookYawOffset ?? 0,
          reactionState: renderState?.reactionState ?? 'idle',
          reactionBlend: renderState?.reactionBlend ?? 0,
          reactionTime: renderState?.reactionTime ?? 0,
          reactionDuration: renderState?.reactionDuration ?? 0.01,
          reactionStrength: renderState?.reactionStrength ?? 1,
        });
      } else {
        this.applyReactionPose(instance, renderState);
        this.applyAnimationState(instance, visualSpeed, this.crossFadeSec);
        if (safeDt > 0) instance.mixer.update(safeDt);
      }
    }

    return this.activeIds;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseAllInstances();
    if (this._disposeTemplate && this.template) {
      disposeTemplateResources(this.template);
    }
    this.template = null;
    this.group.clear();
  }
}
