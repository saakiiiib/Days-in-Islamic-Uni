import * as THREE from 'three';
import { createHujurCharacter, createNiqabCharacter, animateCharacterWalk, moveCampusNPCTo, disposeCampusCharacter } from '../player/campusCharacters.js';
import { batchStaticGlb } from './batchStaticGlb.js';

const SIDE_CHAR_SHOW_DIST = 80;
const SIDE_CHAR_HIDE_DIST = 92;
const SIDE_CHAR_SHADOW_DIST = 45;

function batchCharacterPivots(model) {
  const ownedGeos = [];
  const ownedMats = [];
  const groups = [];
  const skipSet = new Set();
  const rig = model.userData?.campusRig;
  for (const key of ['standingParts', 'seatedParts']) {
    if (Array.isArray(rig?.[key])) for (const p of rig[key]) skipSet.add(p);
  }
  model.traverse((node) => {
    if (node.isGroup || node === model) groups.push(node);
  });
  for (const grp of groups) {
    const directMeshes = grp.children.filter((c) => c.isMesh && !skipSet.has(c));
    if (directMeshes.length < 2) continue;
    const before = new Set(grp.children);
    batchStaticGlb(grp, {
      mergeUntexturedSolid: true,
      solidMode: 'coarse',
      singleSolid: true,
      disposeReplaced: false,
      directChildrenOnly: true,
      skipMesh: (obj) => skipSet.has(obj),
      prefix: 'side-char-batch',
    });
    for (const child of grp.children) {
      if (!before.has(child) && child.isMesh) {
        if (child.geometry) ownedGeos.push(child.geometry);
        if (child.material) ownedMats.push(child.material);
      }
    }
  }
  // Disable shadows on tiny facial/accessory sub-parts and record larger shadow casters for distance gating.
  const shadowMeshes = [];
  const tmpBox = new THREE.Box3();
  const tmpSize = new THREE.Vector3();
  model.updateMatrixWorld(true);
  model.traverse((obj) => {
    if (!obj.isMesh || !obj.castShadow) return;
    tmpBox.setFromObject(obj);
    tmpBox.getSize(tmpSize);
    const maxDim = Math.max(tmpSize.x, tmpSize.y, tmpSize.z);
    if (maxDim < 0.16) {
      obj.castShadow = false;
    } else {
      shadowMeshes.push(obj);
    }
  });
  return { ownedGeos, ownedMats, shadowMeshes };
}

/**
 * Authentic 3D Campus Side Characters placed at landmark locations across Islamic University:
 * 1. Central Mosque (কেন্দ্রীয় মসজিদ): Senior Imam in ivory robe and crimson houndstooth keffiyeh.
 * 2. Faculty of Theology (ধর্মতত্ত্ব অনুষদ): Respected Islamic Studies scholar in olive/sand robe.
 * 3. Main Gate Promenade (প্রধান ফটক ওয়াকওয়ে): Niqab student walking toward campus entrance.
 * 4. Central Library (কেন্দ্রীয় গ্রন্থাগার): Scholar & Niqab student in discussion.
 */
export class CampusSideCharacters {
  constructor(queries) {
    this.queries = queries;
    this.group = new THREE.Group();
    this.group.name = 'islamic-university-side-characters';
    this.characters = [];
    this.time = 0;

    this.spawnCharacters();
  }

  spawnCharacters() {
    const sideNpcDefs = [
      {
        id: 'central-mosque-imam',
        name: 'Imam (কেন্দ্রীয় মসজিদ)',
        type: 'hujur',
        options: {
          robeColor: '#f7f6ee',
          scarfColor: '#9e2528',
          beardColor: '#2b231f',
          skinColor: '#ba8667',
          scale: 0.88,
        },
        x: -122.0,
        z: -108.0,
        yaw: 1.2,
        behavior: 'idle',
      },
      {
        id: 'theology-faculty-scholar',
        name: 'Professor of Hadith (ধর্মতত্ত্ব অনুষদ)',
        type: 'hujur',
        options: {
          robeColor: '#e5ded0',
          scarfColor: '#246345',
          beardColor: '#453c35',
          skinColor: '#c4906f',
          scale: 0.88,
        },
        x: -122.5,
        z: -62.0,
        yaw: -0.85,
        behavior: 'patrol',
        waypointA: { x: -122.5, z: -62.0 },
        waypointB: { x: -122.5, z: -78.0 },
      },
      {
        id: 'main-gate-student-niqab',
        name: 'Student (প্রধান ফটক)',
        type: 'niqab',
        options: {
          robeColor: '#1a1a1f',
          scarfColor: '#121216',
          skinColor: '#cca383',
          scale: 0.85,
        },
        x: 294.0,
        z: -63.0,
        yaw: 2.1,
        behavior: 'patrol',
        waypointA: { x: 294.0, z: -63.0 },
        waypointB: { x: 278.0, z: -56.0 },
      },
      {
        id: 'library-scholar',
        name: 'Researcher (কেন্দ্রীয় গ্রন্থাগার)',
        type: 'hujur',
        options: {
          robeColor: '#ebe7da',
          scarfColor: '#8a2325',
          beardColor: '#201b17',
          scale: 0.86,
        },
        x: -20.5,
        z: -192.0,
        yaw: 1.57,
        behavior: 'idle',
      },
      {
        id: 'library-student-niqab',
        name: 'Student (কেন্দ্রীয় গ্রন্থাগার)',
        type: 'niqab',
        options: {
          robeColor: '#202228',
          scarfColor: '#181a20',
          skinColor: '#d2aa8c',
          scale: 0.84,
        },
        x: -20.5,
        z: -194.2,
        yaw: 1.2,
        behavior: 'idle',
      },
    ];

    for (const def of sideNpcDefs) {
      const model = def.type === 'niqab'
        ? createNiqabCharacter(def.options)
        : createHujurCharacter(def.options);

      const y = this.queries ? this.queries.groundHeight(def.x, def.z) : 0;
      model.position.set(def.x, y, def.z);
      model.rotation.y = def.yaw;
      const batched = batchCharacterPivots(model);

      this.group.add(model);
      this.characters.push({
        ...def,
        model,
        batched,
        currentTarget: def.waypointB || null,
        walkSpeed: 0.95,
      });
    }
  }

  update(dt, viewerPosition = null) {
    const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.time += safeDt;

    for (const char of this.characters) {
      if (viewerPosition && Number.isFinite(viewerPosition.x) && Number.isFinite(viewerPosition.z)) {
        const d = Math.hypot(char.model.position.x - viewerPosition.x, char.model.position.z - viewerPosition.z);
        if (char.model.visible && d > SIDE_CHAR_HIDE_DIST) char.model.visible = false;
        else if (!char.model.visible && d < SIDE_CHAR_SHOW_DIST) char.model.visible = true;
        const castNow = char.model.visible && d < SIDE_CHAR_SHADOW_DIST;
        if (char._shadowActive !== castNow) {
          char._shadowActive = castNow;
          for (const sm of char.batched?.shadowMeshes ?? []) sm.castShadow = castNow;
        }
      } else {
        char.model.visible = true;
      }
      if (safeDt <= 0) continue;
      if (char.behavior === 'patrol' && char.currentTarget) {
        const speed = moveCampusNPCTo(char.model, char.currentTarget, dt, char.walkSpeed);
        if (this.queries) {
          char.model.position.y = this.queries.groundHeight(char.model.position.x, char.model.position.z);
        }
        if (char.model.visible) animateCharacterWalk(char.model, dt, speed);

        const dist = Math.hypot(char.model.position.x - char.currentTarget.x, char.model.position.z - char.currentTarget.z);
        if (dist < 0.25) {
          char.currentTarget = char.currentTarget === char.waypointB ? char.waypointA : char.waypointB;
        }
      } else if (char.model.visible) {
        // Idle animation: subtle breathing and gentle head look
        animateCharacterWalk(char.model, dt, 0);
        const rig = char.model.userData?.campusRig;
        if (rig?.headPivot) {
          rig.headPivot.rotation.y = Math.sin(this.time * 0.8 + char.x) * 0.18;
          rig.headPivot.rotation.x = 0.02 + Math.sin(this.time * 1.4) * 0.015;
        }
      }
    }
  }

  dispose() {
    for (const char of this.characters) {
      for (const g of char.batched?.ownedGeos ?? []) g.dispose?.();
      for (const m of char.batched?.ownedMats ?? []) m.dispose?.();
      disposeCampusCharacter(char.model);
    }
    this.characters.length = 0;
    this.group.clear();
  }
}
