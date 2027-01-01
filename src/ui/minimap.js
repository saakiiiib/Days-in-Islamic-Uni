import { buildingPalette } from '../world/appearance.js';
import { isWalking } from '../world/roads.js';
const GREEN = { forest: '#1d3c2b', wood: '#1d3c2b', orchard: '#2a5637', garden: '#2f613d', park: '#346d46', pitch: '#3e804b' };
const BUILDING_MAP_COLORS = Object.freeze({
  academic: '#d4b26f',
  residential: '#c17459',
  civic: '#73a8ab',
  worship: '#62ba93',
  construction: '#968673',
  unclassified: '#bdb69c',
});
const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Camera/player look direction is (-sin(yaw), -cos(yaw)); -Z is North (0°), +X is East (90°). */
export function headingDegrees(yaw) {
  if (!Number.isFinite(yaw)) return 0;
  return (((-yaw * 180) / Math.PI) % 360 + 360) % 360;
}

export function cardinalDirection(degrees) {
  if (!Number.isFinite(degrees)) return 'N';
  const norm = ((degrees % 360) + 360) % 360;
  return CARDINALS[Math.round(norm / 45) % 8];
}

export function formatCompassHeading(yaw) {
  const exact = headingDegrees(yaw);
  const degrees = Math.round(exact) % 360;
  const cardinal = cardinalDirection(exact);
  return {
    degrees,
    cardinal,
    label: `${String(degrees).padStart(3, '0')}° ${cardinal}`,
    dialRotationDeg: -exact,
  };
}

export function mapToMinimap([x, z], center, span = 280, size = 256) {
  return { x: (x - center.x) / span * size + size / 2, y: (z - center.z) / span * size + size / 2 };
}
export function nearestPlace(position, mapData) {
  let name = 'Islamic University', distance = 110;
  const gate = Math.hypot(position.x - mapData.spawn.x, position.z - mapData.spawn.z);
  if (gate < 55) return 'Main Gate';
  for (const type of ['buildings', 'greens', 'water']) for (const feature of mapData[type]) {
    const place = mapData.places?.find(p => p.sourceIds?.includes(`${type}:${feature.id}`));
    const display = place?.displayName ?? feature.name;
    if (!display || !feature.polygons?.[0]?.[0]?.length) continue;
    const ring = feature.polygons[0][0];
    const x = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
    const z = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
    const d = Math.hypot(x - position.x, z - position.z);
    if (d < distance) { name = display; distance = d; }
  }
  return name;
}

export class Minimap {
  constructor(canvas, data) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.data = data;
    this.span = 280; this.size = canvas.width;
    this.base = document.createElement('canvas');
    this.base.width = 1536;
    const b = data.bounds;
    this.base.height = Math.round(1536 * (b.maxZ - b.minZ) / (b.maxX - b.minX));
    this.paintBase();
  }
  paintBase() {
    const g = this.base.getContext('2d'), b = this.data.bounds;
    const sx = this.base.width / (b.maxX - b.minX), sz = this.base.height / (b.maxZ - b.minZ);
    g.fillStyle = '#182c26'; g.fillRect(0, 0, this.base.width, this.base.height);
    const trace = (polygons) => {
      g.beginPath();
      for (const polygon of polygons) for (const ring of polygon) {
        ring.forEach(([x, z], i) => { const u = (x - b.minX) * sx, v = (z - b.minZ) * sz; i ? g.lineTo(u, v) : g.moveTo(u, v); });
        g.closePath();
      }
    };
    const draw = (polygons, color, stroke, lineWidth = 1.2) => {
      if (!polygons?.length) return;
      trace(polygons);
      g.fillStyle = color; g.fill('evenodd');
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = lineWidth; g.stroke(); }
    };
    draw(this.data.campus.polygons, '#244734', '#eab859', 2.2);
    for (const green of this.data.greens) {
      draw(green.polygons, GREEN[green.kind] || '#2d5b3b', green.kind === 'pitch' ? '#63a96f' : null, 1.4);
    }
    for (const water of this.data.water) draw(water.polygons, '#236f8a', '#48a7c4', 1.4);
    for (const road of this.data.roads.filter(isWalking)) draw(road.polygons, '#9e9376');
    const asphaltRoads = this.data.roads.filter(r => !isWalking(r));
    g.strokeStyle = '#101d1a'; g.lineWidth = 3.2; g.lineJoin = 'round';
    for (const road of asphaltRoads) { if (road.polygons?.length) { trace(road.polygons); g.stroke(); } }
    for (const road of asphaltRoads) draw(road.polygons, '#4e5e60');
    for (const bridge of this.data.bridges) draw(bridge.polygons, '#c9b07a', '#6d5a35', 1.2);
    for (const building of this.data.buildings) {
      const kind = buildingPalette(building).kind;
      draw(building.polygons, BUILDING_MAP_COLORS[kind] ?? BUILDING_MAP_COLORS.unclassified, '#14241e', 1.3);
    }
    g.fillStyle = '#3d7846';
    for (const tree of this.data.trees) { g.beginPath(); g.arc((tree.x - b.minX) * sx, (tree.z - b.minZ) * sz, 3.8, 0, Math.PI * 2); g.fill(); }
  }
  draw(position, yaw, { van, vans, shuttles = [], ambulance = null, pedestrians = [], driving = false } = {}) {
    const g = this.ctx, b = this.data.bounds, n = this.size, half = this.span / 2;
    const sx = this.base.width / (b.maxX - b.minX), sz = this.base.height / (b.maxZ - b.minZ);
    g.fillStyle = '#182c26'; g.fillRect(0, 0, n, n);
    // Keep the map north-up: negative world Z always points toward the top.
    g.drawImage(this.base, (position.x - half - b.minX) * sx, (position.z - half - b.minZ) * sz,
      this.span * sx, this.span * sz, 0, 0, n, n);
    g.strokeStyle = '#e8eed61e'; g.lineWidth = 1;
    for (let p = n / 4; p < n; p += n / 4) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, n); g.moveTo(0, p); g.lineTo(n, p); g.stroke(); }
    const gate = mapToMinimap([this.data.spawn.x, this.data.spawn.z], position, this.span, n);
    if (gate.x > 15 && gate.x < n - 15 && gate.y > 15 && gate.y < n - 15) {
      g.fillStyle = '#142d25cc'; g.fillRect(gate.x - 4.5, gate.y - 4.5, 9, 9);
      g.strokeStyle = '#eab859'; g.lineWidth = 1.8; g.strokeRect(gate.x - 4.5, gate.y - 4.5, 9, 9);
    }
    for (const pedestrian of pedestrians) {
      const p = mapToMinimap([pedestrian.position.x, pedestrian.position.z], position, this.span, n);
      if (p.x < 3 || p.y < 3 || p.x > n - 3 || p.y > n - 3) continue;
      g.fillStyle = pedestrian.health < 75 ? '#ff8a5b' : '#dceee3'; g.beginPath(); g.arc(p.x, p.y, 2.2, 0, Math.PI * 2); g.fill();
    }
    for (const marker of vans ?? (van ? [van] : [])) {
      if (driving && marker === van) continue;
      const p = mapToMinimap([marker.position.x, marker.position.z], position, this.span, n);
      if (p.x > 7 && p.x < n - 7 && p.y > 7 && p.y < n - 7) {
        g.save(); g.translate(p.x, p.y); g.rotate(-marker.yaw);
        if (marker.isBus) {
          g.fillStyle = marker.disabled ? '#7f2424' : '#d63031';
          g.strokeStyle = '#fff3d1'; g.lineWidth = 1.8;
          g.fillRect(-5.5, -7.5, 11, 15); g.strokeRect(-5.5, -7.5, 11, 15);
        } else if (marker.isScooter) {
          g.fillStyle = '#38b2ac';
          g.strokeStyle = '#0f2d2a'; g.lineWidth = 1.6;
          g.fillRect(-2.5, -4.5, 5, 9); g.strokeRect(-2.5, -4.5, 5, 9);
        } else if (marker.isShuttle) {
          g.fillStyle = marker.disabled ? '#d9534f' : '#2ec4b6';
          g.strokeStyle = '#12372e'; g.lineWidth = 2;
          g.fillRect(-4.5, -6, 9, 12); g.strokeRect(-4.5, -6, 9, 12);
        } else {
          g.fillStyle = marker.disabled ? '#c56b53' : '#ffe37f'; g.strokeStyle = '#24553c'; g.lineWidth = 2;
          g.fillRect(-4, -5, 8, 10); g.strokeRect(-4, -5, 8, 10);
        }
        g.restore();
      }
    }
    for (const shuttle of shuttles) {
      if (driving && shuttle === van) continue;
      if (vans?.includes(shuttle)) continue;
      const p = mapToMinimap([shuttle.position.x, shuttle.position.z], position, this.span, n);
      if (p.x > 7 && p.x < n - 7 && p.y > 7 && p.y < n - 7) {
        g.save(); g.translate(p.x, p.y); g.rotate(-shuttle.yaw);
        g.fillStyle = shuttle.disabled ? '#d9534f' : '#2ec4b6';
        g.strokeStyle = '#12372e'; g.lineWidth = 2;
        g.fillRect(-4.5, -6, 9, 12); g.strokeRect(-4.5, -6, 9, 12); g.restore();
      }
    }
    g.save(); g.translate(n / 2, n / 2); g.rotate(-yaw);
    g.shadowColor = '#07140fa8'; g.shadowBlur = 7;
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath();
    g.fillStyle = driving ? '#9ef0a5' : '#f4c064'; g.fill(); g.shadowBlur = 0; g.strokeStyle = '#10211b'; g.lineWidth = 2.2; g.stroke(); g.restore();
  }
}
