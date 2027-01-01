import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { rectangleFootprint, worldToLocal } from '../../navigation/campusQueries.js';
import {
  SCOOTER_CONFIG,
  SCOOTER_STATES,
  resolveScooterModelUrl,
  deriveScooterPlacement,
} from './scooterConfig.js';
import { stepScooterPhysics, findDismountSpot } from './scooterPhysics.js';
import { inspectHeroBones, applyScooterRiderPose, clearScooterRiderPose } from './scooterPose.js';

const _STEER_AXIS_Y = new THREE.Vector3(0, 1, 0);
const _WHEEL_AXIS_X = new THREE.Vector3(1, 0, 0);
const _tmpSteerQuat = new THREE.Quaternion();
const _tmpFrontSpinQuat = new THREE.Quaternion();
const _tmpRearSpinQuat = new THREE.Quaternion();
const _tmpGripL = new THREE.Vector3();
const _tmpGripR = new THREE.Vector3();

function disposeObjectTree(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  const texs = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geos.add(obj.geometry);
    for (const mat of [obj.material].flat().filter(Boolean)) {
      mats.add(mat);
      for (const val of Object.values(mat)) {
        if (val?.isTexture) texs.add(val);
      }
    }
  });
  texs.forEach(t => { t.image?.close?.(); t.dispose?.(); });
  mats.forEach(m => m.dispose?.());
  geos.forEach(g => g.dispose?.());
}

function applyScooterShadowFlags(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
  });
}

/**
 * Bind GLB nodes and capture exact rest quaternions so steering Y-rotation
 * preserves the +22 deg rake and front wheel X-spin preserves its -22 deg un-rake.
 */
export function bindScooterRig(root) {
  const byName = name => root?.getObjectByName?.(name) ?? null;
  const bodyChassis = byName('Body_Chassis');
  const steeringAssembly = byName('Steering_Assembly');
  const wheelFront = byName('Wheel_Front');
  const wheelRear = byName('Wheel_Rear');
  const missing = [];
  if (!bodyChassis) missing.push('Body_Chassis');
  if (!steeringAssembly) missing.push('Steering_Assembly');
  if (!wheelFront) missing.push('Wheel_Front');
  if (!wheelRear) missing.push('Wheel_Rear');
  if (missing.length) {
    console.warn('[Scooter] Missing expected GLB nodes:', missing);
  }
  return {
    bodyChassis,
    steeringAssembly,
    steeringBaseQuat: steeringAssembly ? steeringAssembly.quaternion.clone() : new THREE.Quaternion(),
    wheelFront,
    frontWheelBaseQuat: wheelFront ? wheelFront.quaternion.clone() : new THREE.Quaternion(),
    wheelRear,
    rearWheelBaseQuat: wheelRear ? wheelRear.quaternion.clone() : new THREE.Quaternion(),
  };
}

/**
 * Synchronous placeholder matching exact suzuki_access_125.glb hierarchy & rest quaternions
 * so headless Node tests and frame-0 renders before GLB finishes work seamlessly.
 */
export function createScooterPlaceholderModel() {
  const group = new THREE.Group();
  group.name = 'suzuki-access-125';
  const bodyTilt = new THREE.Group();
  bodyTilt.name = 'scooter-body-tilt';
  group.add(bodyTilt);

  const root = new THREE.Group();
  root.name = 'Access125_Root';
  bodyTilt.add(root);

  const bodyChassis = new THREE.Group();
  bodyChassis.name = 'Body_Chassis';
  const bodyGeo = new THREE.BoxGeometry(0.46, 0.72, 1.56);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2b7a78, roughness: 0.45, metalness: 0.25 });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'Body_Chassis_Mesh';
  bodyMesh.position.set(0, 0.50, 0.12);
  bodyMesh.castShadow = bodyMesh.receiveShadow = true;
  bodyChassis.add(bodyMesh);
  root.add(bodyChassis);

  const steeringAssembly = new THREE.Group();
  steeringAssembly.name = 'Steering_Assembly';
  steeringAssembly.position.set(
    SCOOTER_CONFIG.steeringPivot.x,
    SCOOTER_CONFIG.steeringPivot.y,
    SCOOTER_CONFIG.steeringPivot.z
  );
  steeringAssembly.quaternion.setFromAxisAngle(_WHEEL_AXIS_X, SCOOTER_CONFIG.steeringRakeRad);

  const barGeo = new THREE.BoxGeometry(0.70, 0.05, 0.05);
  const barMat = new THREE.MeshStandardMaterial({ color: 0x222628, roughness: 0.7 });
  const barMesh = new THREE.Mesh(barGeo, barMat);
  barMesh.name = 'Steering_Mesh';
  barMesh.position.set(0, 0.1910, 0.0033);
  barMesh.castShadow = barMesh.receiveShadow = true;
  steeringAssembly.add(barMesh);

  const wheelFront = new THREE.Group();
  wheelFront.name = 'Wheel_Front';
  // Exact inverse local offset placing front axle at world (0, 0.220, -0.6325) under +22 deg rake
  wheelFront.position.set(0, -0.5867921113967896, 0.0024981945753097534);
  wheelFront.quaternion.setFromAxisAngle(_WHEEL_AXIS_X, -SCOOTER_CONFIG.steeringRakeRad);
  const frontGeo = new THREE.CylinderGeometry(SCOOTER_CONFIG.frontWheelRadius, SCOOTER_CONFIG.frontWheelRadius, 0.095, 16);
  frontGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.92 });
  const frontMesh = new THREE.Mesh(frontGeo, wheelMat);
  frontMesh.name = 'Wheel_Front_Mesh';
  frontMesh.castShadow = frontMesh.receiveShadow = true;
  wheelFront.add(frontMesh);
  steeringAssembly.add(wheelFront);
  root.add(steeringAssembly);

  const wheelRear = new THREE.Group();
  wheelRear.name = 'Wheel_Rear';
  wheelRear.position.set(0, SCOOTER_CONFIG.rearWheelRadius, SCOOTER_CONFIG.rearAxleZ);
  const rearGeo = new THREE.CylinderGeometry(SCOOTER_CONFIG.rearWheelRadius, SCOOTER_CONFIG.rearWheelRadius, 0.098, 16);
  rearGeo.rotateZ(Math.PI / 2);
  const rearMesh = new THREE.Mesh(rearGeo, wheelMat);
  rearMesh.name = 'Wheel_Rear_Mesh';
  rearMesh.castShadow = rearMesh.receiveShadow = true;
  wheelRear.add(rearMesh);
  root.add(wheelRear);

  const rig = bindScooterRig(root);
  let disposed = false;
  return {
    group,
    bodyTilt,
    visual: root,
    isPlaceholder: true,
    ...rig,
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeObjectTree(root);
      group.removeFromParent();
      group.clear();
    },
  };
}

/** Load suzuki_access_125.glb without batching so clearcoat materials and rigged nodes stay intact. */
export function loadScooterModel({ url, baseURL, gltfLoader } = {}) {
  const resolvedUrl = url ?? resolveScooterModelUrl(baseURL);
  const loader = gltfLoader ?? new GLTFLoader();
  return Promise.resolve()
    .then(() => loader.loadAsync(resolvedUrl))
    .then((gltf) => {
      const sceneRoot = gltf?.scene;
      if (!sceneRoot) throw new Error('Loaded suzuki_access_125.glb contains no scene');
      applyScooterShadowFlags(sceneRoot);
      const group = new THREE.Group();
      group.name = 'suzuki-access-125';
      const bodyTilt = new THREE.Group();
      bodyTilt.name = 'scooter-body-tilt';
      bodyTilt.add(sceneRoot);
      group.add(bodyTilt);
      const rig = bindScooterRig(sceneRoot);
      let disposed = false;
      return {
        group,
        bodyTilt,
        visual: sceneRoot,
        isPlaceholder: false,
        ...rig,
        dispose() {
          if (disposed) return;
          disposed = true;
          disposeObjectTree(sceneRoot);
          group.removeFromParent();
          group.clear();
        },
      };
    });
}

/**
 * Playable Suzuki Access 125 scooter controller integrating cleanly with CampusSimulation,
 * VehicleSession, TravelCamera, HUD, vanCollisions, and hybrid hero IK.
 */
export class ScooterController {
  constructor({ queries, spawn, config = {}, model } = {}) {
    this.queries = queries;
    this.config = { ...SCOOTER_CONFIG, ...config };
    this.model = model ?? createScooterPlaceholderModel();
    this.group = this.model.group;
    this.isScooter = true;
    this.isStatic = false;
    this.name = 'Suzuki Access 125';
    this.id = 'suzuki-access-125';
    this.durability = 100;
    this.autonomous = false;

    this.position = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.steering = 0;
    this.frontWheelAngle = 0;
    this.rearWheelAngle = 0;
    this.groundPitch = 0;
    this.visualLean = 0;

    this.state = SCOOTER_STATES.PARKED;
    this.stateTimer = 0;
    this.occupied = false;
    this.spawn = { ...(spawn ?? { x: 0, y: 0, z: 0, yaw: 0 }) };
    this.derivation = spawn?.derivation ?? null;
    this._placedUntouched = true;

    this._mountStart = null;
    this._exitTarget = null;
    this._exitStart = null;
    this._heroRootRef = null;
    this._heroBoneReport = null;
    this.lastPoseResult = null;
    this.reset(this.spawn);
  }

  get disabled() { return false; }

  get isActive() { return this.state !== SCOOTER_STATES.PARKED; }

  get colliderCenter() { return this.config.colliderCenter; }

  get colliderHalfExtents() { return this.config.colliderHalfExtents; }

  reset(spawn = this.spawn) {
    this.spawn = { ...spawn };
    if (spawn.derivation) this.derivation = spawn.derivation;
    const y = this.queries ? this.queries.groundHeight(spawn.x ?? 0, spawn.z ?? 0) : (spawn.y ?? 0);
    this.position.set(spawn.x ?? 0, y, spawn.z ?? 0);
    this.yaw = spawn.yaw ?? 0;
    this.speed = 0;
    this.steering = 0;
    this.frontWheelAngle = 0;
    this.rearWheelAngle = 0;
    this.groundPitch = 0;
    this.visualLean = 0;
    this.state = SCOOTER_STATES.PARKED;
    this.stateTimer = 0;
    this.occupied = false;
    this._placedUntouched = true;
    this._mountStart = null;
    this._exitTarget = null;
    this._exitStart = null;
    this.lastPoseResult = null;
    this.syncVisuals(0, null);
  }

  /** Recompute derived gate parking position while parked & untouched (e.g. after main-gate.glb loads). */
  recomputePlacement({ mapData, gateConfig, gateObstacles, avoidVehicles } = {}) {
    if (this.state !== SCOOTER_STATES.PARKED || !this._placedUntouched) return false;
    const next = deriveScooterPlacement({
      mapData,
      queries: this.queries,
      gateConfig,
      gateObstacles,
      avoidVehicles,
      cfg: this.config,
    });
    this.reset(next);
    return true;
  }

  attachGlbModel(loadedModel) {
    const parent = this.group.parent;
    const oldName = this.group.name;
    const oldModel = this.model;
    this.model = loadedModel;
    this.group = loadedModel.group;
    this.group.name = oldName;
    if (parent) {
      oldModel.group.removeFromParent();
      parent.add(this.group);
    }
    oldModel.dispose();
    this.syncVisuals(0, null);
  }

  canMount(player) {
    if (!player || this.state !== SCOOTER_STATES.PARKED) return false;
    if (!player.grounded) return false;
    const dist = Math.hypot(player.position.x - this.position.x, player.position.z - this.position.z);
    if (dist > this.config.mountRadius) return false;
    if (Math.abs(player.position.y - this.position.y) > this.config.mountHeightDiff) return false;
    if (this.queries && !this.queries.segmentClear(
      [player.position.x, player.position.z],
      [this.position.x, this.position.z],
      player.config?.radius ?? 0.32
    )) {
      return false;
    }
    return true;
  }

  beginMount(player) {
    if (!this.canMount(player)) {
      return { ok: false, reason: 'tooFar', message: '' };
    }
    this.state = SCOOTER_STATES.MOUNTING;
    this.stateTimer = 0;
    this.occupied = true;
    this._placedUntouched = false;
    this._mountStart = {
      position: player.position.clone(),
      quaternion: player.group?.quaternion?.clone?.() ?? new THREE.Quaternion().setFromAxisAngle(_STEER_AXIS_Y, player.yaw ?? 0),
    };
    player.velocity?.set?.(0, 0, 0);
    player.speed = 0;
    this.syncVisuals(0, player);
    return {
      ok: true,
      state: this.state,
      message: 'Suzuki Access 125 · W/S drive · A/D steer · SPACE brake · E dismount (≤ 1.5 m/s).',
    };
  }

  beginDismount(player, otherVehicles = []) {
    if (this.state !== SCOOTER_STATES.RIDING) {
      return { ok: false, reason: 'notRiding', message: '' };
    }
    if (Math.abs(this.speed) > this.config.dismountMaxSpeed) {
      return {
        ok: false,
        reason: 'tooFast',
        message: `Slow down to dismount (≤ ${this.config.dismountMaxSpeed.toFixed(1)} m/s).`,
      };
    }
    const spot = findDismountSpot(this, {
      queries: this.queries,
      otherVehicles,
      playerRadius: player?.config?.radius ?? 0.32,
      cfg: this.config,
    });
    if (!spot) {
      return {
        ok: false,
        reason: 'blocked',
        message: 'Cannot dismount: all sides blocked.',
      };
    }
    this.state = SCOOTER_STATES.DISMOUNTING;
    this.stateTimer = 0;
    this._exitStart = {
      position: player?.group?.position?.clone?.() ?? this.position.clone(),
      quaternion: player?.group?.quaternion?.clone?.() ?? new THREE.Quaternion().setFromAxisAngle(_STEER_AXIS_Y, this.yaw),
    };
    this._exitTarget = {
      ...spot,
      position: new THREE.Vector3(spot.x, spot.y, spot.z),
      quaternion: new THREE.Quaternion().setFromAxisAngle(_STEER_AXIS_Y, this.yaw),
    };
    return {
      ok: true,
      state: this.state,
      side: spot.side,
      exit: spot,
      message: `Dismounting Suzuki Access 125 (${spot.side}).`,
    };
  }

  update(dt, input = {}, { player = null, vans = [], onDismountComplete = null } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return { state: this.state };
    const safeDt = Math.min(dt, 0.1);

    if (this.state === SCOOTER_STATES.MOUNTING) {
      this.stateTimer += safeDt;
      if (this.stateTimer >= this.config.mountDuration) {
        this.state = SCOOTER_STATES.RIDING;
        this.stateTimer = 0;
        this._mountStart = null;
      }
      return { state: this.state };
    }

    if (this.state === SCOOTER_STATES.RIDING) {
      const physics = stepScooterPhysics(this, input, safeDt, {
        queries: this.queries,
        otherVehicles: vans,
        cfg: this.config,
      });
      return { state: this.state, ...physics };
    }

    if (this.state === SCOOTER_STATES.DISMOUNTING) {
      this.stateTimer += safeDt;
      // Gently bring residual speed to zero during step-off.
      this.speed *= Math.exp(-12 * safeDt);
      if (Math.abs(this.speed) < 0.02) this.speed = 0;
      if (this.stateTimer >= this.config.dismountDuration) {
        const exit = this._exitTarget;
        this.state = SCOOTER_STATES.PARKED;
        this.stateTimer = 0;
        this.occupied = false;
        this.steering = 0;
        this.visualLean = 0;
        this._exitStart = null;
        this._exitTarget = null;
        if (player) {
          clearScooterRiderPose(player.rig);
          if (exit) {
            player.teleport({ x: exit.x, y: exit.y, z: exit.z }, this.yaw);
            player.grounded = true;
          }
          player.group.visible = true;
        }
        onDismountComplete?.({ exit });
        return { state: this.state, dismounted: true, exit };
      }
      return { state: this.state };
    }

    return { state: this.state };
  }

  _ensureHeroBoneReport(player) {
    const root = player?.rig?.isSkinnedHero ? player.rig.skinnedHero?.root : null;
    if (!root) return null;
    if (this._heroRootRef !== root) {
      this._heroRootRef = root;
      this._heroBoneReport = inspectHeroBones(root, { log: true });
    }
    return this._heroBoneReport;
  }

  syncVisuals(dt = 0, player = null) {
    this.group.position.copy(this.position);
    this.group.rotation.set(0, this.yaw, 0);
    if (this.model.bodyTilt) {
      this.model.bodyTilt.rotation.set(this.groundPitch, 0, this.visualLean);
    }

    // Steering quaternion: copy rest (+22 deg rake) and multiply local Y steering
    if (this.model.steeringAssembly) {
      _tmpSteerQuat.setFromAxisAngle(_STEER_AXIS_Y, this.steering);
      this.model.steeringAssembly.quaternion.copy(this.model.steeringBaseQuat).multiply(_tmpSteerQuat);
    }

    // Wheel spin: copy rest quaternion (preserves Wheel_Front's -22 deg un-rake) and multiply local X spin
    if (this.model.wheelFront) {
      _tmpFrontSpinQuat.setFromAxisAngle(_WHEEL_AXIS_X, this.frontWheelAngle);
      this.model.wheelFront.quaternion.copy(this.model.frontWheelBaseQuat).multiply(_tmpFrontSpinQuat);
    }
    if (this.model.wheelRear) {
      _tmpRearSpinQuat.setFromAxisAngle(_WHEEL_AXIS_X, this.rearWheelAngle);
      this.model.wheelRear.quaternion.copy(this.model.rearWheelBaseQuat).multiply(_tmpRearSpinQuat);
    }

    this.group.updateMatrixWorld(true);

    if (!player?.rig || this.state === SCOOTER_STATES.PARKED) return;

    const steeringNode = this.model.steeringAssembly ?? this.group;
    _tmpGripL.set(this.config.gripLeftLocal.x, this.config.gripLeftLocal.y, this.config.gripLeftLocal.z);
    _tmpGripR.set(this.config.gripRightLocal.x, this.config.gripRightLocal.y, this.config.gripRightLocal.z);
    steeringNode.localToWorld(_tmpGripL);
    steeringNode.localToWorld(_tmpGripR);

    const boneReport = this._ensureHeroBoneReport(player);
    let blend = 1.0;
    let transitionFrom = null;
    let transitionTo = null;
    if (this.state === SCOOTER_STATES.MOUNTING) {
      blend = Math.min(1, this.stateTimer / Math.max(0.01, this.config.mountDuration));
      transitionFrom = this._mountStart;
    } else if (this.state === SCOOTER_STATES.DISMOUNTING) {
      blend = Math.min(1, this.stateTimer / Math.max(0.01, this.config.dismountDuration));
      transitionTo = this._exitTarget;
    }

    this.lastPoseResult = applyScooterRiderPose({
      rig: player.rig,
      bodyTilt: this.model.bodyTilt ?? this.group,
      gripLeftWorld: _tmpGripL,
      gripRightWorld: _tmpGripR,
      blend,
      steerAngle: this.steering,
      dt,
      cfg: this.config,
      boneReport,
      transitionFrom,
      transitionTo,
    });
  }

  distanceFrom(x, z) {
    const [u, v] = worldToLocal(x, z, this.position, this.yaw);
    const cfg = this.config;
    return Math.hypot(Math.max(0, Math.abs(u) - cfg.halfWidth), Math.max(0, -cfg.front - v, v - cfg.rear));
  }

  get footprint() {
    return rectangleFootprint(this.position, this.yaw, this.config);
  }

  createParkedCollider() {
    const { x: hx, y: hy, z: hz } = this.config.colliderHalfExtents;
    const { x: cx, y: cy, z: cz } = this.config.colliderCenter;
    const group = new THREE.Group();
    const material = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2), material);
    mesh.position.set(cx, cy, cz);
    group.add(mesh);
    group.position.copy(this.position);
    group.rotation.y = this.yaw;
    group.updateMatrixWorld(true);
    return group;
  }

  dispose() {
    this.model?.dispose?.();
  }
}
