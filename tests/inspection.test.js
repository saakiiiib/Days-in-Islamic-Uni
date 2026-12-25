import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { InspectionCamera, InspectionSession } from '../src/player/inspection.js';
import { InputController, ThirdPersonCamera, PlayerController } from '../src/player/index.js';
import { PlaceLabels, selectLabels, rectanglesOverlap, LABEL_NEAR_HIDE_M, mainGateSignAvoidRect } from '../src/ui/labels.js';
import { MAIN_GATE_CONFIG } from '../src/world/mainGate.js';
import { DIANA_CHATTAR_FOCUS } from '../src/map/places.js';

const bounds = { minX: -543, maxX: 543, minZ: -696, maxZ: 696 };
function surfaces() {
  const win = new EventTarget(), doc = new EventTarget(), canvas = new EventTarget();
  doc.defaultView = win; doc.pointerLockElement = null; canvas.ownerDocument = doc;
  doc.exitPointerLock = () => { doc.pointerLockElement = null; doc.dispatchEvent(new Event('pointerlockchange')); };
  return { win, doc, canvas };
}
function key(win, code, type = 'keydown') {
  const event = new Event(type, { cancelable: true }); Object.defineProperties(event, { code: { value: code }, repeat: { value: false } }); win.dispatchEvent(event);
}

test('initial inspection fits the complete campus in wide and resized viewports', () => {
  const camera = new THREE.PerspectiveCamera(52, 16 / 9, .5, 3500), inspector = new InspectionCamera(camera, bounds);
  for (const aspect of [16 / 9, 1, 1.2, .6]) {
    inspector.resize(aspect);
    for (const x of [bounds.minX, bounds.maxX]) for (const z of [bounds.minZ, bounds.maxZ]) {
      const p = new THREE.Vector3(x, 0, z).project(camera);
      assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1, `campus corner outside ${aspect}: ${p.toArray()}`);
    }
  }
  assert.equal(camera.far, 3500);
});

test('inspection entry clears held movement, releases lock without pause, and exit restores the chase view', () => {
  const { win, doc, canvas } = surfaces(), pauses = [];
  const input = new InputController(canvas, { onPause: r => pauses.push(r) });
  input.setEnabled(true); key(win, 'KeyW'); key(win, 'Space');
  doc.pointerLockElement = canvas; doc.dispatchEvent(new Event('pointerlockchange'));
  const chaseCamera = new THREE.PerspectiveCamera(60, 1.7, .08, 2200), chase = new ThirdPersonCamera(chaseCamera, null);
  chase.reset({ x: 1, y: 0, z: 2, yaw: .7 }); chase.update(.1, new THREE.Vector3(1, 0, 2), { dx: 32, dy: 20 });
  const saved = { position: chaseCamera.position.toArray(), rotation: chaseCamera.quaternion.toArray(), yaw: chase.yaw, pitch: chase.pitch, target: chase.target.toArray() };
  const inspector = new InspectionCamera(new THREE.PerspectiveCamera(52, 1.7, .5, 3500), bounds), session = new InspectionSession(input, inspector, doc);
  session.enter(); assert.equal(session.active, true); assert.equal(input.enabled, false); assert.equal(doc.pointerLockElement, null); assert.deepEqual(pauses, []);
  assert.equal(input.snapshot().forward, false); assert.equal(input.snapshot().jump, false);
  const heldRepeat = new Event('keydown', { cancelable: true }); Object.defineProperties(heldRepeat, { code: { value: 'KeyW' }, repeat: { value: true } });
  inspector.orbit(100, 50); inspector.pan(30, 40); inspector.zoom(-300);
  session.exit(); assert.equal(session.active, false); assert.equal(input.enabled, true); assert.equal(inspector.enabled, false);
  assert.deepEqual({ position: chaseCamera.position.toArray(), rotation: chaseCamera.quaternion.toArray(), yaw: chase.yaw, pitch: chase.pitch, target: chase.target.toArray() }, saved);
  win.dispatchEvent(heldRepeat);
  assert.equal(input.snapshot().forward, false, 'held-key repeats cannot restart movement after the transition'); input.dispose();
});

test('inspection leaves student capsule, velocity and airborne state unchanged', () => {
  const { doc, canvas } = surfaces(), input = new InputController(canvas);
  const group = new THREE.Group(), ground = new THREE.Mesh(new THREE.BoxGeometry(30, .2, 30), new THREE.MeshBasicMaterial()); ground.position.y = -.1; group.add(ground); group.updateMatrixWorld(true);
  const player = new PlayerController({ collisionGroup: group, mapData: { bounds, spawn: { x: 0, y: 0, z: 0, yaw: 0 } } });
  for (let i = 0; i < 30; i++) player.update(1 / 60, {}, 0);
  player.update(1 / 60, { jump: true, forward: true }, .5);
  const capture = () => ({ position: player.position.toArray(), velocity: player.velocity.toArray(), yaw: player.yaw, grounded: player.grounded, start: player.capsule.start.toArray(), end: player.capsule.end.toArray() });
  const saved = capture(), inspector = new InspectionCamera(new THREE.PerspectiveCamera(52, 1.7, .5, 3500), bounds), session = new InspectionSession(input, inspector, doc);
  session.enter(); inspector.keys.add('KeyW');
  for (let i = 0; i < 1200; i++) inspector.update(1 / 60);
  assert.deepEqual(capture(), saved); session.exit(); assert.deepEqual(capture(), saved);
  player.update(1 / 60, input.snapshot(), 0); assert.ok(player.position.distanceTo(new THREE.Vector3(...saved.position)) < .15, 'resume advances only one normal tick');
  input.dispose(); player.dispose(); ground.geometry.dispose(); ground.material.dispose();
});

test('inspection focus loss clears controls; suspend/resume retains the inspection viewpoint', () => {
  const { win, doc, canvas } = surfaces(); let focusLosses = 0;
  const input = new InputController(canvas), inspector = new InspectionCamera(new THREE.PerspectiveCamera(52, 1.7, .5, 3500), bounds), session = new InspectionSession(input, inspector, doc);
  inspector.attach(canvas, () => { focusLosses++; session.suspend(); });
  session.enter(); key(win, 'KeyW'); key(win, 'ArrowLeft'); inspector.update(.05);
  win.dispatchEvent(new Event('blur')); assert.equal(focusLosses, 1); assert.equal(inspector.enabled, false); assert.equal(inspector.keys.size, 0);
  const position = inspector.camera.position.clone(); inspector.update(10); assert.deepEqual(inspector.camera.position.toArray(), position.toArray());
  session.resume(); assert.equal(session.active, true); assert.equal(input.enabled, false); assert.equal(inspector.enabled, true); assert.equal(inspector.keys.size, 0);
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); assert.equal(focusLosses, 2);
  inspector.dispose(); input.dispose();
});

test('a delayed pointer-lock grant is released if inspection or pause already disabled student input', async () => {
  const { doc, canvas } = surfaces(), pauses = [];
  const input = new InputController(canvas, { onPause: r => pauses.push(r) });
  let grant;
  canvas.requestPointerLock = () => new Promise(resolve => { grant = resolve; });
  input.setEnabled(true); const pending = input.requestPointerLock(); input.setEnabled(false);
  doc.pointerLockElement = canvas; doc.dispatchEvent(new Event('pointerlockchange')); grant();
  assert.equal(await pending, false); assert.equal(doc.pointerLockElement, null); assert.deepEqual(pauses, []);
  input.dispose();
});

test('inspection keyboard pan is normalized, orbit/zoom are bounded, and resize respects manual framing', () => {
  const a = new InspectionCamera(new THREE.PerspectiveCamera(52, 1.7, .5, 3500), bounds), b = new InspectionCamera(new THREE.PerspectiveCamera(52, 1.7, .5, 3500), bounds);
  a.setEnabled(true); b.setEnabled(true); a.keys.add('KeyW'); b.keys.add('KeyW'); b.keys.add('KeyD');
  const origin = a.target.clone(); a.update(.05); b.update(.05);
  assert.ok(Math.abs(a.target.distanceTo(origin) - b.target.distanceTo(origin)) < 1e-8);
  a.orbit(100000, 100000); assert.equal(a.pitch, 1.48); a.orbit(0, -100000); assert.equal(a.pitch, .22);
  a.zoom(-100000); assert.equal(a.distance, 35); a.zoom(100000); assert.equal(a.distance, 2900);
  const target = a.target.toArray(); a.resize(1.5); assert.deepEqual(a.target.toArray(), target); assert.equal(a.distance, 2900);
  a.setEnabled(false); assert.equal(a.keys.size, 0);
});

test('nearby labels enforce range, occlusion, HUD avoidance, overlap rejection and six/eighteen caps', () => {
  const camera = new THREE.PerspectiveCamera(60, 1.6, .1, 3500); camera.position.set(0, 100, 200); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  const anchors = [];
  for (let x = -150; x <= 150; x += 50) for (let z = -200; z <= 100; z += 50) anchors.push({ id: `${x}:${z}`, name: `Place ${x} ${z}`, kind: 'building', x, y: 10, z });
  anchors.push({ id: 'far', name: 'Distant place', x: 0, y: 10, z: -600 });
  const avoid = [{ left: 0, top: 0, right: 260, bottom: 300 }];
  const options = { width: 1600, height: 1000, avoid, occluded: a => a.x === 50 };
  const labels = selectLabels(anchors, camera, { x: 0, z: 0 }, options);
  assert.equal(labels.length, 6);
  for (const item of labels) {
    assert.ok(item.distance <= 300); assert.notEqual(item.anchor.x, 50); assert.ok(!rectanglesOverlap(item.rect, avoid[0]));
    for (const other of labels) if (other !== item) assert.ok(!rectanglesOverlap(item.rect, other.rect));
  }
  const inspection = selectLabels(anchors, camera, { x: 0, z: 0 }, { ...options, inspection: true });
  assert.ok(inspection.length > 6 && inspection.length <= 18);
});

test('gameplay labels hide when the player is close enough to cover landmark signs', () => {
  const camera = new THREE.PerspectiveCamera(60, 1.6, .1, 3500); camera.position.set(0, 8, 18); camera.lookAt(0, 3, 0); camera.updateMatrixWorld();
  const anchors = [{ id: 'gate', name: 'Main Gate', kind: 'entrance', x: 0, y: 3, z: 0 }];
  const close = selectLabels(anchors, camera, { x: 0, z: 5 }, { width: 1600, height: 1000 });
  assert.equal(close.length, 0);
  const farther = selectLabels(anchors, camera, { x: 0, z: LABEL_NEAR_HIDE_M + 4 }, { width: 1600, height: 1000 });
  assert.equal(farther.length, 1);
  const inspect = selectLabels(anchors, camera, { x: 0, z: 5 }, { width: 1600, height: 1000, inspection: true });
  assert.equal(inspect.length, 1);
});

function gateWorldPoint(lx, ly, lz, gateConfig = MAIN_GATE_CONFIG) {
  const c = Math.cos(gateConfig.yaw), s = Math.sin(gateConfig.yaw);
  return {
    x: gateConfig.position.x + lx * c + lz * s,
    y: gateConfig.position.y + ly,
    z: gateConfig.position.z - lx * s + lz * c,
  };
}

function fakeLabelContainer() {
  const makeEl = () => ({
    className: '', hidden: false, textContent: '', style: {}, children: [],
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
  });
  const doc = { createElement: makeEl, querySelectorAll: () => [] };
  const root = { ownerDocument: doc, children: [], append(el) { this.children.push(el); } };
  return root;
}

test('Main Gate sign avoidance hides overlapping distant labels in gameplay while preserving clear side labels', () => {
  const spawn = MAIN_GATE_CONFIG.exteriorSpawn;
  const diana = {
    id: 'diana', name: 'Diana Chattar', displayName: 'Diana Chattar · ডায়না চত্বর',
    names: { en: 'Diana Chattar', bn: 'ডায়না চত্বর' },
    kind: 'landmark', x: DIANA_CHATTAR_FOCUS.x, y: DIANA_CHATTAR_FOCUS.y, z: DIANA_CHATTAR_FOCUS.z,
  };
  const mangoBehindSign = { id: 'mango', name: 'Mango Garden', kind: 'garden', ...gateWorldPoint(-16, 3.5, -225) };
  const footballSide = { id: 'football', name: 'Football Playground,IU', kind: 'pitch', ...gateWorldPoint(-85, 3.5, -172) };
  const orchardSide = { id: 'orchard', name: 'Jhal Orchard', kind: 'garden', ...gateWorldPoint(132, 3.5, -185) };
  const anchors = [diana, mangoBehindSign, footballSide, orchardSide];

  const desktopCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.08, 2200);
  new ThirdPersonCamera(desktopCam, null).reset(spawn);
  const signRect = mainGateSignAvoidRect(desktopCam, spawn, { width: 1440, height: 900 });
  assert.ok(signRect, 'sign avoid rect should be active from exterior spawn');

  const withoutAvoid = selectLabels(anchors, desktopCam, spawn, { width: 1440, height: 900 });
  assert.ok(withoutAvoid.some(l => l.anchor.id === 'diana'), 'fixture should overlap gate sign without avoidance');
  assert.ok(withoutAvoid.some(l => l.anchor.id === 'mango'), 'fixture should place Mango Garden behind gate sign without avoidance');

  const desktopLabels = new PlaceLabels(fakeLabelContainer(), anchors, []);
  desktopLabels.update(1, desktopCam, spawn, { width: 1440, height: 900, inspection: false });
  const visibleDesktop = desktopLabels.pool.filter(slot => !slot.element.hidden).map(slot => slot.name.textContent);
  assert.ok(visibleDesktop.some(t => t.includes('Football Playground,IU')), 'left side label should remain visible');
  assert.ok(visibleDesktop.some(t => t.includes('Jhal Orchard')), 'right side label should remain visible');
  assert.ok(!visibleDesktop.some(t => t.includes('Diana Chattar')), 'Diana Chattar overlapping gate sign should be hidden');
  assert.ok(!visibleDesktop.some(t => t.includes('Mango Garden')), 'Mango Garden behind gate sign should be hidden');

  // Portrait mobile spawn also suppresses Mango Garden crossing the sign.
  const mobileCam = new THREE.PerspectiveCamera(60, 390 / 844, 0.08, 2200);
  new ThirdPersonCamera(mobileCam, null).reset(spawn);
  const mobileRect = mainGateSignAvoidRect(mobileCam, spawn, { width: 390, height: 844 });
  assert.ok(mobileRect);
  const mobileVisible = selectLabels(anchors, mobileCam, spawn, { width: 390, height: 844, avoid: [mobileRect] });
  assert.ok(!mobileVisible.some(l => l.anchor.id === 'mango'));

  // Close gate-facing angle keeps the sign clear too.
  const closePos = gateWorldPoint(0, 0, 7);
  const closeCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.08, 2200);
  new ThirdPersonCamera(closeCam, null).reset({ ...closePos, yaw: MAIN_GATE_CONFIG.yaw });
  const closeRect = mainGateSignAvoidRect(closeCam, closePos, { width: 1440, height: 900 });
  assert.ok(closeRect);
  const closeVisible = selectLabels(anchors, closeCam, closePos, { width: 1440, height: 900, avoid: [closeRect] });
  assert.ok(!closeVisible.some(l => l.anchor.id === 'mango'));
  assert.ok(!closeVisible.some(l => l.anchor.id === 'diana'));
  assert.ok(closeVisible.some(l => l.anchor.id === 'football'));
  assert.ok(closeVisible.some(l => l.anchor.id === 'orchard'));
});

test('Main Gate sign avoidance turns off in inspection view and after walking past the gate', () => {
  const spawn = MAIN_GATE_CONFIG.exteriorSpawn;
  const diana = {
    id: 'diana', name: 'Diana Chattar', displayName: 'Diana Chattar · ডায়না চত্বর',
    names: { en: 'Diana Chattar', bn: 'ডায়না চত্বর' },
    kind: 'landmark', x: DIANA_CHATTAR_FOCUS.x, y: DIANA_CHATTAR_FOCUS.y, z: DIANA_CHATTAR_FOCUS.z,
  };
  const mangoBehindSign = { id: 'mango', name: 'Mango Garden', kind: 'garden', ...gateWorldPoint(-16, 3.5, -225) };
  const anchors = [diana, mangoBehindSign];

  // Inspection view: never suppresses labels.
  const cam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.08, 2200);
  new ThirdPersonCamera(cam, null).reset(spawn);
  assert.equal(mainGateSignAvoidRect(cam, spawn, { width: 1440, height: 900, inspection: true }), null);
  const inspectLabels = new PlaceLabels(fakeLabelContainer(), anchors, []);
  inspectLabels.update(1, cam, spawn, { width: 1440, height: 900, inspection: true });
  const visibleInspect = inspectLabels.pool.filter(slot => !slot.element.hidden).map(slot => slot.name.textContent);
  assert.ok(visibleInspect.some(t => t.includes('Diana Chattar')));
  assert.ok(visibleInspect.some(t => t.includes('Mango Garden')));

  // Past the gate (inside campus): sign avoidance inactive.
  const insidePos = gateWorldPoint(0, 0, -25);
  const insideCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.08, 2200);
  new ThirdPersonCamera(insideCam, null).reset({ ...insidePos, yaw: MAIN_GATE_CONFIG.yaw });
  assert.equal(mainGateSignAvoidRect(insideCam, insidePos, { width: 1440, height: 900 }), null);
  const insideLabels = new PlaceLabels(fakeLabelContainer(), anchors, []);
  insideLabels.update(1, insideCam, insidePos, { width: 1440, height: 900, inspection: false });
  const visibleInside = insideLabels.pool.filter(slot => !slot.element.hidden).map(slot => slot.name.textContent);
  assert.ok(visibleInside.some(t => t.includes('Diana Chattar')));
  assert.ok(visibleInside.some(t => t.includes('Mango Garden')));

  // Inside campus looking back at the rear of the gate: exterior sign avoidance inactive.
  const gateAnchor = { id: 'gate', name: 'Main Gate', kind: 'entrance', x: MAIN_GATE_CONFIG.position.x, y: 3, z: MAIN_GATE_CONFIG.position.z };
  const lookBackPos = gateWorldPoint(0, 0, -20);
  const lookBackCam = new THREE.PerspectiveCamera(60, 1440 / 900, 0.08, 2200);
  new ThirdPersonCamera(lookBackCam, null).reset({ ...lookBackPos, yaw: MAIN_GATE_CONFIG.yaw + Math.PI });
  assert.equal(mainGateSignAvoidRect(lookBackCam, lookBackPos, { width: 1440, height: 900 }), null);
  const lookBackLabels = selectLabels([gateAnchor], lookBackCam, lookBackPos, { width: 1440, height: 900 });
  assert.equal(lookBackLabels.length, 1);
});
