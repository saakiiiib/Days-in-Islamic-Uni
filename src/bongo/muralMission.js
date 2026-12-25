import * as THREE from 'three';
import { createMuralHero } from './muralHero.js';

// Grounded IU Kushtia mural coordinates (matching src/bongo/config.ts)
// Static zero-point-mural sits at (259.71, -59.81); Main Gate exterior spawn is (317.75, -68.66) (~58.7 m away).
export const MURAL_CENTER = Object.freeze({ x: 259.70, z: -59.81 });
export const MURAL_FRONT = Object.freeze({ x: 262.06, z: -59.94 });
export const MURAL_YAW = Math.PI / 2 + 0.057;
export const MURAL_PORTRAIT_W = 5.18;
export const MURAL_PORTRAIT_BASE_Y = 2.50;

export const TOOL_TABLE_POS = Object.freeze({
  x: 271.5,
  z: -66.8,
  faceX: 284,
  faceZ: -62,
  w: 2.0,
  d: 0.9,
  h: 0.86,
  interactRadius: 2.4,
});

export const TOOL_ORDER = Object.freeze(['hammer', 'breaker', 'spray']);
export const MURAL_PRELOAD_DIST = 52;
export const MURAL_WAKE_DIST = 42;
export const MURAL_SLEEP_DIST = 75;
export const SWING_COOLDOWN = 0.55;
export const SWING_REACH = 2.5;
export const HEAVY_SWING_CADENCE = 3;
export const NORMAL_SHATTER_PARAMS = Object.freeze({ radiusM: 0.72, forceScale: 1.45, baseDamage: 260 });
export const HEAVY_SHATTER_PARAMS = Object.freeze({ radiusM: 0.85, forceScale: 1.85, baseDamage: 340 });
export const BREAKER_TICK_SEC = 0.14;
export const BREAKER_SHATTER_PARAMS = Object.freeze({ radiusM: 0.48, forceScale: 1.15, baseDamage: 220 });
export const SPRAY_TICK_SEC = 0.055;
export const SPRAY_DECAL_CAP = 200;
export const SPRAY_REACH = 4.5;
export const SPRAY_RADIUS_PX = 20;
export const SPRAY_GROUND_DIAMETER_M = 0.42;
export const DEFAULT_SPRAY_COLOR = '#dc2626';
export const EXCAV_PITCH_MIN = -0.4;
export const EXCAV_PITCH_MAX = 1.0;
export const EXCAV_BOOM_ADJUST_RATE = 1.05;
export const EXCAVATOR_REACH = 8.5;
export const EXCAVATOR_BOARD_RADIUS = 5.0;
export const EXCAVATOR_ATTACK_ORDER = Object.freeze(['wall_smash', 'high_rip', 'scoop']);
export const EXCAVATOR_SHATTER_PARAMS = Object.freeze({ radiusM: 1.05, forceScale: 1.55, baseDamage: 320 });
export const EXCAVATOR_HIGH_RIP_SHATTER_PARAMS = Object.freeze({ radiusM: 1.25, forceScale: 1.75, baseDamage: 360 });
export const EXCAVATOR_START_POS = Object.freeze({
  x: 272.2,
  y: 0.015,
  z: -49.6,
  yaw: Math.atan2(MURAL_FRONT.x - 272.2, MURAL_FRONT.z - (-49.6)),
});
export const PHYSICS_STEP = 1 / 60;
export const PHYSICS_MAX_SUBSTEPS = 3;
export const WALL_OPENING_FRACTION = 0.30;
export const STATIC_MURAL_NAME = 'zero-point-mural';
export const STATIC_MURAL_ANCHOR_NAME = 'zero-point-mural-anchor';
export const STATIC_MURAL_PLACEMENT = Object.freeze({
  x: 259.71,
  z: -59.81,
  yaw: 1.515,
  halfW: 4.0,
  halfD: 2.0,
  maxY: 7.0,
});
export const HERO_HORIZONTAL_RADIUS = 0.36;

export const MURAL_PERF_PRESETS = Object.freeze({
  desktop: Object.freeze({
    name: 'desktop',
    maxActiveDynamicChunks: 180,
    dynamicChunkCastShadow: true,
    debrisPool: 110,
    dustPool: 180,
    sprayDecalCap: 200,
  }),
  phone: Object.freeze({
    name: 'phone',
    maxActiveDynamicChunks: 70,
    dynamicChunkCastShadow: false,
    debrisPool: 45,
    dustPool: 70,
    sprayDecalCap: 120,
  }),
});

const DEFAULT_MS_POS = Object.freeze({
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  y: 0,
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
  yaw: MURAL_YAW,
  portraitBaseY: MURAL_PORTRAIT_BASE_Y,
});

// Mural-local tier & portrait-wall bounds matching mural-structure.glb geometry.
const MURAL_TIER_PAD = 0.14;
const STEP_UP_TOLERANCE = 0.30;
const MURAL_TIERS = Object.freeze([
  Object.freeze({ y: 2.12, minX: -3.15, maxX: 3.15, minZ: -0.83, maxZ: 0.89 }),
  Object.freeze({ y: 1.52, minX: -4.46, maxX: 4.46, minZ: -1.56, maxZ: 1.82 }),
  Object.freeze({ y: 0.60, minX: -5.532, maxX: 5.532, minZ: -2.282, maxZ: 3.482 }),
  Object.freeze({ y: 0.40, minX: -5.982, maxX: 5.982, minZ: -2.632, maxZ: 3.932 }),
  Object.freeze({ y: 0.20, minX: -6.432, maxX: 6.432, minZ: -2.982, maxZ: 4.382 }),
]);
const WALL_LOCAL_MIN_X = -3.15;
const WALL_LOCAL_MAX_X = 3.15;
const WALL_LOCAL_MIN_Z = -0.83;
const WALL_LOCAL_MAX_Z = 0.89;
// Flanking monuments sitting on the 1.52 m plinth tier (matching mural-structure.glb COL_Mural_Stele_Left & COL_Mural_Pillar_Right).
const MURAL_SIDE_WALL_BOXES = Object.freeze([
  Object.freeze([-4.54, -3.12, -0.30, 0.38]),
  Object.freeze([3.22, 3.96, -0.36, 0.36]),
]);
const WALL_OPENING_HALF_W = MURAL_PORTRAIT_W * 0.5;
const WALL_BLOCK_MAX_Y = 10.6;
const MURAL_PORTRAIT_H = 7.92;
const EXCAV_FALLBACK_PEAK_T = 0.52;
const EXCAV_ATTACK_FALLBACK_DURATION = 1.6;
const TABLE_BLOCK_MAX_Y = 1.4;
const EXCAVATOR_BLOCK_MAX_Y = 3.2;
const EXCAVATOR_TRACK_HALF_W = 2.98 * 0.5;
const EXCAVATOR_TRACK_HALF_L = 4.45 * 0.5;
const DEFAULT_CAPSULE_RADIUS = 0.32;
const CENTER_NDC = new THREE.Vector2(0, 0);
const MAX_OVERHEAD_REACH_Y = 2.45;
const ELEVATION_PROBE_OFFSETS = Object.freeze([1.35, 1.75, 2.10, 2.45]);
const DAYS_PLAYER_NAMES = new Set(['Student', 'HujurStudent', 'NiqabStudent']);

function getGroundHeightLocal(lx, lz) {
  for (const tier of MURAL_TIERS) {
    if (
      lx >= tier.minX - MURAL_TIER_PAD &&
      lx <= tier.maxX + MURAL_TIER_PAD &&
      lz >= tier.minZ - MURAL_TIER_PAD &&
      lz <= tier.maxZ + MURAL_TIER_PAD
    ) {
      return tier.y;
    }
  }
  return 0.0;
}

/**
 * Dynamic imports keep @dimforge/rapier3d-compat (and its embedded WASM), all donor
 * .ts modules, becoPhysicsController, and muralHud.js out of the entry chunk so zero bytes load at spawn.
 */
async function defaultLoadDeps() {
  const [
    config,
    rapierWorld,
    becoPhysicsController,
    voronoiMural,
    debrisAndDust,
    groundSpray,
    soundEngine,
    glbModels,
    toolTable,
    muralHud,
  ] = await Promise.all([
    import('./config.ts'),
    import('./physics/rapierWorld.ts'),
    import('./physics/becoPhysicsController.ts'),
    import('./mural/voronoiMural.ts'),
    import('./effects/debrisAndDust.ts'),
    import('./effects/groundSpray.ts'),
    import('./audio/soundEngine.ts'),
    import('./world/glbModels.ts'),
    import('./world/toolTable.ts'),
    import('./muralHud.js'),
  ]);
  return {
    config,
    rapierWorld,
    becoPhysicsController,
    voronoiMural,
    debrisAndDust,
    groundSpray,
    soundEngine,
    glbModels,
    toolTable,
    muralHud,
  };
}

function clearGroupChildren(group) {
  while (group.children.length > 0) {
    group.remove(group.children[0]);
  }
}

function resolvePushOutOfBox(lx, lz, minX, maxX, minZ, maxZ) {
  if (lx <= minX || lx >= maxX || lz <= minZ || lz >= maxZ) return null;
  const pushNegX = minX - lx;
  const pushPosX = maxX - lx;
  const pushNegZ = minZ - lz;
  const pushPosZ = maxZ - lz;
  let dlx = pushNegX;
  let dlz = 0;
  let best = Math.abs(pushNegX);
  if (Math.abs(pushPosX) < best) { dlx = pushPosX; dlz = 0; best = Math.abs(pushPosX); }
  if (Math.abs(pushNegZ) < best) { dlx = 0; dlz = pushNegZ; best = Math.abs(pushNegZ); }
  if (Math.abs(pushPosZ) < best) { dlx = 0; dlz = pushPosZ; }
  return { dlx, dlz };
}

function applyPushToPlayer(player, dwx, dwz, hero) {
  if (player.capsule?.start) {
    player.capsule.start.x += dwx;
    player.capsule.start.z += dwz;
  }
  if (player.capsule?.end) {
    player.capsule.end.x += dwx;
    player.capsule.end.z += dwz;
  }
  player.position.x += dwx;
  player.position.z += dwz;
  if (player.group?.position) {
    player.group.position.x += dwx;
    player.group.position.z += dwz;
  }
  if (hero?.group?.visible) {
    hero.syncTransform(player);
  }
  if (player.velocity) {
    const len = Math.hypot(dwx, dwz);
    if (len > 1e-6) {
      const nx = dwx / len;
      const nz = dwz / len;
      const vn = player.velocity.x * nx + player.velocity.z * nz;
      if (vn < 0) {
        player.velocity.x -= vn * nx;
        player.velocity.z -= vn * nz;
      }
    }
  }
}

function setPlayerY(player, y, hero) {
  const r = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
  const h = player.config?.height ?? 1.75;
  player.position.y = y;
  if (player.capsule?.start) player.capsule.start.y = y + r;
  if (player.capsule?.end) player.capsule.end.y = y + h - r;
  if (player.group?.position) player.group.position.y = y;
  if (player.velocity && player.velocity.y < 0) player.velocity.y = 0;
  player.grounded = true;
  if (hero?.group?.visible) {
    hero.syncTransform(player);
  }
}

export function blockStaticMural(player) {
  const pos = player?.position;
  if (!pos || pos.y >= STATIC_MURAL_PLACEMENT.maxY) return false;
  const r = Math.max(player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS, HERO_HORIZONTAL_RADIUS);
  const c = Math.cos(STATIC_MURAL_PLACEMENT.yaw);
  const s = Math.sin(STATIC_MURAL_PLACEMENT.yaw);
  const dx = pos.x - STATIC_MURAL_PLACEMENT.x;
  const dz = pos.z - STATIC_MURAL_PLACEMENT.z;
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  const push = resolvePushOutOfBox(
    lx,
    lz,
    -STATIC_MURAL_PLACEMENT.halfW - r,
    STATIC_MURAL_PLACEMENT.halfW + r,
    -STATIC_MURAL_PLACEMENT.halfD - r,
    STATIC_MURAL_PLACEMENT.halfD + r
  );
  if (!push) return false;
  const dwx = push.dlx * c + push.dlz * s;
  const dwz = -push.dlx * s + push.dlz * c;
  applyPushToPlayer(player, dwx, dwz, null);
  return true;
}

/**
 * Lazy-loaded breakable IU Zero-Point mural mission zone (Phase 4: playable Beco excavator,
 * tool table pickup, hammer, breaker, spray can, and dynamic mission HUD).
 * Days-in-Islamic-Uni keeps owning campus traffic, pedestrians, and TravelCamera — no Rapier
 * player rigid body is ever created, and simulation.setSuspended() is NEVER called here.
 */
export function createMuralMission({
  scene,
  camera,
  simulation,
  loadDeps = defaultLoadDeps,
  retryCooldownSec = 2.0,
  hudParent = null,
  touch = false,
  perfPreset = null,
  onToast = null,
  onExcavatorChange = null,
  sprayColor = DEFAULT_SPRAY_COLOR,
} = {}) {
  const requestedPreset = perfPreset ?? (touch ? 'phone' : 'desktop');
  const perfPresetName = Object.prototype.hasOwnProperty.call(MURAL_PERF_PRESETS, requestedPreset)
    ? requestedPreset
    : touch
      ? 'phone'
      : 'desktop';
  const activePerfPreset = MURAL_PERF_PRESETS[perfPresetName];

  const muralGroup = new THREE.Group();
  muralGroup.name = 'breakable-iu-mural-mission';
  muralGroup.visible = false;

  const raycaster = new THREE.Raycaster();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const tmpForward = new THREE.Vector3();
  const tmpOrigin = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpImpactPos = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3(0, 0, 1);
  const tmpHitNorm = new THREE.Vector3();
  const tmpNormalMatrix = new THREE.Matrix3();
  const tmpExcavCamPos = new THREE.Vector3();
  const tmpExcavLookAt = new THREE.Vector3();
  const excavSmoothedCamPos = new THREE.Vector3();
  const excavSmoothedLookAt = new THREE.Vector3();

  let status = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
  let loaded = false;
  let awake = false;
  let suspended = false;
  let mountedOnce = false;
  let elapsedTime = 0;
  let failedAt = -Infinity;
  let swingCooldown = 0;
  let breakerCooldown = 0;
  let sprayCooldown = 0;
  let swingCount = 0;
  let physicsAccum = 0;
  let loadPromise = null;
  let playerHiddenByHero = false;
  let lastPlayerGroup = null;

  let unlocked = false;
  let activeTool = 'none'; // 'none' | 'hammer' | 'breaker' | 'spray'
  let usingTool = false;

  let drivingExcavator = false;
  let excavPitchMin = EXCAV_PITCH_MIN;
  let excavPitchMax = EXCAV_PITCH_MAX;
  let excavAimYaw = EXCAVATOR_START_POS.yaw;
  let excavAimPitch = 0.08;
  let excavBoomAdjust = 0;
  let excavPendingAttack = null;
  let excavImpactSeq = 0;
  let excavAttackIdx = 0;
  let excavCamInitialized = false;
  const excavDriveInput = { throttle: 0, steer: 0 };

  let msPos = { ...DEFAULT_MS_POS };
  let msCos = Math.cos(msPos.yaw);
  let msSin = Math.sin(msPos.yaw);
  let muralCenter = { ...MURAL_CENTER };
  let muralFront = { ...MURAL_FRONT };

  let tablePos = {
    ...TOOL_TABLE_POS,
    yaw: Math.atan2(TOOL_TABLE_POS.faceX - TOOL_TABLE_POS.x, TOOL_TABLE_POS.faceZ - TOOL_TABLE_POS.z),
  };
  let tableCos = Math.cos(tablePos.yaw);
  let tableSin = Math.sin(tablePos.yaw);

  let physics = null;
  let beco = null;
  let mural = null;
  let vfx = null;
  let groundSpray = null;
  let sound = null;
  let hero = null;
  let toolTable = null;
  let sprayableMeshes = [];
  const externalSprayableMeshes = new Set();
  let hud = null;

  function syncPlacement(deps) {
    const cfgMural = deps?.config?.MURAL;
    if (cfgMural) {
      muralCenter = { x: cfgMural.centerX, z: cfgMural.centerZ };
      muralFront = { x: cfgMural.frontX, z: cfgMural.frontZ };
    }
    const placement = deps?.glbModels?.WORLD_PLACEMENTS?.muralStructure;
    if (placement) {
      msPos = {
        x: placement.x,
        y: placement.y ?? 0,
        z: placement.z,
        yaw: placement.yaw,
        portraitBaseY: placement.portraitBaseY ?? MURAL_PORTRAIT_BASE_Y,
      };
    } else if (cfgMural) {
      msPos = {
        x: cfgMural.frontX - 0.21 * Math.sin(cfgMural.yaw),
        y: 0,
        z: cfgMural.frontZ - 0.21 * Math.cos(cfgMural.yaw),
        yaw: cfgMural.yaw,
        portraitBaseY: MURAL_PORTRAIT_BASE_Y,
      };
    }
    msCos = Math.cos(msPos.yaw);
    msSin = Math.sin(msPos.yaw);

    const cfgTable = deps?.config?.TOOL_TABLE;
    if (cfgTable) {
      tablePos = {
        x: cfgTable.x,
        z: cfgTable.z,
        faceX: cfgTable.faceX,
        faceZ: cfgTable.faceZ,
        w: cfgTable.w ?? TOOL_TABLE_POS.w,
        d: cfgTable.d ?? TOOL_TABLE_POS.d,
        h: cfgTable.h ?? TOOL_TABLE_POS.h,
        interactRadius: cfgTable.interactRadius ?? TOOL_TABLE_POS.interactRadius,
        yaw: Math.atan2(cfgTable.faceX - cfgTable.x, cfgTable.faceZ - cfgTable.z),
      };
      tableCos = Math.cos(tablePos.yaw);
      tableSin = Math.sin(tablePos.yaw);
    }

    if (Number.isFinite(deps?.config?.EXCAV_PITCH_MIN)) {
      excavPitchMin = deps.config.EXCAV_PITCH_MIN;
    }
    if (Number.isFinite(deps?.config?.EXCAV_PITCH_MAX)) {
      excavPitchMax = deps.config.EXCAV_PITCH_MAX;
    }
  }

  function worldToLocal(wx, wz, originX, originZ, c, s) {
    const dx = wx - originX;
    const dz = wz - originZ;
    return {
      lx: dx * c - dz * s,
      lz: dx * s + dz * c,
    };
  }

  function localDeltaToWorld(dlx, dlz, c, s) {
    return {
      dwx: dlx * c + dlz * s,
      dwz: -dlx * s + dlz * c,
    };
  }

  function getGroundHeightAt(wx, wz) {
    const { lx, lz } = worldToLocal(wx, wz, msPos.x, msPos.z, msCos, msSin);
    return getGroundHeightLocal(lx, lz);
  }

  function getPlayerPos() {
    return simulation?.entity?.position ?? simulation?.player?.position ?? null;
  }

  function getPlayerDistance() {
    const pos = getPlayerPos();
    if (!pos) return Infinity;
    return Math.hypot(pos.x - muralCenter.x, pos.z - muralCenter.z);
  }

  function getToolTableDistance() {
    const pos = getPlayerPos();
    if (!pos) return Infinity;
    const tx = toolTable?.x ?? tablePos.x;
    const tz = toolTable?.z ?? tablePos.z;
    return Math.hypot(pos.x - tx, pos.z - tz);
  }

  function isNearToolTable() {
    return getToolTableDistance() <= tablePos.interactRadius;
  }

  function getExcavatorDistance() {
    const pos = getPlayerPos();
    const ep = beco?.root?.position;
    if (!pos || !ep) return Infinity;
    return Math.hypot(pos.x - ep.x, pos.z - ep.z);
  }

  function isNearExcavator() {
    return Boolean(beco && !drivingExcavator && getExcavatorDistance() <= EXCAVATOR_BOARD_RADIUS);
  }

  function resetExcavDriveInput() {
    excavDriveInput.throttle = 0;
    excavDriveInput.steer = 0;
  }

  function setStaticMuralVisible(visible) {
    const staticMural = scene?.getObjectByName?.(STATIC_MURAL_NAME);
    if (staticMural) staticMural.visible = visible;
    const staticAnchor = scene?.getObjectByName?.(STATIC_MURAL_ANCHOR_NAME);
    if (staticAnchor) staticAnchor.visible = visible;
  }

  function getIntactFraction() {
    if (!mural || !(mural.total > 0)) return 1;
    return Math.max(0, Math.min(1, mural.intactCount / mural.total));
  }

  function syncHud() {
    if (!hud) return;
    const driving = Boolean(simulation?.session?.driving);
    const visible = Boolean(loaded && awake && !driving && !suspended);
    const boomRad = beco?.hydraulics?.boomLift ?? 0.12;
    hud.sync({
      visible,
      intactPercent: Math.round(getIntactFraction() * 100),
      unlocked,
      activeTool,
      nearTable: Boolean(toolTable && !unlocked && !drivingExcavator && isNearToolTable()),
      nearExcavator: isNearExcavator(),
      inExcavator: drivingExcavator,
      boomDeg: Math.round(THREE.MathUtils.radToDeg(boomRad)),
      highRipReady: Boolean(drivingExcavator && excavAimPitch > 0.55),
    });
  }

  function updateExcavatorCamera(dt, snap = false) {
    if (!camera || !beco?.root?.position) return false;
    const bp = beco.root.position;
    const backDist = 12.2;
    const clampedPitch = THREE.MathUtils.clamp(excavAimPitch, excavPitchMin, excavPitchMax);
    const backX = bp.x - Math.sin(excavAimYaw) * backDist;
    const backZ = bp.z - Math.cos(excavAimYaw) * backDist;
    const camY = Math.max(3.2, (bp.y ?? 0) + 6.2 - Math.sin(Math.min(excavPitchMax, clampedPitch)) * 2.2);
    const lookY = Math.max(2.5, (bp.y ?? 0) + 4.4 + clampedPitch * 5.2);

    tmpExcavCamPos.set(backX, camY, backZ);
    tmpExcavLookAt.set(
      bp.x + Math.sin(excavAimYaw) * 9.5,
      lookY,
      bp.z + Math.cos(excavAimYaw) * 9.5
    );

    if (!excavCamInitialized || snap) {
      excavSmoothedCamPos.copy(tmpExcavCamPos);
      excavSmoothedLookAt.copy(tmpExcavLookAt);
      excavCamInitialized = true;
    } else {
      const camAlpha = 1 - Math.exp(-9 * Math.max(0, dt));
      excavSmoothedCamPos.lerp(tmpExcavCamPos, camAlpha);
      excavSmoothedLookAt.lerp(tmpExcavLookAt, camAlpha);
    }

    camera.position?.copy?.(excavSmoothedCamPos);
    if (beco.shakeOffset) camera.position?.add?.(beco.shakeOffset);
    camera.lookAt?.(excavSmoothedLookAt);
    camera.updateMatrixWorld?.(true);
    return true;
  }

  function syncSeatedPlayer() {
    if (!drivingExcavator || !beco?.root?.position) return false;
    const player = simulation?.player;
    if (!player?.position) return false;
    const bp = beco.root.position;
    const bx = bp.x;
    const by = bp.y ?? 0;
    const bz = bp.z;
    const radius = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
    const height = player.config?.height ?? 1.75;

    player.position.set(bx, by, bz);
    player.velocity?.set?.(0, 0, 0);
    player.speed = 0;
    player.grounded = true;
    player.yaw = beco.yaw ?? player.yaw;
    if (player.capsule?.start) player.capsule.start.set(bx, by + radius, bz);
    if (player.capsule?.end) player.capsule.end.set(bx, by + height - radius, bz);
    if (player.group?.position) player.group.position.set(bx, by, bz);
    if (player.group) player.group.visible = false;
    if (hero?.group) hero.setVisible(false);
    return true;
  }

  function triggerExcavatorSmash(kindOverride = null) {
    if (!loaded || !awake || suspended || !mural) return false;
    if (simulation?.session?.driving || !drivingExcavator || !beco) return false;

    const kind =
      kindOverride && EXCAVATOR_ATTACK_ORDER.includes(kindOverride)
        ? kindOverride
        : excavAimPitch > 0.55
          ? 'high_rip'
          : EXCAVATOR_ATTACK_ORDER[excavAttackIdx % EXCAVATOR_ATTACK_ORDER.length];
    const prevImpactSeq = excavImpactSeq;
    if (!beco.triggerAttack?.(kind)) return false;
    if (!kindOverride && excavAimPitch <= 0.55) excavAttackIdx++;
    const duration =
      Number.isFinite(beco.attack?.duration) && beco.attack.duration > 0
        ? beco.attack.duration
        : EXCAV_ATTACK_FALLBACK_DURATION;
    excavPendingAttack = {
      type: kind,
      elapsed: 0,
      duration,
      hitFired: excavImpactSeq !== prevImpactSeq,
    };

    void sound?.unlockAndPreload?.();
    sound?.playHammerHit?.(1.2);
    return true;
  }

  function setExcavatorBoomInput(dir) {
    if (!loaded || !awake || suspended || !drivingExcavator || !beco) {
      excavBoomAdjust = 0;
      return false;
    }
    excavBoomAdjust = Number.isFinite(dir) ? Math.sign(dir) : 0;
    return true;
  }

  function applyExcavatorLook(look = {}) {
    if (!loaded || !awake || suspended || !drivingExcavator || !beco) return false;
    const dx = Number.isFinite(look.dx) ? look.dx : 0;
    const dy = Number.isFinite(look.dy) ? look.dy : 0;
    const yawScale = touch ? 0.0038 : 0.0032;
    const pitchScale = touch ? 0.0052 : 0.003;
    excavAimYaw -= dx * yawScale;
    excavAimPitch = THREE.MathUtils.clamp(excavAimPitch - dy * pitchScale, excavPitchMin, excavPitchMax);
    return true;
  }

  function setExcavatorControls(controls = {}) {
    if (!loaded || !awake || suspended || !drivingExcavator || !beco) {
      resetExcavDriveInput();
      return false;
    }
    const keyThrottle = Number(Boolean(controls.forward)) - Number(Boolean(controls.back));
    const keySteer = Number(Boolean(controls.right)) - Number(Boolean(controls.left));
    const analogThrottle = Number.isFinite(controls.moveZ) ? -controls.moveZ : 0;
    const analogSteer = Number.isFinite(controls.moveX) ? controls.moveX : 0;
    excavDriveInput.throttle = THREE.MathUtils.clamp(
      Math.abs(keyThrottle) > 0 ? keyThrottle : analogThrottle,
      -1,
      1
    );
    excavDriveInput.steer = THREE.MathUtils.clamp(
      Math.abs(keySteer) > 0 ? keySteer : analogSteer,
      -1,
      1
    );
    if (controls.jump) {
      triggerExcavatorSmash();
    }
    return true;
  }

  function setUsing(active) {
    const wantUse = Boolean(active);
    if (!wantUse) {
      usingTool = false;
      hero?.setUsingTool?.(false);
      return false;
    }
    if (!loaded || !awake || suspended || !mural) return false;
    if (simulation?.session?.driving) return false;
    if (drivingExcavator) {
      return triggerExcavatorSmash();
    }
    if (!unlocked) return false;

    if (activeTool === 'hammer') {
      return swing();
    }
    if (activeTool === 'breaker') {
      usingTool = true;
      hero?.setUsingTool?.(true);
      if (breakerCooldown <= 0) {
        fireBreakerPulse();
        breakerCooldown = BREAKER_TICK_SEC;
      }
      return true;
    }
    if (activeTool === 'spray') {
      usingTool = true;
      hero?.setUsingTool?.(true);
      if (sprayCooldown <= 0) {
        fireSprayPulse();
        sprayCooldown = SPRAY_TICK_SEC;
      }
      return true;
    }
    return false;
  }

  function setSuspended(flag) {
    suspended = Boolean(flag);
    // Guard: ONLY gates mural HUD/input — NEVER calls simulation.setSuspended().
    if (suspended) {
      setUsing(false);
      excavBoomAdjust = 0;
      resetExcavDriveInput();
    }
    syncHud();
  }

  function hideOrphanedPlayerGroups(activePlayerGroup) {
    if (lastPlayerGroup && lastPlayerGroup !== activePlayerGroup) {
      lastPlayerGroup.visible = false;
      if (lastPlayerGroup.parent && scene?.remove && lastPlayerGroup.parent === scene) {
        scene.remove(lastPlayerGroup);
      } else {
        lastPlayerGroup.removeFromParent?.();
      }
    }
    if (Array.isArray(scene?.children)) {
      for (const child of scene.children) {
        if (!child || child === activePlayerGroup || child === hero?.group) continue;
        if (DAYS_PLAYER_NAMES.has(child.name)) {
          child.visible = false;
        }
      }
    }
  }

  function syncHeroVisibility() {
    const playerGroup = simulation?.player?.group ?? null;
    const drivingVan = Boolean(simulation?.session?.driving);
    if (drivingExcavator) {
      if (hero && (hero.group.visible || hero.isSwinging || hero.isUsingTool)) {
        hero.setVisible(false);
      }
      if (usingTool) usingTool = false;
      if (playerGroup) playerGroup.visible = false;
      hideOrphanedPlayerGroups(playerGroup);
      playerHiddenByHero = true;
      lastPlayerGroup = playerGroup;
      return;
    }

    const wantHero = Boolean(hero && loaded && awake && !drivingVan);
    if (wantHero) {
      if (!hero.group.visible) {
        hero.setVisible(true);
        hero.syncTransform(simulation?.player);
      }
      if (playerGroup) {
        playerGroup.visible = false;
        playerHiddenByHero = true;
      }
      hideOrphanedPlayerGroups(playerGroup);
    } else {
      if (hero && (hero.group.visible || hero.isSwinging || hero.isUsingTool)) {
        hero.setVisible(false);
      }
      if (usingTool) {
        usingTool = false;
      }
      if (playerHiddenByHero) {
        if (playerGroup) playerGroup.visible = true;
        playerHiddenByHero = false;
      }
    }
    lastPlayerGroup = playerGroup;
  }

  function boardExcavator() {
    if (!loaded || !awake || suspended || simulation?.session?.driving) return false;
    if (!beco || drivingExcavator) return false;

    setUsing(false);
    hero?.cancelSwing?.();
    drivingExcavator = true;
    beco.active = true;
    excavBoomAdjust = 0;
    excavPendingAttack = null;
    resetExcavDriveInput();
    excavAimYaw = (beco.yaw ?? 0) + (beco.hydraulics?.turretYaw ?? 0);
    excavAimPitch = THREE.MathUtils.clamp(excavAimPitch, excavPitchMin, excavPitchMax);
    syncSeatedPlayer();
    syncHeroVisibility();
    updateExcavatorCamera(0, true);
    void sound?.unlockAndPreload?.();
    onToast?.('Excavator ready! WASD Drive · Mouse Aim · Space/Click SMASH · E Exit', 4200);
    syncHud();
    onExcavatorChange?.(true, { notify: true });
    return true;
  }

  function exitExcavator({ teleportToExit = true, notify = true } = {}) {
    if (!drivingExcavator) return false;
    drivingExcavator = false;
    if (beco) beco.active = false;
    excavBoomAdjust = 0;
    excavPendingAttack = null;
    resetExcavDriveInput();
    excavCamInitialized = false;

    const player = simulation?.player;
    if (teleportToExit && player?.position && beco) {
      const yaw = beco.yaw ?? 0;
      const bx = beco.root?.position?.x ?? EXCAVATOR_START_POS.x;
      const bz = beco.root?.position?.z ?? EXCAVATOR_START_POS.z;
      let exit = beco.getExitSpot?.() ?? {
        x: bx + Math.cos(yaw) * 3.1,
        z: bz - Math.sin(yaw) * 3.1,
      };
      if (typeof player.horizontalAllowed === 'function' && !player.horizontalAllowed(exit.x, exit.z)) {
        const alt = {
          x: bx - Math.cos(yaw) * 3.1,
          z: bz + Math.sin(yaw) * 3.1,
        };
        if (player.horizontalAllowed(alt.x, alt.z)) exit = alt;
      }
      const groundY = getGroundHeightAt(exit.x, exit.z);
      const radius = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
      const height = player.config?.height ?? 1.75;
      player.position.set(exit.x, groundY, exit.z);
      player.velocity?.set?.(0, 0, 0);
      player.speed = 0;
      player.grounded = true;
      if (player.capsule?.start) player.capsule.start.set(exit.x, groundY + radius, exit.z);
      if (player.capsule?.end) player.capsule.end.set(exit.x, groundY + height - radius, exit.z);
      if (player.group?.position) player.group.position.set(exit.x, groundY, exit.z);
      if (awake) block(player);
    }

    syncHeroVisibility();
    syncHud();
    onExcavatorChange?.(false, { notify: Boolean(notify) });
    return true;
  }

  function cleanupFailedLoad() {
    try { physics?.clearAllChunks?.(); } catch { /* ignore teardown error */ }
    try { physics?.disposeMuralWallGrid?.(); } catch { /* ignore teardown error */ }
    try { hud?.dispose?.(); } catch { /* ignore teardown error */ }
    clearGroupChildren(muralGroup);
    if (muralGroup.parent && scene?.remove) {
      scene.remove(muralGroup);
    }
    muralGroup.visible = false;
    if (hero) {
      hero.setVisible(false);
      if (hero.group.parent && scene?.remove) scene.remove(hero.group);
      hero = null;
    }
    if (playerHiddenByHero) {
      if (simulation?.player?.group) simulation.player.group.visible = true;
      playerHiddenByHero = false;
    }
    lastPlayerGroup = null;
    physics = null;
    beco = null;
    mural = null;
    vfx = null;
    groundSpray = null;
    sound = null;
    toolTable = null;
    sprayableMeshes = [];
    hud = null;
    loaded = false;
    awake = false;
    mountedOnce = false;
    unlocked = false;
    activeTool = 'none';
    usingTool = false;
    drivingExcavator = false;
    excavBoomAdjust = 0;
    excavPendingAttack = null;
    excavAttackIdx = 0;
    excavCamInitialized = false;
    resetExcavDriveInput();
    physicsAccum = 0;
    swingCount = 0;
    breakerCooldown = 0;
    sprayCooldown = 0;
    setStaticMuralVisible(true);
  }

  function resolveWakeOverlap(player) {
    const pos = player?.position;
    if (!loaded || !awake || !pos || simulation?.session?.driving || drivingExcavator) return false;
    if (pos.y >= WALL_BLOCK_MAX_Y) return false;
    const r = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
    const wallR = Math.max(r, hero ? HERO_HORIZONTAL_RADIUS : 0);
    const openingAllowed = getIntactFraction() < WALL_OPENING_FRACTION;
    let { lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin);
    let moved = false;
    // Push clear of solid plinth/wall/side monuments only when strictly inside their footprint
    // so players standing safely on the outer steps (outside 1.82) are not lifted or flung off.
    const solidBoxes = [];
    if (pos.y < 1.52 - STEP_UP_TOLERANCE && lx > -4.46 && lx < 4.46 && lz > -1.56 && lz < 1.82) {
      solidBoxes.push([-4.46 - wallR, 4.46 + wallR, -1.56 - wallR, 1.82 + wallR]);
    }
    const checkStrictWall = (minX, maxX, minZ, maxZ) => {
      if (lx > minX && lx < maxX && lz > minZ && lz < maxZ) {
        solidBoxes.push([minX - wallR, maxX + wallR, minZ - wallR, maxZ + wallR]);
      }
    };
    if (openingAllowed) {
      checkStrictWall(WALL_LOCAL_MIN_X, -WALL_OPENING_HALF_W, WALL_LOCAL_MIN_Z, WALL_LOCAL_MAX_Z);
      checkStrictWall(WALL_OPENING_HALF_W, WALL_LOCAL_MAX_X, WALL_LOCAL_MIN_Z, WALL_LOCAL_MAX_Z);
    } else {
      checkStrictWall(WALL_LOCAL_MIN_X, WALL_LOCAL_MAX_X, WALL_LOCAL_MIN_Z, WALL_LOCAL_MAX_Z);
    }
    for (const [minX, maxX, minZ, maxZ] of MURAL_SIDE_WALL_BOXES) {
      checkStrictWall(minX, maxX, minZ, maxZ);
    }
    for (const [minX, maxX, minZ, maxZ] of solidBoxes) {
      const push = resolvePushOutOfBox(lx, lz, minX, maxX, minZ, maxZ);
      if (push) {
        const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, msCos, msSin);
        applyPushToPlayer(player, dwx, dwz, hero);
        moved = true;
        ({ lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin));
      }
    }
    if (moved) {
      const groundY = getGroundHeightLocal(lx, lz);
      if (pos.y < groundY) {
        setPlayerY(player, groundY, hero);
      }
    }
    return moved;
  }

  function wake() {
    if (!loaded || awake) return;
    awake = true;
    mountedOnce = true;
    muralGroup.visible = true;
    mural?.setVisible?.(true);
    setStaticMuralVisible(false);
    // Push player clear of solid plinth/wall immediately if they reached the mural before async load finished.
    resolveWakeOverlap(simulation?.player);
    syncHeroVisibility();
    syncHud();
  }

  function sleep() {
    if (!awake) return;
    if (drivingExcavator) {
      exitExcavator({ teleportToExit: true, notify: true });
    }
    awake = false;
    physicsAccum = 0;
    excavBoomAdjust = 0;
    excavPendingAttack = null;
    setUsing(false);
    // Keep muralGroup.visible = true so the breakable mural (and its broken state)
    // stays visible from afar; pause Rapier stepping/updates, hide HUD, restore campus player.
    syncHeroVisibility();
    syncHud();
  }

  function tryInteract() {
    if (!loaded || !awake || suspended) return false;
    if (simulation?.session?.driving) return false;

    // Strict E priority:
    // 1. Exit excavator if currently seated.
    if (drivingExcavator) {
      return exitExcavator({ teleportToExit: true, notify: true });
    }
    // 2. Board excavator within 5.0 m on foot (beats nearby vans/shuttles & tool table).
    if (isNearExcavator()) {
      return boardExcavator();
    }
    // 3. Fall through to tool-table pickup (<= 2.4 m) while locked.
    if (unlocked || !toolTable) return false;
    if (!isNearToolTable()) return false;

    unlocked = true;
    for (const kind of TOOL_ORDER) {
      toolTable.setTaken?.(kind, true);
    }
    activeTool = 'hammer';
    hero?.setActiveTool?.('hammer');
    void sound?.unlockAndPreload?.();
    sound?.playRubbleImpact?.(120);
    onToast?.('Tools unlocked! [1] Hammer · [2] Breaker · [3] Spray', 4000);
    syncHud();
    return true;
  }

  function selectTool(tool) {
    if (!loaded || !awake || suspended) return false;
    if (simulation?.session?.driving || drivingExcavator) return false;
    if (!unlocked) return false;
    if (!TOOL_ORDER.includes(tool)) return false;

    setUsing(false);
    breakerCooldown = 0;
    sprayCooldown = 0;
    activeTool = tool;
    hero?.setActiveTool?.(tool);
    syncHud();
    return true;
  }

  function cycleTool() {
    if (!unlocked || drivingExcavator) return false;
    const idx = TOOL_ORDER.indexOf(activeTool);
    const next = TOOL_ORDER[(idx + 1) % TOOL_ORDER.length];
    return selectTool(next);
  }

  function applyExcavatorImpact(ev) {
    if (!mural) return false;
    excavImpactSeq++;
    if (excavPendingAttack) excavPendingAttack.hitFired = true;
    const attackType = ev?.attackType ?? '';
    const isHighRip = attackType === 'high_rip' || /HighReach/i.test(attackType);
    const params = isHighRip ? EXCAVATOR_HIGH_RIP_SHATTER_PARAMS : EXCAVATOR_SHATTER_PARAMS;
    const point =
      ev?.point ??
      beco?.getBucketTipWorldPos?.(tmpImpactPos) ??
      tmpImpactPos.set(muralFront.x, 3.2, muralFront.z);

    const res = mural.shatterAt(point, params.radiusM, params.forceScale, params.baseDamage) ?? {
      broken: 0,
      collapsed: 0,
      cracked: 0,
      impactPositions: [],
    };
    const totalLost = (res.broken ?? 0) + (res.collapsed ?? 0);
    const outNormal = mural.getOutNormal ? mural.getOutNormal() : tmpNormal;
    vfx?.spawnShatterBurst?.(point, outNormal, totalLost > 0 ? 2.4 : 1.1);
    sound?.playConcreteBreak?.(Math.max(8, totalLost));
    sound?.playRubbleImpact?.(460 + totalLost * 25);
    syncHud();
    return true;
  }

  function tryExcavatorFallbackHit(attackType) {
    if (!mural?.raycastIntactBlock || !beco?.root?.position) return false;
    const bp = beco.root.position;
    const distToMural = Math.min(
      Math.hypot(bp.x - muralFront.x, bp.z - muralFront.z),
      Math.hypot(bp.x - muralCenter.x, bp.z - muralCenter.z)
    );
    if (distToMural > EXCAVATOR_REACH) return false;

    const by = bp.y ?? 0;
    const sinYaw = Math.sin(excavAimYaw);
    const cosYaw = Math.cos(excavAimYaw);
    const cosPitch = Math.cos(excavAimPitch);
    const maxDist = EXCAVATOR_REACH + 2.0;

    tmpOrigin.set(bp.x, by + 2.4, bp.z);
    tmpDir.set(sinYaw * cosPitch, Math.sin(excavAimPitch), cosYaw * cosPitch).normalize();
    raycaster.set(tmpOrigin, tmpDir);
    let hit = mural.raycastIntactBlock(raycaster, maxDist);

    if (!hit) {
      const span = Math.max(1e-4, excavPitchMax - excavPitchMin);
      const u = THREE.MathUtils.clamp((excavAimPitch - excavPitchMin) / span, 0, 1);
      const minTargetY = Math.max(1.2, msPos.portraitBaseY - 0.4);
      const targetY = THREE.MathUtils.lerp(minTargetY, msPos.portraitBaseY + MURAL_PORTRAIT_H, u);
      tmpOrigin.set(bp.x, targetY, bp.z);
      tmpDir.set(sinYaw, 0, cosYaw);
      raycaster.set(tmpOrigin, tmpDir);
      hit = mural.raycastIntactBlock(raycaster, maxDist);
    }

    if (!hit?.point) return false;
    const hitHorizDist = Math.hypot(hit.point.x - bp.x, hit.point.z - bp.z);
    if (hitHorizDist > EXCAVATOR_REACH + 1.5) return false;
    return applyExcavatorImpact({ attackType, point: hit.point });
  }

  async function performLoad() {
    status = 'loading';
    try {
      const deps = await loadDeps();
      if (!deps?.rapierWorld || !deps?.voronoiMural || !deps?.glbModels) {
        throw new Error('Incomplete mural dependency modules');
      }
      syncPlacement(deps);

      const {
        rapierWorld,
        becoPhysicsController: becoPhysicsMod,
        voronoiMural,
        debrisAndDust,
        groundSpray: groundSprayMod,
        soundEngine,
        glbModels,
        toolTable: toolTableMod,
        muralHud: muralHudMod,
      } = deps;

      const safeCall = (fn) =>
        typeof fn === 'function' ? Promise.resolve().then(fn).catch(() => null) : Promise.resolve(null);

      const loadHammerGlb = () =>
        typeof glbModels.loadSledgehammerGltf === 'function'
          ? safeCall(() => glbModels.loadSledgehammerGltf())
          : safeCall(() => glbModels.loadToolGltf?.('hammer'));
      const loadBreakerGlb = () =>
        typeof glbModels.loadConcreteBreakerGltf === 'function'
          ? safeCall(() => glbModels.loadConcreteBreakerGltf())
          : safeCall(() => glbModels.loadToolGltf?.('breaker'));
      const loadSprayGlb = () =>
        typeof glbModels.loadSprayCanGltf === 'function'
          ? safeCall(() => glbModels.loadSprayCanGltf())
          : safeCall(() => glbModels.loadToolGltf?.('spray'));

      const [
        structureGlb,
        muralGltf,
        shardsManifest,
        seamTex,
        subChunksGltf,
        heroGltf,
        hammerGltf,
        breakerGltf,
        sprayGltf,
        loadedTable,
        excavatorGltf,
      ] = await Promise.all([
        glbModels.loadMuralStructureGlb?.(),
        glbModels.loadMuralFracturedGltf?.(),
        glbModels.loadJsonSafe?.('assets/models/mural-shards.json'),
        glbModels.loadTextureSafe?.('assets/models/mural-seam-cracks.png'),
        safeCall(() => glbModels.loadRubbleSubChunksGltf?.()),
        safeCall(() => glbModels.loadStudentHeroGltf?.()),
        loadHammerGlb(),
        loadBreakerGlb(),
        loadSprayGlb(),
        safeCall(() => toolTableMod?.createToolTable?.()),
        safeCall(() => glbModels.loadExcavatorGltf?.()),
      ]);

      if (!structureGlb || !muralGltf || !shardsManifest || !seamTex) {
        throw new Error('One or more required mural assets returned null');
      }

      physics = new rapierWorld.RapierPhysicsWorld();
      await physics.init(undefined, []);
      physics.clearProceduralMonumentColliders?.();
      physics.clearProceduralGateColliders?.();
      for (const c of structureGlb.colliders ?? []) {
        physics.addFixedBoxCollider?.(
          c.center,
          c.halfExtents,
          c.yaw,
          0.78,
          0.16,
          c.isLowStep ? rapierWorld.LOW_STEPS_GROUPS : rapierWorld.WORLD_GROUPS
        );
      }
      physics.addExcavatorStairRamp?.(msPos, msPos.yaw);

      sound = soundEngine?.SoundEngine ? new soundEngine.SoundEngine() : null;
      if (structureGlb.root) muralGroup.add(structureGlb.root);
      sprayableMeshes = Array.isArray(structureGlb.sprayableMeshes) ? structureGlb.sprayableMeshes : [];

      if (loadedTable) {
        toolTable = loadedTable;
        if (toolTable.placement?.root) muralGroup.add(toolTable.placement.root);
        for (const c of toolTable.colliders ?? []) {
          physics.addFixedBoxCollider?.(
            c.center,
            c.halfExtents,
            c.yaw,
            0.78,
            0.16,
            rapierWorld.WORLD_GROUPS
          );
        }
        if (typeof toolTable.mountTool === 'function') {
          if (hammerGltf?.scene?.clone) toolTable.mountTool('hammer', hammerGltf.scene.clone(true), 1.0);
          if (breakerGltf?.scene?.clone) toolTable.mountTool('breaker', breakerGltf.scene.clone(true), 1.1);
          if (sprayGltf?.scene?.clone) toolTable.mountTool('spray', sprayGltf.scene.clone(true), 1.65);
        }
      }

      vfx = debrisAndDust?.DebrisAndDustPool
        ? new debrisAndDust.DebrisAndDustPool(
            muralGroup,
            activePerfPreset.debrisPool,
            activePerfPreset.dustPool,
            getGroundHeightAt
          )
        : null;
      groundSpray = groundSprayMod?.GroundSprayLayer
        ? new groundSprayMod.GroundSprayLayer(muralGroup, activePerfPreset.sprayDecalCap)
        : null;
      mural = new voronoiMural.VoronoiMuralSystem(
        muralGroup,
        physics,
        muralGltf,
        shardsManifest,
        seamTex,
        subChunksGltf ?? null,
        msPos.portraitBaseY,
        activePerfPreset.dynamicChunkCastShadow
      );
      mural.setDynamicChunkCastShadow?.(activePerfPreset.dynamicChunkCastShadow);
      // Apply after VoronoiMuralSystem construction so its internal default cap (120)
      // never overwrites the active preset (70 on phone, 180 on desktop).
      physics.setMaxActiveDynamicChunks?.(activePerfPreset.maxActiveDynamicChunks);

      if (becoPhysicsMod?.BecoPhysicsController && excavatorGltf?.scene && physics.world) {
        const excavStart = glbModels.WORLD_PLACEMENTS?.excavator ?? EXCAVATOR_START_POS;
        beco = new becoPhysicsMod.BecoPhysicsController({
          becoRoot: excavatorGltf.scene,
          clips: excavatorGltf.animations ?? [],
          rapier: physics.rapier,
          world: physics.world,
          startPos: new THREE.Vector3(
            excavStart.x,
            excavStart.y ?? EXCAVATOR_START_POS.y,
            excavStart.z
          ),
          startYaw: excavStart.yaw ?? EXCAVATOR_START_POS.yaw,
          demolitionSystem: null,
          onBucketImpact: (ev) => applyExcavatorImpact(ev),
        });
        if (beco?.root) muralGroup.add(beco.root);
        excavAimYaw = beco.yaw ?? EXCAVATOR_START_POS.yaw;
      }

      if (heroGltf) {
        hero = createMuralHero({
          heroGltf,
          hammerGltf,
          breakerGltf,
          sprayGltf,
          initialTool: 'none',
          sprayColor,
        });
        if (hero) {
          hero.setVisible(false);
          scene?.add?.(hero.group);
        }
      }

      if (typeof muralHudMod?.createMuralHud === 'function') {
        hud = muralHudMod.createMuralHud({
          parent: hudParent,
          touch,
          onSelectTool: (tool) => selectTool(tool),
          onCycleTool: () => cycleTool(),
          onUseChange: (active) => setUsing(active),
          onSmash: () => triggerExcavatorSmash(),
          onBoomAdjust: (dir) => setExcavatorBoomInput(dir),
          onExitExcavator: () => exitExcavator({ teleportToExit: true, notify: true }),
          onReset: () => reset(),
        });
      }

      muralGroup.visible = false;
      scene?.add?.(muralGroup);
      loaded = true;
      status = 'loaded';

      // If the player walked inside wake radius while assets loaded, activate immediately.
      if (getPlayerDistance() < MURAL_WAKE_DIST) {
        wake();
      } else {
        syncHud();
      }
      return true;
    } catch (err) {
      console.warn('[MuralMission] Failed to load breakable mural; keeping static mural.', err);
      cleanupFailedLoad();
      status = 'failed';
      failedAt = elapsedTime;
      return false;
    } finally {
      loadPromise = null;
    }
  }

  function load() {
    if (loaded) return Promise.resolve(true);
    if (loadPromise) return loadPromise;
    loadPromise = performLoad();
    return loadPromise;
  }

  function processPhysicsImpacts(impacts) {
    if (!Array.isArray(impacts) || impacts.length === 0) return;
    for (const ev of impacts) {
      const reaction = mural?.handlePhysicsImpact?.(ev) ?? null;
      const energy = Math.max(ev.magnitude ?? 0, (ev.massKg ?? 0) * (ev.speed ?? 0) * 1.8);
      if (reaction?.action === 'split') {
        sound?.playConcreteBreak?.((reaction.count ?? 1) + 2);
        sound?.playRubbleImpact?.(Math.max(420, (ev.massKg ?? 0) * (ev.speed ?? 0) * 1.4));
        vfx?.spawnShatterBurst?.(reaction.pos, worldUp, Math.min(2.0, 0.85 + (reaction.count ?? 1) * 0.14));
      } else if (reaction?.action === 'fracture') {
        sound?.playConcreteBreak?.((reaction.count ?? 1) + 1);
        sound?.playRubbleImpact?.(Math.max(360, (ev.massKg ?? 0) * (ev.speed ?? 0) * 1.6));
        vfx?.spawnShatterBurst?.(reaction.pos, worldUp, Math.min(1.5, 0.6 + (reaction.count ?? 1) * 0.18));
        vfx?.spawnGroundPuff?.(reaction.pos, Math.min(1.15, energy / 420));
      } else if (energy > 85 && ev.pos) {
        sound?.playRubbleImpact?.(energy);
        tmpImpactPos.set(ev.pos.x, ev.pos.y, ev.pos.z);
        vfx?.spawnGroundPuff?.(tmpImpactPos, Math.min(1.15, energy / 560));
      }
    }
  }

  function isWithinDirectReach(playerPos, hit, maxReach = SWING_REACH) {
    if (!playerPos) return hit.distance <= maxReach;
    const dx = hit.point.x - playerPos.x;
    const dz = hit.point.z - playerPos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > maxReach) return false;
    const footDist = Math.hypot(dx, hit.point.y - playerPos.y, dz);
    const chestDist = Math.hypot(dx, hit.point.y - (playerPos.y + 1.35), dz);
    return Math.min(footDist, chestDist) <= maxReach;
  }

  function findMuralHit(maxReach = SWING_REACH) {
    if (!camera || !mural?.raycastIntactBlock) return null;
    const playerPos = getPlayerPos();
    const camPos = camera.position;
    if (!camPos) return null;
    const camToPlayer = playerPos
      ? Math.hypot(camPos.x - playerPos.x, camPos.y - playerPos.y, camPos.z - playerPos.z)
      : 0;
    const maxRayDist = camToPlayer + maxReach;

    raycaster.setFromCamera(CENTER_NDC, camera);
    const directHit = mural.raycastIntactBlock(raycaster, maxRayDist);
    if (directHit && isWithinDirectReach(playerPos, directHit, maxReach)) {
      return directHit;
    }

    // Third-person elevation fallback: Days' TravelCamera clamps pitch >= 0.1 rad looking down
    // at targetHeight = 1.35 m, so from ground level the center ray passes below portraitBaseY
    // (2.50 m). Only fall back when the player is facing the mural and within reach horizontally.
    if (!playerPos || typeof camera.getWorldDirection !== 'function') return null;
    if (directHit && directHit.point.y >= msPos.portraitBaseY - 0.05) return null;

    camera.getWorldDirection(tmpForward);
    const fLen = Math.hypot(tmpForward.x, tmpForward.z);
    if (fLen < 1e-4) return null;
    const dirX = tmpForward.x / fLen;
    const dirZ = tmpForward.z / fLen;

    const toMuralX = muralFront.x - playerPos.x;
    const toMuralZ = muralFront.z - playerPos.z;
    const toMuralDist = Math.hypot(toMuralX, toMuralZ);
    if (toMuralDist > 1e-4) {
      const align = (dirX * toMuralX + dirZ * toMuralZ) / toMuralDist;
      if (align < 0.35) return null;
    }

    const maxProbeY = playerPos.y + MAX_OVERHEAD_REACH_Y;
    for (const dy of ELEVATION_PROBE_OFFSETS) {
      const ry = playerPos.y + dy;
      if (ry < msPos.portraitBaseY || ry > maxProbeY + 1e-6) continue;
      tmpOrigin.set(playerPos.x, ry, playerPos.z);
      tmpDir.set(dirX, 0, dirZ);
      raycaster.set(tmpOrigin, tmpDir);
      const hit = mural.raycastIntactBlock(raycaster, maxReach);
      if (hit) {
        const horizDist = Math.hypot(hit.point.x - playerPos.x, hit.point.z - playerPos.z);
        if (horizDist <= maxReach) return hit;
      }
    }
    return null;
  }

  function applyHammerImpact(heavy = false, precomputedHit = null) {
    const hit = precomputedHit ?? findMuralHit(SWING_REACH);
    if (!hit) return false;

    const params = heavy ? HEAVY_SHATTER_PARAMS : NORMAL_SHATTER_PARAMS;
    const res = mural.shatterAt(hit.point, params.radiusM, params.forceScale, params.baseDamage) ?? {
      broken: 0,
      collapsed: 0,
      cracked: 0,
      impactPositions: [],
    };
    const totalLost = (res.broken ?? 0) + (res.collapsed ?? 0);
    const outNormal = mural.getOutNormal ? mural.getOutNormal() : tmpNormal;
    const heavyBoost = heavy ? 1.25 : 1.0;

    if (totalLost > 0) {
      sound?.playHammerHit?.(Math.min(1.4, (0.85 + totalLost * 0.04) * heavyBoost));
      sound?.playRubbleImpact?.((240 + totalLost * 40) * heavyBoost);
      if (totalLost >= 4 || heavy) sound?.playConcreteBreak?.(totalLost);
      vfx?.spawnShatterBurst?.(hit.point, outNormal, Math.min(2.4, (0.9 + totalLost * 0.09) * heavyBoost));
      const positions = res.impactPositions ?? [];
      for (let i = 0; i < Math.min(2, positions.length); i++) {
        vfx?.spawnShatterBurst?.(positions[i], outNormal, 0.65 * heavyBoost);
      }
    } else if ((res.cracked ?? 0) > 0) {
      sound?.playHammerHit?.(0.65 * heavyBoost);
      vfx?.spawnShatterBurst?.(hit.point, outNormal, 0.45 * heavyBoost);
    } else {
      sound?.playHammerHit?.(0.55 * heavyBoost);
      vfx?.spawnGroundPuff?.(hit.point, 0.35 * heavyBoost);
    }
    syncHud();
    return true;
  }

  function fireBreakerPulse() {
    const hit = findMuralHit(SWING_REACH);
    if (!hit) return false;

    void sound?.unlockAndPreload?.();
    const res = mural.shatterAt(
      hit.point,
      BREAKER_SHATTER_PARAMS.radiusM,
      BREAKER_SHATTER_PARAMS.forceScale,
      BREAKER_SHATTER_PARAMS.baseDamage
    ) ?? { broken: 0, collapsed: 0, cracked: 0, impactPositions: [] };
    const totalLost = (res.broken ?? 0) + (res.collapsed ?? 0);
    const outNormal = mural.getOutNormal ? mural.getOutNormal() : tmpNormal;

    vfx?.spawnShatterBurst?.(
      hit.point,
      outNormal,
      totalLost > 0 ? 0.95 : (res.cracked ?? 0) > 0 ? 0.36 : 0.22
    );
    if (totalLost > 0) {
      sound?.playConcreteBreak?.(Math.max(4, totalLost));
      sound?.playRubbleImpact?.(180 + totalLost * 35);
    } else {
      sound?.playHammerHit?.(0.42);
    }
    syncHud();
    return true;
  }

  function fireSprayPulse() {
    if (!camera || !mural) return false;
    const playerPos = getPlayerPos();
    const camPos = camera.position;
    if (!camPos) return false;
    const camToPlayer = playerPos
      ? Math.hypot(camPos.x - playerPos.x, camPos.y - playerPos.y, camPos.z - playerPos.z)
      : 0;
    const maxRayDist = camToPlayer + SPRAY_REACH;

    raycaster.setFromCamera(CENTER_NDC, camera);
    const directMural = mural.raycastIntactBlock?.(raycaster, maxRayDist) ?? null;
    const muralHitOk = directMural && isWithinDirectReach(playerPos, directMural, SPRAY_REACH)
      ? directMural
      : null;

    let surfaceHit = null;
    const allSprayables = externalSprayableMeshes.size > 0
      ? [...sprayableMeshes, ...externalSprayableMeshes]
      : sprayableMeshes;
    if (allSprayables.length > 0) {
      const hits = raycaster.intersectObjects(allSprayables, false);
      if (hits.length > 0 && isWithinDirectReach(playerPos, hits[0], SPRAY_REACH)) {
        surfaceHit = hits[0];
      }
    }

    const outNormal = mural.getOutNormal ? mural.getOutNormal() : tmpNormal;
    const muralDist = muralHitOk ? muralHitOk.distance : Infinity;
    const surfaceDist = surfaceHit ? surfaceHit.distance : Infinity;

    if (muralHitOk && muralDist <= surfaceDist) {
      void sound?.unlockAndPreload?.();
      if (muralHitOk.uv && typeof mural.sprayUV === 'function') {
        mural.sprayUV(muralHitOk.uv, sprayColor, SPRAY_RADIUS_PX);
      } else {
        groundSpray?.stamp?.(muralHitOk.point, outNormal, sprayColor, SPRAY_GROUND_DIAMETER_M);
      }
      vfx?.spawnSprayMist?.(muralHitOk.point, outNormal, sprayColor);
      return true;
    }

    if (surfaceHit) {
      void sound?.unlockAndPreload?.();
      let normal = worldUp;
      if (surfaceHit.face?.normal && surfaceHit.object?.matrixWorld) {
        tmpNormalMatrix.getNormalMatrix(surfaceHit.object.matrixWorld);
        normal = tmpHitNorm.copy(surfaceHit.face.normal).applyMatrix3(tmpNormalMatrix).normalize();
      }
      groundSpray?.stamp?.(surfaceHit.point, normal, sprayColor, SPRAY_GROUND_DIAMETER_M);
      vfx?.spawnSprayMist?.(surfaceHit.point, normal, sprayColor);
      return true;
    }

    // Elevation fallback to mural portrait only when no sprayable step/plinth was hit.
    const fallbackMural = findMuralHit(SPRAY_REACH);
    if (fallbackMural) {
      void sound?.unlockAndPreload?.();
      if (fallbackMural.uv && typeof mural.sprayUV === 'function') {
        mural.sprayUV(fallbackMural.uv, sprayColor, SPRAY_RADIUS_PX);
      } else {
        groundSpray?.stamp?.(fallbackMural.point, outNormal, sprayColor, SPRAY_GROUND_DIAMETER_M);
      }
      vfx?.spawnSprayMist?.(fallbackMural.point, outNormal, sprayColor);
      return true;
    }
    return false;
  }

  function swing() {
    if (!loaded || !awake || suspended || !mural) return false;
    if (simulation?.session?.driving || drivingExcavator) return false;
    if (!unlocked) return false;
    if (activeTool !== 'hammer') return false;
    if (swingCooldown > 0) return false;
    if (hero?.isSwinging) return false;

    if (hero) {
      swingCount++;
      const heavy = swingCount % HEAVY_SWING_CADENCE === 0;
      swingCooldown = SWING_COOLDOWN;
      void sound?.unlockAndPreload?.();
      return hero.startSwing({
        heavy,
        onImpact: () => applyHammerImpact(heavy),
      });
    }

    // Step 1 fallback when student-hero.glb failed to load:
    // keep Days player visible and apply instant-hit raycast shatter.
    const hit = findMuralHit(SWING_REACH);
    if (!hit) return false;
    swingCooldown = SWING_COOLDOWN;
    void sound?.unlockAndPreload?.();
    return applyHammerImpact(false, hit);
  }

  function update(dt) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    elapsedTime += safeDt;
    if (swingCooldown > 0) swingCooldown = Math.max(0, swingCooldown - safeDt);
    if (breakerCooldown > 0) breakerCooldown = Math.max(0, breakerCooldown - safeDt);
    if (sprayCooldown > 0) sprayCooldown = Math.max(0, sprayCooldown - safeDt);

    const dist = getPlayerDistance();
    if (!loaded) {
      if (status !== 'loading' && dist < MURAL_PRELOAD_DIST) {
        const canRetry = status !== 'failed' || elapsedTime - failedAt >= retryCooldownSec;
        if (canRetry) void load();
      }
      return;
    }

    if (!awake && dist < MURAL_WAKE_DIST) {
      wake();
    } else if (awake && dist > MURAL_SLEEP_DIST) {
      sleep();
      return;
    } else if (!awake && !mountedOnce) {
      return;
    }

    if (!awake) return;

    const drivingVan = Boolean(simulation?.session?.driving);
    if (drivingVan && drivingExcavator) {
      exitExcavator({ teleportToExit: false, notify: true });
    }
    syncHeroVisibility();
    if ((drivingVan || suspended) && usingTool) {
      setUsing(false);
    }
    if (suspended && drivingExcavator) {
      excavBoomAdjust = 0;
      resetExcavDriveInput();
    }

    if (drivingExcavator && !suspended && excavBoomAdjust !== 0) {
      excavAimPitch = THREE.MathUtils.clamp(
        excavAimPitch + excavBoomAdjust * EXCAV_BOOM_ADJUST_RATE * safeDt,
        excavPitchMin,
        excavPitchMax
      );
    }

    if (usingTool && unlocked && !drivingVan && !drivingExcavator && !suspended) {
      if (activeTool === 'breaker' && breakerCooldown <= 0) {
        fireBreakerPulse();
        breakerCooldown = BREAKER_TICK_SEC;
      } else if (activeTool === 'spray' && sprayCooldown <= 0) {
        fireSprayPulse();
        sprayCooldown = SPRAY_TICK_SEC;
      }
    }

    toolTable?.update?.(
      elapsedTime,
      !drivingExcavator && isNearToolTable() && !unlocked,
      null,
      !unlocked
    );
    if (hero && hero.group.visible && !drivingExcavator) {
      hero.update(safeDt, simulation?.player);
    }

    if (beco) {
      const hitTargets = mural?.getHitTargets?.() ?? [];
      const becoInput =
        drivingExcavator && !suspended && !drivingVan
          ? {
              throttle: excavDriveInput.throttle,
              steer: excavDriveInput.steer,
              aimYaw: excavAimYaw,
              aimPitch: excavAimPitch,
            }
          : { throttle: 0, steer: 0 };
      beco.update(safeDt, becoInput, hitTargets);
      if (drivingExcavator && !suspended && excavPendingAttack) {
        if (excavPendingAttack.hitFired) {
          if (!beco.attack?.active) excavPendingAttack = null;
        } else {
          excavPendingAttack.elapsed += safeDt;
          if (
            excavPendingAttack.elapsed >= excavPendingAttack.duration * EXCAV_FALLBACK_PEAK_T ||
            !beco.attack?.active
          ) {
            tryExcavatorFallbackHit(excavPendingAttack.type);
            excavPendingAttack.hitFired = true;
            if (!beco.attack?.active) excavPendingAttack = null;
          }
        }
      }
      if (
        drivingExcavator &&
        !suspended &&
        (Math.abs(beco.forwardSpeed ?? 0) > 0.08 || Math.abs(beco.turnRate ?? 0) > 0.05)
      ) {
        const bpos = beco.root?.position;
        if (bpos) {
          physics?.pushChunksInFootprint?.(
            { x: bpos.x, y: bpos.y, z: bpos.z },
            beco.yaw ?? 0,
            1.7,
            2.4,
            {
              x: Math.sin(beco.yaw ?? 0) * (beco.forwardSpeed ?? 0),
              z: Math.cos(beco.yaw ?? 0) * (beco.forwardSpeed ?? 0),
            },
            beco.turnRate ?? 0
          );
        }
      }
      if (drivingExcavator && !suspended) {
        syncSeatedPlayer();
        updateExcavatorCamera(safeDt);
      }
    }

    physicsAccum = Math.min(physicsAccum + safeDt, PHYSICS_STEP * PHYSICS_MAX_SUBSTEPS);
    let substeps = 0;
    while (physicsAccum >= PHYSICS_STEP && substeps < PHYSICS_MAX_SUBSTEPS) {
      const impacts = physics?.step?.(PHYSICS_STEP);
      processPhysicsImpacts(impacts);
      physicsAccum -= PHYSICS_STEP;
      substeps++;
    }

    mural?.syncFromPhysics?.();
    mural?.update?.(safeDt);
    vfx?.update?.(safeDt);
    syncHud();
  }

  function reset() {
    if (!loaded || !awake || !mural) return false;
    setUsing(false);
    hero?.cancelSwing?.();
    mural.reset?.();
    groundSpray?.clear?.();
    vfx?.clear?.();
    swingCooldown = 0;
    breakerCooldown = 0;
    sprayCooldown = 0;
    swingCount = 0;
    physicsAccum = 0;
    // Preserve unlocked state and active tool so the player never has to re-pickup on Backspace reset.
    syncHud();
    return true;
  }

  function block(player) {
    if (!loaded || !awake || !player) return false;
    if (simulation?.session?.driving || drivingExcavator) return false;
    const pos = player.position;
    if (!pos) return false;

    const r = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
    const wallR = Math.max(r, hero?.group?.visible ? HERO_HORIZONTAL_RADIUS : 0);
    let moved = false;

    // 1. Mural steps & plinth tiers: vertical support (auto-step / jump landing) + horizontal push-out below lip.
    if (pos.y < WALL_BLOCK_MAX_Y) {
      const openingAllowed = getIntactFraction() < WALL_OPENING_FRACTION;
      let { lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin);
      let supported = false;
      for (const tier of MURAL_TIERS) {
        if (pos.y < tier.y - STEP_UP_TOLERANCE) {
          const tierBoxes =
            tier.y === 2.12 && openingAllowed
              ? [
                  [tier.minX - wallR, -WALL_OPENING_HALF_W + wallR, tier.minZ - wallR, tier.maxZ + wallR],
                  [WALL_OPENING_HALF_W - wallR, tier.maxX + wallR, tier.minZ - wallR, tier.maxZ + wallR],
                ]
              : [
                  [tier.minX - wallR, tier.maxX + wallR, tier.minZ - wallR, tier.maxZ + wallR],
                ];
          for (const [minX, maxX, minZ, maxZ] of tierBoxes) {
            const push = resolvePushOutOfBox(lx, lz, minX, maxX, minZ, maxZ);
            if (push) {
              const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, msCos, msSin);
              applyPushToPlayer(player, dwx, dwz, hero);
              moved = true;
              ({ lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin));
              break;
            }
          }
          continue;
        }
        const onTier =
          lx >= tier.minX - MURAL_TIER_PAD &&
          lx <= tier.maxX + MURAL_TIER_PAD &&
          lz >= tier.minZ - MURAL_TIER_PAD &&
          lz <= tier.maxZ + MURAL_TIER_PAD;
        if (!onTier || supported) continue;
        supported = true;
        const vy = player.velocity?.y ?? 0;
        if (pos.y < tier.y && vy <= 0) {
          setPlayerY(player, tier.y, hero);
          moved = true;
        } else if (Math.abs(pos.y - tier.y) <= 1e-6) {
          if (player.velocity && player.velocity.y < 0) player.velocity.y = 0;
          player.grounded = true;
        }
        break;
      }

      // 2. Narrowed portrait-wall OBB so the 1.52 m front plinth ledge stays walkable (opening allowed < 30% intact).
      const wallBoxes = openingAllowed
        ? [
            [WALL_LOCAL_MIN_X - wallR, -WALL_OPENING_HALF_W + wallR, WALL_LOCAL_MIN_Z - wallR, WALL_LOCAL_MAX_Z + wallR],
            [WALL_OPENING_HALF_W - wallR, WALL_LOCAL_MAX_X + wallR, WALL_LOCAL_MIN_Z - wallR, WALL_LOCAL_MAX_Z + wallR],
          ]
        : [
            [WALL_LOCAL_MIN_X - wallR, WALL_LOCAL_MAX_X + wallR, WALL_LOCAL_MIN_Z - wallR, WALL_LOCAL_MAX_Z + wallR],
          ];

      for (const [minX, maxX, minZ, maxZ] of wallBoxes) {
        const push = resolvePushOutOfBox(lx, lz, minX, maxX, minZ, maxZ);
        if (push) {
          const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, msCos, msSin);
          applyPushToPlayer(player, dwx, dwz, hero);
          moved = true;
          ({ lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin));
          break;
        }
      }

      // 2b. Flanking left stele & right pillar on the 1.52 m plinth remain solid even when portrait is breached.
      for (const [minX, maxX, minZ, maxZ] of MURAL_SIDE_WALL_BOXES) {
        const push = resolvePushOutOfBox(lx, lz, minX - wallR, maxX + wallR, minZ - wallR, maxZ + wallR);
        if (push) {
          const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, msCos, msSin);
          applyPushToPlayer(player, dwx, dwz, hero);
          moved = true;
          ({ lx, lz } = worldToLocal(pos.x, pos.z, msPos.x, msPos.z, msCos, msSin));
        }
      }
    }

    // 3. Rotated tool-table OBB (matches TOOL_TABLE footprint when mounted).
    if (toolTable && pos.y < TABLE_BLOCK_MAX_Y) {
      const tx = toolTable.x ?? tablePos.x;
      const tz = toolTable.z ?? tablePos.z;
      const tyaw = toolTable.yaw ?? tablePos.yaw;
      const tc = Math.cos(tyaw);
      const ts = Math.sin(tyaw);
      const halfW = tablePos.w * 0.5;
      const halfD = tablePos.d * 0.5;
      const { lx, lz } = worldToLocal(pos.x, pos.z, tx, tz, tc, ts);
      const push = resolvePushOutOfBox(lx, lz, -halfW - wallR, halfW + wallR, -halfD - wallR, halfD + wallR);
      if (push) {
        const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, tc, ts);
        applyPushToPlayer(player, dwx, dwz, hero);
        moved = true;
      }
    }

    // 4. Parked Beco excavator tracks OBB (when mounted and player is on foot).
    if (beco?.root?.position && pos.y < EXCAVATOR_BLOCK_MAX_Y) {
      const bx = beco.root.position.x;
      const bz = beco.root.position.z;
      const byaw = beco.yaw ?? 0;
      const bc = Math.cos(byaw);
      const bs = Math.sin(byaw);
      const halfW = beco.trackHalfW ?? EXCAVATOR_TRACK_HALF_W;
      const halfL = beco.trackHalfL ?? EXCAVATOR_TRACK_HALF_L;
      const { lx, lz } = worldToLocal(pos.x, pos.z, bx, bz, bc, bs);
      const push = resolvePushOutOfBox(lx, lz, -halfW - wallR, halfW + wallR, -halfL - wallR, halfL + wallR);
      if (push) {
        const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz, bc, bs);
        applyPushToPlayer(player, dwx, dwz, hero);
        moved = true;
      }
    }

    return moved;
  }

  function registerSprayableMeshes(meshes = []) {
    for (const m of meshes) {
      if (m?.isMesh) externalSprayableMeshes.add(m);
    }
    return externalSprayableMeshes.size;
  }

  function unregisterSprayableMeshes(meshes = []) {
    for (const m of meshes) externalSprayableMeshes.delete(m);
    return externalSprayableMeshes.size;
  }

  function getExcavatorObstacle() {
    if (!beco?.root?.position) return null;
    return {
      x: beco.root.position.x,
      z: beco.root.position.z,
      yaw: beco.yaw ?? EXCAVATOR_START_POS.yaw,
      halfW: beco.trackHalfW ?? EXCAVATOR_TRACK_HALF_W,
      halfL: beco.trackHalfL ?? EXCAVATOR_TRACK_HALF_L,
    };
  }

  return {
    group: muralGroup,
    load,
    update,
    tryInteract,
    exitExcavator,
    applyExcavatorLook,
    setExcavatorBoomInput,
    setExcavatorControls,
    syncSeatedPlayer,
    syncHeroVisibility,
    triggerExcavatorSmash,
    selectTool,
    cycleTool,
    setUsing,
    setSuspended,
    registerSprayableMeshes,
    unregisterSprayableMeshes,
    getExcavatorObstacle,
    swing,
    reset,
    block,
    get isLoaded() { return loaded; },
    get isAwake() { return awake; },
    get isSuspended() { return suspended; },
    get isUnlocked() { return unlocked; },
    get isUsingTool() { return usingTool; },
    get isDrivingExcavator() { return drivingExcavator; },
    get activeTool() { return activeTool; },
    get status() { return status; },
    get intactFraction() { return getIntactFraction(); },
    get loadPromise() { return loadPromise; },
    get swingCooldown() { return swingCooldown; },
    get breakerCooldown() { return breakerCooldown; },
    get sprayCooldown() { return sprayCooldown; },
    get swingCount() { return swingCount; },
    get hero() { return hero; },
    get excavator() { return beco; },
    get excavatorAimYaw() { return excavAimYaw; },
    get excavatorAimPitch() { return excavAimPitch; },
    get toolTable() { return toolTable; },
    get groundSpray() { return groundSpray; },
    get hud() { return hud; },
    get perfPreset() { return activePerfPreset; },
    get perfPresetName() { return perfPresetName; },
  };
}
