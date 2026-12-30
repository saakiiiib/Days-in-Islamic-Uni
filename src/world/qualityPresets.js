export const QUALITY_STORAGE_KEY = 'iu-graphics-quality';

export const SHADOW_MODES = Object.freeze({
  soft: Object.freeze({ id: 'soft', label: 'Soft', enabled: true, radius: 3.0, intensity: 0.72 }),
  crisp: Object.freeze({ id: 'crisp', label: 'Crisp', enabled: true, radius: 1.0, intensity: 0.86 }),
  off: Object.freeze({ id: 'off', label: 'Off', enabled: false, radius: 1.0, intensity: 0.0 }),
});

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    id: 'low',
    label: 'Low',
    maxDPR: 1.0,
    maxPixels: 800_000,
    antialias: false,
    textureSize: 256,
    alpanaSize: 512,
    anisotropy: 2,
    parallaxSteps: 0,
    interiorParallax: false,
    archKitDensity: 0.5,
    aerialPerspective: false,
    foliageDepthShadows: false,
    foliageDensity: 0.7,
    grassTuftCount: 0,
    marigoldCount: 64,
    sittingStudentCount: 16,
    bicycleCount: 10,
    shadowSize: 1024,
    shadowExtent: 44,
    shadowType: 'basic',
    shadowRadius: 1.0,
    shadowInterval: 1 / 20,
    sssEnabled: false,
    characterWrapEnabled: false,
    waterReflection: false,
    waterReflectScale: 0,
    waterReflectInterval: 0,
    windSway: false,
    volumetricFog: false,
    sunShafts: false,
    rainCount: 350,
    bloomEnabled: false,
    bloomScale: 0,
    bloomStrength: 0,
    bloomThreshold: 1.1,
    bloomRadius: 0.35,
    msaaSamples: 0,
  }),
  medium: Object.freeze({
    id: 'medium',
    label: 'Medium',
    maxDPR: 1.25,
    maxPixels: 1_920 * 1_080,
    antialias: true,
    textureSize: 512,
    alpanaSize: 512,
    anisotropy: 4,
    parallaxSteps: 2,
    interiorParallax: true,
    archKitDensity: 0.8,
    aerialPerspective: true,
    foliageDepthShadows: true,
    foliageDensity: 0.9,
    grassTuftCount: 160,
    marigoldCount: 120,
    sittingStudentCount: 28,
    bicycleCount: 18,
    shadowSize: 2048,
    shadowExtent: 58,
    shadowType: 'pcf',
    shadowRadius: 2.2,
    shadowInterval: 1 / 30,
    sssEnabled: true,
    characterWrapEnabled: true,
    waterReflection: true,
    waterReflectScale: 0.30,
    waterReflectInterval: 2,
    windSway: true,
    volumetricFog: true,
    sunShafts: false,
    rainCount: 800,
    bloomEnabled: true,
    bloomScale: 0.25,
    bloomStrength: 0.20,
    bloomThreshold: 1.14,
    bloomRadius: 0.35,
    msaaSamples: 0,
  }),
  high: Object.freeze({
    id: 'high',
    label: 'High',
    maxDPR: 1.5,
    maxPixels: Infinity,
    antialias: true,
    textureSize: 1024,
    alpanaSize: 1024,
    anisotropy: 4,
    parallaxSteps: 4,
    interiorParallax: true,
    archKitDensity: 1.0,
    aerialPerspective: true,
    foliageDepthShadows: true,
    foliageDensity: 1.0,
    grassTuftCount: 300,
    marigoldCount: 190,
    sittingStudentCount: 44,
    bicycleCount: 28,
    shadowSize: 2048,
    shadowExtent: 64,
    shadowType: 'pcf',
    shadowRadius: 3.0,
    shadowInterval: 1 / 30,
    sssEnabled: true,
    characterWrapEnabled: true,
    waterReflection: true,
    waterReflectScale: 0.50,
    waterReflectInterval: 1,
    windSway: true,
    volumetricFog: true,
    sunShafts: true,
    rainCount: 1400,
    bloomEnabled: true,
    bloomScale: 0.50,
    bloomStrength: 0.24,
    bloomThreshold: 1.12,
    bloomRadius: 0.38,
    msaaSamples: 4,
  }),
});

export const SOFTWARE_RENDERER_RE = /SwiftShader|llvmpipe|Software|Subzero/i;

export function isSoftwareWebGLRenderer(renderer = null) {
  try {
    const gl = renderer?.getContext?.();
    if (!gl) return false;
    const ext = gl.getExtension?.('WEBGL_debug_renderer_info');
    const info = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '');
    return SOFTWARE_RENDERER_RE.test(info);
  } catch {
    return false;
  }
}

export function normalizeQualityId(value, fallback = 'high') {
  const key = String(value ?? '').trim().toLowerCase();
  return Object.hasOwn(QUALITY_PRESETS, key) ? key : fallback;
}

export function loadSavedQuality(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(QUALITY_STORAGE_KEY);
    return raw && Object.hasOwn(QUALITY_PRESETS, raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveQuality(id, storage = globalThis.localStorage) {
  if (!Object.hasOwn(QUALITY_PRESETS, id)) return;
  try {
    storage?.setItem?.(QUALITY_STORAGE_KEY, id);
  } catch {
    /* Optional storage. */
  }
}

/**
 * Resolves initial quality tier (Recommended Default 8A):
 * query `?quality=low|medium|high` > saved preference > mobile->low > SwiftShader->medium > desktop->high.
 */
export function resolveQualityLevel({
  search = globalThis.location?.search ?? '',
  touch = false,
  renderer = null,
  storage = globalThis.localStorage,
} = {}) {
  const param = new URLSearchParams(search).get('quality');
  if (param && Object.hasOwn(QUALITY_PRESETS, param.toLowerCase())) {
    return param.toLowerCase();
  }
  const saved = loadSavedQuality(storage);
  if (saved) return saved;
  if (touch) return 'low';
  if (isSoftwareWebGLRenderer(renderer)) return 'medium';
  return 'high';
}

export function getQualityPreset(id) {
  return QUALITY_PRESETS[normalizeQualityId(id, 'high')];
}

export function getShadowMode(id) {
  const key = String(id ?? '').trim().toLowerCase();
  return Object.hasOwn(SHADOW_MODES, key) ? SHADOW_MODES[key] : SHADOW_MODES.soft;
}
