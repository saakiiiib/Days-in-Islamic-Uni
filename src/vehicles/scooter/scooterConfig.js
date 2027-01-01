import { MathUtils } from 'three';
import { MAIN_GATE_CONFIG } from '../../world/mainGate.js';
import { localToWorld, worldToLocal } from '../../navigation/campusQueries.js';

export const SCOOTER_MODEL_RELATIVE_PATH = 'models/suzuki_access_125.glb';

export const SCOOTER_STATES = Object.freeze({
  PARKED: 'PARKED',
  MOUNTING: 'MOUNTING',
  RIDING: 'RIDING',
  DISMOUNTING: 'DISMOUNTING',
});

export const SCOOTER_CONFIG = Object.freeze({
  // Dimensions & parked collider envelope (spec: hx 0.36, hy 0.59, hz 0.89, center (0, 0.59, 0.024))
  halfWidth: 0.36,
  halfLength: 0.89,
  front: 0.866, // 0.89 - 0.024
  rear: 0.914,  // 0.89 + 0.024
  height: 1.18,
  colliderHalfExtents: Object.freeze({ x: 0.36, y: 0.59, z: 0.89 }),
  colliderCenter: Object.freeze({ x: 0, y: 0.59, z: 0.024 }),

  // Geometry anchors from suzuki_access_125.glb (-Z forward, tires Y=0)
  wheelbase: 1.265,
  frontWheelRadius: 0.220,
  rearWheelRadius: 0.200,
  frontAxleZ: -0.6325,
  rearAxleZ: 0.6325,
  steeringPivot: Object.freeze({ x: 0, y: 0.765, z: -0.415 }),
  steeringRakeRad: MathUtils.degToRad(22),

  // Riding physics per spec
  maxSpeed: 11.5,
  reverseSpeed: 2.2,
  acceleration: 6.5,
  reverseAcceleration: 3.0,
  braking: 11.0,
  rolling: 0.45,
  drag: 0.022,
  maxSteerLow: MathUtils.degToRad(32),
  maxSteerHigh: MathUtils.degToRad(10),
  steerRate: 3.2,
  maxLean: MathUtils.degToRad(14),
  maxPitch: MathUtils.degToRad(12),
  leanGravity: 9.81,
  wallSlideDamping: 0.88,

  // Interaction & state machine timing
  mountRadius: 2.2,
  mountHeightDiff: 0.8,
  mountDuration: 0.28,
  dismountDuration: 0.22,
  dismountMaxSpeed: 1.5,
  exitOffsets: Object.freeze({
    left: Object.freeze([-0.85, 0]),
    right: Object.freeze([0.85, 0]),
    rear: Object.freeze([0, 1.25]),
  }),

  // Placement derivation relative to gate & road data (never hardcoded world coords)
  defaultGateDepthHalf: 2.60,
  gateClearanceM: 4.5,
  roadLateralOffsetM: 1.15,
  archClearanceMarginM: 0.47,
  minArchGapM: 2.5,
  parkAngleDeg: 15,
  minShuttleClearanceM: 4.0,

  // Seated hero & handlebar IK anchors (grips are Steering_Assembly-local)
  seatPocket: Object.freeze({ x: 0, y: 0.768, z: 0.220 }),
  gripLeftLocal: Object.freeze({ x: -0.2536, y: 0.1910, z: 0.0033 }),
  gripRightLocal: Object.freeze({ x: 0.2536, y: 0.1910, z: 0.0033 }),
  footLeft: Object.freeze({ x: -0.115, y: 0.271, z: -0.180 }),
  footRight: Object.freeze({ x: 0.115, y: 0.271, z: -0.180 }),
  seatLeanRad: MathUtils.degToRad(28),
  seatSteerYawFactor: 0.45,
  footIKBlend: 0.65,
});

/** Resolve suzuki_access_125.glb relative to Vite's BASE_URL (safe for subpath hosting). */
export function resolveScooterModelUrl(baseURL) {
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  return `${envBase.replace(/\/?$/, '/')}${SCOOTER_MODEL_RELATIVE_PATH}`;
}

function extractGatePillarStats(gateObstacles, gateConfig) {
  const pillars = [];
  let maxDepthHalf = 0;
  for (const obs of gateObstacles ?? []) {
    if (!obs || !/^gate-pillar-/i.test(String(obs.id ?? obs.name ?? ''))) continue;
    const [lx, lz] = worldToLocal(obs.x, obs.z, gateConfig.position, gateConfig.yaw);
    const hw = (obs.width ?? 0) * 0.5;
    const hd = (obs.depth ?? 0) * 0.5;
    pillars.push({ id: obs.id, minX: lx - hw, maxX: lx + hw, lz, hd });
    maxDepthHalf = Math.max(maxDepthHalf, Math.abs(lz) + hd);
  }
  pillars.sort((a, b) => a.minX - b.minX);
  return { pillars, maxDepthHalf };
}

function extractVehicularArchBands(pillars, minArchGapM = SCOOTER_CONFIG.minArchGapM) {
  const bands = [];
  for (let i = 1; i < pillars.length; i++) {
    const gapStart = pillars[i - 1].maxX;
    const gapEnd = pillars[i].minX;
    if (gapEnd - gapStart >= minArchGapM) {
      bands.push([gapStart, gapEnd]);
    }
  }
  return bands;
}

function findInwardGateRoad(mapData, gateConfig, inwardDir) {
  const gatePos = gateConfig.position;
  let best = null;
  for (const road of mapData?.roads ?? []) {
    if (!/^(service|unclassified|residential|tertiary|secondary)$/.test(road.kind ?? '')) continue;
    for (const path of road.paths ?? []) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1];
        const b = path[i];
        const da = Math.hypot(a[0] - gatePos.x, a[1] - gatePos.z);
        const db = Math.hypot(b[0] - gatePos.x, b[1] - gatePos.z);
        if (Math.min(da, db) > 8.0) continue;
        // Prefer segments originating near the gate and extending inward along inwardDir (-Z gate-local).
        const start = da <= db ? a : b;
        const end = da <= db ? b : a;
        const sx = end[0] - start[0];
        const sz = end[1] - start[1];
        const len = Math.hypot(sx, sz);
        if (len < 1.0) continue;
        const dotInward = (sx / len) * inwardDir.x + (sz / len) * inwardDir.z;
        if (dotInward <= 0.25) continue;
        const startDist = Math.min(da, db);
        const score = startDist - dotInward * 2.0;
        if (!best || score < best.score) {
          best = {
            id: road.id,
            width: Number.isFinite(road.width) ? road.width : 6.0,
            start,
            end,
            score,
          };
        }
      }
    }
  }
  return best;
}

function bandOverlaps(minX, maxX, band) {
  return maxX > band[0] && minX < band[1];
}

function distToAvoidVehicles(wx, wz, avoidVehicles) {
  let minD = Infinity;
  for (const v of avoidVehicles ?? []) {
    if (!v || v.isScooter) continue;
    const p = v.position ?? v;
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.z)) continue;
    minD = Math.min(minD, Math.hypot(wx - p.x, wz - p.z));
  }
  return minD;
}

/**
 * Derive parked scooter placement dynamically from Main Gate pose/obstacles,
 * active vehicular arch gaps, inward campus road geometry, and shuttle/van clearance.
 * Option A: parks beside the inward road on the left side, shifting outside the left
 * vehicular arch band when the literal roadHalfWidth+1.15m offset would clip an arch.
 */
export function deriveScooterPlacement({
  mapData = null,
  queries = null,
  gateConfig = MAIN_GATE_CONFIG,
  gateObstacles = [],
  avoidVehicles = [],
  cfg = SCOOTER_CONFIG,
} = {}) {
  const gatePos = gateConfig.position;
  const gateYaw = gateConfig.yaw ?? 0;
  // Gate-local -Z is inward toward campus; +X is right when facing inward.
  const inwardDir = { x: -Math.sin(gateYaw), y: 0, z: -Math.cos(gateYaw) };
  const rightDir = { x: Math.cos(gateYaw), y: 0, z: -Math.sin(gateYaw) };

  const { pillars, maxDepthHalf } = extractGatePillarStats(gateObstacles, gateConfig);
  const measuredGateDepthHalf = maxDepthHalf > 0 ? maxDepthHalf : cfg.defaultGateDepthHalf;
  // Use the conservative gate envelope depth so the spot clears both v4 (2.60m) and bongo (1.55m) profiles.
  const gateDepthHalf = Math.max(measuredGateDepthHalf, cfg.defaultGateDepthHalf);
  const inwardDist = gateDepthHalf + cfg.gateClearanceM; // 7.10 m for standard gate envelope
  const lz = -inwardDist;
  const archBands = extractVehicularArchBands(pillars, cfg.minArchGapM);

  const road = findInwardGateRoad(mapData, gateConfig, inwardDir);
  const roadHalfWidth = (road?.width ?? 6.0) * 0.5;
  let roadCx = 0;
  if (road) {
    const p0 = worldToLocal(road.start[0], road.start[1], gatePos, gateYaw);
    const p1 = worldToLocal(road.end[0], road.end[1], gatePos, gateYaw);
    const dz = p1[1] - p0[1];
    const t = Math.abs(dz) > 1e-6 ? MathUtils.clamp((lz - p0[1]) / dz, 0, 1) : 0;
    roadCx = p0[0] + t * (p1[0] - p0[0]);
  }

  const hx = cfg.halfWidth;
  const shiftOutsideArch = (rawLx, side) => {
    let lx = rawLx;
    for (const band of archBands) {
      if (bandOverlaps(lx - hx, lx + hx, band)) {
        lx = side < 0
          ? band[0] - hx - cfg.archClearanceMarginM
          : band[1] + hx + cfg.archClearanceMarginM;
      }
    }
    return lx;
  };

  // Evaluate left side first (Option A: clear of Shuttle 1 on the +X side of the road), then right side fallback.
  const candidates = [];
  for (const side of [-1, 1]) {
    const rawLx = roadCx + side * (roadHalfWidth + cfg.roadLateralOffsetM);
    const baseLx = shiftOutsideArch(rawLx, side);
    for (let step = 0; step < 8; step++) {
      const lx = baseLx + side * step * 0.5;
      // Angle 15 deg inward toward the road centerline.
      const parkYaw = gateYaw + side * MathUtils.degToRad(cfg.parkAngleDeg);
      const [wx, wz] = localToWorld(lx, lz, gatePos, gateYaw);
      candidates.push({ lx, lz, wx, wz, yaw: parkYaw, side });
    }
  }

  const isValid = (cand) => {
    if (archBands.some(band => bandOverlaps(cand.lx - hx, cand.lx + hx, band))) return false;
    if (queries) {
      if (!queries.rectangleClear({ x: cand.wx, z: cand.wz }, cand.yaw, cfg, 0.04)) return false;
      if (queries.onRoad(cand.wx, cand.wz)) return false;
    }
    if (distToAvoidVehicles(cand.wx, cand.wz, avoidVehicles) < cfg.minShuttleClearanceM) return false;
    return true;
  };

  const chosen = candidates.find(isValid) ?? candidates[0];
  const groundY = queries ? queries.groundHeight(chosen.wx, chosen.wz) : 0;
  const distNearestVehicle = distToAvoidVehicles(chosen.wx, chosen.wz, avoidVehicles);
  const lateralFromRoadEdge = Math.abs(chosen.lx - roadCx) - roadHalfWidth;

  return {
    x: chosen.wx,
    y: groundY,
    z: chosen.wz,
    yaw: chosen.yaw,
    derivation: {
      gatePos: { ...gatePos },
      inwardDir,
      rightDir,
      measuredGateDepthHalf,
      gateDepthHalf,
      inwardDist,
      lz,
      lx: chosen.lx,
      roadId: road?.id ?? null,
      roadHalfWidth,
      roadCx,
      archBands,
      chosenSide: chosen.side < 0 ? 'left' : 'right',
      lateralFromRoadEdge,
      distNearestVehicle,
    },
  };
}
