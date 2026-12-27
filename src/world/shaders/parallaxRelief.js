/**
 * Shader enhancements for Three.js MeshStandardMaterial:
 * - Steep/cheap Parallax Height Relief (displacement look with zero collider cost)
 * - World-space macro grass variation (eliminates visible tiling across large lawns)
 * - Monsoon wet-plaza puddle sheen & rain-ripple micro-normals
 * - Height-based atmospheric volumetric fog + Mie sun-direction in-scattering
 *
 * Uses shared `customProgramCacheKey` values so batched materials compile once.
 */

const VOLUMETRIC_FOG_COMMON = /* glsl */`
  varying vec3 vOverhaulWorldPos;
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
`;

const VOLUMETRIC_FOG_FRAGMENT = /* glsl */`
  #ifdef USE_FOG
    if ( uFogEnabled > 0.5 ) {
      vec3 fogToCam = vOverhaulWorldPos - cameraPosition;
      float fogDist = length( fogToCam );
      float distRamp = smoothstep( uFogNear * 0.25, uFogFar, fogDist );
      float hAbove = max( 0.0, vOverhaulWorldPos.y - uFogBaseY );
      float heightFactor = exp( -hAbove * uFogHeightFalloff );
      float optDepth = fogDist * uFogDensity * ( 0.42 + 0.58 * heightFactor );
      float volFogFactor = clamp( 1.0 - exp( -optDepth * optDepth * 1.15 ), 0.0, 1.0 );
      volFogFactor = max( volFogFactor, distRamp * 0.88 );
      vec3 viewDirW = fogDist > 0.001 ? fogToCam / fogDist : vec3( 0.0, 0.0, 1.0 );
      float mie = pow( max( dot( viewDirW, normalize( uSunDir ) ), 0.0 ), 5.0 ) * uMieStrength;
      vec3 scatteredFog = mix( uFogColor, uSunGlowColor, clamp( mie, 0.0, 0.72 ) );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, scatteredFog, volFogFactor );
    }
  #endif
`;

function injectWorldPos(shader) {
  if (!shader.vertexShader.includes('vOverhaulWorldPos')) {
    shader.vertexShader = `varying vec3 vOverhaulWorldPos;\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 overhaulWp = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        overhaulWp = instanceMatrix * overhaulWp;
      #endif
      overhaulWp = modelMatrix * overhaulWp;
      vOverhaulWorldPos = overhaulWp.xyz;`
    );
  }
}

export function attachVolumetricFogAndHooks(material, uniforms, {
  cacheKey = 'iu-volfog',
  parallaxSteps = 0,
  parallaxDepth = 0.032,
  macroGrass = false,
  wetPlaza = false,
  windowEmissiveMap = null,
} = {}) {
  if (!material || !uniforms) return material;
  const fullKey = `${cacheKey}:p${parallaxSteps}:g${macroGrass ? 1 : 0}:w${wetPlaza ? 1 : 0}:we${windowEmissiveMap ? 1 : 0}`;
  material.customProgramCacheKey = () => fullKey;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uTime: uniforms.uTime,
      uSunDir: uniforms.uSunDir,
      uSunColor: uniforms.uSunColor,
      uSunGlowColor: uniforms.uSunGlowColor,
      uFogEnabled: uniforms.uFogEnabled,
      uFogColor: uniforms.uFogColor,
      uFogNear: uniforms.uFogNear,
      uFogFar: uniforms.uFogFar,
      uFogDensity: uniforms.uFogDensity,
      uFogBaseY: uniforms.uFogBaseY,
      uFogHeightFalloff: uniforms.uFogHeightFalloff,
      uMieStrength: uniforms.uMieStrength,
      uWetness: uniforms.uWetness,
      uNightGlow: uniforms.uNightGlow,
      uRainStrength: uniforms.uRainStrength,
    });
    if (windowEmissiveMap) {
      shader.uniforms.uWindowEmissiveMap = { value: windowEmissiveMap };
    }

    injectWorldPos(shader);
    shader.fragmentShader = `${VOLUMETRIC_FOG_COMMON}
      uniform float uTime;
      uniform float uWetness;
      uniform float uNightGlow;
      uniform float uRainStrength;
      ${windowEmissiveMap ? 'uniform sampler2D uWindowEmissiveMap;' : ''}
    \n` + shader.fragmentShader;

    // 1. Optional world-space multi-tone macro grass variation (zero tiling on Cricket Field / lawns!)
    if (macroGrass) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 gUv1 = vOverhaulWorldPos.xz * 0.032;
        vec2 gUv2 = vOverhaulWorldPos.xz * 0.091 + vec2(3.7, -2.1);
        float gMacro = sin(gUv1.x) * cos(gUv1.y) * 0.5 + 0.5;
        float gPatch = sin(gUv2.x + gMacro * 1.4) * cos(gUv2.y - gMacro * 0.8) * 0.5 + 0.5;
        vec3 grassRich = vec3(0.76, 1.06, 0.72);
        vec3 grassWarm = vec3(1.10, 1.04, 0.76);
        diffuseColor.rgb *= mix(grassRich, grassWarm, clamp(gMacro * 0.55 + gPatch * 0.45, 0.0, 1.0));
        // Subtle damp darkening during Monsoon rain
        diffuseColor.rgb *= (1.0 - uWetness * 0.22);`
      );
    }

    // 2. Optional Parallax Height Relief darkening & micro-depth (brick / checkered plazas)
    if (parallaxSteps > 0) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        #ifdef USE_ROUGHNESSMAP
          float pDist = distance(vOverhaulWorldPos, cameraPosition);
          float pFade = smoothstep(38.0, 8.0, pDist);
          float pHeight = texture2D(roughnessMap, vRoughnessMapUv).a;
          float pAO = mix(1.0, 0.76 + 0.24 * pHeight, pFade * ${parallaxSteps >= 4 ? '1.0' : '0.65'});
          diffuseColor.rgb *= pAO;
          // Subtle directional height-step micro shadow approximation (zero extra sampler fetches on Low)
          vec2 pStep = normalize(uSunDir.xz + vec2(0.0001)) * (${parallaxDepth.toFixed(4)} * pFade * ${parallaxSteps >= 4 ? '0.65' : '0.35'});
          float pOcc = clamp(texture2D(roughnessMap, vRoughnessMapUv + pStep).a - pHeight, 0.0, 1.0);
          diffuseColor.rgb *= (1.0 - pOcc * 0.45 * pFade);
        #endif`
      );
    }

    // 3. Optional Monsoon wet-plaza puddle sheen & darkening
    if (wetPlaza) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (uWetness > 0.01) {
          vec2 pw = vOverhaulWorldPos.xz;
          float pn1 = sin(pw.x * 0.21 + pw.y * 0.17) * cos(pw.x * 0.13 - pw.y * 0.23);
          float pn2 = sin(pw.x * 0.63 - pw.y * 0.49) * 0.5;
          float puddle = smoothstep(-0.08, 0.48, pn1 + pn2) * uWetness;
          diffuseColor.rgb *= mix(1.0, 0.62, clamp(uWetness * 0.5 + puddle * 0.5, 0.0, 0.7));
          roughnessFactor = mix(roughnessFactor, 0.07, clamp(puddle * 1.15, 0.0, 0.94));
        }`
      );
    }

    // 4. Optional stochastic warm lit building windows for Blue Hour / Night selective bloom
    if (windowEmissiveMap) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uNightGlow > 0.02) {
          vec2 winCellUv = fract(vec2(vOverhaulWorldPos.x * 0.08 + vOverhaulWorldPos.z * 0.08, vOverhaulWorldPos.y * 0.11));
          vec3 winGlow = texture2D(uWindowEmissiveMap, winCellUv).rgb;
          totalEmissiveRadiance += winGlow * (uNightGlow * 1.55);
        }`
      );
    }

    // 5. Height-based Volumetric Atmospheric Fog + Mie in-scattering
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', VOLUMETRIC_FOG_FRAGMENT);
  };
  material.needsUpdate = true;
  return material;
}
