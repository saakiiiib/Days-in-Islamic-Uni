import * as THREE from 'three';

/**
 * Shared alpha-cut foliage shader enhancement:
 * - World-space vertex wind sway weighted by vertex attribute `aSway` (0 on trunks, 1 on tips)
 * - Lightweight backlit subsurface scattering (SSS) weighted by `aSss` (0 on trunks, 1 on leaves/petals)
 * - Height-based volumetric atmospheric fog + Mie sun-direction in-scattering
 *
 * Also exposes a matching `MeshDepthMaterial` so cast shadows preserve crisp leaf silhouettes
 * and sway in lockstep with canopies.
 */
export function attachFoliageShader(material, uniforms, {
  cacheKey = 'iu-foliage',
  sssEnabled = true,
  windSway = true,
} = {}) {
  if (!material || !uniforms) return material;
  const fullKey = `${cacheKey}:sss${sssEnabled ? 1 : 0}:wind${windSway ? 1 : 0}`;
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
    });

    shader.vertexShader = `
      attribute float aSway;
      attribute float aSss;
      uniform float uTime;
      uniform float uWindStrength;
      varying float vSssMask;
      varying vec3 vFoliageWorldPos;
    \n` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vSssMask = aSss;
      vec4 fBaseWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        fBaseWp = instanceMatrix * fBaseWp;
      #endif
      fBaseWp = modelMatrix * fBaseWp;
      ${windSway ? `
      float wPhase = fBaseWp.x * 0.27 + fBaseWp.z * 0.23 + transformed.y * 0.35;
      float wGust = sin(uTime * 1.45 + wPhase) + 0.42 * sin(uTime * 2.85 + wPhase * 1.9);
      float wAmt = aSway * uWindStrength * 0.11;
      transformed.x += wGust * wAmt;
      transformed.z += cos(uTime * 1.2 + wPhase * 1.3) * wAmt * 0.65;
      transformed.y += abs(wGust) * wAmt * 0.18;
      ` : ''}
      vec4 fFinalWp = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        fFinalWp = instanceMatrix * fFinalWp;
      #endif
      fFinalWp = modelMatrix * fFinalWp;
      vFoliageWorldPos = fFinalWp.xyz;`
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
      varying float vSssMask;
      varying vec3 vFoliageWorldPos;
    \n` + shader.fragmentShader;

    if (sssEnabled) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `vec3 sssSunW = normalize(uSunDir);
        vec3 sssViewW = normalize(cameraPosition - vFoliageWorldPos);
        float sssBack = pow(clamp(dot(-sssViewW, sssSunW), 0.0, 1.0), 2.6);
        float sssWrap = clamp(0.32 + 0.68 * max(dot(sssViewW, -sssSunW), 0.0), 0.0, 1.0);
        outgoingLight += diffuseColor.rgb * uSunColor * (sssBack * 0.95 + sssWrap * 0.18) * uSssIntensity * vSssMask;
        #include <opaque_fragment>`
      );
    }

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        if (uFogEnabled > 0.5) {
          vec3 ffVec = vFoliageWorldPos - cameraPosition;
          float ffDist = length(ffVec);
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

/** Matching depth material for dappled leaf-silhouette shadows with wind sway. */
export function createFoliageDepthMaterial(map, uniforms, { alphaTest = 0.44, windSway = true } = {}) {
  const mat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest,
    side: THREE.DoubleSide,
  });
  if (windSway && uniforms) {
    mat.customProgramCacheKey = () => 'iu-foliage-depth-wind';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.uniforms.uWindStrength = uniforms.uWindStrength;
      shader.vertexShader = `
        attribute float aSway;
        uniform float uTime;
        uniform float uWindStrength;
      \n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 fdWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fdWp = instanceMatrix * fdWp;
        #endif
        fdWp = modelMatrix * fdWp;
        float dwPhase = fdWp.x * 0.27 + fdWp.z * 0.23 + transformed.y * 0.35;
        float dwGust = sin(uTime * 1.45 + dwPhase) + 0.42 * sin(uTime * 2.85 + dwPhase * 1.9);
        float dwAmt = aSway * uWindStrength * 0.11;
        transformed.x += dwGust * dwAmt;
        transformed.z += cos(uTime * 1.2 + dwPhase * 1.3) * dwAmt * 0.65;
        transformed.y += abs(dwGust) * dwAmt * 0.18;`
      );
    };
  }
  return mat;
}
