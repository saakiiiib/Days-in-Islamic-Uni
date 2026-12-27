import { Vector3, Raycaster, MathUtils, Sphere } from 'three';

const _worldUp = new Vector3(0, 1, 0);
const _right = new Vector3();
const _up = new Vector3();
const _origin = new Vector3();
const _desiredTarget = new Vector3();
const _direction = new Vector3();
const _spawnVec = new Vector3();
const _tmpSphere = new Sphere();
const _whiskerOffsets = [
  [0, 0],
  [-0.24, -0.18],
  [-0.24, 0.18],
  [0.24, -0.18],
  [0.24, 0.18],
];

/** Orbiting third-person camera, looking along -Z at yaw zero. */
export class ThirdPersonCamera {
  constructor(camera, collisionGroup, { distance = 6 } = {}) {
    this.camera = camera;
    this.collisionGroup = collisionGroup;
    this.distance = distance;
    this.yaw = 0;
    this.pitch = 0.32;
    this.raycaster = new Raycaster();
    this.target = new Vector3();
    this.initialized = false;
    this.currentDistance = distance;
    this.targetHeight = 1.35;
    this.followRate = 14;
    this._shakeMag = 0;
    this._shakeTime = 0;
    this._shakeDur = 0;
    this._shakeDir = new Vector3(0, 0, 1);
    this._baseFov = Number.isFinite(camera?.fov) ? camera.fov : 60;
    this._fovKick = 0;
    this._candidates = [];
  }

  shake(magnitude = 0.03, duration = 0.16, { fovKick = 0, dir = null } = {}) {
    const mag = Math.max(0, Number(magnitude) || 0);
    const dur = Math.max(0.01, Number(duration) || 0.16);
    if (mag >= this._shakeMag || this._shakeTime >= this._shakeDur) {
      this._shakeMag = mag;
      this._shakeTime = 0;
      this._shakeDur = dur;
      if (dir) this._shakeDir.set(dir.x ?? 0, dir.y ?? 0, dir.z ?? 0).normalize();
      else this._shakeDir.set(Math.sin(this.yaw), 0.18, Math.cos(this.yaw)).normalize();
    }
    if (fovKick > this._fovKick) this._fovKick = fovKick;
  }

  reset(spawn) {
    this.yaw = spawn.yaw ?? 0;
    this.pitch = 0.32;
    this.initialized = false;
    this.currentDistance = this.distance;
    this._fovKick = 0;
    _spawnVec.set(spawn.x ?? 0, spawn.y ?? 0, spawn.z ?? 0);
    this.update(0, _spawnVec, { dx: 0, dy: 0 });
  }

  _collectCandidates(origin, direction, maxDist) {
    this._candidates.length = 0;
    if (!this.collisionGroup) return this._candidates;
    this.raycaster.set(origin, direction);
    this.raycaster.near = 0.03;
    this.raycaster.far = maxDist;
    const ray = this.raycaster.ray;
    const stack = [this.collisionGroup];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) continue;
      if (node.isMesh && node.geometry) {
        if (!node.geometry.boundingSphere) node.geometry.computeBoundingSphere();
        const bs = node.geometry.boundingSphere;
        if (bs) {
          _tmpSphere.copy(bs).applyMatrix4(node.matrixWorld);
          _tmpSphere.radius += 0.65;
          if (!ray.intersectsSphere(_tmpSphere)) continue;
          // Rough range check against ray origin
          const dist = _tmpSphere.center.distanceTo(origin) - _tmpSphere.radius;
          if (dist > maxDist) continue;
        }
        this._candidates.push(node);
        continue;
      }
      if (node.children?.length) {
        for (let i = 0; i < node.children.length; i++) stack.push(node.children[i]);
      }
    }
    return this._candidates;
  }

  obstructionDistance(target, direction, maximum) {
    if (!this.collisionGroup) return maximum;
    const far = maximum + 0.25;
    const candidates = this._collectCandidates(target, direction, far);
    if (candidates.length === 0) return maximum;

    _right.crossVectors(direction, _worldUp);
    if (_right.lengthSq() < 1e-6) _right.set(1, 0, 0);
    else _right.normalize();
    _up.crossVectors(_right, direction).normalize();

    let clearDistance = maximum;
    for (let i = 0; i < _whiskerOffsets.length; i++) {
      const [h, v] = _whiskerOffsets[i];
      _origin.copy(target).addScaledVector(_right, h).addScaledVector(_up, v);
      this.raycaster.set(_origin, direction);
      this.raycaster.near = 0.03;
      this.raycaster.far = far;
      const hits = this.raycaster.intersectObjects(candidates, false);
      if (hits.length > 0) {
        clearDistance = Math.min(clearDistance, Math.max(0.25, hits[0].distance - 0.28));
      }
    }
    return clearDistance;
  }

  update(dt, playerPosition, lookDelta = { dx: 0, dy: 0 }) {
    const safeDt = Math.max(0, dt);
    this.yaw -= (lookDelta.dx ?? 0) * 0.0025;
    this.pitch = MathUtils.clamp(this.pitch + (lookDelta.dy ?? 0) * 0.0025, 0.1, 1.05);
    _desiredTarget.set(playerPosition.x, playerPosition.y + this.targetHeight, playerPosition.z);
    if (!this.initialized) this.target.copy(_desiredTarget);
    else this.target.lerp(_desiredTarget, 1 - Math.exp(-this.followRate * safeDt));
    const cp = Math.cos(this.pitch);
    _direction.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const allowed = this.obstructionDistance(this.target, _direction, this.distance);
    if (allowed < this.currentDistance || !this.initialized) this.currentDistance = allowed;
    else this.currentDistance = MathUtils.lerp(this.currentDistance, allowed, 1 - Math.exp(-5 * safeDt));
    this.camera.position.copy(this.target).addScaledVector(_direction, this.currentDistance);
    this.camera.lookAt(this.target);

    if (this._shakeDur > 0 && this._shakeTime < this._shakeDur) {
      this._shakeTime += safeDt;
      const u = Math.min(1, this._shakeTime / this._shakeDur);
      const decay = (1 - u) * (1 - u);
      const punch = Math.sin(u * Math.PI) * decay * this._shakeMag * 1.4;
      const buzz = Math.sin(this._shakeTime * 110) * this._shakeMag * decay * 0.55;
      this.camera.position.addScaledVector(this._shakeDir, punch);
      this.camera.position.y += Math.cos(this._shakeTime * 145) * this._shakeMag * decay * 0.75;
      this.camera.position.x += buzz;
    }

    if (this._fovKick > 0.01 && typeof this.camera.updateProjectionMatrix === 'function') {
      this._fovKick *= Math.exp(-16 * safeDt);
      if (this._fovKick < 0.02) this._fovKick = 0;
      const targetFov = this._baseFov + this._fovKick;
      if (Math.abs((this.camera.fov ?? this._baseFov) - targetFov) > 0.01) {
        this.camera.fov = targetFov;
        this.camera.updateProjectionMatrix();
      }
    }

    this.camera.updateMatrixWorld();
    this.initialized = true;
  }
}
