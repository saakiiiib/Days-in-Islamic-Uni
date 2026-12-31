import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInMultiPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { MAIN_GATE_CONFIG } from './mainGate.js';
import { MURAL_CENTER, MURAL_FRONT, MURAL_YAW, MURAL_PORTRAIT_W, MURAL_PORTRAIT_BASE_Y, EXCAVATOR_START_POS, TOOL_TABLE_POS } from '../bongo/muralMission.js';
import { batchStaticGlb } from './batchStaticGlb.js';
import { createGateKalima2026, GATE_KALIMA_2026 } from './gateKalima2026.js';
import { createGateStreetscape } from './gateStreetscape.js';

export const MAIN_GATE_GLB_RELATIVE_PATH = 'assets/models/main-gate.glb';
export const MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH = 'assets/models/main-gate-surroundings.glb';
export const DIANA_CHATTAR_GLB_RELATIVE_PATH = 'assets/models/diana-chattar.glb';
export const MURAL_STRUCTURE_GLB_RELATIVE_PATH = 'assets/models/mural-structure.glb';
export const MURAL_PORTRAIT_RELATIVE_PATH = 'assets/mural_cropped.jpg';
export const STATIC_MURAL_SHELL_NAME = 'static-mural-shell';
const GATE_DECORATIVE_SHADOW_SKIP = /Hedge|Pine|TreeBark|FloodlightHousing|FloodlightEmissive|Center_LunetteGlass|Mural_LightBarEmissive|WroughtIron|IronGold|Rail|Spear/i;
const SURROUNDINGS_SHADOW_SKIP = /Env_HedgesAndBushes|Env_Sidewalk|Front_Sidewalk|Back_Sidewalk/i;
const DIANA_SHADOW_SKIP = /Diana_Road_Markings|Diana_Bollards_LanternGlow|Diana_Bollards_Body/i;
const DIANA_GREEN_IDS = new Set(['1317423287', '1317423288']);

export const DIANA_CHATTAR_HIDE_PATTERN = /^(COL_|Diana_Mural_WhitePlinthDeck|Diana_Mural_TerracottaApron)/i;
export const MAIN_GATE_SURROUNDINGS_GROUND_PATTERN = /^Floor_|^Highway_Shoulder|SoilGrass|Petals$/i;
export const DIANA_CHATTAR_GROUND_PATTERN = /Asphalt|Lawn|Grass|Walkway|Dropoff/i;
export const MAIN_GATE_SIGN_DECAL_PATTERN = /^(Center_SignFront|Center_PlaquePhoto)$/i;
export const MAIN_GATE_SIGN_Z_OFFSET = 0.015;
export const MAIN_GATE_SIGN_EMISSIVE_DAY = 0.22;
export const MAIN_GATE_PLASTER_MATERIAL_PATTERN = /^Gate_WeatheredPlaster$/i;
export const MAIN_GATE_PLASTER_MIN_ROUGHNESS = 0.88;
export const MAIN_GATE_PLASTER_MAX_ENV_INTENSITY = 0.25;
export const MAIN_GATE_WINDOW_GLASS_PATTERN = /^Center_WinGlass_/i;
export const MAIN_GATE_WINDOW_GRILLE_PATTERN = /^Center_WinGrille/i;
export const MAIN_GATE_WINDOW_GLASS_Z_OFFSET = 0.022;
export const MAIN_GATE_WINDOW_GRILLE_Z_OFFSET = 0.018;
export const DECORATIVE_SHADOW_SKIP_PATTERN =
  /Hedge|Bush|Shrub|Foliage|Frond|Petal|Leaf|Leaves|Grass|Lawn|Bollard|Bench|Post|Rail|Insulator|Curb|SignReveal|Flower|Blossom/i;

export const DIANA_CHATTAR_LAWN_OFFSET_Y = -0.04;
export const DIANA_CHATTAR_PRELOAD_DIST = 95;
export const DEFAULT_RETRY_COOLDOWN_SEC = 3.0;

export const CORRIDOR_GLB_PLACEMENTS = Object.freeze({
  mainGate: Object.freeze({
    x: MAIN_GATE_CONFIG.position.x,
    y: MAIN_GATE_CONFIG.position.y,
    z: MAIN_GATE_CONFIG.position.z,
    yaw: MAIN_GATE_CONFIG.yaw,
  }),
  mainGateSurroundings: Object.freeze({
    x: MAIN_GATE_CONFIG.position.x,
    y: MAIN_GATE_CONFIG.position.y,
    z: MAIN_GATE_CONFIG.position.z,
    yaw: MAIN_GATE_CONFIG.yaw,
  }),
  dianaChattar: Object.freeze({
    x: MURAL_CENTER.x,
    y: 0,
    z: MURAL_CENTER.z,
    yaw: 0,
  }),
});

export const CORRIDOR_PERF_PRESETS = Object.freeze({
  desktop: Object.freeze({
    name: 'desktop',
    textureSize: 512,
    shrubCount: 64,
    hedgeCount: 42,
    grassTuftCount: 96,
    planterCount: 16,
    decalCrosswalkCount: 10,
    decalWeatherCount: 28,
    decalBorderCount: 36,
    decorativeCastShadow: true,
    smallPropCastShadow: true,
    maxGlbShadowDist: 58,
    maxDrawCallOverhead: 10,
  }),
  phone: Object.freeze({
    name: 'phone',
    textureSize: 256,
    shrubCount: 28,
    hedgeCount: 20,
    grassTuftCount: 42,
    planterCount: 8,
    decalCrosswalkCount: 8,
    decalWeatherCount: 12,
    decalBorderCount: 16,
    decorativeCastShadow: false,
    smallPropCastShadow: false,
    maxGlbShadowDist: 36,
    maxDrawCallOverhead: 10,
  }),
});

const MATERIAL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
];

export function resolveCorridorPreset(touch = false, perfPreset = null) {
  if (perfPreset && Object.hasOwn(CORRIDOR_PERF_PRESETS, perfPreset)) {
    return CORRIDOR_PERF_PRESETS[perfPreset];
  }
  return touch ? CORRIDOR_PERF_PRESETS.phone : CORRIDOR_PERF_PRESETS.desktop;
}

export function resolveCorridorAssetUrl(relativePath, baseURL) {
  if (/^(?:[a-z]+:|\/\/)/i.test(relativePath)) return relativePath;
  const envBase =
    baseURL ??
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : './');
  const normalizedBase = envBase.replace(/\/?$/, '/');
  if (normalizedBase !== './' && relativePath.startsWith(normalizedBase)) return relativePath;
  return `${normalizedBase}${relativePath.replace(/^(?:\.\/|\/+)/, '')}`;
}

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function worldToGateLocal(wx, wz) {
  const dx = wx - MAIN_GATE_CONFIG.position.x;
  const dz = wz - MAIN_GATE_CONFIG.position.z;
  const c = Math.cos(MAIN_GATE_CONFIG.yaw);
  const s = Math.sin(MAIN_GATE_CONFIG.yaw);
  return [dx * c - dz * s, dx * s + dz * c];
}

function gateLocalToWorld(lx, lz) {
  const c = Math.cos(MAIN_GATE_CONFIG.yaw);
  const s = Math.sin(MAIN_GATE_CONFIG.yaw);
  return [
    MAIN_GATE_CONFIG.position.x + lx * c + lz * s,
    MAIN_GATE_CONFIG.position.z - lx * s + lz * c,
  ];
}

function disposeObjectTree(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        for (const key of MATERIAL_TEX_KEYS) {
          if (mat[key]?.dispose) textures.add(mat[key]);
        }
      }
    }
  });
  for (const tex of textures) {
    tex.dispose?.();
    tex.image?.close?.();
  }
  for (const mat of materials) mat.dispose?.();
  for (const geo of geometries) geo.dispose?.();
  root.removeFromParent?.();
  root.clear?.();
}

function tuneStandardMaterialPbr(mat) {
  if (!mat?.isMeshStandardMaterial) return;
  if (mat.metalness > 0.45 || mat.roughness < 0.28) {
    mat.envMapIntensity = Math.min(0.85, Math.max(mat.envMapIntensity ?? 0.55, 0.55));
  } else {
    mat.envMapIntensity = Math.min(0.42, Math.max(mat.envMapIntensity ?? 0.28, 0.25));
  }
  if (mat.emissiveIntensity > 1.2) mat.emissiveIntensity = 0.85;
}

/**
 * Applies Step 7 + donor parity visibility, offset, shadow-budget, and PBR rules
 * to a loaded BongoBoltu corridor GLB scene root.
 */
export function applyGlbPolishRules(kind, sceneRoot, preset = CORRIDOR_PERF_PRESETS.desktop) {
  const sprayableMeshes = [];
  let hiddenCount = 0;
  let shadowDisabledCount = 0;
  let meshCount = 0;
  const hidePattern =
    kind === 'diana-chattar' ? DIANA_CHATTAR_HIDE_PATTERN : /^COL_/i;
  const groundPattern =
    kind === 'main-gate-surroundings'
      ? MAIN_GATE_SURROUNDINGS_GROUND_PATTERN
      : kind === 'diana-chattar'
        ? DIANA_CHATTAR_GROUND_PATTERN
        : null;

  const tmpBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();
  sceneRoot.updateMatrixWorld?.(true);

  sceneRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    meshCount++;
    if (hidePattern.test(obj.name)) {
      obj.visible = false;
      obj.castShadow = false;
      obj.receiveShadow = false;
      hiddenCount++;
      return;
    }

    if (kind === 'diana-chattar' && obj.name === 'Diana_Island1_Lawn' && !obj.userData._dianaLawnOffsetApplied) {
      obj.position.y += DIANA_CHATTAR_LAWN_OFFSET_Y;
      obj.userData._dianaLawnOffsetApplied = true;
    }

    const isGateSignDecal = kind === 'main-gate' && MAIN_GATE_SIGN_DECAL_PATTERN.test(obj.name);
    if (isGateSignDecal && !obj.userData._gateSignOffsetApplied) {
      // Clear backing plates on 16-bit/distant depth buffers while staying inside Center_SignRoof overhang.
      obj.position.z += MAIN_GATE_SIGN_Z_OFFSET;
      obj.userData._gateSignOffsetApplied = true;
    }

    const isGateWindowGlass = kind === 'main-gate' && MAIN_GATE_WINDOW_GLASS_PATTERN.test(obj.name);
    const isGateWindowGrille = kind === 'main-gate' && MAIN_GATE_WINDOW_GRILLE_PATTERN.test(obj.name);
    if ((isGateWindowGlass || isGateWindowGrille) && !obj.userData._gateWindowOffsetApplied) {
      // Pull glass/grilles off the booth/frame plane so the left grated pane stops z-fighting.
      const outward = obj.position.z >= 0 ? 1 : -1;
      obj.position.z += outward * (isGateWindowGlass ? MAIN_GATE_WINDOW_GLASS_Z_OFFSET : MAIN_GATE_WINDOW_GRILLE_Z_OFFSET);
      obj.userData._gateWindowOffsetApplied = true;
    }

    let castShadow = true;
    const isGround = Boolean(groundPattern && groundPattern.test(obj.name));
    if (isGround) {
      castShadow = false;
      sprayableMeshes.push(obj);
    } else if (isGateSignDecal || isGateWindowGlass || isGateWindowGrille) {
      castShadow = false;
    } else if (kind === 'diana-chattar') {
      if (obj.geometry?.computeBoundingBox) {
        tmpBox.setFromObject(obj);
        if (!tmpBox.isEmpty()) {
          tmpBox.getCenter(tmpCenter);
          if (Math.hypot(tmpCenter.x - 16, tmpCenter.z) > preset.maxGlbShadowDist) {
            castShadow = false;
          }
        }
      }
    }

    const shadowTag = `${obj.name || ''} ${(!Array.isArray(obj.material) && obj.material?.name) || ''}`;
    if (castShadow && kind === 'main-gate' && GATE_DECORATIVE_SHADOW_SKIP.test(shadowTag)) {
      castShadow = false;
    }
    if (castShadow && kind === 'main-gate-surroundings' && SURROUNDINGS_SHADOW_SKIP.test(shadowTag)) {
      castShadow = false;
    }
    if (castShadow && kind === 'diana-chattar' && DIANA_SHADOW_SKIP.test(shadowTag)) {
      castShadow = false;
    }
    if (castShadow && !preset.decorativeCastShadow && DECORATIVE_SHADOW_SKIP_PATTERN.test(shadowTag)) {
      castShadow = false;
    }

    obj.castShadow = castShadow;
    obj.receiveShadow = !isGateWindowGlass;
    if (!castShadow) shadowDisabledCount++;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      tuneStandardMaterialPbr(mat);
      if (isGround && (kind === 'main-gate-surroundings' || kind === 'diana-chattar')) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -1;
      }
      if (isGateSignDecal) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -2;
        mat.polygonOffsetUnits = -2;
        if (mat.isMeshStandardMaterial && mat.map) {
          if (!mat.emissiveMap) {
            mat.emissiveMap = mat.map;
            mat.needsUpdate = true;
          }
          if (mat.emissive?.setHex) mat.emissive.setHex(0xffffff);
          else mat.emissive = new THREE.Color(0xffffff);
          mat.emissiveIntensity = MAIN_GATE_SIGN_EMISSIVE_DAY;
        }
      }
      if (isGateWindowGlass && mat.isMeshStandardMaterial) {
        mat.side = THREE.FrontSide;
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = -1;
        mat.polygonOffsetUnits = -2;
        mat.depthWrite = true;
        mat.needsUpdate = true;
      }
      if (kind === 'main-gate-surroundings' && mat.isMeshStandardMaterial && !mat.map && mat.normalMap && /^Env_(TreeBark|WallTrim|PalmTrunk)$/i.test(mat.name || '')) {
        // Merge bark/trim/trunk solid buckets cleanly (normal maps are sub-pixel past 10m).
        mat.normalMap.dispose?.();
        mat.normalMap = null;
        mat.needsUpdate = true;
      }
      if (kind === 'main-gate' && mat.isMeshStandardMaterial && MAIN_GATE_PLASTER_MATERIAL_PATTERN.test(mat.name || '')) {
        // Keep matte plaster roughness >= 0.88 without scaling down a calibrated roughnessMap,
        // and warm plaster slightly toward the cream ivory shown in 2025 photo ref 23_nayadiganta_2025.jpg.
        if (mat.roughnessMap) {
          mat.roughness = 1.0;
        } else if ((mat.roughness ?? 0) < MAIN_GATE_PLASTER_MIN_ROUGHNESS) {
          mat.roughness = MAIN_GATE_PLASTER_MIN_ROUGHNESS;
        }
        mat.color?.setHex?.(0xfff6e3);
        mat.envMapIntensity = Math.min(mat.envMapIntensity ?? MAIN_GATE_PLASTER_MAX_ENV_INTENSITY, MAIN_GATE_PLASTER_MAX_ENV_INTENSITY);
        mat.needsUpdate = true;
      }
    }

    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
  });

  return { sprayableMeshes, hiddenCount, shadowDisabledCount, meshCount };
}

function makeCanvas(width, height) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

/**
 * Generates shared procedural PBR micro-detail and decal CanvasTextures sized
 * strictly to `preset.textureSize` (256 phone, 512 desktop). Returns null in headless Node.
 */
export function createCorridorTextures(preset = CORRIDOR_PERF_PRESETS.desktop) {
  const size = preset.textureSize;
  const rng = createRng(7072026 + size);
  const created = [];

  const finalize = (canvas, { srgb = false, repeat = [1, 1], clamp = false } = {}) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.anisotropy = size <= 256 ? 2 : 4;
    tex.needsUpdate = true;
    created.push(tex);
    return tex;
  };

  const asphaltSurf = makeCanvas(size, size);
  if (!asphaltSurf) return null;
  {
    const { canvas, ctx } = asphaltSurf;
    ctx.fillStyle = '#cfcfcf';
    ctx.fillRect(0, 0, size, size);
    const specks = Math.round(size * 6);
    for (let i = 0; i < specks; i++) {
      const v = Math.floor(175 + rng() * 68);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      const s = 1 + Math.floor(rng() * 2);
      ctx.fillRect(rng() * size, rng() * size, s, s);
    }
    // Subtle worn lane polish bands
    ctx.fillStyle = 'rgba(135,135,135,0.22)';
    ctx.fillRect(size * 0.22, 0, size * 0.14, size);
    ctx.fillRect(size * 0.64, 0, size * 0.14, size);
  }
  const asphaltRoughness = finalize(asphaltSurf.canvas, { repeat: [6, 6] });

  const paverSurf = makeCanvas(size, size);
  if (!paverSurf) {
    created.forEach((t) => { t.dispose(); t.image?.close?.(); });
    return null;
  }
  {
    const { canvas, ctx } = paverSurf;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);
    const step = Math.max(16, Math.floor(size / 8));
    ctx.strokeStyle = 'rgba(40,40,40,0.45)';
    ctx.lineWidth = Math.max(1, Math.floor(size / 128));
    for (let y = 0; y < size; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
      const offset = ((y / step) % 2) * (step * 0.5);
      for (let x = offset; x < size; x += step) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + step); ctx.stroke();
        const shade = Math.floor(118 + rng() * 34);
        ctx.fillStyle = `rgba(${shade},${shade},${shade},0.35)`;
        ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
      }
    }
  }
  const paverBump = finalize(paverSurf.canvas, { repeat: [3, 3] });

  const stripeH = Math.max(64, size >> 1);
  const stripeSurf = makeCanvas(size, stripeH);
  if (!stripeSurf) {
    created.forEach((t) => { t.dispose(); t.image?.close?.(); });
    return null;
  }
  {
    const { canvas, ctx } = stripeSurf;
    ctx.clearRect(0, 0, size, stripeH);
    ctx.fillStyle = 'rgba(242, 238, 224, 0.88)';
    ctx.fillRect(0, stripeH * 0.08, size, stripeH * 0.84);
    // Deterministic tire scuff wear breaking up sterile flat paint
    ctx.globalCompositeOperation = 'destination-out';
    const scuffs = Math.round(size * 0.7);
    for (let i = 0; i < scuffs; i++) {
      ctx.fillStyle = `rgba(0,0,0,${(0.12 + rng() * 0.35).toFixed(2)})`;
      const x = rng() * size;
      const y = rng() * stripeH;
      ctx.fillRect(x, y, 4 + rng() * 14, 2 + rng() * 5);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  const decalStripe = finalize(stripeSurf.canvas, { srgb: true, clamp: true });

  const weatherSurf = makeCanvas(size, size);
  if (!weatherSurf) {
    created.forEach((t) => { t.dispose(); t.image?.close?.(); });
    return null;
  }
  {
    const { canvas, ctx } = weatherSurf;
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);
    const grad = ctx.createRadialGradient(half, half, size * 0.06, half, half, half * 0.92);
    grad.addColorStop(0.0, 'rgba(72, 66, 56, 0.38)');
    grad.addColorStop(0.55, 'rgba(84, 78, 66, 0.20)');
    grad.addColorStop(1.0, 'rgba(84, 78, 66, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const decalWeather = finalize(weatherSurf.canvas, { srgb: true, clamp: true });

  return {
    textureSize: size,
    asphaltRoughness,
    paverBump,
    decalStripe,
    decalWeather,
    dispose() {
      for (const tex of created) {
        tex.dispose?.();
        tex.image?.close?.();
      }
      created.length = 0;
    },
  };
}

function pointClearOfMapFeatures(x, z, mapData, queries, padM = 1.4) {
  if (queries?.onRoad?.(x, z)) return false;
  if (queries?.discClear && !queries.discClear(x, z, Math.max(0.45, padM * 0.5))) return false;

  for (const road of mapData?.roads ?? []) {
    const isFoot = /^(path|footway|cycleway|pedestrian|steps|track)$/.test(road.kind ?? '');
    const req = (road.width ?? (isFoot ? 2.4 : 6.0)) * 0.5 + (isFoot ? 0.8 : padM);
    for (const path of road.paths ?? []) {
      for (let i = 1; i < path.length; i++) {
        if (pointToSegmentDistance([x, z], path[i - 1], path[i]) < req) return false;
      }
    }
    if (pointInMultiPolygon([x, z], road.polygons ?? [])) return false;
  }
  for (const building of mapData?.buildings ?? []) {
    if (pointInMultiPolygon([x, z], building.polygons ?? [])) return false;
  }
  for (const water of mapData?.water ?? []) {
    if (pointInMultiPolygon([x, z], water.polygons ?? [])) return false;
  }
  return true;
}

export function isCorridorPointClear(x, z, mapData = null, queries = null, padM = 1.4) {
  // Preserve Main Gate exterior spawn, bus parking, and open right vehicular arch
  if (Math.hypot(x - MAIN_GATE_CONFIG.exteriorSpawn.x, z - MAIN_GATE_CONFIG.exteriorSpawn.z) < 5.5) {
    return false;
  }
  if (Math.hypot(x - MAIN_GATE_CONFIG.busParking.x, z - MAIN_GATE_CONFIG.busParking.z) < 7.5) {
    return false;
  }
  const [lx, lz] = worldToGateLocal(x, z);
  // Gate piers, plinths, and flanking front sidewalks
  if (Math.abs(lx) < 16.5 + padM && Math.abs(lz) < 6.8 + padM) return false;
  // Exterior Highway N704 flared asphalt plaza apron
  if (lz >= 0 && lz <= 31.0 && Math.abs(lx) < 15.0 + lz * 0.58 + padM) return false;
  // Interior flared asphalt road plaza, alpona mandala circle, curbs, and both sidewalks
  if (lz <= 2.0 && lz >= -29.0) {
    const flaredHalfW = 15.0 + Math.max(0, -lz) * 0.28 + padM;
    if (Math.abs(lx) < flaredHalfW) return false;
  }
  // Keep Main Gate -> Diana Chattar central paved corridor & verges clear all the way to the mural apron
  if (lz < -29.0 && lz > -48.0) {
    const corridorHalfW = 14.5 + padM;
    if (Math.abs(lx - 4.0) < corridorHalfW) return false;
  }
  // Explicit exclusion over the relocated Alpona Mandala plaza circle inside the gate (-0.8, -19.8)
  if (Math.hypot(lx + 0.8, lz + 19.8) < 7.5 + padM) return false;

  // Preserve mural demolition footprint, tool table, and Beco excavator start zone
  if (Math.hypot(x - MURAL_CENTER.x, z - MURAL_CENTER.z) < 11.5) return false;
  if (Math.hypot(x - EXCAVATOR_START_POS.x, z - EXCAVATOR_START_POS.z) < 7.0) return false;
  if (Math.hypot(x - TOOL_TABLE_POS.x, z - TOOL_TABLE_POS.z) < 3.8) return false;
  // Keep boxy procedural corridor hedges/planters/shrubs completely off both Diana Chattar polygons & S-curve road apron (z: -87.8..-40.3).
  if (x >= 242 && x <= 286.5 && z >= -88.5 && z <= -38) return false;
  for (const green of mapData?.greens ?? []) {
    if (DIANA_GREEN_IDS.has(String(green?.id ?? '')) && pointInMultiPolygon([x, z], green.polygons ?? [])) {
      return false;
    }
  }

  return pointClearOfMapFeatures(x, z, mapData, queries, padM);
}

/**
 * Deterministic greenery placements along the Main Gate -> Diana Chattar corridor,
 * strictly respecting road lanes, bus parking, spawn, open gate arch, and mural footprint.
 */
export function planCorridorGreenery(
  mapData = null,
  queries = null,
  preset = CORRIDOR_PERF_PRESETS.desktop
) {
  const rng = createRng(20261225);
  const placed = [];

  const canPlace = (x, z, minSpacing) => {
    if (!isCorridorPointClear(x, z, mapData, queries, 1.4)) return false;
    for (const p of placed) {
      if (Math.hypot(p.x - x, p.z - z) < minSpacing) return false;
    }
    return true;
  };

  const sampleCorridorBand = (count, { lateralMin, lateralMax, scaleMin, scaleMax, minSpacing, kind }) => {
    const out = [];
    const maxAttempts = Math.max(120, count * 28);
    const gx = MAIN_GATE_CONFIG.position.x;
    const gz = MAIN_GATE_CONFIG.position.z;
    const mx = MURAL_CENTER.x;
    const mz = MURAL_CENTER.z;
    const dx = mx - gx;
    const dz = mz - gz;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;

    for (let attempt = 0; attempt < maxAttempts && out.length < count; attempt++) {
      const t = 0.06 + rng() * 0.92;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = lateralMin + rng() * (lateralMax - lateralMin);
      const x = gx + dx * t + nx * side * lat;
      const z = gz + dz * t + nz * side * lat;
      if (!canPlace(x, z, minSpacing)) continue;
      const item = {
        kind,
        x,
        z,
        yaw: rng() * Math.PI * 2,
        scale: scaleMin + rng() * (scaleMax - scaleMin),
      };
      placed.push(item);
      out.push(item);
    }
    return out;
  };

  // Place larger focal elements first so grass tufts/shrubs never crowd out planters.
  const planters = sampleCorridorBand(preset.planterCount, {
    lateralMin: 6.0,
    lateralMax: 16.0,
    scaleMin: 0.95,
    scaleMax: 1.08,
    minSpacing: 3.4,
    kind: 'planter',
  });
  const hedges = sampleCorridorBand(preset.hedgeCount, {
    lateralMin: 6.0,
    lateralMax: 20.5,
    scaleMin: 0.9,
    scaleMax: 1.35,
    minSpacing: 1.85,
    kind: 'hedge',
  });
  const shrubs = sampleCorridorBand(preset.shrubCount, {
    lateralMin: 5.2,
    lateralMax: 23.0,
    scaleMin: 0.78,
    scaleMax: 1.24,
    minSpacing: 1.4,
    kind: 'shrub',
  });
  const grassTufts = sampleCorridorBand(preset.grassTuftCount, {
    lateralMin: 4.8,
    lateralMax: 24.0,
    scaleMin: 0.7,
    scaleMax: 1.45,
    minSpacing: 0.9,
    kind: 'grass',
  });

  return { shrubs, hedges, grassTufts, planters };
}

/**
 * Deterministic ground & plaza decal placements (crosswalks near Main Gate,
 * apron/curb weathering patches, and Diana Chattar border accents).
 */
export function planCorridorDecals(preset = CORRIDOR_PERF_PRESETS.desktop) {
  const rng = createRng(912345);
  const crosswalks = [];
  // Satellite-aligned highway zebra crossing on the campus-side lane north of Main Gate (~29, 36).
  // Misplaced forecourt crosswalk (lz=+11.4) removed per MEASUREMENTS.md item #9.
  const stripeCount = Math.min(7, Math.max(4, preset.decalCrosswalkCount));
  const stripeSpacing = 0.85;
  for (let i = 0; i < stripeCount; i++) {
    const lz = 34.4 + i * stripeSpacing;
    if (lz > 43.4) break;
    const [wx, wz] = gateLocalToWorld(29.0, lz);
    crosswalks.push({ x: wx, y: 0.062, z: wz, yaw: MAIN_GATE_CONFIG.yaw + Math.PI / 2, sx: 0.44, sz: 3.4 });
  }
  const finalCrosswalks = crosswalks.slice(0, preset.decalCrosswalkCount);

  const weatherPatches = [];
  for (let i = 0; i < preset.decalWeatherCount; i++) {
    const nearGate = i < preset.decalWeatherCount * 0.5;
    const base = nearGate ? MAIN_GATE_CONFIG.position : MURAL_CENTER;
    const angle = rng() * Math.PI * 2;
    const radius = nearGate ? 6.5 + rng() * 14.0 : 8.5 + rng() * 16.0;
    const x = base.x + Math.cos(angle) * radius;
    const z = base.z + Math.sin(angle) * radius;
    weatherPatches.push({
      x,
      y: 0.053,
      z,
      yaw: rng() * Math.PI * 2,
      sx: 1.5 + rng() * 2.2,
      sz: 1.2 + rng() * 2.0,
    });
  }

  const borders = [];
  const gx = MAIN_GATE_CONFIG.position.x;
  const gz = MAIN_GATE_CONFIG.position.z;
  const mx = MURAL_CENTER.x;
  const mz = MURAL_CENTER.z;
  const dx = mx - gx;
  const dz = mz - gz;
  const len = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(dx, dz);
  const nx = -dz / len;
  const nz = dx / len;
  const pairs = Math.max(1, Math.floor(preset.decalBorderCount / 2));
  for (let i = 0; i < pairs; i++) {
    const t = 0.16 + (i / Math.max(1, pairs - 1)) * 0.68;
    for (const side of [-1, 1]) {
      const off = 4.65 * side;
      borders.push({
        x: gx + dx * t + nx * off,
        y: 0.055,
        z: gz + dz * t + nz * off,
        yaw,
        sx: 0.28,
        sz: 1.45,
      });
    }
  }
  const finalBorders = borders.slice(0, preset.decalBorderCount);

  return { crosswalks: finalCrosswalks, weatherPatches, borders: finalBorders };
}

function buildShrubGeo() {
  const parts = [];
  const add = (geo, hex) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    if (nonIdx !== geo) geo.dispose();
    const pos = nonIdx.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(hex);
    for (let i = 0; i < pos.count; i++) {
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    nonIdx.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(nonIdx);
  };
  add(new THREE.DodecahedronGeometry(0.46, 0).scale(1.15, 0.78, 1.1).translate(0, 0.34, 0), 0x2a5a2f);
  add(new THREE.DodecahedronGeometry(0.32, 0).scale(1.1, 0.72, 1.0).translate(0.28, 0.24, 0.16), 0x3f7539);
  add(new THREE.OctahedronGeometry(0.08, 0).translate(0.14, 0.64, 0.14), 0xd93829);
  add(new THREE.OctahedronGeometry(0.07, 0).translate(-0.18, 0.58, -0.08), 0xebb636);
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildHedgeGeo() {
  const geo = new THREE.BoxGeometry(1.7, 0.72, 0.62);
  geo.translate(0, 0.36, 0);
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const cBot = new THREE.Color(0x1b4220);
  const cTop = new THREE.Color(0x366d32);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, pos.getY(i) / 0.72));
    tmp.copy(cBot).lerp(cTop, t);
    col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

function buildGrassTuftGeo() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const plane = new THREE.PlaneGeometry(0.46, 0.32);
    plane.translate(0, 0.16, 0);
    plane.rotateY((i / 3) * Math.PI);
    const nonIdx = plane.index ? plane.toNonIndexed() : plane;
    if (nonIdx !== plane) plane.dispose();
    const pos = nonIdx.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(i === 1 ? 0x558c42 : 0x3f7333);
    for (let k = 0; k < pos.count; k++) {
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    nonIdx.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(nonIdx);
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function buildPlanterGeo() {
  const parts = [];
  const add = (geo, hex) => {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    if (nonIdx !== geo) geo.dispose();
    const pos = nonIdx.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(hex);
    for (let i = 0; i < pos.count; i++) {
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    nonIdx.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(nonIdx);
  };
  add(new THREE.BoxGeometry(0.76, 0.44, 0.76).translate(0, 0.22, 0), 0x9c4b36);
  add(new THREE.BoxGeometry(0.84, 0.08, 0.84).translate(0, 0.46, 0), 0xcbc3b2);
  add(new THREE.BoxGeometry(0.68, 0.05, 0.68).translate(0, 0.47, 0), 0x3c2c20);
  add(new THREE.DodecahedronGeometry(0.32, 0).scale(1.0, 0.9, 1.0).translate(0, 0.68, 0), 0x2f6934);
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

function makeInstancedBatch(name, geometry, material, items, { castShadow, receiveShadow = true, useUnitPlaneScale = false } = {}) {
  if (!items.length) {
    geometry.dispose();
    return null;
  }
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.name = name;
  mesh.castShadow = Boolean(castShadow);
  mesh.receiveShadow = Boolean(receiveShadow);
  mesh.matrixAutoUpdate = false;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y ?? 0, it.z);
    dummy.rotation.set(0, it.yaw ?? 0, 0);
    if (useUnitPlaneScale) {
      dummy.scale.set(it.sx ?? 1, 1, it.sz ?? 1);
    } else {
      const s = it.scale ?? 1;
      dummy.scale.set(s, s, s);
    }
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingBox();
  mesh.computeBoundingSphere();
  mesh.updateMatrix();
  return mesh;
}

/**
 * Step 7 coordinator:
 *  - PBR material coherence & lazy procedural canvas micro-detail textures
 *  - Mobile-budgeted instanced greenery & polygon-offset ground/plaza decals
 *  - Non-blocking single-flight adoption of BongoBoltu Main Gate + Surroundings
 *    and Diana Chattar GLBs with seamless procedural fallback & full disposal
 */
export function createCorridorPolish({
  scene = null,
  world = null,
  mapData = null,
  queries = null,
  touch = false,
  perfPreset = null,
  baseURL,
  gltfLoader = null,
  loadGlb = null,
  onStatusChange = null,
  onSprayableChange = null,
  retryCooldownSec = DEFAULT_RETRY_COOLDOWN_SEC,
} = {}) {
  const preset = resolveCorridorPreset(touch, perfPreset);
  const rootGroup = new THREE.Group();
  rootGroup.name = 'corridor-step7-polish';

  const greeneryGroup = new THREE.Group();
  greeneryGroup.name = 'corridor-greenery';
  const decalsGroup = new THREE.Group();
  decalsGroup.name = 'corridor-decals';
  const glbMainGateGroup = new THREE.Group();
  glbMainGateGroup.name = 'corridor-main-gate-glb-pack';
  const glbDianaGroup = new THREE.Group();
  glbDianaGroup.name = 'corridor-diana-chattar-glb';
  const staticMuralGroup = new THREE.Group();
  staticMuralGroup.name = 'corridor-static-mural-shell';

  rootGroup.add(greeneryGroup, decalsGroup, glbMainGateGroup, glbDianaGroup, staticMuralGroup);
  scene?.add?.(rootGroup);

  const ownedGeometries = new Set();
  const ownedMaterials = new Set();
  const ownedInstanced = [];
  const materialBackups = new Map();
  const registeredSprayables = new Set();
  const textures = createCorridorTextures(preset);

  // PBR surface polish across campus corridor materials (preserving any CC0 maps already bound)
  const applyMaterialPolish = () => {
    const mats = world?.materials;
    if (!mats) return;
    const tune = (key, overrides) => {
      const m = mats[key];
      if (!m?.isMeshStandardMaterial) return;
      if (!materialBackups.has(m)) {
        materialBackups.set(m, {
          roughness: m.roughness,
          metalness: m.metalness,
          envMapIntensity: m.envMapIntensity,
          roughnessMap: m.roughnessMap ?? null,
          bumpMap: m.bumpMap ?? null,
          bumpScale: m.bumpScale ?? 1,
        });
      }
      if (overrides.roughness !== undefined && !m.roughnessMap) m.roughness = overrides.roughness;
      if (overrides.metalness !== undefined && !m.metalnessMap) m.metalness = overrides.metalness;
      if (overrides.envMapIntensity !== undefined) m.envMapIntensity = overrides.envMapIntensity;
      if (overrides.roughnessMap && !m.roughnessMap) {
        m.roughnessMap = overrides.roughnessMap;
        m.roughness = 1.0;
      }
      if (overrides.bumpMap && !m.bumpMap) {
        m.bumpMap = overrides.bumpMap;
        m.bumpScale = overrides.bumpScale ?? 0.018;
      }
      m.needsUpdate = true;
    };

    tune('asphalt', { roughness: 0.80, envMapIntensity: 0.26, roughnessMap: textures?.asphaltRoughness });
    tune('paths', { roughness: 0.88, envMapIntensity: 0.30, bumpMap: textures?.paverBump, bumpScale: 0.016 });
    tune('edges', { roughness: 0.88, envMapIntensity: 0.28, bumpMap: textures?.paverBump, bumpScale: 0.014 });
    tune('pavement', { roughness: 0.86, envMapIntensity: 0.30 });
    tune('ground', { roughness: 0.95, envMapIntensity: 0.24 });
    tune('grass', { roughness: 0.94, envMapIntensity: 0.25 });
    tune('garden', { roughness: 0.93, envMapIntensity: 0.26 });
    tune('building', { roughness: 0.84, envMapIntensity: 0.36 });
    tune('brick', { roughness: 0.86, envMapIntensity: 0.34 });
  };
  applyMaterialPolish();

  // Shared foliage material (1 material across 4 instanced greenery batches)
  const foliagePlan = planCorridorGreenery(mapData, queries, preset);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.26,
    side: THREE.DoubleSide,
  });
  ownedMaterials.add(foliageMat);

  const trackBatch = (mesh) => {
    if (!mesh) return;
    ownedInstanced.push(mesh);
    ownedGeometries.add(mesh.geometry);
  };

  const shrubGeo = buildShrubGeo();
  const shrubBatch = makeInstancedBatch('corridor-shrubs', shrubGeo, foliageMat, foliagePlan.shrubs, {
    castShadow: preset.decorativeCastShadow,
    receiveShadow: true,
  });
  if (shrubBatch) { greeneryGroup.add(shrubBatch); trackBatch(shrubBatch); }

  const hedgeGeo = buildHedgeGeo();
  const hedgeBatch = makeInstancedBatch('corridor-hedges', hedgeGeo, foliageMat, foliagePlan.hedges, {
    castShadow: preset.decorativeCastShadow,
    receiveShadow: true,
  });
  if (hedgeBatch) { greeneryGroup.add(hedgeBatch); trackBatch(hedgeBatch); }

  const grassGeo = buildGrassTuftGeo();
  const grassBatch = makeInstancedBatch('corridor-grass-tufts', grassGeo, foliageMat, foliagePlan.grassTufts, {
    castShadow: false,
    receiveShadow: true,
  });
  if (grassBatch) { greeneryGroup.add(grassBatch); trackBatch(grassBatch); }

  const planterGeo = buildPlanterGeo();
  const planterBatch = makeInstancedBatch('corridor-plaza-planters', planterGeo, foliageMat, foliagePlan.planters, {
    castShadow: preset.smallPropCastShadow,
    receiveShadow: true,
  });
  if (planterBatch) { greeneryGroup.add(planterBatch); trackBatch(planterBatch); }

  // Ground & plaza decals (polygonOffset + depthWrite:false + castShadow:false)
  const decalPlan = planCorridorDecals(preset);
  const unitPlaneGeo = () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  const crosswalkMat = new THREE.MeshStandardMaterial({
    color: 0xf4f0e4,
    map: textures?.decalStripe ?? null,
    transparent: Boolean(textures?.decalStripe),
    opacity: textures?.decalStripe ? 0.92 : 0.78,
    roughness: 0.88,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const weatherMat = new THREE.MeshStandardMaterial({
    color: textures?.decalWeather ? 0xffffff : 0x575046,
    map: textures?.decalWeather ?? null,
    transparent: true,
    opacity: textures?.decalWeather ? 0.72 : 0.16,
    roughness: 0.96,
    metalness: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const borderMat = new THREE.MeshStandardMaterial({
    color: 0xc9b99c,
    roughness: 0.88,
    metalness: 0.0,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  ownedMaterials.add(crosswalkMat);
  ownedMaterials.add(weatherMat);
  ownedMaterials.add(borderMat);

  const crosswalkBatch = makeInstancedBatch('corridor-decals-crosswalk', unitPlaneGeo(), crosswalkMat, decalPlan.crosswalks, {
    castShadow: false,
    receiveShadow: true,
    useUnitPlaneScale: true,
  });
  if (crosswalkBatch) { decalsGroup.add(crosswalkBatch); trackBatch(crosswalkBatch); }

  const weatherBatch = makeInstancedBatch('corridor-decals-weathering', unitPlaneGeo(), weatherMat, decalPlan.weatherPatches, {
    castShadow: false,
    receiveShadow: true,
    useUnitPlaneScale: true,
  });
  if (weatherBatch) { decalsGroup.add(weatherBatch); trackBatch(weatherBatch); }
  // corridor-decals-borders removed in Phase 3b (synthetic parallel strips replaced by satellite-matched streetscape).

  const drawCallOverhead = ownedInstanced.length;

  // Async GLB loading state
  let disposed = false;
  let elapsedTime = 0;
  let sharedLoader = gltfLoader;
  let mainGateStatus = 'idle'; // 'idle' | 'loading' | 'loaded' | 'failed'
  let mainGatePromise = null;
  let mainGateFailedAt = -Infinity;
  let mainGateRoot = null;
  let mainGateSurroundingsRoot = null;

  let dianaStatus = 'idle';
  let dianaPromise = null;
  let dianaFailedAt = -Infinity;
  let dianaRoot = null;
  let staticMuralStatus = 'idle';
  let staticMuralPromise = null;
  let staticMuralRoot = null;
  let staticMuralTex = null;
  const dianaMicroMeshes = [];
  const staticMuralMicroMeshes = [];
  const nightGlowMaterials = [];
  const signBacklightMaterials = [];

  const fetchGlb = async (relativePath) => {
    const url = resolveCorridorAssetUrl(relativePath, baseURL);
    if (typeof loadGlb === 'function') {
      return await loadGlb(relativePath, url);
    }
    sharedLoader ??= new GLTFLoader();
    return await sharedLoader.loadAsync(url);
  };

  const trackSprayables = (meshes) => {
    if (!meshes?.length) return;
    for (const m of meshes) registeredSprayables.add(m);
    onSprayableChange?.('add', meshes);
  };

  const collectNightGlowMaterials = (root) => {
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (!/LanternGlow|Lamp.*Glow|Floodlight/i.test(obj.name)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat?.isMeshStandardMaterial && !nightGlowMaterials.includes(mat)) {
          nightGlowMaterials.push(mat);
        }
      }
    });
  };

  const collectSignBacklightMaterials = (root) => {
    root.traverse((obj) => {
      if (!obj.isMesh || !MAIN_GATE_SIGN_DECAL_PATTERN.test(obj.name)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat?.isMeshStandardMaterial && mat.emissiveMap && !signBacklightMaterials.includes(mat)) {
          signBacklightMaterials.push(mat);
        }
      }
    });
  };

  const wrapPlacement = (name, sceneRoot, p) => {
    const wrapper = new THREE.Group();
    wrapper.name = name;
    wrapper.position.set(p.x, p.y, p.z);
    wrapper.rotation.y = p.yaw;
    wrapper.add(sceneRoot);
    return wrapper;
  };

  function loadMainGatePack() {
    if (disposed) return Promise.resolve({ status: 'disposed' });
    if (mainGateStatus === 'loaded') return Promise.resolve({ status: 'loaded' });
    if (mainGatePromise) return mainGatePromise;

    mainGateStatus = 'loading';
    onStatusChange?.('main-gate', 'loading');
    mainGatePromise = Promise.allSettled([
      fetchGlb(MAIN_GATE_GLB_RELATIVE_PATH),
      fetchGlb(MAIN_GATE_SURROUNDINGS_GLB_RELATIVE_PATH),
    ])
      .then(([gateRes, surrRes]) => {
        const gateGltf = gateRes.status === 'fulfilled' ? gateRes.value : null;
        const surrGltf = surrRes.status === 'fulfilled' ? surrRes.value : null;

        if (disposed) {
          if (gateGltf?.scene) disposeObjectTree(gateGltf.scene);
          if (surrGltf?.scene) disposeObjectTree(surrGltf.scene);
          return { status: 'disposed' };
        }

        if (!gateGltf?.scene || !surrGltf?.scene) {
          if (gateGltf?.scene) disposeObjectTree(gateGltf.scene);
          if (surrGltf?.scene) disposeObjectTree(surrGltf.scene);
          mainGateStatus = 'failed';
          mainGateFailedAt = elapsedTime;
          world?.mainGate?.setProceduralVisualsVisible?.(true);
          world?.mainGate?.setColliderProfile?.('v4');
          onStatusChange?.('main-gate', 'failed', {
            gateError: gateRes.status === 'rejected' ? gateRes.reason : null,
            surroundingsError: surrRes.status === 'rejected' ? surrRes.reason : null,
          });
          return { status: 'fallback' };
        }

        const gateStats = applyGlbPolishRules('main-gate', gateGltf.scene, preset);
        const surrStats = applyGlbPolishRules('main-gate-surroundings', surrGltf.scene, preset);
        const gateBatch = batchStaticGlb(gateGltf.scene, {
          pruneHidden: true,
          mergeUntexturedSolid: true,
          solidMode: 'coarse',
          prefix: 'main-gate-batch',
        });
        const surrBatch = batchStaticGlb(surrGltf.scene, {
          pruneHidden: true,
          mergeUntexturedSolid: true,
          solidMode: 'coarse',
          sprayableMeshes: surrStats.sprayableMeshes,
          prefix: 'main-gate-surr-batch',
        });

        mainGateRoot = wrapPlacement('main-gate-glb', gateGltf.scene, CORRIDOR_GLB_PLACEMENTS.mainGate);
        mainGateSurroundingsRoot = wrapPlacement(
          'main-gate-surroundings-glb',
          surrGltf.scene,
          CORRIDOR_GLB_PLACEMENTS.mainGateSurroundings
        );
        glbMainGateGroup.add(mainGateRoot, mainGateSurroundingsRoot);

        collectNightGlowMaterials(mainGateRoot);
        collectSignBacklightMaterials(mainGateRoot);
        attachKalima2026(mainGateRoot);
        trackSprayables(surrBatch.sprayableMeshes);
        world?.mainGate?.setProceduralVisualsVisible?.(false);
        world?.mainGate?.setColliderProfile?.('bongo');

        mainGateStatus = 'loaded';
        onStatusChange?.('main-gate', 'loaded', {
          mainGateMeshes: gateBatch.stats.visibleOutputMeshes,
          mainGateRawMeshes: gateStats.meshCount,
          surroundingsMeshes: surrBatch.stats.visibleOutputMeshes,
          surroundingsRawMeshes: surrStats.meshCount,
          sprayableCount: surrBatch.sprayableMeshes.length,
        });
        return { status: 'loaded', gateRoot: mainGateRoot, surroundingsRoot: mainGateSurroundingsRoot };
      })
      .finally(() => {
        mainGatePromise = null;
      });
    return mainGatePromise;
  }

  function loadDianaChattar() {
    if (disposed) return Promise.resolve({ status: 'disposed' });
    if (dianaStatus === 'loaded') return Promise.resolve({ status: 'loaded' });
    if (dianaPromise) return dianaPromise;

    dianaStatus = 'loading';
    onStatusChange?.('diana-chattar', 'loading');
    dianaPromise = Promise.resolve()
      .then(() => fetchGlb(DIANA_CHATTAR_GLB_RELATIVE_PATH))
      .then((gltf) => {
        if (disposed) {
          if (gltf?.scene) disposeObjectTree(gltf.scene);
          return { status: 'disposed' };
        }
        if (!gltf?.scene) {
          dianaStatus = 'failed';
          dianaFailedAt = elapsedTime;
          world?.scenery?.setDianaChattarVisualsSuppressed?.(false);
          onStatusChange?.('diana-chattar', 'failed', null);
          return { status: 'fallback' };
        }

        const stats = applyGlbPolishRules('diana-chattar', gltf.scene, preset);
        const dianaBatch = batchStaticGlb(gltf.scene, {
          pruneHidden: true,
          mergeUntexturedSolid: true,
          solidMode: 'coarse',
          singleSolid: true,
          sprayableMeshes: stats.sprayableMeshes,
          prefix: 'diana-chattar-batch',
        });
        dianaRoot = wrapPlacement('diana-chattar-glb', gltf.scene, CORRIDOR_GLB_PLACEMENTS.dianaChattar);
        dianaMicroMeshes.length = 0;
        dianaRoot.traverse((o) => {
          if (o.isMesh && /^(Diana_Bollards_Body|Diana_Bollards_LanternGlow|Diana_Road_Markings|Diana_Admin_DropoffBay|Diana_StreetLamps_Glow)$/i.test(o.name || '')) {
            dianaMicroMeshes.push(o);
          }
        });
        glbDianaGroup.add(dianaRoot);

        collectNightGlowMaterials(dianaRoot);
        trackSprayables(dianaBatch.sprayableMeshes);
        world?.scenery?.setDianaChattarVisualsSuppressed?.(true);

        dianaStatus = 'loaded';
        onStatusChange?.('diana-chattar', 'loaded', {
          meshCount: dianaBatch.stats.visibleOutputMeshes,
          rawMeshCount: stats.meshCount,
          hiddenCount: stats.hiddenCount,
          sprayableCount: dianaBatch.sprayableMeshes.length,
        });
        return { status: 'loaded', root: dianaRoot };
      })
      .catch((error) => {
        if (disposed) return { status: 'disposed' };
        console.warn('[CorridorPolish] diana-chattar.glb failed to load; keeping fallback.', error);
        dianaStatus = 'failed';
        dianaFailedAt = elapsedTime;
        world?.scenery?.setDianaChattarVisualsSuppressed?.(false);
        onStatusChange?.('diana-chattar', 'failed', error);
        return { status: 'fallback', error };
      })
      .finally(() => {
        dianaPromise = null;
      });
    return dianaPromise;
  }

  /**
   * Load real lightweight mural-structure.glb + 1 intact portrait quad on frame 1
   * with ZERO Rapier WASM and ZERO mural-fractured.glb cost, matching muralMission's
   * exact position/yaw/portrait bounds so the 42m swap is completely invisible.
   */
  function loadStaticMuralShell() {
    if (disposed) return Promise.resolve({ status: 'disposed' });
    if (staticMuralStatus === 'loaded') return Promise.resolve({ status: 'loaded', root: staticMuralRoot });
    if (staticMuralPromise) return staticMuralPromise;

    staticMuralStatus = 'loading';
    const texUrl = resolveCorridorAssetUrl(MURAL_PORTRAIT_RELATIVE_PATH, baseURL);
    const loadTex = () => new Promise((resolve) => {
      if (typeof document === 'undefined') { resolve(null); return; }
      const tl = new THREE.TextureLoader();
      tl.load(texUrl, (t) => resolve(t), undefined, () => resolve(null));
    });

    staticMuralPromise = Promise.all([
      fetchGlb(MURAL_STRUCTURE_GLB_RELATIVE_PATH).catch(() => null),
      loadTex(),
    ])
      .then(([gltf, tex]) => {
        if (disposed) {
          if (gltf?.scene) disposeObjectTree(gltf.scene);
          tex?.dispose?.();
          return { status: 'disposed' };
        }
        if (!gltf?.scene) {
          tex?.dispose?.();
          staticMuralStatus = 'failed';
          return { status: 'failed' };
        }

        const msX = MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW);
        const msZ = MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW);
        gltf.scene.traverse((obj) => {
          if (!obj.isMesh) return;
          if (/^(COL_|Mural_Tile_|Mural_Backing|Rubble_Prefab)/i.test(obj.name)) {
            obj.visible = false;
            obj.castShadow = false;
            obj.receiveShadow = false;
            return;
          }
          obj.castShadow = !/LightBarEmissive|Emissive/i.test(obj.name);
          obj.receiveShadow = true;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m?.isMeshStandardMaterial) {
              m.envMapIntensity = Math.min(0.42, Math.max(m.envMapIntensity ?? 0.28, 0.25));
            }
          }
        });
        batchStaticGlb(gltf.scene, {
          pruneHidden: true,
          mergeUntexturedSolid: true,
          solidMode: 'coarse',
          singleSolid: true,
          prefix: 'static-mural-batch',
        });

        const shell = new THREE.Group();
        shell.name = STATIC_MURAL_SHELL_NAME;
        const structWrap = wrapPlacement('static-mural-structure', gltf.scene, {
          x: msX, y: 0, z: msZ, yaw: MURAL_YAW,
        });
        shell.add(structWrap);

        if (tex) {
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 4;
          staticMuralTex = tex;
        }
        const portraitH = 7.92;
        const portraitGeo = new THREE.PlaneGeometry(MURAL_PORTRAIT_W, portraitH);
        const portraitMat = new THREE.MeshStandardMaterial({
          map: tex ?? null,
          color: tex ? 0xffffff : 0x5c5347,
          roughness: 0.62,
          metalness: 0.0,
          envMapIntensity: 0.28,
        });
        const portraitMesh = new THREE.Mesh(portraitGeo, portraitMat);
        portraitMesh.name = 'static-mural-intact-portrait';
        portraitMesh.position.set(MURAL_FRONT.x, MURAL_PORTRAIT_BASE_Y + portraitH * 0.5, MURAL_FRONT.z);
        portraitMesh.rotation.y = MURAL_YAW;
        // Slight +Z offset aligns identically with voronoiMural.ts slot 0 (+0.012)
        portraitMesh.translateZ(0.012);
        portraitMesh.castShadow = true;
        portraitMesh.receiveShadow = true;
        shell.add(portraitMesh);

        staticMuralRoot = shell;
        staticMuralMicroMeshes.length = 0;
        shell.traverse((o) => {
          if (o.isMesh && /LightBarEmissive|Stele_FrontPlaque/i.test(o.name || '')) {
            staticMuralMicroMeshes.push(o);
          }
        });
        staticMuralGroup.add(shell);
        staticMuralStatus = 'loaded';
        onStatusChange?.('static-mural', 'loaded', {});
        return { status: 'loaded', root: shell };
      })
      .finally(() => {
        staticMuralPromise = null;
      });
    return staticMuralPromise;
  }

  let kalima2026 = null;
  let gateStreetscape = null;
  function attachKalima2026(gateRoot) {
    if (kalima2026 || !gateRoot) return;
    kalima2026 = createGateKalima2026({
      textureUrl: resolveCorridorAssetUrl(GATE_KALIMA_2026.texturePath, baseURL),
    });
    // Parented to the placed gate root so it follows the gate position and yaw.
    gateRoot.add(kalima2026.group);
    if (!gateStreetscape && mainGateSurroundingsRoot) {
      gateStreetscape = createGateStreetscape({ textureSize: preset.textureSize });
      mainGateSurroundingsRoot.add(gateStreetscape.group);
    }
  }

  function applyTimeOfDay(config = {}) {
    if (disposed) return;
    const tod = config?.timeOfDay ?? 'golden';
    const boost = Number.isFinite(config?.emissiveBoost) ? config.emissiveBoost : 0;
    const target = tod === 'night' ? 0.85 : tod === 'dusk' ? 0.65 : boost > 0 ? 0.28 : 0.08;
    for (const mat of nightGlowMaterials) {
      mat.emissiveIntensity = target;
    }
    const signTarget = tod === 'night' ? 0.62 : tod === 'dusk' ? 0.42 : MAIN_GATE_SIGN_EMISSIVE_DAY;
    for (const mat of signBacklightMaterials) {
      mat.emissiveIntensity = signTarget;
    }
    kalima2026?.setTimeOfDay(tod);
  }

  function update(playerPos, dt = 0) {
    if (disposed) return;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    elapsedTime += safeDt;
    if (!playerPos || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) return;

    const distToDiana = Math.hypot(playerPos.x - MURAL_CENTER.x, playerPos.z - MURAL_CENTER.z);
    if (distToDiana <= DIANA_CHATTAR_PRELOAD_DIST && dianaStatus !== 'loaded' && dianaStatus !== 'loading') {
      const canRetry = dianaStatus !== 'failed' || elapsedTime - dianaFailedAt >= retryCooldownSec;
      if (canRetry) void loadDianaChattar();
    }
    // Distance-cull heavy GLB packs & corridor props across far parts of campus (with hysteresis).
    const distToGate = Math.hypot(playerPos.x - MAIN_GATE_CONFIG.position.x, playerPos.z - MAIN_GATE_CONFIG.position.z);
    if (glbMainGateGroup.visible && distToGate > 260) glbMainGateGroup.visible = false;
    else if (!glbMainGateGroup.visible && distToGate < 230) glbMainGateGroup.visible = true;
    if (glbDianaGroup.visible && distToDiana > 175) glbDianaGroup.visible = false;
    else if (!glbDianaGroup.visible && distToDiana < 155) glbDianaGroup.visible = true;
    const showDianaMicro = glbDianaGroup.visible && distToDiana < 48;
    for (const dm of dianaMicroMeshes) dm.visible = showDianaMicro;
    if (staticMuralGroup.visible && distToDiana > 185) staticMuralGroup.visible = false;
    else if (!staticMuralGroup.visible && distToDiana < 160) staticMuralGroup.visible = true;
    const showMuralMicro = staticMuralGroup.visible && distToDiana < 42;
    for (const sm of staticMuralMicroMeshes) sm.visible = showMuralMicro;
    const corridorDist = Math.min(distToGate, distToDiana);
    if (greeneryGroup.visible && corridorDist > 210) greeneryGroup.visible = false;
    else if (!greeneryGroup.visible && corridorDist < 185) greeneryGroup.visible = true;
    if (decalsGroup.visible && corridorDist > 210) decalsGroup.visible = false;
    else if (!decalsGroup.visible && corridorDist < 185) decalsGroup.visible = true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    if (registeredSprayables.size > 0) {
      onSprayableChange?.('remove', [...registeredSprayables]);
      registeredSprayables.clear();
    }

    world?.mainGate?.setProceduralVisualsVisible?.(true);
    if (!world?.mainGate?.proceduralDisposed) world?.mainGate?.setColliderProfile?.('v4');
    world?.scenery?.setDianaChattarVisualsSuppressed?.(false);

    for (const [mat, backup] of materialBackups) {
      mat.roughness = backup.roughness;
      mat.metalness = backup.metalness;
      mat.envMapIntensity = backup.envMapIntensity;
      mat.roughnessMap = backup.roughnessMap;
      mat.bumpMap = backup.bumpMap;
      mat.bumpScale = backup.bumpScale;
      mat.needsUpdate = true;
    }
    materialBackups.clear();
    dianaMicroMeshes.length = 0;
    staticMuralMicroMeshes.length = 0;
    nightGlowMaterials.length = 0;
    signBacklightMaterials.length = 0;

    if (gateStreetscape) { gateStreetscape.dispose(); gateStreetscape = null; }
    if (mainGateRoot) { disposeObjectTree(mainGateRoot); mainGateRoot = null; }
    if (mainGateSurroundingsRoot) { disposeObjectTree(mainGateSurroundingsRoot); mainGateSurroundingsRoot = null; }
    if (dianaRoot) { disposeObjectTree(dianaRoot); dianaRoot = null; }
    if (staticMuralRoot) { disposeObjectTree(staticMuralRoot); staticMuralRoot = null; }
    if (staticMuralTex) { staticMuralTex.dispose?.(); staticMuralTex = null; }

    for (const mesh of ownedInstanced) mesh.dispose();
    ownedInstanced.length = 0;
    for (const geo of ownedGeometries) geo.dispose();
    ownedGeometries.clear();
    for (const mat of ownedMaterials) mat.dispose();
    ownedMaterials.clear();
    textures?.dispose?.();

    greeneryGroup.clear();
    decalsGroup.clear();
    glbMainGateGroup.clear();
    glbDianaGroup.clear();
    staticMuralGroup.clear();
    rootGroup.removeFromParent();
    rootGroup.clear();
  }

  return {
    group: rootGroup,
    greeneryGroup,
    decalsGroup,
    glbMainGateGroup,
    glbDianaGroup,
    preset,
    textures,
    foliageCounts: Object.freeze({
      shrubs: foliagePlan.shrubs.length,
      hedges: foliagePlan.hedges.length,
      grassTufts: foliagePlan.grassTufts.length,
      planters: foliagePlan.planters.length,
    }),
    decalCounts: Object.freeze({
      crosswalks: decalPlan.crosswalks.length,
      weatherPatches: decalPlan.weatherPatches.length,
      borders: decalPlan.borders.length,
    }),
    drawCallOverhead,
    get mainGateStatus() { return mainGateStatus; },
    get dianaStatus() { return dianaStatus; },
    get mainGateRoot() { return mainGateRoot; },
    get mainGateSurroundingsRoot() { return mainGateSurroundingsRoot; },
    get dianaRoot() { return dianaRoot; },
    get disposed() { return disposed; },
    get sprayableCount() { return registeredSprayables.size; },
    loadMainGatePack,
    loadDianaChattar,
    loadStaticMuralShell,
    applyTimeOfDay,
    update,
    dispose,
  };
}
