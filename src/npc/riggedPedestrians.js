import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const RIGGED_PEDESTRIAN_MODEL_RELATIVE_PATH = 'assets/models/student-hero.glb';
export const RIGGED_WALK_MIN_SPEED = 0.08;
export const RIGGED_CROSSFADE_SEC = 0.20;
export const RIGGED_DEFAULT_WALK_REF_SPEED = 1.7644;
export const RIGGED_WALK_TIME_SCALE_MIN = 0.25;
export const RIGGED_WALK_TIME_SCALE_MAX = 1.60;
// Days pedestrian yaw faces local -Z; student-hero.glb faces local +Z -> yaw + Math.PI.
export const RIGGED_DEFAULT_FACING_OFFSET = Math.PI;
export const RIGGED_DEFAULT_RETRY_COOLDOWN_SEC = 30.0;

/**
 * Device-profile presets mirroring MURAL_PERF_PRESETS (touch -> phone, else desktop).
 * At Main Gate exterior spawn (317.75, -68.66) the nearest pedestrian is ~37.1 m away,
 * so neither preset triggers any rigged-GLB fetch at spawn.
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

const HERO_OUTFIT_MATERIAL_PATTERN = /^Hero_(PanjabiCotton|KeffiyehScarf|ScarfTassel|CharcoalTrousers|Skin|HairBeard|SneakerUpper|SneakerSole|Button)$/;

/**
 * Distinct Islamic University Bangladesh outfit palettes applied to rigged pedestrians.
 * Only named student-hero.glb materials are cloned/tinted so generic test mocks keep
 * sharing their template materials unchanged.
 */
export const RIGGED_OUTFIT_PALETTES = Object.freeze([
  Object.freeze({ panjabi: 0x264869, trousers: 0xe6dfd0, scarf: null,       showScarf: false, skin: 0xc28a62, hair: 0x1b1714, shoe: 0x2b2d34, sole: 0xd8d3c8, button: 0xd8c698 }), // Deep navy panjabi + cream pajama
  Object.freeze({ panjabi: 0x466341, trousers: 0x2a2f36, scarf: 0xd8ccb4,   showScarf: true,  skin: 0xa87049, hair: 0x1e1915, shoe: 0x3b2c23, sole: 0xcfc8ba, button: 0xc8be9e }), // Olive kurta + cream scarf
  Object.freeze({ panjabi: 0x7a2b36, trousers: 0xe8e1d2, scarf: null,       showScarf: false, skin: 0x99603b, hair: 0x181412, shoe: 0x23252a, sole: 0xdad5ca, button: 0xe2c78c }), // Maroon panjabi + ivory pajama
  Object.freeze({ panjabi: 0x4d82ad, trousers: 0x202b3b, scarf: 0xedf0f2,   showScarf: true,  skin: 0xb9825a, hair: 0x221b16, shoe: 0x333942, sole: 0xe0ddd5, button: 0xdce4ea }), // Sky blue panjabi + navy trousers
  Object.freeze({ panjabi: 0x216b6f, trousers: 0x625a4c, scarf: null,       showScarf: false, skin: 0x8d5635, hair: 0x141210, shoe: 0x2f2924, sole: 0xd2cbc0, button: 0xbfb49b }), // Deep teal panjabi + khaki trousers
  Object.freeze({ panjabi: 0xc4943a, trousers: 0x2b2622, scarf: 0x3b3532,   showScarf: true,  skin: 0xcc9770, hair: 0x241d18, shoe: 0x423025, sole: 0xddd7cb, button: 0x5c4223 }), // Mustard ochre panjabi + dark scarf
  Object.freeze({ panjabi: 0x4e5c6b, trousers: 0x1e2228, scarf: null,       showScarf: false, skin: 0xb07850, hair: 0x2a231e, shoe: 0x262930, sole: 0xd4d0c7, button: 0xbac4cf }), // Slate panjabi + charcoal trousers
  Object.freeze({ panjabi: 0x608264, trousers: 0xc9bfa8, scarf: 0x2e4a34,   showScarf: true,  skin: 0xa16a43, hair: 0x1a1512, shoe: 0x493529, sole: 0xe2ddd2, button: 0xd9d2be }), // Sage green panjabi + sand trousers
  Object.freeze({ panjabi: 0x9b4f36, trousers: 0x282b30, scarf: null,       showScarf: false, skin: 0xc78f66, hair: 0x1c1613, shoe: 0x2a2623, sole: 0xd8d2c6, button: 0xd4b995 }), // Terracotta panjabi + charcoal trousers
  Object.freeze({ panjabi: 0x644363, trousers: 0x232d3d, scarf: 0xe0d6e0,   showScarf: true,  skin: 0x915b39, hair: 0x171412, shoe: 0x242730, sole: 0xd9d6d0, button: 0xcbb8ca }), // Dusty plum panjabi + navy trousers
  Object.freeze({ panjabi: 0xebe4d4, trousers: 0x3a4738, scarf: 0x9e3434,   showScarf: true,  skin: 0xb57c53, hair: 0x201915, shoe: 0x3a2e25, sole: 0xdfd8c8, button: 0xcabca0 }), // Classic cream panjabi + red scarf
  Object.freeze({ panjabi: 0x9e8969, trousers: 0x27313d, scarf: null,       showScarf: false, skin: 0xaa734b, hair: 0x2e2925, shoe: 0x312c27, sole: 0xd5cfc2, button: 0xd6c8b0 }), // Warm sand panjabi + navy trousers
]);

const DEFAULT_WALK_SPEED_SCALE_FALLBACK = RIGGED_DEFAULT_WALK_REF_SPEED;

function pickOutfitIndex(agentId, instances) {
  const used = new Set();
  for (const inst of instances.values()) {
    if (Number.isInteger(inst.outfitIndex)) used.add(inst.outfitIndex);
  }
  const base = Math.abs((Number(agentId) || 0) * 5 + 1) % RIGGED_OUTFIT_PALETTES.length;
  for (let step = 0; step < RIGGED_OUTFIT_PALETTES.length; step++) {
    const candidate = (base + step) % RIGGED_OUTFIT_PALETTES.length;
    if (!used.has(candidate)) return candidate;
  }
  return base;
}

function applyOutfitMaterials(clonedScene, palette) {
  const clonedBySource = new Map();
  const ownedMaterials = [];
  let applied = false;

  clonedScene.traverse(node => {
    if (!node.isMesh || !node.material) return;
    const isArray = Array.isArray(node.material);
    const list = isArray ? node.material : [node.material];
    const nextList = list.map(srcMat => {
      if (!srcMat?.isMeshStandardMaterial || !HERO_OUTFIT_MATERIAL_PATTERN.test(srcMat.name || '')) {
        return srcMat;
      }
      applied = true;
      if (clonedBySource.has(srcMat)) return clonedBySource.get(srcMat);
      const mat = srcMat.clone();
      const name = srcMat.name || '';
      if (name === 'Hero_PanjabiCotton') {
        mat.color?.setHex?.(palette.panjabi);
        mat.roughness = 0.88;
      } else if (name === 'Hero_CharcoalTrousers') {
        // Drop dark charcoal base map so cream/navy/khaki/slate trousers tint accurately while retaining normal detail
        mat.map = null;
        mat.color?.setHex?.(palette.trousers);
        mat.roughness = 0.90;
      } else if (name === 'Hero_KeffiyehScarf') {
        mat.visible = Boolean(palette.showScarf);
        if (palette.scarf != null) mat.color?.setHex?.(palette.scarf);
      } else if (name === 'Hero_ScarfTassel') {
        mat.visible = Boolean(palette.showScarf);
        if (palette.scarf != null) mat.color?.setHex?.(palette.scarf);
      } else if (name === 'Hero_Skin') {
        mat.map = null;
        mat.color?.setHex?.(palette.skin);
        mat.roughness = 0.78;
      } else if (name === 'Hero_HairBeard') {
        mat.map = null;
        mat.color?.setHex?.(palette.hair);
        mat.roughness = 0.92;
      } else if (name === 'Hero_SneakerUpper') {
        mat.color?.setHex?.(palette.shoe);
      } else if (name === 'Hero_SneakerSole') {
        mat.color?.setHex?.(palette.sole);
      } else if (name === 'Hero_Button') {
        mat.color?.setHex?.(palette.button);
      }
      mat.needsUpdate = true;
      clonedBySource.set(srcMat, mat);
      ownedMaterials.push(mat);
      return mat;
    });
    if (applied) {
      node.material = isArray ? nextList : nextList[0];
    }
  });

  return ownedMaterials;
}

export function resolveRiggedPedestrianUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${RIGGED_PEDESTRIAN_MODEL_RELATIVE_PATH}`;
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
  const loader = gltfLoader ?? new GLTFLoader();
  const gltf = await loader.loadAsync(resolvedUrl);
  return gltf;
}

/**
 * Per-pedestrian near/far LOD manager that lazily upgrades only the nearest capped
 * pedestrians inside the near radius to skeleton-cloned, AnimationMixer-driven NPCs.
 * Far, loading, failed, and over-cap pedestrians remain in CrowdRenderer's instanced batches.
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
    this._disposeTemplate = Boolean(disposeTemplate);
    this._baseURL = baseURL;
    this._gltfLoader = gltfLoader;

    this.group = new THREE.Group();
    this.group.name = 'campus-pedestrians-rigged';
    this.status = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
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
    if (this.disposed || this.status === 'loading' || this.status === 'loaded') {
      return this._loadPromise;
    }
    if (this.status === 'failed' && this.elapsed - this.failedAt < this.retryCooldownSec) {
      return null;
    }
    this.status = 'loading';
    this.loadCalls += 1;
    const invoke = this._loadTemplate
      ? () => Promise.resolve().then(() => this._loadTemplate({ baseURL: this._baseURL, gltfLoader: this._gltfLoader }))
      : () => loadRiggedPedestrianTemplate({ baseURL: this._baseURL, gltfLoader: this._gltfLoader });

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
          console.warn('Rigged pedestrian GLB unavailable; keeping instanced crowd fallback:', error);
        }
        return null;
      })
      .finally(() => {
        this._loadPromise = null;
      });

    return this._loadPromise;
  }

  createInstance(agent) {
    const clonedScene = cloneSkinned(this.template.scene);
    const outfitIndex = pickOutfitIndex(agent.id, this.instances);
    const ownedMaterials = applyOutfitMaterials(clonedScene, RIGGED_OUTFIT_PALETTES[outfitIndex]);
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
      outfitIndex,
      ownedMaterials,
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

    for (const action of Object.values(instance.actions)) {
      action?.stop?.();
    }
    instance.mixer.uncacheRoot(instance.scene);
    instance.currentAction = null;
    instance.currentClip = null;

    // Release only per-instance skeleton GPU state (boneTexture) and per-instance outfit
    // material clones; never touch shared template geometries, materials, or textures.
    for (const mat of instance.ownedMaterials ?? []) {
      mat.dispose?.();
    }
    if (instance.ownedMaterials) instance.ownedMaterials.length = 0;
    for (const skeleton of instance.skeletons) {
      skeleton.dispose?.();
    }
    instance.skeletons.clear();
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
      this.applyReactionPose(instance, renderState);

      if (!visible) continue;
      const visualSpeed = Math.max(agent.speed ?? 0, agent.avoidSpeed ?? 0);
      this.applyAnimationState(instance, visualSpeed, this.crossFadeSec);
      if (safeDt > 0) instance.mixer.update(safeDt);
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
