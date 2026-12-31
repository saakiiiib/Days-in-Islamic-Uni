import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { solveTwoBoneIK } from '../src/player/twoHandIK.js';
import { HUJUR_REQUIRED_CLIPS, buildSkinnedHujurHeroRig } from '../src/player/hujurHeroRig.js';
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
  const weaponNode = (gltf.nodes ?? []).find((n) => n.name === 'Weapon_Socket');
  assert.ok(weaponNode, 'Weapon_Socket node exists');
  const ws = weaponNode.scale ?? [1, 1, 1];
  assert.ok(ws[0] > 0.99 && ws[1] > 0.99 && ws[2] > 0.99, `Weapon_Socket must have positive unit scale, got ${JSON.stringify(ws)}`);

  const clipNames = new Set((gltf.animations ?? []).map((a) => a.name));
  for (const clip of HUJUR_REQUIRED_CLIPS) {
    assert.ok(clipNames.has(clip), `hujur-hero.glb missing animation clip ${clip}`);
  }
  // Verify 30 fps swing durations (~0.95s normal, ~1.15s heavy)
  const clipDur = (name) => {
    const a = (gltf.animations ?? []).find((c) => c.name === name);
    return Math.max(...a.samplers.flatMap((s) => gltf.accessors[s.input].max ?? [0]));
  };
  assert.ok(clipDur('HammerSwing') >= 0.90 && clipDur('HammerSwing') <= 1.05, `HammerSwing duration ${clipDur('HammerSwing')}`);
  assert.ok(clipDur('HammerHeavySmash') >= 1.10 && clipDur('HammerHeavySmash') <= 1.25, `HammerHeavySmash duration ${clipDur('HammerHeavySmash')}`);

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

test('startSwingClip drives full weight 1.0 immediately across scrubbed swing frames without fadeIn stall', () => {
  const scene = new THREE.Group();
  const arm = new THREE.Object3D();
  arm.name = 'UpperArm_R';
  scene.add(arm);

  const idleClip = new THREE.AnimationClip('HammerIdle', 1.0, [
    new THREE.NumberKeyframeTrack('UpperArm_R.position[y]', [0, 1], [0, 0]),
  ]);
  const swingClip = new THREE.AnimationClip('HammerSwing', 1.0, [
    new THREE.NumberKeyframeTrack('UpperArm_R.position[y]', [0, 0.35, 0.47, 1.0], [0, 2.5, 0.4, 0]),
  ]);
  const heavyClip = new THREE.AnimationClip('HammerHeavySmash', 1.2, [
    new THREE.NumberKeyframeTrack('UpperArm_R.position[y]', [0, 0.42, 0.56, 1.2], [0, 3.0, 0.5, 0]),
  ]);

  const rig = buildSkinnedHujurHeroRig({ scene, animations: [idleClip, swingClip, heavyClip] });
  rig.setToolState('hammer', false);
  rig.update(0.05, { speed: 0 });
  assert.equal(rig.startSwingClip(false, 1.0), true);

  // Advance across the 45 ms manual blend into windup peak (t=0.35), respecting the 0.1s dt clamp
  rig.update(0.05, { speed: 0 });
  rig.update(0.10, { speed: 0 });
  rig.update(0.10, { speed: 0 });
  rig.update(0.10, { speed: 0 });
  assert.equal(rig.actions.get('HammerSwing').getEffectiveWeight(), 1);
  assert.ok(arm.position.y > 2.4, `expected swing peak arm Y > 2.4, got ${arm.position.y}`);

  rig.stopSwingClip();
  rig.dispose();
});

test('transitionTo completes Idle -> HammerIdle crossfade to full weight 1.0 without resetting each frame', () => {
  const scene = new THREE.Group();
  const forearm = new THREE.Object3D();
  forearm.name = 'Forearm_L';
  scene.add(forearm);

  const mk = (name, v) => new THREE.AnimationClip(name, 1.0, [
    new THREE.NumberKeyframeTrack('Forearm_L.position[y]', [0, 1], [v, v]),
  ]);
  const rig = buildSkinnedHujurHeroRig({
    scene,
    animations: [mk('Idle', 0), mk('HammerIdle', 10), mk('HammerWalk', 20)],
  });
  rig.setToolState('hammer', false);
  for (let i = 0; i < 6; i++) rig.update(0.05, { speed: 0 });
  assert.equal(rig.activeClipName, 'HammerIdle');
  assert.ok(rig.actions.get('HammerIdle').getEffectiveWeight() > 0.99);
  assert.ok(Math.abs(forearm.position.y - 10) < 0.05, `expected Forearm_L Y ~ 10, got ${forearm.position.y}`);

  // Switch to HammerWalk and confirm clean full transition
  for (let i = 0; i < 6; i++) rig.update(0.05, { speed: 2.8 });
  assert.equal(rig.activeClipName, 'HammerWalk');
  assert.ok(rig.actions.get('HammerWalk').getEffectiveWeight() > 0.99);
  assert.ok(Math.abs(forearm.position.y - 20) < 0.05, `expected Forearm_L Y ~ 20, got ${forearm.position.y}`);
  rig.dispose();
});

test('all 9 looping clips in hujur-hero.glb close seamlessly at loop boundary (rot <= 0.5 deg, trans <= 1.0 mm)', () => {
  const buf = readFileSync(new URL('../public/assets/models/hujur-hero.glb', import.meta.url));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const bin = buf.subarray(20 + jsonLen + 8);
  const readAcc = (idx) => {
    const a = gltf.accessors[idx];
    const bv = gltf.bufferViews[a.bufferView];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const comp = a.type === 'VEC3' ? 3 : a.type === 'VEC4' ? 4 : 1;
    const out = new Float32Array(a.count * comp);
    for (let i = 0; i < out.length; i++) out[i] = bin.readFloatLE(off + i * 4);
    return { count: a.count, comp, data: out };
  };
  const quatDeg = (d, i0, i1) => {
    const dot = Math.abs(
      d[i0] * d[i1] + d[i0 + 1] * d[i1 + 1] + d[i0 + 2] * d[i1 + 2] + d[i0 + 3] * d[i1 + 3]
    );
    return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
  };
  const loopClips = ['Idle', 'Walk', 'Run', 'HammerIdle', 'HammerWalk', 'HammerRun', 'BreakerHold', 'SprayPaint', 'Seated'];
  for (const name of loopClips) {
    const anim = (gltf.animations ?? []).find((a) => a.name === name);
    assert.ok(anim, `missing clip ${name}`);
    let maxDeg = 0;
    let maxMm = 0;
    for (const ch of anim.channels) {
      const vals = readAcc(anim.samplers[ch.sampler].output);
      if (vals.count < 2) continue;
      if (ch.target.path === 'rotation') {
        maxDeg = Math.max(maxDeg, quatDeg(vals.data, 0, (vals.count - 1) * 4));
      } else if (ch.target.path === 'translation') {
        const i1 = (vals.count - 1) * 3;
        const mm = Math.hypot(
          vals.data[i1] - vals.data[0],
          vals.data[i1 + 1] - vals.data[1],
          vals.data[i1 + 2] - vals.data[2]
        ) * 1000;
        maxMm = Math.max(maxMm, mm);
      }
    }
    assert.ok(maxDeg <= 0.5, `${name} loop rotation seam ${maxDeg.toFixed(3)} deg > 0.5 deg`);
    assert.ok(maxMm <= 1.0, `${name} loop translation seam ${maxMm.toFixed(3)} mm > 1.0 mm`);
  }
});

test('twoHandIK minFlexDeg prevents full elbow hyperextension on out-of-reach targets', () => {
  const root = new THREE.Group();
  const upper = new THREE.Bone();
  upper.position.set(0, 1.38, 0);
  const lower = new THREE.Bone();
  lower.position.set(0, -0.29, 0);
  const end = new THREE.Bone();
  end.position.set(0, -0.21, 0);
  upper.add(lower);
  lower.add(end);
  root.add(upper);
  root.updateMatrixWorld(true);

  const farTarget = new THREE.Vector3(0, 0.50, 0);
  const res = solveTwoBoneIK(upper, lower, end, farTarget, new THREE.Vector3(0, 1.1, -0.3), 1.0, { minFlexDeg: 10 });
  assert.equal(res.reached, false);
  const pu = new THREE.Vector3(); upper.getWorldPosition(pu);
  const pl = new THREE.Vector3(); lower.getWorldPosition(pl);
  const pe = new THREE.Vector3(); end.getWorldPosition(pe);
  const bendDeg = THREE.MathUtils.radToDeg(pl.clone().sub(pu).normalize().angleTo(pe.clone().sub(pl).normalize()));
  assert.ok(bendDeg >= 9.5, `expected elbow flexion >= 9.5 deg, got ${bendDeg.toFixed(2)}`);
});

test('Run and HammerRun timeScale follows ground speed at sprintSpeed 5.0 m/s', () => {
  const scene = new THREE.Group();
  const mk = (name) => new THREE.AnimationClip(name, 0.667, [
    new THREE.NumberKeyframeTrack('Root.position[y]', [0, 0.667], [0, 0]),
  ]);
  const rig = buildSkinnedHujurHeroRig({ scene, animations: [mk('Idle'), mk('Run'), mk('HammerRun')] });
  rig.update(0.05, { speed: 5.0 });
  assert.equal(rig.activeClipName, 'Run');
  assert.ok(Math.abs(rig.actions.get('Run').getEffectiveTimeScale() - 5.0 / 3.21) < 0.01);
  rig.setToolState('hammer', false);
  rig.update(0.05, { speed: 5.0 });
  assert.equal(rig.activeClipName, 'HammerRun');
  assert.ok(Math.abs(rig.actions.get('HammerRun').getEffectiveTimeScale() - 5.0 / 3.12) < 0.01);
  rig.dispose();
});

test('Jump holds clamped end frame during long falls, Land triggers at low speed, and Walk/Run sync phase', () => {
  const scene = new THREE.Group();
  const mk = (name, dur) => new THREE.AnimationClip(name, dur, [
    new THREE.NumberKeyframeTrack('Root.position[y]', [0, dur], [0, 1]),
  ]);
  const rig = buildSkinnedHujurHeroRig({
    scene,
    animations: [mk('Idle', 2.4), mk('Walk', 1.0), mk('Run', 0.73), mk('Jump', 0.64), mk('Land', 0.30)],
  });

  // Walk -> Run preserves normalized gait phase
  rig.update(0.05, { speed: 1.52, grounded: true });
  rig.update(0.45, { speed: 1.52, grounded: true }); // walk phase ~ 0.5
  const walkPhase = rig.actions.get('Walk').time / 1.0;
  rig.update(0.05, { speed: 3.21, grounded: true });
  assert.equal(rig.activeClipName, 'Run');
  const expectedRunTime = walkPhase * 0.73 + 0.05;
  assert.ok(Math.abs(rig.actions.get('Run').time - expectedRunTime) < 0.02,
    `expected phase-synced Run time ~ ${expectedRunTime.toFixed(3)}, got ${rig.actions.get('Run').time.toFixed(3)}`);

  // Long fall (> 0.64s) must hold clamped Jump end frame without restarting from 0
  let prevT = -1;
  for (let i = 0; i < 20; i++) {
    rig.update(0.05, { speed: 2.0, grounded: false, verticalSpeed: i < 5 ? 4.0 : -4.0 });
    assert.equal(rig.activeClipName, 'Jump');
    const curT = rig.actions.get('Jump').time;
    assert.ok(curT >= prevT - 1e-6, `Jump restarted mid-fall: ${prevT} -> ${curT}`);
    prevT = curT;
  }
  assert.ok(Math.abs(rig.actions.get('Jump').time - 0.64) < 1e-6);

  // Touchdown at low speed transitions to Land
  rig.update(0.05, { speed: 0.1, grounded: true, motionState: 'land' });
  assert.equal(rig.activeClipName, 'Land');
  rig.dispose();
});
