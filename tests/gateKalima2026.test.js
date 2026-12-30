import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import {
  GATE_KALIMA_2026,
  GATE_KALIMA_GROUP_NAME,
  GATE_KALIMA_FRAME_NAME,
  GATE_KALIMA_LETTERS_NAME,
  GATE_RED_TRIM_NAME,
  buildKalimaFrameGeometry,
  createGateKalima2026,
  kalimaEmissiveIntensity,
} from '../src/world/gateKalima2026.js';

const textureUrl = new URL('../public/assets/textures/main-gate-kalima-2026.png', import.meta.url);

function pngInfo(buf) {
  assert.equal(buf.readUInt32BE(0), 0x89504e47, 'PNG signature');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

test('2026 Kalima texture exists, is wide calligraphy with alpha, and matches plane aspect', () => {
  assert.ok(existsSync(textureUrl));
  const info = pngInfo(readFileSync(textureUrl));
  assert.ok(info.width >= 1024, 'texture wide enough to stay readable');
  assert.equal(info.colorType, 6, 'RGBA so the steel grid shows between letters');
  assert.ok(Math.abs(info.height / info.width - GATE_KALIMA_2026.letterAspect) < 0.002);
});

test('Kalima text is the Shahada in Arabic logical order', () => {
  const words = GATE_KALIMA_2026.text.split(/\s+/).map(w => w.replace(/[\u064B-\u0652\u0670]/g, ''));
  assert.deepEqual(words, ['لا', 'إله', 'إلا', 'ٱلله', 'محمد', 'رسول', 'ٱلله'].map(w => w.replace(/ٱ/g, 'ٱ')));
  assert.ok(/^[\u0600-\u06FF\s]+$/.test(GATE_KALIMA_2026.text));
});

test('Kalima sits on the vehicle-tower roofs, spans them, and faces the road (+Z)', () => {
  const k = createGateKalima2026();
  assert.equal(k.group.name, GATE_KALIMA_GROUP_NAME);
  const frame = k.group.getObjectByName(GATE_KALIMA_FRAME_NAME);
  const letters = k.group.getObjectByName(GATE_KALIMA_LETTERS_NAME);
  assert.ok(frame && letters);
  frame.geometry.computeBoundingBox();
  const fb = frame.geometry.boundingBox;
  assert.ok(Math.abs(fb.min.y - GATE_KALIMA_2026.frameBottom) < 1e-6);
  assert.ok(fb.min.y >= 6.6 && fb.min.y <= 6.7, 'frame rests on tower roof top (6.62)');
  assert.ok(fb.max.x <= 7.3 && fb.min.x >= -7.3, 'frame within tower cornice span');
  assert.ok(fb.max.x - fb.min.x > 13.5, 'frame spans across both towers');
  assert.ok(fb.max.y - fb.min.y > 1.2 && fb.max.y - fb.min.y < 1.6);
  assert.ok(letters.position.z > fb.max.z, 'letters mounted IN FRONT of the road-facing (+Z) side of the frame');
  letters.geometry.computeBoundingBox();
  const lb = letters.geometry.boundingBox;
  assert.ok(lb.max.y + letters.position.y < fb.max.y + 0.05, 'letters inside frame top');
  assert.ok(lb.min.y + letters.position.y > fb.min.y - 0.05, 'letters inside frame bottom');
  assert.ok(lb.max.x < fb.max.x && lb.min.x > fb.min.x);
  // Viewed from the highway (+Z) looking -Z, screen-right is local +X; plane normal faces +Z and
  // local +X stays +X (rotation.y = 0) so PNG right edge ("لا") sits on screen-right (not mirrored).
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(letters.quaternion);
  assert.ok(n.z > 0.99, 'letter front faces the highway (+Z)');
  const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(letters.quaternion);
  assert.ok(ax.x > 0.99, 'texture not mirrored when seen from the highway (+Z)');
  const uv = letters.geometry.attributes.uv;
  const pos = letters.geometry.attributes.position;
  assert.ok((uv.getX(1) - uv.getX(0)) * (pos.getX(1) - pos.getX(0)) > 0, 'UV u increases along +X');
  assert.equal(letters.material.side, THREE.DoubleSide);
  assert.ok(letters.material.alphaTest > 0);
  k.dispose();
});

test('steel frame is one merged mesh with 7 rails, red cornice trim is one merged mesh (3 draw calls total)', () => {
  const g = buildKalimaFrameGeometry();
  const tris = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
  const bays = Math.round((GATE_KALIMA_2026.frameHalfWidth * 2) / GATE_KALIMA_2026.verticalSpacing);
  assert.equal(tris, 12 * (GATE_KALIMA_2026.railCount + bays + 1));
  const k = createGateKalima2026();
  assert.ok(k.group.getObjectByName(GATE_RED_TRIM_NAME)?.isMesh, 'maroon cornice trim mesh exists');
  let meshes = 0;
  k.group.traverse(o => { if (o.isMesh) meshes++; });
  assert.equal(meshes, 3, 'two Kalima meshes + one merged maroon roof cornice trim mesh');
  k.dispose();
});

test('Kalima stays visible at night with a moderate glow', () => {
  const day = kalimaEmissiveIntensity('day');
  const night = kalimaEmissiveIntensity('night');
  assert.ok(night > day && night <= 1.2);
  const k = createGateKalima2026();
  k.setTimeOfDay('night');
  assert.equal(k.lettersMaterial.emissiveIntensity, night);
  k.setTimeOfDay('noon');
  assert.equal(k.lettersMaterial.emissiveIntensity, day);
  k.dispose();
});

test('corridor gate loader attaches the 2026 Kalima', () => {
  const src = readFileSync(new URL('../src/world/corridorPolish.js', import.meta.url), 'utf8');
  assert.match(src, /attachKalima2026\(mainGateRoot\)/);
  assert.match(src, /kalima2026\?\.setTimeOfDay\(tod\)/);
});
