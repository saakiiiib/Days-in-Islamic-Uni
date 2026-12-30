import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 2026 rooftop Kalima on the IU Main Gate.
 *
 * Reference: Daily Sangram and MTV Bangla, 24 Sep 2026. A silver steel grid
 * (seven horizontal rails, vertical bars about every 0.8 m) stands on the roof
 * of the two vehicle-arch towers, and the yellow Shahada calligraphy
 * "لا إله إلا الله محمد رسول الله" is mounted on its front face.
 *
 * The old iu_main_gate_v4_optimized.glb Kalima is not reused: rendered from the
 * road side its text reads in reverse order, its frame is a faint thin grid,
 * and its letters are smaller and paler than the 2026 installation.
 *
 * Cost: two draw calls (one merged steel frame, one letter plane).
 * Coordinates are local to public/assets/models/main-gate.glb, whose road-facing
 * front is +Z. Tower roof top is y = 6.62, tower cornices span x = -7.24..7.24.
 */
export const GATE_KALIMA_2026 = Object.freeze({
  texturePath: 'assets/textures/main-gate-kalima-2026.png',
  text: 'لَا إِلَٰهَ إِلَّا ٱللَّٰهُ مُحَمَّدٌ رَسُولُ ٱللَّٰهِ',
  frameHalfWidth: 7.25,
  frameBottom: 6.62,
  frameTop: 8.02,
  frameZ: 1.42,
  railCount: 7,
  verticalSpacing: 0.8,
  barThickness: 0.045,
  frameDepth: 0.06,
  letterWidth: 13.75,
  letterAspect: 160 / 2048,
  letterCenterY: 7.3,
  letterFrontOffset: 0.055,
  color: 0xf4ce16,
});

export const GATE_KALIMA_GROUP_NAME = 'main-gate-kalima-2026';
export const GATE_KALIMA_FRAME_NAME = 'main-gate-kalima-2026-steel-frame';
export const GATE_KALIMA_LETTERS_NAME = 'main-gate-kalima-2026-letters';
export const GATE_RED_TRIM_NAME = 'main-gate-maroon-cornice-trim';

// Deep maroon/brick-red roof trim palette observed in 2025 photo ref 23_nayadiganta_2025.jpg.
export const GATE_RED_TRIM_COLOR = 0x86241d;

function box(w, h, d, x, y, z) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

export function buildKalimaFrameGeometry(cfg = GATE_KALIMA_2026) {
  const parts = [];
  const w = cfg.frameHalfWidth * 2;
  const h = cfg.frameTop - cfg.frameBottom;
  const t = cfg.barThickness;
  const d = cfg.frameDepth;
  for (let i = 0; i < cfg.railCount; i++) {
    const y = cfg.frameBottom + t / 2 + (h - t) * (i / (cfg.railCount - 1));
    parts.push(box(w, t, d, 0, y, cfg.frameZ));
  }
  const bays = Math.round(w / cfg.verticalSpacing);
  for (let i = 0; i <= bays; i++) {
    const x = -cfg.frameHalfWidth + t / 2 + (w - t) * (i / bays);
    parts.push(box(t, h, d * 0.8, x, (cfg.frameBottom + cfg.frameTop) / 2, cfg.frameZ - 0.004));
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Build the merged maroon roof-cornice & lunette-rim trim matching the real
 * IU Main Gate facade (`23_nayadiganta_2025.jpg`). Uses exact measured bounds
 * from `public/assets/models/main-gate.glb` with slight outward margin (+0.025 m)
 * so zero z-fighting occurs. Costs exactly 1 draw call.
 */
export function buildGateRedTrimGeometry() {
  const parts = [];
  const pushRingBand = (x0, x1, y0, y1, z0, z1, t = 0.045) => {
    const w = x1 - x0;
    const h = y1 - y0;
    const d = z1 - z0;
    const cx = (x0 + x1) * 0.5;
    const cy = (y0 + y1) * 0.5;
    const cz = (z0 + z1) * 0.5;
    // Front & back horizontal fascia bars + left & right side return bars
    parts.push(box(w + t * 2, h, t, cx, cy, z1 + t * 0.5));
    parts.push(box(w + t * 2, h, t, cx, cy, z0 - t * 0.5));
    parts.push(box(t, h, d, x0 - t * 0.5, cy, cz));
    parts.push(box(t, h, d, x1 + t * 0.5, cy, cz));
  };

  // VehArch L & R stepped cornices (Cornice1 y=6.22..6.36, Cornice2 y=6.36..6.54, RoofCap y=6.53..6.62)
  for (const [x0, x1] of [[-7.09, -2.01], [2.01, 7.09]]) {
    pushRingBand(x0, x1, 6.22, 6.37, -1.69, 1.69, 0.032);
  }
  for (const [x0, x1] of [[-7.24, -1.86], [1.86, 7.24]]) {
    pushRingBand(x0, x1, 6.36, 6.55, -1.84, 1.84, 0.036);
  }
  for (const [x0, x1] of [[-7.12, -1.98], [1.98, 7.12]]) {
    pushRingBand(x0, x1, 6.53, 6.62, -1.72, 1.72, 0.030);
  }

  // PedArch L & R stepped cornices (Cornice1 y=3.92..4.06, Cornice2 y=4.06..4.24, RoofCap y=4.24..4.33)
  for (const [x0, x1] of [[-9.66, -6.84], [6.84, 9.66]]) {
    pushRingBand(x0, x1, 3.92, 4.07, -1.29, 1.29, 0.030);
  }
  for (const [x0, x1] of [[-9.82, -6.68], [6.68, 9.82]]) {
    pushRingBand(x0, x1, 4.06, 4.25, -1.44, 1.44, 0.034);
  }
  for (const [x0, x1] of [[-9.70, -6.80], [6.80, 9.70]]) {
    pushRingBand(x0, x1, 4.24, 4.33, -1.32, 1.32, 0.028);
  }

  // Center pavilion SignRoof fascia trim (x=[-2.29, 2.29], y=[4.07, 4.23], z=[-1.35, 1.35])
  pushRingBand(-2.29, 2.29, 4.07, 4.24, -1.35, 1.35, 0.030);

  // Semicircular lunette arch rim on both front (+Z) and back (-Z) faces
  const segs = 20;
  const rIn = 1.12;
  const rOut = 1.33;
  const cy = 4.22;
  for (const zCenter of [-0.30, 0.30]) {
    const depth = 0.055;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI;
      const a1 = ((i + 1) / segs) * Math.PI;
      const am = (a0 + a1) * 0.5;
      const rMid = (rIn + rOut) * 0.5;
      const segLen = 2 * rMid * Math.sin(Math.PI / (segs * 2)) + 0.025;
      const g = new THREE.BoxGeometry(segLen, rOut - rIn, depth);
      g.rotateZ(am - Math.PI * 0.5);
      g.translate(Math.cos(am) * rMid, cy + Math.sin(am) * rMid, zCenter);
      parts.push(g);
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function kalimaEmissiveIntensity(timeOfDay) {
  if (timeOfDay === 'night') return 0.85;
  if (timeOfDay === 'dusk' || timeOfDay === 'bluehour') return 0.55;
  return 0.16;
}

/**
 * Build the Kalima group. Pass a loaded texture, or a texture URL to load.
 * Returns { group, lettersMaterial, frameMaterial, setTimeOfDay, dispose }.
 */
export function createGateKalima2026({ texture = null, textureUrl = null, cfg = GATE_KALIMA_2026 } = {}) {
  const group = new THREE.Group();
  group.name = GATE_KALIMA_GROUP_NAME;

  const frameMaterial = new THREE.MeshStandardMaterial({
    color: 0xc9ced1,
    metalness: 0.65,
    roughness: 0.38,
  });
  const frame = new THREE.Mesh(buildKalimaFrameGeometry(cfg), frameMaterial);
  frame.name = GATE_KALIMA_FRAME_NAME;
  frame.castShadow = false;
  frame.receiveShadow = true;
  group.add(frame);

  let map = texture;
  if (!map && textureUrl && typeof document !== 'undefined') {
    map = new THREE.TextureLoader().load(textureUrl);
  }
  if (map) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
  }
  const lettersMaterial = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : cfg.color,
    map: map ?? null,
    transparent: false,
    alphaTest: 0.4,
    side: THREE.DoubleSide,
    metalness: 0.15,
    roughness: 0.45,
    emissive: new THREE.Color(cfg.color),
    emissiveMap: map ?? null,
    emissiveIntensity: kalimaEmissiveIntensity('day'),
  });
  const lh = cfg.letterWidth * cfg.letterAspect;
  const letters = new THREE.Mesh(new THREE.PlaneGeometry(cfg.letterWidth, lh), lettersMaterial);
  letters.name = GATE_KALIMA_LETTERS_NAME;
  // main-gate.glb faces the Kushtia-Jhenaidah Highway with local +Z (yaw 1.8850 -> +lz).
  // Viewed from +Z looking toward -Z, screen-right is local +X, so rotation.y = 0 maps
  // PNG right edge ("لا") to screen-right and PNG left edge ("الله") to screen-left (not mirrored),
  // and +letterFrontOffset mounts the calligraphy cleanly IN FRONT of the silver steel grid.
  letters.rotation.y = 0;
  letters.position.set(0, cfg.letterCenterY, cfg.frameZ + cfg.frameDepth / 2 + cfg.letterFrontOffset);
  letters.castShadow = false;
  letters.receiveShadow = false;
  letters.renderOrder = 1;
  group.add(letters);

  const trimMaterial = new THREE.MeshStandardMaterial({
    color: GATE_RED_TRIM_COLOR,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.25,
  });
  const redTrim = new THREE.Mesh(buildGateRedTrimGeometry(), trimMaterial);
  redTrim.name = GATE_RED_TRIM_NAME;
  redTrim.castShadow = false;
  redTrim.receiveShadow = true;
  group.add(redTrim);

  group.userData.kalima2026 = { text: cfg.text, rails: cfg.railCount };

  return {
    group,
    frame,
    letters,
    redTrim,
    frameMaterial,
    lettersMaterial,
    trimMaterial,
    setTimeOfDay(timeOfDay) {
      lettersMaterial.emissiveIntensity = kalimaEmissiveIntensity(timeOfDay);
    },
    dispose() {
      group.removeFromParent();
      frame.geometry.dispose();
      letters.geometry.dispose();
      redTrim.geometry.dispose();
      frameMaterial.dispose();
      trimMaterial.dispose();
      lettersMaterial.map?.dispose?.();
      lettersMaterial.dispose();
    },
  };
}
