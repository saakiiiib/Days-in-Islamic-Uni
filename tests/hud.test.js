import test from 'node:test';
import assert from 'node:assert/strict';
import { HUD, vehicleLabel, durabilityPercent } from '../src/ui/hud.js';

function createFakeDom() {
  const elements = new Map();
  const makeEl = id => {
    const classes = new Set();
    return {
      id,
      hidden: false,
      textContent: '',
      value: 0,
      width: 256,
      height: 256,
      clientWidth: 222,
      style: {},
      classList: {
        contains: c => classes.has(c),
        toggle(c, force) {
          const next = force === undefined ? !classes.has(c) : Boolean(force);
          if (next) classes.add(c);
          else classes.delete(c);
          return next;
        },
      },
    };
  };
  const canvasCalls = [];
  const ctx2d = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    fillRect(...args) { canvasCalls.push(['fillRect', this.fillStyle, ...args]); },
    strokeRect(...args) { canvasCalls.push(['strokeRect', this.strokeStyle, ...args]); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    arc() {},
    fill() {},
    stroke() {},
    drawImage() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
  };
  const ids = [
    'minimap', 'building-count', 'location-name', 'coordinates', 'speed', 'travel-mode',
    'speed-unit', 'movement-state', 'foot-controls', 'van-controls', 'player-health-card',
    'player-health', 'player-health-label', 'interaction-prompt', 'interaction-text',
    'vehicle-guide', 'durability-card', 'durability', 'durability-label',
    'pedestrian-health', 'health', 'pedestrian-status', 'toast', 'announcer', 'debug-text', 'debug-panel',
  ];
  for (const id of ids) elements.set(id, makeEl(id));
  elements.get('minimap').getContext = () => ctx2d;
  const scaleEl = makeEl('scale');

  const doc = {
    getElementById: id => elements.get(id) ?? null,
    querySelector: sel => sel === '.map-caption i' ? scaleEl : null,
    createElement: tag => {
      assert.equal(tag, 'canvas');
      return { width: 0, height: 0, getContext: () => ctx2d };
    },
  };
  return { doc, elements, canvasCalls };
}

const sampleMap = {
  spawn: { x: 0, z: 0 },
  bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
  campus: { polygons: [] },
  greens: [],
  water: [],
  roads: [],
  bridges: [],
  buildings: [],
  trees: [],
  diagnostics: { warnings: [], repairs: [] },
};

test('HUD formats IU Red Bus labels and durability percentage cleanly without 150% overflow', t => {
  const prevDoc = globalThis.document;
  const { doc, elements, canvasCalls } = createFakeDom();
  globalThis.document = doc;
  t.after(() => { globalThis.document = prevDoc; });

  assert.equal(vehicleLabel({ id: 'iu-red-bus', isBus: true }), 'IU RED BUS');
  assert.equal(vehicleLabel({ id: 0 }), 'VAN 1');
  assert.equal(durabilityPercent({ durability: 150, maxDurability: 150 }), 100);
  assert.equal(durabilityPercent({ durability: 45, maxDurability: 150 }), 30);

  const hud = new HUD(sampleMap);
  const bus = { id: 'iu-red-bus', isBus: true, position: { x: 10, y: 0, z: 10 }, yaw: 0, durability: 150, maxDurability: 150, disabled: false };
  const ambulance = { id: 'iu-ambulance', isAmbulance: true, state: 'en_route', position: { x: 15, y: 0, z: 12 }, yaw: 0, disabled: false };
  const sim = {
    van: bus,
    vans: [],
    ambulance,
    session: { allVehicles: [bus], hint: 'Press E to step off IU Red Bus' },
    player: { health: 100, state: { motionState: 'idle' } },
    crowd: { agents: [] },
  };
  const renderer = { info: { render: { calls: 10, triangles: 100 } } };

  // Driving Red Bus at full 150/150 durability
  hud.update(0.2, { position: bus.position, yaw: 0, speed: 5, driving: true, isBus: true, disabled: false }, renderer, 60, { simulation: sim });
  assert.equal(elements.get('travel-mode').textContent, 'IU RED BUS');
  assert.equal(elements.get('movement-state').textContent, 'DRIVING IU RED BUS');
  assert.equal(elements.get('durability').value, 100);
  assert.equal(elements.get('durability-label').textContent, 'IU RED BUS · 100% DURABILITY');
  assert.equal(elements.get('durability-card').classList.contains('damaged'), false);

  // Minimap drew ambulance red cross
  assert.ok(canvasCalls.some(([op, color]) => op === 'fillRect' && color === '#e53935'), 'ambulance red cross rendered on minimap');

  // Damaged Red Bus (45/150 = 30%)
  bus.durability = 45;
  hud.update(0.2, { position: bus.position, yaw: 0, speed: 0, driving: true, isBus: true, disabled: false }, renderer, 60, { simulation: sim });
  assert.equal(elements.get('durability').value, 30);
  assert.equal(elements.get('durability-label').textContent, 'IU RED BUS · 30% DURABILITY');
  assert.equal(elements.get('durability-card').classList.contains('damaged'), true);

  // On foot near Red Bus
  hud.update(0.2, { position: { x: 12, y: 0, z: 12 }, yaw: 0, speed: 0, grounded: true, driving: false }, renderer, 60, { simulation: sim });
  assert.equal(elements.get('travel-mode').textContent, 'ON FOOT');
  assert.match(elements.get('vehicle-guide').textContent, /^🚌 IU RED BUS · \d+ m$/);
});
