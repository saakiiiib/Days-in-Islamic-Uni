import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  MURAL_CENTER,
  MURAL_FRONT,
  EXCAV_PITCH_MIN,
  EXCAV_PITCH_MAX,
  EXCAV_BOOM_ADJUST_RATE,
  EXCAVATOR_REACH,
  EXCAVATOR_START_POS,
  EXCAVATOR_BOARD_RADIUS,
  EXCAVATOR_SHATTER_PARAMS,
  EXCAVATOR_HIGH_RIP_SHATTER_PARAMS,
  PHYSICS_STEP,
  MURAL_PERF_PRESETS,
} from '../src/bongo/muralMission.js';
import { TravelCamera } from '../src/vehicle/camera.js';
import {
  excavatorLocalToWorld,
  createHarness,
} from './helpers/muralMissionHarness.js';

test('Step 4 lazy load: beco-excavator.glb is NOT loaded at Main Gate spawn (58.7m), mounts <52m at WORLD_PLACEMENTS.excavator, and adds stair ramp', async () => {
  const h = createHarness({ withHero: true });
  try {
    // Spawn at Main Gate (~58.7 m): zero excavator load.
    h.mission.update(PHYSICS_STEP);
    assert.equal(h.calls.loadExcavator, 0);
    assert.equal(h.calls.becoInits.length, 0);
    assert.equal(h.mission.excavator === null, true);
    assert.equal(h.mission.isDrivingExcavator, false);

    // Enter < 52 m preload band: loads beco-excavator, creates controller at WORLD_PLACEMENTS.excavator, registers stair ramp.
    h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
    h.mission.update(PHYSICS_STEP);
    await h.mission.loadPromise;

    assert.equal(h.calls.loadExcavator, 1);
    assert.equal(h.calls.becoInits.length, 1);
    assert.equal(h.calls.excavatorStairRamps.length, 1);
    assert.ok(h.mission.excavator);
    assert.equal(h.mission.excavator.root.parent === h.mission.group, true);
    assert.equal(h.mission.excavator.demolitionSystem === null, true);
    assert.ok(Math.abs(h.mission.excavator.root.position.x - EXCAVATOR_START_POS.x) < 1e-6);
    assert.ok(Math.abs(h.mission.excavator.root.position.z - EXCAVATOR_START_POS.z) < 1e-6);
    assert.equal(h.mission.isDrivingExcavator, false);
  } finally {
    h.dispose();
  }
});

test('Step 4 E board/exit priority works before tool unlock, hides player & hero when seated, and restores visibility on exit', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + EXCAVATOR_BOARD_RADIUS + 0.8, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  try {
    await h.mission.load();

    // Outside 5.0 m radius: tryInteract() returns false so campus vehicles can use E.
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.mission.isUnlocked, false);
    assert.equal(h.mission.hud.state.nearExcavator, false);
    assert.equal(h.mission.tryInteract(), false);

    // Inside 5.0 m without unlocking tool table: tryInteract() boards excavator (beating vans & tool table).
    h.movePlayer(EXCAVATOR_START_POS.x + 3.6, EXCAVATOR_START_POS.z);
    h.mission.update(0.05);
    assert.equal(h.mission.hud.state.nearExcavator, true);
    assert.equal(h.mission.tryInteract(), true);

    assert.equal(h.mission.isDrivingExcavator, true);
    assert.equal(h.mission.excavator.active, true);
    assert.equal(h.mission.isUnlocked, false);
    assert.equal(h.player.group.visible, false);
    assert.equal(h.mission.hero.group.visible, false);
    assert.equal(h.mission.hud.state.inExcavator, true);
    assert.equal(h.calls.excavatorChanges.length, 1);
    assert.equal(h.calls.excavatorChanges[0].active, true);

    // Driving keeps player.position synced to excavator while hiding both bodies.
    h.mission.setExcavatorControls({ forward: true });
    h.mission.update(0.05);
    h.mission.syncSeatedPlayer();
    assert.ok(Math.abs(h.player.position.x - h.mission.excavator.root.position.x) < 1e-6);
    assert.ok(Math.abs(h.player.position.z - h.mission.excavator.root.position.z) < 1e-6);
    assert.equal(h.player.speed, 0);
    assert.equal(h.player.grounded, true);
    assert.equal(h.player.group.visible, false);
    assert.equal(h.mission.hero.group.visible, false);

    // Second tryInteract() exits excavator cleanly to cab side and restores Hujur + tool anchor visibility.
    const expectedExit = h.mission.excavator.getExitSpot();
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(h.mission.isDrivingExcavator, false);
    assert.equal(h.mission.excavator.active, false);
    assert.ok(Math.abs(h.player.position.x - expectedExit.x) < 1e-6);
    assert.ok(Math.abs(h.player.position.z - expectedExit.z) < 1e-6);
    assert.equal(h.mission.hero.group.visible, true);
    assert.equal(h.player.group.visible, true);
    assert.equal(h.calls.excavatorChanges.length, 2);
    assert.equal(h.calls.excavatorChanges[1].active, false);
    assert.equal(h.calls.excavatorChanges[1].meta.notify, true);

    // Force-exit for R campus reset keeps position untouched when teleportToExit is false.
    h.movePlayer(h.mission.excavator.root.position.x + 1.0, h.mission.excavator.root.position.z);
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(h.mission.isDrivingExcavator, true);
    h.movePlayer(317.75, -68.66);
    assert.equal(h.mission.exitExcavator({ teleportToExit: false, notify: false }), true);
    assert.equal(h.mission.isDrivingExcavator, false);
    assert.equal(h.player.position.x, 317.75);
    assert.equal(h.calls.excavatorChanges[3].meta.notify, false);
  } finally {
    h.dispose();
  }
});

test('Step 4 live campus traffic & sleep safety: excavator NEVER calls simulation.setSuspended and auto-exits >75m', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.5, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  try {
    await h.mission.load();
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(h.mission.isDrivingExcavator, true);

    // Driving, aiming, and smashing never suspend Days campus simulation.
    h.mission.setExcavatorControls({ forward: true, left: true });
    h.mission.applyExcavatorLook({ dx: 20, dy: -30 });
    h.mission.setUsing(true);
    for (let i = 0; i < 4; i++) {
      h.mission.update(0.05);
      h.mission.syncSeatedPlayer();
    }
    assert.equal(h.calls.simSetSuspended.length, 0);
    assert.equal(h.mission.hud.state.visible, true);

    // Driving past 75 m sleep boundary cleanly auto-exits and restores campus player without setSuspended().
    h.mission.excavator.root.position.set(MURAL_CENTER.x + 80, 0, MURAL_CENTER.z);
    h.mission.syncSeatedPlayer();
    h.mission.update(0.05);
    assert.equal(h.mission.isDrivingExcavator, false);
    assert.equal(h.mission.excavator.active, false);
    assert.equal(h.mission.isAwake, false);
    assert.equal(h.mission.hero.group.visible, false);
    assert.equal(h.player.group.visible, true);
    assert.equal(h.mission.hud.state.visible, false);
    assert.equal(h.mission.group.visible, true);
    assert.equal(h.calls.simSetSuspended.length, 0);
  } finally {
    h.dispose();
  }
});

test('Step 4 isolated excavator camera: pitch clamps strictly to -0.4..1.0 rad without mutating TravelCamera', async () => {
  const travelCam = new TravelCamera(new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000), null);
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  try {
    await h.mission.load();

    travelCam.updateTravel(0.016, h.player, { dx: 0, dy: -5000 });
    const pitchBefore = travelCam.pitch;
    assert.ok(pitchBefore >= 0.1 && pitchBefore <= 1.05);

    assert.equal(h.mission.tryInteract(), true);

    // Aim far up -> EXCAV_PITCH_MAX (1.0 rad).
    h.mission.applyExcavatorLook({ dx: 0, dy: -5000 });
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MAX);

    // Aim far down -> EXCAV_PITCH_MIN (-0.4 rad), below TravelCamera's 0.1 rad floor.
    h.mission.applyExcavatorLook({ dx: 0, dy: 5000 });
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MIN);

    h.mission.update(0.05);
    const camDist = Math.hypot(
      h.camera.position.x - h.mission.excavator.root.position.x,
      h.camera.position.z - h.mission.excavator.root.position.z
    );
    assert.ok(camDist > 10 && camDist < 14, `expected boom chase distance ~12.2 m, got ${camDist}`);

    // TravelCamera remains untouched with [0.1, 1.05] clamp.
    travelCam.updateTravel(0.016, h.player, { dx: 0, dy: 5000 });
    assert.ok(travelCam.pitch >= 0.1 && travelCam.pitch <= 1.05);
    travelCam.updateTravel(0.016, h.player, { dx: 0, dy: -5000 });
    assert.ok(travelCam.pitch >= 0.1 && travelCam.pitch <= 1.05);
  } finally {
    h.dispose();
  }
});

test('Step 4 attacks & tracks: wall_smash/scoop use (1.05, 1.55, 320), pitch > 0.55 triggers high_rip (1.25, 1.75, 360), and driving pushes rubble', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  try {
    await h.mission.load();
    assert.equal(h.mission.tryInteract(), true);

    // Move excavator close to mural and fire standard attack via setUsing(true) (F / click).
    h.mission.excavator.root.position.set(MURAL_FRONT.x + 6.0, 0.015, MURAL_FRONT.z);
    h.mission.applyExcavatorLook({ dx: 0, dy: 100 }); // keep pitch <= 0.55
    assert.equal(h.mission.setUsing(true), true);
    assert.equal(h.calls.becoAttacks[0], 'wall_smash');

    h.mission.update(0.05);
    assert.equal(h.calls.shatterAt.length, 1);
    assert.deepEqual(
      {
        radiusM: h.calls.shatterAt[0].radiusM,
        forceScale: h.calls.shatterAt[0].forceScale,
        baseDamage: h.calls.shatterAt[0].baseDamage,
      },
      EXCAVATOR_SHATTER_PARAMS
    );
    assert.ok(h.calls.vfxBursts.length >= 1);
    assert.ok(h.calls.concreteBreaks.length >= 1);
    assert.ok(h.calls.rubbleImpacts.length >= 1);

    // Let first attack finish, pitch > 0.55, then trigger via Space (controls.jump) -> selects high_rip.
    h.mission.update(0.05);
    assert.equal(h.mission.excavator.attack.active, false);
    h.mission.applyExcavatorLook({ dx: 0, dy: -400 });
    assert.ok(h.mission.excavatorAimPitch > 0.55);
    h.mission.setExcavatorControls({ forward: true, jump: true });
    assert.equal(h.calls.becoAttacks[1], 'high_rip');

    h.mission.update(0.05);
    assert.equal(h.calls.shatterAt.length, 2);
    assert.deepEqual(
      {
        radiusM: h.calls.shatterAt[1].radiusM,
        forceScale: h.calls.shatterAt[1].forceScale,
        baseDamage: h.calls.shatterAt[1].baseDamage,
      },
      EXCAVATOR_HIGH_RIP_SHATTER_PARAMS
    );
    assert.ok(h.calls.pushChunks.length >= 1, 'expected moving tracks to call pushChunksInFootprint');
  } finally {
    h.dispose();
  }
});

test('Step 4 parked OBB & graceful fallback: block() pushes player out of parked tracks OBB, skips while seated, and null GLB keeps foot tools working', async () => {
  let h = null;
  let fallback = null;
  try {
    h = createHarness({
      startPos: { x: MURAL_CENTER.x + 12, y: 0, z: MURAL_CENTER.z },
      withHero: true,
    });
    await h.mission.load();

    // Parked excavator pushes on-foot player outside trackHalfW/trackHalfL + capsule radius.
    const insideTracks = excavatorLocalToWorld(h.mission.excavator, 0.9, 0.1);
    h.movePlayer(insideTracks.x, insideTracks.z);
    assert.equal(h.mission.block(h.player), true);
    assert.equal(h.player.capsule.start.x, h.player.position.x);
    assert.equal(h.player.capsule.end.z, h.player.position.z);
    assert.equal(h.player.group.position.x, h.player.position.x);
    assert.equal(h.mission.hero.group.position.x, h.player.position.x);

    const dx = h.player.position.x - h.mission.excavator.root.position.x;
    const dz = h.player.position.z - h.mission.excavator.root.position.z;
    const c = Math.cos(h.mission.excavator.yaw);
    const s = Math.sin(h.mission.excavator.yaw);
    const pushedLx = dx * c - dz * s;
    assert.ok(Math.abs(pushedLx) >= h.mission.excavator.trackHalfW + 0.32 - 1e-6);

    // While seated, block() returns false.
    h.movePlayer(EXCAVATOR_START_POS.x + 2.0, EXCAVATOR_START_POS.z);
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(h.mission.block(h.player), false);

    // Null beco-excavator.glb fails softly without breaking Step 1-3 mission.
    fallback = createHarness({
      startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
      withHero: true,
      excavatorNull: true,
    });
    assert.equal(await fallback.mission.load(), true);
    assert.equal(fallback.mission.excavator === null, true);
    assert.equal(fallback.mission.tryInteract(), false);
    fallback.unlockTools();
    assert.equal(fallback.mission.activeTool, 'hammer');
  } finally {
    fallback?.dispose();
    h?.dispose();
  }
});

test('Step 8A perf presets: touch=false selects desktop preset and overrides Voronoi constructor 120 cap', async () => {
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS), true);
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS.desktop), true);
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS.phone), true);
  assert.deepEqual(MURAL_PERF_PRESETS.desktop, {
    name: 'desktop',
    maxActiveDynamicChunks: 180,
    dynamicChunkCastShadow: false,
    debrisPool: 110,
    dustPool: 180,
    sprayDecalCap: 200,
  });
  assert.deepEqual(MURAL_PERF_PRESETS.phone, {
    name: 'phone',
    maxActiveDynamicChunks: 70,
    dynamicChunkCastShadow: false,
    debrisPool: 45,
    dustPool: 70,
    sprayDecalCap: 120,
  });

  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: false,
  });
  try {
    assert.equal(h.mission.perfPresetName, 'desktop');
    assert.deepEqual(h.mission.perfPreset, MURAL_PERF_PRESETS.desktop);
    assert.equal(await h.mission.load(), true);

    // Ordering guard: VoronoiMuralSystem sets 120 internally; desktop preset (180) must win last.
    assert.deepEqual(h.calls.maxActiveDynamicChunks, [120, 180]);
    assert.deepEqual(h.calls.debrisPoolInits, [{ debrisPool: 110, dustPool: 180 }]);
    assert.deepEqual(h.calls.groundSprayInits, [200]);
    assert.equal(h.mission.groundSpray.capacity, 200);
    assert.deepEqual(h.calls.muralInits, [
      { dynamicChunkCastShadow: false, wallCastShadow: true },
    ]);
    assert.deepEqual(h.calls.dynamicChunkShadowCalls, [false]);
    assert.equal(h.mural.wallMesh.castShadow, true);
    assert.equal(h.mural.detachedChunk.castShadow, false);
  } finally {
    h.dispose();
  }
});

test('Step 8A perf presets: touch=true selects phone preset with 70 cap, reduced pools/decals, and no dynamic chunk shadows', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: true,
  });
  try {
    assert.equal(h.mission.perfPresetName, 'phone');
    assert.deepEqual(h.mission.perfPreset, MURAL_PERF_PRESETS.phone);
    assert.equal(await h.mission.load(), true);

    // Ordering guard: VoronoiMuralSystem sets 120 internally; phone preset (70) must win last.
    assert.deepEqual(h.calls.maxActiveDynamicChunks, [120, 70]);
    assert.deepEqual(h.calls.debrisPoolInits, [{ debrisPool: 45, dustPool: 70 }]);
    assert.deepEqual(h.calls.groundSprayInits, [120]);
    assert.equal(h.mission.groundSpray.capacity, 120);
    assert.deepEqual(h.calls.muralInits, [
      { dynamicChunkCastShadow: false, wallCastShadow: true },
    ]);
    assert.deepEqual(h.calls.dynamicChunkShadowCalls, [false]);
    assert.equal(h.mural.wallMesh.castShadow, true);
    assert.equal(h.mural.detachedChunk.castShadow, false);
  } finally {
    h.dispose();
  }
});

test('Step 8A perf presets: explicit perfPreset overrides touch and invalid values fall back cleanly', async () => {
  let phoneOverride = null;
  let desktopOverride = null;
  let invalidFallback = null;
  try {
    phoneOverride = createHarness({
      startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
      touch: false,
      perfPreset: 'phone',
    });
    assert.equal(phoneOverride.mission.perfPresetName, 'phone');
    assert.deepEqual(phoneOverride.mission.perfPreset, MURAL_PERF_PRESETS.phone);
    assert.equal(await phoneOverride.mission.load(), true);
    assert.deepEqual(phoneOverride.calls.maxActiveDynamicChunks, [120, 70]);
    assert.deepEqual(phoneOverride.calls.debrisPoolInits, [{ debrisPool: 45, dustPool: 70 }]);
    assert.deepEqual(phoneOverride.calls.groundSprayInits, [120]);
    assert.equal(phoneOverride.mural.wallMesh.castShadow, true);
    assert.equal(phoneOverride.mural.detachedChunk.castShadow, false);

    desktopOverride = createHarness({
      startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
      touch: true,
      perfPreset: 'desktop',
    });
    assert.equal(desktopOverride.mission.perfPresetName, 'desktop');
    assert.deepEqual(desktopOverride.mission.perfPreset, MURAL_PERF_PRESETS.desktop);
    assert.equal(await desktopOverride.mission.load(), true);
    assert.deepEqual(desktopOverride.calls.maxActiveDynamicChunks, [120, 180]);
    assert.deepEqual(desktopOverride.calls.debrisPoolInits, [{ debrisPool: 110, dustPool: 180 }]);
    assert.deepEqual(desktopOverride.calls.groundSprayInits, [200]);
    assert.equal(desktopOverride.mural.wallMesh.castShadow, true);
    assert.equal(desktopOverride.mural.detachedChunk.castShadow, false);

    invalidFallback = createHarness({ touch: true, perfPreset: 'ultra-invalid' });
    assert.equal(invalidFallback.mission.perfPresetName, 'phone');
    assert.deepEqual(invalidFallback.mission.perfPreset, MURAL_PERF_PRESETS.phone);
  } finally {
    invalidFallback?.dispose();
    desktopOverride?.dispose();
    phoneOverride?.dispose();
  }
});

test('Step 8A source check: voronoiMural.ts keeps intact wallMesh shadow while gating dynamic chunks and sub-chunks', () => {
  const src = readFileSync(new URL('../src/bongo/mural/voronoiMural.ts', import.meta.url), 'utf8');
  assert.match(src, /dynamicChunkCastShadow\s*=\s*true/);
  assert.match(src, /setDynamicChunkCastShadow\(enabled:\s*boolean\):\s*void/);
  assert.match(src, /this\.wallMesh\.castShadow\s*=\s*true;/);
  assert.match(src, /m\.castShadow\s*=\s*this\.dynamicChunkCastShadow;/);
  assert.match(src, /mesh\.castShadow\s*=\s*this\.dynamicChunkCastShadow;/);
});

test('Playtest Fix 1c: phone excavator BOOM +/- touch controls span -0.4..1.0 rad and stand-off fallback hits low/high targets without double-hit', async () => {
  const probedHeights = [];
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
    touch: true,
    raycastImpl: (raycaster, maxDist) => {
      probedHeights.push(raycaster.ray.origin.y);
      const t = (MURAL_FRONT.x - raycaster.ray.origin.x) / (raycaster.ray.direction.x || -1e-6);
      if (t <= 0 || t > maxDist) return null;
      const point = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, t);
      if (point.y < 1.2 || point.y > 10.5) return null;
      return { distance: t, point, object: null };
    },
  });
  try {
    await h.mission.load();
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(typeof h.mission.hud.opts.onBoomAdjust, 'function');

    // Touch swipe pitch sensitivity (0.0052) spans full -0.4..1.0 rad range cleanly.
    const startPitch = h.mission.excavatorAimPitch;
    h.mission.applyExcavatorLook({ dx: 0, dy: -50 });
    assert.ok(Math.abs(h.mission.excavatorAimPitch - (startPitch + 50 * 0.0052)) < 1e-6);

    // Hold BOOM + to raise to EXCAV_PITCH_MAX (1.0 rad) and verify highRipReady toggles on.
    h.mission.hud.opts.onBoomAdjust(1);
    for (let i = 0; i < 20; i++) h.mission.update(0.08);
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MAX);
    assert.equal(h.mission.hud.state.highRipReady, true);

    // Hold BOOM - to lower to EXCAV_PITCH_MIN (-0.4 rad) and verify highRipReady toggles off.
    h.mission.hud.opts.onBoomAdjust(-1);
    for (let i = 0; i < 25; i++) h.mission.update(0.08);
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MIN);
    assert.equal(h.mission.hud.state.highRipReady, false);
    h.mission.hud.opts.onBoomAdjust(0);
    const heldPitch = h.mission.excavatorAimPitch;
    h.mission.update(0.1);
    assert.equal(h.mission.excavatorAimPitch, heldPitch);
    assert.ok(EXCAV_BOOM_ADJUST_RATE > 0 && EXCAVATOR_REACH === 8.5);

    // Simulate Bucket_Tip_Socket sweep missing during stand-off attacks (override beco.update).
    h.mission.excavator.root.position.set(MURAL_FRONT.x + 6.5, 0.015, MURAL_FRONT.z);
    h.mission.excavator.yaw = -Math.PI / 2;
    h.mission.exitExcavator({ teleportToExit: false, notify: false });
    h.mission.excavator.hydraulics.turretYaw = 0;
    h.movePlayer(h.mission.excavator.root.position.x, h.mission.excavator.root.position.z);
    assert.equal(h.mission.tryInteract(), true);

    const origUpdate = h.mission.excavator.update.bind(h.mission.excavator);
    let fakeElapsed = 0;
    h.mission.excavator.update = (dt, input, targets) => {
      void input;
      void targets;
      if (h.mission.excavator.attack.active) {
        fakeElapsed += dt;
        if (fakeElapsed >= 1.6) {
          h.mission.excavator.attack.active = false;
          fakeElapsed = 0;
        }
      } else {
        fakeElapsed = 0;
      }
    };

    // High-reach fallback smash at pitch = 1.0 rad hits upper mural via aim-ray peak fallback.
    h.mission.applyExcavatorLook({ dx: 0, dy: -1000 });
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MAX);
    assert.equal(h.mission.triggerExcavatorSmash(), true);
    assert.equal(h.calls.shatterAt.length, 0);
    for (let i = 0; i < 20; i++) h.mission.update(0.1);
    assert.equal(h.calls.shatterAt.length, 1);
    assert.equal(h.calls.shatterAt[0].radiusM, EXCAVATOR_HIGH_RIP_SHATTER_PARAMS.radiusM);
    assert.ok(h.calls.shatterAt[0].point.y > 5.0);

    // Low fallback smash at pitch = -0.4 rad hits lower mural.
    h.mission.applyExcavatorLook({ dx: 0, dy: 1000 });
    assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MIN);
    assert.equal(h.mission.triggerExcavatorSmash(), true);
    for (let i = 0; i < 20; i++) h.mission.update(0.1);
    assert.equal(h.calls.shatterAt.length, 2);
    assert.equal(h.calls.shatterAt[1].radiusM, EXCAVATOR_SHATTER_PARAMS.radiusM);
    assert.ok(h.calls.shatterAt[1].point.y < 3.5);
    assert.ok(probedHeights.length >= 2);

    // Restore original mock update (fires onBucketImpact directly): no double-hit on peak.
    h.mission.excavator.update = origUpdate;
    assert.equal(h.mission.triggerExcavatorSmash(), true);
    for (let i = 0; i < 12; i++) h.mission.update(0.1);
    assert.equal(h.calls.shatterAt.length, 3);
  } finally {
    h.dispose();
  }
});
