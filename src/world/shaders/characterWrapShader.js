/**
 * Lightweight soft wrap-diffuse + subtle warm rim subsurface look on characters
 * (skin/fabric). Hooks only the material fragment shader — NEVER touches bones,
 * animations, GLB binaries, or Weapon_Socket!
 */
export function attachCharacterWrapShader(material, uniforms, {
  cacheKey = 'iu-char-wrap',
  wrap = 0.26,
  rimStrength = 0.14,
} = {}) {
  if (!material || !uniforms || !material.isMeshStandardMaterial) return material;
  const fullKey = `${cacheKey}:${wrap.toFixed(2)}:${rimStrength.toFixed(2)}`;
  material.customProgramCacheKey = () => fullKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunColor = uniforms.uSunColor;
    shader.uniforms.uSunGlowColor = uniforms.uSunGlowColor;
    shader.fragmentShader = `
      uniform vec3 uSunColor;
      uniform vec3 uSunGlowColor;
    \n` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `// Soft skin/fabric wrap fill + subtle backlit rim bounce
      vec3 cwView = normalize(vViewPosition);
      vec3 cwNorm = normalize(normal);
      float cwRim = pow(1.0 - max(dot(cwNorm, cwView), 0.0), 2.5);
      outgoingLight += diffuseColor.rgb * uSunColor * ${(wrap * 0.22).toFixed(3)};
      outgoingLight += uSunGlowColor * cwRim * ${rimStrength.toFixed(3)} * 0.5;
      #include <opaque_fragment>`
    );
  };
  material.needsUpdate = true;
  return material;
}
