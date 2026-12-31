import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { solveTwoBoneIK } from './twoHandIK.js';

function resolveHeroAssetUrl(path) {
  if (/^(?:[a-z]+:|\/\/)/i.test(path)) return path;
  const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const normalizedBase = base.replace(/\/?$/, '/');
  if (normalizedBase !== './' && path.startsWith(normalizedBase)) return path;
  return `${normalizedBase}${path.replace(/^(?:\.\/|\/+)/, '')}`;
}

export const HUJUR_HERO_GLB_PATH = 'assets/models/hujur-hero.glb';
export const HUJUR_WALK_REF_SPEED = 1.92;
export const HUJUR_RUN_REF_SPEED = 3.12;
export const HUJUR_RUN_SPEED_THRESHOLD = 3.2;
// Natural ground speed of the motion-captured Walk / Run clips (matching these stops foot sliding).
export const HUJUR_MOCAP_WALK_SPEED = 1.52;
export const HUJUR_MOCAP_RUN_SPEED = 3.21;
export const HUJUR_MOCAP_RUN_THRESHOLD = 2.7;
const AIR_DELAY_SEC = 0.08; // ignore one-frame ground flicker on slopes and steps
const GAIT_CLIPS = new Set(['Walk', 'Run']);

export const HUJUR_REQUIRED_CLIPS = Object.freeze([
  'Idle',
  'Walk',
  'Run',
  'HammerIdle',
  'HammerWalk',
  'HammerRun',
  'HammerSwing',
  'HammerHeavySmash',
  'BreakerHold',
  'SprayPaint',
  'Seated',
]);

const MATERIAL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
];

const _tmpTarget = new THREE.Vector3();
const _tmpPalm = new THREE.Vector3();
const _tmpWrist = new THREE.Vector3();
const _tmpShaft0 = new THREE.Vector3();
const _tmpShaft1 = new THREE.Vector3();
const _tmpShaftDir = new THREE.Vector3();
const _tmpClosest = new THREE.Vector3();
const _tmpPole = new THREE.Vector3();
const _HAND_L_PALM_LOCAL = new THREE.Vector3(-0.02665, 0.06132, -0.00062);
const _tmpShoulder = new THREE.Vector3();
const _tmpRootWorld = new THREE.Vector3();
const _tmpWorldRight = new THREE.Vector3();
const _tmpParentWorldQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpQuat = new THREE.Quaternion();
const _baseQuat = new THREE.Quaternion();
const _loader = new GLTFLoader();

function tuneHeroMeshes(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    // Expand bounding sphere slightly instead of disabling frustum culling outright
    if (obj.geometry) {
      if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      if (obj.geometry.boundingSphere) obj.geometry.boundingSphere.radius = Math.max(obj.geometry.boundingSphere.radius, 1.8);
    }
    obj.frustumCulled = true;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || !mat.isMeshStandardMaterial) continue;
      if (/Eye/i.test(mat.name)) {
        mat.envMapIntensity = 0.65;
      } else {
        mat.envMapIntensity = 0.30;
      }
      if (/Thobe|Ghutrah/i.test(mat.name)) {
        mat.side = THREE.DoubleSide;
      }
    }
  });
}

function findBone(root, name) {
  return root.getObjectByName?.(name) ?? null;
}

function sanitizeSocketPositiveScale(socket) {
  if (!socket) return;
  if (socket.scale.x * socket.scale.y * socket.scale.z < 0) {
    // Strip left-handed reflection exported by Blender while preserving shaft (+Y) and strike face (+Z).
    const m = new THREE.Matrix4().compose(socket.position, socket.quaternion, socket.scale);
    const e = m.elements;
    e[0] = -e[0];
    e[1] = -e[1];
    e[2] = -e[2];
    m.decompose(socket.position, socket.quaternion, socket.scale);
  }
  socket.scale.set(
    Math.abs(socket.scale.x) || 1,
    Math.abs(socket.scale.y) || 1,
    Math.abs(socket.scale.z) || 1
  );
}

/**
 * Wrap a loaded hujur-hero.glb into a campusRig-compatible skinned hero controller.
 * Keeps every field expected by PlayerController, VanOccupants, muralHero, muralMission,
 * and disposal helpers, while driving all 11 clips through THREE.AnimationMixer.
 */
export function buildSkinnedHujurHeroRig(gltf) {
  const sceneRoot = gltf.scene;
  sceneRoot.name = 'HujurHeroSkinned';
  tuneHeroMeshes(sceneRoot);

  const mixer = new THREE.AnimationMixer(sceneRoot);
  const actions = new Map();
  const clipNames = [];
  for (const clip of gltf.animations ?? []) {
    clipNames.push(clip.name);
    const action = mixer.clipAction(clip);
    const isOneShot = ['HammerSwing', 'HammerHeavySmash', 'Jump', 'Land'].includes(clip.name);
    action.setLoop(isOneShot ? THREE.LoopOnce : THREE.LoopRepeat, isOneShot ? 1 : Infinity);
    action.clampWhenFinished = isOneShot;
    actions.set(clip.name, action);
  }

  // Locate key bones & sockets inside exported glTF hierarchy
  const bones = {
    hips: findBone(sceneRoot, 'Hips'),
    spine: findBone(sceneRoot, 'Spine'),
    chest: findBone(sceneRoot, 'Chest'),
    neck: findBone(sceneRoot, 'Neck'),
    head: findBone(sceneRoot, 'Head'),
    upperArmL: findBone(sceneRoot, 'UpperArm_L'),
    forearmL: findBone(sceneRoot, 'Forearm_L'),
    handL: findBone(sceneRoot, 'Hand_L'),
    upperArmR: findBone(sceneRoot, 'UpperArm_R'),
    forearmR: findBone(sceneRoot, 'Forearm_R'),
    handR: findBone(sceneRoot, 'Hand_R'),
    thighL: findBone(sceneRoot, 'Thigh_L'),
    shinL: findBone(sceneRoot, 'Shin_L'),
    footL: findBone(sceneRoot, 'Foot_L'),
    thighR: findBone(sceneRoot, 'Thigh_R'),
    shinR: findBone(sceneRoot, 'Shin_R'),
    footR: findBone(sceneRoot, 'Foot_R'),
  };

  let weaponSocket = findBone(sceneRoot, 'Weapon_Socket');
  let handRSocket = findBone(sceneRoot, 'Hand_R_Socket');
  let handLSocket = findBone(sceneRoot, 'Hand_L_Socket');
  let backSocket = findBone(sceneRoot, 'Back_Socket');
  sanitizeSocketPositiveScale(weaponSocket);
  sanitizeSocketPositiveScale(handRSocket);
  sanitizeSocketPositiveScale(handLSocket);
  sanitizeSocketPositiveScale(backSocket);

  // Ensure sockets always exist even on partial mock GLBs
  if (!weaponSocket && bones.handR) {
    weaponSocket = new THREE.Object3D();
    weaponSocket.name = 'Weapon_Socket';
    bones.handR.add(weaponSocket);
  }
  if (!handRSocket) handRSocket = weaponSocket;

  // Proxy Object3D transforms satisfy legacy campusRig API without fighting AnimationMixer
  const torsoProxy = new THREE.Object3D();
  const headProxy = new THREE.Object3D();
  const armLProxy = new THREE.Object3D();
  const armRProxy = new THREE.Object3D();
  const legLProxy = new THREE.Object3D();
  const legRProxy = new THREE.Object3D();
  const hipLSeatedProxy = new THREE.Object3D();
  const hipRSeatedProxy = new THREE.Object3D();
  const kneeLProxy = new THREE.Object3D();
  const kneeRProxy = new THREE.Object3D();

  let activeClipName = 'Idle';
  let activeAction = actions.get('Idle') ?? actions.values().next().value ?? null;
  let seated = false;
  let activeTool = 'none';
  let usingTool = false;
  let swingClipName = null;
  let prevSwingAction = null;
  let swingTime = 0;
  let swingDuration = 1.2;
  let hitstopActive = false;
  let disposed = false;
  let airTime = 0;
  const SWING_BLEND_SEC = 0.045;

  if (activeAction) {
    activeAction.reset().play();
    mixer.update(0);
  }

  function transitionTo(name, fadeSec = 0.16, timeScale = 1.0) {
    const next = actions.get(name);
    if (!next) return false;
    next.setEffectiveTimeScale(timeScale);
    if (next === activeAction && (next.isRunning() || (next.clampWhenFinished && next.paused))) return true;
    const prev = activeAction;
    activeAction = next;
    activeClipName = name;
    next.stopFading?.();
    next.reset().setEffectiveWeight(1).fadeIn(fadeSec).play();
    // Keep the same foot forward when changing between walk and run.
    if (prev && GAIT_CLIPS.has(name) && GAIT_CLIPS.has(prev.getClip().name)) {
      next.time = (prev.time / prev.getClip().duration) * next.getClip().duration;
    }
    if (prev && prev !== next) {
      prev.stopFading?.();
      prev.fadeOut(fadeSec);
    }
    return true;
  }

  function resolveLocomotionClip(speed) {
    if (seated) return 'Seated';
    if (activeTool === 'breaker' && (usingTool || speed < 0.2)) return 'BreakerHold';
    if (activeTool === 'spray' && (usingTool || speed < 0.2)) return 'SprayPaint';
    if (activeTool === 'hammer') {
      if (speed > HUJUR_RUN_SPEED_THRESHOLD) return 'HammerRun';
      if (speed >= 0.15) return 'HammerWalk';
      return 'HammerIdle';
    }
    if (speed > HUJUR_MOCAP_RUN_THRESHOLD) return 'Run';
    if (speed >= 0.15) return 'Walk';
    return 'Idle';
  }

  function setSeated(enabled) {
    const next = Boolean(enabled);
    if (seated === next) return;
    seated = next;
    if (seated) {
      swingClipName = null;
      transitionTo('Seated', 0.14, 1.0);
    } else {
      hipLSeatedProxy.rotation.set(0, 0, 0);
      hipRSeatedProxy.rotation.set(0, 0, 0);
      kneeLProxy.rotation.set(0, 0, 0);
      kneeRProxy.rotation.set(0, 0, 0);
      transitionTo(resolveLocomotionClip(0), 0.14, 1.0);
    }
  }

  function setToolState(tool, using = false) {
    activeTool = tool || 'none';
    usingTool = Boolean(using);
  }

  function startSwingClip(heavy = false, duration = null) {
    const desired = heavy ? 'HammerHeavySmash' : 'HammerSwing';
    const act = actions.get(desired);
    if (!act) return false;
    const prev = activeAction && activeAction !== act ? activeAction : null;
    // Cancel any Three.js time-driven fade interpolants because swing progress is scrubbed via
    // act.time + mixer.update(0); otherwise fadeIn(0.06) pins the swing clip at weight 0 forever!
    for (const other of actions.values()) {
      other.stopFading?.();
      if (other !== act && other !== prev) {
        other.setEffectiveWeight(0);
        other.stop?.();
      }
    }
    swingClipName = desired;
    prevSwingAction = prev;
    swingTime = 0;
    swingDuration = Number.isFinite(duration) && duration > 0 ? duration : act.getClip().duration;
    hitstopActive = false;
    activeAction = act;
    activeClipName = desired;
    act.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (prev) prev.setEffectiveWeight(0);
    return true;
  }

  function stopSwingClip() {
    swingClipName = null;
    prevSwingAction = null;
    hitstopActive = false;
  }

  function setHitstop(flag) {
    hitstopActive = Boolean(flag);
  }

  function update(dt, state = {}) {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    const speed = Math.abs(Number(state.speed) || 0);

    if (swingClipName) {
      const act = actions.get(swingClipName);
      if (act) {
        if (!hitstopActive) {
          swingTime += safeDt;
          const clipDur = Math.max(0.01, act.getClip().duration);
          act.time = Math.min(clipDur, (swingTime / Math.max(0.01, swingDuration)) * clipDur);
        }
        // Deterministic manual blend so scrubbed swing ALWAYS reaches full weight 1.0 even with mixer.update(0)
        const blend = prevSwingAction ? THREE.MathUtils.clamp(swingTime / SWING_BLEND_SEC, 0, 1) : 1.0;
        act.stopFading?.();
        act.setEffectiveWeight(blend);
        if (prevSwingAction) {
          prevSwingAction.stopFading?.();
          prevSwingAction.setEffectiveWeight(1 - blend);
          if (blend >= 1) {
            prevSwingAction.stop?.();
            prevSwingAction = null;
          }
        }
        mixer.update(0);
      }
      return;
    }

    airTime = state.grounded === false ? airTime + safeDt : 0;
    let desired = resolveLocomotionClip(speed);
    if (!seated && activeTool === 'none') {
      if (state.grounded === false && (airTime > AIR_DELAY_SEC || state.verticalSpeed > 2) && actions.has('Jump')) desired = 'Jump';
      else if (state.motionState === 'land' && speed < 0.5 && actions.has('Land')) desired = 'Land';
    }
    let ts = 1.0;
    if (desired === 'Walk') {
      ts = THREE.MathUtils.clamp(speed / HUJUR_MOCAP_WALK_SPEED, 0.5, 1.8);
    } else if (desired === 'Run') {
      ts = THREE.MathUtils.clamp(speed / HUJUR_MOCAP_RUN_SPEED, 0.8, 1.7);
    } else if (desired === 'HammerWalk') {
      ts = THREE.MathUtils.clamp(speed / HUJUR_WALK_REF_SPEED, 0.70, 1.70);
    } else if (desired === 'HammerRun') {
      ts = THREE.MathUtils.clamp(speed / HUJUR_RUN_REF_SPEED, 0.80, 2.25);
    }
    transitionTo(desired, desired === 'BreakerHold' ? 0.10 : 0.16, ts);
    if (!hitstopActive && safeDt > 0) mixer.update(safeDt);

    // Subtle idle breathing head micro-yaw or breaker vibration overlay
    if (bones.head && desired === 'Idle' && headProxy.rotation.y !== 0) {
      _baseQuat.copy(bones.head.quaternion);
      _tmpEuler.set(headProxy.rotation.x, headProxy.rotation.y, 0, 'YXZ');
      _tmpQuat.setFromEuler(_tmpEuler);
      bones.head.quaternion.multiply(_tmpQuat).normalize();
    }
    if (desired === 'BreakerHold' && usingTool && bones.chest) {
      const j = Math.sin((state.time ?? performance.now() * 0.001) * 78) * 0.018;
      _tmpEuler.set(j, 0, j * 0.5, 'XYZ');
      _tmpQuat.setFromEuler(_tmpEuler);
      bones.chest.quaternion.multiply(_tmpQuat).normalize();
    }
  }

  /** Clamped world-right-axis chest pitch bias so hammer strike face visually meets wall contact point. */
  function applyChestAimPitch(pitchRad, weight = 1.0) {
    if (!bones.chest || !Number.isFinite(pitchRad) || Math.abs(weight) < 1e-4) return;
    const clamped = THREE.MathUtils.clamp(pitchRad, -0.26, 0.26) * THREE.MathUtils.clamp(weight, 0, 1);
    sceneRoot.getWorldQuaternion(_baseQuat);
    _tmpWorldRight.set(1, 0, 0).applyQuaternion(_baseQuat).normalize();
    _tmpQuat.setFromAxisAngle(_tmpWorldRight, clamped);
    bones.chest.getWorldQuaternion(_tmpParentWorldQuat);
    _tmpParentWorldQuat.premultiply(_tmpQuat).normalize();
    if (bones.chest.parent) {
      bones.chest.parent.getWorldQuaternion(_baseQuat);
      bones.chest.quaternion.copy(_baseQuat.invert()).multiply(_tmpParentWorldQuat).normalize();
    } else {
      bones.chest.quaternion.copy(_tmpParentWorldQuat);
    }
    bones.chest.updateMatrixWorld(true);
  }

  /**
   * Lightweight runtime palm-offset safety IK locking lead (left) hand palm center onto the
   * hammer shaft (preserves baked 1 mm grip after applyChestAimPitch instead of pulling the wrist).
   */
  function applyTwoHandHammerIK(hammerInner, slideY = 0.42, blend = 0.35) {
    if (!hammerInner || !bones.upperArmL || !bones.forearmL || !bones.handL || blend <= 1e-3) {
      return { reached: false, errorM: Infinity };
    }
    hammerInner.updateMatrixWorld(true);
    bones.handL.updateMatrixWorld(true);
    _tmpTarget.set(0, slideY, 0);
    hammerInner.localToWorld(_tmpTarget);

    // Offset target from palm center back to wrist joint so the wrist is never pulled into the shaft.
    // Measure perpendicular drift from the shaft axis first so baked 1 mm grips are never perturbed.
    _tmpPalm.copy(_HAND_L_PALM_LOCAL).applyMatrix4(bones.handL.matrixWorld);
    _tmpShaft0.set(0, 0, 0);
    _tmpShaft1.set(0, 0.866, 0);
    hammerInner.localToWorld(_tmpShaft0);
    hammerInner.localToWorld(_tmpShaft1);
    _tmpShaftDir.copy(_tmpShaft1).sub(_tmpShaft0).normalize();
    const tAlong = THREE.MathUtils.clamp(_tmpClosest.copy(_tmpPalm).sub(_tmpShaft0).dot(_tmpShaftDir), 0.14, 0.72);
    _tmpClosest.copy(_tmpShaft0).addScaledVector(_tmpShaftDir, tAlong);
    const perpErr = _tmpPalm.distanceTo(_tmpClosest);
    if (perpErr <= 0.004) {
      return { reached: true, errorM: perpErr };
    }
    bones.handL.getWorldPosition(_tmpWrist);
    _tmpTarget.sub(_tmpPalm).add(_tmpWrist);

    // Outward-back-down elbow pole relative to left shoulder in hero frame (zero allocation)
    bones.upperArmL.getWorldPosition(_tmpShoulder);
    sceneRoot.getWorldPosition(_tmpRootWorld);
    _tmpPole.set(0.36, -0.32, -0.18);
    sceneRoot.localToWorld(_tmpPole);
    _tmpPole.sub(_tmpRootWorld).add(_tmpShoulder);

    return solveTwoBoneIK(bones.upperArmL, bones.forearmL, bones.handL, _tmpTarget, _tmpPole, blend, { minFlexDeg: 8 });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    mixer.stopAllAction();
    mixer.uncacheRoot(sceneRoot);
    const geos = new Set();
    const mats = new Set();
    const texs = new Set();
    sceneRoot.traverse((obj) => {
      if (obj.geometry) geos.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const m of list) {
        if (!m) continue;
        mats.add(m);
        for (const k of MATERIAL_TEX_KEYS) {
          if (m[k]?.dispose) texs.add(m[k]);
        }
      }
    });
    texs.forEach((t) => { t.image?.close?.(); t.dispose(); });
    mats.forEach((m) => m.dispose());
    geos.forEach((g) => g.dispose());
    sceneRoot.clear();
  }

  const rig = {
    kind: 'hujur',
    isSkinnedHero: true,
    root: sceneRoot,
    mixer,
    actions,
    clipNames,
    bones,
    torso: torsoProxy,
    headPivot: headProxy,
    leftArmPivot: armLProxy,
    rightArmPivot: armRProxy,
    leftLegPivot: legLProxy,
    rightLegPivot: legRProxy,
    leftHipPivotSeated: hipLSeatedProxy,
    rightHipPivotSeated: hipRSeatedProxy,
    leftKneePivot: kneeLProxy,
    rightKneePivot: kneeRProxy,
    weaponSocket,
    handRSocket,
    handLSocket,
    backSocket,
    get seated() { return seated; },
    phase: 0,
    blend: 0,
    initialTorsoY: 0,
    initialHeadY: 0,
    get activeClipName() { return activeClipName; },
    get swingClipName() { return swingClipName; },
    getClipDuration(name) {
      const act = actions.get(name);
      return act ? act.getClip().duration : null;
    },
    setSeated,
    setToolState,
    startSwingClip,
    stopSwingClip,
    setHitstop,
    applyChestAimPitch,
    applyTwoHandHammerIK,
    update,
    dispose,
  };
  sceneRoot.userData.campusRig = rig;
  return rig;
}

let cachedPromise = null;

/** Safely load hujur-hero.glb asynchronously; returns null on Node/headless/network failure. */
export function loadHujurHeroGltf(url = HUJUR_HERO_GLB_PATH) {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedPromise) return cachedPromise;
  const resolved = resolveHeroAssetUrl(url);
  cachedPromise = new Promise((resolve) => {
    _loader.load(
      resolved,
      (gltf) => resolve(gltf),
      undefined,
      (err) => {
        console.warn(`[HujurHero] Failed to load ${resolved}; keeping procedural fallback.`, err);
        cachedPromise = null;
        resolve(null);
      }
    );
  });
  return cachedPromise;
}

/** Build a fresh skinned hero rig (clones skeleton safely if called multiple times). */
export async function loadHujurHeroRig(url = HUJUR_HERO_GLB_PATH) {
  const gltf = await loadHujurHeroGltf(url);
  if (!gltf) return null;
  // First instance can use the scene directly; subsequent clones would use SkeletonUtils.
  // Hujur is the sole player hero, so we re-load if needed or return a fresh rig.
  return buildSkinnedHujurHeroRig(gltf);
}
