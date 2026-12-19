import test from 'node:test';
import assert from 'node:assert/strict';
import { mapToMinimap, nearestPlace, headingDegrees, cardinalDirection, formatCompassHeading } from '../src/ui/minimap.js';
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
