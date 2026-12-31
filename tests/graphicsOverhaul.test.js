import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  QUALITY_PRESETS,
  SHADOW_MODES,
  resolveQualityLevel,
  getQualityPreset,
  getShadowMode,
} from '../src/world/qualityPresets.js';
import {
  createOverhaulUniforms,
  syncOverhaulUniformsFromLighting,
} from '../src/world/overhaulUniforms.js';
import { createOverhaulTextureBundle } from '../src/world/proceduralTextures.js';
import {
  buildAlphaCutMango,
  buildAlphaCutRoyalPalm,
  buildAlphaCutKrishnachura,
  buildAlphaCutDebdaru,
  buildAlphaCutShrub,
  buildMarigoldClusterGeometry,
  buildGrassTuftGeometry,
} from '../src/world/foliageCards.js';
import { createWaterPlanarReflector } from '../src/world/waterReflection.js';
import { createCampusPostProcessing } from '../src/world/postProcessing.js';
import { createWeatherEffects } from '../src/world/weatherEffects.js';
import { buildLivingCampus } from '../src/world/livingCampus.js';
import { campusTimeOfDayLighting } from '../src/world/solarLighting.js';
import { createCampusAtmosphere } from '../src/world/atmosphere.js';

test('qualityPresets resolves query > saved > touch > software > high', () => {
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(resolveQualityLevel({ search: '', touch: false, storage }), 'high');
  assert.equal(resolveQualityLevel({ search: '', touch: true, storage }), 'low');
  storage.setItem('iu-graphics-quality', 'medium');
  assert.equal(resolveQualityLevel({ search: '', touch: false, storage }), 'medium');
  assert.equal(resolveQualityLevel({ search: '?quality=low', touch: false, storage }), 'low');
  assert.equal(getQualityPreset('unknown').id, 'high');
  assert.equal(getShadowMode('soft').radius, 3.0);
  assert.equal(SHADOW_MODES.off.enabled, false);
  assert.ok(QUALITY_PRESETS.low.bloomEnabled === false);
  assert.ok(QUALITY_PRESETS.high.bloomThreshold >= 1.0);
});

test('new solar lighting moods (sunrise, bluehour, monsoon) sync shared uniforms cleanly', () => {
  const sunrise = campusTimeOfDayLighting({ season: 'march', timeOfDay: 'sunrise', sky: 'clear' });
  const bluehour = campusTimeOfDayLighting({ season: 'march', timeOfDay: 'bluehour', sky: 'clear' });
  const monsoon = campusTimeOfDayLighting({ season: 'june', timeOfDay: 'golden', sky: 'monsoon' });
  assert.equal(sunrise.timeOfDay, 'sunrise');
  assert.equal(bluehour.timeOfDay, 'bluehour');
  assert.equal(monsoon.skyPreset, 'monsoon');
  assert.ok(monsoon.wetness > 0.7);
  assert.ok(monsoon.wind >= 0.9);
  assert.ok(bluehour.emissiveBoost > 0.85);

  const uniforms = createOverhaulUniforms();
  syncOverhaulUniformsFromLighting(uniforms, monsoon, { campusLights: false });
  assert.ok(uniforms.uRainStrength.value > 0.5);
  assert.ok(uniforms.uWetness.value > 0.7);
  assert.equal(uniforms.uNightGlow.value, 0);

  const scene = new THREE.Scene();
  const atm = createCampusAtmosphere(null, scene);
  atm.apply(monsoon);
  atm.apply(sunrise);
  atm.apply(bluehour);
  atm.dispose();
});

test('proceduralTextures safely returns inactive bundle in headless Node', () => {
  const bundle = createOverhaulTextureBundle(QUALITY_PRESETS.medium);
  assert.equal(bundle.active, false);
  bundle.dispose();
});

test('alpha-cut foliage card builders emit valid position/uv/normal/aSway/aSss attributes', () => {
  for (const builder of [
    buildAlphaCutMango,
    buildAlphaCutRoyalPalm,
    buildAlphaCutKrishnachura,
    buildAlphaCutDebdaru,
    buildAlphaCutShrub,
  ]) {
    const built = builder();
    assert.ok(built.foliage.getAttribute('position').count > 0);
    assert.ok(built.foliage.getAttribute('uv').count > 0);
    assert.ok(built.foliage.getAttribute('normal').count > 0);
    assert.ok(built.foliage.getAttribute('aSway').count > 0);
    assert.ok(built.foliage.getAttribute('aSss').count > 0);
    built.foliage.dispose();
    built.bark?.dispose();
  }
  const m = buildMarigoldClusterGeometry();
  const g = buildGrassTuftGeometry();
  assert.ok(m.getAttribute('position').count > 0);
  assert.ok(g.getAttribute('position').count > 0);
  m.dispose();
  g.dispose();
});

test('waterPlanarReflector gates strictly at distance <= 260m and disposes idempotently', () => {
  const refl = createWaterPlanarReflector({
    waterY: 0.021,
    maxDistance: 260,
    waterBoxes: [{ minX: -400, maxX: -320, minZ: -350, maxZ: -120 }],
    scale: 0.5,
  });
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 1000);
  cam.position.set(317.75, 2, -68.66); // Main Gate spawn (> 600 m from IU Lake)
  const called = refl.renderIfVisible({ getDrawingBufferSize: v => v.set(640, 360) }, new THREE.Scene(), cam, cam.position);
  assert.equal(called, false);
  assert.equal(refl.activeThisFrame, false);
  assert.equal(refl.lastReflectCalls, 0);
  refl.dispose();
  refl.dispose();
  assert.equal(refl.disposed, true);
});

test('postProcessing falls back cleanly in Node and weatherEffects updates rain streaks', () => {
  let renders = 0;
  const pp = createCampusPostProcessing(
    { render: () => { renders++; } },
    new THREE.Scene(),
    new THREE.PerspectiveCamera(),
    QUALITY_PRESETS.high,
  );
  assert.equal(pp.active, false);
  pp.render();
  assert.equal(renders, 1);
  pp.dispose();

  const fx = createWeatherEffects({ rainCount: 120, sunShafts: true });
  fx.applyLighting(campusTimeOfDayLighting({ season: 'june', timeOfDay: 'golden', sky: 'monsoon' }));
  assert.equal(fx.rainLines.visible, true);
  assert.equal(fx.shaftMesh.visible, false);
  fx.update(0.016, { x: 10, y: 0, z: 10 }, 1.0);
  for (let i = 0; i < 200; i++) fx.update(0.05, { x: 10, y: 0, z: 10 }, 2.0);
  const rainArr = fx.rainLines.geometry.getAttribute('position').array;
  for (let i = 0; i < 120; i++) {
    const rx = rainArr[i * 6];
    const rz = rainArr[i * 6 + 2];
    assert.ok(rx >= 10 - 27.1 && rx <= 10 + 27.1, `raindrop x=${rx} escaped wrap box`);
    assert.ok(rz >= 10 - 27.1 && rz <= 10 + 27.1, `raindrop z=${rz} escaped wrap box`);
  }
  fx.applyLighting(campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' }));
  assert.equal(fx.rainLines.visible, false);
  assert.equal(fx.shaftMesh.visible, true);
  fx.dispose();
});

test('livingCampus builds bicycles and sitting students cleanly, IU sign removed', () => {
  const lc = buildLivingCampus({}, { preset: QUALITY_PRESETS.high });
  assert.ok(lc.diagnostics.bicycles > 0);
  assert.ok(lc.diagnostics.sittingStudents > 0);
  assert.ok(lc.diagnostics.drawCalls <= 8);
  assert.equal(lc.group.getObjectByName('campus-glowing-iu-sign'), undefined);
  lc.applyTimeOfDay({ timeOfDay: 'night', emissiveBoost: 1.0 }, true);
  lc.update({ x: 286, y: 0, z: -41.5 }, { playerPos: { x: 286, y: 0, z: -41.5 }, agents: [] });
  lc.dispose();
});
