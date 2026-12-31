import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

import { parseOsm, buildMapData, pointInPolygon } from '../src/map/index.js';
import { chooseEntries } from '../src/world/facades.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { IUCampusAssetLoader } from '../src/assets/iuAssetLoader.js';
import { applyWaveAPhotoEnhancements } from '../src/world/waveAVisuals.js';
import { applyWaveBPhotoEnhancements } from '../src/world/waveBVisuals.js';
import { RESIDENTIAL_HALL_IDS } from '../src/world/landmarks/residentialHalls.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXTURES_DIR = path.join(ROOT_DIR, 'public', 'assets', 'textures');

const WAVE_B_STEMS = [
  'business-administration-building__albedo-facade__04',
  'birshreshtha-hamidur-rahman-auditorium__albedo-facade__03',
  'faculty-building__albedo-facade__05',
  'mir-mosharraf-hossain-academic-building__albedo-facade__01',
  'faculty-of-applied-science-and-technology__albedo-facade__02',
  'central-library__albedo-facade__05',
  'central-cafeteria__albedo-facade__03',
  'central-cafeteria__decal-signage__01',
  'new-administrative-building__albedo-facade__01',
  'new-administrative-building__decal-signage__01',
  'central-gymnasium__interior-mesh__01',
  'central-gymnasium__interior-mesh__02',
  'faculty-building__interior-mesh__01',
  'shah-azizur-rahman-hall__albedo-facade__01',
  'shah-azizur-rahman-hall__decal-signage__01',
  'lalon-shah-hall__albedo-facade__01',
  'lalon-shah-hall__decal-signage__01',
  'shahid-ziaur-rahman-hall__albedo-facade__01',
  'shahid-ziaur-rahman-hall__decal-signage__01',
  'saddam-hossain-hall__albedo-facade__05',
  'khaleda-zia-hall__albedo-facade__07',
  'july-36-hall__albedo-facade__01',
  'july-36-hall__decal-signage__01',
  'shahid-anas-hall__albedo-facade__01',
  'shahid-anas-hall__decal-signage__01',
  'ummul-mumineen-aisha-siddiqa-hall__albedo-facade__01',
  'ummul-mumineen-aisha-siddiqa-hall__decal-signage__01',
];

function createLocalAssetMocks() {
  const createdTextures = [];
  const initCalls = [];
  const renderer = {
    capabilities: { getMaxAnisotropy: () => 8 },
    initTexture(tex) {
      initCalls.push(tex);
    },
  };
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
  return { renderer, fetchImpl, textureLoader, createdTextures, initCalls };
}

function collisionFingerprint(collisionGroup) {
  const parts = [];
  collisionGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) {
      parts.push(`${obj.name}:${obj.geometry.getAttribute('position')?.count ?? 0}`);
    }
  });
  return parts.join('|');
}

test('All Wave B texture stems exist in WEBGL_TEXTURE_MANIFEST with relative paths and disk .webp assets', () => {
  const manifest = JSON.parse(readFileSync(path.join(TEXTURES_DIR, 'WEBGL_TEXTURE_MANIFEST.json'), 'utf8'));
  const byStem = new Map(manifest.assets.map((a) => [a.stem, a]));

  for (const stem of WAVE_B_STEMS) {
    const rec = byStem.get(stem);
    assert.ok(rec, `Missing Wave B stem in manifest: ${stem}`);
    for (const url of Object.values(rec.webgl_urls)) {
      assert.ok(!url.startsWith('/'), `Manifest URL must stay relative: ${url}`);
      const rel = url.replace(/^assets\/textures\//, '');
      assert.ok(existsSync(path.join(TEXTURES_DIR, rel)), `Missing baked file: ${rel}`);
    }
  }
});

test('applyWaveBPhotoEnhancements applies academic zoning, interiors, 2026 halls, preserves clearances & disposes cleanly', async () => {
  const mapData = buildMapData(parseOsm(readFileSync(path.join(ROOT_DIR, 'public/data/map.osm'), 'utf8')), {
    trimToCampus: true,
  });
  const world = buildWorld(mapData);
  const beforeColliders = collisionFingerprint(world.collisionGroup);

  const mocks = createLocalAssetMocks();
  const assetLoader = new IUCampusAssetLoader({
    baseUrl: 'assets/textures',
    renderer: mocks.renderer,
    fetchImpl: mocks.fetchImpl,
    textureLoader: mocks.textureLoader,
  });

  await applyWaveAPhotoEnhancements(world, assetLoader, { mapData, renderer: mocks.renderer });
  const waveB = await applyWaveBPhotoEnhancements(world, assetLoader, { mapData, renderer: mocks.renderer });
  assert.ok(waveB, 'waveB resources returned');
  assert.ok(mocks.initCalls.length >= 25, `Paced GPU initTexture called (${mocks.initCalls.length}x)`);

  // 1. Academic zoning & special landmarks
  const findLandmark = (name) => {
    for (const m of world.landmarkModels) {
      const obj = m.group?.getObjectByName?.(name);
      if (obj) return obj;
    }
    return null;
  };
  for (const wallName of [
    'academic-landmark-administration-architecture',
    'academic-landmark-newAdministration-architecture',
    'academic-landmark-rabindraNazrul-architecture',
    'academic-landmark-ibnSina-architecture',
    'academic-landmark-businessAdmin-architecture',
    'auditorium-layered-roof-and-arches',
    'central-library-architecture',
    'medical-centre-wall',
  ]) {
    assert.ok(findLandmark(wallName)?.material?.normalMap, `Landmark wall PBR normalMap missing: ${wallName}`);
  }
  const mmhWall = world.group?.getObjectByName?.('mir-mosharraf-pinwheel-wall');
  if (mmhWall) {
    assert.ok(mmhWall.material?.normalMap, 'Mir Mosharraf wall PBR normalMap missing');
  }

  for (const name of [
    'wave-b-cladding-faculty-ochre',
    'wave-b-cladding-mir-mosharraf-ochre',
    'wave-b-cladding-fast-concrete',
    'wave-b-cladding-central-cafeteria',
    'cafeteria-signboard-decal',
    'cafeteria-wooden-door-left',
    'cafeteria-wooden-door-right',
    'cafeteria-alpana-mural-decal',
    'new-admin-construction-scaffolding',
    'new-admin-architectural-billboard',
    'central-gymnasium-court-floor',
    'central-gymnasium-interior-wall',
    'faculty-classroom-interior-floor',
    'faculty-classroom-desks',
  ]) {
    assert.ok(waveB.overlayGroup.getObjectByName(name), `Expected Wave B object: ${name}`);
  }

  // Verify non-colliding interiors lie cleanly inside their mapped OSM footprints
  const gymB = mapData.buildings.find((b) => String(b.id) === '970122772');
  const gymFloor = waveB.overlayGroup.getObjectByName('central-gymnasium-court-floor');
  assert.ok(pointInPolygon([gymFloor.position.x, gymFloor.position.z], gymB.polygons[0]));

  const facB = mapData.buildings.find((b) => String(b.id) === '18079381');
  const classFloor = waveB.overlayGroup.getObjectByName('faculty-classroom-interior-floor');
  assert.ok(pointInPolygon([classFloor.position.x, classFloor.position.z], facB.polygons[0]));

  // 2. Residential Halls 2026 nameplates & PBR (all 8 halls + Jia Hall Mosque)
  for (const meshName of [
    'shah-azizur-architecture',
    'lalon-shah-architecture',
    'shahid-ziaur-architecture',
    'saddam-hossain-architecture',
    'khaleda-zia-architecture',
    'july-36-architecture',
    'shahid-anas-architecture',
    'aisha-siddiqa-architecture',
    'jia-hall-mosque-architecture',
  ]) {
    assert.ok(findLandmark(meshName)?.material?.normalMap, `Hall PBR normalMap missing: ${meshName}`);
  }

  for (const signName of [
    'hall-signboard-shah-azizur-bijoy24',
    'hall-signboard-lalon-shah',
    'hall-signboard-shahid-ziaur',
    'hall-signboard-saddam-hossain',
    'hall-signboard-khaleda-zia',
    'hall-signboard-july-36',
    'hall-signboard-shahid-anas',
    'hall-signboard-aisha-siddiqa',
    'hall-signboard-jia-hall-mosque',
  ]) {
    assert.ok(waveB.overlayGroup.getObjectByName(signName), `Hall signboard missing: ${signName}`);
  }

  // Guardrail: Only wall meshes receive brick/plaster normals (never -glass, -metal, or -signboard)
  for (const model of world.landmarkModels) {
    model.group?.traverse?.((obj) => {
      if (!obj.isMesh) return;
      const name = String(obj.name ?? '');
      if (name.endsWith('-glass') || name.endsWith('-metal') || name.endsWith('-signboard')) {
        assert.equal(obj.material?.normalMap ?? null, null, `Non-wall mesh must not receive normalMap: ${name}`);
        assert.equal(obj.material?.roughnessMap ?? null, null, `Non-wall mesh must not receive roughnessMap: ${name}`);
      }
    });
  }

  // 3. Guardrail: Ground-level entrances remain 100% raycast-clear against waveB overlayGroup (y = 0.08..2.6 m)
  waveB.overlayGroup.updateMatrixWorld(true);
  const entryCheckIds = [
    '532464636', // Central Cafeteria
    '929202651', // New Administrative Building
    '18079381', // Faculty Building
    '1317423240', // Mir Mosharraf
    '18079379', // FAST
    ...Object.values(RESIDENTIAL_HALL_IDS),
  ];
  for (const id of entryCheckIds) {
    const b = mapData.buildings.find((x) => String(x.id) === id);
    const entry = chooseEntries(b, mapData.roads, mapData.entrances)[0];
    assert.ok(entry, `Expected primary entry for ${id}`);
    for (const y of [0.08, 0.8, 1.7, 2.55]) {
      for (const offset of [-0.6, 0, 0.6]) {
        const origin = entry.edge.at(entry.distance + offset, y, 4.5);
        const ray = new THREE.Raycaster(
          new THREE.Vector3(...origin),
          new THREE.Vector3(-entry.edge.nx, 0, -entry.edge.nz),
          0,
          4.55
        );
        const hits = ray.intersectObject(waveB.overlayGroup, true);
        assert.equal(hits.length, 0, `Wave B obstructed entry for ${id} at y=${y}, off=${offset}`);
      }
    }
  }

  // 4. Guardrail: Zero collider changes
  assert.equal(collisionFingerprint(world.collisionGroup), beforeColliders);

  // 5. Guardrail: Track Wave B overlay geometries/materials and verify exact 1x disposal
  const geoCounts = new Map();
  const matCounts = new Map();
  waveB.overlayGroup.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!geoCounts.has(obj.geometry)) {
      geoCounts.set(obj.geometry, 0);
      obj.geometry.addEventListener('dispose', () =>
        geoCounts.set(obj.geometry, geoCounts.get(obj.geometry) + 1)
      );
    }
    if (!matCounts.has(obj.material)) {
      matCounts.set(obj.material, 0);
      obj.material.addEventListener('dispose', () =>
        matCounts.set(obj.material, matCounts.get(obj.material) + 1)
      );
    }
  });

  world.dispose();
  world.dispose();

  assert.equal(assetLoader.disposed, true);
  assert.equal(world.group.children.length, 0);
  assert.equal(world.collisionGroup.children.length, 0);
  for (const tex of mocks.createdTextures) {
    assert.equal(tex.userData.disposeCount, 1, `Texture disposed ${tex.userData.disposeCount}x: ${tex.userData.url}`);
  }
  for (const [, count] of geoCounts) {
    assert.equal(count, 1, `Wave B geometry disposed ${count}x`);
  }
  for (const [, count] of matCounts) {
    assert.equal(count, 1, `Wave B material disposed ${count}x`);
  }
});
