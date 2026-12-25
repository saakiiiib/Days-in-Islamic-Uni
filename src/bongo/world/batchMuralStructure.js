import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const MURAL_HIDE_PATTERN = /^(COL_|Mural_Tile_|Mural_Backing|Rubble_Prefab)/i;
export const MURAL_SPRAYABLE_PATTERN = /Step|Plinth/i;

function isEffectivelyVisible(obj, stopAt) {
  let cur = obj;
  while (cur) {
    if (cur.visible === false) return false;
    if (cur === stopAt) break;
    cur = cur.parent;
  }
  return true;
}

function containsAnyMesh(obj) {
  let found = false;
  obj.traverse((child) => {
    if (child.isMesh) found = true;
  });
  return found;
}

function containsVisibleMesh(obj, stopAt) {
  let found = false;
  obj.traverse((child) => {
    if (child.isMesh && isEffectivelyVisible(child, stopAt)) found = true;
  });
  return found;
}

/**
 * Batch visible single-material meshes of mural-structure.glb by
 * (material.uuid, isSprayable, geometryAttributeSignature) AFTER
 * extractLocalColliders() and tuneGlbMeshes().
 *
 * Hidden COL_* / Mural_Tile_* / Mural_Backing / Rubble_Prefab nodes are
 * skipped and preserved intact. NEVER pass mural-fractured.glb here.
 */
export function batchMuralStructure(sceneRoot, { sprayableMeshes = null, isSprayable = null } = {}) {
  sceneRoot.updateMatrixWorld(true);
  const invRoot = sceneRoot.matrixWorld.clone().invert();
  const sprayableSet = new Set(Array.isArray(sprayableMeshes) ? sprayableMeshes : []);
  const checkSprayable =
    typeof isSprayable === 'function'
      ? isSprayable
      : Array.isArray(sprayableMeshes)
        ? (mesh) => sprayableSet.has(mesh)
        : (mesh) => MURAL_SPRAYABLE_PATTERN.test(mesh.name);

  let rawNodes = 0;
  let hiddenNodesSkipped = 0;
  for (const child of sceneRoot.children) {
    if (!containsAnyMesh(child)) continue;
    rawNodes++;
    if (!containsVisibleMesh(child, sceneRoot)) hiddenNodesSkipped++;
  }

  const buckets = new Map();
  const keptUnbatchedGeos = new Set();
  const resultSprayable = [];
  let rawMeshes = 0;
  let hiddenSkipped = 0;
  let visibleInputMeshes = 0;

  sceneRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    rawMeshes++;
    if (!isEffectivelyVisible(obj, sceneRoot)) {
      hiddenSkipped++;
      if (obj.geometry) keptUnbatchedGeos.add(obj.geometry);
      return;
    }
    visibleInputMeshes++;

    const sprayable = Boolean(checkSprayable(obj));
    if (!obj.geometry || Array.isArray(obj.material) || !obj.material) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
      obj.userData.isSprayable = sprayable;
      if (obj.geometry) keptUnbatchedGeos.add(obj.geometry);
      if (sprayable) resultSprayable.push(obj);
      return;
    }

    const attrSig = Object.keys(obj.geometry.attributes).sort().join(',');
    const key = `${obj.material.uuid}|${sprayable ? '1' : '0'}|${attrSig}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: obj.material, sprayable, meshes: [] };
      buckets.set(key, bucket);
    }
    bucket.meshes.push(obj);
  });

  const mergedMeshes = [];
  const removableMeshes = [];
  const candidateDisposeGeos = new Set();
  const relativeMatrix = new THREE.Matrix4();
  let batchIndex = 0;

  for (const { material, sprayable, meshes } of buckets.values()) {
    if (meshes.length < 2) {
      const single = meshes[0];
      single.castShadow = true;
      single.receiveShadow = true;
      single.matrixAutoUpdate = false;
      single.updateMatrix();
      single.userData.isSprayable = sprayable;
      keptUnbatchedGeos.add(single.geometry);
      if (sprayable) resultSprayable.push(single);
      continue;
    }

    const parts = [];
    for (const mesh of meshes) {
      const sourceGeo = mesh.geometry;
      const geo = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();
      relativeMatrix.multiplyMatrices(invRoot, mesh.matrixWorld);
      geo.applyMatrix4(relativeMatrix);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      parts.push(geo);
    }

    const merged = mergeGeometries(parts, false);
    for (const part of parts) part.dispose();
    if (!merged) {
      for (const mesh of meshes) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.userData.isSprayable = sprayable;
        keptUnbatchedGeos.add(mesh.geometry);
        if (sprayable) resultSprayable.push(mesh);
      }
      continue;
    }

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    for (const mesh of meshes) {
      candidateDisposeGeos.add(mesh.geometry);
      removableMeshes.push(mesh);
    }

    const batchMesh = new THREE.Mesh(merged, material);
    batchMesh.name = `mural-structure-batch-${material.name || batchIndex}-${sprayable ? 'spray' : 'static'}`;
    batchMesh.castShadow = true;
    batchMesh.receiveShadow = true;
    batchMesh.matrixAutoUpdate = false;
    batchMesh.updateMatrix();
    batchMesh.userData.isSprayable = sprayable;
    mergedMeshes.push(batchMesh);
    if (sprayable) resultSprayable.push(batchMesh);
    batchIndex++;
  }

  for (const mesh of removableMeshes) mesh.removeFromParent();
  for (const oldGeo of candidateDisposeGeos) {
    if (!keptUnbatchedGeos.has(oldGeo)) oldGeo.dispose();
  }
  for (const batchMesh of mergedMeshes) sceneRoot.add(batchMesh);

  let visibleMergedDrawCalls = 0;
  sceneRoot.traverse((obj) => {
    if (obj.isMesh && isEffectivelyVisible(obj, sceneRoot)) visibleMergedDrawCalls++;
  });

  const stats = {
    rawNodes,
    rawMeshes,
    hiddenNodesSkipped,
    hiddenSkipped,
    visibleInputMeshes,
    visibleMergedDrawCalls,
    sprayableCount: resultSprayable.length,
  };
  sceneRoot.userData.batchStats = stats;

  return { sprayableMeshes: resultSprayable, stats };
}
