import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  MURAL_CENTER,
  MURAL_FRONT,
  TOOL_TABLE_POS,
  PHYSICS_STEP,
  SWING_REACH,
  BREAKER_TICK_SEC,
  BREAKER_SHATTER_PARAMS,
  SPRAY_DECAL_CAP,
  SPRAY_REACH,
  SPRAY_RADIUS_PX,
} from '../src/bongo/muralMission.js';
import {
  TABLE_YAW,
  tableLocalToWorld,
  createHarness,
} from './helpers/muralMissionHarness.js';

test('Step 3 lazy load: tool-table, concrete-breaker, spray-can, and muralHud are NOT loaded at Main Gate spawn (58.7m) and load < 52m', async () => {
  const h = createHarness({ withHero: true });
  try {
    h.mission.update(PHYSICS_STEP);
    assert.equal(h.calls.loadDeps, 0);
    assert.equal(h.calls.loadTable, 0);
    assert.equal(h.calls.loadBreaker, 0);
    assert.equal(h.calls.loadSpray, 0);
    assert.equal(h.calls.loadHud, 0);
    assert.equal(h.mission.toolTable === null, true);
    assert.equal(h.mission.groundSpray === null, true);
    assert.equal(h.mission.hud === null, true);

    h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
    h.mission.update(PHYSICS_STEP);
    await h.mission.loadPromise;

    assert.equal(h.calls.loadTable, 1);
    assert.equal(h.calls.loadBreaker, 1);
    assert.equal(h.calls.loadSpray, 1);
    assert.equal(h.calls.loadHud, 1);
    assert.ok(h.mission.toolTable);
    assert.equal(h.mission.toolTable.placement.root.parent === h.mission.group, true);
    assert.deepEqual(
      h.calls.tableMounts.map((m) => [m.kind, m.scale]),
      [
        ['hammer', 1.0],
        ['breaker', 1.1],
        ['spray', 1.65],
      ]
    );
    assert.ok(h.mission.groundSpray);
    assert.equal(h.mission.groundSpray.capacity, SPRAY_DECAL_CAP);
    assert.ok(h.mission.hud);
    assert.equal(h.mission.hud.state.visible, false);
  } finally {
    h.dispose();
  }
});

test('Step 3 empty-handed start, E unlock/priority at tool table, and rotated tool-table OBB in block()', async () => {
  const h = createHarness({
    startPos: { x: TOOL_TABLE_POS.x + TOOL_TABLE_POS.interactRadius + 0.8, y: 0, z: TOOL_TABLE_POS.z },
    withHero: true,
    tableColliders: [
      { name: 'COL_ToolTable', center: [TOOL_TABLE_POS.x, 0.43, TOOL_TABLE_POS.z], halfExtents: [1.0, 0.43, 0.45], yaw: TABLE_YAW },
    ],
  });
  try {
    await h.mission.load();

    // Starts awake, empty-handed, all 3 tool meshes hidden, unarmed locomotion clips.
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.mission.isUnlocked, false);
    assert.equal(h.mission.activeTool, 'none');
    assert.equal(h.calls.addedColliders.length, 3);
    assert.equal(h.mission.hero.hammerHolder.visible, false);
    assert.equal(h.mission.hero.breakerHolder.visible, false);
    assert.equal(h.mission.hero.sprayHolder.visible, false);
    assert.equal(h.mission.hero.currentClip, 'Idle');

    h.player.speed = 1.4;
    h.mission.update(0.05);
    assert.equal(h.mission.hero.currentClip, 'Walk');
    h.player.speed = 3.8;
    h.mission.update(0.05);
    assert.equal(h.mission.hero.currentClip, 'Run');
    h.player.speed = 0;

    // All tool actions are rejected while locked.
    assert.equal(h.mission.swing(), false);
    assert.equal(h.mission.setUsing(true), false);
    assert.equal(h.mission.selectTool('hammer'), false);
    assert.equal(h.mission.cycleTool(), false);

    // Outside 2.4 m radius: tryInteract() returns false so E stays available for vehicles.
    assert.equal(h.mission.tryInteract(), false);
    assert.equal(h.mission.isUnlocked, false);
    assert.equal(h.calls.toasts.length, 0);

    // Inside 2.4 m radius: E unlocks all 3 tools, hides table props, equips hammer, shows toast.
    h.movePlayer(TOOL_TABLE_POS.x + 1.8, TOOL_TABLE_POS.z);
    h.mission.update(0.05);
    assert.equal(h.mission.hud.state.nearTable, true);
    assert.equal(h.mission.tryInteract(), true);
    assert.equal(h.mission.isUnlocked, true);
    assert.equal(h.mission.activeTool, 'hammer');
    assert.equal(h.mission.hero.hammerHolder.visible, true);
    assert.equal(h.mission.hero.breakerHolder.visible, false);
    assert.equal(h.mission.hero.sprayHolder.visible, false);
    assert.deepEqual(h.calls.tableTaken, [
      { kind: 'hammer', taken: true },
      { kind: 'breaker', taken: true },
      { kind: 'spray', taken: true },
    ]);
    assert.equal(h.calls.toasts.length, 1);
    assert.equal(h.mission.hud.state.nearTable, false);
    // Already unlocked -> E is no longer consumed by tool table.
    assert.equal(h.mission.tryInteract(), false);

    // Rotated tool-table OBB pushes player outward and syncs capsule, position, group, and hero.
    const insideTable = tableLocalToWorld(0, 0.15);
    h.movePlayer(insideTable.x, insideTable.z);
    h.player.velocity.set(-Math.sin(TABLE_YAW) * 2, 0, -Math.cos(TABLE_YAW) * 2);
    assert.equal(h.mission.block(h.player), true);
    assert.equal(h.player.capsule.start.x, h.player.position.x);
    assert.equal(h.player.capsule.start.z, h.player.position.z);
    assert.equal(h.player.capsule.end.x, h.player.position.x);
    assert.equal(h.player.capsule.end.z, h.player.position.z);
    assert.equal(h.player.group.position.x, h.player.position.x);
    assert.equal(h.player.group.position.z, h.player.position.z);
    assert.equal(h.mission.hero.group.position.x, h.player.position.x);
    assert.equal(h.mission.hero.group.position.z, h.player.position.z);

    const dx = h.player.position.x - TOOL_TABLE_POS.x;
    const dz = h.player.position.z - TOOL_TABLE_POS.z;
    const pushedLz = dx * Math.sin(TABLE_YAW) + dz * Math.cos(TABLE_YAW);
    assert.ok(pushedLz >= 0.45 + 0.32 - 1e-6, `expected table pushed lz >= 0.77, got ${pushedLz}`);
  } finally {
    h.dispose();
  }
});

test('Step 3 tool switching (1/2/3), sockets, clips, and driving/sleep guards', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  try {
    await h.mission.load();

    assert.equal(h.mission.selectTool('breaker'), false);
    h.unlockTools();

    assert.equal(h.mission.activeTool, 'hammer');
    assert.equal(h.mission.hero.socketName, 'Weapon_Socket');
    assert.equal(h.mission.hero.hammerHolder.parent.name, 'Weapon_Socket');
    assert.equal(h.mission.hero.currentClip, 'HammerIdle');

    // Switch to breaker: Weapon_Socket, BreakerHold paused at t=0 when idle, unpaused when using.
    assert.equal(h.mission.selectTool('breaker'), true);
    assert.equal(h.mission.hero.breakerSocketName, 'Weapon_Socket');
    assert.equal(h.mission.hero.breakerHolder.parent.name, 'Weapon_Socket');
    assert.equal(h.mission.hero.hammerHolder.visible, false);
    assert.equal(h.mission.hero.breakerHolder.visible, true);
    assert.equal(h.mission.hero.sprayHolder.visible, false);
    assert.equal(h.mission.hero.currentClip, 'BreakerHold');
    assert.equal(h.mission.hero.actions.BreakerHold.paused, true);
    assert.equal(h.mission.hero.actions.BreakerHold.time, 0);

    h.mission.setUsing(true);
    assert.equal(h.mission.hero.actions.BreakerHold.paused, false);
    h.mission.setUsing(false);
    assert.equal(h.mission.hero.actions.BreakerHold.paused, true);

    // Moving with breaker uses HammerWalk / HammerRun.
    h.player.speed = 1.4;
    h.mission.update(0.05);
    assert.equal(h.mission.hero.currentClip, 'HammerWalk');
    h.player.speed = 3.8;
    h.mission.update(0.05);
    assert.equal(h.mission.hero.currentClip, 'HammerRun');
    h.player.speed = 0;

    // Switch to spray: Hand_R_Socket, SprayPaint clip, only spray mesh visible.
    assert.equal(h.mission.selectTool('spray'), true);
    assert.equal(h.mission.hero.spraySocketName, 'Hand_R_Socket');
    assert.equal(h.mission.hero.sprayHolder.parent.name, 'Hand_R_Socket');
    assert.equal(h.mission.hero.hammerHolder.visible, false);
    assert.equal(h.mission.hero.breakerHolder.visible, false);
    assert.equal(h.mission.hero.sprayHolder.visible, true);
    assert.equal(h.mission.hero.currentClip, 'SprayPaint');

    // cycleTool() loops spray -> hammer -> breaker -> spray.
    assert.equal(h.mission.cycleTool(), true);
    assert.equal(h.mission.activeTool, 'hammer');
    assert.equal(h.mission.cycleTool(), true);
    assert.equal(h.mission.activeTool, 'breaker');
    assert.equal(h.mission.cycleTool(), true);
    assert.equal(h.mission.activeTool, 'spray');

    // Driving and sleep block switching.
    h.simulation.session.driving = true;
    assert.equal(h.mission.selectTool('hammer'), false);
    h.simulation.session.driving = false;
    h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
    h.mission.update(0.05);
    assert.equal(h.mission.isAwake, false);
    assert.equal(h.mission.selectTool('hammer'), false);
  } finally {
    h.dispose();
  }
});

test('Step 3 concrete breaker fires at 0.14s ticks with 3.2m reach and stops on release or driving', async () => {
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
    assert.equal(h.mission.selectTool('breaker'), true);

    // Immediate pulse on hold with breaker shatter params (0.48, 1.15, 220).
    assert.equal(h.mission.setUsing(true), true);
    assert.equal(h.calls.shatterAt.length, 1);
    assert.equal(h.calls.shatterAt[0].radiusM, BREAKER_SHATTER_PARAMS.radiusM);
    assert.equal(h.calls.shatterAt[0].forceScale, BREAKER_SHATTER_PARAMS.forceScale);
    assert.equal(h.calls.shatterAt[0].baseDamage, BREAKER_SHATTER_PARAMS.baseDamage);
    assert.ok(h.calls.vfxBursts.length >= 1);
    assert.ok(h.calls.concreteBreaks.length >= 1);
    assert.ok(h.calls.rubbleImpacts.length >= 1);

    // Wait 0.10 s (< 0.14 s): no second pulse yet.
    h.mission.update(0.1);
    assert.equal(h.calls.shatterAt.length, 1);

    // Advance +0.05 s (0.15 s >= 0.14 s): second pulse fires.
    h.mission.update(0.05);
    assert.equal(h.calls.shatterAt.length, 2);

    // Out of 3.2 m reach: no shatter while holding.
    h.movePlayer(MURAL_FRONT.x + SWING_REACH + 0.8, MURAL_FRONT.z);
    h.mission.update(BREAKER_TICK_SEC + 0.02);
    assert.equal(h.calls.shatterAt.length, 2);

    // Return inside reach and release: no further pulses.
    h.movePlayer(MURAL_FRONT.x + 1.6, MURAL_FRONT.z);
    h.mission.setUsing(false);
    for (let i = 0; i < 5; i++) h.mission.update(0.1);
    assert.equal(h.calls.shatterAt.length, 2);

    // Holding breaker then boarding a vehicle stops drilling cleanly.
    assert.equal(h.mission.setUsing(true), true);
    assert.equal(h.mission.isUsingTool, true);
    h.simulation.session.driving = true;
    h.mission.update(0.05);
    assert.equal(h.mission.isUsingTool, false);
  } finally {
    h.dispose();
  }
});

test('Step 3 spray can sprays wall UV and sprayable meshes at 0.055s, caps decals at <=200, and clears on reset', async () => {
  let wallHarness = null;
  let groundHarness = null;
  try {
    // Part A: intact wall UV hit uses mural.sprayUV at 0.055 s intervals.
    wallHarness = createHarness({
      startPos: { x: MURAL_FRONT.x + 2.5, y: 0, z: MURAL_FRONT.z },
      hitUv: new THREE.Vector2(0.5, 0.5),
      withHero: true,
    });
    wallHarness.camera.position.set(MURAL_FRONT.x + 3.5, 3.2, MURAL_FRONT.z);
    wallHarness.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
    wallHarness.camera.updateMatrixWorld(true);
    await wallHarness.mission.load();
    wallHarness.unlockTools();
    assert.equal(wallHarness.mission.selectTool('spray'), true);

    assert.equal(wallHarness.mission.setUsing(true), true);
    assert.equal(wallHarness.calls.sprayUV.length, 1);
    assert.equal(wallHarness.calls.sprayUV[0].radiusPx, SPRAY_RADIUS_PX);
    assert.equal(wallHarness.calls.vfxSprayMist.length, 1);

    wallHarness.mission.update(0.04);
    assert.equal(wallHarness.calls.sprayUV.length, 1);
    wallHarness.mission.update(0.03);
    assert.equal(wallHarness.calls.sprayUV.length, 2);
    wallHarness.mission.setUsing(false);

    // Part B: sprayable Step/Plinth mesh hit stamps GroundSprayLayer and hard-caps at <= 200 decals.
    const stepMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial());
    stepMesh.rotation.x = -Math.PI / 2;
    stepMesh.position.set(MURAL_FRONT.x + 2.0, 0.2, MURAL_FRONT.z);
    stepMesh.updateMatrixWorld(true);

    groundHarness = createHarness({
      startPos: { x: MURAL_FRONT.x + 2.0, y: 0, z: MURAL_FRONT.z + 0.5 },
      sprayableMeshes: [stepMesh],
      raycastImpl: () => null,
      withHero: true,
    });
    assert.ok(groundHarness.player.position.distanceTo(stepMesh.position) < SPRAY_REACH);
    groundHarness.camera.position.set(MURAL_FRONT.x + 2.0, 2.0, MURAL_FRONT.z + 0.01);
    groundHarness.camera.lookAt(MURAL_FRONT.x + 2.0, 0.2, MURAL_FRONT.z);
    groundHarness.camera.updateMatrixWorld(true);
    await groundHarness.mission.load();
    groundHarness.unlockTools();
    assert.equal(groundHarness.mission.selectTool('spray'), true);

    assert.equal(groundHarness.mission.setUsing(true), true);
    assert.equal(groundHarness.calls.groundStamps.length, 1);
    assert.equal(groundHarness.calls.vfxSprayMist.length, 1);
    groundHarness.mission.setUsing(false);

    // Cap proof: 250 stamps cap at SPRAY_DECAL_CAP (200); reset() clears decals to 0.
    for (let i = 0; i < 250; i++) {
      groundHarness.mission.groundSpray.stamp(stepMesh.position, new THREE.Vector3(0, 1, 0), '#dc2626', 0.42);
    }
    assert.equal(groundHarness.mission.groundSpray.capacity, 200);
    assert.ok(groundHarness.mission.groundSpray.count <= 200);
    assert.equal(groundHarness.mission.groundSpray.count, 200);

    assert.equal(groundHarness.mission.reset(), true);
    assert.equal(groundHarness.mission.groundSpray.count, 0);
    assert.equal(groundHarness.calls.groundClears, 1);
  } finally {
    groundHarness?.dispose();
    wallHarness?.dispose();
  }
});

test('Step 3 Backspace reset() preserves unlocked tools and active tool without re-pickup', async () => {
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
    assert.equal(h.mission.selectTool('breaker'), true);

    h.mission.setUsing(true);
    assert.ok(h.mural.intactCount < h.mural.total);
    h.mission.groundSpray.stamp(new THREE.Vector3(MURAL_FRONT.x, 0.2, MURAL_FRONT.z), new THREE.Vector3(0, 1, 0), '#dc2626', 0.42);
    assert.equal(h.mission.groundSpray.count, 1);

    assert.equal(h.mission.reset(), true);
    assert.equal(h.mural.intactCount, h.mural.total);
    assert.equal(h.mission.groundSpray.count, 0);
    assert.equal(h.mission.isUnlocked, true);
    assert.equal(h.mission.activeTool, 'breaker');
    assert.equal(h.mission.isUsingTool, false);

    // Immediately usable after reset without re-interacting with tool table.
    assert.equal(h.mission.setUsing(true), true);
    assert.equal(h.calls.shatterAt.length, 2);
  } finally {
    h.dispose();
  }
});

test('Step 3 setSuspended() gates mural HUD/input only and NEVER suspends Days simulation', async () => {
  const locked = createHarness({
    startPos: { x: TOOL_TABLE_POS.x, y: 0, z: TOOL_TABLE_POS.z },
    withHero: true,
  });
  try {
    await locked.mission.load();
    assert.equal(locked.mission.hud.state.visible, true);

    locked.mission.setSuspended(true);
    assert.equal(locked.mission.isSuspended, true);
    assert.equal(locked.mission.hud.state.visible, false);
    assert.equal(locked.mission.tryInteract(), false);
    assert.equal(locked.calls.simSetSuspended.length, 0);

    locked.mission.setSuspended(false);
    assert.equal(locked.mission.isSuspended, false);
    assert.equal(locked.mission.hud.state.visible, true);
    assert.equal(locked.mission.tryInteract(), true);
    assert.equal(locked.mission.selectTool('breaker'), true);
    assert.equal(locked.mission.setUsing(true), true);
    assert.equal(locked.mission.isUsingTool, true);

    locked.mission.setSuspended(true);
    assert.equal(locked.mission.isUsingTool, false);
    assert.equal(locked.mission.hud.state.visible, false);
    assert.equal(locked.mission.selectTool('hammer'), false);
    assert.equal(locked.mission.setUsing(true), false);
    assert.equal(locked.mission.swing(), false);
    assert.equal(locked.calls.simSetSuspended.length, 0);

    locked.mission.setSuspended(false);
    locked.mission.update(0.05);
    assert.equal(locked.mission.hud.state.visible, true);
    assert.equal(locked.mission.selectTool('hammer'), true);
    assert.equal(locked.calls.simSetSuspended.length, 0);
  } finally {
    locked.dispose();
  }
});

test('Playtest Fix 1d: portrait HUD CSS avoids orientation-hint/location/touch-actions overlaps and adds BOOM/HIGH buttons', () => {
  const src = readFileSync(new URL('../src/bongo/muralHud.js', import.meta.url), 'utf8');
  assert.match(src, /left:\s*0;\s*right:\s*0;/);
  assert.doesNotMatch(src, /#[\s\S]*?transform:\s*translateX\(-50%\)/);
  assert.match(src, /@media\s*\(orientation:\s*portrait\)/);
  assert.match(src, /body\.touch-device\s+#\$\{HUD_ROOT_ID\}[\s\S]*?top:\s*calc\(max\(7px,\s*env\(safe-area-inset-top\)\)\s*\+\s*178px\)/);
  assert.match(src, /body\.touch-device\s+#\$\{HUD_ROOT_ID\}\s+\.mural-hud__touch[\s\S]*?bottom:\s*calc\(max\(18px,\s*env\(safe-area-inset-bottom\)\)\s*\+\s*236px\)/);
  assert.match(src, /body\.touch-device\.excavator-driving\s+#touch-controls\s+\.touch-actions/);
  assert.match(src, /body\.touch-device\s+#\$\{HUD_ROOT_ID\}\s+\.mural-hud__tool\s+kbd\s*\{\s*display:\s*none;/);
  assert.match(src, /BOOM \+/);
  assert.match(src, /BOOM -/);
  assert.match(src, /'HIGH'/);
});
