export function applyGroundMacroShader(material, { colorAmp = 0.10, roughAmp = 0.08, scaleA = 0.045, scaleB = 0.012, stripes = 0 } = {}) {
  const key = `ground-macro:${colorAmp}:${roughAmp}:${scaleA}:${scaleB}:${stripes}`;
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundWorldPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGroundWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vGroundWorldPos;
float groundHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float groundNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(groundHash(i), groundHash(i + vec2(1.0, 0.0)), u.x),
             mix(groundHash(i + vec2(0.0, 1.0)), groundHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float groundMacro(vec2 xz) {
  float n = groundNoise(xz * ${scaleA.toFixed(5)}) * 0.65 + groundNoise(xz * ${scaleB.toFixed(5)}) * 0.35;
  return n * 2.0 - 1.0;
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  float macro = groundMacro(vGroundWorldPos.xz);
  float stripe = ${stripes > 0 ? `sin(vGroundWorldPos.x * 0.9) * ${stripes.toFixed(5)}` : '0.0'};
  diffuseColor.rgb *= (1.0 + macro * ${colorAmp.toFixed(5)} + stripe);
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor - groundMacro(vGroundWorldPos.xz) * ${roughAmp.toFixed(5)}, 0.35, 1.0);`);
  };
  return material;
}
