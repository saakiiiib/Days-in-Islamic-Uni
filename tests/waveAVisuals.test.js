import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

import { parseOsm, buildMapData, pointInPolygon, pointToSegmentDistance } from '../src/map/index.js';
import { buildWorld } from '../src/world/buildWorld.js';
import { IUCampusAssetLoader } from '../src/assets/iuAssetLoader.js';
import { applyWaveAPhotoEnhancements } from '../src/world/waveAVisuals.js';
import { CENTRAL_MOSQUE_ID } from '../src/world/landmarks/centralMosque.js';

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
    const raw = readFileSync(fullPath, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(raw) };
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

test('WEBGL_TEXTURE_MANIFEST and campus_trims_atlas respect relative URLs and resolution caps', () => {
  const manifestPath = path.join(TEXTURES_DIR, 'WEBGL_TEXTURE_MANIFEST.json');
  const atlasPath = path.join(TEXTURES_DIR, 'atlases', 'campus_trims_atlas.json');
  assert.ok(existsSync(manifestPath), 'WEBGL_TEXTURE_MANIFEST.json exists');
  assert.ok(existsSync(atlasPath), 'campus_trims_atlas.json exists');

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const atlas = JSON.parse(readFileSync(atlasPath, 'utf8'));

  assert.equal(manifest.total_baked_assets, 207);
  assert.equal(manifest.assets.length, 207);

  for (const mapUrl of Object.values(atlas.maps)) {
    assert.ok(!mapUrl.startsWith('/'), `Atlas URL must be relative: ${mapUrl}`);
    const rel = mapUrl.replace(/^assets\/textures\//, '');
    assert.ok(existsSync(path.join(TEXTURES_DIR, rel)), `Atlas map exists on disk: ${rel}`);
  }

  for (const asset of manifest.assets) {
    const [w, h] = asset.resolution.split('x').map(Number);
    if (asset.visual_role === 'skybox-360') {
      assert.equal(asset.resolution, '4096x2048');
    } else {
      assert.ok(w <= 2048 && h <= 2048, `Standard texture ${asset.stem} exceeds 2048px cap: ${asset.resolution}`);
    }
    for (const url of Object.values(asset.webgl_urls)) {
      assert.ok(!url.startsWith('/'), `Manifest URL must not start with /: ${url}`);
      const rel = url.replace(/^assets\/textures\//, '');
      assert.ok(existsSync(path.join(TEXTURES_DIR, rel)), `Baked texture missing: ${rel}`);
    }
  }
});

test('IUCampusAssetLoader resolves subpath URLs cleanly and tracks/disposes resources idempotently', async () => {
  const originalLocation = globalThis.location;
  try {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: { pathname: '/Days-in-Islamic-Uni/index.html' },
    });
    const mocks = createLocalAssetMocks();
    const loader = new IUCampusAssetLoader({
      fetchImpl: mocks.fetchImpl,
      textureLoader: mocks.textureLoader,
    });
    assert.equal(loader.baseUrl, '/Days-in-Islamic-Uni/assets/textures');
    assert.equal(
      loader.resolveTextureUrl('assets/textures/01_hero_landmarks/main-gate/sample.webp'),
      '/Days-in-Islamic-Uni/assets/textures/01_hero_landmarks/main-gate/sample.webp'
    );
    assert.equal(
      loader.resolveTextureUrl('/assets/textures/01_hero_landmarks/main-gate/sample.webp'),
      '/Days-in-Islamic-Uni/assets/textures/01_hero_landmarks/main-gate/sample.webp'
    );

    await loader.init();
    const mat = await loader.createDecalMaterial('main-gate__decal-signage__01');
    let matDisposeCount = 0;
    mat.addEventListener('dispose', () => {
      matDisposeCount++;
    });

    assert.ok(mocks.createdTextures.length >= 1);
    loader.dispose();
    loader.dispose(); // idempotent

    assert.equal(loader.disposed, true);
    assert.equal(matDisposeCount, 1);
    for (const tex of mocks.createdTextures) {
      assert.equal(tex.userData.disposeCount, 1);
    }
  } finally {
    if (originalLocation === undefined) {
      delete globalThis.location;
    } else {
      Object.defineProperty(globalThis, 'location', { configurable: true, value: originalLocation });
    }
  }
});

test('applyWaveAPhotoEnhancements applies Wave A without mutating colliders/coordinates and disposes cleanly', async () => {
  const mapData = buildMapData(parseOsm(readFileSync(path.join(ROOT_DIR, 'public/data/map.osm'), 'utf8')));
  const world = buildWorld(mapData);
  const beforeColliders = collisionFingerprint(world.collisionGroup);
  const beforePlacements = world.monumentsPlaza.placements.map((p) => ({ id: p.id, x: p.x, z: p.z, yaw: p.yaw }));

  const mocks = createLocalAssetMocks();
  const assetLoader = new IUCampusAssetLoader({
    baseUrl: 'assets/textures',
    fetchImpl: mocks.fetchImpl,
    textureLoader: mocks.textureLoader,
  });

  const waveA = await applyWaveAPhotoEnhancements(world, assetLoader, { mapData });
  assert.ok(waveA, 'waveA resources returned');

  // 1. Main Gate decals & height budget
  const gateRig = world.mainGate.group.getObjectByName('main-gate-rig');
  const graffitiMesh = gateRig.getObjectByName('graffiti-decal');
  const kalimaMesh = gateRig.getObjectByName('rooftop-kalima-calligraphy');
  const signMesh = gateRig.getObjectByName('central-signboard');
  assert.equal(graffitiMesh.visible, true);
  assert.ok(graffitiMesh.material.map);
  assert.ok(kalimaMesh.material.map);
  assert.ok(signMesh.material.map);
  assert.equal(signMesh.material.color.getHex(), 0xffffff);

  world.mainGate.group.updateMatrixWorld(true);
  const gateBox = new THREE.Box3().setFromObject(world.mainGate.group);
  assert.ok(gateBox.max.y <= 10.72, `Gate maxY ${gateBox.max.y} exceeded 10.72`);

  // 2. Alpana & N704 roads
  assert.ok(waveA.overlayGroup.getObjectByName('alpana-main-avenue'));
  assert.ok(waveA.overlayGroup.getObjectByName('n704-highway-surface'));
  assert.ok(world.materials.paths.normalMap);

  // 3. Central Mosque exterior PBR + interior inside polygon
  const mosqueMesh = world.landmarkModels
    .find((m) => m.group?.getObjectByName?.('central-mosque-domes-and-arches'))
    ?.group.getObjectByName('central-mosque-domes-and-arches');
  assert.ok(mosqueMesh.geometry.getAttribute('uv'), 'Mosque geometry received UVs');
  assert.ok(mosqueMesh.material.normalMap, 'Mosque exterior normalMap attached');

  const carpetMesh = waveA.overlayGroup.getObjectByName('central-mosque-prayer-carpet');
  const qiblaMesh = waveA.overlayGroup.getObjectByName('central-mosque-qibla-calligraphy');
  const domeMesh = waveA.overlayGroup.getObjectByName('central-mosque-dome-medallion');
  assert.ok(carpetMesh && qiblaMesh && domeMesh, 'All 3 Mosque interior meshes created');

  const mosqueBuilding = mapData.buildings.find((b) => String(b.id) === CENTRAL_MOSQUE_ID);
  const mosquePoly = mosqueBuilding.polygons[0];
  assert.ok(pointInPolygon([carpetMesh.position.x, carpetMesh.position.z], mosquePoly));
  let wallDist = Infinity;
  for (const ring of mosquePoly) {
    for (let i = 0, prev = ring.length - 1; i < ring.length; prev = i++) {
      wallDist = Math.min(wallDist, pointToSegmentDistance([qiblaMesh.position.x, qiblaMesh.position.z], ring[prev], ring[i]));
    }
  }
  assert.ok(wallDist >= 3.4, `Qibla panel too close to mosque wall: ${wallDist}`);

  // 4. South Monuments decals & stone PBR (albedo + normal + roughness)
  assert.ok(waveA.overlayGroup.getObjectByName('mukta-bangla-plaque-decal'));
  assert.ok(waveA.overlayGroup.getObjectByName('zero-point-mural-decal'));
  assert.ok(world.monumentsPlaza.group.getObjectByName('zero-point-mural-monument').material.map);
  assert.ok(world.monumentsPlaza.group.getObjectByName('zero-point-mural-monument').material.normalMap);
  assert.ok(world.monumentsPlaza.group.getObjectByName('mukta-bangla-monument').material.map);
  assert.ok(world.monumentsPlaza.group.getObjectByName('sotota-fountain-stonework').material.map);
  assert.ok(world.monumentsPlaza.group.getObjectByName('sotota-fountain-stonework').material.normalMap);
  assert.ok(world.monumentsPlaza.group.getObjectByName('shaheed-minar').children[0].material.map);
  assert.ok(world.monumentsPlaza.group.getObjectByName('shaheed-minar').children[0].material.normalMap);
  assert.ok(world.monumentsPlaza.group.getObjectByName('martyrs-memorial').children[0].material.map);
  assert.ok(world.monumentsPlaza.group.getObjectByName('martyrs-memorial').children[0].material.normalMap);
  assert.ok(world.monumentsPlaza.group.getObjectByName('heritage-plaza-aprons').material.map);

  // 5. Mofiz Lake Bridges
  assert.ok(world.materials.bridge.normalMap);
  assert.equal(world.materials.rail.color.getHex(), 0x9cb8c9);
  const bridgeArches = [];
  waveA.overlayGroup.traverse((obj) => {
    if (obj.isMesh && obj.name.startsWith('mofiz-lake-bridge-arch-')) bridgeArches.push(obj);
  });
  assert.ok(bridgeArches.length >= 2, 'Steel bridge arches created');

  // Guardrails: zero collider changes & zero monument shifts
  assert.equal(collisionFingerprint(world.collisionGroup), beforeColliders);
  assert.deepEqual(
    world.monumentsPlaza.placements.map((p) => ({ id: p.id, x: p.x, z: p.z, yaw: p.yaw })),
    beforePlacements
  );

  // Track overlay mesh geometry/material disposals
  const overlayGeoCounts = new Map();
  const overlayMatCounts = new Map();
  waveA.overlayGroup.traverse((obj) => {
    if (obj.isMesh) {
      if (!overlayGeoCounts.has(obj.geometry)) {
        overlayGeoCounts.set(obj.geometry, 0);
        obj.geometry.addEventListener('dispose', () =>
          overlayGeoCounts.set(obj.geometry, overlayGeoCounts.get(obj.geometry) + 1)
        );
      }
      if (!overlayMatCounts.has(obj.material)) {
        overlayMatCounts.set(obj.material, 0);
        obj.material.addEventListener('dispose', () =>
          overlayMatCounts.set(obj.material, overlayMatCounts.get(obj.material) + 1)
        );
      }
    }
  });

  // Dispose twice and assert clean 1x disposal
  world.dispose();
  world.dispose();

  assert.equal(assetLoader.disposed, true);
  assert.equal(world.group.children.length, 0);
  assert.equal(world.collisionGroup.children.length, 0);
  for (const tex of mocks.createdTextures) {
    assert.equal(tex.userData.disposeCount, 1, `Texture disposed ${tex.userData.disposeCount}x: ${tex.userData.url}`);
  }
  for (const [, count] of overlayGeoCounts) {
    assert.equal(count, 1, `Overlay geometry disposed ${count}x`);
  }
  for (const [, count] of overlayMatCounts) {
    assert.equal(count, 1, `Overlay material disposed ${count}x`);
  }
});
