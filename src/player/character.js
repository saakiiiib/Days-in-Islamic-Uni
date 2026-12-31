import { createHujurCharacter, createNiqabCharacter, animateCharacterWalk, disposeCampusCharacter } from './campusCharacters.js';
import { loadHujurHeroRig } from './hujurHeroRig.js';
import * as THREE from 'three';

const RELEASED_RIGS = new WeakSet();

/** An original, metre-scaled student. The root origin is at the soles.
 * Uses strictly BoxGeometry + SphereGeometry so CrowdRenderer/VanOccupants
 * keep their 3-batch InstancedMesh contract (box, head, hair). */
export function createStudent({ palette = {}, style = {} } = {}) {
  const outfit = style.outfit ?? 'shirt'; // 'shirt' | 'polo' | 'tshirt' | 'modest' | 'abaya'
  const headwear = style.headwear ?? 'hair'; // 'hair' | 'topi' | 'hijab'
  const hasBag = style.hasBag ?? false;
  const tucked = Boolean(style.tucked);
  const group = new THREE.Group();
  group.name = 'Student';
  const materials = {
    skin: new THREE.MeshStandardMaterial({ color: 0xa6704a, roughness: 0.82 }),
    shirt: new THREE.MeshStandardMaterial({ color: 0x7ba4c7, roughness: 0.90 }),
    navy: new THREE.MeshStandardMaterial({ color: 0x26364a, roughness: 0.90 }),
    shoes: new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.82 }),
    sole: new THREE.MeshStandardMaterial({ color: 0xe6e3dc, roughness: 0.90 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x1a1614, roughness: 1 }),
    eye: new THREE.MeshStandardMaterial({ color: 0x171b1e }),
    bag: new THREE.MeshStandardMaterial({ color: 0x3b4852, roughness: 0.95 }),
    belt: new THREE.MeshStandardMaterial({ color: 0x2e2118, roughness: 0.65 }),
    cap: new THREE.MeshStandardMaterial({ color: 0xf1ece0, roughness: 0.9 }),
    scarf: new THREE.MeshStandardMaterial({ color: 0xdfd5c2, roughness: 0.92 }),
  };
  for (const [key, color] of Object.entries(palette)) materials[key]?.color.set(color);
  function box(parent, size, position, material) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }
  const body = new THREE.Group();
  group.add(body);
  // Natural slim-normal torso proportions (width 0.35m, depth 0.20m)
  const isAbaya = outfit === 'abaya';
  const isModest = outfit === 'modest';
  if (isAbaya) {
    box(body, [0.35, 0.50, 0.21], [0, 1.17, 0], materials.shirt);
    box(body, [0.38, 0.58, 0.23], [0, 0.64, 0], materials.shirt);
    box(body, [0.36, 0.16, 0.22], [0, 0.90, 0], materials.shirt);
  } else if (isModest) {
    box(body, [0.34, 0.48, 0.20], [0, 1.18, 0], materials.shirt);
    box(body, [0.37, 0.26, 0.22], [0, 0.85, 0], materials.shirt);
  } else {
    // Normal everyday university shirt / polo / t-shirt (waist-length hem!)
    box(body, [0.35, tucked ? 0.44 : 0.51, 0.20], [0, tucked ? 1.19 : 1.155, 0], materials.shirt);
    box(body, [0.33, tucked ? 0.18 : 0.13, 0.195], [0, tucked ? 0.88 : 0.855, 0], materials.navy);
    if (tucked) {
      box(body, [0.34, 0.04, 0.202], [0, 0.96, 0], materials.belt);
    }
    // Subtle collar trim for collared shirt/polo variants
    if (outfit === 'shirt' || outfit === 'polo') {
      box(body, [0.16, 0.036, 0.155], [0, 1.425, -0.002], materials.shirt);
    }
  }
  box(body, [0.095, 0.09, 0.095], [0, 1.455, 0], materials.skin);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 10, 8), materials.skin);
  head.position.set(0, 1.595, -0.004);
  head.scale.set(0.86, 1.0, 0.94);
  head.castShadow = true;
  body.add(head);
  let hair;
  if (headwear === 'hijab') {
    // Clean hijab dome tilted back (+Z) so front face/eyes (-Z) stay 100% open & unclipped
    hair = new THREE.Mesh(new THREE.SphereGeometry(0.130, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.50), materials.scarf);
    hair.position.set(0, 1.612, 0.022);
    hair.rotation.x = 0.52;
    hair.scale.set(0.95, 1.02, 1.04);
    hair.castShadow = true;
    body.add(hair);
    // Soft neck wrap tucked beneath chin
    box(body, [0.18, 0.08, 0.16], [0, 1.472, 0.012], materials.scarf);
  } else if (headwear === 'topi') {
    hair = new THREE.Mesh(new THREE.SphereGeometry(0.123, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.42), materials.cap);
    hair.position.set(0, 1.610, -0.004);
    hair.scale.set(0.90, 1.0, 0.98);
    hair.castShadow = true;
    body.add(hair);
  } else {
    hair = new THREE.Mesh(new THREE.SphereGeometry(0.122, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.48), materials.hair);
    hair.position.copy(head.position);
    hair.scale.set(0.90, 1.0, 0.97);
    hair.castShadow = true;
    body.add(hair);
  }
  box(body, [0.028, 0.016, 0.012], [-0.038, 1.608, -0.109], materials.eye);
  box(body, [0.028, 0.016, 0.012], [0.038, 1.608, -0.109], materials.eye);
  box(body, [0.026, 0.042, 0.030], [0, 1.578, -0.115], materials.skin);
  if (hasBag) {
    box(body, [0.27, 0.36, 0.135], [0, 1.175, 0.168], materials.bag);
    for (const side of [-1, 1]) {
      box(body, [0.032, 0.36, 0.018], [side * 0.105, 1.21, -0.108], materials.bag);
      box(body, [0.032, 0.022, 0.22], [side * 0.105, 1.408, 0.002], materials.bag);
    }
  }
  const longSleeve = isAbaya || isModest || Boolean(style.longSleeve);
  const arms = [], legs = [], knees = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * 0.242, 1.355, 0);
    body.add(arm);
    if (longSleeve) {
      box(arm, [0.104, 0.48, 0.114], [0, -0.225, 0], materials.shirt);
    } else {
      box(arm, [0.108, 0.22, 0.120], [0, -0.098, 0], materials.shirt);
      box(arm, [0.084, 0.28, 0.090], [0, -0.335, 0], materials.skin);
    }
    box(arm, [0.074, 0.10, 0.070], [0, -0.52, 0], materials.skin);
    arms.push(arm);
    const leg = new THREE.Group();
    leg.position.set(side * 0.092, 0.80, 0);
    body.add(leg);
    box(leg, [0.132, 0.36, 0.142], [0, -0.18, 0], isAbaya ? materials.shirt : materials.navy);
    const knee = new THREE.Group();
    knee.position.y = -0.36;
    leg.add(knee);
    box(knee, [0.116, 0.35, 0.124], [0, -0.175, 0], isAbaya ? materials.shirt : materials.navy);
    box(knee, [0.120, 0.062, 0.225], [0, -0.386, -0.038], materials.shoes);
    box(knee, [0.124, 0.024, 0.232], [0, -0.428, -0.038], materials.sole);
    legs.push(leg);
    knees.push(knee);
  }
  return { group, body, arms, legs, knees, head, hair, pose: null };
}


export function createCharacterRig(type = 'hujur', options = {}) {
  if (type === 'student') {
    return createStudent(options);
  }
  const isNiqab = type === 'niqab';
  const fallbackVisual = isNiqab
    ? createNiqabCharacter({ scale: 0.81, ...options })
    : createHujurCharacter({ scale: 0.81, ...options });
  fallbackVisual.rotation.y = Math.PI;

  const group = new THREE.Group();
  group.name = isNiqab ? 'NiqabStudent' : 'HujurStudent';
  group.add(fallbackVisual);

  const rigData = fallbackVisual.userData.campusRig;
  const rigObj = {
    group,
    body: rigData.torso,
    arms: [rigData.leftArmPivot, rigData.rightArmPivot],
    legs: [rigData.leftLegPivot, rigData.rightLegPivot],
    knees: [rigData.leftKneePivot ?? new THREE.Group(), rigData.rightKneePivot ?? new THREE.Group()],
    campusLegs: [rigData.leftHipPivotSeated ?? rigData.leftLegPivot, rigData.rightHipPivotSeated ?? rigData.rightLegPivot],
    isCampusRig: true,
    isSkinnedHero: false,
    skinnedHero: null,
    ready: Promise.resolve(false),
    setSeated: (seated) => (rigObj.skinnedHero ?? rigData).setSeated?.(seated),
    head: rigData.headPivot,
    hair: rigData.headPivot,
    visual: fallbackVisual,
    characterType: type,
    pose: null,
    _fallbackVisual: fallbackVisual,
    _disposed: false,
  };

  // Load the realistic CC0-based rigged 1.69 m Hujur GLB asynchronously for the player hero.
  // Procedural fallback renders synchronously on frame 0 and is swapped out seamlessly once ready.
  // Side-character NPCs and Niqab stay on their existing procedural helpers.
  const useSkinnedGlb = !isNiqab && options.useSkinnedHero !== false && typeof window !== 'undefined' && typeof fetch !== 'undefined';
  if (useSkinnedGlb) {
    rigObj.ready = loadHujurHeroRig(options.heroGlbUrl).then((skinned) => {
      if (!skinned) return false;
      if (rigObj._disposed) {
        skinned.dispose();
        return false;
      }
      const wasSeated = Boolean(rigObj.visual?.userData?.campusRig?.seated);
      skinned.root.rotation.y = Math.PI;
      skinned.root.position.set(0, 0, 0);
      group.add(skinned.root);
      group.remove(fallbackVisual);
      disposeCampusCharacter(fallbackVisual);

      rigObj.visual = skinned.root;
      rigObj._fallbackVisual = null;
      rigObj.isSkinnedHero = true;
      rigObj.skinnedHero = skinned;
      rigObj.body = skinned.torso;
      rigObj.arms = [skinned.leftArmPivot, skinned.rightArmPivot];
      rigObj.legs = [skinned.leftLegPivot, skinned.rightLegPivot];
      rigObj.knees = [skinned.leftKneePivot, skinned.rightKneePivot];
      rigObj.campusLegs = [skinned.leftHipPivotSeated, skinned.rightHipPivotSeated];
      rigObj.head = skinned.headPivot;
      rigObj.hair = skinned.headPivot;
      if (wasSeated) skinned.setSeated(true);
      options.onHeroReady?.(rigObj);
      return true;
    }).catch(() => false);
  }

  return rigObj;
}

/** Dispose the resources owned by a rig; cached campus materials and primitive
 * buffers are released only when their final character stops using them. */
export function disposeCharacterRig(rig) {
  if (!rig || RELEASED_RIGS.has(rig)) return;
  RELEASED_RIGS.add(rig);
  rig._disposed = true;
  if (rig.skinnedHero) {
    rig.skinnedHero.dispose();
    rig.skinnedHero = null;
  } else if (rig.visual) {
    disposeCampusCharacter(rig.visual);
  } else {
    const geometries = new Set(), materials = new Set();
    rig.group.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) materials.add(material);
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
  }
}

export function animateStudent(rig, state, time, dt = .01667) {
  if (rig.isSkinnedHero && rig.skinnedHero) {
    const delta = Math.max(0, Math.min(dt, .1));
    rig.skinnedHero.update(delta, { ...state, time });
    // Apply only lightweight whole-body tilt/bob for van jump-off / stumble / fall states
    const ms = state.motionState;
    const t = state.motionTime ?? 0;
    if (ms === 'jumpOff') {
      rig.visual.rotation.x = -0.25;
      rig.visual.rotation.z = Math.sin(t * 12) * 0.08;
      rig.visual.position.y = 0;
    } else if (ms === 'stumble') {
      rig.visual.rotation.x = -0.40 * Math.exp(-t * 3);
      rig.visual.rotation.z = Math.sin(t * 16) * 0.14 * Math.exp(-t * 4);
      rig.visual.position.y = -0.10 * Math.exp(-t * 4);
    } else if (ms === 'fallen') {
      rig.visual.rotation.x = -0.95;
      rig.visual.rotation.z = 0.22;
      rig.visual.position.y = -0.18;
    } else if (ms === 'recover') {
      const w = Math.max(0, 1 - t / 0.6);
      rig.visual.rotation.x = -0.65 * w;
      rig.visual.rotation.z = 0.15 * w;
      rig.visual.position.y = -0.12 * w;
    } else {
      // Bank gently into turns (the visual is yawed 180 degrees, hence the minus).
      const roll = THREE.MathUtils.clamp((state.turnRate ?? 0) * (state.speed ?? 0) * 0.007, -0.12, 0.12);
      rig.visual.rotation.x = 0;
      rig.visual.rotation.z = THREE.MathUtils.lerp(rig.visual.rotation.z, -roll, 1 - Math.exp(-10 * delta));
      rig.visual.position.y = 0;
    }
    return;
  }
  if (rig.isCampusRig) {
    rig.setSeated?.(false);
    for (const limb of rig.campusLegs ?? []) limb.rotation.set(0, 0, 0);
    for (const knee of rig.knees ?? []) knee.rotation.set(0, 0, 0);
  }
  if (rig.visual) {
    animateCharacterWalk(rig.visual, Math.max(0, Math.min(dt, .1)), state.speed);
  }
  const moving = state.speed > 0.08;
  const running = state.speed > 4.5;
  const delta = Math.max(0, Math.min(dt, .1));
  rig.phase = (rig.phase ?? 0) + delta * (running ? 13 : 8.5) * Math.min(1.2, state.speed / (running ? 6 : 3));
  const cycle = rig.phase;
  const stride = Math.min(state.speed / 3.8, 1) * (running ? 0.8 : 0.52);
  const swing = Math.sin(cycle) * stride;
  const landing = Math.sin(Math.max(0, Math.min(1, state.landingBlend ?? 0)) * Math.PI) * .065;
  const target = {
    bob: state.grounded ? (moving ? Math.abs(Math.sin(cycle)) * (running ? .042 : .021) : Math.sin(time * 2) * .006) - landing : 0,
    bodyZ: 0,
    lean: state.grounded && running ? -.105 : !state.grounded ? -.035 : 0,
    roll: THREE.MathUtils.clamp((state.turnRate ?? 0) * state.speed * .007, -.13, .13),
    a0: state.grounded ? -swing * .85 : -.55, a1: state.grounded ? swing * .85 : -.55,
    az0: -.045, az1: .045,
    l0: state.grounded ? swing : -.28, l1: state.grounded ? -swing : .23,
    k0: state.grounded ? Math.max(0, -Math.sin(cycle)) * stride * .85 + landing * 4 : .5,
    k1: state.grounded ? Math.max(0, Math.sin(cycle)) * stride * .85 + landing * 4 : .35,
  };
  if (state.motionState === 'jumpOff') {
    const t = state.motionTime ?? 0;
    Object.assign(target, { bob: 0, bodyZ: 0, lean: -.28, roll: Math.sin(t * 13) * .09,
      a0: -1.12 + Math.sin(t * 17) * .25, a1: -.82 - Math.sin(t * 17) * .28,
      az0: -.32, az1: .32, l0: -.54, l1: .48, k0: .9, k1: .72 });
  } else if (state.motionState === 'stumble') {
    const t = state.motionTime ?? 0;
    Object.assign(target, { bob: -.14 * Math.exp(-t * 4), lean: -.48 * Math.exp(-t * 3),
      roll: Math.sin(t * 16) * .17 * Math.exp(-t * 4), a0: -.9, a1: .7,
      az0: -.27, az1: .28, l0: .6, l1: -.58, k0: .8, k1: .65 });
  } else if (state.motionState === 'fallen') {
    Object.assign(target, { bob: -.3, lean: -.95, roll: .22, a0: -1.2, a1: -.8,
      az0: -.45, az1: .45, l0: 1.0, l1: .55, k0: 1.2, k1: 1.15 });
  } else if (state.motionState === 'recover') {
    const weight = Math.max(0, 1 - (state.motionTime ?? 0) / .6);
    Object.assign(target, { bob: -.22 * weight, lean: -.7 * weight, roll: .15 * weight,
      a0: -.5 * weight, a1: .65 * weight, l0: .65 * weight, l1: -.4 * weight,
      k0: 1.0 * weight, k1: .85 * weight });
  }
  if (!rig.pose) { rig.pose = { ...target }; rig.phase = 0; }
  else for (const key of Object.keys(target)) rig.pose[key] = THREE.MathUtils.lerp(
    Number.isFinite(rig.pose[key]) ? rig.pose[key] : target[key], target[key],
    1 - Math.exp(-(state.motionState === 'jumpOff' ? 9 : 16) * delta));
  const pose = rig.pose;
  rig.body.position.y = pose.bob; rig.body.position.z = pose.bodyZ; rig.body.rotation.x = pose.lean; rig.body.rotation.z = pose.roll;
  rig.arms[0].rotation.x = pose.a0; rig.arms[1].rotation.x = pose.a1;
  rig.arms[0].rotation.z = pose.az0; rig.arms[1].rotation.z = pose.az1;
  rig.legs[0].rotation.x = pose.l0; rig.legs[1].rotation.x = pose.l1;
  if (!rig.isCampusRig) {
    rig.knees[0].rotation.x = pose.k0; rig.knees[1].rotation.x = pose.k1;
  }
}
