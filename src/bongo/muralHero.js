import * as THREE from 'three';

export const HERO_IMPACT_T = 0.47;
export const HERO_WHOOSH_T = 0.35;
export const HERO_HITSTOP_NORMAL = 0.085;
export const HERO_HITSTOP_HEAVY = 0.120;
export const HERO_WALK_MIN_SPEED = 0.15;
export const HERO_RUN_MIN_SPEED = 3.2;
export const HERO_SWING_FALLBACK_DURATION = 0.95;
export const HERO_HEAVY_FALLBACK_DURATION = 1.15;

const HAMMER_SCALE_PROCEDURAL = 1.0;
const HAMMER_SCALE_SKINNED = 1.0; // Real-world 1:1 metres (0.866 m shaft, 0.175 m forged head)
const HAMMER_GRIP_R_OFFSET_Y = 0.130; // Matches Grip_R_Socket in rescaled sledgehammer.glb
const BREAKER_SCALE = 1.08;
const SPRAY_SCALE = 1.45;
const VALID_TOOLS = new Set(['none', 'hammer', 'breaker', 'spray']);

const _headWorldPos = new THREE.Vector3();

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

function getCampusScaleCompensation(playerGroup, isSkinned) {
  if (!playerGroup || isSkinned) return 1;
  // Procedural fallback visual uses scale 0.81
  const rigObj = playerGroup.children?.find?.((c) => c?.userData?.campusRig);
  const s = rigObj?.scale?.x;
  if (Number.isFinite(s) && s > 0.1) return 1 / s;
  return 1;
}

function smoothstep01(t) {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Lead (left) hand grip position along the rescaled sledgehammer shaft (+Y from butt 0.0)
 * as a function of normalized swing progress t in [0, 1].
 * Matches baked Blender IK curve: choked-up during windup, slides down toward right fist on strike.
 */
export function hammerLeftGripSlideY(t, heavy = false) {
  const cSl = 0.420;
  const pSl = 0.390;
  const wSl = heavy ? 0.305 : 0.340;
  const iSl = 0.275;
  const rSl = 0.295;
  const fSl = 0.370;
  if (t < 0.16) return THREE.MathUtils.lerp(cSl, pSl, smoothstep01(t / 0.16));
  if (t < 0.35) return THREE.MathUtils.lerp(pSl, wSl, smoothstep01((t - 0.16) / 0.19));
  if (t < 0.47) return THREE.MathUtils.lerp(wSl, iSl, Math.pow((t - 0.35) / 0.12, 2.0));
  if (t < 0.55) return THREE.MathUtils.lerp(iSl, rSl, Math.sin(((t - 0.47) / 0.08) * Math.PI * 0.5));
  if (t < 0.72) return THREE.MathUtils.lerp(rSl, fSl, smoothstep01((t - 0.55) / 0.17));
  return THREE.MathUtils.lerp(fSl, cSl, smoothstep01((t - 0.72) / 0.28));
}

/**
 * Attaches mural demolition tools (sledgehammer, concrete breaker, spray can)
 * directly to the active campus hero's Weapon_Socket & Hand_R_Socket.
 * Drives the realistic skinned GLB hero's 11-clip AnimationMixer + runtime two-hand shaft IK
 * when present, falling back seamlessly to procedural pivot poses on the legacy rig.
 */
export function createMuralHero({
  playerGroup = null,
  hammerGltf = null,
  breakerGltf = null,
  sprayGltf = null,
  initialTool = 'none',
  sprayColor = '#dc2626',
} = {}) {
  const root = new THREE.Group();
  root.name = 'mural-hero-tool-anchor';
  root.visible = false;

  let attachedPlayerGroup = null;
  let weaponSocket = null;
  let handRSocket = null;
  let campusRig = null;
  let isSkinned = false;
  let rightArm = null;
  let leftArm = null;
  let torsoObj = null;
  let scaleComp = 1;

  let hammerHolder = null;
  let hammerInner = null;
  let hammerHeadSocket = null;
  if (hammerGltf?.scene) {
    enableMeshShadows(hammerGltf.scene);
    hammerHolder = new THREE.Group();
    hammerHolder.name = 'mural-hero-sledgehammer';
    hammerInner = hammerGltf.scene;
    hammerHeadSocket = hammerInner.getObjectByName?.('Hammer_Head_Socket') ?? null;
    hammerInner.position.set(0, -HAMMER_GRIP_R_OFFSET_Y, 0);
    hammerHolder.rotation.set(0, 0, 0);
    hammerHolder.add(hammerInner);
  }

  let breakerHolder = null;
  let breakerInner = null;
  if (breakerGltf?.scene) {
    enableMeshShadows(breakerGltf.scene);
    breakerHolder = new THREE.Group();
    breakerHolder.name = 'mural-hero-concrete-breaker';
    breakerInner = breakerGltf.scene;
    breakerInner.position.set(0, 0.02, 0.02);
    breakerHolder.rotation.set(-0.08, 0, 0);
    breakerHolder.add(breakerInner);
  }

  let sprayHolder = null;
  let sprayInner = null;
  const sprayTintMats = [];
  if (sprayGltf?.scene) {
    enableMeshShadows(sprayGltf.scene);
    sprayHolder = new THREE.Group();
    sprayHolder.name = 'mural-hero-spray-can';
    sprayInner = sprayGltf.scene;
    sprayInner.traverse((child) => {
      if (child.isMesh && child.material?.isMeshStandardMaterial && /FatCap|Orifice|Nozzle/i.test(child.name)) {
        child.material.color?.set?.(sprayColor);
        sprayTintMats.push(child.material);
      }
    });
    sprayHolder.rotation.set(Math.PI * 0.42, 0, 0);
    sprayHolder.add(sprayInner);
  }

  let activeTool = VALID_TOOLS.has(initialTool) ? initialTool : 'none';
  let usingTool = false;
  let vibTime = 0;
  let animTime = 0;
  let currentClip = 'Idle';
  let swingActive = false;
  let swingHeavy = false;
  let swingImpactFired = false;
  let swingWhooshFired = false;
  let swingElapsed = 0;
  let swingDuration = HERO_SWING_FALLBACK_DURATION;
  let swingImpactT = HERO_IMPACT_T;
  let activeSwingClip = null;
  let activeOnImpact = null;
  let activeOnWhoosh = null;
  let activeTargetPoint = null;
  let hitstopRemaining = 0;
  let poseBlend = 0;

  function applyToolScalesAndOffsets() {
    if (hammerInner) {
      const s = isSkinned ? HAMMER_SCALE_SKINNED : HAMMER_SCALE_PROCEDURAL;
      hammerInner.scale.setScalar(s * scaleComp);
      if (isSkinned) {
        // Exact calibrated mount with Grip_R_Socket at Weapon_Socket origin
        hammerInner.position.set(0, -HAMMER_GRIP_R_OFFSET_Y, 0);
        hammerHolder.rotation.set(0, 0, 0);
      } else {
        hammerInner.position.set(0, -0.10, 0.02);
        hammerHolder.rotation.set(Math.PI * 0.56, 0, 0);
      }
    }
    if (breakerInner) breakerInner.scale.setScalar((isSkinned ? BREAKER_SCALE : 1.16) * scaleComp);
    if (sprayInner) sprayInner.scale.setScalar((isSkinned ? SPRAY_SCALE : 1.72) * scaleComp);
  }

  function resolveSockets(targetGroup) {
    if (!targetGroup) {
      return { weapon: null, handR: null, rig: null, rArm: null, lArm: null, torso: null, skinned: false };
    }
    const visualChild = targetGroup.children?.find?.((c) => c?.userData?.campusRig) ?? null;
    const rig = visualChild?.userData?.campusRig ?? targetGroup.userData?.campusRig ?? null;
    const skinned = Boolean(rig?.isSkinnedHero);
    const weapon = rig?.weaponSocket ?? targetGroup.getObjectByName?.('Weapon_Socket') ?? null;
    const handR = rig?.handRSocket ?? targetGroup.getObjectByName?.('Hand_R_Socket') ?? null;
    const rArm = rig?.leftArmPivot ?? null;
    const lArm = rig?.rightArmPivot ?? null;
    const torso = rig?.torso ?? null;
    return { weapon, handR, rig, rArm, lArm, torso, skinned };
  }

  function mountHolder(holder, preferredSocket, fallbackSocket) {
    if (!holder) return null;
    const target = preferredSocket ?? fallbackSocket ?? null;
    if (target) {
      if (holder.parent !== target) {
        holder.removeFromParent?.();
        target.add(holder);
      }
      return target;
    }
    holder.removeFromParent?.();
    return null;
  }

  function attachPlayer(nextPlayerGroup, forceRebind = false) {
    const resolved = resolveSockets(nextPlayerGroup ?? null);
    const rigChanged = resolved.rig !== campusRig;
    if (!forceRebind && nextPlayerGroup === attachedPlayerGroup && !rigChanged) {
      return Boolean(weaponSocket || handRSocket);
    }
    attachedPlayerGroup = nextPlayerGroup ?? null;
    weaponSocket = resolved.weapon;
    handRSocket = resolved.handR;
    campusRig = resolved.rig;
    isSkinned = resolved.skinned;
    rightArm = resolved.rArm;
    leftArm = resolved.lArm;
    torsoObj = resolved.torso;
    scaleComp = getCampusScaleCompensation(attachedPlayerGroup, isSkinned);
    applyToolScalesAndOffsets();

    mountHolder(hammerHolder, weaponSocket, handRSocket);
    mountHolder(breakerHolder, weaponSocket, handRSocket);
    mountHolder(sprayHolder, handRSocket, weaponSocket);
    if (isSkinned) campusRig.setToolState?.(activeTool, usingTool);
    syncToolMeshes();
    return Boolean(weaponSocket || handRSocket);
  }

  function syncToolMeshes() {
    const showTools = Boolean(root.visible && (weaponSocket || handRSocket));
    if (hammerHolder) hammerHolder.visible = showTools && activeTool === 'hammer';
    if (breakerHolder) breakerHolder.visible = showTools && activeTool === 'breaker';
    if (sprayHolder) sprayHolder.visible = showTools && activeTool === 'spray';
  }

  function idleClipForTool(tool) {
    if (tool === 'hammer') return 'HammerIdle';
    if (tool === 'breaker') return 'BreakerHold';
    if (tool === 'spray') return 'SprayPaint';
    return 'Idle';
  }

  function resolveLocomotionClip(speed) {
    if (activeTool === 'none') {
      if (speed > HERO_RUN_MIN_SPEED) return 'Run';
      if (speed >= HERO_WALK_MIN_SPEED) return 'Walk';
      return 'Idle';
    }
    if (activeTool === 'breaker' && (usingTool || speed < HERO_WALK_MIN_SPEED)) {
      return 'BreakerHold';
    }
    if (activeTool === 'spray' && (usingTool || speed < HERO_WALK_MIN_SPEED)) {
      return 'SprayPaint';
    }
    if (speed > HERO_RUN_MIN_SPEED) return 'HammerRun';
    if (speed >= HERO_WALK_MIN_SPEED) return 'HammerWalk';
    return idleClipForTool(activeTool);
  }

  function applySkinnedOverlay(player) {
    if (!isSkinned || !campusRig || !root.visible || campusRig.seated) return;
    if (activeTool !== 'hammer' || !hammerInner) return;

    const t = swingActive ? THREE.MathUtils.clamp(swingElapsed / Math.max(0.01, swingDuration), 0, 1) : 0;
    let aimApplied = false;
    // Smoothly turn player toward mural contact point during early windup so swing connects straight ahead
    if (swingActive && activeTargetPoint && player?.position) {
      if (t <= 0.36) {
        const dx = activeTargetPoint.x - player.position.x;
        const dz = activeTargetPoint.z - player.position.z;
        if (dx * dx + dz * dz > 0.04) {
          const targetYaw = Math.atan2(-dx, -dz);
          const diff = Math.atan2(Math.sin(targetYaw - (player.yaw ?? 0)), Math.cos(targetYaw - (player.yaw ?? 0)));
          player.yaw = (player.yaw ?? 0) + diff * 0.35;
          if (player.group?.rotation) player.group.rotation.y = player.yaw;
        }
      }
      if (t >= 0.28 && t <= 0.56) {
        const shoulderY = player.position.y + 1.38;
        const dx = activeTargetPoint.x - player.position.x;
        const dz = activeTargetPoint.z - player.position.z;
        const horiz = Math.max(0.35, Math.hypot(dx, dz));
        const desiredPitch = Math.atan2(activeTargetPoint.y - (shoulderY + 0.32), horiz);
        const blend = t < 0.47 ? smoothstep01((t - 0.28) / 0.19) : 1 - smoothstep01((t - 0.47) / 0.09);
        campusRig.applyChestAimPitch?.(desiredPitch * 0.55, blend);
        aimApplied = blend > 0.05;
      }
    }

    // Only apply lightweight palm-offset IK safety net when chest pitch aim shifts the frame;
    // baked Blender clips already guarantee 0 mm grip alignment during carry/walk/run/swing.
    if (aimApplied) {
      const slideY = swingActive ? hammerLeftGripSlideY(t, swingHeavy) : 0.38;
      campusRig.applyTwoHandHammerIK?.(hammerInner, slideY, 0.35);
    }
  }

  function applyProceduralPose(safeDt, speed) {
    if (isSkinned) return;
    if (!rightArm || !leftArm || !root.visible || activeTool === 'none') {
      poseBlend = Math.max(0, poseBlend - safeDt * 10);
      return;
    }
    if (campusRig?.seated) return;

    const moving = Math.min(1, Math.max(0, speed) / 3.0);
    poseBlend += (1 - poseBlend) * (1 - Math.exp(-14 * Math.max(0.016, safeDt)));
    const bob = Math.sin(animTime * (4.0 + moving * 6.5)) * (0.018 + moving * 0.045);

    if (activeTool === 'hammer') {
      if (swingActive) {
        const t = THREE.MathUtils.clamp(swingElapsed / Math.max(0.01, swingDuration), 0, 1);
        const windupX = swingHeavy ? -2.72 : -2.38;
        const strikeX = swingHeavy ? -0.46 : -0.58;
        const carryX = -0.78;
        let armX;
        let torsoTwistY = 0;
        let torsoLeanX = 0;
        let hammerRotX = Math.PI * 0.56;

        if (t < 0.34) {
          const k = smoothstep01(t / 0.34);
          armX = THREE.MathUtils.lerp(carryX, windupX, k);
          torsoTwistY = THREE.MathUtils.lerp(0, swingHeavy ? -0.30 : -0.22, k);
          torsoLeanX = THREE.MathUtils.lerp(0, -0.10, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.56, Math.PI * 0.34, k);
        } else if (t < 0.50) {
          const k = Math.pow((t - 0.34) / 0.16, 1.5);
          armX = THREE.MathUtils.lerp(windupX, strikeX, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? -0.30 : -0.22, swingHeavy ? 0.28 : 0.18, k);
          torsoLeanX = THREE.MathUtils.lerp(-0.10, swingHeavy ? 0.24 : 0.14, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.34, Math.PI * 0.62, k);
        } else if (t < 0.66) {
          const k = smoothstep01((t - 0.50) / 0.16);
          armX = THREE.MathUtils.lerp(strikeX, strikeX + 0.12, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? 0.28 : 0.18, swingHeavy ? 0.22 : 0.14, k);
          torsoLeanX = THREE.MathUtils.lerp(swingHeavy ? 0.24 : 0.14, swingHeavy ? 0.16 : 0.08, k);
          hammerRotX = Math.PI * 0.62;
        } else {
          const k = smoothstep01((t - 0.66) / 0.34);
          armX = THREE.MathUtils.lerp(strikeX + 0.12, carryX, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? 0.22 : 0.14, 0, k);
          torsoLeanX = THREE.MathUtils.lerp(swingHeavy ? 0.16 : 0.08, 0, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.62, Math.PI * 0.56, k);
        }

        rightArm.rotation.x = armX;
        rightArm.rotation.z = swingHeavy ? 0.24 : 0.30;
        leftArm.rotation.x = armX * (swingHeavy ? 0.96 : 0.88);
        leftArm.rotation.z = swingHeavy ? -0.22 : -0.18;
        if (torsoObj) {
          torsoObj.rotation.y = torsoTwistY;
          torsoObj.rotation.x = torsoLeanX;
        }
        if (hammerHolder) hammerHolder.rotation.set(hammerRotX, 0, 0);
      } else {
        rightArm.rotation.x = -0.78 + bob * 0.9;
        rightArm.rotation.z = -0.08;
        if (hammerHolder) hammerHolder.rotation.set(Math.PI * 0.56, 0, 0);
        if (torsoObj) torsoObj.rotation.y = 0;
      }
      if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    } else if (activeTool === 'breaker') {
      const jitter = usingTool ? Math.sin(vibTime * 88) * 0.032 : 0;
      rightArm.rotation.x = -1.24 + bob * 0.4 + jitter;
      rightArm.rotation.z = 0.16;
      leftArm.rotation.x = -1.20 + bob * 0.4 - jitter * 0.7;
      leftArm.rotation.z = -0.18;
      if (torsoObj) {
        torsoObj.rotation.y = 0;
        torsoObj.rotation.x = usingTool ? 0.09 : 0.04;
      }
      if (breakerInner) breakerInner.position.set(0, 0.02 + (usingTool ? Math.sin(vibTime * 88) * 0.022 : 0), 0.02);
      if (breakerHolder) breakerHolder.rotation.set(-0.14, 0, 0);
    } else if (activeTool === 'spray') {
      const sweepZ = usingTool ? Math.sin(animTime * 4.5) * 0.16 : 0;
      const sweepX = usingTool ? Math.cos(animTime * 3.2) * 0.06 : 0;
      rightArm.rotation.x = -1.36 + sweepX + bob * 0.35;
      rightArm.rotation.z = -0.06 + sweepZ;
      if (torsoObj) torsoObj.rotation.y = sweepZ * 0.3;
      if (sprayHolder) sprayHolder.rotation.set(Math.PI * 0.42 - sweepX * 0.5, 0, 0);
    }
  }

  function syncTransform(player) {
    if (!player?.position) return;
    root.position.set(player.position.x, player.position.y, player.position.z);
    root.rotation.set(0, (player.yaw ?? 0) + Math.PI, 0);
    if (player.group) {
      attachPlayer(player.group);
    }
  }

  function setActiveTool(tool) {
    const nextTool = VALID_TOOLS.has(tool) ? tool : 'none';
    if (swingActive || hitstopRemaining > 0) {
      swingActive = false;
      swingHeavy = false;
      swingImpactFired = false;
      swingElapsed = 0;
      activeSwingClip = null;
      activeOnImpact = null;
      activeOnWhoosh = null;
      activeTargetPoint = null;
      swingWhooshFired = false;
      hitstopRemaining = 0;
      if (isSkinned) {
        campusRig?.setHitstop?.(false);
        campusRig?.stopSwingClip?.();
      }
    }
    usingTool = false;
    vibTime = 0;
    if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    if (torsoObj) torsoObj.rotation.y = 0;
    activeTool = nextTool;
    currentClip = idleClipForTool(activeTool);
    if (isSkinned) campusRig?.setToolState?.(activeTool, false);
    syncToolMeshes();
    return activeTool;
  }

  function setUsingTool(using) {
    usingTool = Boolean(using);
    if (!usingTool) {
      vibTime = 0;
      if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    }
    if (isSkinned) campusRig?.setToolState?.(activeTool, usingTool);
    if (!swingActive && activeTool !== 'hammer') {
      currentClip = resolveLocomotionClip(0);
    }
  }

  function setSprayColor(hex) {
    for (const mat of sprayTintMats) mat.color?.set?.(hex);
  }

  function startSwing({ heavy = false, targetPoint = null, onImpact = null, onWhoosh = null } = {}) {
    if (swingActive) return false;
    const isHeavy = Boolean(heavy);
    const desired = isHeavy ? 'HammerHeavySmash' : 'HammerSwing';

    swingActive = true;
    swingHeavy = isHeavy;
    swingImpactFired = false;
    swingWhooshFired = false;
    swingElapsed = 0;
    const clipDur = isSkinned ? campusRig?.getClipDuration?.(desired) : null;
    swingDuration = Number.isFinite(clipDur) && clipDur > 0.25 && clipDur <= 1.35
      ? clipDur
      : isHeavy ? HERO_HEAVY_FALLBACK_DURATION : HERO_SWING_FALLBACK_DURATION;
    swingImpactT = HERO_IMPACT_T;
    activeSwingClip = desired;
    activeOnImpact = typeof onImpact === 'function' ? onImpact : null;
    activeOnWhoosh = typeof onWhoosh === 'function' ? onWhoosh : null;
    activeTargetPoint = targetPoint ? targetPoint.clone?.() ?? { ...targetPoint } : null;
    hitstopRemaining = 0;
    currentClip = desired;
    if (isSkinned) campusRig?.startSwingClip?.(isHeavy, swingDuration);
    return true;
  }

  function cancelSwing() {
    swingActive = false;
    swingHeavy = false;
    swingImpactFired = false;
    swingWhooshFired = false;
    swingElapsed = 0;
    activeSwingClip = null;
    activeOnImpact = null;
    activeOnWhoosh = null;
    activeTargetPoint = null;
    hitstopRemaining = 0;
    usingTool = false;
    vibTime = 0;
    if (isSkinned) {
      campusRig?.setHitstop?.(false);
      campusRig?.stopSwingClip?.();
      campusRig?.setToolState?.(activeTool, false);
    }
    if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    if (torsoObj) torsoObj.rotation.y = 0;
    currentClip = idleClipForTool(activeTool);
  }

  function setVisible(visible) {
    const next = Boolean(visible);
    root.visible = next;
    if (!next) {
      if (swingActive || hitstopRemaining > 0 || usingTool) cancelSwing();
      if (torsoObj) torsoObj.rotation.y = 0;
    }
    syncToolMeshes();
  }

  function getHammerHeadWorldPos(out = _headWorldPos) {
    if (!hammerInner) return null;
    if (hammerHeadSocket) return hammerHeadSocket.getWorldPosition(out);
    return out.set(0, 0.815, 0.088).applyMatrix4(hammerInner.matrixWorld);
  }

  function update(dt, player) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!root.visible) return;
    if (player) syncTransform(player);
    syncToolMeshes();
    if (safeDt <= 0) return;

    animTime += safeDt;

    if (hitstopRemaining > 0) {
      hitstopRemaining = Math.max(0, hitstopRemaining - safeDt);
      if (isSkinned) campusRig?.setHitstop?.(hitstopRemaining > 0);
      applyProceduralPose(0, player?.speed ?? 0);
      applySkinnedOverlay(player);
      return;
    }
    if (isSkinned) campusRig?.setHitstop?.(false);

    if (swingActive) {
      swingElapsed += safeDt;
      const t = swingElapsed / Math.max(0.01, swingDuration);
      if (!swingWhooshFired && t >= HERO_WHOOSH_T) {
        swingWhooshFired = true;
        activeOnWhoosh?.({ heavy: swingHeavy, t });
      }
      if (!swingImpactFired && t >= swingImpactT) {
        swingImpactFired = true;
        const impactCb = activeOnImpact;
        const landed = Boolean(impactCb?.({ heavy: swingHeavy, t, clip: activeSwingClip }));
        if (landed) {
          hitstopRemaining = swingHeavy ? HERO_HITSTOP_HEAVY : HERO_HITSTOP_NORMAL;
          if (isSkinned) campusRig?.setHitstop?.(true);
        }
      }
      applyProceduralPose(safeDt, player?.speed ?? 0);
      applySkinnedOverlay(player);
      if (t >= 1.0) {
        swingActive = false;
        activeOnImpact = null;
        activeOnWhoosh = null;
        activeSwingClip = null;
        activeTargetPoint = null;
        if (isSkinned) {
          campusRig?.setHitstop?.(false);
          campusRig?.stopSwingClip?.();
        }
        currentClip = resolveLocomotionClip(player?.speed ?? 0);
      }
    } else {
      currentClip = resolveLocomotionClip(player?.speed ?? 0);
      if (activeTool === 'breaker' && usingTool) {
        vibTime += safeDt;
      }
      applyProceduralPose(safeDt, player?.speed ?? 0);
      applySkinnedOverlay(player);
    }
  }

  function dispose() {
    hammerHolder?.removeFromParent?.();
    breakerHolder?.removeFromParent?.();
    sprayHolder?.removeFromParent?.();
    attachedPlayerGroup = null;
    weaponSocket = null;
    handRSocket = null;
    campusRig = null;
    isSkinned = false;
    rightArm = null;
    leftArm = null;
    torsoObj = null;
  }

  if (playerGroup) attachPlayer(playerGroup);
  syncToolMeshes();

  const twoHandSocketName = weaponSocket ? 'Weapon_Socket' : handRSocket ? 'Hand_R_Socket' : 'Weapon_Socket';
  const oneHandSocketName = handRSocket ? 'Hand_R_Socket' : weaponSocket ? 'Weapon_Socket' : 'Hand_R_Socket';

  return {
    group: root,
    hammerHolder,
    breakerHolder,
    sprayHolder,
    attachPlayer,
    syncTransform,
    setActiveTool,
    setUsingTool,
    setSprayColor,
    startSwing,
    cancelSwing,
    setVisible,
    update,
    dispose,
    getHammerHeadWorldPos,
    get isSkinnedHero() { return isSkinned; },
    get socket() { return weaponSocket ?? handRSocket; },
    get socketName() { return weaponSocket ? 'Weapon_Socket' : handRSocket ? 'Hand_R_Socket' : twoHandSocketName; },
    get breakerSocketName() { return weaponSocket ? 'Weapon_Socket' : handRSocket ? 'Hand_R_Socket' : twoHandSocketName; },
    get spraySocketName() { return handRSocket ? 'Hand_R_Socket' : weaponSocket ? 'Weapon_Socket' : oneHandSocketName; },
    get activeTool() { return activeTool; },
    get isUsingTool() { return usingTool; },
    get isSwinging() { return swingActive; },
    get currentClip() { return currentClip; },
    get activeSwingClip() { return activeSwingClip; },
    get hitstopRemaining() { return hitstopRemaining; },
    get swingProgress() {
      return swingActive ? Math.min(1, swingElapsed / Math.max(0.01, swingDuration)) : 0;
    },
  };
}
