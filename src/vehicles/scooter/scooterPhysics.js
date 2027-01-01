import { MathUtils } from 'three';
import { localToWorld, worldToLocal } from '../../navigation/campusQueries.js';
import { vansOverlap, overlapBound } from '../../vehicle/contacts.js';
import { SCOOTER_CONFIG } from './scooterConfig.js';

const approach = (value, target, delta) =>
  value < target ? Math.min(target, value + delta) : Math.max(target, value - delta);

/**
 * Steering angle limit tapers linearly from +-32 deg at rest to +-10 deg at top speed (11.5 m/s).
 */
export function maxSteerAngleForSpeed(speed, cfg = SCOOTER_CONFIG) {
  const ratio = MathUtils.clamp(Math.abs(speed) / Math.max(0.01, cfg.maxSpeed), 0, 1);
  return MathUtils.lerp(cfg.maxSteerLow, cfg.maxSteerHigh, ratio);
}

/**
 * Test whether a scooter pose is clear of world obstacles, water, bounds, and other vehicles.
 */
export function isScooterPoseClear(position, yaw, { queries, otherVehicles = [], cfg = SCOOTER_CONFIG } = {}) {
  if (queries && !queries.rectangleClear(position, yaw, cfg, 0.035)) return false;
  for (const v of otherVehicles) {
    if (!v || v.isScooter) continue;
    const dist = Math.hypot((v.position?.x ?? 0) - position.x, (v.position?.z ?? 0) - position.z);
    if (dist < overlapBound(cfg, v.config) && vansOverlap(position, yaw, cfg, v)) return false;
  }
  return true;
}

/**
 * Estimate outward collision normal around `origin` by probing free vs blocked radial offsets.
 */
function estimateSlideNormal(origin, yaw, ctx) {
  const probeDist = 0.28;
  const samples = 16;
  let nx = 0;
  let nz = 0;
  let blockedCount = 0;
  for (let i = 0; i < samples; i++) {
    const angle = (i / samples) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const clear = isScooterPoseClear({ x: origin.x + dx * probeDist, z: origin.z + dz * probeDist, y: origin.y }, yaw, ctx);
    if (clear) {
      nx += dx;
      nz += dz;
    } else {
      blockedCount++;
    }
  }
  const len = Math.hypot(nx, nz);
  if (blockedCount === 0 || len < 1e-4) return null;
  return { x: nx / len, z: nz / len };
}

/**
 * Pure headless physics step for the Suzuki Access 125 scooter.
 * Mutates `state` in place (position, yaw, speed, steering, wheel angles, groundPitch, visualLean).
 */
export function stepScooterPhysics(state, input = {}, dt, { queries = null, otherVehicles = [], cfg = SCOOTER_CONFIG } = {}) {
  if (!Number.isFinite(dt) || dt <= 0) return { collided: false, slid: false };
  const clampedDt = Math.min(dt, 0.1);
  const ctx = { queries, otherVehicles, cfg };

  const forward = Boolean(input.forward) && !Boolean(input.back);
  const back = Boolean(input.back) && !Boolean(input.forward);
  const brake = Boolean(input.brake);

  // Longitudinal speed integration per spec (top 11.5, reverse 2.2, accel 6.5, brake 11.0)
  if (brake) {
    state.speed = approach(state.speed, 0, cfg.braking * clampedDt);
  } else if (forward) {
    state.speed = state.speed < -0.05
      ? approach(state.speed, 0, cfg.braking * clampedDt)
      : Math.min(cfg.maxSpeed, state.speed + cfg.acceleration * clampedDt);
  } else if (back) {
    state.speed = state.speed > 0.05
      ? approach(state.speed, 0, cfg.braking * clampedDt)
      : Math.max(-cfg.reverseSpeed, state.speed - cfg.reverseAcceleration * clampedDt);
  } else {
    const decel = cfg.rolling + cfg.drag * state.speed * state.speed;
    state.speed = approach(state.speed, 0, decel * clampedDt);
  }
  if (Math.abs(state.speed) < 0.01 && ((!forward && !back) || brake)) {
    state.speed = 0;
  }

  // Steering taper (+-32 deg at rest -> +-10 deg at 11.5 m/s)
  const steerInput = Number.isFinite(input.steer)
    ? MathUtils.clamp(input.steer, -1, 1)
    : Number(Boolean(input.left)) - Number(Boolean(input.right));
  const steerLimit = maxSteerAngleForSpeed(state.speed, cfg);
  const targetSteer = MathUtils.clamp(steerInput * steerLimit, -steerLimit, steerLimit);
  state.steering = MathUtils.clamp(
    approach(state.steering, targetSteer, cfg.steerRate * clampedDt),
    -steerLimit,
    steerLimit
  );

  // Bicycle yaw kinematics: yawRate = (speed / wheelbase) * tan(steer)
  const yawRate = (state.speed / cfg.wheelbase) * Math.tan(state.steering);
  const steps = Math.max(1, Math.ceil((Math.abs(state.speed) + Math.abs(yawRate) * 1.4) * clampedDt / 0.06));
  const subDt = clampedDt / steps;
  let collided = false;
  let slid = false;

  for (let i = 0; i < steps; i++) {
    const prevX = state.position.x;
    const prevZ = state.position.z;
    const nextYaw = state.yaw + yawRate * subDt;
    const midYaw = (state.yaw + nextYaw) * 0.5;
    const vx = -Math.sin(midYaw) * state.speed;
    const vz = -Math.cos(midYaw) * state.speed;
    const candX = prevX + vx * subDt;
    const candZ = prevZ + vz * subDt;
    const cand = { x: candX, z: candZ, y: state.position.y };

    if (isScooterPoseClear(cand, nextYaw, ctx)) {
      const moved = state.speed * subDt;
      state.position.x = candX;
      state.position.z = candZ;
      state.yaw = nextYaw;
      state.frontWheelAngle -= moved / cfg.frontWheelRadius;
      state.rearWheelAngle -= moved / cfg.rearWheelRadius;
      continue;
    }

    collided = true;
    // Try axis slides and radial normal tangent projection so scraping walls slides cleanly.
    const slideX = { x: candX, z: prevZ, y: state.position.y };
    const slideZ = { x: prevX, z: candZ, y: state.position.y };
    let movedDist = 0;
    let applied = false;

    const normal = estimateSlideNormal(state.position, state.yaw, ctx);
    if (normal) {
      const into = vx * normal.x + vz * normal.z;
      const sx = into < 0 ? vx - normal.x * into : vx;
      const sz = into < 0 ? vz - normal.z * into : vz;
      const tangentCand = { x: prevX + sx * subDt, z: prevZ + sz * subDt, y: state.position.y };
      if (isScooterPoseClear(tangentCand, state.yaw, ctx)) {
        state.position.x = tangentCand.x;
        state.position.z = tangentCand.z;
        const proj = Math.hypot(sx, sz) * subDt;
        const sign = Math.sign(state.speed || 1);
        movedDist = proj * sign;
        state.speed = Math.sign(state.speed || 1) * Math.hypot(sx, sz) * cfg.wallSlideDamping;
        applied = true;
        slid = true;
      }
    }
    if (!applied && Math.abs(candX - prevX) > 1e-6 && isScooterPoseClear(slideX, state.yaw, ctx)) {
      state.position.x = slideX.x;
      movedDist = (candX - prevX) * (-Math.sin(state.yaw));
      state.speed *= cfg.wallSlideDamping;
      applied = true;
      slid = true;
    } else if (!applied && Math.abs(candZ - prevZ) > 1e-6 && isScooterPoseClear(slideZ, state.yaw, ctx)) {
      state.position.z = slideZ.z;
      movedDist = (candZ - prevZ) * (-Math.cos(state.yaw));
      state.speed *= cfg.wallSlideDamping;
      applied = true;
      slid = true;
    }

    if (applied) {
      state.frontWheelAngle -= movedDist / cfg.frontWheelRadius;
      state.rearWheelAngle -= movedDist / cfg.rearWheelRadius;
    } else {
      state.speed = 0;
      break;
    }
  }

  // Ground following at front and rear axles (tires Y=0 on flat ground)
  const frontAxle = localToWorld(0, cfg.frontAxleZ, state.position, state.yaw);
  const rearAxle = localToWorld(0, cfg.rearAxleZ, state.position, state.yaw);
  const frontY = queries ? queries.groundHeight(frontAxle[0], frontAxle[1]) : 0;
  const rearY = queries ? queries.groundHeight(rearAxle[0], rearAxle[1]) : 0;
  state.position.y = (frontY + rearY) * 0.5;
  const targetPitch = MathUtils.clamp(Math.atan2(frontY - rearY, cfg.wheelbase), -cfg.maxPitch, cfg.maxPitch);
  const blend = 1 - Math.exp(-10 * clampedDt);
  state.groundPitch = MathUtils.lerp(state.groundPitch ?? 0, targetPitch, blend);

  // Visual lean ONLY (+-14 deg max around body-local Z); never alters physics yaw or collider.
  const lateralAccel = state.speed * yawRate;
  const targetLean = MathUtils.clamp(lateralAccel / cfg.leanGravity, -cfg.maxLean, cfg.maxLean);
  state.visualLean = MathUtils.clamp(
    MathUtils.lerp(state.visualLean ?? 0, targetLean, blend),
    -cfg.maxLean,
    cfg.maxLean
  );

  return { collided, slid, yawRate, steerLimit };
}

/**
 * Evaluate dismount exit points in priority order: left (-0.85, 0) -> right (+0.85, 0) -> rear (0, +1.25).
 * Returns null if all three sides are blocked so the controller keeps the rider in RIDING with a warning.
 */
export function findDismountSpot(
  state,
  { queries = null, otherVehicles = [], playerRadius = 0.32, cfg = SCOOTER_CONFIG } = {}
) {
  const order = ['left', 'right', 'rear'];
  const origin = [state.position.x, state.position.z];
  for (const side of order) {
    const [lx, lz] = cfg.exitOffsets[side];
    const [wx, wz] = localToWorld(lx, lz, state.position, state.yaw);
    if (queries) {
      if (!queries.discClear(wx, wz, playerRadius)) continue;
      if (!queries.segmentClear(origin, [wx, wz], playerRadius)) continue;
    }
    const blockedByVehicle = (otherVehicles ?? []).some((v) => {
      if (!v || v.isScooter) return false;
      if (typeof v.distanceFrom === 'function') return v.distanceFrom(wx, wz) < playerRadius + 0.1;
      const [vx, vz] = worldToLocal(wx, wz, v.position ?? { x: 0, z: 0 }, v.yaw ?? 0);
      return Math.hypot(vx, vz) < (v.config?.halfWidth ?? 0.8) + playerRadius + 0.1;
    });
    if (blockedByVehicle) continue;
    const wy = queries ? queries.groundHeight(wx, wz) : 0;
    return { x: wx, y: wy, z: wz, side };
  }
  return null;
}
