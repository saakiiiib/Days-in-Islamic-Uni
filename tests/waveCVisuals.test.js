import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

import { parseOsm, buildMapData } from '../src/map/index.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { IUCampusAssetLoader } from '../src/assets/iuAssetLoader.js';
import { CampusSimulation } from '../src/game/simulation.js';
import { campusTimeOfDayLighting } from '../src/world/solarLighting.js';
import { createCampusAtmosphere } from '../src/world/atmosphere.js';
import { mountPlaceSearch } from '../src/ui/placeSearch.js';
import {
  applyWaveCPhotoEnhancements,
  resolvePlaceAssetSlug,
  getPlaceThumbnailUrl,
} from '../src/world/waveCVisuals.js';
import {
  createElectricCampusShuttleProp,
  createBangladeshiCycleVanProp,
  createParkedCampusCoachProp,
} from '../src/world/waveCVehicleProps.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXTURES_DIR = path.join(ROOT_DIR, 'public', 'assets', 'textures');

function createLocalAssetMocks() {
  const createdTextures = [];
  const fetchImpl = async (url) => {
    const clean = String(url).replace(/^\/?(?:Days-in-Islamic-Uni\/)?assets\/textures\//, '');
    const fullPath = path.join(TEXTURES_DIR, clean);
    if (!existsSync(fullPath)) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(fullPath, 'utf8')) };
  };

  const textureLoader = {
    async loadAsync(url) {
      const tex = new THREE.Texture();
      tex.userData.url = url;
      tex.userData.disposeCount = 0;
      tex.addEventListener('dispose', () => {
        tex.userData.disposeCount++;
      });
      createdTextures.push(tex);
      return tex;
    },
  };

  return { fetchImpl, textureLoader, createdTextures };
}

function collisionFingerprint(collisionGroup) {
  const parts = [];
  collisionGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      const pos = obj.geometry.getAttribute('position');
      parts.push(`${obj.name}:${pos?.count ?? 0}`);
    }
  });
  return parts.join('|');
}

test('Turnaround vehicle prop models match proportions and batch draw calls cleanly', () => {
  const shuttle = createElectricCampusShuttleProp();
  const shuttleBox = new THREE.Box3().setFromObject(shuttle.group);
  const shuttleSize = shuttleBox.getSize(new THREE.Vector3());
  assert.ok(shuttleSize.x > 1.3 && shuttleSize.x < 1.85);
  assert.ok(shuttleSize.z > 3.1 && shuttleSize.z < 3.9);
  assert.ok(shuttleSize.y > 1.9 && shuttleSize.y < 2.3);
  assert.ok(shuttle.geometries.length <= 3 && shuttle.materials.length <= 3);
  for (const g of shuttle.geometries) g.dispose();
  for (const m of shuttle.materials) m.dispose();

  const cycleVan = createBangladeshiCycleVanProp();
  const vanBox = new THREE.Box3().setFromObject(cycleVan.group);
  const vanSize = vanBox.getSize(new THREE.Vector3());
  assert.ok(vanSize.x > 0.9 && vanSize.x < 1.5);
  assert.ok(vanSize.z > 2.0 && vanSize.z <= 2.95);
  assert.equal(cycleVan.geometries.length, 1);
  assert.equal(cycleVan.materials.length, 1);
  for (const g of cycleVan.geometries) g.dispose();
  for (const m of cycleVan.materials) m.dispose();

  const coach = createParkedCampusCoachProp();
  const coachBox = new THREE.Box3().setFromObject(coach.group);
  const coachSize = coachBox.getSize(new THREE.Vector3());
  assert.ok(coachSize.z > 8.5 && coachSize.z < 10.0);
  assert.ok(coachSize.y > 2.7 && coachSize.y < 3.3);
  for (const g of coach.geometries) g.dispose();
  for (const m of coach.materials) m.dispose();
});

test('Night time-of-day preset activates cleanly while invalid midnight still throws', () => {
  const night = campusTimeOfDayLighting({ season: 'march', timeOfDay: 'night', sky: 'clear' });
  assert.equal(night.timeOfDay, 'night');
  assert.equal(night.emissiveBoost, 1.0);
  assert.ok(night.sun.intensity > 0 && night.sun.intensity < 0.5);
  assert.equal(night.skyColor, 0x0b152a);
  assert.throws(() => campusTimeOfDayLighting({ timeOfDay: 'midnight' }), /timeOfDay/i);
});

test('Place slug resolution and GitHub Pages subpath thumbnails keep default search IMG-free', async () => {
  const { fetchImpl, textureLoader } = createLocalAssetMocks();
  const loader = new IUCampusAssetLoader({
    baseUrl: '/Days-in-Islamic-Uni/assets/textures',
    fetchImpl,
    textureLoader,
  });
  await loader.init();

  const libPlace = {
    id: 'buildings:532464097',
    buildingOsmType: 'way',
    buildingId: '532464097',
    kind: 'building',
    name: 'Central Library',
    names: { en: 'Central Library', bn: 'কেন্দ্রীয় গ্রন্থাগার' },
    aliases: [],
    x: 0,
    y: 0,
    z: 0,
  };
  assert.equal(resolvePlaceAssetSlug(libPlace), 'central-library');
  const thumb = getPlaceThumbnailUrl(libPlace, loader);
  assert.match(thumb, /^\/Days-in-Islamic-Uni\/assets\/textures\/.*\.webp$/);

  // Mock minimal DOM to verify opt-in thumbnail resolver renders IMG only when provided
  class MockNode extends EventTarget {
    constructor(tag, doc) {
      super();
      this.tagName = tag.toUpperCase();
      this.ownerDocument = doc;
      this.children = [];
      this.attributes = new Map();
      this._text = '';
      this.hidden = false;
      this.value = '';
      this.className = '';
      this.id = '';
      this.parentNode = null;
    }
    set textContent(v) { this.replaceChildren(); this._text = String(v ?? ''); }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
    append(...els) { for (const el of els) { el.remove(); el.parentNode = this; this.children.push(el); } }
    replaceChildren(...els) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; this.append(...els); }
    remove() { if (this.parentNode?.children) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
    contains(el) { for (let c = el; c; c = c.parentNode) if (c === this) return true; return false; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    focus() { this.ownerDocument.activeElement = this; this.dispatchEvent(new Event('focus')); }
    blur() { this.ownerDocument.activeElement = null; this.dispatchEvent(new Event('blur')); }
  }
  const doc = new EventTarget();
  doc.createdTags = [];
  doc.createElement = (t) => { doc.createdTags.push(t.toUpperCase()); return new MockNode(t, doc); };
  doc.body = doc.createElement('body');

  const ui = mountPlaceSearch({
    places: [libPlace],
    parent: doc.body,
    onSelect: () => {},
    resolveThumbnail: (p) => getPlaceThumbnailUrl(p, loader),
  });
  ui.focus();
  const list = ui.element.children.find((c) => c.getAttribute('role') === 'listbox');
  const option = list.children[0];
  const img = option.children.find((c) => c.tagName === 'IMG');
  assert.ok(img, 'Expected lazy IMG thumbnail when resolveThumbnail callback is supplied');
  assert.equal(img.src, thumb);
  ui.destroy();
  loader.dispose();
});

test('applyWaveCPhotoEnhancements attaches transit props, skybox, dusk/night modes and disposes once', async () => {
  const osmXml = readFileSync(path.join(ROOT_DIR, 'public', 'data', 'map.osm'), 'utf8');
  const mapData = buildMapData(parseOsm(osmXml));
  const world = buildWorld(mapData);
  const simulation = new CampusSimulation(mapData, world.collisionGroup, { scenery: world.scenery });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9bb8d6);
  const mockRenderer = { toneMappingExposure: 1.0 };
  const atmosphere = createCampusAtmosphere(mockRenderer, scene);

  const beforeCollisions = collisionFingerprint(world.collisionGroup);
  const { fetchImpl, textureLoader, createdTextures } = createLocalAssetMocks();
  const loader = new IUCampusAssetLoader({
    baseUrl: '/Days-in-Islamic-Uni/assets/textures',
    fetchImpl,
    textureLoader,
  });

  const resources = await applyWaveCPhotoEnhancements(world, loader, {
    mapData,
    renderer: mockRenderer,
    scene,
    simulation,
    atmosphere,
    lightingConfig: campusTimeOfDayLighting({ timeOfDay: 'golden' }),
  });

  assert.ok(resources, 'Wave C resources should initialize');
  assert.equal(world.waveCResources, resources);
  assert.equal(collisionFingerprint(world.collisionGroup), beforeCollisions, 'Zero collider mutations');

  // Verify drivable bus PBR body maps, slogan-free BRTC flank decals, coach, EV shuttles, and cycle vans exist
  const busRedMesh = simulation.bus.model.body.getObjectByName('bus-red-shell');
  const busBeltMesh = simulation.bus.model.body.getObjectByName('bus-cream-livery');
  assert.ok(busRedMesh?.material?.map?.isTexture, 'Drivable bus crimson body has .webp albedo map');
  assert.ok(busBeltMesh?.material?.map?.isTexture, 'Drivable bus cream/trim livery has .webp albedo map');
  assert.ok(resources.overlayGroup.getObjectByName('bus-wave-c-banner-left'));
  assert.ok(resources.overlayGroup.getObjectByName('bus-wave-c-banner-right'));
  assert.ok(resources.overlayGroup.getObjectByName('iu-white-orange-coach-01'));
  assert.equal(resources.overlayGroup.getObjectByName('electric-campus-shuttle-1'), undefined, 'no look-alike shuttles that cannot be boarded');
  assert.equal(simulation.parkedVehicles.length, 5, 'coach and four cycle vans are solid');
  assert.ok(resources.overlayGroup.getObjectByName('bangladeshi-cycle-van-1'));

  // Verify skybox & daytime mode (Main Gate v4 GLB drives its own night glow via mainGate.applyTimeOfDay)
  assert.ok(scene.background?.isTexture, 'Daytime mode binds equirectangular 360 skybox');
  assert.ok(loader.nightMaterials.length >= 2, 'Library & Auditorium night materials registered');
  assert.ok(loader.nightMaterials.every((m) => m.emissiveIntensity === 0.0));

  // Switch to Dusk -> lake dusk calibration & 0.55 emissive
  resources.applyTimeOfDay(campusTimeOfDayLighting({ timeOfDay: 'dusk' }));
  assert.equal(scene.background?.isColor, true);
  assert.equal(world.waterBaseHex, 0x1e334d);
  assert.ok(loader.nightMaterials.every((m) => m.emissiveIntensity === 0.55));

  // Switch to Night -> full 1.35 emissive & deep night water
  resources.applyTimeOfDay(campusTimeOfDayLighting({ timeOfDay: 'night' }));
  assert.equal(world.waterBaseHex, 0x0e1a2e);
  assert.ok(loader.nightMaterials.every((m) => m.emissiveIntensity === 1.35));

  // Ensure world.dispose() + simulation.dispose() dispose each texture cleanly once
  world.dispose();
  world.dispose(); // idempotent
  simulation.dispose();
  atmosphere.dispose();
  for (const tex of createdTextures) {
    assert.equal(tex.userData.disposeCount, 1, `Expected single dispose for ${tex.userData.url}`);
  }
});

test('Parked campus coach batches its 4 road wheels into low draw-call meshes', async () => {
  const { createParkedCampusCoachProp } = await import('../src/world/waveCVehicleProps.js');
  const coach = createParkedCampusCoachProp();
  let meshes = 0;
  coach.group.traverse((o) => { if (o.isMesh) meshes++; });
  assert.ok(meshes <= 6, `expected <= 6 batched meshes on parked coach, got ${meshes}`);
  for (const g of coach.geometries) g.dispose();
  for (const m of coach.materials) m.dispose();
});
