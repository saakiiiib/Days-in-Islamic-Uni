import { worldToLocal, rectangleFootprint } from '../navigation/campusQueries.js';

/** A solid, non-drivable parked vehicle: blocks the player and traffic, never boards or moves. */
export function createParkedVehicle({ x, z, yaw = 0 }, config, y = 0) {
  const position = { x, y, z };
  return {
    isStatic: true, disabled: true, position, yaw, speed: 0, config,
    applyDamage() {},
    distanceFrom(px, pz) {
      const [u, v] = worldToLocal(px, pz, position, yaw);
      return Math.hypot(Math.max(0, Math.abs(u) - config.halfWidth), Math.max(0, -config.front - v, v - config.rear));
    },
    get footprint() { return rectangleFootprint(position, yaw, config); },
  };
}
