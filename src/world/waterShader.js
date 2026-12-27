import * as THREE from 'three';

const TAU = Math.PI * 2;
const DEFAULT_SIZE = 256;
const SLOPE_STRENGTH = 0.036;

// Integer wave-vector frequencies guarantee mathematically exact periodic tiling
// across [0, 1] in both U and V with zero seam discontinuity.
const RIPPLE_WAVES = Object.freeze([
  { kx: 2, ky: 1, amp: 0.16, phase: 0.4 },
  { kx: -1, ky: 3, amp: 0.15, phase: 1.7 },
  { kx: 3, ky: -2, amp: 0.14, phase: 2.9 },
  { kx: 4, ky: 3, amp: 0.11, phase: 0.9 },
  { kx: -3, ky: -4, amp: 0.09, phase: 4.1 },
  { kx: 5, ky: -2, amp: 0.08, phase: 5.2 },
  { kx: 6, ky: 5, amp: 0.055, phase: 1.3 },
  { kx: -5, ky: 7, amp: 0.045, phase: 3.6 },
]);

/**
 * Computes seamless tangent-space normal RGBA pixels for overlapping sinusoidal
 * water ripples using analytic partial derivatives of the periodic heightfield.
 */
export function generateRippleNormalPixels(size = DEFAULT_SIZE) {
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let dhdu = 0;
      let dhdv = 0;
      for (let w = 0; w < RIPPLE_WAVES.length; w++) {
        const wave = RIPPLE_WAVES[w];
        const arg = TAU * (wave.kx * u + wave.ky * v) + wave.phase;
        const slope = Math.cos(arg) * wave.amp * TAU;
        dhdu += slope * wave.kx;
        dhdv += slope * wave.ky;
      }
      const nx = -dhdu * SLOPE_STRENGTH;
      const ny = -dhdv * SLOPE_STRENGTH;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      pixels[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      pixels[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      pixels[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}

function createRippleNormalTexture(size = DEFAULT_SIZE) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  image.data.set(generateRippleNormalPixels(size));
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export const DEEP_POND_WATER_COLOR = 0x1d4f49;

/**
 * Enhances a Three.js MeshStandardMaterial for IU Lake ("Mofiz Lake") and campus
 * ponds with:
 * - Seamless dual-layer counter-scrolling ripple normal maps
 * - Distance/frustum-gated real-time planar reflection blending via Fresnel
 * - Expanding concentric Monsoon raindrop ripples when `uRainStrength > 0`
 * - Height-based atmospheric volumetric fog matching the surrounding scene
 *
 * Safely falls back in Node when `document` is absent (preserves atmosphere.test.js).
 */
export function enhanceWaterMaterial(material, { uniforms = null } = {}) {
  let normalMap = material ? createRippleNormalTexture(DEFAULT_SIZE) : null;
  let elapsed = 0;
  let disposed = false;

  const reflectionUniforms = {
    uReflectMap: { value: null },
    uReflectMatrix: { value: new THREE.Matrix4() },
    uReflectEnabled: { value: 0.0 },
    uWaterTime: { value: 0.0 },
    uRippleStrength: { value: 1.0 },
    uWaterRain: uniforms?.uRainStrength ?? { value: 0.0 },
    uWaterFogColor: uniforms?.uFogColor ?? { value: new THREE.Color(0xd8c3a5) },
    uWaterFogNear: uniforms?.uFogNear ?? { value: 260 },
    uWaterFogFar: uniforms?.uFogFar ?? { value: 1100 },
    uWaterFogEnabled: uniforms?.uFogEnabled ?? { value: 1.0 },
  };

  if (material) {
    if (material.color?.setHex) material.color.setHex(DEEP_POND_WATER_COLOR);
    material.roughness = 0.14;
    material.metalness = 0.16;
    material.envMapIntensity = 1.05;
    if (normalMap) {
      material.normalMap = normalMap;
      if (material.normalScale?.set) material.normalScale.set(0.16, 0.16);
      else material.normalScale = new THREE.Vector2(0.16, 0.16);
    }

    if (normalMap && uniforms) {
      material.customProgramCacheKey = () => 'iu-water-planar-dual-normal';
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, reflectionUniforms);
        shader.vertexShader = `
          uniform mat4 uReflectMatrix;
          varying vec4 vWaterReflectCoord;
          varying vec3 vWaterWorldPos;
        \n` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
          vec4 wWp = modelMatrix * vec4(transformed, 1.0);
          vWaterWorldPos = wWp.xyz;
          vWaterReflectCoord = uReflectMatrix * wWp;`
        );

        shader.fragmentShader = `
          uniform sampler2D uReflectMap;
          uniform float uReflectEnabled;
          uniform float uWaterTime;
          uniform float uRippleStrength;
          uniform float uWaterRain;
          uniform vec3 uWaterFogColor;
          uniform float uWaterFogNear;
          uniform float uWaterFogFar;
          uniform float uWaterFogEnabled;
          varying vec4 vWaterReflectCoord;
          varying vec3 vWaterWorldPos;
        \n` + shader.fragmentShader;

        // Dual-layer non-collinear counter-scrolling normal ripple + raindrop concentric rings
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          `#ifdef USE_NORMALMAP_TANGENTSPACE
            vec2 wUv1 = vNormalMapUv + vec2(uWaterTime * 0.028, uWaterTime * 0.017);
            mat2 rot37 = mat2(0.7986, -0.6018, 0.6018, 0.7986);
            vec2 wUv2 = rot37 * (vNormalMapUv * 1.73) - vec2(uWaterTime * 0.019, uWaterTime * 0.026);
            vec3 nA = texture2D(normalMap, wUv1).xyz * 2.0 - 1.0;
            vec3 nB = texture2D(normalMap, wUv2).xyz * 2.0 - 1.0;
            vec3 blendedN = normalize(vec3((nA.xy + nB.xy) * (0.62 * uRippleStrength), 1.0));
            if (uWaterRain > 0.02) {
              vec2 rCell = fract(vWaterWorldPos.xz * 0.45) - 0.5;
              float rPhase = fract(uWaterTime * 0.9 + sin(dot(floor(vWaterWorldPos.xz * 0.45), vec2(12.9, 78.2))) * 4.3);
              float rDist = length(rCell);
              float ring = sin((rDist - rPhase * 0.45) * 42.0) * exp(-abs(rDist - rPhase * 0.45) * 16.0) * (1.0 - rPhase);
              blendedN.xy += normalize(rCell + vec2(0.0001)) * ring * 0.28 * uWaterRain;
            }
            vec3 mapN = blendedN;
            mapN.xy *= normalScale;
            normal = normalize(tbn * mapN);
          #endif`
        );

        // Schlick Fresnel planar reflection blend
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          `if (uReflectEnabled > 0.5 && vWaterReflectCoord.w > 0.001) {
            vec2 rUv = vWaterReflectCoord.xy / vWaterReflectCoord.w;
            vec2 distort = (normal.xz) * (0.045 + uWaterRain * 0.02);
            rUv = clamp(rUv + distort, vec2(0.003), vec2(0.997));
            vec3 reflCol = texture2D(uReflectMap, rUv).rgb;
            vec3 wViewDir = normalize(cameraPosition - vWaterWorldPos);
            float ndv = max(dot(normalize(vec3(normal.x * 0.35, 1.0, normal.z * 0.35)), wViewDir), 0.0);
            float fresnel = 0.14 + 0.78 * pow(1.0 - ndv, 3.2);
            outgoingLight = mix(outgoingLight * 0.86, reflCol, clamp(fresnel, 0.12, 0.84));
          }
          #include <opaque_fragment>`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <fog_fragment>',
          `#ifdef USE_FOG
            if (uWaterFogEnabled > 0.5) {
              float wDist = length(vWaterWorldPos - cameraPosition);
              float wFog = smoothstep(uWaterFogNear * 0.35, uWaterFogFar, wDist);
              gl_FragColor.rgb = mix(gl_FragColor.rgb, uWaterFogColor, clamp(wFog * 0.88, 0.0, 0.92));
            }
          #endif`
        );
      };
    }
    material.needsUpdate = true;
  }

  return {
    get normalMap() { return normalMap; },
    get active() { return Boolean(normalMap) && !disposed; },
    get disposed() { return disposed; },
    setReflection({ enabled = false, texture = null, textureMatrix = null } = {}) {
      reflectionUniforms.uReflectEnabled.value = enabled && texture ? 1.0 : 0.0;
      if (texture) reflectionUniforms.uReflectMap.value = texture;
      if (textureMatrix) reflectionUniforms.uReflectMatrix.value.copy(textureMatrix);
    },
    setRippleStrength(strength = 1.0) {
      reflectionUniforms.uRippleStrength.value = Math.max(0.2, Math.min(2.5, strength));
    },
    update(dt) {
      if (disposed || !normalMap) return;
      const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
      if (!step) return;
      elapsed += step;
      reflectionUniforms.uWaterTime.value = elapsed;
      // Dual-axis breeze scroll with subtle harmonic sway keeps standard offset updated for tests.
      const ox = normalMap.offset.x + step * 0.032 + Math.sin(elapsed * 0.45) * step * 0.008;
      const oy = normalMap.offset.y + step * 0.019 + Math.cos(elapsed * 0.37) * step * 0.006;
      normalMap.offset.x = ((ox % 1) + 1) % 1;
      normalMap.offset.y = ((oy % 1) + 1) % 1;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (normalMap) {
        if (material && material.normalMap === normalMap) {
          material.normalMap = null;
          material.needsUpdate = true;
        }
        normalMap.dispose();
        normalMap = null;
      }
    },
  };
}
