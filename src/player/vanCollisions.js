import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';
import { CollisionWorld } from './collision.js';

// The same two simple volumes used by ElectricVan.createParkedCollider().
// Keep one local-space octree and move the capsule into each van's frame.
const proxy = new Group();
const material = new MeshBasicMaterial();
for (const [size, center] of [
  [[1.58, .88, 1.74], [0, .44, .92]],
  [[.46, 1.22, 1.5], [0, .61, -.72]],
]) {
  const mesh = new Mesh(new BoxGeometry(...size), material);
  mesh.position.set(...center);
  proxy.add(mesh);
}
const localWorld = new CollisionWorld(proxy);
for (const mesh of proxy.children) mesh.geometry.dispose();
material.dispose();

const busWorlds = new Map();
const shuttleWorlds = new Map();
function vehicleWorld(van) {
  if (van.isScooter) {
    const he = van.colliderHalfExtents ?? { x: van.config?.halfWidth ?? 0.36, y: (van.config?.height ?? 1.18) * 0.5, z: van.config?.halfLength ?? 0.89 };
    const ctr = van.colliderCenter ?? { x: 0, y: he.y, z: 0.024 };
    const key = `scooter:${he.x},${he.y},${he.z},${ctr.x},${ctr.y},${ctr.z}`;
    if (!shuttleWorlds.has(key)) {
      const hull = new Mesh(new BoxGeometry(he.x * 2, he.y * 2, he.z * 2), new MeshBasicMaterial());
      hull.position.set(ctr.x, ctr.y, ctr.z);
      shuttleWorlds.set(key, new CollisionWorld(hull));
      hull.geometry.dispose(); hull.material.dispose();
    }
    return shuttleWorlds.get(key);
  }
  if (van.isShuttle || van.isStatic) {
    const { halfWidth, height = 2.05, front, rear } = van.config;
    const key = `${halfWidth},${height},${front},${rear}`;
    if (!shuttleWorlds.has(key)) {
      const hull = new Mesh(new BoxGeometry(halfWidth * 2, height, front + rear), new MeshBasicMaterial());
      hull.position.set(0, height * 0.5, (rear - front) / 2);
      shuttleWorlds.set(key, new CollisionWorld(hull));
      hull.geometry.dispose(); hull.material.dispose();
    }
    return shuttleWorlds.get(key);
  }
  if (!van.isBus) return localWorld;
  const { halfWidth, front, rear } = van.config;
  const key = `${halfWidth},${front},${rear}`;
  if (!busWorlds.has(key)) {
    // Match DoubleDeckerBus.createParkedCollider(), in the bus's local frame.
    const hull = new Mesh(new BoxGeometry(halfWidth * 2, 4.2, front + rear), new MeshBasicMaterial());
    hull.position.set(0, 2.1, (rear - front) / 2);
    busWorlds.set(key, new CollisionWorld(hull));
    hull.geometry.dispose(); hull.material.dispose();
  }
  return busWorlds.get(key);
}

function toLocal(point, van, cosine, sine) {
  const x = point.x - van.position.x, z = point.z - van.position.z;
  return new Vector3(cosine * x - sine * z, point.y - van.position.y, sine * x + cosine * z);
}
function toWorld(point, van, cosine, sine) {
  return new Vector3(van.position.x + cosine * point.x + sine * point.z,
    van.position.y + point.y, van.position.z - sine * point.x + cosine * point.z);
}

/** Resolve against a live van, including its current heading and forward motion. */
export function resolveVanCapsule(capsule, velocity, van) {
  if (!van?.position) return { grounded: false, impact: 0 };
  const yaw = van.yaw ?? 0, cosine = Math.cos(yaw), sine = Math.sin(yaw);
  const local = new Capsule(toLocal(capsule.start, van, cosine, sine), toLocal(capsule.end, van, cosine, sine), capsule.radius);
  const speed = Number.isFinite(van.speed) ? van.speed : 0;
  const vanVX = -sine * speed, vanVZ = -cosine * speed;
  const relativeX = velocity.x - vanVX, relativeZ = velocity.z - vanVZ;
  const localVelocity = new Vector3(cosine * relativeX - sine * relativeZ, velocity.y,
    sine * relativeX + cosine * relativeZ);
  const before = localVelocity.clone();
  const grounded = vehicleWorld(van).resolve(local, localVelocity);
  capsule.start.copy(toWorld(local.start, van, cosine, sine));
  capsule.end.copy(toWorld(local.end, van, cosine, sine));
  velocity.set(cosine * localVelocity.x + sine * localVelocity.z + vanVX,
    localVelocity.y, -sine * localVelocity.x + cosine * localVelocity.z + vanVZ);
  const impact = Math.max(0, before.length() - localVelocity.length());
  return { grounded, impact };
}
