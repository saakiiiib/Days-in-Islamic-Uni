import * as THREE from 'three';
import { createMuralHero } from './muralHero.js';

// Grounded IU Kushtia mural coordinates (matching src/bongo/config.ts)
// Static zero-point-mural sits at (259.71, -59.81); Main Gate exterior spawn is (317.75, -68.66) (~58.7 m away).
export const MURAL_CENTER = Object.freeze({ x: 259.70, z: -59.81 });
export const MURAL_FRONT = Object.freeze({ x: 262.06, z: -59.94 });
export const MURAL_YAW = Math.PI / 2 + 0.057;
export const MURAL_PORTRAIT_W = 5.18;
export const MURAL_PORTRAIT_BASE_Y = 2.50;

export const MURAL_PRELOAD_DIST = 52;
export const MURAL_WAKE_DIST = 42;
export const MURAL_SLEEP_DIST = 75;
export const SWING_COOLDOWN = 0.55;
export const SWING_REACH = 3.2;
export const HEAVY_SWING_CADENCE = 3;
export const NORMAL_SHATTER_PARAMS = Object.freeze({ radiusM: 0.72, forceScale: 1.45, baseDamage: 260 });
export const HEAVY_SHATTER_PARAMS = Object.freeze({ radiusM: 0.85, forceScale: 1.85, baseDamage: 340 });
export const PHYSICS_STEP = 1 / 60;
export const PHYSICS_MAX_SUBSTEPS = 3;
export const WALL_OPENING_FRACTION = 0.30;
export const STATIC_MURAL_NAME = 'zero-point-mural';

const DEFAULT_MS_POS = Object.freeze({
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  y: 0,
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
  yaw: MURAL_YAW,
  portraitBaseY: MURAL_PORTRAIT_BASE_Y,
});

// Mural-local OBB bounds matching mural-structure.glb plinth/wall footprint.
const PLINTH_LOCAL_MIN_X = -4.46;
const PLINTH_LOCAL_MAX_X = 4.46;
const PLINTH_LOCAL_MIN_Z = -1.56;
const PLINTH_LOCAL_MAX_Z = 1.82;
const WALL_OPENING_HALF_W = MURAL_PORTRAIT_W * 0.5;
const WALL_BLOCK_MAX_Y = 10.6;
const DEFAULT_CAPSULE_RADIUS = 0.32;
const CENTER_NDC = new THREE.Vector2(0, 0);
const ELEVATION_PROBE_OFFSETS = Object.freeze([0.65, 1.45, 2.25, 3.05]);

function getGroundHeightLocal(lx, lz) {
  const pad = 0.14;
  if (lx >= -3.15 - pad && lx <= 3.15 + pad && lz >= -0.83 - pad && lz <= 0.89 + pad) return 2.12;
  if (lx >= -4.46 - pad && lx <= 4.46 + pad && lz >= -1.56 - pad && lz <= 1.82 + pad) return 1.52;
  if (lx >= -5.532 - pad && lx <= 5.532 + pad && lz >= -2.282 - pad && lz <= 3.482 + pad) return 0.60;
  if (lx >= -5.982 - pad && lx <= 5.982 + pad && lz >= -2.632 - pad && lz <= 3.932 + pad) return 0.40;
  if (lx >= -6.432 - pad && lx <= 6.432 + pad && lz >= -2.982 - pad && lz <= 4.382 + pad) return 0.20;
  return 0.0;
}

/**
 * Dynamic imports keep @dimforge/rapier3d-compat (and its embedded WASM) and all
 * donor .ts modules inside an async Vite chunk that is never fetched at spawn.
 */
async function defaultLoadDeps() {
  const [config, rapierWorld, voronoiMural, debrisAndDust, soundEngine, glbModels] = await Promise.all([
    import('./config.ts'),
    import('./physics/rapierWorld.ts'),
    import('./mural/voronoiMural.ts'),
    import('./effects/debrisAndDust.ts'),
    import('./audio/soundEngine.ts'),
    import('./world/glbModels.ts'),
  ]);
  return { config, rapierWorld, voronoiMural, debrisAndDust, soundEngine, glbModels };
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

/**
 * Lazy-loaded breakable IU Zero-Point mural mission zone (Phase 1: hammer-only).
 * Days-in-Islamic-Uni keeps owning player movement, camera, and vehicles — no Rapier
 * player rigid body is ever created.
 */
export function createMuralMission({
  scene,
  camera,
  simulation,
  loadDeps = defaultLoadDeps,
  retryCooldownSec = 2.0,
} = {}) {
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

  let status = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
  let loaded = false;
  let awake = false;
  let mountedOnce = false;
  let elapsedTime = 0;
  let failedAt = -Infinity;
  let swingCooldown = 0;
  let swingCount = 0;
  let physicsAccum = 0;
  let loadPromise = null;
  let playerHiddenByHero = false;

  let msPos = { ...DEFAULT_MS_POS };
  let msCos = Math.cos(msPos.yaw);
  let msSin = Math.sin(msPos.yaw);
  let muralCenter = { ...MURAL_CENTER };
  let muralFront = { ...MURAL_FRONT };

  let physics = null;
  let mural = null;
  let vfx = null;
  let sound = null;
  let hero = null;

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
  }

  function worldToLocal(wx, wz) {
    const dx = wx - msPos.x;
    const dz = wz - msPos.z;
    return {
      lx: dx * msCos - dz * msSin,
      lz: dx * msSin + dz * msCos,
    };
  }

  function localDeltaToWorld(dlx, dlz) {
    return {
      dwx: dlx * msCos + dlz * msSin,
      dwz: -dlx * msSin + dlz * msCos,
    };
  }

  function getGroundHeightAt(wx, wz) {
    const { lx, lz } = worldToLocal(wx, wz);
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

  function setStaticMuralVisible(visible) {
    const staticMural = scene?.getObjectByName?.(STATIC_MURAL_NAME);
    if (staticMural) staticMural.visible = visible;
  }

  function syncHeroVisibility() {
    const playerGroup = simulation?.player?.group ?? null;
    const driving = Boolean(simulation?.session?.driving);
    const wantHero = Boolean(hero && loaded && awake && !driving);
    if (wantHero) {
      if (!hero.group.visible) {
        hero.setVisible(true);
        hero.syncTransform(simulation?.player);
      }
      if (playerGroup) {
        playerGroup.visible = false;
        playerHiddenByHero = true;
      }
    } else {
      if (hero && (hero.group.visible || hero.isSwinging)) {
        hero.setVisible(false);
      }
      if (playerHiddenByHero) {
        if (playerGroup) playerGroup.visible = true;
        playerHiddenByHero = false;
      }
    }
  }

  function cleanupFailedLoad() {
    try { physics?.clearAllChunks?.(); } catch { /* ignore teardown error */ }
    try { physics?.disposeMuralWallGrid?.(); } catch { /* ignore teardown error */ }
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
    physics = null;
    mural = null;
    vfx = null;
    sound = null;
    loaded = false;
    awake = false;
    mountedOnce = false;
    physicsAccum = 0;
    swingCount = 0;
    setStaticMuralVisible(true);
  }

  function getIntactFraction() {
    if (!mural || !(mural.total > 0)) return 1;
    return Math.max(0, Math.min(1, mural.intactCount / mural.total));
  }

  function wake() {
    if (!loaded || awake) return;
    awake = true;
    mountedOnce = true;
    muralGroup.visible = true;
    mural?.setVisible?.(true);
    setStaticMuralVisible(false);
    syncHeroVisibility();
  }

  function sleep() {
    if (!awake) return;
    awake = false;
    physicsAccum = 0;
    // Keep muralGroup.visible = true so the breakable mural (and its broken state)
    // stays visible from afar; pause Rapier stepping/updates and restore campus player.
    syncHeroVisibility();
  }

  async function performLoad() {
    status = 'loading';
    try {
      const deps = await loadDeps();
      if (!deps?.rapierWorld || !deps?.voronoiMural || !deps?.glbModels) {
        throw new Error('Incomplete mural dependency modules');
      }
      syncPlacement(deps);

      const { rapierWorld, voronoiMural, debrisAndDust, soundEngine, glbModels } = deps;
      const loadHeroGlb = () =>
        typeof glbModels.loadStudentHeroGltf === 'function'
          ? Promise.resolve().then(() => glbModels.loadStudentHeroGltf()).catch(() => null)
          : Promise.resolve(null);
      const loadHammerGlb = () => {
        if (typeof glbModels.loadSledgehammerGltf === 'function') {
          return Promise.resolve().then(() => glbModels.loadSledgehammerGltf()).catch(() => null);
        }
        if (typeof glbModels.loadToolGltf === 'function') {
          return Promise.resolve().then(() => glbModels.loadToolGltf('hammer')).catch(() => null);
        }
        return Promise.resolve(null);
      };

      const [
        structureGlb,
        muralGltf,
        shardsManifest,
        seamTex,
        subChunksGltf,
        heroGltf,
        hammerGltf,
      ] = await Promise.all([
        glbModels.loadMuralStructureGlb?.(),
        glbModels.loadMuralFracturedGltf?.(),
        glbModels.loadJsonSafe?.('assets/models/mural-shards.json'),
        glbModels.loadTextureSafe?.('assets/models/mural-seam-cracks.png'),
        Promise.resolve().then(() => glbModels.loadRubbleSubChunksGltf?.()).catch(() => null),
        loadHeroGlb(),
        loadHammerGlb(),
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

      sound = soundEngine?.SoundEngine ? new soundEngine.SoundEngine() : null;
      if (structureGlb.root) muralGroup.add(structureGlb.root);
      vfx = debrisAndDust?.DebrisAndDustPool
        ? new debrisAndDust.DebrisAndDustPool(muralGroup, 110, 180, getGroundHeightAt)
        : null;
      mural = new voronoiMural.VoronoiMuralSystem(
        muralGroup,
        physics,
        muralGltf,
        shardsManifest,
        seamTex,
        subChunksGltf ?? null,
        msPos.portraitBaseY
      );

      if (heroGltf && hammerGltf) {
        hero = createMuralHero({ heroGltf, hammerGltf });
        if (hero) {
          hero.setVisible(false);
          scene?.add?.(hero.group);
        }
      } else if (heroGltf || hammerGltf) {
        console.warn('[MuralMission] Hero or sledgehammer GLB failed; keeping Days player fallback.');
      }

      muralGroup.visible = false;
      scene?.add?.(muralGroup);
      loaded = true;
      status = 'loaded';

      // If the player walked inside wake radius while assets loaded, activate immediately.
      if (getPlayerDistance() < MURAL_WAKE_DIST) {
        wake();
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

  function update(dt) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    elapsedTime += safeDt;
    if (swingCooldown > 0) swingCooldown = Math.max(0, swingCooldown - safeDt);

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

    syncHeroVisibility();
    if (hero && hero.group.visible) {
      hero.update(safeDt, simulation?.player);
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
  }

  function isWithinDirectReach(playerPos, hit) {
    if (!playerPos) return hit.distance <= SWING_REACH;
    const dx = hit.point.x - playerPos.x;
    const dz = hit.point.z - playerPos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > SWING_REACH) return false;
    const footDist = Math.hypot(dx, hit.point.y - playerPos.y, dz);
    const chestDist = Math.hypot(dx, hit.point.y - (playerPos.y + 1.35), dz);
    return Math.min(footDist, chestDist) <= SWING_REACH;
  }

  function findHammerHit() {
    if (!camera || !mural?.raycastIntactBlock) return null;
    const playerPos = getPlayerPos();
    const camPos = camera.position;
    if (!camPos) return null;
    const camToPlayer = playerPos
      ? Math.hypot(camPos.x - playerPos.x, camPos.y - playerPos.y, camPos.z - playerPos.z)
      : 0;
    const maxRayDist = camToPlayer + SWING_REACH;

    raycaster.setFromCamera(CENTER_NDC, camera);
    const directHit = mural.raycastIntactBlock(raycaster, maxRayDist);
    if (directHit && isWithinDirectReach(playerPos, directHit)) {
      return directHit;
    }

    // Third-person elevation fallback: Days' TravelCamera clamps pitch >= 0.1 rad looking down
    // at targetHeight = 1.35 m, so from ground level the center ray passes below portraitBaseY
    // (2.50 m). Only fall back when the player is facing the mural and within 3.2 m horizontally.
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

    for (const dy of ELEVATION_PROBE_OFFSETS) {
      const ry = Math.max(playerPos.y + 1.35, msPos.portraitBaseY + dy);
      tmpOrigin.set(playerPos.x, ry, playerPos.z);
      tmpDir.set(dirX, 0, dirZ);
      raycaster.set(tmpOrigin, tmpDir);
      const hit = mural.raycastIntactBlock(raycaster, SWING_REACH);
      if (hit) {
        const horizDist = Math.hypot(hit.point.x - playerPos.x, hit.point.z - playerPos.z);
        if (horizDist <= SWING_REACH) return hit;
      }
    }
    return null;
  }

  function applyHammerImpact(heavy = false, precomputedHit = null) {
    const hit = precomputedHit ?? findHammerHit();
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
    return true;
  }

  function swing() {
    if (!loaded || !awake || !mural) return false;
    if (simulation?.session?.driving) return false;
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

    // Step 1 fallback when student-hero.glb or sledgehammer.glb failed to load:
    // keep Days player visible and apply instant-hit raycast shatter.
    const hit = findHammerHit();
    if (!hit) return false;
    swingCooldown = SWING_COOLDOWN;
    void sound?.unlockAndPreload?.();
    return applyHammerImpact(false, hit);
  }

  function reset() {
    if (!loaded || !awake || !mural) return false;
    hero?.cancelSwing?.();
    mural.reset?.();
    vfx?.clear?.();
    swingCooldown = 0;
    swingCount = 0;
    physicsAccum = 0;
    return true;
  }

  function block(player) {
    if (!loaded || !awake || !player) return false;
    if (simulation?.session?.driving) return false;
    const pos = player.position;
    if (!pos || pos.y >= WALL_BLOCK_MAX_Y) return false;

    const r = player.capsule?.radius ?? DEFAULT_CAPSULE_RADIUS;
    const { lx, lz } = worldToLocal(pos.x, pos.z);
    const openingAllowed = getIntactFraction() < WALL_OPENING_FRACTION;
    const boxes = openingAllowed
      ? [
          [PLINTH_LOCAL_MIN_X - r, -WALL_OPENING_HALF_W + r, PLINTH_LOCAL_MIN_Z - r, PLINTH_LOCAL_MAX_Z + r],
          [WALL_OPENING_HALF_W - r, PLINTH_LOCAL_MAX_X + r, PLINTH_LOCAL_MIN_Z - r, PLINTH_LOCAL_MAX_Z + r],
        ]
      : [
          [PLINTH_LOCAL_MIN_X - r, PLINTH_LOCAL_MAX_X + r, PLINTH_LOCAL_MIN_Z - r, PLINTH_LOCAL_MAX_Z + r],
        ];

    let push = null;
    for (const [minX, maxX, minZ, maxZ] of boxes) {
      const candidate = resolvePushOutOfBox(lx, lz, minX, maxX, minZ, maxZ);
      if (candidate) {
        push = candidate;
        break;
      }
    }
    if (!push) return false;

    const { dwx, dwz } = localDeltaToWorld(push.dlx, push.dlz);
    if (player.capsule?.start) {
      player.capsule.start.x += dwx;
      player.capsule.start.z += dwz;
    }
    if (player.capsule?.end) {
      player.capsule.end.x += dwx;
      player.capsule.end.z += dwz;
    }
    pos.x += dwx;
    pos.z += dwz;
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
    return true;
  }

  return {
    group: muralGroup,
    load,
    update,
    swing,
    reset,
    block,
    get isLoaded() { return loaded; },
    get isAwake() { return awake; },
    get status() { return status; },
    get intactFraction() { return getIntactFraction(); },
    get loadPromise() { return loadPromise; },
    get swingCooldown() { return swingCooldown; },
    get swingCount() { return swingCount; },
    get hero() { return hero; },
  };
}
