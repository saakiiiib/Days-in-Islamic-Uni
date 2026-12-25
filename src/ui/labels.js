import { Raycaster, Vector3 } from 'three';
import { MAIN_GATE_CONFIG } from '../world/mainGate.js';

export const rectanglesOverlap = (a, b, gap = 6) => a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top;
export const LABEL_NEAR_HIDE_M = 18;
// Gate-local envelope covering the exterior ISLAMIC UNIVERSITY signboard, roof cornice, and marble plaque.
export const MAIN_GATE_SIGN_BOUNDS = Object.freeze({
  minX: -2.29, maxX: 2.29, minY: 0.9, maxY: 4.25, minZ: -1.2, maxZ: 1.35,
});

function gateLocalCoords(point, gateConfig) {
  const dx = point.x - gateConfig.position.x, dz = point.z - gateConfig.position.z;
  const c = Math.cos(gateConfig.yaw), s = Math.sin(gateConfig.yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** Projects the Main Gate center sign/plaque into a screen-space avoid rect while viewing from outside. */
export function mainGateSignAvoidRect(camera, player, {
  width, height, inspection = false, gateConfig = MAIN_GATE_CONFIG, bounds = MAIN_GATE_SIGN_BOUNDS,
} = {}) {
  if (inspection || !camera || !player || !(width > 0) || !(height > 0)) return null;
  if (gateLocalCoords(player, gateConfig).z <= 0 || gateLocalCoords(camera.position, gateConfig).z <= bounds.maxZ) return null;
  const c = Math.cos(gateConfig.yaw), s = Math.sin(gateConfig.yaw);
  const forward = new Vector3(); camera.getWorldDirection(forward);
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, visible = false;
  for (const lx of [bounds.minX, bounds.maxX]) {
    for (const ly of [bounds.minY, bounds.maxY]) {
      for (const lz of [bounds.minZ, bounds.maxZ]) {
        const corner = new Vector3(
          gateConfig.position.x + lx * c + lz * s,
          gateConfig.position.y + ly,
          gateConfig.position.z - lx * s + lz * c,
        );
        if (corner.clone().sub(camera.position).dot(forward) <= 0) continue;
        const p = corner.project(camera);
        if (p.z < -1 || p.z > 1) continue;
        visible = true;
        const sx = (p.x + 1) * width / 2, sy = (1 - p.y) * height / 2;
        left = Math.min(left, sx); right = Math.max(right, sx);
        top = Math.min(top, sy); bottom = Math.max(bottom, sy);
      }
    }
  }
  if (!visible || right <= left || bottom <= top || right < 0 || left > width || bottom < 0 || top > height) return null;
  return { left, top, right, bottom };
}

/** Pure selection/layout is also used by the tests; all names come from map metadata. */
export function selectLabels(anchors, camera, player, { width, height, inspection = false, avoid = [], occluded = () => false } = {}) {
  const forward = new Vector3(); camera.getWorldDirection(forward);
  const candidates = [];
  for (const anchor of anchors) {
    const distance = Math.hypot(anchor.x - player.x, anchor.z - player.z);
    if (!inspection && distance > 300) continue;
    if (!inspection && distance < LABEL_NEAR_HIDE_M) continue;
    const world = new Vector3(anchor.x, anchor.y, anchor.z);
    if (world.clone().sub(camera.position).dot(forward) <= 0) continue;
    const p = world.clone().project(camera);
    if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) continue;
    const text = anchor.displayName ?? anchor.name;
    const bilingual = !!(anchor.names?.en && anchor.names?.bn);
    const labelWidth = Math.min(260, Math.max(110, text.length * 6.1 + 24));
    const labelHeight = bilingual ? 100 : text.length * 6.1 > 236 ? 54 : 40;
    const x = (p.x + 1) * width / 2, y = (1 - p.y) * height / 2;
    const rect = { left: x - labelWidth / 2, top: y - labelHeight, right: x + labelWidth / 2, bottom: y };
    if (rect.left < 8 || rect.right > width - 8 || rect.top < 8 || rect.bottom > height - 12 || avoid.some(a => rectanglesOverlap(rect, a))) continue;
    candidates.push({ anchor, x, y, width: labelWidth, rect, distance, opacity: inspection ? .96 : Math.max(.25, Math.min(1, (325 - distance) / 120)) });
  }
  candidates.sort((a, b) => (inspection ? (a.anchor.kind === 'building' ? 0 : 50) - (b.anchor.kind === 'building' ? 0 : 50) : 0) || a.distance - b.distance || a.anchor.id.localeCompare(b.anchor.id));
  const selected = [], maximum = inspection ? 18 : 6;
  for (const item of candidates) {
    if (selected.some(other => rectanglesOverlap(item.rect, other.rect)) || occluded(item.anchor)) continue;
    selected.push(item);
    if (selected.length === maximum) break;
  }
  return selected;
}

export class PlaceLabels {
  constructor(container, anchors, buildingMeshes, { gateConfig = MAIN_GATE_CONFIG } = {}) {
    this.container = container; this.anchors = anchors; this.buildingMeshes = buildingMeshes;
    this.gateConfig = gateConfig;
    this.enabled = true; this.elapsed = 1; this.ray = new Raycaster(); this.width = 0; this.height = 0;
    this.pool = Array.from({ length: 18 }, () => {
      const element = container.ownerDocument.createElement('div'); element.className = 'place-label'; element.hidden = true;
      const name = container.ownerDocument.createElement('b'), distance = container.ownerDocument.createElement('span');
      element.append(name, distance); container.append(element); return { element, name, distance };
    });
  }
  setEnabled(enabled) { this.enabled = !!enabled; this.elapsed = 1; if (!enabled) this.hide(); }
  hide() { this.pool.forEach(p => { p.element.hidden = true; }); }
  update(dt, camera, player, { inspection = false, visible = true, width, height } = {}) {
    if (!this.enabled || !visible) { this.hide(); return; }
    this.elapsed += dt;
    if (this.elapsed < .1 && width === this.width && height === this.height) return;
    this.elapsed = 0; this.width = width; this.height = height;
    camera.updateMatrixWorld();
    const avoid = [];
    for (const element of this.container.ownerDocument.querySelectorAll('.location,.minimap-card,.speed-card,.controls-strip,.game-header,.view-toolbar,.place-search,.inspection-banner,.interaction-prompt,.player-health,.pedestrian-health,#debug-panel,.attribution,.touch-stick,.touch-actions,.touch-pause,#orientation-hint')) {
      const rect = element.getBoundingClientRect(); if (rect.width && rect.height) avoid.push(rect);
    }
    if (!inspection) {
      avoid.push({ left: width / 2 - 65, right: width / 2 + 65, top: height * .5, bottom: height * .96 });
      const signRect = mainGateSignAvoidRect(camera, player, { width, height, inspection, gateConfig: this.gateConfig });
      if (signRect) avoid.push(signRect);
    }
    const occluded = anchor => {
      const target = new Vector3(anchor.x, anchor.y, anchor.z), direction = target.sub(camera.position), length = direction.length();
      this.ray.set(camera.position, direction.normalize()); this.ray.near = .1; this.ray.far = Math.max(.1, length - .5);
      return this.ray.intersectObjects(this.buildingMeshes, false).length > 0;
    };
    const selected = selectLabels(this.anchors, camera, player, { width, height, inspection, avoid, occluded });
    this.pool.forEach((slot, index) => {
      const item = selected[index]; slot.element.hidden = !item;
      if (!item) return;
      slot.name.textContent = item.anchor.names?.en && item.anchor.names?.bn
        ? `${item.anchor.names.en}\n${item.anchor.names.bn}` : item.anchor.displayName ?? item.anchor.name;
      slot.distance.textContent = `${Math.round(item.distance)} m`;
      slot.element.style.transform = `translate(${Math.round(item.x)}px, ${Math.round(item.y)}px) translate(-50%, -100%)`;
      slot.element.style.width = `${item.width}px`; slot.element.style.opacity = item.opacity;
    });
  }
  dispose() { this.pool.forEach(slot => slot.element.remove()); }
}
