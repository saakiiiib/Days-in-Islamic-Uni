import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createLandmarkMaterialSet,
  partitionLandmarkGeometry,
  buildLandmarkMeshSet,
  createLandmarkSignboard,
} from '../src/world/landmarks/landmarkMaterials.js';

function makeTestLandmarkGeometry() {
  // 3 triangles: 1 vertical wall, 1 vertical glass pane, 1 metal railing bar
  const wallCol = new THREE.Color(0xece4d2);
  const glassCol = new THREE.Color(0x22333b);
  const metalCol = new THREE.Color(0xd9e0e4);

  const pos = [
    // wall tri at y = 0..1
    0, 0, 0, 1, 0, 0, 0, 1, 0,
    // glass tri at y = 1..2
    0, 1, 0, 1, 1, 0, 0, 2, 0,
    // metal tri at y = 2..3
    0, 2, 0, 1, 2, 0, 0, 3, 0,
  ];
  const norm = [
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1, 0, 0, 1,
  ];
  const col = [
    wallCol.r, wallCol.g, wallCol.b, wallCol.r, wallCol.g, wallCol.b, wallCol.r, wallCol.g, wallCol.b,
    glassCol.r, glassCol.g, glassCol.b, glassCol.r, glassCol.g, glassCol.b, glassCol.r, glassCol.g, glassCol.b,
    metalCol.r, metalCol.g, metalCol.b, metalCol.r, metalCol.g, metalCol.b, metalCol.r, metalCol.g, metalCol.b,
  ];
  const uv = [
    0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1,
    0, 0, 1, 0, 0, 1,
  ];
  const aGlass = [0, 0, 0, 1, 1, 1, 0, 0, 0];
  const aWinSeed = [0, 0, 0, 0, 0, 0, 2, 3, 2, 3, 2, 3, 0, 0, 0, 0, 0, 0];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aGlass', new THREE.Float32BufferAttribute(aGlass, 1));
  geo.setAttribute('aWinSeed', new THREE.Float32BufferAttribute(aWinSeed, 2));
  return geo;
}

test('createLandmarkMaterialSet produces distinct PBR roughness and metalness tiers', () => {
  const mats = createLandmarkMaterialSet();
  assert.ok(mats.wall.roughness >= 0.8 && mats.wall.metalness === 0);
  assert.ok(mats.glass.roughness <= 0.15 && mats.glass.envMapIntensity > 1.0);
  assert.ok(mats.metal.metalness >= 0.5 && mats.metal.roughness < mats.wall.roughness);
  assert.equal(mats.wall.side, THREE.FrontSide);
  assert.equal(mats.glass.side, THREE.FrontSide);
  assert.equal(mats.metal.side, THREE.DoubleSide);
  mats.wall.dispose();
  mats.glass.dispose();
  mats.metal.dispose();
});

test('partitionLandmarkGeometry splits wall/glass/metal cleanly and bakes plinth AO on walls only', () => {
  const src = makeTestLandmarkGeometry();
  const res = partitionLandmarkGeometry(src, {
    glassColors: [0x22333b],
    metalColors: [0xd9e0e4],
    bakePlinthAO: true,
    aoFloorY: 0,
    aoHeight: 0.85,
    aoMin: 0.75,
  });

  assert.deepEqual(res.counts, { wall: 3, glass: 3, metal: 3 });
  assert.ok(res.wall && res.glass && res.metal);
  assert.ok(res.glass.getAttribute('aGlass'));
  assert.ok(res.glass.getAttribute('aWinSeed'));
  assert.equal(res.glass.getAttribute('aGlass').getX(0), 1);
  assert.equal(res.wall.getAttribute('aGlass').getX(0), 0);

  // Wall vertex at y=0 should be darkened by plinth AO relative to wall vertex at y=1
  const wallCol = res.wall.getAttribute('color');
  assert.ok(wallCol.getX(0) < wallCol.getX(2), 'base wall vertex should be darker than upper wall vertex');

  src.dispose();
  res.wall.dispose();
  res.glass.dispose();
  res.metal.dispose();
});

test('buildLandmarkMeshSet creates named meshes and disposes all owned resources once', () => {
  const src = makeTestLandmarkGeometry();
  const set = buildLandmarkMeshSet('test-landmark', src, {
    partition: { glassColors: [0x22333b], metalColors: [0xd9e0e4] },
  });

  assert.equal(set.drawCalls, 3);
  assert.equal(set.vertexCount, 9);
  assert.equal(set.meshes.wall.name, 'test-landmark-wall');
  assert.equal(set.meshes.glass.name, 'test-landmark-glass');
  assert.equal(set.meshes.metal.name, 'test-landmark-metal');

  let disposedGeos = 0;
  let disposedMats = 0;
  for (const g of set.geometries) {
    const orig = g.dispose.bind(g);
    g.dispose = () => { disposedGeos++; orig(); };
  }
  for (const m of set.materials) {
    const orig = m.dispose.bind(m);
    m.dispose = () => { disposedMats++; orig(); };
  }

  set.dispose();
  set.dispose(); // idempotent
  assert.equal(disposedGeos, 3);
  assert.equal(disposedMats, 3);
  src.dispose();
});

test('createLandmarkSignboard safely returns null in headless Node without DOM', () => {
  assert.equal(createLandmarkSignboard({ title: 'IU MEDICAL CENTRE' }), null);
});
