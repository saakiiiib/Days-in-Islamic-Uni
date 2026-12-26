import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { buildMapData, parseOsm } from '../src/map/index.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { buildPedestrianGraph } from '../src/navigation/graph.js';
import { PedestrianSystem } from '../src/npc/pedestrians.js';
import { MAIN_GATE_CONFIG } from '../src/world/mainGate.js';
import {
  RIGGED_PEDESTRIAN_PRESETS,
  RIGGED_DEFAULT_FACING_OFFSET,
  RIGGED_DEFAULT_WALK_REF_SPEED,
  RiggedPedestrianLod,
  resolveRiggedPedestrianUrl,
} from '../src/npc/riggedPedestrians.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));
const queries = new CampusQueries(map);
const graph = buildPedestrianGraph(map, queries);

function createMockSkinnedTemplate({ walkRefSpeed = RIGGED_DEFAULT_WALK_REF_SPEED } = {}) {
  const scene = new THREE.Group();
  scene.name = 'MockHeroScene';

  const rig = new THREE.Group();
  rig.name = 'StudentRig';
  rig.userData = { walk_anim_ref_speed_mps: walkRefSpeed };

  const rootBone = new THREE.Bone();
  rootBone.name = 'Root';
  const spineBone = new THREE.Bone();
  spineBone.name = 'Spine';
  spineBone.position.set(0, 1, 0);
  rootBone.add(spineBone);
  rig.add(rootBone);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,
    0.2, 0, 0,
    0, 1, 0,
  ], 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([
    0, 0, 0, 0,
    0, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute([
    1, 0, 0, 0,
    1, 0, 0, 0,
    1, 0, 0, 0,
  ], 4));

  const texture = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map: texture });

  const skinnedMesh = new THREE.SkinnedMesh(geometry, material);
  skinnedMesh.name = 'Hero_Body';
  const skeleton = new THREE.Skeleton([rootBone, spineBone]);
  skinnedMesh.bind(skeleton);
  rig.add(skinnedMesh);
  scene.add(rig);

  const idleClip = new THREE.AnimationClip('Idle', 2.0, [
    new THREE.NumberKeyframeTrack('Spine.position[y]', [0, 1, 2], [1.0, 1.04, 1.0]),
  ]);
  const walkClip = new THREE.AnimationClip('Walk', 1.0, [
    new THREE.NumberKeyframeTrack('Spine.position[y]', [0, 0.5, 1.0], [1.0, 1.12, 1.0]),
  ]);

  let geoDisposes = 0;
  let matDisposes = 0;
  let texDisposes = 0;
  geometry.addEventListener('dispose', () => { geoDisposes++; });
  material.addEventListener('dispose', () => { matDisposes++; });
  texture.addEventListener('dispose', () => { texDisposes++; });

  return {
    gltf: { scene, animations: [idleClip, walkClip] },
    geometry,
    material,
    texture,
    skeleton,
    skinnedMesh,
    counts: () => ({ geoDisposes, matDisposes, texDisposes }),
    dispose() {
      skeleton.dispose();
      texture.dispose();
      material.dispose();
      geometry.dispose();
      scene.clear();
    },
  };
}

function makeAgent(id, x, z, { speed = 0, avoidSpeed = 0, yaw = 0 } = {}) {
  return {
    id,
    position: new THREE.Vector3(x, 0, z),
    yaw,
    speed,
    avoidSpeed,
    reactionState: 'idle',
    reactionTime: 0,
    reactionDuration: 0,
    reactionStrength: 0,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));
}

test('1. far pedestrian stays instanced; near pedestrian switches to skeleton-cloned rigged mesh with shared GPU resources', async (t) => {
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    touch: false,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  const crowd = new PedestrianSystem(map, queries, graph, { count: 4, render: true, riggedLod: lod });
  t.after(() => {
    crowd.dispose();
    mock.dispose();
  });

  // Crowd group keeps strictly the 3 existing InstancedMesh batches; rigged group is separate.
  assert.equal(crowd.group.children.length, 3);
  assert.ok(crowd.group.children.every(child => child.isInstancedMesh));
  assert.equal(crowd.riggedGroup, lod.group);
  assert.notEqual(crowd.riggedGroup.parent, crowd.group);

  const [nearA, nearB, farA, farB] = crowd.agents;
  nearA.position.set(0, 0, 10);
  nearA.yaw = 0.7;
  nearA.speed = 1.25;
  nearB.position.set(5, 0, 5);
  nearB.speed = 0;
  farA.position.set(100, 0, 0);
  farB.position.set(0, 0, 120);

  const viewer = new THREE.Vector3(0, 0, 0);
  crowd.setView({ position: viewer });
  crowd.animate(1 / 60);
  await flushMicrotasks();
  crowd.animate(1 / 60);

  assert.equal(lod.activeCount, 2);
  assert.equal(lod.isRigged(nearA.id), true);
  assert.equal(lod.isRigged(nearB.id), true);
  assert.equal(lod.isRigged(farA.id), false);
  assert.equal(lod.isRigged(farB.id), false);
  assert.equal(lod.group.children.length, 2);

  // Two near agents were omitted from instanced batches; two far agents remain instanced.
  const farSlotsByType = ['box', 'head', 'hair'].map(
    type => crowd.renderer.slots[type].filter(slot => slot.agent === farA || slot.agent === farB).length
  );
  crowd.group.children.forEach((batch, i) => {
    assert.equal(batch.count, farSlotsByType[i]);
  });

  // Skeleton-aware cloning: distinct Skeleton & Bones per pedestrian, shared geometry/material/texture.
  const instA = lod.getRiggedInstance(nearA.id);
  const instB = lod.getRiggedInstance(nearB.id);
  let meshA = null;
  let meshB = null;
  instA.scene.traverse(node => { if (node.isSkinnedMesh) meshA = node; });
  instB.scene.traverse(node => { if (node.isSkinnedMesh) meshB = node; });
  assert.ok(meshA && meshB);
  assert.notEqual(meshA.skeleton, mock.skeleton);
  assert.notEqual(meshA.skeleton, meshB.skeleton);
  assert.notEqual(meshA.skeleton.bones[0], meshB.skeleton.bones[0]);
  assert.equal(meshA.geometry, mock.geometry);
  assert.equal(meshB.geometry, mock.geometry);
  assert.equal(meshA.material, mock.material);
  assert.equal(meshB.material, mock.material);
  assert.equal(meshA.material.map, mock.texture);
  assert.equal(meshA.castShadow, true);
  assert.equal(meshA.receiveShadow, true);

  // Facing matches movement yaw with +PI offset for +Z rigged hero GLB.
  const expectedRotY = nearA.rig.renderYaw + RIGGED_DEFAULT_FACING_OFFSET;
  assert.ok(Math.abs(instA.root.rotation.y - expectedRotY) < 1e-6);
});

test('2. hysteresis prevents flickering between enter and exit radii', async (t) => {
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    maxRigged: 4,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  t.after(() => {
    lod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  const walker = makeAgent(0, 0, 23, { speed: 1.2 });

  // Prime template load with a temporary closer check, then start walker outside enter radius.
  walker.position.z = 10;
  lod.update(1 / 60, [walker], { viewer });
  await flushMicrotasks();
  lod.update(1 / 60, [walker], { viewer });
  assert.equal(lod.isRigged(walker.id), true);

  // Push beyond exit radius -> drops to far representation.
  walker.position.z = 27;
  lod.update(1 / 60, [walker], { viewer });
  assert.equal(lod.isRigged(walker.id), false);

  // Oscillate inside hysteresis band (enter < d <= exit) starting from far -> stays far.
  for (const dist of [25.5, 21.0, 24.0, 20.1, 25.9]) {
    walker.position.z = dist;
    lod.update(1 / 60, [walker], { viewer });
    assert.equal(lod.isRigged(walker.id), false, `far walker should stay far at ${dist} m`);
  }

  // Cross inside enter radius -> switches to rigged.
  walker.position.z = 19.8;
  lod.update(1 / 60, [walker], { viewer });
  assert.equal(lod.isRigged(walker.id), true);

  // Oscillate inside hysteresis band starting from rigged -> stays rigged (zero flicker).
  let switches = 0;
  let prev = lod.isRigged(walker.id);
  for (const dist of [20.5, 24.5, 25.9, 21.0, 26.0, 22.0]) {
    walker.position.z = dist;
    lod.update(1 / 60, [walker], { viewer });
    const now = lod.isRigged(walker.id);
    if (now !== prev) switches++;
    prev = now;
    assert.equal(now, true, `rigged walker should stay rigged at ${dist} m`);
  }
  assert.equal(switches, 0);

  // Step past exit radius -> switches back to far cleanly.
  walker.position.z = 26.1;
  lod.update(1 / 60, [walker], { viewer });
  assert.equal(lod.isRigged(walker.id), false);
});

test('3. hard cap enforced nearest-first and phone/touch preset is strictly lower than desktop', async (t) => {
  assert.ok(RIGGED_PEDESTRIAN_PRESETS.phone.maxRigged < RIGGED_PEDESTRIAN_PRESETS.desktop.maxRigged);
  assert.ok(RIGGED_PEDESTRIAN_PRESETS.phone.nearEnterRadius < RIGGED_PEDESTRIAN_PRESETS.desktop.nearEnterRadius);
  assert.ok(RIGGED_PEDESTRIAN_PRESETS.phone.nearExitRadius < RIGGED_PEDESTRIAN_PRESETS.desktop.nearExitRadius);
  assert.equal(RIGGED_PEDESTRIAN_PRESETS.phone.castShadow, false);
  assert.equal(RIGGED_PEDESTRIAN_PRESETS.desktop.castShadow, true);

  const mock = createMockSkinnedTemplate();
  const desktopLod = new RiggedPedestrianLod({
    touch: false,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  const phoneLod = new RiggedPedestrianLod({
    touch: true,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  t.after(() => {
    desktopLod.dispose();
    phoneLod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  // Ten pedestrians all within 12 m (inside both phone and desktop enter radii).
  const distances = [11, 3, 9, 1, 7, 5, 10, 2, 8, 4];
  const agents = distances.map((d, id) => makeAgent(id, d, 0, { speed: 1.2 }));

  desktopLod.update(1 / 60, agents, { viewer });
  phoneLod.update(1 / 60, agents, { viewer });
  await flushMicrotasks();
  desktopLod.update(1 / 60, agents, { viewer });
  phoneLod.update(1 / 60, agents, { viewer });

  const sortedIds = [...agents].sort((a, b) => a.position.x - b.position.x).map(a => a.id);
  const desktopCap = RIGGED_PEDESTRIAN_PRESETS.desktop.maxRigged;
  const phoneCap = RIGGED_PEDESTRIAN_PRESETS.phone.maxRigged;
  assert.equal(desktopLod.activeCount, desktopCap);
  assert.equal(phoneLod.activeCount, phoneCap);
  assert.deepEqual([...desktopLod.activeIds].sort((a, b) => a - b), sortedIds.slice(0, desktopCap).sort((a, b) => a - b));
  assert.deepEqual([...phoneLod.activeIds].sort((a, b) => a - b), sortedIds.slice(0, phoneCap).sort((a, b) => a - b));

  // Verify phone preset disables shadow casting on cloned meshes.
  const phoneInst = phoneLod.getRiggedInstance(sortedIds[0]);
  phoneInst.scene.traverse(node => {
    if (node.isMesh) {
      assert.equal(node.castShadow, false);
      assert.equal(node.receiveShadow, true);
    }
  });
});

test('4. default procedural LOD performs zero GLB fetches; custom loadTemplate defers load and handles failures', async (t) => {
  assert.equal(resolveRiggedPedestrianUrl('/campus/'), '');

  // Verify default procedural mode loads immediately with zero external fetch and builds shirt-and-pants students.
  const procLod = new RiggedPedestrianLod({ touch: false });
  t.after(() => procLod.dispose());
  assert.equal(procLod.status, 'loaded');
  assert.equal(procLod.loadCalls, 0);
  const viewer0 = new THREE.Vector3(0, 0, 0);
  const nearStudent = makeAgent(0, 5, 0, { speed: 1.2 });
  procLod.update(1 / 60, [nearStudent], { viewer: viewer0 });
  assert.equal(procLod.activeCount, 1);
  assert.equal(procLod.loadCalls, 0);
  assert.equal(procLod.getRiggedInstance(0).procedural, true);

  // Verify zero load trigger at real Main Gate exterior spawn on both desktop and phone profiles.
  const realCrowd = new PedestrianSystem(map, queries, graph, { count: 30, render: false });
  const ext = MAIN_GATE_CONFIG.exteriorSpawn;
  const minDist = Math.min(...realCrowd.agents.map(a => Math.hypot(a.position.x - ext.x, a.position.z - ext.z)));
  realCrowd.dispose();
  assert.ok(minDist > RIGGED_PEDESTRIAN_PRESETS.desktop.nearEnterRadius);
  assert.ok(minDist > RIGGED_PEDESTRIAN_PRESETS.phone.nearEnterRadius);

  const pending = deferred();
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    loadTemplate: () => pending.promise,
    disposeTemplate: false,
  });
  const failLod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    retryCooldownSec: 30,
    loadTemplate: async () => { throw new Error('network down'); },
    disposeTemplate: false,
  });
  t.after(() => {
    lod.dispose();
    failLod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  const far = makeAgent(0, 35, 0, { speed: 1.2 });

  // No request while all pedestrians are outside enter radius.
  assert.equal(lod.update(1 / 60, [far], { viewer }).size, 0);
  assert.equal(lod.loadCalls, 0);
  assert.equal(lod.status, 'idle');

  // First pedestrian enters near radius -> single async request starts, stays in fallback while loading.
  far.position.x = 12;
  assert.equal(lod.update(1 / 60, [far], { viewer }).size, 0);
  assert.equal(lod.loadCalls, 1);
  assert.equal(lod.status, 'loading');
  lod.update(1 / 60, [far], { viewer });
  assert.equal(lod.loadCalls, 1, 'must not spam duplicate requests while loading');
  assert.equal(lod.activeCount, 0);

  // Resolving enables rigged swap on next update.
  pending.resolve(mock.gltf);
  await flushMicrotasks();
  assert.equal(lod.status, 'loaded');
  assert.equal(lod.update(1 / 60, [far], { viewer }).size, 1);
  assert.equal(lod.isRigged(far.id), true);

  // Load failure keeps fallback cleanly with no fetch storm or unhandled rejection.
  const prevWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  t.after(() => { console.warn = prevWarn; });
  assert.equal(failLod.update(1 / 60, [far], { viewer }).size, 0);
  await flushMicrotasks();
  assert.equal(failLod.status, 'failed');
  assert.equal(failLod.loadCalls, 1);
  assert.ok(warnings.length >= 1);
  for (let i = 0; i < 10; i++) {
    assert.equal(failLod.update(1 / 60, [far], { viewer }).size, 0);
  }
  assert.equal(failLod.loadCalls, 1, 'cooldown prevents retry storms on load failure');
  assert.equal(failLod.activeCount, 0);
});

test('5. Idle/Walk follows actual speed with crossfade and walk playback rate scales with ground speed', async (t) => {
  const walkRefSpeed = 1.7644;
  const mock = createMockSkinnedTemplate({ walkRefSpeed });
  const lod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    crossFadeSec: 0.20,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  t.after(() => {
    lod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  const walker = makeAgent(0, 5, 0, { speed: 0 });
  lod.update(1 / 60, [walker], { viewer });
  await flushMicrotasks();
  lod.update(1 / 60, [walker], { viewer });

  const inst = lod.getRiggedInstance(walker.id);
  assert.equal(inst.currentClip, 'Idle');
  assert.equal(inst.actions.Idle.isRunning(), true);
  assert.equal(inst.actions.Walk.isRunning(), false);

  // Start walking at typical campus walk speed 1.12 m/s -> crossfades Idle -> Walk and scales playback rate.
  walker.speed = 1.12;
  lod.update(0.05, [walker], { viewer });
  assert.equal(inst.currentClip, 'Walk');
  assert.ok(Math.abs(inst.walkTimeScale - 1.12 / walkRefSpeed) < 1e-6);
  assert.ok(Math.abs(inst.actions.Walk.getEffectiveTimeScale() - 1.12 / walkRefSpeed) < 1e-6);
  // Mid-crossfade: both actions active without snapping straight to full Walk weight.
  const midWeight = inst.actions.Walk.getEffectiveWeight();
  assert.ok(midWeight > 0 && midWeight < 1, `expected blended crossfade weight, got ${midWeight}`);

  // Faster walk speed (1.38 m/s) increases playback rate proportionally.
  walker.speed = 1.38;
  lod.update(0.05, [walker], { viewer });
  assert.equal(inst.currentClip, 'Walk');
  assert.ok(Math.abs(inst.walkTimeScale - 1.38 / walkRefSpeed) < 1e-6);
  assert.ok(inst.actions.Walk.getEffectiveTimeScale() > 1.12 / walkRefSpeed);

  // Stopping transitions smoothly back to Idle.
  walker.speed = 0;
  lod.update(0.05, [walker], { viewer });
  assert.equal(inst.currentClip, 'Idle');
  assert.equal(inst.actions.Idle.getEffectiveTimeScale(), 1);
  assert.ok(inst.actions.Idle.getEffectiveWeight() > 0 && inst.actions.Idle.getEffectiveWeight() < 1);
});

test('6. mixers tick only for visible near rigged pedestrians, never for far or off-screen ones', async (t) => {
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    maxRigged: 2,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  t.after(() => {
    lod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  const visibleNear = makeAgent(0, 4, 0, { speed: 1.2 });
  const culledNear = makeAgent(1, 6, 0, { speed: 1.2 });
  const far = makeAgent(2, 40, 0, { speed: 1.2 });
  const agents = [visibleNear, culledNear, far];

  const isVisible = agent => agent.id !== culledNear.id;
  lod.update(1 / 60, agents, { viewer, isVisible });
  await flushMicrotasks();
  lod.update(0, agents, { viewer, isVisible });

  const visInst = lod.getRiggedInstance(visibleNear.id);
  const culledInst = lod.getRiggedInstance(culledNear.id);
  assert.ok(visInst && culledInst);
  assert.equal(lod.getRiggedInstance(far.id), null);
  assert.equal(visInst.root.visible, true);
  assert.equal(culledInst.root.visible, false);

  let visTicks = 0;
  let culledTicks = 0;
  const origVisUpdate = visInst.mixer.update.bind(visInst.mixer);
  const origCulledUpdate = culledInst.mixer.update.bind(culledInst.mixer);
  visInst.mixer.update = dt => { visTicks++; return origVisUpdate(dt); };
  culledInst.mixer.update = dt => { culledTicks++; return origCulledUpdate(dt); };

  for (let i = 0; i < 12; i++) {
    lod.update(1 / 60, agents, { viewer, isVisible });
  }
  assert.equal(visTicks, 12);
  assert.equal(culledTicks, 0);
  assert.equal(lod.getRiggedInstance(far.id), null);
});

test('7. disposal stops/uncaches mixer, disposes per-instance skeleton, and keeps shared geometry/materials intact', async (t) => {
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    nearEnterRadius: 20,
    nearExitRadius: 26,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  t.after(() => {
    lod.dispose();
    mock.dispose();
  });

  const viewer = new THREE.Vector3(0, 0, 0);
  const a = makeAgent(0, 5, 0, { speed: 1.2 });
  const b = makeAgent(1, 6, 0, { speed: 0 });
  lod.update(1 / 60, [a, b], { viewer });
  await flushMicrotasks();
  lod.update(1 / 60, [a, b], { viewer });

  const instA = lod.getRiggedInstance(a.id);
  const instB = lod.getRiggedInstance(b.id);
  assert.ok(instA && instB);

  let stoppedA = 0;
  let uncachedA = 0;
  let skeletonDisposedA = 0;
  for (const action of Object.values(instA.actions)) {
    const origStop = action.stop.bind(action);
    action.stop = () => { stoppedA++; return origStop(); };
  }
  const origUncache = instA.mixer.uncacheRoot.bind(instA.mixer);
  instA.mixer.uncacheRoot = root => { uncachedA++; return origUncache(root); };
  for (const skel of instA.skeletons) {
    const origDispose = skel.dispose.bind(skel);
    skel.dispose = () => { skeletonDisposedA++; return origDispose(); };
  }

  // Explicit removal of pedestrian A.
  assert.equal(lod.removeAgent(a.id), true);
  assert.equal(stoppedA, 2);
  assert.equal(uncachedA, 1);
  assert.equal(skeletonDisposedA, 1);
  assert.equal(lod.isRigged(a.id), false);
  assert.equal(lod.isRigged(b.id), true);
  assert.deepEqual(mock.counts(), { geoDisposes: 0, matDisposes: 0, texDisposes: 0 });

  // Pedestrian B leaving exit radius runs the same cleanup without disposing shared resources.
  let uncachedB = 0;
  const origUncacheB = instB.mixer.uncacheRoot.bind(instB.mixer);
  instB.mixer.uncacheRoot = root => { uncachedB++; return origUncacheB(root); };
  b.position.x = 30;
  lod.update(1 / 60, [b], { viewer });
  assert.equal(uncachedB, 1);
  assert.equal(lod.activeCount, 0);
  assert.equal(lod.group.children.length, 0);
  assert.deepEqual(mock.counts(), { geoDisposes: 0, matDisposes: 0, texDisposes: 0 });
});

test('8. navigation, speed, and spawn state are identical with rigged LOD enabled vs disabled', async (t) => {
  const mock = createMockSkinnedTemplate();
  const lod = new RiggedPedestrianLod({
    touch: false,
    loadTemplate: async () => mock.gltf,
    disposeTemplate: false,
  });
  const baseCrowd = new PedestrianSystem(map, queries, graph, { count: 16, render: true });
  const lodCrowd = new PedestrianSystem(map, queries, graph, { count: 16, render: true, riggedLod: lod });
  t.after(() => {
    baseCrowd.dispose();
    lodCrowd.dispose();
    mock.dispose();
  });

  // Spawn state parity.
  assert.deepEqual(
    lodCrowd.agents.map(a => a.position.toArray()),
    baseCrowd.agents.map(a => a.position.toArray())
  );

  // Place viewer right beside the first spawned pedestrian so rigged LOD actually loads and activates.
  const viewer = baseCrowd.agents[0].position.clone();
  baseCrowd.setView({ position: viewer });
  lodCrowd.setView({ position: viewer });
  lodCrowd.animate(1 / 60);
  await flushMicrotasks();

  for (let tick = 0; tick < 600; tick++) {
    baseCrowd.update(1 / 60);
    lodCrowd.update(1 / 60);
    baseCrowd.animate(1 / 60);
    lodCrowd.animate(1 / 60);
  }
  assert.ok(lod.activeCount > 0, 'expected rigged LOD to actively upgrade near pedestrians');

  for (let i = 0; i < baseCrowd.agents.length; i++) {
    const a = baseCrowd.agents[i];
    const b = lodCrowd.agents[i];
    assert.deepEqual(b.position.toArray(), a.position.toArray());
    assert.equal(b.yaw, a.yaw);
    assert.equal(b.speed, a.speed);
    assert.equal(b.walkSpeed, a.walkSpeed);
    assert.equal(b.current, a.current);
    assert.equal(b.target, a.target);
    assert.equal(b.progress, a.progress);
  }
});
