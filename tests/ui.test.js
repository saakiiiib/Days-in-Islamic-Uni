import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Minimap, mapToMinimap, nearestPlace, headingDegrees, cardinalDirection, formatCompassHeading } from '../src/ui/minimap.js';
import { computeHudVisibility, footKeyGroup, VAN_GUIDE_DISTANCE_M, FOOT_CONTROLS_HIDE_S, PLACE_BANNER_FADE_S } from '../src/ui/hud.js';
test('minimap preserves north-up orientation and metre scale', () => {
  const center = { x: 80, z: -30 };
  assert.deepEqual(mapToMinimap([80, -30], center, 256, 256), { x: 128, y: 128 });
  assert.deepEqual(mapToMinimap([180, -30], center, 256, 256), { x: 228, y: 128 });
  assert.deepEqual(mapToMinimap([80, -130], center, 256, 256), { x: 128, y: 28 });
});
test('location uses source names with a reliable gate and campus fallback', () => {
  const data = { spawn: { x: 0, z: 0 }, buildings: [{name:'Auditorium',polygons:[[[[80,80],[90,80],[90,90],[80,90],[80,80]]]]}], greens: [], water: [] };
  assert.equal(nearestPlace({ x: 20, z: 10 }, data), 'Main Gate');
  assert.equal(nearestPlace({ x: 82, z: 86 }, data), 'Auditorium');
  assert.equal(nearestPlace({ x: 800, z: 860 }, data), 'Islamic University');
});
test('compass heading matches camera look vector (-sin yaw, -cos yaw)', () => {
  // yaw = 0 -> North (-Z, 0°), yaw = -PI/2 -> East (+X, 90°), yaw = PI -> South (+Z, 180°), yaw = +PI/2 -> West (-X, 270°)
  assert.deepEqual(formatCompassHeading(0), { degrees: 0, cardinal: 'N', label: '000° N', dialRotationDeg: -0 });
  assert.equal(formatCompassHeading(-Math.PI / 2).label, '090° E');
  assert.equal(formatCompassHeading(-Math.PI / 2).dialRotationDeg, -90);
  assert.equal(formatCompassHeading(Math.PI).label, '180° S');
  assert.equal(formatCompassHeading(Math.PI / 2).label, '270° W');
  assert.equal(formatCompassHeading(Math.PI / 2).dialRotationDeg, -270);
  assert.equal(formatCompassHeading(-Math.PI / 4).label, '045° NE');
  assert.equal(formatCompassHeading(Math.PI / 4).label, '315° NW');
  assert.equal(formatCompassHeading((-3 * Math.PI) / 4).label, '135° SE');
  assert.equal(formatCompassHeading((3 * Math.PI) / 4).label, '225° SW');
  // Near-360 wraparound rounds cleanly to 000° N instead of 360° N.
  assert.equal(formatCompassHeading(0.001).label, '000° N');
  assert.equal(headingDegrees(NaN), 0);
  assert.equal(cardinalDirection(359.9), 'N');
});
test('HUD cleanup visibility rules match speed, van range, HP, foot strip, and place fade', () => {
  const onFootFresh = computeHudVisibility({ vanDistance: 73, health: 100, footElapsed: 1, placeElapsed: 1 });
  assert.equal(onFootFresh.showSpeed, false);
  assert.equal(onFootFresh.showVanGuide, false);
  assert.equal(onFootFresh.showPlayerHealth, false);
  assert.equal(onFootFresh.hideFootControls, false);
  assert.equal(onFootFresh.fadePlaceBanner, false);

  assert.equal(computeHudVisibility({ driving: true, vanDistance: 0 }).showSpeed, true);
  assert.equal(computeHudVisibility({ vanDistance: VAN_GUIDE_DISTANCE_M }).showVanGuide, true);
  assert.equal(computeHudVisibility({ vanDistance: VAN_GUIDE_DISTANCE_M + 1 }).showVanGuide, false);
  assert.equal(computeHudVisibility({ health: 99 }).showPlayerHealth, true);
  assert.equal(computeHudVisibility({ health: 100, motion: 'stumble' }).showPlayerHealth, true);
  assert.equal(computeHudVisibility({ health: 100, motion: 'recover' }).showPlayerHealth, true);
  assert.equal(computeHudVisibility({ inspection: true, health: 50, driving: true }).showPlayerHealth, false);
  assert.equal(computeHudVisibility({ footElapsed: FOOT_CONTROLS_HIDE_S }).hideFootControls, true);
  assert.equal(computeHudVisibility({ usedFootKeysCount: 4 }).hideFootControls, true);
  assert.equal(computeHudVisibility({ touch: true, footElapsed: 99, usedFootKeysCount: 4 }).hideFootControls, false);
  assert.equal(computeHudVisibility({ placeElapsed: PLACE_BANNER_FADE_S }).fadePlaceBanner, true);
  assert.equal(computeHudVisibility({ inspection: true, placeElapsed: 99 }).fadePlaceBanner, false);

  assert.equal(footKeyGroup('KeyW'), 'move');
  assert.equal(footKeyGroup('ShiftLeft'), 'sprint');
  assert.equal(footKeyGroup('Space'), 'jump');
  assert.equal(footKeyGroup('KeyE'), 'interact');
  assert.equal(footKeyGroup('KeyX'), null);
});
test('HUD cleanup markup removes clutter IDs/hints and debug mosque-v6 text, and adds View menu and Find key badge', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="alignment-button"/);
  assert.doesNotMatch(html, /id="coordinates"/);
  assert.doesNotMatch(html, /id="sound-status"/);
  assert.doesNotMatch(html, /G alignment|G map alignment/);
  assert.match(html, /id="view-menu"/);
  assert.match(html, /id="place-search-button"[^>]*><kbd>\/<\/kbd>/);
  assert.doesNotMatch(html, /mosque-v6/);
  assert.match(html, /class="location"><div id="location-banner"[\s\S]*id="player-health-card"/);
  assert.match(html, /id="speed-readout" hidden/);
});
test('minimap uses high-contrast cartographic colors aligned with dark HUD card', () => {
  const fills = [];
  const makeCtx = () => {
    let fillStyle = '';
    return {
      get fillStyle() { return fillStyle; },
      set fillStyle(v) { fillStyle = v; },
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      shadowColor: '',
      shadowBlur: 0,
      fillRect() { fills.push(fillStyle); },
      fill() { fills.push(fillStyle); },
      stroke() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      arc() {},
      drawImage() {},
      strokeRect() {},
      save() {},
      restore() {},
      translate() {},
      rotate() {},
    };
  };
  const makeCanvas = (w = 256, h = 256) => ({ width: w, height: h, getContext: () => makeCtx() });
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: () => makeCanvas() };
  try {
    const sq = (x, z, s) => [[[[x, z], [x + s, z], [x + s, z + s], [x, z + s], [x, z]]]];
    const data = {
      bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 100 },
      spawn: { x: 50, z: 50 },
      campus: { polygons: sq(10, 10, 80) },
      greens: [{ kind: 'pitch', polygons: sq(15, 15, 20) }],
      water: [{ polygons: sq(60, 15, 15) }],
      roads: [{ kind: 'tertiary', polygons: sq(45, 0, 8) }],
      bridges: [],
      buildings: [{ id: '1', tags: { building: 'yes' }, polygons: sq(20, 60, 15) }],
      trees: [{ x: 30, z: 30 }],
    };
    const mm = new Minimap(makeCanvas(), data);
    for (const washed of ['#a7b28b', '#b2bf93', '#b9c49b', '#b3bc88', '#b5bd9c']) {
      assert.equal(fills.includes(washed), false, `washed color ${washed} should not appear`);
    }
    const relLum = (hex) => {
      const ch = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const contrast = (a, b) => {
      const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const [exterior, campus, pitch, water, road, building] = fills;
    assert.notEqual(exterior, campus);
    assert.ok(contrast(campus, building) >= 2.5, `campus ${campus} vs building ${building} contrast too low`);
    assert.ok(contrast(campus, pitch) >= 1.4, `campus ${campus} vs pitch ${pitch} contrast too low`);
    assert.ok(contrast(campus, water) >= 1.2, `campus ${campus} vs water ${water} contrast too low`);
    assert.ok(road && road !== campus);
    const drawStart = fills.length;
    mm.draw({ x: 50, z: 50 }, 0, {});
    assert.equal(fills[drawStart], exterior, 'draw clear fill matches exterior background');
  } finally {
    globalThis.document = prevDoc;
  }
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /#minimap\{[^}]*background:#182c26/);
});

test('location status card uses a translucent HUD panel instead of an unstyled overlay', () => {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const touch = readFileSync(new URL('../src/ui/touch.css', import.meta.url), 'utf8');
  assert.match(css, /\.location-banner\{[^}]*background:#17362fe6/);
  assert.match(css, /\.location-banner\{[^}]*border:1px solid #e2e9d144/);
  assert.doesNotMatch(css, /\.location-banner\{[^}]*background:#94ad99/);
  assert.match(css, /\.location-banner\.is-faded\{opacity:\.88\}/);
  assert.match(touch, /body\.touch-device \.location-banner\{[^}]*max-width:190px/);
});
