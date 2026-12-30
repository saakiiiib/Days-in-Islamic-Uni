import * as THREE from 'three';

/**
 * Shared alpha-cut foliage shader enhancement:
 * - Spherical/radial canopy normal-bending via `aCrownNormal` (crowns light as lush 3D volumes!)
 * - Inner-crown radial ambient occlusion via `aCrownAO`
 * - Species-aware backlit subsurface scattering (warm yellow-green leaves + fiery crimson blossoms)
 * - 2-tier lockstep wind sway:
 *     Tier 1 (`aTrunkSway`): low-frequency macro trunk/branch pendulum sway shared by bark, leaves, and shadows
 *     Tier 2 (`aSway`): fast gust + high-frequency leaf-tip flutter
 * - Cool-blue atmospheric perspective desaturation + height volumetric fog + Mie sun glow
 *
 * Also exposes `attachBarkWindShader()` and lockstep `createFoliageDepthMaterial()`.
 */

const SHARED_WIND_GLSL = /* glsl */`
  vec3 iuComputeWindOffset(vec3 localPos, vec3 baseWp, float trunkSway, float leafSway, float time, float windStrength) {
    float instPhase = baseWp.x * 0.13 + baseWp.z * 0.17;
    // Tier 1: macro trunk/branch pendulum sway (identical on bark, foliage, and shadow depth!)
    float macroX = sin(time * 0.62 + instPhase) + 0.25 * sin(time * 1.15 + instPhase * 1.7);
    float macroZ = cos(time * 0.54 + instPhase * 1.3);
    float tAmt = trunkSway * windStrength * 0.14;
    // Tier 2: high-frequency gust + leaf-tip flutter
    float wPhase = baseWp.x * 0.27 + baseWp.z * 0.23 + localPos.y * 0.35;
    float wGust = sin(time * 1.45 + wPhase) + 0.42 * sin(time * 2.85 + wPhase * 1.9);
    float flutter = sin(time * 4.1 + wPhase * 2.7 + localPos.x * 1.9) * 0.48;
    float lAmt = leafSway * windStrength * 0.085;
    return vec3(
      macroX * tAmt + (wGust + flutter) * lAmt,
      abs(wGust) * lAmt * 0.16,
      macroZ * tAmt * 0.72 + cos(time * 1.25 + wPhase * 1.3) * lAmt * 0.65
    );
  }
`;

export function attachFoliageShader(material, uniforms, {
  cacheKey = 'iu-foliage',
  sssEnabled = true,
  windSway = true,
  crownNormalBend = true,
} = {}) {
  if (!material || !uniforms) return material;
  const fullKey = `${cacheKey}:sss${sssEnabled ? 1 : 0}:wind${windSway ? 1 : 0}:cn${crownNormalBend ? 1 : 0}`;
  material.customProgramCacheKey = () => fullKey;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: uniforms.uTime,
      uWindStrength: uniforms.uWindStrength,
      uSunDir: uniforms.uSunDir,
      uSunColor: uniforms.uSunColor,
      uSunGlowColor: uniforms.uSunGlowColor,
      uSssIntensity: uniforms.uSssIntensity,
      uFogEnabled: uniforms.uFogEnabled,
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
      uFogDensity: uniforms.uFogDensity,
      uFogBaseY: uniforms.uFogBaseY,
      uFogHeightFalloff: uniforms.uFogHeightFalloff,
      uMieStrength: uniforms.uMieStrength,
      uAerialColor: uniforms.uAerialColor,
      uAerialStrength: uniforms.uAerialStrength,
    });

    shader.vertexShader = `
      attribute float aSway;
      attribute float aSss;
      attribute float aTrunkSway;
      attribute float aCrownAO;
      attribute vec3 aCrownNormal;
      uniform float uTime;
      uniform float uWindStrength;
      varying float vSssMask;
      varying float vCrownAO;
      varying vec3 vFoliageWorldPos;
      varying vec3 vBentWorldNormal;
      ${SHARED_WIND_GLSL}
    \n` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      ${crownNormalBend ? `
        float cnLen = dot(aCrownNormal, aCrownNormal);
        if (cnLen > 0.01) {
          objectNormal = normalize(mix(objectNormal, normalize(aCrownNormal), 0.78));
        }
      ` : ''}`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vSssMask = aSss;
      vCrownAO = aCrownAO > 0.01 ? aCrownAO : 1.0;
      vec4 fBaseWp = vec4(0.0, 0.0, 0.0, 1.0);
      #ifdef USE_INSTANCING
        fBaseWp = instanceMatrix * fBaseWp;
      #endif
      fBaseWp = modelMatrix * fBaseWp;
      ${windSway ? `
        transformed += iuComputeWindOffset(transformed, fBaseWp.xyz, aTrunkSway, aSway, uTime, uWindStrength);
      ` : ''}
      vec4 fFinalWp = vec4(transformed, 1.0);
      vec3 fWn = objectNormal;
      #ifdef USE_INSTANCING
        fFinalWp = instanceMatrix * fFinalWp;
        fWn = mat3(instanceMatrix) * fWn;
      #endif
      fFinalWp = modelMatrix * fFinalWp;
      vFoliageWorldPos = fFinalWp.xyz;
      vBentWorldNormal = normalize(mat3(modelMatrix) * fWn);`
    );

    shader.fragmentShader = `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSunGlowColor;
      uniform float uSssIntensity;
      uniform float uFogEnabled;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uFogDensity;
      uniform float uFogBaseY;
      uniform float uFogHeightFalloff;
      uniform float uMieStrength;
      uniform vec3 uAerialColor;
      uniform float uAerialStrength;
      varying float vSssMask;
      varying float vCrownAO;
      varying vec3 vFoliageWorldPos;
      varying vec3 vBentWorldNormal;
    \n` + shader.fragmentShader;

    // Prevent DoubleSide back-face flip from inverting spherical bent crown normals!
    if (crownNormalBend) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec3 bentViewN = normalize((viewMatrix * vec4(normalize(vBentWorldNormal), 0.0)).xyz);
        normal = normalize(mix(normal, bentViewN, 0.85));`
      );
    }

    // Inner-crown radial ambient occlusion darkening for sculpted volume depth
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      diffuseColor.rgb *= mix(0.62, 1.0, clamp(vCrownAO, 0.0, 1.0));`
    );

    if (sssEnabled) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 sssSunW = normalize(uSunDir);
        vec3 sssViewW = normalize(cameraPosition - vFoliageWorldPos);
        vec3 sssCrownN = normalize(vBentWorldNormal);
        float sssBack = pow(clamp(dot(-sssViewW, sssSunW), 0.0, 1.0), 2.4);
        float sssWrap = clamp(0.30 + 0.70 * max(dot(sssCrownN, sssSunW), 0.0), 0.0, 1.0);
        float sssRim = pow(1.0 - max(dot(sssCrownN, sssViewW), 0.0), 2.4) * clamp(dot(sssCrownN, sssSunW) * 0.5 + 0.5, 0.0, 1.0);
        float isBlossom = step(diffuseColor.g * 1.42, diffuseColor.r);
        vec3 sssTint = mix(mix(uSunColor, vec3(0.95, 1.08, 0.30), 0.56), vec3(1.28, 0.56, 0.22), isBlossom);
        outgoingLight += diffuseColor.rgb * sssTint * (sssBack * 1.05 + sssWrap * 0.22 + sssRim * 0.36) * uSssIntensity * vSssMask * vCrownAO;
        #include <opaque_fragment>`
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        if (uFogEnabled > 0.5) {
          vec3 ffVec = vFoliageWorldPos - cameraPosition;
          float ffDist = length(ffVec);
          if (uAerialStrength > 0.005) {
            float ffAer = smoothstep(85.0, 440.0, ffDist) * uAerialStrength;
            float ffLum = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(ffLum), clamp(ffAer * 0.42, 0.0, 0.48));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uAerialColor, clamp(ffAer * 0.54, 0.0, 0.62));
          }
          float ffRamp = smoothstep(uFogNear * 0.25, uFogFar, ffDist);
          float ffH = exp(-max(0.0, vFoliageWorldPos.y - uFogBaseY) * uFogHeightFalloff);
          float ffOpt = ffDist * uFogDensity * (0.42 + 0.58 * ffH);
          float ffFactor = max(clamp(1.0 - exp(-ffOpt * ffOpt * 1.15), 0.0, 1.0), ffRamp * 0.88);
          vec3 ffDir = ffDist > 0.001 ? ffVec / ffDist : vec3(0.0, 0.0, 1.0);
          float ffMie = pow(max(dot(ffDir, normalize(uSunDir)), 0.0), 5.0) * uMieStrength;
          vec3 ffCol = mix(uFogColor, uSunGlowColor, clamp(ffMie, 0.0, 0.72));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, ffCol, ffFactor);
        }
      #endif`
    );
  };
  material.needsUpdate = true;
  return material;
}

/** Matching Tier-1 macro sway + ground AO + aerial perspective for tree trunks & aerial roots! */
export function attachBarkWindShader(material, uniforms, { cacheKey = 'iu-bark-wind', windSway = true } = {}) {
  if (!material || !uniforms) return material;
  material.customProgramCacheKey = () => `${cacheKey}:w${windSway ? 1 : 0}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: uniforms.uTime,
      uWindStrength: uniforms.uWindStrength,
      uFogEnabled: uniforms.uFogEnabled,
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
      uFogDensity: uniforms.uFogDensity,
      uFogBaseY: uniforms.uFogBaseY,
      uFogHeightFalloff: uniforms.uFogHeightFalloff,
      uSunDir: uniforms.uSunDir,
      uSunGlowColor: uniforms.uSunGlowColor,
      uMieStrength: uniforms.uMieStrength,
      uAerialColor: uniforms.uAerialColor,
      uAerialStrength: uniforms.uAerialStrength,
    });
    shader.vertexShader = `
      attribute float aTrunkSway;
      attribute float aSway;
      uniform float uTime;
      uniform float uWindStrength;
      varying vec3 vBarkWp;
      ${SHARED_WIND_GLSL}
    \n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 bBaseWp = vec4(0.0, 0.0, 0.0, 1.0);
      #ifdef USE_INSTANCING
        bBaseWp = instanceMatrix * bBaseWp;
      #endif
      bBaseWp = modelMatrix * bBaseWp;
      ${windSway ? `
        transformed += iuComputeWindOffset(transformed, bBaseWp.xyz, aTrunkSway, aSway, uTime, uWindStrength);
      ` : ''}
      vec4 bFinalWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        bFinalWp = instanceMatrix * bFinalWp;
      #endif
      vBarkWp = (modelMatrix * bFinalWp).xyz;`
    );
    shader.fragmentShader = `
      uniform float uFogEnabled;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uFogDensity;
      uniform float uFogBaseY;
      uniform float uFogHeightFalloff;
      uniform vec3 uSunDir;
      uniform vec3 uSunGlowColor;
      uniform float uMieStrength;
      uniform vec3 uAerialColor;
      uniform float uAerialStrength;
      varying vec3 vBarkWp;
    \n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      diffuseColor.rgb *= mix(0.86, 1.0, smoothstep(0.0, 1.1, max(0.0, vBarkWp.y - uFogBaseY)));`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        if (uFogEnabled > 0.5) {
          vec3 bv = vBarkWp - cameraPosition;
          float bd = length(bv);
          if (uAerialStrength > 0.005) {
            float ba = smoothstep(85.0, 440.0, bd) * uAerialStrength;
            gl_FragColor.rgb = mix(gl_FragColor.rgb, uAerialColor, clamp(ba * 0.50, 0.0, 0.58));
          }
          float br = smoothstep(uFogNear * 0.25, uFogFar, bd);
          float bh = exp(-max(0.0, vBarkWp.y - uFogBaseY) * uFogHeightFalloff);
          float bo = bd * uFogDensity * (0.42 + 0.58 * bh);
          float bf = max(clamp(1.0 - exp(-bo * bo * 1.15), 0.0, 1.0), br * 0.88);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, bf);
        }
      #endif`
    );
  };
  material.needsUpdate = true;
  return material;
}

/** Matching depth material for dappled leaf-silhouette shadows with lockstep 2-tier wind sway. */
export function createFoliageDepthMaterial(map, uniforms, { alphaTest = 0.44, windSway = true } = {}) {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest,
    side: THREE.DoubleSide,
  });
  if (windSway && uniforms) {
    mat.customProgramCacheKey = () => 'iu-foliage-depth-wind-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWindStrength = uniforms.uWindStrength;
      shader.vertexShader = `
        attribute float aSway;
        attribute float aTrunkSway;
        uniform float uTime;
        uniform float uWindStrength;
        ${SHARED_WIND_GLSL}
      \n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 fdBaseWp = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          fdBaseWp = instanceMatrix * fdBaseWp;
        #endif
        fdBaseWp = modelMatrix * fdBaseWp;
        transformed += iuComputeWindOffset(transformed, fdBaseWp.xyz, aTrunkSway, aSway, uTime, uWindStrength);`
      );
    };
  }
  return mat;
}
