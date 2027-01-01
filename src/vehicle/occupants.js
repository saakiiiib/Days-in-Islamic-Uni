import * as THREE from 'three';
import { createStudent } from '../player/character.js';

const SHIRTS = [0xe5d7ac, 0x4b858b, 0xa95f55, 0x709364, 0xd6a85a, 0x687caa, 0x886c9b, 0xc2c5aa];
const SKINS = [0x9c633d, 0xb97b50, 0x835337, 0xc08c63];
const DRIVER_ROOT = new THREE.Vector3(0, .67, -.43);
// Passenger sits sideways on front-left deck edge facing -X with knees bent cleanly outside the rail.
// Procedural fallback rig has hipY ~0.77; skinned hujur-hero.glb Seated clip has Hips.y=0.55, Thigh.y=0.515, Shin.z=+0.385.
const PASSENGER_ROOT = new THREE.Vector3(-0.46, 0.20, 0.30);
const SKINNED_PASSENGER_ROOT = new THREE.Vector3(-0.44, 0.405, 0.38);
const PASSENGER_YAW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

export function passengerWorldPosition(van, target = new THREE.Vector3(), { isSkinnedHero = false } = {}) {
  // Physics can advance between rendered frames; keep the seat transform current.
  if (van.position) van.group.position.copy(van.position);
  if (Number.isFinite(van.yaw)) van.group.rotation.set(0, van.yaw, 0);
  const body = van.model?.body ?? van.group; body.updateWorldMatrix(true, false);
  return body.localToWorld(target.copy(isSkinnedHero ? SKINNED_PASSENGER_ROOT : PASSENGER_ROOT));
}

/** Pose the existing character rig as a seated driver or sideways passenger without mutating shared geometry. */
export function poseSeatedStudent(rig, { driver = false, steering = 0 } = {}) {
  rig.pose = null;
  rig.setSeated?.(!driver);

  if (!driver && rig.isSkinnedHero && rig.skinnedHero) {
    if (rig.visual) {
      rig.visual.position.set(0, 0, 0);
      rig.visual.rotation.set(0, Math.PI, 0);
    }
    return;
  }

  if (!driver && rig.isCampusRig) {
    rig.body.position.set(0, 0, 0);
    rig.body.rotation.set(0.05, 0, 0);
    const thighLegs = rig.campusLegs ?? rig.legs;
    for (let side = 0; side < 2; side++) {
      const arm = rig.arms[side], leg = thighLegs[side], knee = rig.knees[side];
      arm.rotation.set(-1.02, 0, side ? 0.14 : -0.14);
      leg.rotation.set(-1.62, 0, side ? -0.04 : 0.04);
      knee?.rotation.set(1.50, 0, 0);
    }
    return;
  }

  const lean = driver ? -.55 : -.06;
  // Rotate around the hip at local Y=.77, so the saddle/deck remains under it.
  rig.body.position.set(0, .77 * (1 - Math.cos(lean)), -.77 * Math.sin(lean));
  rig.body.rotation.set(lean, driver ? THREE.MathUtils.clamp(steering * .1, -.05, .05) : 0, 0);
  for (let side = 0; side < 2; side++) {
    const arm = rig.arms[side], leg = rig.legs[side], knee = rig.knees[side];
    arm.rotation.set(driver ? 1.38 + (side ? -steering : steering) * .08 : .68, 0, driver ? (side ? .22 : -.22) : (side ? .12 : -.12));
    leg.rotation.set(driver ? 1.15 : 1.62, 0, side ? .035 : -.035);
    knee.rotation.set(driver ? -1.16 : -1.50, 0, 0);
  }
}

/** Eight permanent visible drivers share only three draw calls; optional shuttles add RHD drivers at Seat_Driver_RHD. */
export class VanOccupants {
  constructor(vans, player, { render = true, shuttles = [] } = {}) {
    this.vans = Array.from(vans);
    this.shuttles = Array.from(shuttles);
    this.player = player;
    this.group = new THREE.Group();
    this.group.name = 'van-occupants';
    this.drivers = [];
    this.shuttleDrivers = [];
    this.batches = {};
    this.slots = { box: [], head: [], hair: [] };
    this.wasDriving = false;
    this.render = render;
    this._seatPos = new THREE.Vector3();
    this._seatQuat = new THREE.Quaternion();

    if (render) {
      this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .9 });
      for (let index = 0; index < this.vans.length; index++) {
        const rig = createStudent({ palette: {
          shirt: SHIRTS[index % SHIRTS.length], skin: SKINS[index % SKINS.length],
          navy: index % 3 ? 0x304050 : 0x59504b, bag: index % 2 ? 0x6f5845 : 0x425e57,
        } });
        rig.group.position.copy(DRIVER_ROOT);
        this.drivers.push(rig);
        rig.group.traverse(mesh => {
          if (!mesh.isMesh) return;
          const p = mesh.geometry.parameters;
          const type = mesh.geometry.type === 'BoxGeometry' ? 'box' : p.thetaLength < 3 ? 'hair' : 'head';
          const size = type === 'box' ? [p.width, p.height, p.depth] : [p.radius, p.radius, p.radius];
          this.slots[type].push({ driver: index, isShuttle: false, mesh, scale: new THREE.Matrix4().makeScale(...size), matrix: new THREE.Matrix4() });
        });
      }
      // Fold visible RHD shuttle drivers into the exact same 3 InstancedMesh batches (0 extra draw calls).
      for (let i = 0; i < this.shuttles.length; i++) {
        const rig = createStudent({
          palette: {
            shirt: 0xf4f4ee,
            skin: SKINS[(i + 1) % SKINS.length],
            navy: 0x1d4e46,
            bag: 0x2ec4b6,
          },
        });
        rig.group.name = `shuttle-driver-${i + 1}`;
        this.shuttleDrivers.push(rig);
        rig.group.traverse(mesh => {
          if (!mesh.isMesh) return;
          const p = mesh.geometry.parameters;
          const type = mesh.geometry.type === 'BoxGeometry' ? 'box' : p.thetaLength < 3 ? 'hair' : 'head';
          const size = type === 'box' ? [p.width, p.height, p.depth] : [p.radius, p.radius, p.radius];
          this.slots[type].push({ driver: i, isShuttle: true, mesh, scale: new THREE.Matrix4().makeScale(...size), matrix: new THREE.Matrix4() });
        });
      }
      const geometries = {
        box: new THREE.BoxGeometry(1, 1, 1),
        head: new THREE.SphereGeometry(1, 8, 6),
        hair: new THREE.SphereGeometry(1, 8, 6, 0, Math.PI * 2, 0, Math.PI * .48),
      };
      for (const type of Object.keys(this.slots)) {
        const batch = new THREE.InstancedMesh(geometries[type], this.material, this.slots[type].length);
        batch.name = `van-driver-${type}-instances`;
        batch.castShadow = batch.receiveShadow = true;
        batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.slots[type].forEach((slot, i) => batch.setColorAt(i, slot.mesh.material.color));
        this.batches[type] = batch;
        this.group.add(batch);
      }
      // The rigs are only transform hierarchies; their individual meshes never reach the GPU.
      const unusedGeometries = new Set(), unusedMaterials = new Set();
      for (const rig of [...this.drivers, ...this.shuttleDrivers]) rig.group.traverse(o => {
        if (o.geometry) unusedGeometries.add(o.geometry);
        if (o.material) unusedMaterials.add(o.material);
      });
      unusedGeometries.forEach(g => g.dispose());
      unusedMaterials.forEach(m => m.dispose());
    }
    this.update(0, { driving: false });
  }

  update(dt, session) {
    if (this.render) {
      for (let index = 0; index < this.drivers.length; index++) {
        const van = this.vans[index], rig = this.drivers[index];
        poseSeatedStudent(rig, { driver: true, steering: van.steering ?? 0 });
        rig.group.updateMatrixWorld(true);
        (van.model?.body ?? van.group).updateWorldMatrix(true, false);
      }
      for (let i = 0; i < this.shuttleDrivers.length; i++) {
        const shuttle = this.shuttles[i];
        const rig = this.shuttleDrivers[i];
        shuttle.seatWorldTransform('Seat_Driver_RHD', this._seatPos, this._seatQuat);
        rig.group.position.set(this._seatPos.x, this._seatPos.y - 0.62, this._seatPos.z);
        rig.group.quaternion.copy(this._seatQuat);
        poseSeatedStudent(rig, { driver: true, steering: shuttle.steering ?? 0 });
        rig.group.updateMatrixWorld(true);
      }
      for (const [type, slots] of Object.entries(this.slots)) {
        const batch = this.batches[type];
        for (let i = 0; i < slots.length; i++) {
          const slot = slots[i];
          if (slot.isShuttle) {
            slot.matrix.multiplyMatrices(slot.mesh.matrixWorld, slot.scale);
          } else {
            const body = this.vans[slot.driver].model?.body ?? this.vans[slot.driver].group;
            slot.matrix.multiplyMatrices(body.matrixWorld, slot.mesh.matrixWorld).multiply(slot.scale);
          }
          batch.setMatrixAt(i, slot.matrix);
        }
        batch.instanceMatrix.needsUpdate = true;
        batch.computeBoundingSphere();
      }
    }

    if (session?.driving && session.van) {
      if (session.van.isScooter) {
        // ScooterController + scooterPose.js own hero transform, seated clip, and 2-bone arm IK.
        this.wasDriving = true;
        return;
      }
      const isSkinned = Boolean(this.player.rig?.isSkinnedHero && this.player.rig?.skinnedHero);
      if (session.van.isShuttle && session.van.seatWorldTransform) {
        session.van.seatWorldTransform('Seat_Front_L', this._seatPos, this._seatQuat);
        this.player.group.position.set(this._seatPos.x, this._seatPos.y - (isSkinned ? 0.44 : 0.62), this._seatPos.z);
        this.player.group.quaternion.copy(this._seatQuat);
      } else {
        const body = session.van.model?.body ?? session.van.group;
        body.updateWorldMatrix(true, false);
        passengerWorldPosition(session.van, this.player.group.position, { isSkinnedHero: isSkinned });
        body.getWorldQuaternion(this.player.group.quaternion);
        if (!session.van.isBus) {
          this.player.group.quaternion.multiply(PASSENGER_YAW);
        }
      }
      this.player.group.visible = true;
      poseSeatedStudent(this.player.rig);
      if (isSkinned) {
        // Advance the AnimationMixer while driving so Seated clip blends to 1.0 and stays animated!
        const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0.01667;
        this.player.rig.skinnedHero.update(safeDt, { speed: 0, seated: true });
      }
      this.wasDriving = true;
    } else if (this.wasDriving) {
      this.player.rig.setSeated?.(false);
      for (const limb of this.player.rig.campusLegs ?? []) limb.rotation.set(0, 0, 0);
      if (this.player.rig.isCampusRig) {
        for (const knee of this.player.rig.knees ?? []) knee.rotation.set(0, 0, 0);
      }
      if (!this.player.dismount) {
        // On-foot animation owns the rig again after the dismount completes.
        this.player.rig.pose = null;
        this.player.rig.body.position.set(0, 0, 0);
        this.player.rig.body.rotation.set(0, 0, 0);
        for (const limb of [
          ...this.player.rig.arms,
          ...this.player.rig.legs,
          ...this.player.rig.knees,
        ]) limb.rotation.set(0, 0, 0);
        this.wasDriving = false;
      }
    }
  }

  dispose() {
    for (const batch of Object.values(this.batches)) batch.geometry.dispose();
    this.material?.dispose();
    const g = new Set(), m = new Set();
    for (const rig of this.shuttleDrivers) rig.group.traverse(o => {
      if (o.geometry) g.add(o.geometry);
      if (o.material) m.add(o.material);
    });
    g.forEach(item => item.dispose());
    m.forEach(item => item.dispose());
    this.shuttleDrivers.length = 0;
    this.group.clear();
  }
}
