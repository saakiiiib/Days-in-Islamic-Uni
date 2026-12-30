import * as THREE from 'three';

/**
 * Single shared uniform registry for all graphics-overhaul shader injections.
 * Updating `.value` updates every attached material simultaneously with zero
 * shader recompilation and zero per-frame allocations.
 */
export function createOverhaulUniforms() {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.55, 0.7).normalize() },
    uSunColor: { value: new THREE.Color(0xffcf87) },
    uSunGlowColor: { value: new THREE.Color(0xffb35c) },
    uFogEnabled: { value: 1.0 },
    uFogColor: { value: new THREE.Color(0xd8c3a5) },
    uFogNear: { value: 260 },
    uFogFar: { value: 1100 },
    uFogDensity: { value: 0.0014 },
    uFogBaseY: { value: 0.0 },
    uFogHeightFalloff: { value: 0.042 },
    uMieStrength: { value: 0.32 },
    uAerialColor: { value: new THREE.Color(0x9ab0cb) },
    uAerialStrength: { value: 0.34 },
    uShaftIntensity: { value: 1.0 },
    uWetness: { value: 0.0 },
    uWindStrength: { value: 0.35 },
    uSssIntensity: { value: 0.55 },
    uNightGlow: { value: 0.25 },
    uRainStrength: { value: 0.0 },
  };
}

export function syncOverhaulUniformsFromLighting(uniforms, config = {}, overrides = {}) {
  if (!uniforms) return;
  const dir = config.visualSunDirection ?? config.solar?.direction;
  if (dir && Number.isFinite(dir.x) && Number.isFinite(dir.y) && Number.isFinite(dir.z)) {
    uniforms.uSunDir.value.set(dir.x, dir.y, dir.z);
    if (uniforms.uSunDir.value.lengthSq() > 1e-8) uniforms.uSunDir.value.normalize();
  }
  if (Number.isFinite(config.sun?.color)) uniforms.uSunColor.value.setHex(config.sun.color);
  if (Number.isFinite(config.fog?.color)) uniforms.uFogColor.value.setHex(config.fog.color);
  if (Number.isFinite(config.fog?.near)) uniforms.uFogNear.value = config.fog.near;
  if (Number.isFinite(config.fog?.far)) uniforms.uFogFar.value = config.fog.far;

  const isMonsoon = config.skyPreset === 'monsoon' || config.weather === 'monsoon';
  const tod = config.timeOfDay ?? 'golden';

  const glowHex = tod === 'night'
    ? 0x2a4578
    : tod === 'bluehour' || tod === 'dusk'
      ? 0xf28246
      : tod === 'sunrise'
        ? 0xffa67a
        : tod === 'golden'
          ? 0xffb35c
          : 0xfff3de;
  uniforms.uSunGlowColor.value.setHex(glowHex);

  const fogScale = Number.isFinite(overrides.fogScale) ? overrides.fogScale : 1.0;
  const baseDensity = isMonsoon ? 0.0028 : tod === 'sunrise' ? 0.0020 : tod === 'golden' ? 0.0014 : tod === 'night' ? 0.0017 : tod === 'bluehour' || tod === 'dusk' ? 0.0018 : 0.00095;
  uniforms.uFogDensity.value = baseDensity * fogScale;
  uniforms.uFogHeightFalloff.value = isMonsoon ? 0.022 : tod === 'sunrise' ? 0.055 : 0.038;
  uniforms.uMieStrength.value = isMonsoon ? 0.08 : tod === 'golden' ? 0.42 : tod === 'sunrise' ? 0.38 : tod === 'bluehour' || tod === 'dusk' ? 0.28 : tod === 'night' ? 0.04 : 0.14;

  const aerialHex = isMonsoon
    ? 0x677b86
    : tod === 'night'
      ? 0x11203b
      : tod === 'bluehour'
        ? 0x2c4673
        : tod === 'dusk'
          ? 0x7384a6
          : tod === 'sunrise'
            ? 0xa49bb8
            : tod === 'golden'
              ? 0x9ab2cf
              : 0x9cc0e2;
  uniforms.uAerialColor.value.setHex(aerialHex);
  const aerialBase = isMonsoon
    ? 0.56
    : config.skyPreset === 'hazy'
      ? 0.48
      : tod === 'night'
        ? 0.24
        : tod === 'golden'
          ? 0.32
          : tod === 'morning' || tod === 'midday'
            ? 0.38
            : 0.30;
  const aerialAllowed = overrides.aerialPerspective === false ? 0.0 : 1.0;
  uniforms.uAerialStrength.value = Math.max(0, Math.min(0.85, aerialBase * fogScale * aerialAllowed));
  uniforms.uShaftIntensity.value = isMonsoon ? 0.0 : tod === 'golden' ? 1.0 : tod === 'sunrise' ? 0.88 : tod === 'morning' ? 0.62 : 0.0;

  const wetness = Number.isFinite(overrides.wetness) ? overrides.wetness : (isMonsoon ? 0.88 : (config.wetness ?? 0.0));
  uniforms.uWetness.value = Math.max(0, Math.min(1, wetness));

  const wind = Number.isFinite(overrides.wind) ? overrides.wind : (isMonsoon ? 1.0 : (config.wind ?? 0.32));
  uniforms.uWindStrength.value = Math.max(0, Math.min(2.0, wind));

  uniforms.uRainStrength.value = isMonsoon ? Math.max(0.2, Math.min(1.0, overrides.rain ?? 1.0)) : 0.0;

  const sss = isMonsoon ? 0.18 : tod === 'golden' || tod === 'sunrise' ? 0.78 : tod === 'midday' || tod === 'morning' ? 0.48 : tod === 'bluehour' || tod === 'dusk' ? 0.35 : 0.05;
  uniforms.uSssIntensity.value = sss;

  const lightsEnabled = overrides.campusLights !== false;
  uniforms.uNightGlow.value = lightsEnabled ? (config.emissiveBoost ?? 0) : 0;
}
