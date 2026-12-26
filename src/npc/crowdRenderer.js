import * as THREE from 'three';
import { createStudent, animateStudent } from '../player/character.js';

const SHIRTS = [
  0x7ba4c7, 0xedeae2, 0x4f6647, 0x7d303c, 0x284361, 0x67856d,
  0x767c84, 0xbc9143, 0x5c7d6d, 0x344a63, 0x9b5a42, 0xd4d9df,
  0x3c6368, 0x844c5e, 0x4a5568, 0x87997a, 0x2c3847, 0xa86c52,
];
const SKINS = [0x97603c, 0xa66f48, 0xb9825a, 0xc58e67, 0x8e5938, 0xc89068];
const TROUSERS = [0x222e42, 0x34383f, 0x9c8b6e, 0x355070, 0x6b6f75, 0x23252a, 0x48523d, 0x283a50, 0xbcb19b];
const BAGS = [0x3b424c, 0x6f5841, 0x243447, 0x6b323a, 0x4b5c43, 0x25282e, 0x52453b];
const HAIR = [0x141210, 0x1a1512, 0x221a14, 0x18171a, 0x2a231d];
const CAPS = [0xf2ece0, 0xded4be, 0x2d4a3e, 0x2b3340];
const SCARVES = [0xdfd5c2, 0x8d5e63, 0x4b6345, 0x2e4a5e, 0x6b3a55, 0x1e2024, 0x9e8b76, 0x236b6f];
const CROWD_STYLES = [
  { outfit: 'shirt',  headwear: 'hair',  hasBag: true,  tucked: false, longSleeve: false },
  { outfit: 'shirt',  headwear: 'hair',  hasBag: false, tucked: true,  longSleeve: true  },
  { outfit: 'polo',   headwear: 'hair',  hasBag: true,  tucked: false, longSleeve: false },
  { outfit: 'modest', headwear: 'hijab', hasBag: true,  tucked: false, longSleeve: true  },
  { outfit: 'tshirt', headwear: 'hair',  hasBag: false, tucked: false, longSleeve: false },
  { outfit: 'polo',   headwear: 'hair',  hasBag: false, tucked: true,  longSleeve: false },
  { outfit: 'shirt',  headwear: 'hair',  hasBag: true,  tucked: false, longSleeve: true  },
  { outfit: 'abaya',  headwear: 'hijab', hasBag: false, tucked: false, longSleeve: true  },
  { outfit: 'tshirt', headwear: 'hair',  hasBag: true,  tucked: false, longSleeve: false },
  { outfit: 'shirt',  headwear: 'hair',  hasBag: false, tucked: true,  longSleeve: false },
];

/** Animated rigs are drawn as three instanced primitive batches. */
export class CrowdRenderer {
  constructor(agents, { riggedLod = null } = {}) {
    this.agents = agents; this.time = 0; this.group = new THREE.Group(); this.group.name = 'campus-pedestrians';
    this.riggedLod = riggedLod; this.riggedGroup = riggedLod?.group ?? null;
    this.view = null; this.frustum = new THREE.Frustum(); this.projection = new THREE.Matrix4(); this.sphere = new THREE.Sphere(new THREE.Vector3(), 1.2);
    this.renderedAgents = agents.length;
    this.material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .9 });
    this.slots = { box: [], head: [], hair: [] }; this.batches = {};
    agents.forEach((agent, index) => {
      const style = CROWD_STYLES[index % CROWD_STYLES.length];
      const shirt = style.outfit === 'abaya'
        ? [0x1c1d22, 0x2d2430, 0x24302c, 0x3b2c2a][index % 4]
        : SHIRTS[(index * 7 + 3) % SHIRTS.length];
      const rig = createStudent({
        style,
        palette: {
          shirt,
          skin: SKINS[(index * 5 + 1) % SKINS.length],
          navy: TROUSERS[(index * 3 + 2) % TROUSERS.length],
          bag: BAGS[(index * 5 + 3) % BAGS.length],
          hair: HAIR[index % HAIR.length],
          cap: CAPS[index % CAPS.length],
          scarf: style.outfit === 'abaya' ? shirt : SCARVES[(index * 3 + 1) % SCARVES.length],
        },
      });
      rig.group.scale.setScalar(.95 + (index % 4) * .025); agent.rig = rig;
      rig.group.traverse(mesh => {
        if (!mesh.isMesh) return;
        const p = mesh.geometry.parameters, type = mesh.geometry.type === 'BoxGeometry' ? 'box' : p.thetaLength < 3 ? 'hair' : 'head';
        const scale = type === 'box' ? [p.width, p.height, p.depth] : [p.radius, p.radius, p.radius];
        this.slots[type].push({ agent, mesh, color: mesh.material.color, scale: new THREE.Matrix4().makeScale(...scale), matrix: new THREE.Matrix4() });
      });
    });
    const geometries = { box: new THREE.BoxGeometry(1, 1, 1), head: new THREE.SphereGeometry(1, 8, 6), hair: new THREE.SphereGeometry(1, 8, 6, 0, Math.PI * 2, 0, Math.PI * .48) };
    for (const type of Object.keys(this.slots)) {
      const batch = new THREE.InstancedMesh(geometries[type], this.material, this.slots[type].length);
      batch.name = `pedestrian-${type}-instances`; batch.castShadow = batch.receiveShadow = true;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.slots[type].forEach((slot, i) => batch.setColorAt(i, slot.mesh.material.color));
      this.batches[type] = batch; this.group.add(batch);
    }
    this.update(0);
  }
  setView(view) { this.view = view; }
  update(dt) {
    this.time += Math.max(0, Math.min(dt, .1));
    const camera = this.view?.camera, viewer = this.view?.position;
    if (camera) { camera.updateMatrixWorld(); this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.projection); }
    this.renderedAgents = 0;
    for (const agent of this.agents) {
      const rig = agent.rig;
      const distance = viewer ? Math.hypot(agent.position.x - viewer.x, agent.position.z - viewer.z) : 0;
      this.sphere.center.copy(agent.position); this.sphere.center.y += .9;
      rig.renderActive = distance < 280 && (!camera || this.frustum.intersectsSphere(this.sphere));
      if (!rig.renderActive) continue;
      this.renderedAgents++;
      rig.animationElapsed = (rig.animationElapsed ?? 0) + Math.max(0, dt);
      const interval = distance < 80 ? 0 : distance < 160 ? .05 : .12;
      const animate = !dt || !rig.pose || rig.animationElapsed + 1e-6 >= interval;
      rig.group.position.copy(agent.position);
      const turnTowardVan = agent.lookYaw != null && (agent.reactionState === 'startled' || agent.yielding);
      const facing = turnTowardVan ? agent.lookYaw : agent.activityLookYaw ?? agent.yaw;
      const current = rig.renderYaw ?? agent.yaw;
      rig.renderYaw = current + Math.atan2(Math.sin(facing - current), Math.cos(facing - current))
        * (dt > 0 ? 1 - Math.exp(-7 * Math.min(dt, .1)) : 1);
      rig.group.rotation.y = rig.renderYaw;
      if (!animate) { rig.group.updateMatrixWorld(true); continue; }
      const animationDt = Math.min(.1, rig.animationElapsed); rig.animationElapsed = 0;
      const state = agent.reactionState;
      const target = state === 'fallen' ? 1 : state === 'recover' ? Math.min(1, agent.reactionTime / Math.max(.01, agent.reactionDuration)) : 0;
      rig.reactionBlend = THREE.MathUtils.lerp(rig.reactionBlend ?? 0, target, dt > 0 ? 1 - Math.exp(-12 * Math.min(dt, .1)) : 1);
      if (this.riggedLod?.isRigged(agent.id)) { rig.group.updateMatrixWorld(true); continue; }
      const visualSpeed = Math.max(agent.speed, agent.avoidSpeed ?? 0);
      animateStudent(rig, { speed: visualSpeed, grounded: true, turnRate: agent.turnRate ?? 0, motionState: visualSpeed > .08 ? 'walk' : 'idle' }, this.time + agent.id * .47, animationDt);
      const fallen = rig.reactionBlend;
      const startle = state === 'startled' ? Math.min(1, agent.reactionTime / .3) * (agent.reactionStrength ?? 1) : 0;
      const stumble = state === 'stumble' ? Math.sin((1 - agent.reactionTime / Math.max(.01, agent.reactionDuration)) * Math.PI) * (agent.reactionStrength ?? 1) : 0;
      rig.body.position.y += fallen * .23 - stumble * .045;
      rig.body.rotation.x += stumble * .36;
      rig.body.rotation.z += fallen * 1.28 + stumble * .18;
      rig.arms[0].rotation.x -= startle * .8 + stumble * .55;
      rig.arms[1].rotation.x -= startle * .9 + stumble * .35;
      rig.arms[0].rotation.z = -.045 - startle * .55 - fallen * .6;
      rig.arms[1].rotation.z = .045 + startle * .55 + fallen * .4;
      rig.legs[0].rotation.x += stumble * .4 - fallen * .35;
      rig.legs[1].rotation.x -= stumble * .35 - fallen * .25;
      rig.knees[0].rotation.x += fallen * .6;
      rig.knees[1].rotation.x += fallen * .5;
      if (agent.behavior === 'conversation' && !agent.reactionTime && !agent.yielding) {
        const gesture = Math.sin(this.time * 2.3 + agent.id) * .14;
        rig.arms[agent.id % 2].rotation.x -= .45 + gesture;
        rig.arms[agent.id % 2].rotation.z += (agent.id % 2 ? 1 : -1) * .14;
      }
      const look = agent.lookYaw == null ? 0 : Math.atan2(Math.sin(agent.lookYaw - rig.renderYaw), Math.cos(agent.lookYaw - rig.renderYaw));
      rig.lookAngle = THREE.MathUtils.lerp(rig.lookAngle ?? 0, THREE.MathUtils.clamp(look, -.7, .7), dt > 0 ? 1 - Math.exp(-8 * Math.min(dt, .1)) : 1);
      rig.head.rotation.y = rig.hair.rotation.y = rig.lookAngle;
      rig.group.updateMatrixWorld(true);
    }
    const riggedIds = this.riggedLod
      ? this.riggedLod.update(dt, this.agents, {
        viewer,
        isVisible: agent => Boolean(agent.rig?.renderActive),
        getRenderState: agent => ({
          renderYaw: agent.rig?.renderYaw ?? agent.yaw,
          lookYawOffset: agent.rig?.lookAngle ?? 0,
          reactionBlend: agent.rig?.reactionBlend ?? 0,
          reactionState: agent.reactionState,
          reactionTime: agent.reactionTime,
          reactionDuration: agent.reactionDuration,
          reactionStrength: agent.reactionStrength,
        }),
      })
      : null;
    for (const [type, slots] of Object.entries(this.slots)) {
      const batch = this.batches[type];
      let index = 0;
      for (const slot of slots) {
        if (!slot.agent.rig.renderActive || riggedIds?.has(slot.agent.id)) continue;
        slot.matrix.multiplyMatrices(slot.mesh.matrixWorld, slot.scale);
        batch.setMatrixAt(index, slot.matrix); batch.setColorAt(index++, slot.color);
      }
      batch.count = index; batch.visible = index > 0;
      batch.instanceMatrix.needsUpdate = true; if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
      if (index) batch.computeBoundingSphere();
    }
  }
  dispose() {
    this.riggedLod?.dispose();
    const geometries = new Set(), materials = new Set([this.material]);
    for (const a of this.agents) a.rig.group.traverse(o => { if (o.geometry) geometries.add(o.geometry); if (o.material) materials.add(o.material); });
    Object.values(this.batches).forEach(batch => geometries.add(batch.geometry));
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); this.group.clear();
  }
}
