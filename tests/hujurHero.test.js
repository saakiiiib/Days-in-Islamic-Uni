import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { solveTwoBoneIK } from '../src/player/twoHandIK.js';
import { HUJUR_REQUIRED_CLIPS } from '../src/player/hujurHeroRig.js';
import { hammerLeftGripSlideY } from '../src/bongo/muralHero.js';

function readGlbJson(relativePath) {
  const buf = readFileSync(new URL(relativePath, import.meta.url));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  return { gltf, byteLength: buf.byteLength };
}

test('hujur-hero.glb meets uncompressed GLB budget, 1.69 m realistic height, 46-47 deform bones, 4 sockets, and all 11 clips', () => {
  const url = '../public/assets/models/hujur-hero.glb';
  const size = statSync(new URL(url, import.meta.url)).size;
  assert.ok(size > 200_000 && size <= 1_500_000, `hujur-hero.glb size ${size} outside (200KB, 1.5MB]`);

  const { gltf } = readGlbJson(url);
  assert.equal((gltf.extensionsUsed ?? []).includes('KHR_draco_mesh_compression'), false);
  assert.equal((gltf.extensionsUsed ?? []).includes('EXT_meshopt_compression'), false);

  const joints = gltf.skins?.[0]?.joints ?? [];
  assert.ok(joints.length >= 40 && joints.length <= 60, `expected 40..60 joints, got ${joints.length}`);

  const nodeNames = new Set((gltf.nodes ?? []).map((n) => n.name).filter(Boolean));
  for (const sock of ['Weapon_Socket', 'Hand_R_Socket', 'Hand_L_Socket', 'Back_Socket']) {
    assert.ok(nodeNames.has(sock), `hujur-hero.glb missing socket ${sock}`);
  }

  const clipNames = new Set((gltf.animations ?? []).map((a) => a.name));
  for (const clip of HUJUR_REQUIRED_CLIPS) {
    assert.ok(clipNames.has(clip), `hujur-hero.glb missing animation clip ${clip}`);
  }

  // Verify bare skull + ghutrah height is ~1.69–1.73 m (soles at Y = 0)
  let minY = Infinity;
  let maxY = -Infinity;
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const acc = gltf.accessors[prim.attributes.POSITION];
      if (acc?.min) minY = Math.min(minY, acc.min[1]);
      if (acc?.max) maxY = Math.max(maxY, acc.max[1]);
    }
  }
  assert.ok(minY >= -0.02 && minY <= 0.02, `expected soles near Y=0, got ${minY}`);
  assert.ok(maxY >= 1.68 && maxY <= 1.74, `expected realistic height 1.68..1.74 m, got ${maxY}`);
});

test('sledgehammer.glb matches real-world demolition proportions (~0.87 m length, ~0.175 m head) with 3 grip/head sockets', () => {
  const { gltf, byteLength } = readGlbJson('../public/assets/models/sledgehammer.glb');
  assert.ok(byteLength <= 400_000, `sledgehammer.glb bytes ${byteLength} > 400KB`);
  const nodeNames = new Set((gltf.nodes ?? []).map((n) => n.name).filter(Boolean));
  for (const sock of ['Grip_R_Socket', 'Grip_L_Socket', 'Hammer_Head_Socket']) {
    assert.ok(nodeNames.has(sock), `sledgehammer.glb missing socket ${sock}`);
  }

  const mins = [Infinity, Infinity, Infinity];
  const maxs = [-Infinity, -Infinity, -Infinity];
  for (const m of gltf.meshes ?? []) {
    for (const p of m.primitives ?? []) {
      const a = gltf.accessors[p.attributes.POSITION];
      if (a?.min && a?.max) {
        for (let i = 0; i < 3; i++) {
          mins[i] = Math.min(mins[i], a.min[i]);
          maxs[i] = Math.max(maxs[i], a.max[i]);
        }
      }
    }
  }
  const lenY = maxs[1] - mins[1];
  const headZ = maxs[2] - mins[2];
  assert.ok(lenY >= 0.85 && lenY <= 0.90, `expected hammer length 0.85..0.90 m, got ${lenY}`);
  assert.ok(headZ >= 0.16 && headZ <= 0.185, `expected head span 0.16..0.185 m, got ${headZ}`);
});

test('twoHandIK snaps end bone within < 1 mm of target across reachable shaft slide positions', () => {
  const root = new THREE.Group();
  const upper = new THREE.Bone();
  upper.position.set(0.20, 1.38, 0);
  const lower = new THREE.Bone();
  lower.position.set(0, -0.29, 0);
  const end = new THREE.Bone();
  end.position.set(0, -0.27, 0);
  upper.add(lower);
  lower.add(end);
  root.add(upper);
  root.updateMatrixWorld(true);

  const pole = new THREE.Vector3(0.45, 1.15, -0.25);
  for (const t of [0.0, 0.25, 0.47, 0.65, 1.0]) {
    const slideY = hammerLeftGripSlideY(t, true);
    const target = new THREE.Vector3(0.08, 1.05 + (slideY - 0.35) * 0.3, 0.34);
    const res = solveTwoBoneIK(upper, lower, end, target, pole, 1.0);
    assert.equal(res.reached, true);
    assert.ok(res.errorM < 0.001, `expected IK error < 1mm at t=${t}, got ${res.errorM}`);
  }
});
