import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function isEffectivelyVisible(obj, stopAt) {
  let cur = obj;
  while (cur) {
    if (cur.visible === false) return false;
    if (cur === stopAt) break;
    cur = cur.parent;
  }
  return true;
}

function disposeGeometryAndMaterials(obj, keptGeos, keptMats) {
  if (obj.geometry && !keptGeos.has(obj.geometry)) {
    obj.geometry.dispose?.();
  }
  const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
  for (const m of mats) {
    if (!m || keptMats.has(m)) continue;
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap']) {
      m[k]?.dispose?.();
    }
    m.dispose?.();
  }
}

const TEX_MAP_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'clearcoatNormalMap'];

function canMergeUntexturedSolid(mat) {
  if (!mat || !(mat.isMeshStandardMaterial || mat.isMeshPhysicalMaterial)) return false;
  if (mat.transparent || (mat.opacity !== undefined && mat.opacity < 0.999) || (mat.alphaTest ?? 0) > 0) return false;
  if (mat.wireframe) return false;
  for (const k of TEX_MAP_KEYS) {
    if (mat[k]) return false;
  }
  if (mat.isMeshPhysicalMaterial && ((mat.transmission ?? 0) > 0.01 || (mat.sheen ?? 0) > 0.01 || (mat.iridescence ?? 0) > 0.01)) {
    return false;
  }
  const em = mat.emissive;
  const emInt = mat.emissiveIntensity ?? 1;
  if (em && emInt > 0.01 && (em.r + em.g + em.b) > 0.02) return false;
  return true;
}

function quantizeRoughness(r) {
  return Math.round(Math.min(1, Math.max(0, Number.isFinite(r) ? r : 0.8)) * 4) / 4;
}

function quantizeMetalness(m) {
  const v = Number.isFinite(m) ? m : 0;
  if (v >= 0.55) return 0.9;
  if (v >= 0.15) return 0.35;
  return 0.0;
}

function toVertexColoredGeometry(src, relMat, matColor) {
  const geo = src.index ? src.toNonIndexed() : src.clone();
  geo.applyMatrix4(relMat);
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  // Drop unused UVs/tangents/extra attrs so solid untextured parts always share (position, normal, color)
  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'color') {
      geo.deleteAttribute(attrName);
    }
  }
  const posAttr = geo.getAttribute('position');
  const existingColor = geo.getAttribute('color');
  const cr = matColor ? matColor.r : 1;
  const cg = matColor ? matColor.g : 1;
  const cb = matColor ? matColor.b : 1;
  const colors = new Float32Array(posAttr.count * 3);
  if (existingColor) {
    for (let i = 0; i < posAttr.count; i++) {
      colors[i * 3] = existingColor.getX(i) * cr;
      colors[i * 3 + 1] = existingColor.getY(i) * cg;
      colors[i * 3 + 2] = existingColor.getZ(i) * cb;
    }
  } else {
    for (let i = 0; i < posAttr.count; i++) {
      colors[i * 3] = cr;
      colors[i * 3 + 1] = cg;
      colors[i * 3 + 2] = cb;
    }
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/**
 * Batch visible single-material static meshes under `sceneRoot` by
 * (material.uuid, castShadow, receiveShadow, isSprayable, renderOrder, attrSig).
 * With `mergeUntexturedSolid: true`, also collapses opaque untextured standard/physical
 * materials into quantized vertex-colored PBR buckets (matte/satin/gloss/metal).
 * Optionally removes and disposes hidden nodes (e.g. COL_* or masked aprons)
 * so zero dead geometry stays in the scene graph or GPU memory.
 */
export function batchStaticGlb(sceneRoot, {
  pruneHidden = false,
  skipMesh = null,
  sprayableMeshes = null,
  mergeUntexturedSolid = false,
  solidMode = 'fine',
  singleSolid = false,
  disposeReplaced = true,
  directChildrenOnly = false,
  prefix = 'static-glb-batch',
} = {}) {
  sceneRoot.updateMatrixWorld(true);
  const invRoot = sceneRoot.matrixWorld.clone().invert();
  const sprayableSet = new Set(Array.isArray(sprayableMeshes) ? sprayableMeshes : []);

  const keptGeos = new Set();
  const keptMats = new Set();
  const hiddenToPrune = [];
  const buckets = new Map();
  const resultSprayable = [];

  let rawMeshes = 0;
  let visibleInputMeshes = 0;
  let hiddenSkipped = 0;

  const visit = (obj) => {
    if (!obj.isMesh || obj === sceneRoot) return;
    rawMeshes++;
    if (!isEffectivelyVisible(obj, sceneRoot)) {
      hiddenSkipped++;
      if (pruneHidden) hiddenToPrune.push(obj);
      else {
        if (obj.geometry) keptGeos.add(obj.geometry);
        for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
          if (m) keptMats.add(m);
        }
      }
      return;
    }

    if (skipMesh?.(obj) || obj.isSkinnedMesh || !obj.geometry || Array.isArray(obj.material) || !obj.material) {
      if (obj.geometry) keptGeos.add(obj.geometry);
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (m) keptMats.add(m);
      }
      if (sprayableSet.has(obj)) resultSprayable.push(obj);
      return;
    }

    visibleInputMeshes++;
    const mat = obj.material;
    const isSpray = sprayableSet.has(obj);
    const hasPolyOffset = mat.polygonOffset ? '1' : '0';
    const isSolid = mergeUntexturedSolid && !isSpray && canMergeUntexturedSolid(mat);

    let key;
    let bucketMeta;
    if (isSolid) {
      const coarse = solidMode === 'coarse';
      const rQ = singleSolid
        ? 0.55
        : coarse
          ? ((Number.isFinite(mat.roughness) ? mat.roughness : 0.8) < 0.45 ? 0.22 : 0.85)
          : quantizeRoughness(mat.roughness);
      const mQ = singleSolid
        ? 0.25
        : coarse
          ? ((Number.isFinite(mat.metalness) ? mat.metalness : 0) >= 0.50 ? 0.90 : 0.0)
          : quantizeMetalness(mat.metalness);
      const cc = (singleSolid || coarse) ? 0 : (mat.isMeshPhysicalMaterial && (mat.clearcoat ?? 0) > 0.2 ? 1 : 0);
      const side = mat.side ?? THREE.FrontSide;
      const envInt = (singleSolid || coarse)
        ? (mQ > 0.5 ? 0.75 : 0.35)
        : Math.round(Math.min(1.0, Math.max(0.15, mat.envMapIntensity ?? 0.35)) * 4) / 4;
      const poF = mat.polygonOffset ? (mat.polygonOffsetFactor ?? 0) : 0;
      const poU = mat.polygonOffset ? (mat.polygonOffsetUnits ?? 0) : 0;
      key = `solid|${rQ}|${mQ}|${cc}|${side}|${envInt}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isSpray ? 1 : 0}|${obj.renderOrder || 0}|${hasPolyOffset}|${poF}|${poU}`;
      bucketMeta = { isSolid: true, rQ, mQ, cc, side, envInt, poF, poU, polyOffset: Boolean(mat.polygonOffset) };
    } else {
      keptMats.add(mat);
      const attrSig = Object.keys(obj.geometry.attributes).sort().join(',');
      key = `mat|${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}|${isSpray ? 1 : 0}|${obj.renderOrder || 0}|${hasPolyOffset}|${attrSig}`;
      bucketMeta = { isSolid: false };
    }

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        material: mat,
        castShadow: obj.castShadow,
        receiveShadow: obj.receiveShadow,
        isSpray,
        renderOrder: obj.renderOrder || 0,
        meta: bucketMeta,
        meshes: [],
      };
      buckets.set(key, bucket);
    }
    bucket.meshes.push(obj);
  };

  if (directChildrenOnly) {
    for (const child of sceneRoot.children) visit(child);
  } else {
    sceneRoot.traverse(visit);
  }

  const mergedMeshes = [];
  const toRemove = [];
  const candidateDisposeGeos = new Set();
  const candidateDisposeMats = new Set();
  const relMat = new THREE.Matrix4();
  let batchIdx = 0;

  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) {
      const single = bucket.meshes[0];
      if (!directChildrenOnly) {
        single.matrixAutoUpdate = false;
        single.updateMatrix();
      }
      keptGeos.add(single.geometry);
      keptMats.add(single.material);
      if (bucket.isSpray) resultSprayable.push(single);
      continue;
    }

    const parts = [];
    for (const mesh of bucket.meshes) {
      relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
      if (bucket.meta.isSolid) {
        parts.push(toVertexColoredGeometry(mesh.geometry, relMat, mesh.material.color));
      } else {
        const src = mesh.geometry;
        const geo = src.index ? src.toNonIndexed() : src.clone();
        geo.applyMatrix4(relMat);
        if (!geo.getAttribute('normal')) geo.computeVertexNormals();
        parts.push(geo);
      }
    }

    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) {
      for (const mesh of bucket.meshes) {
        if (!directChildrenOnly) {
          mesh.matrixAutoUpdate = false;
          mesh.updateMatrix();
        }
        keptGeos.add(mesh.geometry);
        keptMats.add(mesh.material);
        if (bucket.isSpray) resultSprayable.push(mesh);
      }
      continue;
    }

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    let batchMat = bucket.material;
    if (bucket.meta.isSolid) {
      const { rQ, mQ, cc, side, envInt, poF, poU, polyOffset } = bucket.meta;
      batchMat = cc
        ? new THREE.MeshPhysicalMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: rQ,
            metalness: mQ,
            clearcoat: 0.65,
            clearcoatRoughness: Math.min(0.35, rQ * 0.6),
            side,
            envMapIntensity: envInt,
            polygonOffset: polyOffset,
            polygonOffsetFactor: poF,
            polygonOffsetUnits: poU,
          })
        : new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: rQ,
            metalness: mQ,
            side,
            envMapIntensity: envInt,
            polygonOffset: polyOffset,
            polygonOffsetFactor: poF,
            polygonOffsetUnits: poU,
          });
      batchMat.name = `${prefix}-solid-${batchIdx}`;
      keptMats.add(batchMat);
      for (const mesh of bucket.meshes) candidateDisposeMats.add(mesh.material);
    }

    for (const mesh of bucket.meshes) {
      candidateDisposeGeos.add(mesh.geometry);
      toRemove.push(mesh);
    }

    const batchMesh = new THREE.Mesh(merged, batchMat);
    batchMesh.name = `${prefix}-${bucket.meta.isSolid ? `solid-${batchIdx}` : (bucket.material.name || batchIdx)}${bucket.isSpray ? '-spray' : ''}`;
    batchMesh.castShadow = bucket.castShadow;
    batchMesh.receiveShadow = bucket.receiveShadow;
    batchMesh.renderOrder = bucket.renderOrder;
    batchMesh.matrixAutoUpdate = false;
    batchMesh.updateMatrix();
    if (bucket.isSpray) {
      batchMesh.userData.isSprayable = true;
      resultSprayable.push(batchMesh);
    }
    mergedMeshes.push(batchMesh);
    batchIdx++;
  }

  for (const mesh of toRemove) mesh.removeFromParent();
  if (disposeReplaced) {
    for (const g of candidateDisposeGeos) {
      if (!keptGeos.has(g)) g.dispose?.();
    }
    for (const m of candidateDisposeMats) {
      if (!keptMats.has(m)) m.dispose?.();
    }
  }
  for (const h of hiddenToPrune) {
    h.removeFromParent();
    if (disposeReplaced) disposeGeometryAndMaterials(h, keptGeos, keptMats);
  }
  for (const bm of mergedMeshes) sceneRoot.add(bm);

  let visibleOutputMeshes = 0;
  sceneRoot.traverse((obj) => {
    if (obj.isMesh && isEffectivelyVisible(obj, sceneRoot)) visibleOutputMeshes++;
  });

  return {
    sprayableMeshes: resultSprayable,
    stats: {
      rawMeshes,
      visibleInputMeshes,
      visibleOutputMeshes,
      hiddenSkipped,
      hiddenPruned: hiddenToPrune.length,
    },
  };
}
