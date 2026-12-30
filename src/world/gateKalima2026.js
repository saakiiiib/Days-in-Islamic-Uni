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
  // The placed main-gate.glb faces the road with its local -Z, so the letter
  // plane is turned to face -Z and mounted on that side of the frame.
  letters.rotation.y = Math.PI;
  letters.position.set(0, cfg.letterCenterY, cfg.frameZ - cfg.frameDepth / 2 - cfg.letterFrontOffset);
  letters.castShadow = false;
  letters.receiveShadow = false;
  letters.renderOrder = 1;
  group.add(letters);

  group.userData.kalima2026 = { text: cfg.text, rails: cfg.railCount };

  return {
    group,
    frame,
    letters,
    frameMaterial,
    lettersMaterial,
    setTimeOfDay(timeOfDay) {
      lettersMaterial.emissiveIntensity = kalimaEmissiveIntensity(timeOfDay);
    },
    dispose() {
      group.removeFromParent();
      frame.geometry.dispose();
      letters.geometry.dispose();
      frameMaterial.dispose();
      lettersMaterial.map?.dispose?.();
      lettersMaterial.dispose();
    },
  };
}
