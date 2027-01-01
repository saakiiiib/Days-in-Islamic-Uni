import * as THREE from 'three';
import { solveTwoBoneIK } from '../../player/twoHandIK.js';
import { poseSeatedStudent } from '../../vehicle/occupants.js';
import { SCOOTER_CONFIG } from './scooterConfig.js';

const BONE_CANDIDATES = Object.freeze({
  hips: ['Hips', 'Pelvis', 'mixamorigHips'],
  spine: ['Spine', 'Spine1', 'mixamorigSpine'],
  chest: ['Chest', 'UpperChest', 'Spine2', 'mixamorigSpine2'],
  neck: ['Neck', 'mixamorigNeck'],
  head: ['Head', 'mixamorigHead'],
  upperArmL: ['UpperArm_L', 'LeftUpperArm', 'Arm_L', 'mixamorigLeftArm'],
  forearmL: ['Forearm_L', 'LeftLowerArm', 'LowerArm_L', 'mixamorigLeftForeArm'],
  handL: ['Hand_L', 'LeftHand', 'Wrist_L', 'mixamorigLeftHand'],
  upperArmR: ['UpperArm_R', 'RightUpperArm', 'Arm_R', 'mixamorigRightArm'],
  forearmR: ['Forearm_R', 'RightLowerArm', 'LowerArm_R', 'mixamorigRightForeArm'],
  handR: ['Hand_R', 'RightHand', 'Wrist_R', 'mixamorigRightHand'],
  thighL: ['Thigh_L', 'LeftUpperLeg', 'UpLeg_L', 'mixamorigLeftUpLeg'],
  shinL: ['Shin_L', 'LeftLowerLeg', 'Knee_L', 'mixamorigLeftLeg'],
  footL: ['Foot_L', 'LeftFoot', 'Ankle_L', 'mixamorigLeftFoot'],
  thighR: ['Thigh_R', 'RightUpperLeg', 'UpLeg_R', 'mixamorigRightUpLeg'],
  shinR: ['Shin_R', 'RightLowerLeg', 'Knee_R', 'mixamorigRightLeg'],
  footR: ['Foot_R', 'RightFoot', 'Ankle_R', 'mixamorigRightFoot'],
});

const REQUIRED_ARM_BONES = Object.freeze([
  'hips',
  'upperArmL', 'forearmL', 'handL',
  'upperArmR', 'forearmR', 'handR',
]);

const loggedRoots = new WeakSet();
const warnedFallbackRigs = new WeakSet();
const basePoseCache = new WeakMap();

const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpSeatWorld = new THREE.Vector3();
const _tmpScooterQuat = new THREE.Quaternion();
const _tmpRightAxis = new THREE.Vector3();
const _tmpUpAxis = new THREE.Vector3();
const _tmpRot = new THREE.Quaternion();
const _tmpBoneWorldQuat = new THREE.Quaternion();
const _tmpParentWorldQuat = new THREE.Quaternion();
const _tmpShoulder = new THREE.Vector3();
const _tmpPoleL = new THREE.Vector3();
const _tmpPoleR = new THREE.Vector3();
const _tmpFootL = new THREE.Vector3();
const _tmpFootR = new THREE.Vector3();
const _tmpKneePoleL = new THREE.Vector3();
const _tmpKneePoleR = new THREE.Vector3();
const _tmpHipsLocal = new THREE.Vector3();
const _tmpGroupInv = new THREE.Matrix4();

function findFirstBone(root, names) {
  for (const name of names) {
    const found = root.getObjectByName?.(name);
    if (found) return found;
  }
  // Case-insensitive fallback scan
  const lower = new Set(names.map(n => n.toLowerCase()));
  let match = null;
  root.traverse?.((obj) => {
    if (!match && obj.name && lower.has(obj.name.toLowerCase())) match = obj;
  });
  return match;
}

function measureSegment(a, b) {
  if (!a || !b) return 0;
  a.getWorldPosition(_tmpA);
  b.getWorldPosition(_tmpB);
  return _tmpA.distanceTo(_tmpB);
}

/**
 * Dynamically measure actual hero bone names & limb lengths at load time (do not assume names).
 * Logs discovered bones/lengths once per root and warns if any required IK bones are missing.
 */
export function inspectHeroBones(root, { log = true } = {}) {
  if (!root) {
    return { bones: {}, names: {}, lengths: {}, missing: [...REQUIRED_ARM_BONES], hasArmIK: false, hasLegIK: false };
  }
  root.updateMatrixWorld?.(true);
  const bones = {};
  const names = {};
  for (const [key, candidates] of Object.entries(BONE_CANDIDATES)) {
    const bone = findFirstBone(root, candidates);
    bones[key] = bone ?? null;
    names[key] = bone?.name ?? null;
  }
  const lengths = {
    upperArmL: measureSegment(bones.upperArmL, bones.forearmL),
    forearmL: measureSegment(bones.forearmL, bones.handL),
    upperArmR: measureSegment(bones.upperArmR, bones.forearmR),
    forearmR: measureSegment(bones.forearmR, bones.handR),
    thighL: measureSegment(bones.thighL, bones.shinL),
    shinL: measureSegment(bones.shinL, bones.footL),
    thighR: measureSegment(bones.thighR, bones.shinR),
    shinR: measureSegment(bones.shinR, bones.footR),
  };
  const missing = REQUIRED_ARM_BONES.filter(k => !bones[k]);
  const hasArmIK = missing.length === 0
    && lengths.upperArmL > 1e-3 && lengths.forearmL > 1e-3
    && lengths.upperArmR > 1e-3 && lengths.forearmR > 1e-3;
  const hasLegIK = Boolean(bones.thighL && bones.shinL && bones.footL && bones.thighR && bones.shinR && bones.footR)
    && lengths.thighL > 1e-3 && lengths.shinL > 1e-3
    && lengths.thighR > 1e-3 && lengths.shinR > 1e-3;

  const report = { bones, names, lengths, missing, hasArmIK, hasLegIK };
  if (log && !loggedRoots.has(root)) {
    loggedRoots.add(root);
    if (missing.length) {
      console.warn('[ScooterPose] Hero rig missing bones for arm IK; falling back to static seated pose:', missing, names);
    } else {
      console.info('[ScooterPose] Measured hero bones for scooter IK:', {
        names,
        armReachL: Number((lengths.upperArmL + lengths.forearmL).toFixed(4)),
        armReachR: Number((lengths.upperArmR + lengths.forearmR).toFixed(4)),
        legReachL: Number((lengths.thighL + lengths.shinL).toFixed(4)),
      });
    }
  }
  return report;
}

function rotateBoneAroundWorldAxis(bone, axisWorld, angleRad) {
  if (!bone || Math.abs(angleRad) < 1e-5) return;
  _tmpRot.setFromAxisAngle(axisWorld, angleRad);
  bone.getWorldQuaternion(_tmpBoneWorldQuat);
  _tmpBoneWorldQuat.premultiply(_tmpRot).normalize();
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_tmpParentWorldQuat);
    bone.quaternion.copy(_tmpParentWorldQuat.invert()).multiply(_tmpBoneWorldQuat).normalize();
  } else {
    bone.quaternion.copy(_tmpBoneWorldQuat);
  }
  bone.updateMatrixWorld(true);
}

/**
 * Hybrid seated hero pose:
 * 1) Plays the static `Seated` base clip.
 * 2) Aligns `Hips` to the seat pocket `(0, 0.768, 0.220)` in scooter body-tilt frame.
 * 3) Applies 27 deg forward torso pitch + subtle steering yaw follow across Spine/Chest.
 * 4) Runs analytic 2-bone arm IK (reusing `solveTwoBoneIK`) to grips inside `Steering_Assembly`.
 * 5) Gently settles feet toward footboard pegs `(+-0.115, 0.271, -0.180)`.
 * Falls back cleanly to static seated pose if skinned rig or bones are missing.
 */
export function applyScooterRiderPose({
  rig,
  bodyTilt,
  gripLeftWorld,
  gripRightWorld,
  blend = 1.0,
  steerAngle = 0,
  dt = 0.01667,
  cfg = SCOOTER_CONFIG,
  boneReport = null,
  transitionFrom = null,
  transitionTo = null,
} = {}) {
  if (!rig?.group || !bodyTilt) return { mode: 'none', leftErrorM: Infinity, rightErrorM: Infinity };

  bodyTilt.updateMatrixWorld(true);
  _tmpSeatWorld.set(cfg.seatPocket.x, cfg.seatPocket.y, cfg.seatPocket.z);
  bodyTilt.localToWorld(_tmpSeatWorld);
  bodyTilt.getWorldQuaternion(_tmpScooterQuat);

  const w = THREE.MathUtils.clamp(blend, 0, 1);
  const smooth = w * w * (3 - 2 * w);
  const isSkinned = Boolean(rig.isSkinnedHero && rig.skinnedHero?.root);
  const report = isSkinned ? (boneReport ?? inspectHeroBones(rig.skinnedHero.root)) : null;

  if (!isSkinned || !report?.hasArmIK) {
    if (isSkinned && report && !warnedFallbackRigs.has(rig)) {
      warnedFallbackRigs.add(rig);
      console.warn('[ScooterPose] Falling back to static seated pose due to missing bones:', report.missing);
    }
    rig.setSeated?.(true);
    poseSeatedStudent(rig);
    // Align root cleanly slightly below seat pocket for procedural/fallback rigs
    const fallbackRootY = _tmpSeatWorld.y - 0.62;
    if (transitionFrom) {
      rig.group.position.lerpVectors(transitionFrom.position, _tmpA.set(_tmpSeatWorld.x, fallbackRootY, _tmpSeatWorld.z), smooth);
      rig.group.quaternion.slerpQuaternions(transitionFrom.quaternion, _tmpScooterQuat, smooth);
    } else if (transitionTo) {
      rig.group.position.lerpVectors(_tmpA.set(_tmpSeatWorld.x, fallbackRootY, _tmpSeatWorld.z), transitionTo.position, smooth);
      rig.group.quaternion.slerpQuaternions(_tmpScooterQuat, transitionTo.quaternion, smooth);
    } else {
      rig.group.position.set(_tmpSeatWorld.x, fallbackRootY, _tmpSeatWorld.z);
      rig.group.quaternion.copy(_tmpScooterQuat);
    }
    rig.group.visible = true;
    return { mode: 'static-fallback', leftErrorM: Infinity, rightErrorM: Infinity, report };
  }

  // Force Seated clip to weight 1.0 immediately (avoids fade-in drift across spine/chest/head),
  // and snapshot/restore base Seated quaternions so every frame is strictly idempotent.
  rig.setSeated?.(true);
  if (rig.visual) {
    rig.visual.position.set(0, 0, 0);
    rig.visual.rotation.set(0, Math.PI, 0);
  }
  const seatedAction = rig.skinnedHero.actions?.get?.('Seated');
  if (seatedAction && !basePoseCache.has(rig.skinnedHero.root)) {
    for (const act of rig.skinnedHero.actions?.values?.() ?? []) {
      act.stopFading?.();
      if (act !== seatedAction) act.setEffectiveWeight(0);
    }
    seatedAction.reset().setEffectiveWeight(1).play();
    rig.skinnedHero.mixer?.update?.(0);
    const snap = {};
    for (const [key, bone] of Object.entries(report.bones)) {
      if (bone) snap[key] = bone.quaternion.clone();
    }
    basePoseCache.set(rig.skinnedHero.root, snap);
  }
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0.01667;
  const cachedSnap = basePoseCache.get(rig.skinnedHero.root);
  if (cachedSnap) {
    for (const [key, quat] of Object.entries(cachedSnap)) {
      report.bones[key]?.quaternion?.copy(quat);
    }
    rig.skinnedHero.root.updateMatrixWorld(true);
  } else {
    rig.skinnedHero.update(safeDt, { speed: 0, seated: true });
  }
  rig.group.updateMatrixWorld(true);

  // Measure Hips offset inside rig.group right after updating the Seated clip.
  report.bones.hips.getWorldPosition(_tmpHipsLocal);
  _tmpGroupInv.copy(rig.group.matrixWorld).invert();
  _tmpHipsLocal.applyMatrix4(_tmpGroupInv);
  // Rotate Hips offset by scooter quaternion to position rig.group so Hips lands on seatPocket.
  _tmpHipsLocal.applyQuaternion(_tmpScooterQuat);
  _tmpA.copy(_tmpSeatWorld).sub(_tmpHipsLocal);

  if (transitionFrom) {
    rig.group.position.lerpVectors(transitionFrom.position, _tmpA, smooth);
    rig.group.quaternion.slerpQuaternions(transitionFrom.quaternion, _tmpScooterQuat, smooth);
  } else if (transitionTo) {
    rig.group.position.lerpVectors(_tmpA, transitionTo.position, smooth);
    rig.group.quaternion.slerpQuaternions(_tmpScooterQuat, transitionTo.quaternion, smooth);
  } else {
    rig.group.position.copy(_tmpA);
    rig.group.quaternion.copy(_tmpScooterQuat);
  }
  rig.group.visible = true;
  rig.group.updateMatrixWorld(true);

  const ikWeight = transitionFrom ? smooth : transitionTo ? 1 - smooth : 1.0;

  // Apply forward torso pitch (negative rotation around scooter-local +X leans +Y toward -Z forward)
  // plus subtle steering yaw follow around scooter-local +Y so both hands remain within reach at +-32 deg.
  _tmpRightAxis.set(1, 0, 0).applyQuaternion(_tmpScooterQuat).normalize();
  _tmpUpAxis.set(0, 1, 0).applyQuaternion(_tmpScooterQuat).normalize();
  const totalPitch = -cfg.seatLeanRad * ikWeight;
  const totalYaw = steerAngle * cfg.seatSteerYawFactor * ikWeight;
  if (report.bones.spine) {
    rotateBoneAroundWorldAxis(report.bones.spine, _tmpRightAxis, totalPitch * 0.40);
    rotateBoneAroundWorldAxis(report.bones.spine, _tmpUpAxis, totalYaw * 0.35);
  }
  if (report.bones.chest) {
    rotateBoneAroundWorldAxis(report.bones.chest, _tmpRightAxis, totalPitch * 0.60);
    rotateBoneAroundWorldAxis(report.bones.chest, _tmpUpAxis, totalYaw * 0.65);
  }

  // Keep head looking upright & forward relative to the scooter (counter-pitch slightly)
  if (report.bones.head) {
    rotateBoneAroundWorldAxis(report.bones.head, _tmpRightAxis, -totalPitch * 0.72);
  }

  // Gentle leg placement toward footboard pegs (+-0.115, 0.271, -0.180)
  if (report.hasLegIK && cfg.footIKBlend > 0) {
    const legWeight = cfg.footIKBlend * ikWeight;
    _tmpFootL.set(cfg.footLeft.x, cfg.footLeft.y, cfg.footLeft.z);
    _tmpFootR.set(cfg.footRight.x, cfg.footRight.y, cfg.footRight.z);
    _tmpKneePoleL.set(cfg.footLeft.x - 0.08, cfg.footLeft.y + 0.25, cfg.footLeft.z - 0.45);
    _tmpKneePoleR.set(cfg.footRight.x + 0.08, cfg.footRight.y + 0.25, cfg.footRight.z - 0.45);
    bodyTilt.localToWorld(_tmpFootL);
    bodyTilt.localToWorld(_tmpFootR);
    bodyTilt.localToWorld(_tmpKneePoleL);
    bodyTilt.localToWorld(_tmpKneePoleR);
    solveTwoBoneIK(report.bones.thighL, report.bones.shinL, report.bones.footL, _tmpFootL, _tmpKneePoleL, legWeight, { minFlexDeg: 15 });
    solveTwoBoneIK(report.bones.thighR, report.bones.shinR, report.bones.footR, _tmpFootR, _tmpKneePoleR, legWeight, { minFlexDeg: 15 });
  }

  // 2-bone arm IK targeting grips inside Steering_Assembly with outward-down-back elbow poles
  report.bones.upperArmL.getWorldPosition(_tmpShoulder);
  _tmpPoleL.set(-0.28, -0.35, 0.20).applyQuaternion(_tmpScooterQuat).add(_tmpShoulder);
  const leftRes = solveTwoBoneIK(
    report.bones.upperArmL,
    report.bones.forearmL,
    report.bones.handL,
    gripLeftWorld,
    _tmpPoleL,
    ikWeight,
    { minFlexDeg: 10 }
  );

  report.bones.upperArmR.getWorldPosition(_tmpShoulder);
  _tmpPoleR.set(0.28, -0.35, 0.20).applyQuaternion(_tmpScooterQuat).add(_tmpShoulder);
  const rightRes = solveTwoBoneIK(
    report.bones.upperArmR,
    report.bones.forearmR,
    report.bones.handR,
    gripRightWorld,
    _tmpPoleR,
    ikWeight,
    { minFlexDeg: 10 }
  );

  return {
    mode: 'hybrid-ik',
    leftReached: leftRes.reached,
    rightReached: rightRes.reached,
    leftErrorM: leftRes.errorM,
    rightErrorM: rightRes.errorM,
    report,
  };
}

/** Restore player rig back to neutral walking stance after dismounting. */
export function clearScooterRiderPose(rig) {
  if (!rig) return;
  rig.setSeated?.(false);
  if (rig.visual) {
    rig.visual.position.set(0, 0, 0);
    rig.visual.rotation.set(0, Math.PI, 0);
  }
  rig.pose = null;
  rig.body?.position?.set(0, 0, 0);
  rig.body?.rotation?.set(0, 0, 0);
  for (const limb of [
    ...(rig.arms ?? []),
    ...(rig.legs ?? []),
    ...(rig.knees ?? []),
    ...(rig.campusLegs ?? []),
  ]) {
    limb?.rotation?.set(0, 0, 0);
  }
}
