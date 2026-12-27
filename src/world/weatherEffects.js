import * as THREE from 'three';
import { MAIN_GATE_CONFIG } from './mainGate.js';

function makeShaftTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  const gradX = ctx.createLinearGradient(0, 0, 64, 0);
  gradX.addColorStop(0.0, 'rgba(255,230,175,0.0)');
  gradX.addColorStop(0.38, 'rgba(255,230,175,0.55)');
  gradX.addColorStop(0.50, 'rgba(255,244,210,0.9)');
  gradX.addColorStop(0.62, 'rgba(255,230,175,0.55)');
  gradX.addColorStop(1.0, 'rgba(255,230,175,0.0)');
  ctx.fillStyle = gradX;
  ctx.fillRect(0, 0, 64, 128);
  ctx.globalCompositeOperation = 'destination-in';
  const gradY = ctx.createLinearGradient(0, 0, 0, 128);
  gradY.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  gradY.addColorStop(0.22, 'rgba(255,255,255,0.75)');
  gradY.addColorStop(0.82, 'rgba(255,255,255,0.28)');
  gradY.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = gradY;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight atmospheric weather & god-ray effects:
 * 1. Camera-following slanted Monsoon rain streaks (1 draw call, `LineSegments`).
 * 2. Soft additive volumetric sun-shaft planes (1 batched draw call, Sunrise/Morning/Golden, High tier).
 */
export function createWeatherEffects({ rainCount = 1200, sunShafts = true } = {}) {
  const group = new THREE.Group();
  group.name = 'campus-weather-effects';

  // ---- 1. Monsoon Rain Streaks (single LineSegments draw call) ----
  const maxDrops = Math.max(0, Math.min(2000, rainCount));
  const rainPositions = new Float32Array(Math.max(1, maxDrops) * 6);
  const rainSeeds = new Float32Array(Math.max(1, maxDrops) * 4); // x, y, z, speed
  const spanXZ = 54;
  const spanY = 26;
  let rng = 91827364;
  const nextRand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  for (let i = 0; i < maxDrops; i++) {
    rainSeeds[i * 4] = (nextRand() - 0.5) * spanXZ;
    rainSeeds[i * 4 + 1] = nextRand() * spanY;
    rainSeeds[i * 4 + 2] = (nextRand() - 0.5) * spanXZ;
    rainSeeds[i * 4 + 3] = 17.0 + nextRand() * 8.0;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setDrawRange(0, maxDrops * 2);
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xcfe4f5,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.name = 'monsoon-rain-streaks';
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  group.add(rainLines);

  // ---- 2. Soft Additive Sun Shafts (1 InstancedMesh draw call) ----
  const shaftTex = makeShaftTexture();
  const shaftGeo = new THREE.PlaneGeometry(14, 48);
  const shaftMat = new THREE.MeshBasicMaterial({
    map: shaftTex,
    color: 0xffd592,
    transparent: true,
    opacity: 0.085,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shaftAnchors = [
    [MAIN_GATE_CONFIG.position.x - 10, 18, MAIN_GATE_CONFIG.position.z - 2],
    [MAIN_GATE_CONFIG.position.x - 32, 20, MAIN_GATE_CONFIG.position.z + 8],
    [296, 18, 42],
    [-148, 22, -52],
    [-330, 20, -214],
  ];
  const shaftMesh = new THREE.InstancedMesh(shaftGeo, shaftMat, shaftAnchors.length);
  shaftMesh.name = 'atmospheric-sun-shafts';
  shaftMesh.frustumCulled = false;
  shaftMesh.visible = false;
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const sunVec = new THREE.Vector3(0.45, 0.55, 0.7).normalize();
  const tmpQuat = new THREE.Quaternion();
  const updateShaftMatrices = () => {
    tmpQuat.setFromUnitVectors(up, sunVec);
    for (let i = 0; i < shaftAnchors.length; i++) {
      const [x, y, z] = shaftAnchors[i];
      dummy.position.set(x, y, z);
      dummy.quaternion.copy(tmpQuat);
      dummy.scale.set(0.9 + (i % 2) * 0.25, 1, 1);
      dummy.updateMatrix();
      shaftMesh.setMatrixAt(i, dummy.matrix);
    }
    shaftMesh.instanceMatrix.needsUpdate = true;
  };
  updateShaftMatrices();
  group.add(shaftMesh);

  let shaftsEnabled = Boolean(sunShafts);
  let rainStrength = 0;
  let activeDrops = maxDrops;
  let elapsed = 0;
  let disposed = false;

  function applyLighting(config = {}, { wind = 0.35 } = {}) {
    if (disposed) return;
    const isMonsoon = config.skyPreset === 'monsoon' || config.weather === 'monsoon';
    rainStrength = isMonsoon ? Math.max(0.25, Math.min(1, config.rain ?? 1.0)) : 0;
    rainLines.visible = rainStrength > 0.02 && activeDrops > 0;
    rainMat.opacity = 0.24 + rainStrength * 0.26;

    const dir = config.visualSunDirection ?? config.solar?.direction;
    if (dir && Number.isFinite(dir.x) && Number.isFinite(dir.y) && Number.isFinite(dir.z)) {
      sunVec.set(dir.x, Math.max(0.18, dir.y), dir.z).normalize();
      updateShaftMatrices();
    }
    const tod = config.timeOfDay ?? 'golden';
    const wantShafts = shaftsEnabled && !isMonsoon && (tod === 'golden' || tod === 'sunrise' || tod === 'morning');
    shaftMesh.visible = wantShafts;
    shaftMat.color.setHex(tod === 'sunrise' ? 0xffb38a : tod === 'morning' ? 0xffe8bf : 0xffd185);
    shaftMat.opacity = tod === 'golden' ? 0.095 : tod === 'sunrise' ? 0.08 : 0.055;
    shaftMat.userData.wind = wind;
  }

  function update(dt, focusPos, windStrength = 1.0) {
    if (disposed || !rainLines.visible || !focusPos) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.08) : 0;
    elapsed += step;
    const slantX = -0.35 - windStrength * 0.45;
    const slantZ = 0.15 + windStrength * 0.2;
    const streakLen = 0.72 + rainStrength * 0.38;
    const cx = focusPos.x;
    const cy = Math.max(0, focusPos.y ?? 0);
    const cz = focusPos.z;
    const pos = rainGeo.getAttribute('position').array;
    const count = Math.min(maxDrops, activeDrops);
    for (let i = 0; i < count; i++) {
      let lx = rainSeeds[i * 4];
      let ly = rainSeeds[i * 4 + 1] - rainSeeds[i * 4 + 3] * step;
      let lz = rainSeeds[i * 4 + 2];
      lx += slantX * 14 * step;
      lz += slantZ * 14 * step;
      if (ly < -1.0) {
        ly += spanY;
        lx = ((lx + spanXZ * 1.5) % spanXZ) - spanXZ * 0.5;
        lz = ((lz + spanXZ * 1.5) % spanXZ) - spanXZ * 0.5;
      }
      rainSeeds[i * 4] = lx;
      rainSeeds[i * 4 + 1] = ly;
      rainSeeds[i * 4 + 2] = lz;
      const wx = cx + lx;
      const wy = cy + ly;
      const wz = cz + lz;
      const o = i * 6;
      pos[o] = wx;
      pos[o + 1] = wy;
      pos[o + 2] = wz;
      pos[o + 3] = wx + slantX * streakLen;
      pos[o + 4] = wy - streakLen;
      pos[o + 5] = wz + slantZ * streakLen;
    }
    rainGeo.getAttribute('position').needsUpdate = true;
  }

  function setQuality(preset = {}) {
    shaftsEnabled = Boolean(preset.sunShafts);
    activeDrops = Math.min(maxDrops, Math.max(0, preset.rainCount ?? maxDrops));
    rainGeo.setDrawRange(0, activeDrops * 2);
  }

  return {
    group,
    rainLines,
    shaftMesh,
    applyLighting,
    update,
    setQuality,
    dispose() {
      if (disposed) return;
      disposed = true;
      rainGeo.dispose();
      rainMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      shaftTex?.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
