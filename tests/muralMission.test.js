import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  MURAL_CENTER,
  MURAL_FRONT,
  PHYSICS_STEP,
  PHYSICS_MAX_SUBSTEPS,
  SWING_REACH,
} from '../src/bongo/muralMission.js';
import {
  HERO_HITSTOP_NORMAL,
  HERO_HITSTOP_HEAVY,
} from '../src/bongo/muralHero.js';
import { batchMuralStructure } from '../src/bongo/world/batchMuralStructure.js';
import {
  MS_POS,
  disposeGltf,
  localToWorld,
  createHarness,
} from './helpers/muralMissionHarness.js';

test('distance hysteresis: no load at Main Gate (58.7m), preload <52m, wake <42m, sleep >75m keeps mural visible and preserves broken state', async () => {
  const h = createHarness();
  try {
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
    h.unlockTools();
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
  } finally {
    h.dispose();
  }
});

test('load failure or null asset cleans up, keeps static zero-point-mural visible, and allows retry', async () => {
  for (const opts of [{ nullAsset: 'structure' }, { nullAsset: 'fractured' }, { throwOnInit: true }]) {
    const h = createHarness(opts);
    try {
      h.movePlayer(MURAL_CENTER.x + 48, MURAL_CENTER.z);
      const ok1 = await h.mission.load();
      assert.equal(ok1, false);
      assert.equal(h.mission.status, 'failed');
      assert.equal(h.mission.isLoaded, false);
      assert.equal(h.mission.isAwake, false);
      assert.equal(h.mission.group.children.length, 0);
      assert.equal(h.mission.group.parent === null, true);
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
    } finally {
      h.dispose();
    }
  }
});

test('fixed-step physics caps Rapier substeps at 3 per frame at 1/60s', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z } });
  try {
    await h.mission.load();
    h.mission.update(0.1);
    assert.equal(h.calls.physicsSteps.length, PHYSICS_MAX_SUBSTEPS);
    for (const dt of h.calls.physicsSteps) {
      assert.equal(dt, PHYSICS_STEP);
    }
  } finally {
    h.dispose();
  }
});

test('swing() enforces awake, on-foot, 3.2m reach, 0.55s cooldown, elevation fallback, shatterAt params, sound and dust', async () => {
  let asleep = null;
  let driver = null;
  let h = null;
  let fb = null;
  try {
    // Asleep swing does nothing.
    asleep = createHarness();
    assert.equal(asleep.mission.swing(), false);

    // Driving swing does nothing.
    driver = createHarness({
      startPos: { x: MURAL_FRONT.x + 1.5, y: 0, z: MURAL_FRONT.z },
      driving: true,
    });
    await driver.mission.load();
    assert.equal(driver.mission.isAwake, true);
    assert.equal(driver.mission.swing(), false);
    assert.equal(driver.calls.shatterAt.length, 0);

    // Out-of-reach (> 3.2 m) swing does nothing.
    h = createHarness({ startPos: { x: MURAL_FRONT.x + SWING_REACH + 0.6, y: 0, z: MURAL_FRONT.z } });
    await h.mission.load();
    h.unlockTools({ resetAudio: true });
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
    fb = createHarness({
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
    fb.unlockTools({ resetAudio: true });
    fb.camera.position.set(MURAL_FRONT.x + 7.5, 2.2, MURAL_FRONT.z);
    fb.camera.lookAt(MURAL_FRONT.x + 1.8, 1.35, MURAL_FRONT.z);
    fb.camera.updateMatrixWorld(true);
    assert.equal(fb.mission.swing(), true);
    assert.ok(fb.calls.shatterAt[0].point.y >= 2.50);
  } finally {
    fb?.dispose();
    h?.dispose();
    driver?.dispose();
    asleep?.dispose();
  }
});

test('block() moves capsule start/end, player.position, and player.group.position when intact, and opens centre below 30%', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 10, y: 0, z: MURAL_CENTER.z } });
  try {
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
  } finally {
    h.dispose();
  }
});

test('reset() rebuilds mural and clears debris only when awake', async () => {
  const h = createHarness();
  try {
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
  } finally {
    h.dispose();
  }
});

test('batchMuralStructure merges only visible meshes grouped by (material.uuid, isSprayable) and keeps hidden geometries intact', () => {
  const root = new THREE.Group();
  try {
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
  } finally {
    disposeGltf({ scene: root });
  }
});

test('Step 2 lazy load: student-hero and sledgehammer are NOT requested at Main Gate spawn (58.7m) and load < 52m', async () => {
  const h = createHarness({ withHero: true });
  try {
    // Main Gate spawn (~58.7 m): zero hero, hammer, or Rapier loads; campus player stays visible.
    h.mission.update(PHYSICS_STEP);
    assert.equal(h.calls.loadDeps, 0);
    assert.equal(h.calls.loadHero, 0);
    assert.equal(h.calls.loadHammer, 0);
    assert.equal(h.mission.hero === null, true);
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
  } finally {
    h.dispose();
  }
});

test('Step 2 visual swap: hides Days player on foot <42m, syncs yaw+PI and locomotion clips, restores on sleep (>75m) or driving', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 25, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  try {
    h.player.yaw = 0.75;
    await h.mission.load();

    assert.equal(h.mission.isAwake, true);
    assert.equal(h.mission.hero.group.visible, true);
    assert.equal(h.player.group.visible, false);
    assert.ok(Math.abs(h.mission.hero.group.rotation.y - (0.75 + Math.PI)) < 1e-6);
    assert.equal(h.mission.activeTool, 'none');
    assert.equal(h.mission.hero.currentClip, 'Idle');

    // Unlock tools to verify hammer-holding locomotion clips (<0.15 idle, 0.15..2.6 walk, >2.6 run).
    h.unlockTools();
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
  } finally {
    h.dispose();
  }
});

test('Step 2 timed impact: swing defers shatterAt until t >= 0.47, applies local hitstop, and uses HammerHeavySmash on every 3rd swing', async () => {
  const h = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
    withHero: true,
  });
  try {
    h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
    h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
    h.camera.updateMatrixWorld(true);
    await h.mission.load();
    h.unlockTools();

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
  } finally {
    h.dispose();
  }
});

test('Step 2 graceful fallback: hero load failure keeps Days player visible and Step 1 swing; hammerNull keeps hero mounted', async () => {
  for (const { expectHero, ...opts } of [
    { withHero: true, heroNull: true, expectHero: false },
    { withHero: true, throwOnHero: true, expectHero: false },
    { withHero: true, hammerNull: true, expectHero: true },
  ]) {
    const h = createHarness({
      startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
      ...opts,
    });
    try {
      h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
      h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
      h.camera.updateMatrixWorld(true);

      const ok = await h.mission.load();
      assert.equal(ok, true);
      assert.equal(h.calls.loadDeps, 1);
      assert.equal(h.calls.loadHero, 1);
      assert.equal(h.calls.loadHammer, 1);
      assert.equal(h.mission.isLoaded, true);
      assert.equal(h.mission.isAwake, true);

      if (!expectHero) {
        assert.equal(h.mission.hero === null, true);
        assert.equal(h.player.group.visible, true);
        h.unlockTools();

        // Step 1 instant-hit swing still works seamlessly.
        assert.equal(h.mission.swing(), true);
        assert.equal(h.calls.shatterAt.length, 1);
        assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
        assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
        assert.equal(h.calls.shatterAt[0].baseDamage, 260);
      } else {
        // Step 3+ optional tools: hammerNull keeps hero mounted with breaker/spray intact.
        assert.equal(h.mission.hero !== null, true);
        assert.equal(h.mission.hero.hammerHolder === null, true);
        assert.equal(h.mission.hero.breakerHolder !== null, true);
        assert.equal(h.mission.hero.sprayHolder !== null, true);
        assert.equal(h.mission.hero.group.visible, true);
        assert.equal(h.player.group.visible, false);
        h.unlockTools();

        // Timed hero swing path defers shatterAt until t >= 0.47 (0.60s / 1.2s = 0.50).
        assert.equal(h.mission.swing(), true);
        assert.equal(h.mission.hero.activeSwingClip, 'HammerSwing');
        assert.equal(h.calls.shatterAt.length, 0);
        for (let i = 0; i < 6; i++) h.mission.update(0.1);
        assert.equal(h.calls.shatterAt.length, 1);
        assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
        assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
        assert.equal(h.calls.shatterAt[0].baseDamage, 260);
      }
    } finally {
      h.dispose();
    }
  }
});
