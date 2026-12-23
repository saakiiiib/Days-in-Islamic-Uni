import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  createMuralMission,
  MURAL_CENTER,
  MURAL_FRONT,
  MURAL_YAW,
  TOOL_TABLE_POS,
  EXCAV_PITCH_MIN,
  EXCAV_PITCH_MAX,
  EXCAVATOR_START_POS,
  EXCAVATOR_BOARD_RADIUS,
  EXCAVATOR_SHATTER_PARAMS,
  EXCAVATOR_HIGH_RIP_SHATTER_PARAMS,
  PHYSICS_STEP,
  PHYSICS_MAX_SUBSTEPS,
  STATIC_MURAL_NAME,
  SWING_COOLDOWN,
  SWING_REACH,
  BREAKER_TICK_SEC,
  BREAKER_SHATTER_PARAMS,
  SPRAY_TICK_SEC,
  SPRAY_DECAL_CAP,
  SPRAY_REACH,
  SPRAY_RADIUS_PX,
  MURAL_PERF_PRESETS,
} from '../src/bongo/muralMission.js';
import {
  createMuralHero,
  HERO_HITSTOP_NORMAL,
  HERO_HITSTOP_HEAVY,
} from '../src/bongo/muralHero.js';
import {
  batchMuralStructure,
  MURAL_HIDE_PATTERN,
  MURAL_SPRAYABLE_PATTERN,
} from '../src/bongo/world/batchMuralStructure.js';
import { TravelCamera } from '../src/vehicle/camera.js';

const MS_POS = {
  x: MURAL_FRONT.x - 0.21 * Math.sin(MURAL_YAW),
  y: 0,
  z: MURAL_FRONT.z - 0.21 * Math.cos(MURAL_YAW),
  yaw: MURAL_YAW,
  portraitBaseY: 2.50,
};

const TABLE_YAW = Math.atan2(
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

function disposeGltf(gltf) {
  if (!gltf?.scene) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  gltf.scene.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        materials.add(mat);
        for (const key of MATERIAL_TEX_KEYS) {
          if (mat[key]?.dispose) textures.add(mat[key]);
        }
      }
    }
  });
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
  gltf.scene.clear?.();
}

function localToWorld(lx, lz) {
  const c = Math.cos(MS_POS.yaw);
  const s = Math.sin(MS_POS.yaw);
  return {
    x: MS_POS.x + lx * c + lz * s,
    z: MS_POS.z - lx * s + lz * c,
  };
}

function tableLocalToWorld(lx, lz) {
  const c = Math.cos(TABLE_YAW);
  const s = Math.sin(TABLE_YAW);
  return {
    x: TOOL_TABLE_POS.x + lx * c + lz * s,
    z: TOOL_TABLE_POS.z - lx * s + lz * c,
  };
}

function excavatorLocalToWorld(beco, lx, lz) {
  const bx = beco.root.position.x;
  const bz = beco.root.position.z;
  const c = Math.cos(beco.yaw);
  const s = Math.sin(beco.yaw);
  return {
    x: bx + lx * c + lz * s,
    z: bz - lx * s + lz * c,
  };
}

function createMockHeroGlb({ includeWeaponSocket = true, includeHandRSocket = true } = {}) {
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

function createMockHammerGlb() {
  const scene = new THREE.Group();
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), new THREE.MeshStandardMaterial({ metalness: 0.8 }));
  head.name = 'Sledge_ForgedHead';
  scene.add(head);
  return { scene, animations: [] };
}

function createMockBreakerGlb() {
  const scene = new THREE.Group();
  scene.name = 'ConcreteBreaker_Root';
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.65, 0.18), new THREE.MeshStandardMaterial({ metalness: 0.6 }));
  body.name = 'Breaker_Body';
  scene.add(body);
  return { scene, animations: [] };
}

function createMockSprayGlb() {
  const scene = new THREE.Group();
  scene.name = 'SprayCan_Root';
  const nozzle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.04), new THREE.MeshStandardMaterial({ color: 0xffffff }));
  nozzle.name = 'Spray_FatCapNozzle';
  scene.add(nozzle);
  return { scene, animations: [] };
}

function createMockExcavatorGlb() {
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

function createHarness({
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
  const scene = new THREE.Scene();
  const staticMural = new THREE.Group();
  staticMural.name = STATIC_MURAL_NAME;
  staticMural.visible = true;
  scene.add(staticMural);

  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000);
  camera.position.set(startPos.x + 2, 1.5, startPos.z);
  camera.lookAt(MURAL_FRONT.x, 3.0, MURAL_FRONT.z);
  camera.updateMatrixWorld(true);

  const player = {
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
    group: {
      position: new THREE.Vector3(startPos.x, startPos.y, startPos.z),
      visible: true,
    },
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

  const simulation = {
    player,
    entity: player,
    session: { driving },
    setSuspended(flag) {
      calls.simSetSuspended.push(flag);
    },
  };

  let failNext = Boolean(nullAsset || throwOnInit);
  let activeMural = null;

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
          const takenMap = Object.create(null);
          return {
            x: TOOL_TABLE_POS.x,
            z: TOOL_TABLE_POS.z,
            yaw: TABLE_YAW,
            placement: { root },
            colliders: tableColliders,
            mountTool(kind, obj, scale) {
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
        loadMuralStructureGlb: async () =>
          shouldFailAsset === 'structure'
            ? null
            : {
                root: new THREE.Group(),
                colliders: [
                  { name: 'COL_Mural_Step1', center: [0, 0.1, 0], halfExtents: [1, 0.1, 1], yaw: 0, isLowStep: true },
                  { name: 'COL_Plinth_Tier1', center: [0, 0.8, 0], halfExtents: [1, 0.5, 1], yaw: 0, isLowStep: false },
                ],
                sprayableMeshes,
              },
        loadMuralFracturedGltf: async () => (shouldFailAsset === 'fractured' ? null : { scene: new THREE.Group() }),
        loadJsonSafe: async () => (shouldFailAsset === 'shards' ? null : { count: totalShards, shards: [] }),
        loadTextureSafe: async () => (shouldFailAsset === 'seam' ? null : {}),
        loadRubbleSubChunksGltf: async () => null,
        loadStudentHeroGltf: async () => {
          calls.loadHero++;
          if (throwOnHero) throw new Error('hero load failed');
          if (!withHero || heroNull) return null;
          return createMockHeroGlb();
        },
        loadSledgehammerGltf: async () => {
          calls.loadHammer++;
          if (!withHero || hammerNull) return null;
          return createMockHammerGlb();
        },
        loadConcreteBreakerGltf: async () => {
          calls.loadBreaker++;
          if (!withTools || breakerNull) return null;
          return createMockBreakerGlb();
        },
        loadSprayCanGltf: async () => {
          calls.loadSpray++;
          if (!withTools || sprayNull) return null;
          return createMockSprayGlb();
        },
        loadExcavatorGltf: async () => {
          calls.loadExcavator++;
          if (!withExcavator || excavatorNull) return null;
          return createMockExcavatorGlb();
        },
      },
    };
  }

  const mission = createMuralMission({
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

  return {
    scene,
    staticMural,
    camera,
    player,
    simulation,
    mission,
    calls,
    movePlayer,
    unlockTools,
    get mural() { return activeMural; },
  };
}

test('distance hysteresis: no load at Main Gate (58.7m), preload <52m, wake <42m, sleep >75m keeps mural visible and preserves broken state', async () => {
  const h = createHarness();

  // Spawn at Main Gate (~58.7 m from mural): zero fetch, static mural stays visible.
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadDeps, 0);
  assert.equal(h.calls.physicsInit, 0);
  assert.equal(h.mission.isLoaded, false);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.staticMural.visible, true);
  assert.equal(h.mission.group.visible, false);

  // Move to 50 m (< 52 m preload, >= 42 m wake): loads assets & Rapier, stays asleep and hidden until < 42 m.
  h.movePlayer(MURAL_CENTER.x + 50, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;
  assert.equal(h.calls.loadDeps, 1);
  assert.equal(h.calls.physicsInit, 1);
  assert.equal(h.mission.isLoaded, true);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.group.visible, false);
  assert.equal(h.staticMural.visible, true);
  assert.equal(h.calls.physicsSteps.length, 0);
  assert.equal(h.calls.addedColliders.length, 2);

  // Move to 40 m (< 42 m): wakes, shows breakable mural, hides static mural, steps Rapier.
  h.movePlayer(MURAL_CENTER.x + 40, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.group.visible, true);
  assert.equal(h.staticMural.visible, false);
  assert.equal(h.calls.physicsSteps.length, 1);

  // Break shards before leaving so we verify sleep preserves broken state.
  h.movePlayer(MURAL_FRONT.x + 1.5, MURAL_FRONT.z);
  h.unlockTools();
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  assert.equal(h.mission.swing(), true);
  const brokenIntact = h.mural.intactCount;
  assert.ok(brokenIntact < h.mural.total);

  // Move to 80 m (> 75 m): sleeps (pauses Rapier/updates), KEEPS muralGroup.visible = true, keeps broken state.
  const stepsBeforeSleep = h.calls.physicsSteps.length;
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.group.visible, true);
  assert.equal(h.staticMural.visible, false);
  assert.equal(h.calls.physicsSteps.length, stepsBeforeSleep);
  assert.equal(h.mural.intactCount, brokenIntact);

  // Move back into hysteresis band (55 m): stays asleep without re-fetching.
  h.movePlayer(MURAL_CENTER.x + 55, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.calls.loadDeps, 1);

  // Move back inside < 42 m: wakes with broken state intact and resumes stepping.
  h.movePlayer(MURAL_CENTER.x + 38, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mural.intactCount, brokenIntact);
  assert.equal(h.calls.physicsSteps.length, stepsBeforeSleep + 1);
});

test('load failure or null asset cleans up, keeps static zero-point-mural visible, and allows retry', async () => {
  for (const opts of [{ nullAsset: 'structure' }, { nullAsset: 'fractured' }, { throwOnInit: true }]) {
    const h = createHarness(opts);
    h.movePlayer(MURAL_CENTER.x + 48, MURAL_CENTER.z);
    const ok1 = await h.mission.load();
    assert.equal(ok1, false);
    assert.equal(h.mission.status, 'failed');
    assert.equal(h.mission.isLoaded, false);
    assert.equal(h.mission.isAwake, false);
    assert.equal(h.mission.group.children.length, 0);
    assert.equal(h.mission.group.parent, null);
    assert.equal(h.staticMural.visible, true);
    if (opts.throwOnInit) {
      assert.equal(h.calls.clearedChunks, 1);
      assert.equal(h.calls.disposedGrid, 1);
    }

    // Retry succeeds cleanly and wakes once inside 42 m.
    h.movePlayer(MURAL_CENTER.x + 35, MURAL_CENTER.z);
    h.mission.update(PHYSICS_STEP);
    await h.mission.loadPromise;
    assert.equal(h.calls.loadDeps, 2);
    assert.equal(h.mission.isLoaded, true);
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.staticMural.visible, false);
    assert.equal(h.mission.group.visible, true);
  }
});

test('fixed-step physics caps Rapier substeps at 3 per frame at 1/60s', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z } });
  await h.mission.load();
  h.mission.update(0.1);
  assert.equal(h.calls.physicsSteps.length, PHYSICS_MAX_SUBSTEPS);
  for (const dt of h.calls.physicsSteps) {
    assert.equal(dt, PHYSICS_STEP);
  }
});

test('swing() enforces awake, on-foot, 3.2m reach, 0.55s cooldown, elevation fallback, shatterAt params, sound and dust', async () => {
  // Asleep swing does nothing.
  const asleep = createHarness();
  assert.equal(asleep.mission.swing(), false);

  // Driving swing does nothing.
  const driver = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.5, y: 0, z: MURAL_FRONT.z },
    driving: true,
  });
  await driver.mission.load();
  assert.equal(driver.mission.isAwake, true);
  assert.equal(driver.mission.swing(), false);
  assert.equal(driver.calls.shatterAt.length, 0);

  // Out-of-reach (> 3.2 m) swing does nothing.
  const h = createHarness({ startPos: { x: MURAL_FRONT.x + SWING_REACH + 0.6, y: 0, z: MURAL_FRONT.z } });
  await h.mission.load();
  h.unlockTools({ resetAudio: true });
  assert.equal(h.mission.swing(), false);
  assert.equal(h.calls.shatterAt.length, 0);

  // In-reach direct hit triggers shatterAt(point, 0.72, 1.45, 260), sound, dust, and 0.55 s cooldown.
  h.movePlayer(MURAL_FRONT.x + 1.6, MURAL_FRONT.z);
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
  assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
  assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  assert.equal(h.calls.soundUnlocks, 1);
  assert.ok(h.calls.hammerHits.length >= 1);
  assert.ok(h.calls.concreteBreaks.length >= 1);
  assert.ok(h.calls.rubbleImpacts.length >= 1);
  assert.ok(h.calls.vfxBursts.length >= 1);

  // Immediate repeat swing blocked by 0.55 s cooldown.
  h.mission.update(0.1);
  assert.equal(h.mission.swing(), false);
  for (let i = 0; i < 5; i++) h.mission.update(0.1);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.calls.shatterAt.length, 2);

  // Third-person elevation fallback: camera pitched downward (below portraitBaseY = 2.50 m)
  // still hits portrait height when facing the mural on foot within 3.2 m.
  const fb = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.8, y: 0, z: MURAL_FRONT.z },
    raycastImpl: (raycaster, maxDist) => {
      if (raycaster.ray.origin.y < 2.50) return null;
      const point = new THREE.Vector3(MURAL_FRONT.x, raycaster.ray.origin.y, MURAL_FRONT.z);
      const dist = raycaster.ray.origin.distanceTo(point);
      if (dist > maxDist) return null;
      return { distance: dist, point, object: null };
    },
  });
  await fb.mission.load();
  fb.unlockTools({ resetAudio: true });
  fb.camera.position.set(MURAL_FRONT.x + 7.5, 2.2, MURAL_FRONT.z);
  fb.camera.lookAt(MURAL_FRONT.x + 1.8, 1.35, MURAL_FRONT.z);
  fb.camera.updateMatrixWorld(true);
  assert.equal(fb.mission.swing(), true);
  assert.ok(fb.calls.shatterAt[0].point.y >= 2.50);
});

test('block() moves capsule start/end, player.position, and player.group.position when intact, and opens centre below 30%', async () => {
  const h = createHarness({ startPos: { x: MURAL_CENTER.x + 10, y: 0, z: MURAL_CENTER.z } });

  // No-op before awake.
  const centerInside = localToWorld(0, 1.2);
  h.movePlayer(centerInside.x, centerInside.z);
  assert.equal(h.mission.block(h.player), false);

  await h.mission.load();
  assert.equal(h.mission.isAwake, true);

  // Intact (>= 30%): central plinth/wall pushes player outward and syncs all 4 targets.
  h.movePlayer(centerInside.x, centerInside.z);
  h.player.velocity.set(-3, 0, 0);
  const blocked = h.mission.block(h.player);
  assert.equal(blocked, true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.capsule.start.z, h.player.position.z);
  assert.equal(h.player.capsule.end.x, h.player.position.x);
  assert.equal(h.player.capsule.end.z, h.player.position.z);
  assert.equal(h.player.group.position.x, h.player.position.x);
  assert.equal(h.player.group.position.z, h.player.position.z);

  // Push out must land strictly outside local maxZ + radius (1.82 + 0.32 = 2.14).
  const dx = h.player.position.x - MS_POS.x;
  const dz = h.player.position.z - MS_POS.z;
  const pushedLz = dx * Math.sin(MS_POS.yaw) + dz * Math.cos(MS_POS.yaw);
  assert.ok(pushedLz >= 2.14 - 1e-6, `expected pushed lz >= 2.14, got ${pushedLz}`);

  // Break mural below 30% intact: central opening becomes walkable while flanking wings remain blocked.
  h.mural.intactCount = Math.floor(h.mural.total * 0.25);
  h.movePlayer(centerInside.x, centerInside.z);
  assert.equal(h.mission.block(h.player), false);

  const wingInside = localToWorld(3.5, 1.2);
  h.movePlayer(wingInside.x, wingInside.z);
  assert.equal(h.mission.block(h.player), true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.group.position.z, h.player.position.z);

  // Driving ignores block().
  h.simulation.session.driving = true;
  h.movePlayer(wingInside.x, wingInside.z);
  assert.equal(h.mission.block(h.player), false);
});

test('reset() rebuilds mural and clears debris only when awake', async () => {
  const h = createHarness();
  assert.equal(h.mission.reset(), false);

  h.movePlayer(MURAL_CENTER.x + 25, MURAL_CENTER.z);
  await h.mission.load();
  h.mural.intactCount = 400;
  assert.equal(h.mission.reset(), true);
  assert.equal(h.calls.muralResets, 1);
  assert.equal(h.calls.vfxClears, 1);
  assert.equal(h.mural.intactCount, h.mural.total);

  // Sleep (> 75 m): reset() is ignored while asleep.
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.reset(), false);
  assert.equal(h.calls.muralResets, 1);
});

test('batchMuralStructure merges only visible meshes grouped by (material.uuid, isSprayable) and keeps hidden geometries intact', () => {
  const root = new THREE.Group();
  const sharedMat = new THREE.MeshStandardMaterial({ name: 'SharedStone' });
  const otherMat = new THREE.MeshStandardMaterial({ name: 'TrimMetal' });

  const hiddenGeo = new THREE.BoxGeometry(1, 1, 1);
  let hiddenDisposed = 0;
  hiddenGeo.addEventListener('dispose', () => { hiddenDisposed++; });
  const hiddenMesh = new THREE.Mesh(hiddenGeo, sharedMat);
  hiddenMesh.name = 'COL_Mural_Step1';
  hiddenMesh.visible = false;
  root.add(hiddenMesh);

  const hiddenGroup = new THREE.Group();
  hiddenGroup.name = 'Mural_Tile_001';
  hiddenGroup.visible = false;
  const tilePrimA = new THREE.Mesh(hiddenGeo, sharedMat);
  tilePrimA.name = 'Mural_Tile_001_1';
  const tilePrimB = new THREE.Mesh(hiddenGeo, otherMat);
  tilePrimB.name = 'Mural_Tile_001_2';
  hiddenGroup.add(tilePrimA, tilePrimB);
  root.add(hiddenGroup);

  const sprayA = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), sharedMat);
  sprayA.name = 'Mural_Step1_RedRiser';
  const sprayB = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), sharedMat);
  sprayB.name = 'Mural_Plinth_Tier1';
  sprayB.position.x = 2;

  const nonSprayA = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5), sharedMat);
  nonSprayA.name = 'Mural_Frame_Left_1';
  const nonSprayB = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.5), sharedMat);
  nonSprayB.name = 'Mural_Frame_Right_1';
  nonSprayB.position.x = 3;

  const trimA = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), otherMat);
  trimA.name = 'Mural_LightBar_L';
  const trimB = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1, 0.1), otherMat);
  trimB.name = 'Mural_LightBar_R';
  root.add(sprayA, sprayB, nonSprayA, nonSprayB, trimA, trimB);

  const { sprayableMeshes, stats } = batchMuralStructure(root, {
    sprayableMeshes: [sprayA, sprayB],
  });
  assert.equal(stats.rawNodes, 8);
  assert.equal(stats.hiddenNodesSkipped, 2);
  assert.equal(stats.rawMeshes, 9);
  assert.equal(stats.hiddenSkipped, 3);
  assert.equal(stats.visibleInputMeshes, 6);
  assert.equal(stats.visibleMergedDrawCalls, 3);
  assert.equal(sprayableMeshes.length, 1);
  assert.equal(sprayableMeshes[0].userData.isSprayable, true);
  assert.equal(sprayableMeshes[0].castShadow, true);
  assert.equal(sprayableMeshes[0].receiveShadow, true);
  assert.equal(hiddenDisposed, 0);
  disposeGltf({ scene: root });
});

async function parseRealGlb(relativePath) {
  const glbBuffer = readFileSync(new URL(relativePath, import.meta.url));
  const prevCreateImageBitmap = globalThis.createImageBitmap;
  const prevImage = globalThis.Image;
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  // Node has no DOM image decoder; stub createImageBitmap and Image (for EXT_texture_webp detectSupport).
  globalThis.createImageBitmap = async () => ({ width: 4, height: 4, close() {} });
  globalThis.Image = class MockImage {
    constructor() {
      this.width = 1;
      this.height = 1;
      this.onload = null;
      this.onerror = null;
      this._src = '';
    }
    get src() { return this._src; }
    set src(value) {
      this._src = value;
      queueMicrotask(() => this.onload?.());
    }
  };
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
  try {
    const loader = new GLTFLoader();
    const arrayBuffer = glbBuffer.buffer.slice(glbBuffer.byteOffset, glbBuffer.byteOffset + glbBuffer.byteLength);
    return await loader.parseAsync(arrayBuffer, '');
  } finally {
    if (prevCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = prevCreateImageBitmap;
    if (prevImage === undefined) delete globalThis.Image;
    else globalThis.Image = prevImage;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
}

test('real mural-structure.glb strips dead nodes and batches 94 nodes (83 visible) down to <=16 draw calls preserving COL_* and Step/Plinth sprayables, and mural-shards.json has 936 shards', async () => {
  const gltf = await parseRealGlb('../public/assets/models/mural-structure.glb');
  try {
    const colliders = [];
    const sprayableMeshes = [];
    const deadNodes = [];

    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      if (/^COL_/i.test(obj.name)) {
        colliders.push(obj.name);
        obj.visible = false;
        return;
      }
      if (/^(Mural_Tile_|Mural_Backing|Rubble_Prefab)/i.test(obj.name)) {
        deadNodes.push(obj.name);
      }
      if (MURAL_HIDE_PATTERN.test(obj.name)) {
        obj.visible = false;
        return;
      }
      if (MURAL_SPRAYABLE_PATTERN.test(obj.name)) sprayableMeshes.push(obj);
    });

    const { sprayableMeshes: batchedSprayable, stats } = batchMuralStructure(gltf.scene, {
      sprayableMeshes,
    });

    assert.equal(deadNodes.length, 0, `expected 0 dead nodes in mural-structure.glb, found ${deadNodes.slice(0, 5)}`);
    assert.equal(colliders.length, 11);
    assert.equal(stats.rawNodes, 94);
    assert.equal(stats.hiddenNodesSkipped, 11);
    assert.equal(stats.hiddenSkipped, 11);
    assert.equal(stats.visibleInputMeshes, 83);
    assert.ok(stats.visibleMergedDrawCalls <= 16, `expected <= 16 draw calls, got ${stats.visibleMergedDrawCalls}`);
    assert.ok(batchedSprayable.length >= 1, `expected >= 1 sprayable mesh, got ${batchedSprayable.length}`);

    let visibleMeshes = 0;
    gltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      let cur = obj;
      let visible = true;
      while (cur) {
        if (cur.visible === false) { visible = false; break; }
        if (cur === gltf.scene) break;
        cur = cur.parent;
      }
      if (!visible) return;
      visibleMeshes++;
      assert.equal(obj.castShadow, true);
      assert.equal(obj.receiveShadow, true);
    });
    assert.equal(visibleMeshes, stats.visibleMergedDrawCalls);

    const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/mural-shards.json', import.meta.url), 'utf8'));
    assert.equal(manifest.count, 936);
    assert.equal(manifest.shards.length, 936);
  } finally {
    disposeGltf(gltf);
  }
});

test('Step 2 lazy load: student-hero and sledgehammer are NOT requested at Main Gate spawn (58.7m) and load < 52m', async () => {
  const h = createHarness({ withHero: true });

  // Main Gate spawn (~58.7 m): zero hero, hammer, or Rapier loads; campus player stays visible.
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadDeps, 0);
  assert.equal(h.calls.loadHero, 0);
  assert.equal(h.calls.loadHammer, 0);
  assert.equal(h.mission.hero, null);
  assert.equal(h.player.group.visible, true);

  // Enter < 52 m preload band (still >= 42 m wake): loads hero & hammer but keeps hero hidden until awake.
  h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;
  assert.equal(h.calls.loadHero, 1);
  assert.equal(h.calls.loadHammer, 1);
  assert.ok(h.mission.hero);
  assert.equal(h.mission.hero.socketName, 'Weapon_Socket');
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.player.group.visible, true);
});

test('Step 2 visual swap: hides Days player on foot <42m, syncs yaw+PI and locomotion clips, restores on sleep (>75m) or driving', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 25, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  h.player.yaw = 0.75;
  await h.mission.load();

  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.hero.group.visible, true);
  assert.equal(h.player.group.visible, false);
  assert.ok(Math.abs(h.mission.hero.group.rotation.y - (0.75 + Math.PI)) < 1e-6);
  assert.equal(h.mission.activeTool, 'none');
  assert.equal(h.mission.hero.currentClip, 'Idle');

  // Unlock tools to verify hammer-holding locomotion clips (<0.15 idle, 0.15..2.6 walk, >2.6 run).
  h.unlockTools();
  h.player.speed = 0.05;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerIdle');

  h.player.speed = 1.4;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerWalk');

  h.player.speed = 3.8;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerRun');

  // Boarding a vehicle while awake restores campus player, hides hero, and cancels any mid-swing.
  h.player.speed = 0;
  h.mission.update(0.05);
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.isSwinging, true);
  h.simulation.session.driving = true;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.mission.hero.isSwinging, false);
  assert.equal(h.player.group.visible, true);

  // Dismounting while still awake swaps back to hero.
  h.simulation.session.driving = false;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.group.visible, true);
  assert.equal(h.player.group.visible, false);

  // Walking > 75 m sleeps, restores campus player, hides hero, and keeps muralGroup visible.
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(0.05);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.player.group.visible, true);
  assert.equal(h.mission.group.visible, true);
});

test('Step 2 timed impact: swing defers shatterAt until t >= 0.47, applies local hitstop, and uses HammerHeavySmash on every 3rd swing', async () => {
  const h = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
    withHero: true,
  });
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  await h.mission.load();
  h.unlockTools();

  // Swing #1 (normal, HammerSwing 1.2s, impact at t >= 0.47 -> 0.564s): no immediate shatter on click.
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerSwing');
  assert.equal(h.calls.shatterAt.length, 0);

  // Rapid clicks mid-swing are ignored.
  assert.equal(h.mission.swing(), false);

  // Advance 0.50s (t = 0.417 < 0.47): still no shatter.
  for (let i = 0; i < 5; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 0);

  // Advance 0.10s (t = 0.50 >= 0.47): fires exactly once with normal params + 0.085s local hitstop.
  h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
  assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
  assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  assert.ok(Math.abs(h.mission.hero.hitstopRemaining - HERO_HITSTOP_NORMAL) < 1e-6);

  // Advance through hitstop (0.085s) + remainder of 1.2s clip without double-firing impact.
  h.mission.update(0.05);
  assert.ok(h.mission.hero.hitstopRemaining > 0);
  for (let i = 0; i < 8; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.mission.hero.isSwinging, false);

  // Swing #2 (normal): complete full clip.
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerSwing');
  for (let i = 0; i < 15; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 2);
  assert.equal(h.mission.hero.isSwinging, false);

  // Swing #3 (heavy, HammerHeavySmash 1.5s, impact at t >= 0.47 -> 0.705s).
  assert.equal(h.mission.swing(), true);
  assert.equal(h.mission.hero.activeSwingClip, 'HammerHeavySmash');
  assert.equal(h.calls.shatterAt.length, 2);

  // 0.70s / 1.5s = 0.4667 < 0.47 -> not yet fired.
  for (let i = 0; i < 7; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 2);

  // +0.05s -> 0.75s / 1.5s = 0.50 >= 0.47 -> fires with heavy shatter params + 0.120s local hitstop.
  h.mission.update(0.05);
  assert.equal(h.calls.shatterAt.length, 3);
  assert.equal(h.calls.shatterAt[2].radiusM, 0.85);
  assert.equal(h.calls.shatterAt[2].forceScale, 1.85);
  assert.equal(h.calls.shatterAt[2].baseDamage, 340);
  assert.ok(Math.abs(h.mission.hero.hitstopRemaining - HERO_HITSTOP_HEAVY) < 1e-6);
});

test('Step 2 graceful fallback: hero or hammer load failure keeps Days player visible and preserves Step 1 instant swing', async () => {
  for (const opts of [
    { withHero: true, heroNull: true },
    { withHero: true, hammerNull: true },
    { withHero: true, throwOnHero: true },
  ]) {
    const h = createHarness({
      startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
      ...opts,
    });
    h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
    h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
    h.camera.updateMatrixWorld(true);

    const ok = await h.mission.load();
    assert.equal(ok, true);
    assert.equal(h.mission.isLoaded, true);
    assert.equal(h.mission.isAwake, true);
    assert.equal(h.mission.hero, null);
    assert.equal(h.player.group.visible, true);
    h.unlockTools();

    // Step 1 instant-hit swing still works seamlessly.
    assert.equal(h.mission.swing(), true);
    assert.equal(h.calls.shatterAt.length, 1);
    assert.equal(h.calls.shatterAt[0].radiusM, 0.72);
    assert.equal(h.calls.shatterAt[0].forceScale, 1.45);
    assert.equal(h.calls.shatterAt[0].baseDamage, 260);
  }
});

test('Step 2 real assets: student-hero.glb has Hand_R_Socket, Weapon_Socket, HammerSwing, HammerHeavySmash and mounts sledgehammer.glb with shadows', async () => {
  const heroGltf = await parseRealGlb('../public/assets/models/student-hero.glb');
  const hammerGltf = await parseRealGlb('../public/assets/models/sledgehammer.glb');
  let hero = null;
  try {
    assert.ok(heroGltf.scene.getObjectByName('Hand_R_Socket'), 'Hand_R_Socket exists');
    assert.ok(heroGltf.scene.getObjectByName('Weapon_Socket'), 'Weapon_Socket exists');
    assert.ok(heroGltf.scene.getObjectByName('StudentHero_Mesh'), 'StudentHero_Mesh exists');

    const clipNames = heroGltf.animations.map((a) => a.name);
    for (const required of [
      'HammerIdle',
      'HammerWalk',
      'HammerRun',
      'HammerSwing',
      'HammerHeavySmash',
      'Idle',
      'Walk',
      'Run',
    ]) {
      assert.ok(clipNames.includes(required), `missing animation clip ${required}`);
    }

    hero = createMuralHero({ heroGltf, hammerGltf });
    assert.ok(hero);
    assert.equal(hero.socketName, 'Weapon_Socket');
    assert.equal(hero.hammerHolder.parent, hero.socket);

    const heroMeshNode = heroGltf.scene.getObjectByName('StudentHero_Mesh');
    let heroMeshes = 0;
    heroMeshNode.traverse((obj) => {
      if (!obj.isMesh) return;
      heroMeshes++;
      assert.equal(obj.castShadow, true);
      assert.equal(obj.receiveShadow, true);
    });
    assert.ok(heroMeshes >= 1, 'StudentHero_Mesh contains skinned mesh primitives with shadows enabled');

    let hammerMeshes = 0;
    hammerGltf.scene.traverse((obj) => {
      if (!obj.isMesh) return;
      hammerMeshes++;
      assert.equal(obj.castShadow, true);
      assert.equal(obj.receiveShadow, true);
    });
    assert.ok(hammerMeshes >= 1, 'sledgehammer.glb contains meshes with shadows enabled');
  } finally {
    hero?.mixer?.stopAllAction?.();
    disposeGltf(hammerGltf);
    disposeGltf(heroGltf);
  }
});

test('Step 3 lazy load: tool-table, concrete-breaker, spray-can, and muralHud are NOT loaded at Main Gate spawn (58.7m) and load < 52m', async () => {
  const h = createHarness({ withHero: true });

  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadDeps, 0);
  assert.equal(h.calls.loadTable, 0);
  assert.equal(h.calls.loadBreaker, 0);
  assert.equal(h.calls.loadSpray, 0);
  assert.equal(h.calls.loadHud, 0);
  assert.equal(h.mission.toolTable, null);
  assert.equal(h.mission.groundSpray, null);
  assert.equal(h.mission.hud, null);

  h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;

  assert.equal(h.calls.loadTable, 1);
  assert.equal(h.calls.loadBreaker, 1);
  assert.equal(h.calls.loadSpray, 1);
  assert.equal(h.calls.loadHud, 1);
  assert.ok(h.mission.toolTable);
  assert.equal(h.mission.toolTable.placement.root.parent, h.mission.group);
  assert.deepEqual(
    h.calls.tableMounts.map((m) => [m.kind, m.scale]),
    [
      ['hammer', 1.0],
      ['breaker', 1.1],
      ['spray', 1.65],
    ]
  );
  assert.ok(h.mission.groundSpray);
  assert.equal(h.mission.groundSpray.capacity, SPRAY_DECAL_CAP);
  assert.ok(h.mission.hud);
  assert.equal(h.mission.hud.state.visible, false);
});

test('Step 3 empty-handed start, E unlock/priority at tool table, and rotated tool-table OBB in block()', async () => {
  const h = createHarness({
    startPos: { x: TOOL_TABLE_POS.x + TOOL_TABLE_POS.interactRadius + 0.8, y: 0, z: TOOL_TABLE_POS.z },
    withHero: true,
    tableColliders: [
      { name: 'COL_ToolTable', center: [TOOL_TABLE_POS.x, 0.43, TOOL_TABLE_POS.z], halfExtents: [1.0, 0.43, 0.45], yaw: TABLE_YAW },
    ],
  });
  await h.mission.load();

  // Starts awake, empty-handed, all 3 tool meshes hidden, unarmed locomotion clips.
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.isUnlocked, false);
  assert.equal(h.mission.activeTool, 'none');
  assert.equal(h.calls.addedColliders.length, 3);
  assert.equal(h.mission.hero.hammerHolder.visible, false);
  assert.equal(h.mission.hero.breakerHolder.visible, false);
  assert.equal(h.mission.hero.sprayHolder.visible, false);
  assert.equal(h.mission.hero.currentClip, 'Idle');

  h.player.speed = 1.4;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'Walk');
  h.player.speed = 3.8;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'Run');
  h.player.speed = 0;

  // All tool actions are rejected while locked.
  assert.equal(h.mission.swing(), false);
  assert.equal(h.mission.setUsing(true), false);
  assert.equal(h.mission.selectTool('hammer'), false);
  assert.equal(h.mission.cycleTool(), false);

  // Outside 2.4 m radius: tryInteract() returns false so E stays available for vehicles.
  assert.equal(h.mission.tryInteract(), false);
  assert.equal(h.mission.isUnlocked, false);
  assert.equal(h.calls.toasts.length, 0);

  // Inside 2.4 m radius: E unlocks all 3 tools, hides table props, equips hammer, shows toast.
  h.movePlayer(TOOL_TABLE_POS.x + 1.8, TOOL_TABLE_POS.z);
  h.mission.update(0.05);
  assert.equal(h.mission.hud.state.nearTable, true);
  assert.equal(h.mission.tryInteract(), true);
  assert.equal(h.mission.isUnlocked, true);
  assert.equal(h.mission.activeTool, 'hammer');
  assert.equal(h.mission.hero.hammerHolder.visible, true);
  assert.equal(h.mission.hero.breakerHolder.visible, false);
  assert.equal(h.mission.hero.sprayHolder.visible, false);
  assert.deepEqual(h.calls.tableTaken, [
    { kind: 'hammer', taken: true },
    { kind: 'breaker', taken: true },
    { kind: 'spray', taken: true },
  ]);
  assert.equal(h.calls.toasts.length, 1);
  assert.equal(h.mission.hud.state.nearTable, false);
  // Already unlocked -> E is no longer consumed by tool table.
  assert.equal(h.mission.tryInteract(), false);

  // Rotated tool-table OBB pushes player outward and syncs capsule, position, group, and hero.
  const insideTable = tableLocalToWorld(0, 0.15);
  h.movePlayer(insideTable.x, insideTable.z);
  h.player.velocity.set(-Math.sin(TABLE_YAW) * 2, 0, -Math.cos(TABLE_YAW) * 2);
  assert.equal(h.mission.block(h.player), true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.capsule.start.z, h.player.position.z);
  assert.equal(h.player.capsule.end.x, h.player.position.x);
  assert.equal(h.player.capsule.end.z, h.player.position.z);
  assert.equal(h.player.group.position.x, h.player.position.x);
  assert.equal(h.player.group.position.z, h.player.position.z);
  assert.equal(h.mission.hero.group.position.x, h.player.position.x);
  assert.equal(h.mission.hero.group.position.z, h.player.position.z);

  const dx = h.player.position.x - TOOL_TABLE_POS.x;
  const dz = h.player.position.z - TOOL_TABLE_POS.z;
  const pushedLz = dx * Math.sin(TABLE_YAW) + dz * Math.cos(TABLE_YAW);
  assert.ok(pushedLz >= 0.45 + 0.32 - 1e-6, `expected table pushed lz >= 0.77, got ${pushedLz}`);
});

test('Step 3 tool switching (1/2/3), sockets, clips, and driving/sleep guards', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  await h.mission.load();

  assert.equal(h.mission.selectTool('breaker'), false);
  h.unlockTools();

  assert.equal(h.mission.activeTool, 'hammer');
  assert.equal(h.mission.hero.socketName, 'Weapon_Socket');
  assert.equal(h.mission.hero.hammerHolder.parent.name, 'Weapon_Socket');
  assert.equal(h.mission.hero.currentClip, 'HammerIdle');

  // Switch to breaker: Weapon_Socket, BreakerHold paused at t=0 when idle, unpaused when using.
  assert.equal(h.mission.selectTool('breaker'), true);
  assert.equal(h.mission.hero.breakerSocketName, 'Weapon_Socket');
  assert.equal(h.mission.hero.breakerHolder.parent.name, 'Weapon_Socket');
  assert.equal(h.mission.hero.hammerHolder.visible, false);
  assert.equal(h.mission.hero.breakerHolder.visible, true);
  assert.equal(h.mission.hero.sprayHolder.visible, false);
  assert.equal(h.mission.hero.currentClip, 'BreakerHold');
  assert.equal(h.mission.hero.actions.BreakerHold.paused, true);
  assert.equal(h.mission.hero.actions.BreakerHold.time, 0);

  h.mission.setUsing(true);
  assert.equal(h.mission.hero.actions.BreakerHold.paused, false);
  h.mission.setUsing(false);
  assert.equal(h.mission.hero.actions.BreakerHold.paused, true);

  // Moving with breaker uses HammerWalk / HammerRun.
  h.player.speed = 1.4;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerWalk');
  h.player.speed = 3.8;
  h.mission.update(0.05);
  assert.equal(h.mission.hero.currentClip, 'HammerRun');
  h.player.speed = 0;

  // Switch to spray: Hand_R_Socket, SprayPaint clip, only spray mesh visible.
  assert.equal(h.mission.selectTool('spray'), true);
  assert.equal(h.mission.hero.spraySocketName, 'Hand_R_Socket');
  assert.equal(h.mission.hero.sprayHolder.parent.name, 'Hand_R_Socket');
  assert.equal(h.mission.hero.hammerHolder.visible, false);
  assert.equal(h.mission.hero.breakerHolder.visible, false);
  assert.equal(h.mission.hero.sprayHolder.visible, true);
  assert.equal(h.mission.hero.currentClip, 'SprayPaint');

  // cycleTool() loops spray -> hammer -> breaker -> spray.
  assert.equal(h.mission.cycleTool(), true);
  assert.equal(h.mission.activeTool, 'hammer');
  assert.equal(h.mission.cycleTool(), true);
  assert.equal(h.mission.activeTool, 'breaker');
  assert.equal(h.mission.cycleTool(), true);
  assert.equal(h.mission.activeTool, 'spray');

  // Driving and sleep block switching.
  h.simulation.session.driving = true;
  assert.equal(h.mission.selectTool('hammer'), false);
  h.simulation.session.driving = false;
  h.movePlayer(MURAL_CENTER.x + 80, MURAL_CENTER.z);
  h.mission.update(0.05);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.selectTool('hammer'), false);
});

test('Step 3 concrete breaker fires at 0.14s ticks with 3.2m reach and stops on release or driving', async () => {
  const h = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
    withHero: true,
  });
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  await h.mission.load();
  h.unlockTools();
  assert.equal(h.mission.selectTool('breaker'), true);

  // Immediate pulse on hold with breaker shatter params (0.48, 1.15, 220).
  assert.equal(h.mission.setUsing(true), true);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.equal(h.calls.shatterAt[0].radiusM, BREAKER_SHATTER_PARAMS.radiusM);
  assert.equal(h.calls.shatterAt[0].forceScale, BREAKER_SHATTER_PARAMS.forceScale);
  assert.equal(h.calls.shatterAt[0].baseDamage, BREAKER_SHATTER_PARAMS.baseDamage);
  assert.ok(h.calls.vfxBursts.length >= 1);
  assert.ok(h.calls.concreteBreaks.length >= 1);
  assert.ok(h.calls.rubbleImpacts.length >= 1);

  // Wait 0.10 s (< 0.14 s): no second pulse yet.
  h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 1);

  // Advance +0.05 s (0.15 s >= 0.14 s): second pulse fires.
  h.mission.update(0.05);
  assert.equal(h.calls.shatterAt.length, 2);

  // Out of 3.2 m reach: no shatter while holding.
  h.movePlayer(MURAL_FRONT.x + SWING_REACH + 0.8, MURAL_FRONT.z);
  h.mission.update(BREAKER_TICK_SEC + 0.02);
  assert.equal(h.calls.shatterAt.length, 2);

  // Return inside reach and release: no further pulses.
  h.movePlayer(MURAL_FRONT.x + 1.6, MURAL_FRONT.z);
  h.mission.setUsing(false);
  for (let i = 0; i < 5; i++) h.mission.update(0.1);
  assert.equal(h.calls.shatterAt.length, 2);

  // Holding breaker then boarding a vehicle stops drilling cleanly.
  assert.equal(h.mission.setUsing(true), true);
  assert.equal(h.mission.isUsingTool, true);
  h.simulation.session.driving = true;
  h.mission.update(0.05);
  assert.equal(h.mission.isUsingTool, false);
});

test('Step 3 spray can sprays wall UV and sprayable meshes at 0.055s, caps decals at <=200, and clears on reset', async () => {
  // Part A: intact wall UV hit uses mural.sprayUV at 0.055 s intervals.
  const wallHarness = createHarness({
    startPos: { x: MURAL_FRONT.x + 2.5, y: 0, z: MURAL_FRONT.z },
    hitUv: new THREE.Vector2(0.5, 0.5),
    withHero: true,
  });
  wallHarness.camera.position.set(MURAL_FRONT.x + 3.5, 3.2, MURAL_FRONT.z);
  wallHarness.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  wallHarness.camera.updateMatrixWorld(true);
  await wallHarness.mission.load();
  wallHarness.unlockTools();
  assert.equal(wallHarness.mission.selectTool('spray'), true);

  assert.equal(wallHarness.mission.setUsing(true), true);
  assert.equal(wallHarness.calls.sprayUV.length, 1);
  assert.equal(wallHarness.calls.sprayUV[0].radiusPx, SPRAY_RADIUS_PX);
  assert.equal(wallHarness.calls.vfxSprayMist.length, 1);

  wallHarness.mission.update(0.04);
  assert.equal(wallHarness.calls.sprayUV.length, 1);
  wallHarness.mission.update(0.03);
  assert.equal(wallHarness.calls.sprayUV.length, 2);
  wallHarness.mission.setUsing(false);

  // Part B: sprayable Step/Plinth mesh hit stamps GroundSprayLayer and hard-caps at <= 200 decals.
  const stepMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial());
  stepMesh.rotation.x = -Math.PI / 2;
  stepMesh.position.set(MURAL_FRONT.x + 2.0, 0.2, MURAL_FRONT.z);
  stepMesh.updateMatrixWorld(true);

  const groundHarness = createHarness({
    startPos: { x: MURAL_FRONT.x + 2.0, y: 0, z: MURAL_FRONT.z + 0.5 },
    sprayableMeshes: [stepMesh],
    raycastImpl: () => null,
    withHero: true,
  });
  assert.ok(groundHarness.player.position.distanceTo(stepMesh.position) < SPRAY_REACH);
  groundHarness.camera.position.set(MURAL_FRONT.x + 2.0, 2.0, MURAL_FRONT.z + 0.01);
  groundHarness.camera.lookAt(MURAL_FRONT.x + 2.0, 0.2, MURAL_FRONT.z);
  groundHarness.camera.updateMatrixWorld(true);
  await groundHarness.mission.load();
  groundHarness.unlockTools();
  assert.equal(groundHarness.mission.selectTool('spray'), true);

  assert.equal(groundHarness.mission.setUsing(true), true);
  assert.equal(groundHarness.calls.groundStamps.length, 1);
  assert.equal(groundHarness.calls.vfxSprayMist.length, 1);
  groundHarness.mission.setUsing(false);

  // Cap proof: 250 stamps cap at SPRAY_DECAL_CAP (200); reset() clears decals to 0.
  for (let i = 0; i < 250; i++) {
    groundHarness.mission.groundSpray.stamp(stepMesh.position, new THREE.Vector3(0, 1, 0), '#dc2626', 0.42);
  }
  assert.equal(groundHarness.mission.groundSpray.capacity, 200);
  assert.ok(groundHarness.mission.groundSpray.count <= 200);
  assert.equal(groundHarness.mission.groundSpray.count, 200);

  assert.equal(groundHarness.mission.reset(), true);
  assert.equal(groundHarness.mission.groundSpray.count, 0);
  assert.equal(groundHarness.calls.groundClears, 1);
});

test('Step 3 Backspace reset() preserves unlocked tools and active tool without re-pickup', async () => {
  const h = createHarness({
    startPos: { x: MURAL_FRONT.x + 1.6, y: 0, z: MURAL_FRONT.z },
    withHero: true,
  });
  h.camera.position.set(MURAL_FRONT.x + 3.0, 3.2, MURAL_FRONT.z);
  h.camera.lookAt(MURAL_FRONT.x, 3.2, MURAL_FRONT.z);
  h.camera.updateMatrixWorld(true);
  await h.mission.load();
  h.unlockTools();
  assert.equal(h.mission.selectTool('breaker'), true);

  h.mission.setUsing(true);
  assert.ok(h.mural.intactCount < h.mural.total);
  h.mission.groundSpray.stamp(new THREE.Vector3(MURAL_FRONT.x, 0.2, MURAL_FRONT.z), new THREE.Vector3(0, 1, 0), '#dc2626', 0.42);
  assert.equal(h.mission.groundSpray.count, 1);

  assert.equal(h.mission.reset(), true);
  assert.equal(h.mural.intactCount, h.mural.total);
  assert.equal(h.mission.groundSpray.count, 0);
  assert.equal(h.mission.isUnlocked, true);
  assert.equal(h.mission.activeTool, 'breaker');
  assert.equal(h.mission.isUsingTool, false);

  // Immediately usable after reset without re-interacting with tool table.
  assert.equal(h.mission.setUsing(true), true);
  assert.equal(h.calls.shatterAt.length, 2);
});

test('Step 3 setSuspended() gates mural HUD/input only and NEVER suspends Days simulation', async () => {
  const locked = createHarness({
    startPos: { x: TOOL_TABLE_POS.x, y: 0, z: TOOL_TABLE_POS.z },
    withHero: true,
  });
  await locked.mission.load();
  assert.equal(locked.mission.hud.state.visible, true);

  locked.mission.setSuspended(true);
  assert.equal(locked.mission.isSuspended, true);
  assert.equal(locked.mission.hud.state.visible, false);
  assert.equal(locked.mission.tryInteract(), false);
  assert.equal(locked.calls.simSetSuspended.length, 0);

  locked.mission.setSuspended(false);
  assert.equal(locked.mission.isSuspended, false);
  assert.equal(locked.mission.hud.state.visible, true);
  assert.equal(locked.mission.tryInteract(), true);
  assert.equal(locked.mission.selectTool('breaker'), true);
  assert.equal(locked.mission.setUsing(true), true);
  assert.equal(locked.mission.isUsingTool, true);

  locked.mission.setSuspended(true);
  assert.equal(locked.mission.isUsingTool, false);
  assert.equal(locked.mission.hud.state.visible, false);
  assert.equal(locked.mission.selectTool('hammer'), false);
  assert.equal(locked.mission.setUsing(true), false);
  assert.equal(locked.mission.swing(), false);
  assert.equal(locked.calls.simSetSuspended.length, 0);

  locked.mission.setSuspended(false);
  locked.mission.update(0.05);
  assert.equal(locked.mission.hud.state.visible, true);
  assert.equal(locked.mission.selectTool('hammer'), true);
  assert.equal(locked.calls.simSetSuspended.length, 0);
});

test('Step 3 real assets: tool-table, concrete-breaker, spray-can, and BreakerHold/SprayPaint clips mount on expected sockets with shadows', async () => {
  const tableGltf = await parseRealGlb('../public/assets/models/tool-table.glb');
  try {
    for (const name of ['ToolTable_Mesh', 'Slot_Hammer', 'Slot_Breaker', 'Slot_Spray', 'COL_ToolTable']) {
      assert.ok(tableGltf.scene.getObjectByName(name), `tool-table.glb missing node ${name}`);
    }
  } finally {
    disposeGltf(tableGltf);
  }

  let heroGltf = null;
  let hammerGltf = null;
  let breakerGltf = null;
  let sprayGltf = null;
  let hero = null;
  try {
    heroGltf = await parseRealGlb('../public/assets/models/student-hero.glb');
    hammerGltf = await parseRealGlb('../public/assets/models/sledgehammer.glb');
    breakerGltf = await parseRealGlb('../public/assets/models/concrete-breaker.glb');
    sprayGltf = await parseRealGlb('../public/assets/models/spray-can.glb');

    assert.ok(breakerGltf.scene.getObjectByName('ConcreteBreaker_Root'), 'concrete-breaker.glb missing ConcreteBreaker_Root');
    assert.ok(sprayGltf.scene.getObjectByName('SprayCan_Root'), 'spray-can.glb missing SprayCan_Root');

    const clipNames = heroGltf.animations.map((a) => a.name);
    assert.ok(clipNames.includes('BreakerHold'), 'student-hero.glb missing BreakerHold clip');
    assert.ok(clipNames.includes('SprayPaint'), 'student-hero.glb missing SprayPaint clip');

    hero = createMuralHero({ heroGltf, hammerGltf, breakerGltf, sprayGltf });
    assert.ok(hero);
    assert.equal(hero.socketName, 'Weapon_Socket');
    assert.equal(hero.breakerSocketName, 'Weapon_Socket');
    assert.equal(hero.spraySocketName, 'Hand_R_Socket');
    assert.equal(hero.hammerHolder.parent.name, 'Weapon_Socket');
    assert.equal(hero.breakerHolder.parent.name, 'Weapon_Socket');
    assert.equal(hero.sprayHolder.parent.name, 'Hand_R_Socket');
    assert.equal(hero.activeTool, 'none');
    assert.equal(hero.hammerHolder.visible, false);
    assert.equal(hero.breakerHolder.visible, false);
    assert.equal(hero.sprayHolder.visible, false);

    for (const [label, root] of [
      ['concrete-breaker.glb', breakerGltf.scene],
      ['spray-can.glb', sprayGltf.scene],
    ]) {
      let meshCount = 0;
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        meshCount++;
        assert.equal(obj.castShadow, true, `${label} mesh castShadow`);
        assert.equal(obj.receiveShadow, true, `${label} mesh receiveShadow`);
      });
      assert.ok(meshCount >= 1, `${label} contains meshes`);
    }
  } finally {
    hero?.mixer?.stopAllAction?.();
    disposeGltf(sprayGltf);
    disposeGltf(breakerGltf);
    disposeGltf(hammerGltf);
    disposeGltf(heroGltf);
  }
});

test('Step 4 lazy load: beco-excavator.glb is NOT loaded at Main Gate spawn (58.7m), mounts <52m at WORLD_PLACEMENTS.excavator, and adds stair ramp', async () => {
  const h = createHarness({ withHero: true });

  // Spawn at Main Gate (~58.7 m): zero excavator load.
  h.mission.update(PHYSICS_STEP);
  assert.equal(h.calls.loadExcavator, 0);
  assert.equal(h.calls.becoInits.length, 0);
  assert.equal(h.mission.excavator, null);
  assert.equal(h.mission.isDrivingExcavator, false);

  // Enter < 52 m preload band: loads beco-excavator, creates controller at WORLD_PLACEMENTS.excavator, registers stair ramp.
  h.movePlayer(MURAL_CENTER.x + 49, MURAL_CENTER.z);
  h.mission.update(PHYSICS_STEP);
  await h.mission.loadPromise;

  assert.equal(h.calls.loadExcavator, 1);
  assert.equal(h.calls.becoInits.length, 1);
  assert.equal(h.calls.excavatorStairRamps.length, 1);
  assert.ok(h.mission.excavator);
  assert.equal(h.mission.excavator.root.parent, h.mission.group);
  assert.equal(h.mission.excavator.demolitionSystem, null);
  assert.ok(Math.abs(h.mission.excavator.root.position.x - EXCAVATOR_START_POS.x) < 1e-6);
  assert.ok(Math.abs(h.mission.excavator.root.position.z - EXCAVATOR_START_POS.z) < 1e-6);
  assert.equal(h.mission.isDrivingExcavator, false);
});

test('Step 4 E board/exit priority works before tool unlock, hides player & hero when seated, and restores visibility on exit', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + EXCAVATOR_BOARD_RADIUS + 0.8, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  await h.mission.load();

  // Outside 5.0 m radius: tryInteract() returns false so campus vehicles can use E.
  assert.equal(h.mission.isAwake, true);
  assert.equal(h.mission.isUnlocked, false);
  assert.equal(h.mission.hud.state.nearExcavator, false);
  assert.equal(h.mission.tryInteract(), false);

  // Inside 5.0 m without unlocking tool table: tryInteract() boards excavator (beating vans & tool table).
  h.movePlayer(EXCAVATOR_START_POS.x + 3.6, EXCAVATOR_START_POS.z);
  h.mission.update(0.05);
  assert.equal(h.mission.hud.state.nearExcavator, true);
  assert.equal(h.mission.tryInteract(), true);

  assert.equal(h.mission.isDrivingExcavator, true);
  assert.equal(h.mission.excavator.active, true);
  assert.equal(h.mission.isUnlocked, false);
  assert.equal(h.player.group.visible, false);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.mission.hud.state.inExcavator, true);
  assert.equal(h.calls.excavatorChanges.length, 1);
  assert.equal(h.calls.excavatorChanges[0].active, true);

  // Driving keeps player.position synced to excavator while hiding both bodies.
  h.mission.setExcavatorControls({ forward: true });
  h.mission.update(0.05);
  h.mission.syncSeatedPlayer();
  assert.ok(Math.abs(h.player.position.x - h.mission.excavator.root.position.x) < 1e-6);
  assert.ok(Math.abs(h.player.position.z - h.mission.excavator.root.position.z) < 1e-6);
  assert.equal(h.player.speed, 0);
  assert.equal(h.player.grounded, true);
  assert.equal(h.player.group.visible, false);
  assert.equal(h.mission.hero.group.visible, false);

  // Second tryInteract() exits excavator cleanly to cab side and restores hero visibility.
  const expectedExit = h.mission.excavator.getExitSpot();
  assert.equal(h.mission.tryInteract(), true);
  assert.equal(h.mission.isDrivingExcavator, false);
  assert.equal(h.mission.excavator.active, false);
  assert.ok(Math.abs(h.player.position.x - expectedExit.x) < 1e-6);
  assert.ok(Math.abs(h.player.position.z - expectedExit.z) < 1e-6);
  assert.equal(h.mission.hero.group.visible, true);
  assert.equal(h.player.group.visible, false);
  assert.equal(h.calls.excavatorChanges.length, 2);
  assert.equal(h.calls.excavatorChanges[1].active, false);
  assert.equal(h.calls.excavatorChanges[1].meta.notify, true);

  // Force-exit for R campus reset keeps position untouched when teleportToExit is false.
  h.movePlayer(h.mission.excavator.root.position.x + 1.0, h.mission.excavator.root.position.z);
  assert.equal(h.mission.tryInteract(), true);
  assert.equal(h.mission.isDrivingExcavator, true);
  h.movePlayer(317.75, -68.66);
  assert.equal(h.mission.exitExcavator({ teleportToExit: false, notify: false }), true);
  assert.equal(h.mission.isDrivingExcavator, false);
  assert.equal(h.player.position.x, 317.75);
  assert.equal(h.calls.excavatorChanges[3].meta.notify, false);
});

test('Step 4 live campus traffic & sleep safety: excavator NEVER calls simulation.setSuspended and auto-exits >75m', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.5, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  await h.mission.load();
  assert.equal(h.mission.tryInteract(), true);
  assert.equal(h.mission.isDrivingExcavator, true);

  // Driving, aiming, and smashing never suspend Days campus simulation.
  h.mission.setExcavatorControls({ forward: true, left: true });
  h.mission.applyExcavatorLook({ dx: 20, dy: -30 });
  h.mission.setUsing(true);
  for (let i = 0; i < 4; i++) {
    h.mission.update(0.05);
    h.mission.syncSeatedPlayer();
  }
  assert.equal(h.calls.simSetSuspended.length, 0);
  assert.equal(h.mission.hud.state.visible, true);

  // Driving past 75 m sleep boundary cleanly auto-exits and restores campus player without setSuspended().
  h.mission.excavator.root.position.set(MURAL_CENTER.x + 80, 0, MURAL_CENTER.z);
  h.mission.syncSeatedPlayer();
  h.mission.update(0.05);
  assert.equal(h.mission.isDrivingExcavator, false);
  assert.equal(h.mission.excavator.active, false);
  assert.equal(h.mission.isAwake, false);
  assert.equal(h.mission.hero.group.visible, false);
  assert.equal(h.player.group.visible, true);
  assert.equal(h.mission.hud.state.visible, false);
  assert.equal(h.mission.group.visible, true);
  assert.equal(h.calls.simSetSuspended.length, 0);
});

test('Step 4 isolated excavator camera: pitch clamps strictly to -0.4..1.0 rad without mutating TravelCamera', async () => {
  const travelCam = new TravelCamera(new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 1000), null);
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  await h.mission.load();

  travelCam.updateTravel(0.016, h.player, { dx: 0, dy: -5000 });
  const pitchBefore = travelCam.pitch;
  assert.ok(pitchBefore >= 0.1 && pitchBefore <= 1.05);

  assert.equal(h.mission.tryInteract(), true);

  // Aim far up -> EXCAV_PITCH_MAX (1.0 rad).
  h.mission.applyExcavatorLook({ dx: 0, dy: -5000 });
  assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MAX);

  // Aim far down -> EXCAV_PITCH_MIN (-0.4 rad), below TravelCamera's 0.1 rad floor.
  h.mission.applyExcavatorLook({ dx: 0, dy: 5000 });
  assert.equal(h.mission.excavatorAimPitch, EXCAV_PITCH_MIN);

  h.mission.update(0.05);
  const camDist = Math.hypot(
    h.camera.position.x - h.mission.excavator.root.position.x,
    h.camera.position.z - h.mission.excavator.root.position.z
  );
  assert.ok(camDist > 10 && camDist < 14, `expected boom chase distance ~12.2 m, got ${camDist}`);

  // TravelCamera remains untouched with [0.1, 1.05] clamp.
  travelCam.updateTravel(0.016, h.player, { dx: 0, dy: 5000 });
  assert.ok(travelCam.pitch >= 0.1 && travelCam.pitch <= 1.05);
  travelCam.updateTravel(0.016, h.player, { dx: 0, dy: -5000 });
  assert.ok(travelCam.pitch >= 0.1 && travelCam.pitch <= 1.05);
});

test('Step 4 attacks & tracks: wall_smash/scoop use (1.05, 1.55, 320), pitch > 0.55 triggers high_rip (1.25, 1.75, 360), and driving pushes rubble', async () => {
  const h = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
  });
  await h.mission.load();
  assert.equal(h.mission.tryInteract(), true);

  // Move excavator close to mural and fire standard attack via setUsing(true) (F / click).
  h.mission.excavator.root.position.set(MURAL_FRONT.x + 6.0, 0.015, MURAL_FRONT.z);
  h.mission.applyExcavatorLook({ dx: 0, dy: 100 }); // keep pitch <= 0.55
  assert.equal(h.mission.setUsing(true), true);
  assert.equal(h.calls.becoAttacks[0], 'wall_smash');

  h.mission.update(0.05);
  assert.equal(h.calls.shatterAt.length, 1);
  assert.deepEqual(
    {
      radiusM: h.calls.shatterAt[0].radiusM,
      forceScale: h.calls.shatterAt[0].forceScale,
      baseDamage: h.calls.shatterAt[0].baseDamage,
    },
    EXCAVATOR_SHATTER_PARAMS
  );
  assert.ok(h.calls.vfxBursts.length >= 1);
  assert.ok(h.calls.concreteBreaks.length >= 1);
  assert.ok(h.calls.rubbleImpacts.length >= 1);

  // Let first attack finish, pitch > 0.55, then trigger via Space (controls.jump) -> selects high_rip.
  h.mission.update(0.05);
  assert.equal(h.mission.excavator.attack.active, false);
  h.mission.applyExcavatorLook({ dx: 0, dy: -400 });
  assert.ok(h.mission.excavatorAimPitch > 0.55);
  h.mission.setExcavatorControls({ forward: true, jump: true });
  assert.equal(h.calls.becoAttacks[1], 'high_rip');

  h.mission.update(0.05);
  assert.equal(h.calls.shatterAt.length, 2);
  assert.deepEqual(
    {
      radiusM: h.calls.shatterAt[1].radiusM,
      forceScale: h.calls.shatterAt[1].forceScale,
      baseDamage: h.calls.shatterAt[1].baseDamage,
    },
    EXCAVATOR_HIGH_RIP_SHATTER_PARAMS
  );
  assert.ok(h.calls.pushChunks.length >= 1, 'expected moving tracks to call pushChunksInFootprint');
});

test('Step 4 parked OBB & graceful fallback: block() pushes player out of parked tracks OBB, skips while seated, and null GLB keeps foot tools working', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 12, y: 0, z: MURAL_CENTER.z },
    withHero: true,
  });
  await h.mission.load();

  // Parked excavator pushes on-foot player outside trackHalfW/trackHalfL + capsule radius.
  const insideTracks = excavatorLocalToWorld(h.mission.excavator, 0.9, 0.1);
  h.movePlayer(insideTracks.x, insideTracks.z);
  assert.equal(h.mission.block(h.player), true);
  assert.equal(h.player.capsule.start.x, h.player.position.x);
  assert.equal(h.player.capsule.end.z, h.player.position.z);
  assert.equal(h.player.group.position.x, h.player.position.x);
  assert.equal(h.mission.hero.group.position.x, h.player.position.x);

  const dx = h.player.position.x - h.mission.excavator.root.position.x;
  const dz = h.player.position.z - h.mission.excavator.root.position.z;
  const c = Math.cos(h.mission.excavator.yaw);
  const s = Math.sin(h.mission.excavator.yaw);
  const pushedLx = dx * c - dz * s;
  assert.ok(Math.abs(pushedLx) >= h.mission.excavator.trackHalfW + 0.32 - 1e-6);

  // While seated, block() returns false.
  h.movePlayer(EXCAVATOR_START_POS.x + 2.0, EXCAVATOR_START_POS.z);
  assert.equal(h.mission.tryInteract(), true);
  assert.equal(h.mission.block(h.player), false);

  // Null beco-excavator.glb fails softly without breaking Step 1-3 mission.
  const fallback = createHarness({
    startPos: { x: EXCAVATOR_START_POS.x + 2.0, y: 0, z: EXCAVATOR_START_POS.z },
    withHero: true,
    excavatorNull: true,
  });
  assert.equal(await fallback.mission.load(), true);
  assert.equal(fallback.mission.excavator, null);
  assert.equal(fallback.mission.tryInteract(), false);
  fallback.unlockTools();
  assert.equal(fallback.mission.activeTool, 'hammer');
});

test('Step 4 real assets: beco-excavator.glb has Beco_Idle, Beco_WallSmash, Beco_HighReachRip, Beco_ScoopRubble, Bucket_Tip_Socket, and collider nodes', async () => {
  const excavGltf = await parseRealGlb('../public/assets/models/beco-excavator.glb');
  try {
    const clipNames = excavGltf.animations.map((a) => a.name);
    for (const clip of ['Beco_Idle', 'Beco_WallSmash', 'Beco_HighReachRip', 'Beco_ScoopRubble']) {
      assert.ok(clipNames.includes(clip), `beco-excavator.glb missing clip ${clip}`);
    }

    for (const nodeName of [
      'BecoRig',
      'Bucket_Tip_Socket',
      'Turret_Swing',
      'Boom',
      'Stick',
      'Bucket',
      'BoomCyl_Barrel',
      'BoomCyl_Rod',
      'StickCyl_Barrel',
      'StickCyl_Rod',
      'BucketCyl_Barrel',
      'BucketCyl_Rod',
      'COL_Beco_Tracks',
      'COL_Beco_House',
      'COL_Beco_Bucket',
    ]) {
      assert.ok(excavGltf.scene.getObjectByName(nodeName), `beco-excavator.glb missing node ${nodeName}`);
    }

    const rig = excavGltf.scene.getObjectByName('BecoRig');
    assert.equal(rig.userData.mass_kg, 20500);
    assert.equal(rig.userData.track_width_m, 2.98);
    assert.equal(rig.userData.track_length_m, 4.45);
  } finally {
    disposeGltf(excavGltf);
  }
});

test('Step 8A perf presets: touch=false selects desktop preset and overrides Voronoi constructor 120 cap', async () => {
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS), true);
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS.desktop), true);
  assert.equal(Object.isFrozen(MURAL_PERF_PRESETS.phone), true);
  assert.deepEqual(MURAL_PERF_PRESETS.desktop, {
    name: 'desktop',
    maxActiveDynamicChunks: 180,
    dynamicChunkCastShadow: true,
    debrisPool: 110,
    dustPool: 180,
    sprayDecalCap: 200,
  });
  assert.deepEqual(MURAL_PERF_PRESETS.phone, {
    name: 'phone',
    maxActiveDynamicChunks: 70,
    dynamicChunkCastShadow: false,
    debrisPool: 45,
    dustPool: 70,
    sprayDecalCap: 120,
  });

  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: false,
  });
  assert.equal(h.mission.perfPresetName, 'desktop');
  assert.deepEqual(h.mission.perfPreset, MURAL_PERF_PRESETS.desktop);
  assert.equal(await h.mission.load(), true);

  // Ordering guard: VoronoiMuralSystem sets 120 internally; desktop preset (180) must win last.
  assert.deepEqual(h.calls.maxActiveDynamicChunks, [120, 180]);
  assert.deepEqual(h.calls.debrisPoolInits, [{ debrisPool: 110, dustPool: 180 }]);
  assert.deepEqual(h.calls.groundSprayInits, [200]);
  assert.equal(h.mission.groundSpray.capacity, 200);
  assert.deepEqual(h.calls.muralInits, [
    { dynamicChunkCastShadow: true, wallCastShadow: true },
  ]);
  assert.deepEqual(h.calls.dynamicChunkShadowCalls, [true]);
  assert.equal(h.mural.wallMesh.castShadow, true);
  assert.equal(h.mural.detachedChunk.castShadow, true);
});

test('Step 8A perf presets: touch=true selects phone preset with 70 cap, reduced pools/decals, and no dynamic chunk shadows', async () => {
  const h = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: true,
  });
  assert.equal(h.mission.perfPresetName, 'phone');
  assert.deepEqual(h.mission.perfPreset, MURAL_PERF_PRESETS.phone);
  assert.equal(await h.mission.load(), true);

  // Ordering guard: VoronoiMuralSystem sets 120 internally; phone preset (70) must win last.
  assert.deepEqual(h.calls.maxActiveDynamicChunks, [120, 70]);
  assert.deepEqual(h.calls.debrisPoolInits, [{ debrisPool: 45, dustPool: 70 }]);
  assert.deepEqual(h.calls.groundSprayInits, [120]);
  assert.equal(h.mission.groundSpray.capacity, 120);
  assert.deepEqual(h.calls.muralInits, [
    { dynamicChunkCastShadow: false, wallCastShadow: true },
  ]);
  assert.deepEqual(h.calls.dynamicChunkShadowCalls, [false]);
  assert.equal(h.mural.wallMesh.castShadow, true);
  assert.equal(h.mural.detachedChunk.castShadow, false);
});

test('Step 8A perf presets: explicit perfPreset overrides touch and invalid values fall back cleanly', async () => {
  const phoneOverride = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: false,
    perfPreset: 'phone',
  });
  assert.equal(phoneOverride.mission.perfPresetName, 'phone');
  assert.deepEqual(phoneOverride.mission.perfPreset, MURAL_PERF_PRESETS.phone);
  assert.equal(await phoneOverride.mission.load(), true);
  assert.deepEqual(phoneOverride.calls.maxActiveDynamicChunks, [120, 70]);
  assert.deepEqual(phoneOverride.calls.debrisPoolInits, [{ debrisPool: 45, dustPool: 70 }]);
  assert.deepEqual(phoneOverride.calls.groundSprayInits, [120]);
  assert.equal(phoneOverride.mural.wallMesh.castShadow, true);
  assert.equal(phoneOverride.mural.detachedChunk.castShadow, false);

  const desktopOverride = createHarness({
    startPos: { x: MURAL_CENTER.x + 20, y: 0, z: MURAL_CENTER.z },
    touch: true,
    perfPreset: 'desktop',
  });
  assert.equal(desktopOverride.mission.perfPresetName, 'desktop');
  assert.deepEqual(desktopOverride.mission.perfPreset, MURAL_PERF_PRESETS.desktop);
  assert.equal(await desktopOverride.mission.load(), true);
  assert.deepEqual(desktopOverride.calls.maxActiveDynamicChunks, [120, 180]);
  assert.deepEqual(desktopOverride.calls.debrisPoolInits, [{ debrisPool: 110, dustPool: 180 }]);
  assert.deepEqual(desktopOverride.calls.groundSprayInits, [200]);
  assert.equal(desktopOverride.mural.wallMesh.castShadow, true);
  assert.equal(desktopOverride.mural.detachedChunk.castShadow, true);

  const invalidFallback = createHarness({ touch: true, perfPreset: 'ultra-invalid' });
  assert.equal(invalidFallback.mission.perfPresetName, 'phone');
  assert.deepEqual(invalidFallback.mission.perfPreset, MURAL_PERF_PRESETS.phone);
});

test('Step 8A source check: voronoiMural.ts keeps intact wallMesh shadow while gating dynamic chunks and sub-chunks', () => {
  const src = readFileSync(new URL('../src/bongo/mural/voronoiMural.ts', import.meta.url), 'utf8');
  assert.match(src, /dynamicChunkCastShadow\s*=\s*true/);
  assert.match(src, /setDynamicChunkCastShadow\(enabled:\s*boolean\):\s*void/);
  assert.match(src, /this\.wallMesh\.castShadow\s*=\s*true;/);
  assert.match(src, /m\.castShadow\s*=\s*this\.dynamicChunkCastShadow;/);
  assert.match(src, /mesh\.castShadow\s*=\s*this\.dynamicChunkCastShadow;/);
});

test('Step 8B GLB budget: public/assets/models/*.glb total <= 9.5 MB (>=50% reduction), 936 shards keep unit scale and Float32 POSITION', async () => {
  const modelsDir = new URL('../public/assets/models/', import.meta.url);
  const glbFiles = readdirSync(modelsDir).filter((name) => name.endsWith('.glb')).sort();
  assert.equal(glbFiles.length, 9, `expected 9 mural GLBs, found ${glbFiles.length}`);

  let totalBytes = 0;
  for (const name of glbFiles) {
    totalBytes += statSync(new URL(name, modelsDir)).size;
  }
  assert.ok(totalBytes <= 9_500_000, `expected total mural GLBs <= 9,500,000 B, got ${totalBytes}`);
  assert.ok(totalBytes <= 19_475_704 * 0.5, `expected >= 50% reduction from 19,475,704 B, got ${totalBytes}`);

  const manifest = JSON.parse(readFileSync(new URL('../public/assets/models/mural-shards.json', import.meta.url), 'utf8'));
  assert.equal(manifest.count, 936);

  const fracturedGltf = await parseRealGlb('../public/assets/models/mural-fractured.glb');
  try {
    const shardNodes = new Map();
    for (const child of fracturedGltf.scene.children) {
      const m = /^Shard_(\d+)$/i.exec(child.name);
      if (m) shardNodes.set(parseInt(m[1], 10), child);
    }
    assert.equal(shardNodes.size, 936, `expected 936 Shard_* nodes, got ${shardNodes.size}`);
    for (let id = 0; id < 936; id++) {
      const node = shardNodes.get(id);
      assert.ok(node, `missing Shard_${String(id).padStart(3, '0')}`);
      assert.ok(Math.abs(node.scale.x - 1) < 1e-6, `Shard_${id} scale.x=${node.scale.x}`);
      assert.ok(Math.abs(node.scale.y - 1) < 1e-6, `Shard_${id} scale.y=${node.scale.y}`);
      assert.ok(Math.abs(node.scale.z - 1) < 1e-6, `Shard_${id} scale.z=${node.scale.z}`);
      node.traverse((obj) => {
        if (!obj.isMesh) return;
        const pos = obj.geometry.getAttribute('position');
        assert.ok(pos && pos.array instanceof Float32Array, `${obj.name} POSITION must remain Float32Array`);
      });
    }
  } finally {
    disposeGltf(fracturedGltf);
  }

  const subChunksGltf = await parseRealGlb('../public/assets/models/rubble-subchunks.glb');
  try {
    assert.equal(subChunksGltf.scene.children.length, 10);
    for (const child of subChunksGltf.scene.children) {
      assert.ok(Math.abs(child.scale.x - 1) < 1e-6);
      assert.ok(Math.abs(child.scale.y - 1) < 1e-6);
      assert.ok(Math.abs(child.scale.z - 1) < 1e-6);
      child.traverse((obj) => {
        if (!obj.isMesh) return;
        const pos = obj.geometry.getAttribute('position');
        assert.ok(pos && pos.array instanceof Float32Array, `${obj.name} POSITION must remain Float32Array`);
      });
    }
  } finally {
    disposeGltf(subChunksGltf);
  }
});
