/** Small helpers for believable van/coach bodies: a side profile extruded across the width,
 *  with real wheel arches, inset glazing and round tyres. Front points toward -Z. */
import * as THREE from 'three';

/** `top` runs front-bottom → over the roof → rear-bottom as [z, y] points; arches are cut into the sill. */
export function createShellGeometry({ top, sill, width, arches = [], bevel = 0.07 }) {
  const shape = new THREE.Shape();
  shape.moveTo(...top[0]);
  for (const point of top.slice(1)) shape.lineTo(...point);
  shape.lineTo(top.at(-1)[0], sill);
  for (const { z, y, r } of [...arches].sort((a, b) => b.z - a.z)) {
    const half = Math.sqrt(r * r - (sill - y) ** 2), start = Math.asin((sill - y) / r);
    shape.lineTo(z + half, sill);
    shape.absarc(z, y, r, start, Math.PI - start, false);
  }
  shape.lineTo(top[0][0], sill);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, curveSegments: 10,
    bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2,
  });
  geometry.translate(0, 0, -(width / 2 - bevel));
  geometry.rotateY(-Math.PI / 2); // shape x → world z, extrusion → world -x
  return geometry;
}

/** A flat polygon of [z, y] points lying on the left (-1) or right (+1) flank. */
export function createSidePanel(points, x, sign) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(sign > 0 ? -z : z, y)));
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateY(sign * Math.PI / 2);
  geometry.translate(sign * x, 0, 0);
  return geometry;
}

/** A pane spanning the width between two profile points (windscreens, rear glass), lifted off the shell. */
export function createCrossPane([z0, y0], [z1, y1], width, lift = 0.012) {
  const length = Math.hypot(z1 - z0, y1 - y0);
  const geometry = new THREE.PlaneGeometry(width, length);
  let nz = -(y1 - y0) / length, ny = (z1 - z0) / length; // outward normal for a front-to-rear edge
  geometry.rotateX(Math.atan2(-ny, nz));
  geometry.translate(0, (y0 + y1) / 2 + ny * lift, (z0 + z1) / 2 + nz * lift);
  return geometry;
}

/** Rounded tyre + steel wheel, axle along X. */
export function createRoadWheel(radius, width, tyreMaterial, rimMaterial) {
  const wheel = new THREE.Group();
  const half = width / 2;
  const profile = [[radius * 0.62, -half], [radius * 0.9, -half], [radius, -half * 0.6],
    [radius, half * 0.6], [radius * 0.9, half], [radius * 0.62, half]].map(p => new THREE.Vector2(...p));
  const tyre = new THREE.LatheGeometry(profile, 24);
  tyre.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(tyre, tyreMaterial));
  const dish = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width * 0.8, 20);
  dish.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(dish, rimMaterial));
  const hub = new THREE.CylinderGeometry(radius * 0.2, radius * 0.24, width * 1.04, 12);
  hub.rotateZ(Math.PI / 2);
  wheel.add(new THREE.Mesh(hub, rimMaterial));
  for (let i = 0; i < 6; i++) { // vent holes make the spin readable
    const a = (i / 6) * Math.PI * 2;
    const hole = new THREE.CylinderGeometry(radius * 0.085, radius * 0.085, width * 0.83, 8);
    hole.rotateZ(Math.PI / 2);
    hole.translate(0, Math.cos(a) * radius * 0.42, Math.sin(a) * radius * 0.42);
    wheel.add(new THREE.Mesh(hole, tyreMaterial));
  }
  wheel.children.forEach(mesh => { mesh.castShadow = true; });
  return wheel;
}
