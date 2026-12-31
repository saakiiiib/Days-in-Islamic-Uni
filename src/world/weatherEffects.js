import * as THREE from 'three';
import { MAIN_GATE_CONFIG } from './mainGate.js';

const GOD_RAY_ANCHORS = Object.freeze([
  // Main Gate Royal Palm avenue & Mural approach
  [MAIN_GATE_CONFIG.position.x - 10, 17, MAIN_GATE_CONFIG.position.z - 2],
  [MAIN_GATE_CONFIG.position.x - 24, 19, MAIN_GATE_CONFIG.position.z + 10],
  [MAIN_GATE_CONFIG.position.x - 36, 18, MAIN_GATE_CONFIG.position.z - 12],
  [274, 18, -56],
  // Shahid Minar & Diana Chattar
  [296, 18, 40],
  [215, 19, -56],
  [162, 18, -58],
  // Bot Tola Banyan & Mango Garden canopy gaps
  [57.3, 17, -56.5],
  [94.3, 18, 18.0],
  [82.0, 20, 88.0],
  // Central Mosque courtyard & Central Library lawn
  [-142, 22, -54],
  [-46, 18, -172],
  // IU Lake bank & Khaleda Zia palm avenue
  [-330, 19, -214],
  [-318, 18, -182],
  [-282, 17, 168],
  // Central Cricket Field West tree line
  [-64, 19, 232],
]);

/**
 * Lightweight atmospheric weather & volumetric god-ray effects:
 * 1. Camera-following slanted Monsoon rain streaks (1 draw call, `LineSegments`).
 * 2. 16 axial camera-billboarded volumetric sun god-ray shafts through canopy gaps
 *    (1 single `InstancedMesh` draw call, soft ShaderMaterial, zero edge-on disappearing planes!).
 */
export function createWeatherEffects({ rainCount = 1200, sunShafts = true, softwareRenderer = false } = {}) {
  const group = new THREE.Group();
  group.name = 'campus-weather-effects';

  // ---- 1. Monsoon Rain Streaks (single LineSegments draw call) ----
  const maxDrops = Math.max(0, Math.min(2000, rainCount));
  const rainPositions = new Float32Array(Math.max(1, maxDrops) * 6);
  const rainSeeds = new Float32Array(Math.max(1, maxDrops) * 4);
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

  // ---- 2. Axial Camera-Billboarded Volumetric Sun God-Rays (1 InstancedMesh draw call) ----
  const shaftGeo = new THREE.PlaneGeometry(11, 46, 1, 1);
  const shaftOffsets = new Float32Array(GOD_RAY_ANCHORS.length * 3);
  const shaftScales = new Float32Array(GOD_RAY_ANCHORS.length * 2);
  for (let i = 0; i < GOD_RAY_ANCHORS.length; i++) {
    shaftOffsets[i * 3] = GOD_RAY_ANCHORS[i][0];
    shaftOffsets[i * 3 + 1] = GOD_RAY_ANCHORS[i][1];
    shaftOffsets[i * 3 + 2] = GOD_RAY_ANCHORS[i][2];
    shaftScales[i * 2] = 0.85 + (i % 3) * 0.25;
    shaftScales[i * 2 + 1] = 0.88 + (i % 2) * 0.24;
  }
  shaftGeo.setAttribute('aAnchor', new THREE.InstancedBufferAttribute(shaftOffsets, 3));
  shaftGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(shaftScales, 2));

  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.7).normalize() },
      uColor: { value: new THREE.Color(0xffd185) },
      uOpacity: { value: 0.085 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */`
      attribute vec3 aAnchor;
      attribute vec2 aScale;
      uniform vec3 uSunDir;
      varying vec2 vUv;
      varying float vSunViewAlign;
      void main() {
        vUv = uv;
        vec3 axis = normalize(vec3(uSunDir.x, max(0.22, uSunDir.y), uSunDir.z));
        vec3 toCam = cameraPosition - aAnchor;
        vec3 side = cross(axis, toCam);
        float sideLen = length(side);
        side = sideLen > 0.001 ? side / sideLen : vec3(1.0, 0.0, 0.0);
        vec3 wp = aAnchor + side * (position.x * aScale.x) + axis * (position.y * aScale.y);
        vec3 viewDir = normalize(aAnchor - cameraPosition);
        vSunViewAlign = max(dot(viewDir, axis), 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying float vSunViewAlign;
      void main() {
        float lat = exp(-pow((vUv.x - 0.5) * 3.4, 2.0));
        float lon = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.58, vUv.y);
        float dapple = 0.72 + 0.28 * sin(vUv.x * 16.0 + vUv.y * 5.0 + uTime * 0.22);
        float boost = 0.45 + 0.65 * pow(vSunViewAlign, 2.2);
        float alpha = lat * lon * dapple * uOpacity * boost;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });

  const shaftMesh = new THREE.InstancedMesh(shaftGeo, shaftMat, GOD_RAY_ANCHORS.length);
  shaftMesh.name = 'atmospheric-sun-shafts';
  shaftMesh.frustumCulled = false;
  shaftMesh.visible = false;
  const identity = new THREE.Matrix4();
  for (let i = 0; i < GOD_RAY_ANCHORS.length; i++) shaftMesh.setMatrixAt(i, identity);
  shaftMesh.instanceMatrix.needsUpdate = true;
  group.add(shaftMesh);

  let shaftsPresetEnabled = Boolean(sunShafts) && !softwareRenderer;
  let userShaftsOverride = null;
  let rainStrength = 0;
  let activeDrops = maxDrops;
  let lastConfig = null;
  let elapsed = 0;
  let disposed = false;

  const isShaftsAllowed = () => (userShaftsOverride !== null ? userShaftsOverride : shaftsPresetEnabled) && !softwareRenderer;

  function applyLighting(config = {}, { wind = 0.35 } = {}) {
    if (disposed) return;
    lastConfig = config;
    const isMonsoon = config.skyPreset === 'monsoon' || config.weather === 'monsoon';
    rainStrength = isMonsoon ? Math.max(0.25, Math.min(1, config.rain ?? 1.0)) : 0;
    rainLines.visible = rainStrength > 0.02 && activeDrops > 0;
    rainMat.opacity = 0.24 + rainStrength * 0.26;

    const dir = config.visualSunDirection ?? config.solar?.direction;
    if (dir && Number.isFinite(dir.x) && Number.isFinite(dir.y) && Number.isFinite(dir.z)) {
      shaftMat.uniforms.uSunDir.value.set(dir.x, Math.max(0.18, dir.y), dir.z).normalize();
    }
    const tod = config.timeOfDay ?? 'golden';
    const wantShafts = isShaftsAllowed() && !isMonsoon && (tod === 'golden' || tod === 'sunrise' || tod === 'morning');
    shaftMesh.visible = wantShafts;
    shaftMat.uniforms.uColor.value.setHex(tod === 'sunrise' ? 0xffb38a : tod === 'morning' ? 0xffe8bf : 0xffd185);
    shaftMat.uniforms.uOpacity.value = tod === 'golden' ? 0.095 : tod === 'sunrise' ? 0.08 : 0.055;
    shaftMat.userData.wind = wind;
  }

  function update(dt, focusPos, windStrength = 1.0) {
    if (disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.08) : 0;
    elapsed += step;
    shaftMat.uniforms.uTime.value = elapsed;
    if (!rainLines.visible || !focusPos) return;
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
      if (ly < -1.0) ly += spanY;
      // True Euclidean modulo keeps rain centered within [-spanXZ/2, +spanXZ/2] under sustained wind drift.
      lx = (((lx + spanXZ * 0.5) % spanXZ) + spanXZ) % spanXZ - spanXZ * 0.5;
      lz = (((lz + spanXZ * 0.5) % spanXZ) + spanXZ) % spanXZ - spanXZ * 0.5;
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
    shaftsPresetEnabled = Boolean(preset.sunShafts) && !softwareRenderer;
    shaftMesh.count = preset.id === 'medium' ? Math.min(6, GOD_RAY_ANCHORS.length) : GOD_RAY_ANCHORS.length;
    activeDrops = Math.min(maxDrops, Math.max(0, preset.rainCount ?? maxDrops));
    rainGeo.setDrawRange(0, activeDrops * 2);
    if (lastConfig) applyLighting(lastConfig, { wind: shaftMat.userData.wind ?? 0.35 });
  }

  function setUserEnabled(enabled) {
    userShaftsOverride = enabled === null ? null : Boolean(enabled);
    if (lastConfig) applyLighting(lastConfig, { wind: shaftMat.userData.wind ?? 0.35 });
  }

  return {
    group,
    rainLines,
    shaftMesh,
    applyLighting,
    update,
    setQuality,
    setUserEnabled,
    dispose() {
      if (disposed) return;
      disposed = true;
      rainGeo.dispose();
      rainMat.dispose();
      shaftGeo.dispose();
      shaftMat.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
