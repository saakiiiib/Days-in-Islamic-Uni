/**
 * Shader enhancements for Three.js MeshStandardMaterial:
 * - Steep/cheap Parallax Height Relief (displacement look with zero collider cost)
 * - Fragment-shader Interior Parallax Mapping behind window panes (3D rooms, curtains,
 *   ceiling lights, bookshelves, Fresnel sky reflection, warm/cool night lit variation)
 * - World-space Ground Contact AO + Bangladesh Monsoon Weathering (rainwater streaks,
 *   damp/moss plinth base, weathered flat-roof patina)
 * - World-space macro grass variation (eliminates visible tiling across large lawns)
 * - Monsoon wet-plaza puddle sheen & darkening
 * - Cool-blue Atmospheric Perspective (aerial desaturation) + Height Volumetric Fog + Mie glow
 *
 * Uses shared `customProgramCacheKey` values so batched materials compile once.
 */

const VOLUMETRIC_FOG_COMMON = /* glsl */`
  varying vec3 vOverhaulWorldPos;
  varying vec3 vOverhaulWorldNormal;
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
`;

const VOLUMETRIC_FOG_FRAGMENT = /* glsl */`
  #ifdef USE_FOG
    if ( uFogEnabled > 0.5 ) {
      vec3 fogToCam = vOverhaulWorldPos - cameraPosition;
      float fogDist = length( fogToCam );
      // Cool-blue atmospheric perspective (subtle desaturation + cool sky scattering on distant buildings)
      if ( uAerialStrength > 0.005 ) {
        float aerialT = smoothstep( 85.0, 440.0, fogDist ) * uAerialStrength;
        float colLuma = dot( gl_FragColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( colLuma ), clamp( aerialT * 0.42, 0.0, 0.48 ) );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, uAerialColor, clamp( aerialT * 0.54, 0.0, 0.62 ) );
      }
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

const INTERIOR_PARALLAX_FN = /* glsl */`
  float iuWinHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  // Evaluates a fake 3D interior room box [0..1]x[0..1] behind a glazing pane with zero extra geometry.
  // Returns rgb = diffuse+emissive interior radiance, a = emissive mask weight (for night bloom).
  vec4 iuEvalInteriorRoom(vec2 paneUv, vec2 seedInfo, vec3 worldPos, vec3 worldNormal, float nightGlow, vec3 skyTint, vec3 sunDir) {
    float camDist = distance(worldPos, cameraPosition);
    vec3 viewW = normalize(worldPos - cameraPosition);
    vec3 nW = normalize(worldNormal);
    if (dot(nW, -viewW) < 0.0) nW = -nW;
    vec3 upRef = abs(nW.y) > 0.85 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    vec3 tW = normalize(cross(upRef, nW));
    vec3 bW = normalize(cross(nW, tW));

    // Ray direction inside tangent space (z pointing INTO the room along -nW)
    vec3 ray = vec3(dot(viewW, tW), dot(viewW, bW), max(0.14, dot(viewW, -nW)));
    vec2 cellSeed = floor(seedInfo + 0.5);
    float h0 = iuWinHash(cellSeed + vec2(0.13, 0.71));
    float h1 = iuWinHash(cellSeed * 1.37 + vec2(2.41, 0.19));
    float h2 = iuWinHash(cellSeed * 2.19 + vec2(0.57, 4.13));

    float depth = 0.78 + h0 * 0.55;
    vec2 p = paneUv - 0.5;
    vec2 invDir = 1.0 / (abs(ray.xy) + vec2(1e-4));
    vec2 tMaxXY = (0.5 * sign(ray.xy) - p) * invDir;
    float tWallX = tMaxXY.x > 0.0 ? tMaxXY.x : 99.0;
    float tWallY = tMaxXY.y > 0.0 ? tMaxXY.y : 99.0;
    float tBack = depth / ray.z;
    float tHit = min(tBack, min(tWallX, tWallY));
    vec3 hit = vec3(p, 0.0) + ray * tHit;
    float depthFrac = clamp(hit.z / depth, 0.0, 1.0);

    // Room surface classification & warm/cool plaster palette
    vec3 wallTint = mix(vec3(0.84, 0.78, 0.66), vec3(0.68, 0.78, 0.80), step(0.58, h1));
    vec3 surfCol = wallTint;
    float ceilGlow = 0.0;

    if (tHit == tBack) {
      // Back wall: subtle chalkboard / bookshelf / desk silhouette near bottom
      float shelf = step(-0.42, hit.y) * step(hit.y, 0.08) * step(0.35, h2);
      float board = step(-0.08, hit.y) * step(hit.y, 0.28) * step(abs(hit.x), 0.30) * step(h0, 0.42);
      surfCol = mix(wallTint, wallTint * 0.42, shelf * 0.65);
      surfCol = mix(surfCol, vec3(0.14, 0.24, 0.20), board * 0.72);
      // Warm soft floor bounce lower down
      surfCol *= mix(0.68, 1.0, smoothstep(-0.5, 0.15, hit.y));
    } else if (tHit == tWallY && hit.y > 0.0) {
      // Ceiling plane with recessed rectangular fluorescent/tungsten ceiling light tube
      surfCol = vec3(0.88, 0.86, 0.82);
      float lightBar = smoothstep(0.26, 0.14, abs(hit.x)) * smoothstep(0.62, 0.44, abs(depthFrac - 0.52));
      ceilGlow = lightBar;
    } else if (tHit == tWallY && hit.y <= 0.0) {
      // Floor plane (cool tile or terracotta tint)
      surfCol = mix(vec3(0.42, 0.39, 0.35), vec3(0.46, 0.36, 0.30), step(0.5, h0));
    } else {
      // Side wall shaded naturally inward
      surfCol = wallTint * mix(0.92, 0.58, depthFrac);
    }

    // Inner room corner ambient occlusion
    float roomAO = mix(0.55, 1.0, smoothstep(0.0, 0.32, 0.5 - max(abs(hit.x), abs(hit.y))) + 0.28);
    roomAO *= mix(1.0, 0.52, depthFrac * 0.85);
    surfCol *= roomAO;

    // Drawn side curtains on outer window edges with vertical pleats
    float hasCurtains = step(0.28, h1);
    float curtWidth = 0.14 + h0 * 0.12;
    float inLeft = smoothstep(curtWidth + 0.02, curtWidth - 0.02, paneUv.x);
    float inRight = smoothstep(1.0 - curtWidth - 0.02, 1.0 - curtWidth + 0.02, paneUv.x);
    float curtMask = max(inLeft, inRight) * hasCurtains;
    float pleatDetail = smoothstep(55.0, 12.0, camDist);
    float pleats = 0.78 + 0.22 * sin(paneUv.x * 58.0 + h2 * 6.28) * pleatDetail;
    vec3 curtCol = mix(vec3(0.56, 0.36, 0.28), vec3(0.76, 0.72, 0.62), step(0.45, h2)) * pleats;
    surfCol = mix(surfCol, curtCol, curtMask * 0.88);

    // Subtle interior pane recess edge vignette (so glazing reads behind mullions/frames)
    float edgeV = smoothstep(0.0, 0.09, min(min(paneUv.x, 1.0 - paneUv.x), min(paneUv.y, 1.0 - paneUv.y)));
    surfCol *= mix(0.46, 1.0, edgeV);

    // Per-window deterministic occupied / warm / cool night lighting
    // (~52% dark unlit, ~38% warm golden-amber tungsten, ~10% soft cool fluorescent)
    float isLit = step(0.52, h0);
    float isWarm = step(0.22, h2);
    vec3 lampCol = mix(vec3(0.52, 0.78, 1.0), vec3(1.0, 0.60, 0.22), isWarm);
    float dayAmbient = 0.16 + 0.12 * (1.0 - nightGlow);
    vec3 interiorDay = surfCol * (dayAmbient + ceilGlow * 0.12 * step(0.68, h1));
    // Rich non-clipping tungsten/fluorescent radiance (never blows straight to pure white!)
    vec3 interiorLit = surfCol * lampCol * (0.48 + 0.36 * h1) + lampCol * ceilGlow * 0.85;
    vec3 interiorDark = surfCol * vec3(0.06, 0.08, 0.12);
    vec3 interiorNight = mix(interiorDark, interiorLit, isLit);
    vec3 roomCol = mix(interiorDay, interiorNight, clamp(nightGlow, 0.0, 1.0));

    // Exterior glass Fresnel sky reflection (strong at grazing daytime angles, subtle at night)
    float nDotV = clamp(dot(nW, -viewW), 0.0, 1.0);
    float fresnel = 0.05 + 0.88 * pow(1.0 - nDotV, 4.0);
    vec3 reflectCol = skyTint * (0.60 + 0.35 * max(0.0, reflect(viewW, nW).y));
    float fadeOut = smoothstep(185.0, 42.0, camDist);
    float sunSpec = pow(max(dot(reflect(viewW, nW), normalize(sunDir)), 0.0), 28.0) * (1.0 - nightGlow * 0.85) * fadeOut;
    vec3 finalCol = mix(roomCol, reflectCol, clamp(fresnel * mix(0.68, 0.20, nightGlow), 0.0, 0.78)) + vec3(1.0, 0.94, 0.82) * sunSpec * 0.55;
    vec3 farNight = mix(vec3(0.03, 0.04, 0.07), lampCol * 0.82, isLit);
    vec3 farCol = mix(vec3(0.10, 0.15, 0.20), farNight, clamp(nightGlow, 0.0, 1.0));
    finalCol = mix(farCol, finalCol, fadeOut);
    // Strict emissive mask: ZERO glow in daytime and ZERO glow on unlit rooms at night!
    float emWeight = isLit * clamp(nightGlow, 0.0, 1.0) * (0.68 + ceilGlow * 0.42);
    return vec4(min(finalCol, vec3(1.18)), emWeight);
  }
`;

function injectVertexWorldAndAttrs(shader, { interiorParallax = false, useWindowMaskAttr = false } = {}) {
  if (!shader.vertexShader.includes('vOverhaulWorldPos')) {
    const extraDecl = interiorParallax
      ? `
        ${useWindowMaskAttr ? 'attribute float aGlass;' : ''}
        attribute vec2 aWinSeed;
        varying vec2 vOverhaulWinUv;
        varying vec2 vOverhaulWinSeed;
        varying float vOverhaulGlass;
      `
      : '';
    shader.vertexShader = `varying vec3 vOverhaulWorldPos;\nvarying vec3 vOverhaulWorldNormal;\n${extraDecl}\n` + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 overhaulWp = vec4( transformed, 1.0 );
      vec3 overhaulOn = objectNormal;
      #ifdef USE_INSTANCING
        overhaulWp = instanceMatrix * overhaulWp;
        overhaulOn = mat3( instanceMatrix ) * overhaulOn;
      #endif
      overhaulWp = modelMatrix * overhaulWp;
      vOverhaulWorldPos = overhaulWp.xyz;
      vOverhaulWorldNormal = normalize( mat3( modelMatrix ) * overhaulOn );
      ${interiorParallax ? `
        vOverhaulWinUv = uv;
        vOverhaulWinSeed = aWinSeed;
        vOverhaulGlass = ${useWindowMaskAttr ? 'aGlass' : '1.0'};
      ` : ''}`
    );
  }
}

export function attachVolumetricFogAndHooks(material, uniforms, {
  cacheKey = 'iu-volfog',
  parallaxSteps = 0,
  parallaxDepth = 0.032,
  macroGrass = false,
  wetPlaza = false,
  groundAO = false,
  weathering = false,
  interiorParallax = false,
  useWindowMaskAttr = false,
  useWorldWindowGrid = false,
  windowEmissiveMap = null,
} = {}) {
  if (!material || !uniforms) return material;
  const fullKey = `${cacheKey}:p${parallaxSteps}:g${macroGrass ? 1 : 0}:w${wetPlaza ? 1 : 0}:ao${groundAO ? 1 : 0}:wx${weathering ? 1 : 0}:ip${interiorParallax ? 1 : 0}:gm${useWindowMaskAttr ? 1 : 0}:wg${useWorldWindowGrid ? 1 : 0}:we${windowEmissiveMap ? 1 : 0}`;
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
      uAerialColor: uniforms.uAerialColor,
      uAerialStrength: uniforms.uAerialStrength,
      uWetness: uniforms.uWetness,
      uNightGlow: uniforms.uNightGlow,
      uRainStrength: uniforms.uRainStrength,
    });
    if (windowEmissiveMap) {
      shader.uniforms.uWindowEmissiveMap = { value: windowEmissiveMap };
    }

    injectVertexWorldAndAttrs(shader, {
      interiorParallax: interiorParallax && !useWorldWindowGrid,
      useWindowMaskAttr: useWindowMaskAttr && !useWorldWindowGrid,
    });
    if (interiorParallax && useWorldWindowGrid && !shader.fragmentShader.includes('vOverhaulWinUv')) {
      shader.vertexShader = shader.vertexShader.replace(
        'varying vec3 vOverhaulWorldNormal;',
        'varying vec3 vOverhaulWorldNormal;\nvarying vec2 vOverhaulWinUv;\nvarying vec2 vOverhaulWinSeed;\nvarying float vOverhaulGlass;'
      );
      shader.vertexShader = shader.vertexShader.replace(
        'vOverhaulWorldNormal = normalize( mat3( modelMatrix ) * overhaulOn );',
        `vOverhaulWorldNormal = normalize( mat3( modelMatrix ) * overhaulOn );
        vec3 wgUp = abs(vOverhaulWorldNormal.y) > 0.85 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 wgTan = normalize(cross(wgUp, vOverhaulWorldNormal));
        float wgU = dot(vOverhaulWorldPos, wgTan) * 0.42;
        float wgV = vOverhaulWorldPos.y * 0.34;
        vOverhaulWinUv = vec2(wgU, wgV);
        vOverhaulWinSeed = floor(vec2(wgU, wgV));
        vOverhaulGlass = 1.0;`
      );
    }

    shader.fragmentShader = `${VOLUMETRIC_FOG_COMMON}
      uniform float uTime;
      uniform float uWetness;
      uniform float uNightGlow;
      uniform float uRainStrength;
      ${windowEmissiveMap ? 'uniform sampler2D uWindowEmissiveMap;' : ''}
      ${interiorParallax ? `
        varying vec2 vOverhaulWinUv;
        varying vec2 vOverhaulWinSeed;
        varying float vOverhaulGlass;
        ${INTERIOR_PARALLAX_FN}
      ` : ''}
    \n` + shader.fragmentShader;

    // 1. Optional world-space multi-tone macro grass variation (zero tiling on lawns!)
    if (macroGrass) {
      shader.fragmentShader = `
      float iuGrassHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float iuGrassValueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = iuGrassHash(i);
        float b = iuGrassHash(i + vec2(1.0, 0.0));
        float c = iuGrassHash(i + vec2(0.0, 1.0));
        float d = iuGrassHash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      ` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        mat2 gRot1 = mat2(0.80, -0.60, 0.60, 0.80);
        mat2 gRot2 = mat2(0.92, 0.39, -0.39, 0.92);
        float gN1 = iuGrassValueNoise(gRot1 * (vOverhaulWorldPos.xz * 0.018));
        float gN2 = iuGrassValueNoise(gRot2 * (vOverhaulWorldPos.xz * 0.055) + vec2(11.3, -7.1));
        float gN3 = iuGrassValueNoise(gRot1 * (vOverhaulWorldPos.xz * 0.145) + vec2(-4.2, 19.7));
        float gBlend = clamp(gN1 * 0.50 + gN2 * 0.34 + gN3 * 0.16, 0.0, 1.0);
        vec3 grassRich = vec3(0.88, 1.04, 0.86);
        vec3 grassWarm = vec3(1.07, 1.03, 0.86);
        diffuseColor.rgb *= mix(grassRich, grassWarm, gBlend);
        diffuseColor.rgb *= (1.0 - uWetness * 0.22);`
      );
    }

    // 2. Ground Contact AO + Bangladesh Monsoon Weathering (rain streaks, plinth moss, roof patina)
    if (groundAO || weathering) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 wNorm = normalize(vOverhaulWorldNormal);
        float wVertMask = 1.0 - smoothstep(0.45, 0.85, abs(wNorm.y));
        float wGroundH = max(0.0, vOverhaulWorldPos.y - uFogBaseY);
        ${groundAO ? `
          float wContactAO = mix(0.68, 1.0, smoothstep(0.0, 1.35, wGroundH));
          diffuseColor.rgb *= mix(1.0, wContactAO, wVertMask);
        ` : ''}
        ${weathering ? `
          float wPerim = vOverhaulWorldPos.x * 0.73 + vOverhaulWorldPos.z * 0.97;
          // Damp/moss band near plinth bases
          float wMossNoise = sin(wPerim * 1.8) * cos(vOverhaulWorldPos.z * 0.65 - vOverhaulWorldPos.x * 0.41) * 0.5 + 0.5;
          float wPlinthMask = (1.0 - smoothstep(0.08, 0.95, wGroundH)) * wVertMask;
          float wMossAmt = wPlinthMask * (0.18 + 0.24 * wMossNoise) * (1.0 + uWetness * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.56, 0.62, 0.44), clamp(wMossAmt, 0.0, 0.58));
          // Vertical rainwater streak staining under floor ledges / parapet copings
          float wFloorFrac = fract(wGroundH / 3.2);
          float wUnderLedge = smoothstep(0.42, 0.99, wFloorFrac);
          float wStreakN = sin(wPerim * 2.9) * sin(wPerim * 7.3 + 1.4) * 0.5 + 0.5;
          float wStreakN2 = cos(wPerim * 13.7 - 0.8) * 0.5 + 0.5;
          float wStreak = smoothstep(0.48, 0.92, wStreakN * 0.65 + wStreakN2 * 0.35) * wUnderLedge * wVertMask;
          diffuseColor.rgb *= (1.0 - wStreak * (0.11 + uWetness * 0.14));
          // Weathered flat-roof monsoon pooling / lichen patina (matches aerial IU photos)
          float wRoofMask = smoothstep(0.75, 0.92, wNorm.y) * smoothstep(2.6, 3.6, wGroundH);
          if (wRoofMask > 0.01) {
            float rN1 = sin(vOverhaulWorldPos.x * 0.19 + vOverhaulWorldPos.z * 0.13) * cos(vOverhaulWorldPos.x * 0.11 - vOverhaulWorldPos.z * 0.21);
            float rN2 = sin(vOverhaulWorldPos.x * 0.53 - vOverhaulWorldPos.z * 0.47) * 0.5;
            float rPatina = smoothstep(-0.15, 0.55, rN1 + rN2);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.68, 0.67, 0.62), wRoofMask * rPatina * (0.48 + uWetness * 0.22));
          }
        ` : ''}`
      );
      if (weathering) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          if (uWetness > 0.02) {
            vec3 wrN = normalize(vOverhaulWorldNormal);
            float wrRoof = smoothstep(0.75, 0.92, wrN.y);
            roughnessFactor *= mix(1.0, 0.55, clamp(uWetness * (0.35 + wrRoof * 0.65), 0.0, 0.85));
          }`
        );
      }
    }

    // 3. Optional Parallax Height Relief darkening & micro-depth (brick / checkered plazas)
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
          vec2 pStep = normalize(uSunDir.xz + vec2(0.0001)) * (${parallaxDepth.toFixed(4)} * pFade * ${parallaxSteps >= 4 ? '0.65' : '0.35'});
          float pOcc = clamp(texture2D(roughnessMap, vRoughnessMapUv + pStep).a - pHeight, 0.0, 1.0);
          diffuseColor.rgb *= (1.0 - pOcc * 0.45 * pFade);
        #endif`
      );
    }

    // 4. Optional Monsoon wet-plaza puddle sheen & darkening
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

    // 5. Interior Parallax Windows (replaces flat window glow on Medium/High!) or legacy emissive fallback
    if (interiorParallax) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 iuGlassRes = vec4(0.0);
        if (vOverhaulGlass > 0.5 && abs(vOverhaulWorldNormal.y) < 0.45) {
          vec2 iuPaneUv = ${useWorldWindowGrid ? 'fract(vOverhaulWinUv)' : 'clamp(vOverhaulWinUv, 0.0, 1.0)'};
          iuGlassRes = iuEvalInteriorRoom(iuPaneUv, vOverhaulWinSeed, vOverhaulWorldPos, vOverhaulWorldNormal, uNightGlow, uAerialColor, uSunDir);
          diffuseColor.rgb = mix(diffuseColor.rgb, iuGlassRes.rgb * 0.35, 0.92);
        }`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vOverhaulGlass > 0.5 && abs(vOverhaulWorldNormal.y) < 0.45) {
          totalEmissiveRadiance += iuGlassRes.rgb * iuGlassRes.a;
        }`
      );
    } else if (windowEmissiveMap) {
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

    // 6. Height-based Volumetric Atmospheric Fog + Cool-Blue Aerial Perspective + Mie in-scattering
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', VOLUMETRIC_FOG_FRAGMENT);
  };
  material.needsUpdate = true;
  return material;
}
