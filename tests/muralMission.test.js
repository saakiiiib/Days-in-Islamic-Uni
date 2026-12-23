import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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
import {
  createMuralHero,
  HERO_HITSTOP_NORMAL,
  HERO_HITSTOP_HEAVY,
} from '../src/bongo/muralHero.js';
import {
  batchMuralStructure,
  MURAL_HIDE_PATTERN,
  MURAL_SPRAYABLE_PATTERN,
} from '../src/bongo/world/batchMuralStructure.js';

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

function createMockHeroGlb({ includeWeaponSocket = true, includeHandRSocket = true } = {}) {
  const scene = new THREE.Group();
  const rig = new THREE.Group();
  rig.name = 'StudentRig';
  rig.userData = {
    hammer_swing_active_start_t: 0.47,
    hammer_heavy_active_start_t: 0.47,
    hammer_swing_hitstop_ms: 85,
    hammer_heavy_hitstop_ms: 120,
    walk_anim_ref_speed_mps: 1.7644,
    run_anim_ref_speed_mps: 4.4972,
  };
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.3), new THREE.MeshStandardMaterial());
  body.name = 'StudentHero_Mesh';
  rig.add(body);
  if (includeWeaponSocket) {
    const ws = new THREE.Object3D();
    ws.name = 'Weapon_Socket';
    rig.add(ws);
  }
  if (includeHandRSocket) {
    const hs = new THREE.Object3D();
    hs.name = 'Hand_R_Socket';
    rig.add(hs);
  }
  scene.add(rig);

  const makeClip = (name, duration) =>
    new THREE.AnimationClip(name, duration, [
      new THREE.NumberKeyframeTrack('StudentRig.position[y]', [0, duration], [0, 0]),
    ]);

  return {
    scene,
    animations: [
      makeClip('HammerIdle', 2.0),
      makeClip('HammerWalk', 1.067),
      makeClip('HammerRun', 0.667),
      makeClip('HammerSwing', 1.2),
      makeClip('HammerHeavySmash', 1.5),
      makeClip('Idle', 2.367),
      makeClip('Walk', 1.067),
      makeClip('Run', 0.667),
    ],
  };
}

function createMockHammerGlb() {
  const scene = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), new THREE.MeshStandardMaterial({ metalness: 0.8 }));
  head.name = 'Sledge_ForgedHead';
  scene.add(head);
  return { scene, animations: [] };
}

function createHarness({
  startPos = { x: 317.75, y: 0, z: -68.66 }, // Main Gate exterior spawn (~58.7 m from mural)
  driving = false,
  nullAsset = null,
  throwOnInit = false,
  raycastImpl = null,
  totalShards = 936,
  retryCooldownSec = 0,
  withHero = false,
  heroNull = false,
  hammerNull = false,
  throwOnHero = false,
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
    yaw: 0,
    speed: 0,
    capsule: {
      start: new THREE.Vector3(startPos.x, startPos.y + 0.32, startPos.z),
      end: new THREE.Vector3(startPos.x, startPos.y + 1.43, startPos.z),
      radius: 0.32,
    },
    group: {
      position: new THREE.Vector3(startPos.x, startPos.y, startPos.z),
      visible: true,
    },
  };

  const simulation = {
    player,
    entity: player,
    session: { driving },
  };

  const calls = {
    loadDeps: 0,
    loadHero: 0,
    loadHammer: 0,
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
        loadStudentHeroGltf: async () => {
          calls.loadHero++;
          if (throwOnHero) throw new Error('hero load failed');
          if (!withHero || heroNull) return null;
          return createMockHeroGlb();
        },
        loadSledgehammerGltf: async () => {
          calls.loadHammer++;
          if (!withHero || hammerNull) return null;
          return createMockHammerGlb();
        },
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
  for (let i = 0; i < 5; i++) h.mission.update(0.1);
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

async function parseRealMuralStructureGlb() {
  const glbBuffer = readFileSync(new URL('../public/assets/models/mural-structure.glb', import.meta.url));
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  // Node has no DOM image decoder; stub createImageBitmap (matching mainGate.test.js / shuttle.test.js).
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader();
    const arrayBuffer = glbBuffer.buffer.slice(glbBuffer.byteOffset, glbBuffer.byteOffset + glbBuffer.byteLength);
    return await loader.parseAsync(arrayBuffer, '');
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

test('batchMuralStructure merges only visible meshes grouped by (material.uuid, isSprayable) and keeps hidden geometries intact', () => {
  const root = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({ name: 'SharedStone' });
  const otherMat = new THREE.MeshStandardMaterial({ name: 'TrimMetal' });

  const hiddenGeo = new THREE.BoxGeometry(1, 1, 1);
  let hiddenDisposed = 0;
  hiddenGeo.addEventListener('dispose', () => { hiddenDisposed++; });
  const hiddenMesh = new THREE.Mesh(hiddenGeo, sharedMat);
  hiddenMesh.name = 'COL_Mural_Step1';
  hiddenMesh.visible = false;
  root.add(hiddenMesh);

  const hiddenGroup = new THREE.Group();
  hiddenGroup.name = 'Mural_Tile_001';
  hiddenGroup.visible = false;
  const tilePrimA = new THREE.Mesh(hiddenGeo, sharedMat);
  tilePrimA.name = 'Mural_Tile_001_1';
  const tilePrimB = new THREE.Mesh(hiddenGeo, otherMat);
  tilePrimB.name = 'Mural_Tile_001_2';
  hiddenGroup.add(tilePrimA, tilePrimB);
  root.add(hiddenGroup);

  const sprayA = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), sharedMat);
  sprayA.name = 'Mural_Step1_RedRiser';
  const sprayB = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), sharedMat);
  sprayB.name = 'Mural_Plinth_Tier1';
  sprayB.position.x = 2;

  const nonSprayA = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5), sharedMat);
  nonSprayA.name = 'Mural_Frame_Left_1';
  const nonSprayB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5), sharedMat);
  nonSprayB.name = 'Mural_Frame_Right_1';
  nonSprayB.position.x = 3;

  const trimA = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), otherMat);
  trimA.name = 'Mural_LightBar_L';
  const trimB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), otherMat);
  trimB.name = 'Mural_LightBar_R';
  root.add(sprayA, sprayB, nonSprayA, nonSprayB, trimA, trimB);

  const { sprayableMeshes, stats } = batchMuralStructure(root, {
    sprayableMeshes: [sprayA, sprayB],
  });
  assert.equal(stats.rawNodes, 8);
  assert.equal(stats.hiddenNodesSkipped, 2);
  assert.equal(stats.rawMeshes, 9);
  assert.equal(stats.hiddenSkipped, 3);
  assert.equal(stats.visibleInputMeshes, 6);
  assert.equal(stats.visibleMergedDrawCalls, 3);
  assert.equal(sprayableMeshes.length, 1);
  assert.equal(sprayableMeshes[0].userData.isSprayable, true);
  assert.equal(sprayableMeshes[0].castShadow, true);
  assert.equal(sprayableMeshes[0].receiveShadow, true);
  assert.equal(hiddenDisposed, 0);
});

test('real mural-structure.glb batches 423 nodes (83 visible) down to <=16 draw calls preserving COL_* and Step/Plinth sprayables, and mural-shards.json has 936 shards', async () => {
  const gltf = await parseRealMuralStructureGlb();
  const colliders = [];
  const sprayableMeshes = [];

  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (/^COL_/i.test(obj.name)) {
      colliders.push(obj.name);
      obj.visible = false;
      return;
    }
    if (MURAL_HIDE_PATTERN.test(obj.name)) {
      obj.visible = false;
      return;
    }
    if (MURAL_SPRAYABLE_PATTERN.test(obj.name)) sprayableMeshes.push(obj);
  });

  const { sprayableMeshes: batchedSprayable, stats } = batchMuralStructure(gltf.scene, {
    sprayableMeshes,
  });

  assert.equal(colliders.length, 11);
  assert.equal(stats.rawNodes, 423);
  assert.ok(stats.hiddenNodesSkipped >= 250, `expected hiddenNodesSkipped >= 250, got ${stats.hiddenNodesSkipped}`);
  assert.ok(stats.hiddenSkipped >= 250, `expected hiddenSkipped >= 250, got ${stats.hiddenSkipped}`);
  assert.equal(stats.visibleInputMeshes, 83);
  assert.ok(stats.visibleMergedDrawCalls <= 16, `expected <= 16 draw calls, got ${stats.visibleMergedDrawCalls}`);
  assert.ok(batchedSprayable.length >= 1, `expected >= 1 sprayable mesh, got ${batchedSprayable.length}`);

  let visibleMeshes = 0;
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    let cur = obj;
    let visible = true;
    while (cur) {
      if (cur.visible === false) { visible = false; break; }
      if (cur === gltf.scene) break;
      cur = cur.parent;
    }
    if (!visible) return;
    visibleMeshes++;
    assert.equal(obj.castShadow, true);
    assert.equal(obj.receiveShadow, true);
  });
  assert.equal(visibleMeshes, stats.visibleMergedDrawCalls);

  const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/mural-shards.json', import.meta.url), 'utf8'));
  assert.equal(manifest.count, 936);
  assert.equal(manifest.shards.length, 936);
});

async function parseRealGlb(relativePath) {
  const glbBuffer = readFileSync(new URL(relativePath, import.meta.url));
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader();
    const arrayBuffer = glbBuffer.buffer.slice(glbBuffer.byteOffset, glbBuffer.byteOffset + glbBuffer.byteLength);
    return await loader.parseAsync(arrayBuffer, '');
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

test('Step 2 lazy load: student-hero and sledgehammer are NOT requested at Main Gate spawn (58.7m) and load < 52m', async () => {
  const h = createHarness({ withHero: true });

  // Main Gate spawn (~58.7 m): zero hero, hammer, or Rapier loads; campus player stays visible.
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadDeps, 0);
  assert.equal(h.calls.loadHero, 0);
  assert.equal(h.calls.loadHammer, 0);
  assert.equal(h.mission.hero, null);
  assert.equal(h.player.group.visible, true);

  // Enter < 52 m preload band (still >= 42 m wake): loads hero & hammer but keeps hero hidden until awake.
  h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;
  assert.equal(h.calls.loadHero, 1);
  assert.equal(h.calls.loadHammer, 1);
  assert.ok(h.mission.hero);
  assert.equal(h.mission.hero.socketName, 'Weapon_Socket');
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.player.group.visible, true);
});

test('Step 2 visual swap: hides Days player on foot <42m, syncs yaw+PI and locomotion clips, restores on sleep (>75m) or driving', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 25, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  h.player.yaw = 0.75;
  await h.mission.load();

  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.hero.group.visible, true);
  assert.equal(h.player.group.visible, false);
  assert.ok(Math.abs(h.mission.hero.group.rotation.y - (0.75 + Math.PI)) < 1e-6);

  // Locomotion clips follow player.speed thresholds (<0.15 idle, 0.15..2.6 walk, >2.6 run).
  h.player.speed = 0.05;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerIdle');

  h.player.speed = 1.4;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerWalk');

  h.player.speed = 3.8;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerRun');

  // Boarding a vehicle while awake restores campus player, hides hero, and cancels any mid-swing.
  h.player.speed = 0;
  h.mission.update(0.05);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.isSwinging, true);
  h.simulation.session.driving = true;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.mission.hero.isSwinging, false);
  assert.equal(h.player.group.visible, true);

  // Dismounting while still awake swaps back to hero.
  h.simulation.session.driving = false;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.group.visible, true);
  assert.equal(h.player.group.visible, false);

  // Walking > 75 m sleeps, restores campus player, hides hero, and keeps muralGroup visible.
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(0.05);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.player.group.visible, true);
  assert.equal(h.mission.group.visible, true);
});

test('Step 2 timed impact: swing defers shatterAt until t >= 0.47, applies local hitstop, and uses HammerHeavySmash on every 3rd swing', async () => {
  const h = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
    withHero: true,
  });
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  await h.mission.load();

  // Swing #1 (normal, HammerSwing 1.2s, impact at t >= 0.47 -> 0.564s): no immediate shatter on click.
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerSwing');
  assert.equal(h.calls.shatterAt.length, 0);

  // Rapid clicks mid-swing are ignored.
  assert.equal(h.mission.swing(), false);

  // Advance 0.50s (t = 0.417 < 0.47): still no shatter.
  for (let i = 0; i < 5; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 0);

  // Advance 0.10s (t = 0.50 >= 0.47): fires exactly once with normal params + 0.085s local hitstop.
  h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
  assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
  assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  assert.ok(Math.abs(h.mission.hero.hitstopRemaining - HERO_HITSTOP_NORMAL) < 1e-6);

  // Advance through hitstop (0.085s) + remainder of 1.2s clip without double-firing impact.
  h.mission.update(0.05);
  assert.ok(h.mission.hero.hitstopRemaining > 0);
  for (let i = 0; i < 8; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.mission.hero.isSwinging, false);

  // Swing #2 (normal): complete full clip.
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerSwing');
  for (let i = 0; i < 15; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 2);
  assert.equal(h.mission.hero.isSwinging, false);

  // Swing #3 (heavy, HammerHeavySmash 1.5s, impact at t >= 0.47 -> 0.705s).
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerHeavySmash');
  assert.equal(h.calls.shatterAt.length, 2);

  // 0.70s / 1.5s = 0.4667 < 0.47 -> not yet fired.
  for (let i = 0; i < 7; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 2);

  // +0.05s -> 0.75s / 1.5s = 0.50 >= 0.47 -> fires with heavy shatter params + 0.120s local hitstop.
  h.mission.update(0.05);
  assert.equal(h.calls.shatterAt.length, 3);
  assert.equal(h.calls.shatterAt[2].radiusM, 0.85);
  assert.equal(h.calls.shatterAt[2].forceScale, 1.85);
  assert.equal(h.calls.shatterAt[2].baseDamage, 340);
  assert.ok(Math.abs(h.mission.hero.hitstopRemaining - HERO_HITSTOP_HEAVY) < 1e-6);
});

test('Step 2 graceful fallback: hero or hammer load failure keeps Days player visible and preserves Step 1 instant swing', async () => {
  for (const opts of [
    { withHero: true, heroNull: true },
    { withHero: true, hammerNull: true },
    { withHero: true, throwOnHero: true },
  ]) {
    const h = createHarness({
      startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
      ...opts,
    });
    h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
    h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
    h.camera.updateMatrixWorld(true);

    const ok = await h.mission.load();
    assert.equal(ok, true);
    assert.equal(h.mission.isLoaded, true);
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.mission.hero, null);
    assert.equal(h.player.group.visible, true);

    // Step 1 instant-hit swing still works seamlessly.
    assert.equal(h.mission.swing(), true);
    assert.equal(h.calls.shatterAt.length, 1);
    assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
    assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
    assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  }
});

test('Step 2 real assets: student-hero.glb has Hand_R_Socket, Weapon_Socket, HammerSwing, HammerHeavySmash and mounts sledgehammer.glb with shadows', async () => {
  const heroGltf = await parseRealGlb('../public/assets/models/student-hero.glb');
  const hammerGltf = await parseRealGlb('../public/assets/models/sledgehammer.glb');

  assert.ok(heroGltf.scene.getObjectByName('Hand_R_Socket'), 'Hand_R_Socket exists');
  assert.ok(heroGltf.scene.getObjectByName('Weapon_Socket'), 'Weapon_Socket exists');
  assert.ok(heroGltf.scene.getObjectByName('StudentHero_Mesh'), 'StudentHero_Mesh exists');

  const clipNames = heroGltf.animations.map((a) => a.name);
  for (const required of [
    'HammerIdle',
    'HammerWalk',
    'HammerRun',
    'HammerSwing',
    'HammerHeavySmash',
    'Idle',
    'Walk',
    'Run',
  ]) {
    assert.ok(clipNames.includes(required), `missing animation clip ${required}`);
  }

  const hero = createMuralHero({ heroGltf, hammerGltf });
  assert.ok(hero);
  assert.equal(hero.socketName, 'Weapon_Socket');
  assert.equal(hero.hammerHolder.parent, hero.socket);

  const heroMeshNode = heroGltf.scene.getObjectByName('StudentHero_Mesh');
  let heroMeshes = 0;
  heroMeshNode.traverse((obj) => {
    if (!obj.isMesh) return;
    heroMeshes++;
    assert.equal(obj.castShadow, true);
    assert.equal(obj.receiveShadow, true);
  });
  assert.ok(heroMeshes >= 1, 'StudentHero_Mesh contains skinned mesh primitives with shadows enabled');

  let hammerMeshes = 0;
  hammerGltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    hammerMeshes++;
    assert.equal(obj.castShadow, true);
    assert.equal(obj.receiveShadow, true);
  });
  assert.ok(hammerMeshes >= 1, 'sledgehammer.glb contains meshes with shadows enabled');
});

