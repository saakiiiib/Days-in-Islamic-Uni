import * as THREE from 'three';

export const HERO_IMPACT_T = 0.47;
export const HERO_HITSTOP_NORMAL = 0.085;
export const HERO_HITSTOP_HEAVY = 0.120;
export const HERO_WALK_MIN_SPEED = 0.15;
export const HERO_RUN_MIN_SPEED = 2.6;
export const HERO_SWING_FALLBACK_DURATION = 1.2;
export const HERO_HEAVY_FALLBACK_DURATION = 1.5;

const DEFAULT_WALK_REF_SPEED = 1.7644;
const DEFAULT_RUN_REF_SPEED = 4.4972;

// Hand_R_Socket has a flipped local frame (~178.6 deg) in student-hero.glb;
// apply b20c641 heroPhysicsController.ts carry transform only when falling back to Hand_R_Socket.
const HAND_R_FALLBACK_POS = Object.freeze({ x: 0, y: 0.04, z: 0.01 });
const HAND_R_FALLBACK_ROT_X = Math.PI * 0.5;

function enableMeshShadows(objectRoot) {
  objectRoot.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = true;
    child.receiveShadow = true;
    child.frustumCulled = false;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const mat of mats) {
      if (mat && mat.isMeshStandardMaterial && mat.metalness > 0.4) {
        mat.envMapIntensity = Math.min(0.85, Math.max(mat.envMapIntensity ?? 0.55, 0.55));
      }
    }
  });
}

function readMetaNumber(meta, key, fallback) {
  const value = meta?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Lightweight visual rig wrapping donor student-hero.glb + sledgehammer.glb.
 * Pure JS ESM with zero static .ts or Rapier imports; Days keeps 100% ownership
 * of the player capsule, collisions, and TravelCamera.
 */
export function createMuralHero({ heroGltf, hammerGltf } = {}) {
  if (!heroGltf?.scene || !hammerGltf?.scene) return null;

  const heroScene = heroGltf.scene;
  const hammerScene = hammerGltf.scene;
  enableMeshShadows(heroScene);
  enableMeshShadows(hammerScene);

  const root = new THREE.Group();
  root.name = 'mural-student-hero';
  root.visible = false;
  root.add(heroScene);

  const rigNode = heroScene.getObjectByName?.('StudentRig') ?? heroScene;
  const rigMeta = rigNode?.userData ?? {};
  const walkRefSpeed = Math.max(0.05, readMetaNumber(rigMeta, 'walk_anim_ref_speed_mps', DEFAULT_WALK_REF_SPEED));
  const runRefSpeed = Math.max(0.05, readMetaNumber(rigMeta, 'run_anim_ref_speed_mps', DEFAULT_RUN_REF_SPEED));
  const normalHitstopSec = readMetaNumber(rigMeta, 'hammer_swing_hitstop_ms', HERO_HITSTOP_NORMAL * 1000) / 1000;
  const heavyHitstopSec = readMetaNumber(rigMeta, 'hammer_heavy_hitstop_ms', HERO_HITSTOP_HEAVY * 1000) / 1000;

  // Option A (matches b20c641 rig authoring): attach two-handed sledgehammer to Weapon_Socket
  // so both hands remain locked on the shaft across all 5 Hammer* clips; fall back to Hand_R_Socket.
  const weaponSocket = heroScene.getObjectByName?.('Weapon_Socket') ?? null;
  const handRSocket = heroScene.getObjectByName?.('Hand_R_Socket') ?? null;
  const socket = weaponSocket ?? handRSocket;
  const socketName = weaponSocket ? 'Weapon_Socket' : handRSocket ? 'Hand_R_Socket' : null;

  const hammerHolder = new THREE.Group();
  hammerHolder.name = 'mural-hero-sledgehammer';
  hammerHolder.add(hammerScene);
  if (socket) {
    socket.add(hammerHolder);
    if (socketName === 'Hand_R_Socket') {
      hammerHolder.position.set(HAND_R_FALLBACK_POS.x, HAND_R_FALLBACK_POS.y, HAND_R_FALLBACK_POS.z);
      hammerHolder.rotation.set(HAND_R_FALLBACK_ROT_X, 0, 0);
    } else {
      hammerHolder.position.set(0, 0, 0);
      hammerHolder.rotation.set(0, 0, 0);
    }
  } else {
    heroScene.add(hammerHolder);
  }

  const mixer = new THREE.AnimationMixer(heroScene);
  const actions = Object.create(null);
  const clipNames = [];
  for (const clip of heroGltf.animations ?? []) {
    if (!clip?.name) continue;
    actions[clip.name] = mixer.clipAction(clip);
    clipNames.push(clip.name);
  }

  let currentClip = null;
  let currentAction = null;
  let swingActive = false;
  let swingHeavy = false;
  let swingImpactFired = false;
  let swingElapsed = 0;
  let swingDuration = HERO_SWING_FALLBACK_DURATION;
  let swingImpactT = HERO_IMPACT_T;
  let activeSwingClip = null;
  let activeOnImpact = null;
  let hitstopRemaining = 0;

  function playClip(name, fadeSec = 0.16, { once = false, forceRestart = false } = {}) {
    const next = name ? actions[name] : null;
    if (!next) return false;
    if (currentAction === next && !forceRestart) return true;

    next.enabled = true;
    next.setEffectiveWeight(1);
    if (once) {
      next.reset();
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
      next.setEffectiveTimeScale(1);
    } else {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
      if (forceRestart || !next.isRunning()) next.reset();
    }
    next.play();

    if (currentAction && currentAction !== next) {
      if (fadeSec > 0) {
        currentAction.crossFadeTo(next, fadeSec, false);
      } else {
        currentAction.stop();
      }
    }
    currentAction = next;
    currentClip = name;
    return true;
  }

  function resolveLocomotionClip(speed) {
    if (speed > HERO_RUN_MIN_SPEED) {
      return actions.HammerRun ? 'HammerRun' : actions.Run ? 'Run' : null;
    }
    if (speed >= HERO_WALK_MIN_SPEED) {
      return actions.HammerWalk ? 'HammerWalk' : actions.Walk ? 'Walk' : null;
    }
    return actions.HammerIdle ? 'HammerIdle' : actions.Idle ? 'Idle' : null;
  }

  function updateLocomotion(speed, fadeSec) {
    const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 0;
    const targetClip = resolveLocomotionClip(safeSpeed);
    if (!targetClip) return;
    const effectiveFade = fadeSec ?? (safeSpeed < HERO_WALK_MIN_SPEED ? 0.20 : 0.16);
    playClip(targetClip, effectiveFade);
    const act = actions[targetClip];
    if (!act) return;
    if (targetClip === 'HammerRun' || targetClip === 'Run') {
      act.setEffectiveTimeScale(THREE.MathUtils.clamp(safeSpeed / runRefSpeed, 0.75, 1.35));
    } else if (targetClip === 'HammerWalk' || targetClip === 'Walk') {
      act.setEffectiveTimeScale(THREE.MathUtils.clamp(safeSpeed / walkRefSpeed, 0.75, 1.35));
    } else {
      act.setEffectiveTimeScale(1.0);
    }
  }

  // Initialize into HammerIdle (fallback Idle).
  playClip(actions.HammerIdle ? 'HammerIdle' : 'Idle', 0);

  /**
   * Align hero world position & heading with Days' player.
   * Days' player.group faces local -Z; student-hero.glb faces local +Z -> yaw + Math.PI.
   */
  function syncTransform(player) {
    if (!player?.position) return;
    root.position.set(player.position.x, player.position.y, player.position.z);
    root.rotation.set(0, (player.yaw ?? 0) + Math.PI, 0);
  }

  function startSwing({ heavy = false, onImpact = null } = {}) {
    if (swingActive) return false;
    const isHeavy = Boolean(heavy);
    const desired = isHeavy ? 'HammerHeavySmash' : 'HammerSwing';
    const fallback = isHeavy ? 'HammerSwing' : 'HammerHeavySmash';
    const chosenName = actions[desired] ? desired : actions[fallback] ? fallback : null;
    const chosenAction = chosenName ? actions[chosenName] : null;
    const clipDuration = chosenAction?.getClip?.()?.duration;

    swingActive = true;
    swingHeavy = isHeavy;
    swingImpactFired = false;
    swingElapsed = 0;
    swingDuration =
      Number.isFinite(clipDuration) && clipDuration > 0
        ? clipDuration
        : isHeavy
          ? HERO_HEAVY_FALLBACK_DURATION
          : HERO_SWING_FALLBACK_DURATION;
    swingImpactT = readMetaNumber(
      rigMeta,
      isHeavy ? 'hammer_heavy_active_start_t' : 'hammer_swing_active_start_t',
      HERO_IMPACT_T
    );
    activeSwingClip = chosenName ?? desired;
    activeOnImpact = typeof onImpact === 'function' ? onImpact : null;
    hitstopRemaining = 0;

    if (chosenName) {
      playClip(chosenName, 0.07, { once: true, forceRestart: true });
    } else {
      currentClip = desired;
    }
    return true;
  }

  function cancelSwing() {
    swingActive = false;
    swingHeavy = false;
    swingImpactFired = false;
    swingElapsed = 0;
    activeSwingClip = null;
    activeOnImpact = null;
    hitstopRemaining = 0;
    playClip(actions.HammerIdle ? 'HammerIdle' : 'Idle', 0.08);
  }

  function setVisible(visible) {
    const next = Boolean(visible);
    root.visible = next;
    if (!next && (swingActive || hitstopRemaining > 0)) {
      cancelSwing();
    }
  }

  function update(dt, player) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!root.visible) return;
    if (player) syncTransform(player);
    if (safeDt <= 0) return;

    // Local hitstop freezes ONLY the hero's AnimationMixer & swing timer, never campus simulation.
    if (hitstopRemaining > 0) {
      hitstopRemaining = Math.max(0, hitstopRemaining - safeDt);
      return;
    }

    mixer.update(safeDt);

    if (swingActive) {
      swingElapsed += safeDt;
      const t = swingElapsed / Math.max(0.01, swingDuration);
      if (!swingImpactFired && t >= swingImpactT) {
        swingImpactFired = true;
        const impactCb = activeOnImpact;
        const landed = Boolean(impactCb?.({ heavy: swingHeavy, t, clip: activeSwingClip }));
        if (landed) {
          hitstopRemaining = swingHeavy ? heavyHitstopSec : normalHitstopSec;
        }
      }
      if (t >= 1.0) {
        swingActive = false;
        activeOnImpact = null;
        activeSwingClip = null;
        updateLocomotion(player?.speed ?? 0, 0.14);
      }
    } else {
      updateLocomotion(player?.speed ?? 0);
    }
  }

  return {
    group: root,
    heroScene,
    hammerHolder,
    socket,
    socketName,
    mixer,
    actions,
    clipNames,
    syncTransform,
    startSwing,
    cancelSwing,
    setVisible,
    update,
    get isSwinging() { return swingActive; },
    get currentClip() { return currentClip; },
    get activeSwingClip() { return activeSwingClip; },
    get hitstopRemaining() { return hitstopRemaining; },
    get swingProgress() {
      return swingActive ? Math.min(1, swingElapsed / Math.max(0.01, swingDuration)) : 0;
    },
  };
}
