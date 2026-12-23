import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createMuralMission,
  MURAL_CENTER,
  MURAL_FRONT,
  MURAL_YAW,
  PHYSICS_STEP,
  PHYSICS_MAX_SUBSTEPS,
  STATIC_MURAL_NAME,
  SWING_COOLDOWN,
  SWING_REACH,
} from '../src/bongo/muralMission.js';

const MS_POS = {
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  y: 0,
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
  yaw: MURAL_YAW,
  portraitBaseY: 2.50,
};

function localToWorld(lx, lz) {
  const c = Math.cos(MS_POS.yaw);
  const s = Math.sin(MS_POS.yaw);
  return {
    x: MS_POS.x + lx * c + lz * s,
    z: MS_POS.z - lx * s + lz * c,
  };
}

function createHarness({
  startPos = { x: 317.75, y: 0, z: -68.66 }, // Main Gate exterior spawn (~58.7 m from mural)
  driving = false,
  nullAsset = null,
  throwOnInit = false,
  raycastImpl = null,
  totalShards = 936,
  retryCooldownSec = 0,
} = {}) {
  const scene = new THREE.Scene();
  const staticMural = new THREE.Group();
  staticMural.name = STATIC_MURAL_NAME;
  staticMural.visible = true;
  scene.add(staticMural);

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(startPos.x + 2, 1.5, startPos.z);
  camera.lookAt(MURAL_FRONT.x, 3.0, MURAL_FRONT.z);
  camera.updateMatrixWorld(true);

  const player = {
    position: new THREE.Vector3(startPos.x, startPos.y, startPos.z),
    velocity: new THREE.Vector3(0, 0, 0),
    capsule: {
      start: new THREE.Vector3(startPos.x, startPos.y + 0.32, startPos.z),
      end: new THREE.Vector3(startPos.x, startPos.y + 1.43, startPos.z),
      radius: 0.32,
    },
    group: {
      position: new THREE.Vector3(startPos.x, startPos.y, startPos.z),
    },
  };

  const simulation = {
    player,
    entity: player,
    session: { driving },
  };

  const calls = {
    loadDeps: 0,
    physicsInit: 0,
    physicsSteps: [],
    clearedChunks: 0,
    disposedGrid: 0,
    addedColliders: [],
    shatterAt: [],
    muralResets: 0,
    muralUpdates: 0,
    muralSyncs: 0,
    muralVisibleCalls: [],
    vfxBursts: [],
    vfxPuffs: [],
    vfxUpdates: 0,
    vfxClears: 0,
    soundUnlocks: 0,
    hammerHits: [],
    concreteBreaks: [],
    rubbleImpacts: [],
  };

  let failNext = Boolean(nullAsset || throwOnInit);
  let activeMural = null;

  async function loadDeps() {
    calls.loadDeps++;
    const shouldFailAsset = failNext && nullAsset;
    const shouldThrow = failNext && throwOnInit;
    failNext = false;

    class MockRapierPhysicsWorld {
      async init() {
        calls.physicsInit++;
        if (shouldThrow) throw new Error('rapier init failed');
      }
      clearProceduralMonumentColliders() {}
      clearProceduralGateColliders() {}
      addFixedBoxCollider(center, halfExtents, yaw, friction, restitution, groups) {
        calls.addedColliders.push({ center, halfExtents, yaw, friction, restitution, groups });
      }
      step(dt) {
        calls.physicsSteps.push(dt);
        return [];
      }
      clearAllChunks() { calls.clearedChunks++; }
      disposeMuralWallGrid() { calls.disposedGrid++; }
    }

    class MockVoronoiMuralSystem {
      constructor(parentGroup, _physics, _muralGltf, manifest) {
        this.total = manifest.count;
        this.intactCount = manifest.count;
        this.wallMesh = new THREE.Group();
        this.wallMesh.name = 'mock-voronoi-wall';
        parentGroup.add(this.wallMesh);
        activeMural = this;
      }
      setVisible(v) {
        calls.muralVisibleCalls.push(v);
        this.wallMesh.visible = v;
      }
      getOutNormal() { return new THREE.Vector3(1, 0, 0); }
      raycastIntactBlock(raycaster, maxDist) {
        if (raycastImpl) return raycastImpl(raycaster, maxDist);
        const point = new THREE.Vector3(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
        return { distance: raycaster.ray.origin.distanceTo(point), point, object: this.wallMesh };
      }
      shatterAt(point, radiusM, forceScale, baseDamage) {
        calls.shatterAt.push({ point: point.clone(), radiusM, forceScale, baseDamage });
        const broken = Math.min(this.intactCount, 12);
        this.intactCount -= broken;
        return { broken, collapsed: 2, cracked: 3, impactPositions: [point.clone()] };
      }
      handlePhysicsImpact() { return null; }
      syncFromPhysics() { calls.muralSyncs++; }
      update() { calls.muralUpdates++; }
      reset() {
        calls.muralResets++;
        this.intactCount = this.total;
      }
    }

    class MockDebrisAndDustPool {
      spawnShatterBurst(pos, normal, intensity) { calls.vfxBursts.push({ pos: pos.clone(), normal, intensity }); }
      spawnGroundPuff(pos, strength) { calls.vfxPuffs.push({ pos: pos.clone(), strength }); }
      update() { calls.vfxUpdates++; }
      clear() { calls.vfxClears++; }
    }

    class MockSoundEngine {
      async unlockAndPreload() { calls.soundUnlocks++; }
      playHammerHit(intensity) { calls.hammerHits.push(intensity); }
      playConcreteBreak(count) { calls.concreteBreaks.push(count); }
      playRubbleImpact(mag) { calls.rubbleImpacts.push(mag); }
    }

    return {
      config: {
        MURAL: {
          centerX: MURAL_CENTER.x,
          centerZ: MURAL_CENTER.z,
          frontX: MURAL_FRONT.x,
          frontZ: MURAL_FRONT.z,
          yaw: MURAL_YAW,
        },
      },
      rapierWorld: {
        RapierPhysicsWorld: MockRapierPhysicsWorld,
        LOW_STEPS_GROUPS: 1,
        WORLD_GROUPS: 2,
      },
      voronoiMural: { VoronoiMuralSystem: MockVoronoiMuralSystem },
      debrisAndDust: { DebrisAndDustPool: MockDebrisAndDustPool },
      soundEngine: { SoundEngine: MockSoundEngine },
      glbModels: {
        WORLD_PLACEMENTS: { muralStructure: MS_POS },
        loadMuralStructureGlb: async () =>
          shouldFailAsset === 'structure'
            ? null
            : {
                root: new THREE.Group(),
                colliders: [
                  { name: 'COL_Mural_Step1', center: [0, 0.1, 0], halfExtents: [1, 0.1, 1], yaw: 0, isLowStep: true },
                  { name: 'COL_Plinth_Tier1', center: [0, 0.8, 0], halfExtents: [1, 0.5, 1], yaw: 0, isLowStep: false },
                ],
              },
        loadMuralFracturedGltf: async () => (shouldFailAsset === 'fractured' ? null : { scene: new THREE.Group() }),
        loadJsonSafe: async () => (shouldFailAsset === 'shards' ? null : { count: totalShards, shards: [] }),
        loadTextureSafe: async () => (shouldFailAsset === 'seam' ? null : {}),
        loadRubbleSubChunksGltf: async () => null,
      },
    };
  }

  const mission = createMuralMission({ scene, camera, simulation, loadDeps, retryCooldownSec });

  function movePlayer(x, z, y = 0) {
    player.position.set(x, y, z);
    player.capsule.start.set(x, y + 0.32, z);
    player.capsule.end.set(x, y + 1.43, z);
    player.group.position.set(x, y, z);
  }

  return {
    scene,
    staticMural,
    camera,
    player,
    simulation,
    mission,
    calls,
    movePlayer,
    get mural() { return activeMural; },
  };
}

test('distance hysteresis: no load at Main Gate (58.7m), preload <52m, wake <42m, sleep >75m keeps mural visible and preserves broken state', async () => {
  const h = createHarness();

  // Spawn at Main Gate (~58.7 m from mural): zero fetch, static mural stays visible.
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadDeps, 0);
  assert.equal(h.calls.physicsInit, 0);
  assert.equal(h.mission.isLoaded, false);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.staticMural.visible, true);
  assert.equal(h.mission.group.visible, false);

  // Move to 50 m (< 52 m preload, >= 42 m wake): loads assets & Rapier, stays asleep and hidden until < 42 m.
  h.movePlayer(MURAL_CENTER.x + 50, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;
  assert.equal(h.calls.loadDeps, 1);
  assert.equal(h.calls.physicsInit, 1);
  assert.equal(h.mission.isLoaded, true);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.group.visible, false);
  assert.equal(h.staticMural.visible, true);
  assert.equal(h.calls.physicsSteps.length, 0);
  assert.equal(h.calls.addedColliders.length, 2);

  // Move to 40 m (< 42 m): wakes, shows breakable mural, hides static mural, steps Rapier.
  h.movePlayer(MURAL_CENTER.x + 40, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.group.visible, true);
  assert.equal(h.staticMural.visible, false);
  assert.equal(h.calls.physicsSteps.length, 1);

  // Break shards before leaving so we verify sleep preserves broken state.
  h.movePlayer(MURAL_FRONT.x + 1.5, MURAL_FRONT.z);
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  assert.equal(h.mission.swing(), true);
  const brokenIntact = h.mural.intactCount;
  assert.ok(brokenIntact < h.mural.total);

  // Move to 80 m (> 75 m): sleeps (pauses Rapier/updates), KEEPS muralGroup.visible = true, keeps broken state.
  const stepsBeforeSleep = h.calls.physicsSteps.length;
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.group.visible, true);
  assert.equal(h.staticMural.visible, false);
  assert.equal(h.calls.physicsSteps.length, stepsBeforeSleep);
  assert.equal(h.mural.intactCount, brokenIntact);

  // Move back into hysteresis band (55 m): stays asleep without re-fetching.
  h.movePlayer(MURAL_CENTER.x + 55, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.calls.loadDeps, 1);

  // Move back inside < 42 m: wakes with broken state intact and resumes stepping.
  h.movePlayer(MURAL_CENTER.x + 38, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mural.intactCount, brokenIntact);
  assert.equal(h.calls.physicsSteps.length, stepsBeforeSleep + 1);
});

test('load failure or null asset cleans up, keeps static zero-point-mural visible, and allows retry', async () => {
  for (const opts of [{ nullAsset: 'structure' }, { nullAsset: 'fractured' }, { throwOnInit: true }]) {
    const h = createHarness(opts);
    h.movePlayer(MURAL_CENTER.x + 48, MURAL_CENTER.z);
    const ok1 = await h.mission.load();
    assert.equal(ok1, false);
    assert.equal(h.mission.status, 'failed');
    assert.equal(h.mission.isLoaded, false);
    assert.equal(h.mission.isAwake, false);
    assert.equal(h.mission.group.children.length, 0);
    assert.equal(h.mission.group.parent, null);
    assert.equal(h.staticMural.visible, true);
    if (opts.throwOnInit) {
      assert.equal(h.calls.clearedChunks, 1);
      assert.equal(h.calls.disposedGrid, 1);
    }

    // Retry succeeds cleanly and wakes once inside 42 m.
    h.movePlayer(MURAL_CENTER.x + 35, MURAL_CENTER.z);
    h.mission.update(PHYSICS_STEP);
    await h.mission.loadPromise;
    assert.equal(h.calls.loadDeps, 2);
    assert.equal(h.mission.isLoaded, true);
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.staticMural.visible, false);
    assert.equal(h.mission.group.visible, true);
  }
});

test('fixed-step physics caps Rapier substeps at 3 per frame at 1/60s', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z } });
  await h.mission.load();
  h.mission.update(0.1);
  assert.equal(h.calls.physicsSteps.length, PHYSICS_MAX_SUBSTEPS);
  for (const dt of h.calls.physicsSteps) {
    assert.equal(dt, PHYSICS_STEP);
  }
});

test('swing() enforces awake, on-foot, 3.2m reach, 0.55s cooldown, elevation fallback, shatterAt params, sound and dust', async () => {
  // Asleep swing does nothing.
  const asleep = createHarness();
  assert.equal(asleep.mission.swing(), false);

  // Driving swing does nothing.
  const driver = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.5, y: 0, z: MURAL_FRONT.z },
    driving: true,
  });
  await driver.mission.load();
  assert.equal(driver.mission.isAwake, true);
  assert.equal(driver.mission.swing(), false);
  assert.equal(driver.calls.shatterAt.length, 0);

  // Out-of-reach (> 3.2 m) swing does nothing.
  const h = createHarness({ startPos: { x: MURAL_FRONT.x + SWING_REACH + 0.6, y: 0, z: MURAL_FRONT.z } });
  await h.mission.load();
  assert.equal(h.mission.swing(), false);
  assert.equal(h.calls.shatterAt.length, 0);

  // In-reach direct hit triggers shatterAt(point, 0.72, 1.45, 260), sound, dust, and 0.55 s cooldown.
  h.movePlayer(MURAL_FRONT.x + 1.6, MURAL_FRONT.z);
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
  assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
  assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  assert.equal(h.calls.soundUnlocks, 1);
  assert.ok(h.calls.hammerHits.length >= 1);
  assert.ok(h.calls.concreteBreaks.length >= 1);
  assert.ok(h.calls.rubbleImpacts.length >= 1);
  assert.ok(h.calls.vfxBursts.length >= 1);

  // Immediate repeat swing blocked by 0.55 s cooldown.
  h.mission.update(0.1);
  assert.equal(h.mission.swing(), false);
  h.mission.update(SWING_COOLDOWN);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.calls.shatterAt.length, 2);

  // Third-person elevation fallback: camera pitched downward (below portraitBaseY = 2.50 m)
  // still hits portrait height when facing the mural on foot within 3.2 m.
  const fb = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.8, y: 0, z: MURAL_FRONT.z },
    raycastImpl: (raycaster, maxDist) => {
      if (raycaster.ray.origin.y < 2.50) return null;
      const point = new THREE.Vector3(MURAL_FRONT.x, raycaster.ray.origin.y, MURAL_FRONT.z);
      const dist = raycaster.ray.origin.distanceTo(point);
      if (dist > maxDist) return null;
      return { distance: dist, point, object: null };
    },
  });
  await fb.mission.load();
  fb.camera.position.set(MURAL_FRONT.x + 7.5, 2.2, MURAL_FRONT.z);
  fb.camera.lookAt(MURAL_FRONT.x + 1.8, 1.35, MURAL_FRONT.z);
  fb.camera.updateMatrixWorld(true);
  assert.equal(fb.mission.swing(), true);
  assert.ok(fb.calls.shatterAt[0].point.y >= 2.50);
});

test('block() moves capsule start/end, player.position, and player.group.position when intact, and opens centre below 30%', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 10, y: 0, z: MURAL_CENTER.z } });

  // No-op before awake.
  const centerInside = localToWorld(0, 1.2);
  h.movePlayer(centerInside.x, centerInside.z);
  assert.equal(h.mission.block(h.player), false);

  await h.mission.load();
  assert.equal(h.mission.isAwake, true);

  // Intact (>= 30%): central plinth/wall pushes player outward and syncs all 4 targets.
  h.movePlayer(centerInside.x, centerInside.z);
  h.player.velocity.set(-3, 0, 0);
  const blocked = h.mission.block(h.player);
  assert.equal(blocked, true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.capsule.start.z, h.player.position.z);
  assert.equal(h.player.capsule.end.x, h.player.position.x);
  assert.equal(h.player.capsule.end.z, h.player.position.z);
  assert.equal(h.player.group.position.x, h.player.position.x);
  assert.equal(h.player.group.position.z, h.player.position.z);

  // Push out must land strictly outside local maxZ + radius (1.82 + 0.32 = 2.14).
  const dx = h.player.position.x - MS_POS.x;
  const dz = h.player.position.z - MS_POS.z;
  const pushedLz = dx * Math.sin(MS_POS.yaw) + dz * Math.cos(MS_POS.yaw);
  assert.ok(pushedLz >= 2.14 - 1e-6, `expected pushed lz >= 2.14, got ${pushedLz}`);

  // Break mural below 30% intact: central opening becomes walkable while flanking wings remain blocked.
  h.mural.intactCount = Math.floor(h.mural.total * 0.25);
  h.movePlayer(centerInside.x, centerInside.z);
  assert.equal(h.mission.block(h.player), false);

  const wingInside = localToWorld(3.5, 1.2);
  h.movePlayer(wingInside.x, wingInside.z);
  assert.equal(h.mission.block(h.player), true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.group.position.z, h.player.position.z);

  // Driving ignores block().
  h.simulation.session.driving = true;
  h.movePlayer(wingInside.x, wingInside.z);
  assert.equal(h.mission.block(h.player), false);
});

test('reset() rebuilds mural and clears debris only when awake', async () => {
  const h = createHarness();
  assert.equal(h.mission.reset(), false);

  h.movePlayer(MURAL_CENTER.x + 25, MURAL_CENTER.z);
  await h.mission.load();
  h.mural.intactCount = 400;
  assert.equal(h.mission.reset(), true);
  assert.equal(h.calls.muralResets, 1);
  assert.equal(h.calls.vfxClears, 1);
  assert.equal(h.mural.intactCount, h.mural.total);

  // Sleep (> 75 m): reset() is ignored while asleep.
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.reset(), false);
  assert.equal(h.calls.muralResets, 1);
});
