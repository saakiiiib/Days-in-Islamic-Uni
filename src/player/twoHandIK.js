import * as THREE from 'three';

const _rootPos = new THREE.Vector3();
const _midPos = new THREE.Vector3();
const _endPos = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _dirT = new THREE.Vector3();
const _toPole = new THREE.Vector3();
const _bendDir = new THREE.Vector3();
const _desiredMid = new THREE.Vector3();
const _desiredEnd = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _newDir = new THREE.Vector3();
const _worldQuat = new THREE.Quaternion();
const _deltaQuat = new THREE.Quaternion();
const _parentQuat = new THREE.Quaternion();
const _identityQuat = new THREE.Quaternion();
const _fallbackUp = new THREE.Vector3(0, 1, 0);
const _fallbackAlt = new THREE.Vector3(1, 0, 0);

/**
 * Analytic two-bone law-of-cosines IK solver in world space.
 * Preserves each bone's existing twist/roll from the baked AnimationClip while snapping
 * `endBone` cleanly onto `targetWorldPos` (sub-millimetre accuracy when within reach).
 * Optional `options.minFlexDeg` prevents full elbow/knee hyperextension.
 *
 * Returns `{ reached, errorM }` for verification and telemetry.
 */
export function solveTwoBoneIK(upperBone, lowerBone, endBone, targetWorldPos, poleWorldPos = null, blend = 1.0, options = {}) {
  if (!upperBone || !lowerBone || !endBone || !targetWorldPos) {
    return { reached: false, errorM: Infinity };
  }
  const w = THREE.MathUtils.clamp(blend, 0, 1);
  if (w <= 1e-4) {
    endBone.getWorldPosition(_endPos);
    return { reached: false, errorM: _endPos.distanceTo(targetWorldPos) };
  }

  upperBone.parent?.updateMatrixWorld?.(true);
  upperBone.getWorldPosition(_rootPos);
  lowerBone.getWorldPosition(_midPos);
  endBone.getWorldPosition(_endPos);

  const l1 = _midPos.distanceTo(_rootPos);
  const l2 = _endPos.distanceTo(_midPos);
  if (!(l1 > 1e-4 && l2 > 1e-4)) {
    return { reached: false, errorM: _endPos.distanceTo(targetWorldPos) };
  }

  _toTarget.copy(targetWorldPos).sub(_rootPos);
  const rawDist = _toTarget.length();
  const minDist = Math.abs(l1 - l2) + 0.005;
  let maxDist = l1 + l2 - 0.002;
  const minFlexDeg = Number(options?.minFlexDeg) || 0;
  if (minFlexDeg > 0 && minFlexDeg < 120) {
    const interiorRad = Math.PI - THREE.MathUtils.degToRad(minFlexDeg);
    const flexMax = Math.sqrt(Math.max(0, l1 * l1 + l2 * l2 - 2 * l1 * l2 * Math.cos(interiorRad)));
    maxDist = Math.min(maxDist, Math.max(minDist, flexMax));
  }
  const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);
  if (rawDist > 1e-5) _dirT.copy(_toTarget).divideScalar(rawDist);
  else _dirT.set(0, -1, 0);

  if (poleWorldPos) {
    _toPole.copy(poleWorldPos).sub(_rootPos);
  } else {
    // Default pole preserves existing elbow bend plane
    _toPole.copy(_midPos).sub(_rootPos);
  }
  _bendDir.copy(_toPole).addScaledVector(_dirT, -_toPole.dot(_dirT));
  if (_bendDir.lengthSq() < 1e-8) {
    _bendDir.crossVectors(_dirT, _fallbackUp);
    if (_bendDir.lengthSq() < 1e-8) _bendDir.crossVectors(_dirT, _fallbackAlt);
  }
  _bendDir.normalize();

  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _desiredMid.copy(_rootPos).addScaledVector(_dirT, l1 * cosA).addScaledVector(_bendDir, l1 * sinA);
  _desiredEnd.copy(_rootPos).addScaledVector(_dirT, d);

  // Rotate upperBone so (_midPos - _rootPos) aligns with (_desiredMid - _rootPos)
  _curDir.copy(_midPos).sub(_rootPos).normalize();
  _newDir.copy(_desiredMid).sub(_rootPos).normalize();
  _deltaQuat.setFromUnitVectors(_curDir, _newDir);
  if (w < 1) _deltaQuat.slerp(_identityQuat, 1 - w);

  upperBone.getWorldQuaternion(_worldQuat);
  _worldQuat.premultiply(_deltaQuat).normalize();
  if (upperBone.parent) {
    upperBone.parent.getWorldQuaternion(_parentQuat);
    upperBone.quaternion.copy(_parentQuat.invert()).multiply(_worldQuat).normalize();
  } else {
    upperBone.quaternion.copy(_worldQuat);
  }
  upperBone.updateMatrixWorld(true);

  // Re-sample lower/end positions after rotating upperBone, then rotate lowerBone to hit _desiredEnd
  lowerBone.getWorldPosition(_midPos);
  endBone.getWorldPosition(_endPos);
  _curDir.copy(_endPos).sub(_midPos).normalize();
  _newDir.copy(_desiredEnd).sub(_midPos).normalize();
  _deltaQuat.setFromUnitVectors(_curDir, _newDir);
  if (w < 1) _deltaQuat.slerp(_identityQuat, 1 - w);

  lowerBone.getWorldQuaternion(_worldQuat);
  _worldQuat.premultiply(_deltaQuat).normalize();
  if (lowerBone.parent) {
    lowerBone.parent.getWorldQuaternion(_parentQuat);
    lowerBone.quaternion.copy(_parentQuat.invert()).multiply(_worldQuat).normalize();
  } else {
    lowerBone.quaternion.copy(_worldQuat);
  }
  lowerBone.updateMatrixWorld(true);

  endBone.getWorldPosition(_endPos);
  const errorM = _endPos.distanceTo(targetWorldPos);
  return { reached: rawDist <= maxDist + 0.005, errorM };
}
