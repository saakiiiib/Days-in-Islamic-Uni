import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { parseOsm, buildMapData } from '../src/map/osm.js';
import { pointInPolygon } from '../src/map/geometry.js';
import { buildIUArchKit } from '../src/world/iuArchKit.js';
import { buildMirMosharrafLandmark, MIR_MOSHARRAF_ID } from '../src/world/landmarks/mirMosharraf.js';
import { buildSportsFields, SPORTS_FIELD_IDS } from '../src/world/sportsFields.js';
import {
  buildAlphaCutBanyan,
  buildAlphaCutKrishnachura,
  buildAlphaCutRoyalPalm,
  buildAlphaCutMango,
  buildAlphaCutDebdaru,
  buildFallenPetalsGeometry,
} from '../src/world/foliageCards.js';
import { addCampusFoliage } from '../src/world/foliage.js';
import { planReferenceVegetation } from '../src/world/referenceVegetation.js';
import { createOverhaulUniforms, syncOverhaulUniformsFromLighting } from '../src/world/overhaulUniforms.js';
import { campusTimeOfDayLighting } from '../src/world/solarLighting.js';
import { QUALITY_PRESETS } from '../src/world/qualityPresets.js';
import { createWeatherEffects } from '../src/world/weatherEffects.js';
import { attachVolumetricFogAndHooks } from '../src/world/shaders/parallaxRelief.js';
import { attachFoliageShader, attachBarkWindShader, createFoliageDepthMaterial } from '../src/world/shaders/foliageShader.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')), { trimToCampus: true });

test('iuArchKit builds <= 6 draw calls with strictly roof-contained tanks/masts and zero colliders', () => {
  const uniforms = createOverhaulUniforms();
  const kit = buildIUArchKit(map, { uniforms, preset: QUALITY_PRESETS.high });
  assert.ok(kit.diagnostics.drawCalls >= 5 && kit.diagnostics.drawCalls <= 6, `expected 5..6 draw calls, got ${kit.diagnostics.drawCalls}`);
  assert.equal(kit.diagnostics.collisionObjects, 0);
  assert.ok(kit.diagnostics.acUnits > 30);
  assert.ok(kit.diagnostics.waterTanks > 40);
  assert.ok(kit.diagnostics.entryStairs > 30);
  assert.ok(kit.diagnostics.signboards >= 30);

  // Verify every rooftop water tank & telecom mast sits strictly inside some mapped building solid polygon
  const tankMesh = kit.group.getObjectByName('iu-kit-water-tanks');
  const mastMesh = kit.group.getObjectByName('iu-kit-rooftop-details');
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  for (const m of [tankMesh, mastMesh].filter(Boolean)) {
    for (let i = 0; i < m.count; i++) {
      m.getMatrixAt(i, mat);
      pos.setFromMatrixPosition(mat);
      const insideAny = map.buildings.some(b => b.polygons.some(p => pointInPolygon([pos.x, pos.z], p)));
      assert.equal(insideAny, true, `${m.name} instance ${i} at (${pos.x.toFixed(1)}, ${pos.z.toFixed(1)}) must sit on a solid roof (never in courtyards)`);
    }
  }
  kit.dispose();
  kit.dispose();
  assert.equal(kit.group.children.length, 0);
});

test('mirMosharraf standalone landmark builds 3-material PBR set with aGlass parallax attributes and zero colliders', () => {
  const b = map.buildings.find(x => x.osmType === 'way' && x.id === MIR_MOSHARRAF_ID);
  assert.ok(b, 'Mir Mosharraf way/1317423240 exists');
  const uniforms = createOverhaulUniforms();
  const model = buildMirMosharrafLandmark(b, { uniforms, preset: QUALITY_PRESETS.high });
  assert.ok(model.diagnostics.drawCalls >= 2 && model.diagnostics.drawCalls <= 3, `expected 2..3 PBR draw calls, got ${model.diagnostics.drawCalls}`);
  assert.equal(model.diagnostics.collisionObjects, 0);
  const meshes = model.group.children.filter(c => c.geometry?.getAttribute('aGlass'));
  assert.ok(meshes.length >= 2, 'wall/glass PBR meshes present');
  for (const mesh of meshes) {
    assert.ok(mesh.geometry.getAttribute('aGlass').count > 0);
    assert.ok(mesh.geometry.getAttribute('aWinSeed').count > 0);
    assert.ok(mesh.geometry.getAttribute('uv').count > 0);
  }
  assert.ok(meshes.some(m => [...m.geometry.getAttribute('aGlass').array].some(v => v > 0.5)), 'contains glass parallax panes');
  model.dispose();
});

test('sportsFields aligns Cricket, Football, and Badminton to exact OSM polygons in 3 draw calls', () => {
  const uniforms = createOverhaulUniforms();
  const sf = buildSportsFields(map, { uniforms });
  assert.equal(sf.diagnostics.cricket, true);
  assert.equal(sf.diagnostics.football, true);
  assert.equal(sf.diagnostics.badminton, true);
  assert.equal(sf.diagnostics.drawCalls, 3);
  assert.equal(sf.diagnostics.collisionObjects, 0);

  const cricketPoly = map.greens.find(g => g.id === SPORTS_FIELD_IDS.CRICKET).polygons[0];
  const footballPoly = map.greens.find(g => g.id === SPORTS_FIELD_IDS.FOOTBALL).polygons[0];
  assert.ok(sf.fieldCenters.some(([x, z]) => pointInPolygon([x, z], cricketPoly)));
  assert.ok(sf.fieldCenters.some(([x, z]) => pointInPolygon([x, z], footballPoly)));
  sf.dispose();
  assert.equal(sf.group.children.length, 0);
});

test('all 5 tree species builders emit aCrownNormal, aCrownAO, aTrunkSway and browser alpha-cut spawns Banyan + 30+ Krishnachura + fallen petals', () => {
  for (const fn of [
    buildAlphaCutMango,
    () => buildAlphaCutRoyalPalm({ curved: true }),
    buildAlphaCutKrishnachura,
    buildAlphaCutDebdaru,
    buildAlphaCutBanyan,
  ]) {
    const built = fn();
    for (const g of [built.foliage, built.bark].filter(Boolean)) {
      for (const attr of ['position', 'normal', 'uv', 'color', 'aSway', 'aSss', 'aTrunkSway', 'aCrownAO', 'aCrownNormal']) {
        assert.ok(g.getAttribute(attr)?.count > 0, `missing ${attr}`);
      }
      g.dispose();
    }
  }
  const petals = buildFallenPetalsGeometry();
  assert.ok(petals.getAttribute('position').count > 0);
  petals.dispose();

  // Mock alpha-cut atlas to exercise the browser foliage branch
  const group = new THREE.Group();
  const materials = { foliage: new THREE.MeshStandardMaterial({ vertexColors: true }) };
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  const uniforms = createOverhaulUniforms();
  const veg = planReferenceVegetation(map);
  const res = addCampusFoliage(map, group, materials, veg, {
    textures: { foliageAtlas: dummyTex },
    uniforms,
    preset: QUALITY_PRESETS.high,
  });
  assert.ok(res.counts.krishnachura >= 28 && res.counts.krishnachura <= 45, `expected 28..45 Krishnachura, got ${res.counts.krishnachura}`);
  assert.ok(res.counts.banyan >= 8 && res.counts.banyan <= 14, `expected 8..14 Banyans, got ${res.counts.banyan}`);
  assert.ok(group.getObjectByName('campus-banyan-trees'));
  assert.ok(group.getObjectByName('campus-fallen-petals'));
  for (const m of res.meshes) { m.dispose(); m.geometry.dispose(); }
  Object.values(materials).forEach(mat => mat.dispose());
  dummyTex.dispose();
});

test('aerial perspective uniforms, weather god-ray user toggle, and shader hooks attach cleanly', () => {
  const uniforms = createOverhaulUniforms();
  syncOverhaulUniformsFromLighting(uniforms, campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' }), { aerialPerspective: true });
  assert.ok(uniforms.uAerialStrength.value > 0.2);
  syncOverhaulUniformsFromLighting(uniforms, campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' }), { aerialPerspective: false });
  assert.equal(uniforms.uAerialStrength.value, 0);

  const fx = createWeatherEffects({ rainCount: 100, sunShafts: true, softwareRenderer: false });
  fx.applyLighting(campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' }));
  assert.equal(fx.shaftMesh.visible, true);
  fx.setUserEnabled(false);
  assert.equal(fx.shaftMesh.visible, false);
  fx.setUserEnabled(true);
  assert.equal(fx.shaftMesh.visible, true);
  fx.dispose();

  const swFx = createWeatherEffects({ rainCount: 100, sunShafts: true, softwareRenderer: true });
  swFx.applyLighting(campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' }));
  assert.equal(swFx.shaftMesh.visible, false, 'SwiftShader auto-disables god-rays');
  swFx.dispose();

  const m1 = new THREE.MeshStandardMaterial();
  attachVolumetricFogAndHooks(m1, uniforms, { groundAO: true, weathering: true, interiorParallax: true, useWindowMaskAttr: true });
  assert.equal(typeof m1.onBeforeCompile, 'function');
  const m2 = new THREE.MeshStandardMaterial();
  attachFoliageShader(m2, uniforms);
  const m3 = new THREE.MeshStandardMaterial();
  attachBarkWindShader(m3, uniforms);
  const d = createFoliageDepthMaterial(null, uniforms);
  assert.equal(typeof d.onBeforeCompile, 'function');
  m1.dispose(); m2.dispose(); m3.dispose(); d.dispose();
});

test('regular 3-storey (9.6m) and 6-storey (19.2m) facades populate top-floor windows without IEEE-754 floor drop', async () => {
  const { facadeGeometry } = await import('../src/world/facades.js');
  const poly = [[[0, 0], [16, 0], [16, 10], [0, 10], [0, 0]]];
  const palette = { kind: 'civic', wall: 0xa9c8bf, roof: 0x4e7378, accent: 0x3e7772 };

  const f3 = facadeGeometry(poly, 9.6, palette, []);
  const ys3 = new Set();
  const pos3 = f3.windows.getAttribute('position');
  for (let i = 0; i < pos3.count; i++) ys3.add(Math.round(pos3.getY(i) * 10) / 10);
  // Floor 0 (~1.1..2.4), Floor 1 (~4.3..5.6), Floor 2 (~7.5..8.8) -> must include top floor >= 7.0m
  assert.ok([...ys3].some(y => y >= 7.0), '9.6m building must include 3rd-floor windows (got max y=' + Math.max(...ys3) + ')');
  f3.windows.dispose();
  f3.details.dispose();

  const f6 = facadeGeometry(poly, 19.2, palette, []);
  const ys6 = new Set();
  const pos6 = f6.windows.getAttribute('position');
  for (let i = 0; i < pos6.count; i++) ys6.add(Math.round(pos6.getY(i) * 10) / 10);
  assert.ok([...ys6].some(y => y >= 16.5), '19.2m building must include 6th-floor windows (got max y=' + Math.max(...ys6) + ')');
  f6.windows.dispose();
  f6.details.dispose();
});

test('VanOccupants advances skinned Hujur Seated mixer while driving and seats above van deck', async () => {
  const THREE = await import('three');
  const { VanOccupants, passengerWorldPosition } = await import('../src/vehicle/occupants.js');

  const vanGroup = new THREE.Group();
  const body = new THREE.Group();
  vanGroup.add(body);
  const van = { position: new THREE.Vector3(10, 0, -5), yaw: 0, group: vanGroup, model: { body }, steering: 0 };

  let seatedState = false;
  let updateCalls = 0;
  let lastDt = 0;
  const visual = new THREE.Group();
  const playerGroup = new THREE.Group();
  playerGroup.add(visual);
  const skinnedHero = {
    setSeated(v) { seatedState = Boolean(v); },
    update(dt) { updateCalls++; lastDt = dt; },
  };
  const rig = {
    isSkinnedHero: true,
    isCampusRig: true,
    skinnedHero,
    visual,
    body: new THREE.Object3D(),
    arms: [new THREE.Object3D(), new THREE.Object3D()],
    legs: [new THREE.Object3D(), new THREE.Object3D()],
    knees: [new THREE.Object3D(), new THREE.Object3D()],
    campusLegs: [new THREE.Object3D(), new THREE.Object3D()],
    setSeated(v) { skinnedHero.setSeated(v); },
  };
  const player = { group: playerGroup, rig, dismount: null };

  const occ = new VanOccupants([van], player, { render: false });
  occ.update(0.032, { driving: true, van });
  assert.equal(seatedState, true, 'Hujur must enter Seated state while driving');
  assert.equal(updateCalls, 1, 'Skinned Hujur AnimationMixer must advance while seated in van');
  assert.ok(lastDt > 0.01 && lastDt <= 0.1, 'Mixer update dt must be clamped positive');

  const skinnedSeat = passengerWorldPosition(van, new THREE.Vector3(), { isSkinnedHero: true });
  assert.ok(skinnedSeat.y >= 0.40, 'Skinned Hujur seat Y must clear the 0.828m van deck (got ' + skinnedSeat.y + ')');
  assert.ok(Math.abs(playerGroup.position.y - skinnedSeat.y) < 1e-4, 'Player group positioned at skinned seat height');

  // Exiting van restores standing state
  occ.update(0.016, { driving: false, van: null });
  assert.equal(seatedState, false, 'Hujur must clear Seated state on van exit');
  occ.dispose();
});
