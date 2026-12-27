import * as THREE from 'three';

/**
 * Distance- & frustum-gated low-resolution planar water reflector for IU Lake
 * and campus ponds.
 *
 * Uses oblique near-plane clipping (mirror plane y = waterY) so underwater
 * geometry never leaks into reflections. Costs **0 draw calls** whenever the
 * viewer is beyond `maxDistance` (e.g., Main Gate spawn & Mural Front are >550 m away!).
 */
export function createWaterPlanarReflector({
  waterY = 0.021,
  maxDistance = 260,
  waterBoxes = [],
  scale = 0.5,
  interval = 1,
  useHalfFloat = false,
} = {}) {
  const virtualCamera = new THREE.PerspectiveCamera();
  const reflectorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -waterY);
  const normal = new THREE.Vector3(0, 1, 0);
  const reflectorWorldPos = new THREE.Vector3(0, waterY, 0);
  const cameraWorldPos = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3(0, 0, -1);
  const clipPlane = new THREE.Vector4();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const q = new THREE.Vector4();
  const textureMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const tmpBox = new THREE.Box3();

  let targetRT = null;
  let rtWidth = 0;
  let rtHeight = 0;
  let frameCounter = 0;
  let activeThisFrame = false;
  let lastReflectCalls = 0;
  let disposed = false;

  const ensureTarget = (renderer) => {
    const size = new THREE.Vector2();
    renderer.getDrawingBufferSize(size);
    const w = Math.max(64, Math.round(size.x * Math.max(0.15, Math.min(0.75, scale))));
    const h = Math.max(64, Math.round(size.y * Math.max(0.15, Math.min(0.75, scale))));
    if (targetRT && rtWidth === w && rtHeight === h) return targetRT;
    targetRT?.dispose();
    rtWidth = w;
    rtHeight = h;
    targetRT = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    return targetRT;
  };

  function isWaterInRangeAndFrustum(camera, viewerPos) {
    if (!waterBoxes.length || !viewerPos) return false;
    let nearby = false;
    camera.updateMatrixWorld();
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);
    for (const box of waterBoxes) {
      const dx = Math.max(box.minX - viewerPos.x, 0, viewerPos.x - box.maxX);
      const dz = Math.max(box.minZ - viewerPos.z, 0, viewerPos.z - box.maxZ);
      const dist = Math.hypot(dx, dz);
      if (dist > maxDistance) continue;
      tmpBox.min.set(box.minX, waterY - 0.5, box.minZ);
      tmpBox.max.set(box.maxX, waterY + 2.0, box.maxZ);
      if (frustum.intersectsBox(tmpBox)) {
        nearby = true;
        break;
      }
    }
    return nearby;
  }

  function renderIfVisible(renderer, scene, camera, viewerPos, {
    enabled = true,
    hideObjects = [],
    waterMeshes = [],
  } = {}) {
    activeThisFrame = false;
    lastReflectCalls = 0;
    if (disposed || !enabled || !renderer || !scene || !camera || scale <= 0) return false;
    if (camera.position.y <= waterY + 0.05) return false;
    if (!isWaterInRangeAndFrustum(camera, viewerPos)) return false;

    activeThisFrame = true;
    const rt = ensureTarget(renderer);
    frameCounter++;
    if (interval > 1 && frameCounter % interval !== 0 && frameCounter > 2) {
      return true;
    }

    reflectorWorldPos.set(camera.position.x, waterY, camera.position.z);
    cameraWorldPos.setFromMatrixPosition(camera.matrixWorld);
    view.subVectors(reflectorWorldPos, cameraWorldPos);
    if (view.dot(normal) > 0) return false;

    view.reflect(normal).negate();
    view.add(reflectorWorldPos);

    rotationMatrix.extractRotation(camera.matrixWorld);
    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPos);
    target.subVectors(reflectorWorldPos, lookAtPosition).reflect(normal).negate().add(reflectorWorldPos);

    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.near = camera.near;
    virtualCamera.far = camera.far;
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    textureMatrix.multiply(virtualCamera.projectionMatrix);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);

    // Oblique near-plane clipping strictly at water surface y = waterY
    reflectorPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPos);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    clipPlane.set(reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant);
    const projectionMatrix = virtualCamera.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + projectionMatrix.elements[8]) / projectionMatrix.elements[0];
    q.y = (Math.sign(clipPlane.y) + projectionMatrix.elements[9]) / projectionMatrix.elements[5];
    q.z = -1.0;
    q.w = (1.0 + projectionMatrix.elements[10]) / projectionMatrix.elements[14];
    clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
    projectionMatrix.elements[2] = clipPlane.x;
    projectionMatrix.elements[6] = clipPlane.y;
    projectionMatrix.elements[10] = clipPlane.z + 1.0;
    projectionMatrix.elements[14] = clipPlane.w;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoUpdate = renderer.shadowMap.autoUpdate;
    const prevToneMapping = renderer.toneMapping;
    const hiddenPrev = [];
    for (const obj of [...waterMeshes, ...hideObjects]) {
      if (obj && obj.visible) {
        hiddenPrev.push(obj);
        obj.visible = false;
      }
    }

    const callsBefore = renderer.info.render.calls;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear();
    renderer.render(scene, virtualCamera);
    lastReflectCalls = Math.max(0, renderer.info.render.calls - callsBefore);

    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.autoUpdate = prevAutoUpdate;
    renderer.toneMapping = prevToneMapping;
    for (const obj of hiddenPrev) obj.visible = true;
    return true;
  }

  return {
    get texture() { return targetRT?.texture ?? null; },
    get textureMatrix() { return textureMatrix; },
    get activeThisFrame() { return activeThisFrame; },
    get lastReflectCalls() { return lastReflectCalls; },
    get disposed() { return disposed; },
    setQuality({ scale: nextScale, interval: nextInterval } = {}) {
      if (Number.isFinite(nextScale) && nextScale !== scale) {
        scale = nextScale;
        if (scale <= 0) {
          targetRT?.dispose();
          targetRT = null;
          rtWidth = rtHeight = 0;
        } else {
          rtWidth = 0; // Trigger clean resize on next visible render
        }
      }
      if (Number.isFinite(nextInterval) && nextInterval >= 1) interval = Math.floor(nextInterval);
    },
    renderIfVisible,
    dispose() {
      if (disposed) return;
      disposed = true;
      targetRT?.dispose();
      targetRT = null;
    },
  };
}
