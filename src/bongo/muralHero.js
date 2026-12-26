import * as THREE from 'three';

export const HERO_IMPACT_T = 0.47;
export const HERO_HITSTOP_NORMAL = 0.085;
export const HERO_HITSTOP_HEAVY = 0.120;
export const HERO_WALK_MIN_SPEED = 0.15;
export const HERO_RUN_MIN_SPEED = 2.6;
export const HERO_SWING_FALLBACK_DURATION = 1.2;
export const HERO_HEAVY_FALLBACK_DURATION = 1.5;

const HAMMER_SCALE = 1.18;
const BREAKER_SCALE = 1.16;
const SPRAY_SCALE = 1.72;
const VALID_TOOLS = new Set(['none', 'hammer', 'breaker', 'spray']);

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

function getCampusScaleCompensation(playerGroup) {
  if (!playerGroup) return 1;
  // Find scaled visual child (createHujurCharacter/createNiqabCharacter use scale 0.81)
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
 * Attaches mural demolition tools (sledgehammer, concrete breaker, spray can)
 * directly to the active campus hero's (upgraded Hujur) Weapon_Socket & Hand_R_Socket
 * and drives crisp procedural swing/breaker/spray animations with ZERO character swap.
 */
export function createMuralHero({
  playerGroup = null,
  hammerGltf = null,
  breakerGltf = null,
  sprayGltf = null,
  initialTool = 'none',
  sprayColor = '#dc2626',
} = {}) {
  // Lightweight non-visual state/transform anchor synced to player yaw+PI.
  const root = new THREE.Group();
  root.name = 'mural-hero-tool-anchor';
  root.visible = false;

  let attachedPlayerGroup = null;
  let weaponSocket = null;
  let handRSocket = null;
  let campusRig = null;
  let rightArm = null; // anatomical right arm (leftArmPivot at -X in +Z local space -> screen right)
  let leftArm = null;  // anatomical left arm (rightArmPivot at +X in +Z local space -> screen left)
  let torsoObj = null;
  let scaleComp = 1;

  let hammerHolder = null;
  let hammerInner = null;
  if (hammerGltf?.scene) {
    enableMeshShadows(hammerGltf.scene);
    hammerHolder = new THREE.Group();
    hammerHolder.name = 'mural-hero-sledgehammer';
    hammerInner = hammerGltf.scene;
    // Handle runs along +Y (grip near y=0.10..0.24, head at y=0.74..0.83 facing ±Z).
    // When arm hangs downward (-Y) and pitches forward (-X rot), rotating the shaft +PI*0.58
    // aims the sledgehammer forward-up naturally in front of Hujur's fist.
    hammerInner.position.set(0, -0.10, 0.02);
    hammerHolder.rotation.set(Math.PI * 0.56, 0, 0);
    hammerHolder.add(hammerInner);
  }

  let breakerHolder = null;
  let breakerInner = null;
  if (breakerGltf?.scene) {
    enableMeshShadows(breakerGltf.scene);
    breakerHolder = new THREE.Group();
    breakerHolder.name = 'mural-hero-concrete-breaker';
    breakerInner = breakerGltf.scene;
    // T-bar handle at y=0, chisel barrel extends along -Y; arm pitches -1.18 rad forward
    // so the breaker aims straight forward at the mural with the chisel well above ground.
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
    // Spray can body along +Y, orifice dot along +Z; counter-rotate against raised arm so can stays upright.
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
  let swingElapsed = 0;
  let swingDuration = HERO_SWING_FALLBACK_DURATION;
  let swingImpactT = HERO_IMPACT_T;
  let activeSwingClip = null;
  let activeOnImpact = null;
  let hitstopRemaining = 0;
  let poseBlend = 0;

  function applyToolScales() {
    if (hammerInner) hammerInner.scale.setScalar(HAMMER_SCALE * scaleComp);
    if (breakerInner) breakerInner.scale.setScalar(BREAKER_SCALE * scaleComp);
    if (sprayInner) sprayInner.scale.setScalar(SPRAY_SCALE * scaleComp);
  }

  function resolveSockets(targetGroup) {
    if (!targetGroup) {
      return { weapon: null, handR: null, rig: null, rArm: null, lArm: null, torso: null };
    }
    const visualChild = targetGroup.children?.find?.((c) => c?.userData?.campusRig) ?? null;
    const rig = visualChild?.userData?.campusRig ?? targetGroup.userData?.campusRig ?? null;
    const weapon = rig?.weaponSocket ?? targetGroup.getObjectByName?.('Weapon_Socket') ?? null;
    const handR = rig?.handRSocket ?? targetGroup.getObjectByName?.('Hand_R_Socket') ?? null;
    // In campusCharacters.js local +Z forward: leftArmPivot (sign=-1, -X) is anatomical right hand
    // (player's right side when viewed from behind facing -Z).
    const rArm = rig?.leftArmPivot ?? null;
    const lArm = rig?.rightArmPivot ?? null;
    const torso = rig?.torso ?? null;
    return { weapon, handR, rig, rArm, lArm, torso };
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

  function attachPlayer(nextPlayerGroup) {
    if (nextPlayerGroup === attachedPlayerGroup) return Boolean(weaponSocket || handRSocket);
    attachedPlayerGroup = nextPlayerGroup ?? null;
    const resolved = resolveSockets(attachedPlayerGroup);
    weaponSocket = resolved.weapon;
    handRSocket = resolved.handR;
    campusRig = resolved.rig;
    rightArm = resolved.rArm;
    leftArm = resolved.lArm;
    torsoObj = resolved.torso;
    scaleComp = getCampusScaleCompensation(attachedPlayerGroup);
    applyToolScales();

    mountHolder(hammerHolder, weaponSocket, handRSocket);
    mountHolder(breakerHolder, weaponSocket, handRSocket);
    mountHolder(sprayHolder, handRSocket, weaponSocket);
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

  function applyProceduralPose(safeDt, speed) {
    if (!rightArm || !leftArm || !root.visible || activeTool === 'none') {
      poseBlend = Math.max(0, poseBlend - safeDt * 10);
      return;
    }
    if (campusRig?.seated) return;

    const moving = Math.min(1, Math.max(0, speed) / 3.0);
    const targetBlend = 1;
    poseBlend += (targetBlend - poseBlend) * (1 - Math.exp(-14 * Math.max(0.016, safeDt)));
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
          // Crisp overhead windup
          const k = smoothstep01(t / 0.34);
          armX = THREE.MathUtils.lerp(carryX, windupX, k);
          torsoTwistY = THREE.MathUtils.lerp(0, swingHeavy ? -0.30 : -0.22, k);
          torsoLeanX = THREE.MathUtils.lerp(0, -0.10, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.56, Math.PI * 0.34, k);
        } else if (t < 0.50) {
          // Explosive downward strike hitting t >= 0.47
          const k = Math.pow((t - 0.34) / 0.16, 1.5);
          armX = THREE.MathUtils.lerp(windupX, strikeX, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? -0.30 : -0.22, swingHeavy ? 0.28 : 0.18, k);
          torsoLeanX = THREE.MathUtils.lerp(-0.10, swingHeavy ? 0.24 : 0.14, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.34, Math.PI * 0.62, k);
        } else if (t < 0.66) {
          // Brief heavy follow-through
          const k = smoothstep01((t - 0.50) / 0.16);
          armX = THREE.MathUtils.lerp(strikeX, strikeX + 0.12, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? 0.28 : 0.18, swingHeavy ? 0.22 : 0.14, k);
          torsoLeanX = THREE.MathUtils.lerp(swingHeavy ? 0.24 : 0.14, swingHeavy ? 0.16 : 0.08, k);
          hammerRotX = Math.PI * 0.62;
        } else {
          // Smooth return to carry pose
          const k = smoothstep01((t - 0.66) / 0.34);
          armX = THREE.MathUtils.lerp(strikeX + 0.12, carryX, k);
          torsoTwistY = THREE.MathUtils.lerp(swingHeavy ? 0.22 : 0.14, 0, k);
          torsoLeanX = THREE.MathUtils.lerp(swingHeavy ? 0.16 : 0.08, 0, k);
          hammerRotX = THREE.MathUtils.lerp(Math.PI * 0.62, Math.PI * 0.56, k);
        }

        // With rotation.order='XYZ', when X is rotated negatively past -PI/2 (overhead windup),
        // positive +Z tilts the anatomical right arm outward (-X in local +Z), clear of Hujur's agal/scarf.
        rightArm.rotation.x = armX;
        rightArm.rotation.z = swingHeavy ? 0.24 : 0.30;
        if (swingHeavy) {
          leftArm.rotation.x = armX * 0.94;
          leftArm.rotation.z = -0.22;
        } else {
          leftArm.rotation.x = 0.24 * (1 - Math.abs(torsoTwistY) * 2);
          leftArm.rotation.z = 0.08;
        }
        if (torsoObj) {
          torsoObj.rotation.y = torsoTwistY;
          torsoObj.rotation.x = torsoLeanX;
        }
        if (hammerHolder) hammerHolder.rotation.set(hammerRotX, 0, 0);
      } else {
        // Natural carry pose while idle / walking / running
        rightArm.rotation.x = -0.78 + bob * 0.9;
        rightArm.rotation.z = -0.08;
        if (hammerHolder) hammerHolder.rotation.set(Math.PI * 0.56, 0, 0);
        if (torsoObj) torsoObj.rotation.y = 0;
      }
      if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    } else if (activeTool === 'breaker') {
      const jitter = usingTool ? Math.sin(vibTime * 88) * 0.032 : 0;
      const bodyLean = usingTool ? 0.09 : 0.04;
      // Two-handed concrete-breaker grip angled forward with chisel well clear of ground
      rightArm.rotation.x = -1.24 + bob * 0.4 + jitter;
      rightArm.rotation.z = 0.16;
      leftArm.rotation.x = -1.20 + bob * 0.4 - jitter * 0.7;
      leftArm.rotation.z = -0.18;
      if (torsoObj) {
        torsoObj.rotation.y = 0;
        torsoObj.rotation.x = bodyLean;
      }
      if (breakerInner) {
        breakerInner.position.set(0, 0.02 + (usingTool ? Math.sin(vibTime * 88) * 0.022 : 0), 0.02);
      }
      if (breakerHolder) {
        breakerHolder.rotation.set(-0.14, 0, 0);
      }
    } else if (activeTool === 'spray') {
      const sweepZ = usingTool ? Math.sin(animTime * 4.5) * 0.16 : 0;
      const sweepX = usingTool ? Math.cos(animTime * 3.2) * 0.06 : 0;
      // Right arm extended straight forward holding upright spray can aimed at mural
      rightArm.rotation.x = -1.36 + sweepX + bob * 0.35;
      rightArm.rotation.z = -0.06 + sweepZ;
      if (torsoObj) torsoObj.rotation.y = sweepZ * 0.3;
      if (sprayHolder) {
        sprayHolder.rotation.set(Math.PI * 0.42 - sweepX * 0.5, 0, 0);
      }
    }
  }

  function syncTransform(player) {
    if (!player?.position) return;
    root.position.set(player.position.x, player.position.y, player.position.z);
    root.rotation.set(0, (player.yaw ?? 0) + Math.PI, 0);
    if (player.group && player.group !== attachedPlayerGroup) {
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
      hitstopRemaining = 0;
    }
    usingTool = false;
    vibTime = 0;
    if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    if (torsoObj) torsoObj.rotation.y = 0;
    activeTool = nextTool;
    currentClip = idleClipForTool(activeTool);
    syncToolMeshes();
    return activeTool;
  }

  function setUsingTool(using) {
    usingTool = Boolean(using);
    if (!usingTool) {
      vibTime = 0;
      if (breakerInner) breakerInner.position.set(0, 0.02, 0.02);
    }
    if (!swingActive && activeTool !== 'hammer') {
      currentClip = resolveLocomotionClip(0);
    }
  }

  function setSprayColor(hex) {
    for (const mat of sprayTintMats) mat.color?.set?.(hex);
  }

  function startSwing({ heavy = false, onImpact = null } = {}) {
    if (swingActive) return false;
    const isHeavy = Boolean(heavy);
    const desired = isHeavy ? 'HammerHeavySmash' : 'HammerSwing';

    swingActive = true;
    swingHeavy = isHeavy;
    swingImpactFired = false;
    swingElapsed = 0;
    swingDuration = isHeavy ? HERO_HEAVY_FALLBACK_DURATION : HERO_SWING_FALLBACK_DURATION;
    swingImpactT = HERO_IMPACT_T;
    activeSwingClip = desired;
    activeOnImpact = typeof onImpact === 'function' ? onImpact : null;
    hitstopRemaining = 0;
    currentClip = desired;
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
    usingTool = false;
    vibTime = 0;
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

  function update(dt, player) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!root.visible) return;
    if (player) syncTransform(player);
    syncToolMeshes();
    if (safeDt <= 0) return;

    animTime += safeDt;

    // Local hitstop freezes ONLY the hero swing timer/pose, never campus simulation.
    if (hitstopRemaining > 0) {
      hitstopRemaining = Math.max(0, hitstopRemaining - safeDt);
      applyProceduralPose(0, player?.speed ?? 0);
      return;
    }

    if (swingActive) {
      swingElapsed += safeDt;
      const t = swingElapsed / Math.max(0.01, swingDuration);
      if (!swingImpactFired && t >= swingImpactT) {
        swingImpactFired = true;
        const impactCb = activeOnImpact;
        const landed = Boolean(impactCb?.({ heavy: swingHeavy, t, clip: activeSwingClip }));
        if (landed) {
          hitstopRemaining = swingHeavy ? HERO_HITSTOP_HEAVY : HERO_HITSTOP_NORMAL;
        }
      }
      applyProceduralPose(safeDt, player?.speed ?? 0);
      if (t >= 1.0) {
        swingActive = false;
        activeOnImpact = null;
        activeSwingClip = null;
        currentClip = resolveLocomotionClip(player?.speed ?? 0);
      }
    } else {
      currentClip = resolveLocomotionClip(player?.speed ?? 0);
      if (activeTool === 'breaker' && usingTool) {
        vibTime += safeDt;
      }
      applyProceduralPose(safeDt, player?.speed ?? 0);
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
    rightArm = null;
    leftArm = null;
    torsoObj = null;
  }

  if (playerGroup) {
    attachPlayer(playerGroup);
  }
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
