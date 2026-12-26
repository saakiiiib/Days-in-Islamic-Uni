import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createMuralMission,
  MURAL_CENTER,
  MURAL_FRONT,
  MURAL_YAW,
  TOOL_TABLE_POS,
  EXCAV_PITCH_MIN,
  EXCAV_PITCH_MAX,
  EXCAVATOR_START_POS,
  STATIC_MURAL_NAME,
  SPRAY_DECAL_CAP,
} from '../../src/bongo/muralMission.js';

export const MS_POS = {
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  y: 0,
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
  yaw: MURAL_YAW,
  portraitBaseY: 2.50,
};

export const TABLE_YAW = Math.atan2(
  TOOL_TABLE_POS.faceX - TOOL_TABLE_POS.x,
  TOOL_TABLE_POS.faceZ - TOOL_TABLE_POS.z
);

const MATERIAL_TEX_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
];

export function disposeGltf(gltf) {
  if (!gltf?.scene) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  gltf.scene.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        materials.add(mat);
        for (const key of MATERIAL_TEX_KEYS) {
          if (mat[key]?.dispose) textures.add(mat[key]);
        }
      }
    }
  });
  for (const tex of textures) {
    tex.image?.close?.();
    tex.dispose();
  }
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
  gltf.scene.clear?.();
  if (Array.isArray(gltf.animations)) gltf.animations.length = 0;
}

export function localToWorld(lx, lz) {
  const c = Math.cos(MS_POS.yaw);
  const s = Math.sin(MS_POS.yaw);
  return {
    x: MS_POS.x + lx * c + lz * s,
    z: MS_POS.z - lx * s + lz * c,
  };
}

export function tableLocalToWorld(lx, lz) {
  const c = Math.cos(TABLE_YAW);
  const s = Math.sin(TABLE_YAW);
  return {
    x: TOOL_TABLE_POS.x + lx * c + lz * s,
    z: TOOL_TABLE_POS.z - lx * s + lz * c,
  };
}

export function excavatorLocalToWorld(beco, lx, lz) {
  const bx = beco.root.position.x;
  const bz = beco.root.position.z;
  const c = Math.cos(beco.yaw);
  const s = Math.sin(beco.yaw);
  return {
    x: bx + lx * c + lz * s,
    z: bz - lx * s + lz * c,
  };
}

export function createMockHeroGlb({ includeWeaponSocket = true, includeHandRSocket = true } = {}) {
  const scene = new THREE.Group();
  const rig = new THREE.Group();
  rig.name = 'StudentRig';
  rig.userData = {
    hammer_swing_active_start_t: 0.47,
    hammer_heavy_active_start_t: 0.47,
    hammer_swing_hitstop_ms: 85,
    hammer_heavy_hitstop_ms: 120,
    walk_anim_ref_speed_mps: 1.7644,
    run_anim_ref_speed_mps: 4.4972,
  };
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1.7, 0.3), new THREE.MeshStandardMaterial());
  body.name = 'StudentHero_Mesh';
  rig.add(body);
  if (includeWeaponSocket) {
    const ws = new THREE.Object3D();
    ws.name = 'Weapon_Socket';
    rig.add(ws);
  }
  if (includeHandRSocket) {
    const hs = new THREE.Object3D();
    hs.name = 'Hand_R_Socket';
    rig.add(hs);
  }
  scene.add(rig);

  const makeClip = (name, duration) =>
    new THREE.AnimationClip(name, duration, [
      new THREE.NumberKeyframeTrack('StudentRig.position[y]', [0, duration], [0, 0]),
    ]);

  return {
    scene,
    animations: [
      makeClip('HammerIdle', 2.0),
      makeClip('HammerWalk', 1.067),
      makeClip('HammerRun', 0.667),
      makeClip('HammerSwing', 1.2),
      makeClip('HammerHeavySmash', 1.5),
      makeClip('BreakerHold', 0.367),
      makeClip('SprayPaint', 1.167),
      makeClip('Idle', 2.367),
      makeClip('Walk', 1.067),
      makeClip('Run', 0.667),
    ],
  };
}

export function createMockHammerGlb() {
  const scene = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), new THREE.MeshStandardMaterial({ metalness: 0.8 }));
  head.name = 'Sledge_ForgedHead';
  scene.add(head);
  return { scene, animations: [] };
}

export function createMockBreakerGlb() {
  const scene = new THREE.Group();
  scene.name = 'ConcreteBreaker_Root';
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.65, 0.18), new THREE.MeshStandardMaterial({ metalness: 0.6 }));
  body.name = 'Breaker_Body';
  scene.add(body);
  return { scene, animations: [] };
}

export function createMockSprayGlb() {
  const scene = new THREE.Group();
  scene.name = 'SprayCan_Root';
  const nozzle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  nozzle.name = 'Spray_FatCapNozzle';
  scene.add(nozzle);
  return { scene, animations: [] };
}

export function createMockExcavatorGlb() {
  const scene = new THREE.Group();
  const rig = new THREE.Group();
  rig.name = 'BecoRig';
  rig.userData = {
    track_width_m: 2.98,
    track_length_m: 4.45,
    mass_kg: 20500,
  };
  const bucketTip = new THREE.Object3D();
  bucketTip.name = 'Bucket_Tip_Socket';
  bucketTip.position.set(0, 3.6, 5.8);
  rig.add(bucketTip);
  scene.add(rig);

  const makeClip = (name, duration) =>
    new THREE.AnimationClip(name, duration, [
      new THREE.NumberKeyframeTrack('BecoRig.position[y]', [0, duration], [0, 0]),
    ]);

  return {
    scene,
    animations: [
      makeClip('Beco_Idle', 2.0),
      makeClip('Beco_WallSmash', 1.5),
      makeClip('Beco_HighReachRip', 1.7),
      makeClip('Beco_ScoopRubble', 1.6),
    ],
  };
}

export function createHarness({
  startPos = { x: 317.75, y: 0, z: -68.66 }, // Main Gate exterior spawn (~58.7 m from mural)
  driving = false,
  nullAsset = null,
  throwOnInit = false,
  raycastImpl = null,
  totalShards = 936,
  retryCooldownSec = 0,
  withHero = false,
  heroNull = false,
  hammerNull = false,
  throwOnHero = false,
  withTools = true,
  breakerNull = false,
  sprayNull = false,
  tableNull = false,
  withExcavator = true,
  excavatorNull = false,
  tableColliders = [],
  sprayableMeshes = [],
  hitUv = null,
  hudParent = null,
  touch = false,
  perfPreset = null,
} = {}) {
  const trackedRoots = new Set();
  const trackedClips = new Set();
  const trackedMixers = new Set();
  const trackGltf = (gltf) => {
    if (gltf?.scene) trackedRoots.add(gltf.scene);
    for (const clip of gltf?.animations ?? []) {
      if (clip) trackedClips.add(clip);
    }
    return gltf;
  };

  let scene = new THREE.Scene();
  let staticMural = new THREE.Group();
  staticMural.name = STATIC_MURAL_NAME;
  staticMural.visible = true;
  scene.add(staticMural);

  let camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(startPos.x + 2, 1.5, startPos.z);
  camera.lookAt(MURAL_FRONT.x, 3.0, MURAL_FRONT.z);
  camera.updateMatrixWorld(true);

  const playerGroup = new THREE.Group();
  playerGroup.name = 'HujurStudent';
  playerGroup.position.set(startPos.x, startPos.y, startPos.z);
  playerGroup.visible = true;
  const visual = new THREE.Group();
  visual.scale.setScalar(0.81);
  visual.rotation.y = Math.PI;
  const torso = new THREE.Group();
  const leftArmPivot = new THREE.Group(); // anatomical right hand (-X in +Z local)
  const rightArmPivot = new THREE.Group();
  const weaponSocket = new THREE.Object3D();
  weaponSocket.name = 'Weapon_Socket';
  leftArmPivot.add(weaponSocket);
  const handRSocket = new THREE.Object3D();
  handRSocket.name = 'Hand_R_Socket';
  leftArmPivot.add(handRSocket);
  torso.add(leftArmPivot, rightArmPivot);
  visual.add(torso);
  visual.userData.campusRig = {
    kind: 'hujur',
    torso,
    leftArmPivot,
    rightArmPivot,
    weaponSocket,
    handRSocket,
    seated: false,
  };
  playerGroup.add(visual);
  scene.add(playerGroup);

  let player = {
    position: new THREE.Vector3(startPos.x, startPos.y, startPos.z),
    velocity: new THREE.Vector3(0, 0, 0),
    yaw: 0,
    speed: 0,
    grounded: true,
    config: { height: 1.75, radius: 0.32 },
    capsule: {
      start: new THREE.Vector3(startPos.x, startPos.y + 0.32, startPos.z),
      end: new THREE.Vector3(startPos.x, startPos.y + 1.43, startPos.z),
      radius: 0.32,
    },
    group: playerGroup,
  };

  const calls = {
    loadDeps: 0,
    loadHero: 0,
    loadHammer: 0,
    loadBreaker: 0,
    loadSpray: 0,
    loadTable: 0,
    loadExcavator: 0,
    loadHud: 0,
    physicsInit: 0,
    physicsSteps: [],
    maxActiveDynamicChunks: [],
    excavatorStairRamps: [],
    pushChunks: [],
    becoInits: [],
    becoUpdates: [],
    becoAttacks: [],
    excavatorChanges: [],
    clearedChunks: 0,
    disposedGrid: 0,
    addedColliders: [],
    shatterAt: [],
    sprayUV: [],
    groundStamps: [],
    groundClears: 0,
    groundSprayInits: [],
    tableMounts: [],
    tableTaken: [],
    tableUpdates: [],
    muralInits: [],
    dynamicChunkShadowCalls: [],
    muralResets: 0,
    muralUpdates: 0,
    muralSyncs: 0,
    muralVisibleCalls: [],
    debrisPoolInits: [],
    vfxBursts: [],
    vfxPuffs: [],
    vfxSprayMist: [],
    vfxSparks: [],
    impactCracks: [],
    cameraShakes: [],
    vfxUpdates: 0,
    vfxClears: 0,
    soundUnlocks: 0,
    hammerHits: [],
    concreteBreaks: [],
    rubbleImpacts: [],
    hudSyncs: [],
    toasts: [],
    simSetSuspended: [],
  };

  let simulation = {
    player,
    entity: player,
    session: { driving },
    setSuspended(flag) {
      calls.simSetSuspended.push(flag);
    },
  };

  let failNext = Boolean(nullAsset || throwOnInit);
  let activeMural = null;
  let disposed = false;

  async function loadDeps() {
    calls.loadDeps++;
    const shouldFailAsset = failNext && nullAsset;
    const shouldThrow = failNext && throwOnInit;
    failNext = false;

    class MockRapierPhysicsWorld {
      constructor() {
        this.rapier = {};
        this.world = {};
        this.maxActiveDynamicChunks = 180;
      }
      setMaxActiveDynamicChunks(cap) {
        this.maxActiveDynamicChunks = cap;
        calls.maxActiveDynamicChunks.push(cap);
      }
      async init() {
        calls.physicsInit++;
        if (shouldThrow) throw new Error('rapier init failed');
      }
      clearProceduralMonumentColliders() {}
      clearProceduralGateColliders() {}
      addFixedBoxCollider(center, halfExtents, yaw, friction, restitution, groups) {
        calls.addedColliders.push({ center, halfExtents, yaw, friction, restitution, groups });
      }
      addExcavatorStairRamp(origin, yaw) {
        calls.excavatorStairRamps.push({ origin: { ...origin }, yaw });
      }
      pushChunksInFootprint(center, yaw, halfW, halfL, vel, turnRate) {
        calls.pushChunks.push({ center, yaw, halfW, halfL, vel, turnRate });
        return 2;
      }
      step(dt) {
        calls.physicsSteps.push(dt);
        return [];
      }
      clearAllChunks() { calls.clearedChunks++; }
      disposeMuralWallGrid() { calls.disposedGrid++; }
    }

    class MockBecoPhysicsController {
      constructor(opts) {
        this.root = opts.becoRoot;
        this.yaw = opts.startYaw ?? 0;
        this.active = false;
        this.forwardSpeed = 0;
        this.turnRate = 0;
        this.trackHalfW = 1.49;
        this.trackHalfL = 2.225;
        this.hydraulics = { turretYaw: 0, boomLift: 0.12, stickExt: 0, bucketCurl: 0 };
        this.clipNames = (opts.clips ?? []).map((c) => c.name);
        this.demolitionSystem = opts.demolitionSystem ?? null;
        this.onBucketImpact = opts.onBucketImpact ?? null;
        this.shakeOffset = new THREE.Vector3();
        this.attack = { active: false, type: null, impactTriggered: false };
        this.bucketTipSocket = this.root.getObjectByName?.('Bucket_Tip_Socket') ?? null;
        this.root.position.copy(opts.startPos ?? new THREE.Vector3());
        this.root.rotation.y = this.yaw;
        calls.becoInits.push(opts);
      }
      triggerAttack(type = 'wall_smash') {
        if (this.attack.active) return false;
        this.attack.active = true;
        this.attack.type = type;
        this.attack.impactTriggered = false;
        calls.becoAttacks.push(type);
        return true;
      }
      getExitSpot() {
        return {
          x: this.root.position.x + Math.cos(this.yaw) * 3.1,
          z: this.root.position.z - Math.sin(this.yaw) * 3.1,
        };
      }
      getBucketTipWorldPos(out = new THREE.Vector3()) {
        this.root.updateMatrixWorld(true);
        if (this.bucketTipSocket) return this.bucketTipSocket.getWorldPosition(out);
        return out.set(this.root.position.x, 3.2, this.root.position.z);
      }
      update(dt, input = {}, hitTargets = []) {
        calls.becoUpdates.push({ dt, input: { ...input }, hitTargetCount: hitTargets.length });
        const throttle = input.throttle ?? 0;
        const steer = input.steer ?? 0;
        this.turnRate = -steer * 0.72;
        this.yaw += this.turnRate * dt;
        this.forwardSpeed = throttle * 2.6;
        this.root.position.x += Math.sin(this.yaw) * this.forwardSpeed * dt;
        this.root.position.z += Math.cos(this.yaw) * this.forwardSpeed * dt;
        this.root.rotation.y = this.yaw;

        if (typeof input.aimYaw === 'number') {
          this.hydraulics.turretYaw = input.aimYaw - this.yaw;
        }
        if (typeof input.aimPitch === 'number') {
          const u = (THREE.MathUtils.clamp(input.aimPitch, EXCAV_PITCH_MIN, EXCAV_PITCH_MAX) - EXCAV_PITCH_MIN) /
            (EXCAV_PITCH_MAX - EXCAV_PITCH_MIN);
          this.hydraulics.boomLift = THREE.MathUtils.degToRad(-20 + u * 44);
        }

        if (this.attack.active) {
          if (!this.attack.impactTriggered && hitTargets.length > 0) {
            this.attack.impactTriggered = true;
            this.onBucketImpact?.({
              point: new THREE.Vector3(MURAL_FRONT.x, this.attack.type === 'high_rip' ? 7.0 : 3.6, MURAL_FRONT.z),
              normal: new THREE.Vector3(1, 0, 0),
              impulse: 15000,
              attackType: this.attack.type ?? 'wall_smash',
            });
          } else {
            this.attack.active = false;
          }
        }
      }
    }

    class MockVoronoiMuralSystem {
      constructor(parentGroup, physics, _muralGltf, manifest, _seamTex, _subChunks, _baseY, dynamicChunkCastShadow = true) {
        this.total = manifest.count;
        this.intactCount = manifest.count;
        this.dynamicChunkCastShadow = Boolean(dynamicChunkCastShadow);
        this.wallMesh = new THREE.Group();
        this.wallMesh.name = 'mock-voronoi-wall';
        this.wallMesh.castShadow = true;
        this.detachedChunk = new THREE.Object3D();
        this.detachedChunk.castShadow = this.dynamicChunkCastShadow;
        trackedRoots.add(this.wallMesh);
        trackedRoots.add(this.detachedChunk);
        // Simulate real VoronoiMuralSystem constructor resetting physics cap to 120.
        physics?.setMaxActiveDynamicChunks?.(120);
        calls.muralInits.push({
          dynamicChunkCastShadow,
          wallCastShadow: this.wallMesh.castShadow,
        });
        parentGroup.add(this.wallMesh);
        activeMural = this;
      }
      setDynamicChunkCastShadow(enabled) {
        this.dynamicChunkCastShadow = Boolean(enabled);
        this.detachedChunk.castShadow = this.dynamicChunkCastShadow;
        this.wallMesh.castShadow = true;
        calls.dynamicChunkShadowCalls.push(this.dynamicChunkCastShadow);
      }
      setVisible(v) {
        calls.muralVisibleCalls.push(v);
        this.wallMesh.visible = v;
      }
      getOutNormal() { return new THREE.Vector3(1, 0, 0); }
      getHitTargets() {
        return this.intactCount > 0 ? [this.wallMesh] : [];
      }
      raycastIntactBlock(raycaster, maxDist) {
        if (raycastImpl) return raycastImpl(raycaster, maxDist);
        const point = new THREE.Vector3(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
        const hit = { distance: raycaster.ray.origin.distanceTo(point), point, object: this.wallMesh };
        if (hitUv) hit.uv = hitUv.clone();
        return hit;
      }
      shatterAt(point, radiusM, forceScale, baseDamage) {
        calls.shatterAt.push({ point: point.clone(), radiusM, forceScale, baseDamage });
        const broken = Math.min(this.intactCount, 12);
        this.intactCount -= broken;
        return { broken, collapsed: 2, cracked: 3, impactPositions: [point.clone()] };
      }
      sprayUV(uv, color, radiusPx) {
        calls.sprayUV.push({ uv: uv.clone(), color, radiusPx });
      }
      addImpactCrack(uv, intensity, heavy) {
        calls.impactCracks.push({ uv: uv.clone(), intensity, heavy });
      }
      handlePhysicsImpact() { return null; }
      syncFromPhysics() { calls.muralSyncs++; }
      update() { calls.muralUpdates++; }
      reset() {
        calls.muralResets++;
        this.intactCount = this.total;
      }
    }

    class MockDebrisAndDustPool {
      constructor(_parent, debrisPool, dustPool) {
        calls.debrisPoolInits.push({ debrisPool, dustPool });
      }
      spawnShatterBurst(pos, normal, intensity) { calls.vfxBursts.push({ pos: pos.clone(), normal, intensity }); }
      spawnGroundPuff(pos, strength) { calls.vfxPuffs.push({ pos: pos.clone(), strength }); }
      spawnSprayMist(pos, normal, color) { calls.vfxSprayMist.push({ pos: pos.clone(), normal: normal.clone(), color }); }
      spawnSparks(pos, normal, count) { calls.vfxSparks.push({ pos: pos.clone(), normal: normal.clone(), count }); }
      update() { calls.vfxUpdates++; }
      clear() { calls.vfxClears++; }
    }

    class MockGroundSprayLayer {
      constructor(_parent, maxSplats = SPRAY_DECAL_CAP) {
        calls.groundSprayInits.push(maxSplats);
        this.capacity = Math.min(SPRAY_DECAL_CAP, Math.max(1, maxSplats));
        this.count = 0;
      }
      stamp(point, normal, color, diameterM) {
        this.count = Math.min(this.capacity, this.count + 1);
        calls.groundStamps.push({ point: point.clone(), normal: normal.clone(), color, diameterM });
      }
      clear() {
        this.count = 0;
        calls.groundClears++;
      }
    }

    class MockSoundEngine {
      async unlockAndPreload() { calls.soundUnlocks++; }
      playHammerHit(intensity) { calls.hammerHits.push(intensity); }
      playConcreteBreak(count) { calls.concreteBreaks.push(count); }
      playRubbleImpact(mag) { calls.rubbleImpacts.push(mag); }
    }

    return {
      config: {
        MURAL: {
          centerX: MURAL_CENTER.x,
          centerZ: MURAL_CENTER.z,
          frontX: MURAL_FRONT.x,
          frontZ: MURAL_FRONT.z,
          yaw: MURAL_YAW,
        },
        TOOL_TABLE: TOOL_TABLE_POS,
        EXCAV_PITCH_MIN,
        EXCAV_PITCH_MAX,
      },
      rapierWorld: {
        RapierPhysicsWorld: MockRapierPhysicsWorld,
        LOW_STEPS_GROUPS: 1,
        WORLD_GROUPS: 2,
      },
      becoPhysicsController: {
        BecoPhysicsController: MockBecoPhysicsController,
      },
      voronoiMural: { VoronoiMuralSystem: MockVoronoiMuralSystem },
      debrisAndDust: { DebrisAndDustPool: MockDebrisAndDustPool },
      groundSpray: { GroundSprayLayer: MockGroundSprayLayer },
      soundEngine: { SoundEngine: MockSoundEngine },
      toolTable: {
        createToolTable: async () => {
          calls.loadTable++;
          if (!withTools || tableNull) return null;
          const root = new THREE.Group();
          root.name = 'mock-tool-table-root';
          trackedRoots.add(root);
          const takenMap = Object.create(null);
          return {
            x: TOOL_TABLE_POS.x,
            z: TOOL_TABLE_POS.z,
            yaw: TABLE_YAW,
            placement: { root },
            colliders: tableColliders,
            mountTool(kind, obj, scale) {
              if (obj) trackedRoots.add(obj);
              calls.tableMounts.push({ kind, obj, scale });
            },
            setTaken(kind, taken) {
              takenMap[kind] = taken;
              calls.tableTaken.push({ kind, taken });
            },
            isTaken(kind) {
              return Boolean(takenMap[kind]);
            },
            update(time, near, focus, beaconOn) {
              calls.tableUpdates.push({ time, near, focus, beaconOn });
            },
          };
        },
      },
      muralHud: {
        createMuralHud: (opts) => {
          calls.loadHud++;
          const ctrl = {
            opts,
            state: null,
            disposed: false,
            sync(next) {
              ctrl.state = { ...next };
              calls.hudSyncs.push({ ...next });
            },
            dispose() {
              ctrl.disposed = true;
            },
          };
          return ctrl;
        },
      },
      glbModels: {
        WORLD_PLACEMENTS: { muralStructure: MS_POS, excavator: EXCAVATOR_START_POS },
        loadMuralStructureGlb: async () => {
          if (shouldFailAsset === 'structure') return null;
          const root = new THREE.Group();
          trackedRoots.add(root);
          return {
            root,
            colliders: [
              { name: 'COL_Mural_Step1', center: [0, 0.1, 0], halfExtents: [1, 0.1, 1], yaw: 0, isLowStep: true },
              { name: 'COL_Plinth_Tier1', center: [0, 0.8, 0], halfExtents: [1, 0.5, 1], yaw: 0, isLowStep: false },
            ],
            sprayableMeshes,
          };
        },
        loadMuralFracturedGltf: async () => {
          if (shouldFailAsset === 'fractured') return null;
          return trackGltf({ scene: new THREE.Group() });
        },
        loadJsonSafe: async () => (shouldFailAsset === 'shards' ? null : { count: totalShards, shards: [] }),
        loadTextureSafe: async () => (shouldFailAsset === 'seam' ? null : {}),
        loadRubbleSubChunksGltf: async () => null,
        loadSledgehammerGltf: async () => {
          calls.loadHammer++;
          if (!withHero || hammerNull) return null;
          return trackGltf(createMockHammerGlb());
        },
        loadConcreteBreakerGltf: async () => {
          calls.loadBreaker++;
          if (!withTools || breakerNull) return null;
          return trackGltf(createMockBreakerGlb());
        },
        loadSprayCanGltf: async () => {
          calls.loadSpray++;
          if (!withTools || sprayNull) return null;
          return trackGltf(createMockSprayGlb());
        },
        loadExcavatorGltf: async () => {
          calls.loadExcavator++;
          if (!withExcavator || excavatorNull) return null;
          return trackGltf(createMockExcavatorGlb());
        },
      },
    };
  }

  let mission = createMuralMission({
    scene,
    camera,
    simulation,
    loadDeps,
    retryCooldownSec,
    hudParent,
    touch,
    perfPreset,
    onToast: (message, duration) => calls.toasts.push({ message, duration }),
    onExcavatorChange: (active, meta) => calls.excavatorChanges.push({ active, meta }),
    onCameraShake: (mag, dur) => calls.cameraShakes.push({ mag, dur }),
  });

  function movePlayer(x, z, y = 0) {
    player.position.set(x, y, z);
    player.capsule.start.set(x, y + 0.32, z);
    player.capsule.end.set(x, y + 1.43, z);
    player.group.position.set(x, y, z);
  }

  function unlockTools({ resetAudio = false } = {}) {
    const savedPos = player.position.clone();
    const savedStart = player.capsule.start.clone();
    const savedEnd = player.capsule.end.clone();
    const savedGroupPos = player.group.position.clone();
    movePlayer(TOOL_TABLE_POS.x, TOOL_TABLE_POS.z);
    const ok = mission.tryInteract();
    assert.equal(ok, true, 'expected tryInteract() at tool table to unlock tools');
    player.position.copy(savedPos);
    player.capsule.start.copy(savedStart);
    player.capsule.end.copy(savedEnd);
    player.group.position.copy(savedGroupPos);
    if (resetAudio) {
      calls.soundUnlocks = 0;
      calls.rubbleImpacts.length = 0;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    const hero = mission?.hero ?? null;
    if (hero?.mixer) trackedMixers.add(hero.mixer);
    for (const mixer of trackedMixers) {
      try { mixer.stopAllAction?.(); } catch {}
      const root = mixer.getRoot?.();
      if (root) {
        try { mixer.uncacheRoot?.(root); } catch {}
      }
      if (hero?.heroScene) {
        try { mixer.uncacheRoot?.(hero.heroScene); } catch {}
      }
      if (hero?.group) {
        try { mixer.uncacheRoot?.(hero.group); } catch {}
      }
    }
    for (const clip of trackedClips) {
      for (const mixer of trackedMixers) {
        try { mixer.uncacheClip?.(clip); } catch {}
      }
      if (Array.isArray(clip?.tracks)) clip.tracks.length = 0;
    }
    if (Array.isArray(hero?.clipNames)) hero.clipNames.length = 0;
    trackedMixers.clear();
    trackedClips.clear();

    try { mission?.hud?.dispose?.(); } catch {}
    try { mission?.group?.clear?.(); } catch {}
    try { mission?.group?.removeFromParent?.(); } catch {}

    const rootsToDispose = new Set(trackedRoots);
    if (scene) rootsToDispose.add(scene);
    if (staticMural) rootsToDispose.add(staticMural);
    if (mission?.group) rootsToDispose.add(mission.group);
    if (hero?.group) rootsToDispose.add(hero.group);
    if (hero?.heroScene) rootsToDispose.add(hero.heroScene);
    if (activeMural?.wallMesh) rootsToDispose.add(activeMural.wallMesh);
    if (activeMural?.detachedChunk) rootsToDispose.add(activeMural.detachedChunk);
    if (mission?.toolTable?.placement?.root) rootsToDispose.add(mission.toolTable.placement.root);
    if (mission?.excavator?.root) rootsToDispose.add(mission.excavator.root);
    for (const mesh of sprayableMeshes) {
      if (mesh) rootsToDispose.add(mesh);
    }

    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    const collect = (obj) => {
      if (!obj) return;
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          materials.add(mat);
          for (const key of MATERIAL_TEX_KEYS) {
            if (mat[key]?.dispose) textures.add(mat[key]);
          }
        }
      }
    };
    for (const root of rootsToDispose) {
      if (typeof root.traverse === 'function') {
        root.traverse(collect);
      } else {
        collect(root);
      }
    }
    for (const tex of textures) {
      tex.image?.close?.();
      tex.dispose?.();
    }
    for (const mat of materials) mat.dispose?.();
    for (const geo of geometries) geo.dispose?.();
    for (const root of rootsToDispose) {
      root.clear?.();
      root.removeFromParent?.();
    }
    rootsToDispose.clear();
    trackedRoots.clear();

    for (const key of Object.keys(calls)) {
      if (Array.isArray(calls[key])) calls[key].length = 0;
      else if (typeof calls[key] === 'number') calls[key] = 0;
    }

    activeMural = null;
    scene = null;
    staticMural = null;
    camera = null;
    player = null;
    simulation = null;
    mission = null;
  }

  return {
    get scene() { return scene; },
    get staticMural() { return staticMural; },
    get camera() { return camera; },
    get player() { return player; },
    get simulation() { return simulation; },
    get mission() { return mission; },
    calls,
    movePlayer,
    unlockTools,
    dispose,
    get mural() { return activeMural; },
  };
}
