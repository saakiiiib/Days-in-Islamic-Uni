import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Selective HDR Bloom post-processing pipeline (`EffectComposer` + `RenderPass` +
 * half/quarter-res `UnrealBloomPass` + `OutputPass`).
 *
 * Strictly uses threshold >= 1.0 so sunlit white plaster and clouds NEVER blow out,
 * while streetlamps, warm lit windows, glowing 3D IU signage, and headlights bloom cleanly.
 * Bypasses cleanly to direct `renderer.render()` when `enabled === false` (`Low` tier).
 */
export function createCampusPostProcessing(renderer, scene, camera, preset = {}) {
  const hasGL = Boolean(renderer?.getContext?.());
  let lastSceneCalls = 0;
  let lastSceneTriangles = 0;
  let lastSceneGeometries = 0;
  let lastSceneTextures = 0;

  if (!hasGL || typeof window === 'undefined') {
    return {
      active: false,
      get lastSceneCalls() { return lastSceneCalls; },
      get lastSceneTriangles() { return lastSceneTriangles; },
      get lastSceneGeometries() { return lastSceneGeometries; },
      get lastSceneTextures() { return lastSceneTextures; },
      setQuality() {},
      resize() {},
      render(activeCam) {
        if (renderer?.render && scene && (activeCam ?? camera)) {
          renderer.render(scene, activeCam ?? camera);
          lastSceneCalls = renderer.info?.render?.calls ?? 0;
          lastSceneTriangles = renderer.info?.render?.triangles ?? 0;
          lastSceneGeometries = renderer.info?.memory?.geometries ?? 0;
          lastSceneTextures = renderer.info?.memory?.textures ?? 0;
        }
      },
      dispose() {},
    };
  }

  let enabled = Boolean(preset.bloomEnabled);
  let bloomScale = Number.isFinite(preset.bloomScale) ? preset.bloomScale : 0.5;
  let bloomStrength = Number.isFinite(preset.bloomStrength) ? preset.bloomStrength : 0.34;
  let bloomThreshold = Number.isFinite(preset.bloomThreshold) ? preset.bloomThreshold : 1.02;
  let bloomRadius = Number.isFinite(preset.bloomRadius) ? preset.bloomRadius : 0.45;
  let msaaSamples = Number.isFinite(preset.msaaSamples) ? preset.msaaSamples : 0;
  let width = Math.max(1, window.innerWidth);
  let height = Math.max(1, window.innerHeight);
  let pixelRatio = renderer.getPixelRatio?.() ?? 1;
  let disposed = false;

  let composer = null;
  let renderTarget = null;
  let renderPass = null;
  let bloomPass = null;
  let outputPass = null;

  function buildComposer() {
    if (composer || disposed || !enabled || bloomScale <= 0) return;
    const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
    const rtW = Math.max(64, Math.round(width * pixelRatio));
    const rtH = Math.max(64, Math.round(height * pixelRatio));
    renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      type: THREE.HalfFloatType,
      samples: isWebGL2 && msaaSamples > 0 ? Math.min(4, msaaSamples) : 0,
    });
    composer = new EffectComposer(renderer, renderTarget);
    composer.setPixelRatio(1); // renderTarget already uses drawing-buffer pixels
    composer.setSize(rtW, rtH);

    renderPass = new RenderPass(scene, camera);
    const origRenderPassRender = renderPass.render.bind(renderPass);
    renderPass.render = (r, writeBuffer, readBuffer, deltaTime, maskActive) => {
      origRenderPassRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
      // Record the true scene-pass stats right after RenderPass before UnrealBloomPass/OutputPass reset renderer.info.
      lastSceneCalls = r.info?.render?.calls ?? 0;
      lastSceneTriangles = r.info?.render?.triangles ?? 0;
      lastSceneGeometries = r.info?.memory?.geometries ?? 0;
      lastSceneTextures = r.info?.memory?.textures ?? 0;
    };
    bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(32, Math.round(rtW * bloomScale)),
        Math.max(32, Math.round(rtH * bloomScale)),
      ),
      bloomStrength,
      bloomRadius,
      bloomThreshold,
    );
    outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
  }

  function destroyComposer() {
    if (!composer) return;
    bloomPass?.dispose?.();
    renderPass?.dispose?.();
    outputPass?.dispose?.();
    composer.dispose?.();
    renderTarget?.dispose?.();
    composer = null;
    renderTarget = null;
    renderPass = null;
    bloomPass = null;
    outputPass = null;
  }

  function resize(w, h, dpr = renderer.getPixelRatio?.() ?? 1) {
    width = Math.max(1, w);
    height = Math.max(1, h);
    pixelRatio = Math.max(1, dpr);
    if (!composer) return;
    const rtW = Math.max(64, Math.round(width * pixelRatio));
    const rtH = Math.max(64, Math.round(height * pixelRatio));
    composer.setPixelRatio(1);
    composer.setSize(rtW, rtH);
    if (bloomPass?.resolution?.set) {
      bloomPass.resolution.set(
        Math.max(32, Math.round(rtW * bloomScale)),
        Math.max(32, Math.round(rtH * bloomScale)),
      );
      bloomPass.setSize(
        Math.max(32, Math.round(rtW * bloomScale)),
        Math.max(32, Math.round(rtH * bloomScale)),
      );
    }
  }

  function setQuality(nextPreset = {}) {
    if (disposed) return;
    const nextEnabled = Boolean(nextPreset.bloomEnabled);
    const nextMsaa = Number.isFinite(nextPreset.msaaSamples) ? nextPreset.msaaSamples : 0;
    const rebuildNeeded = nextEnabled !== enabled || nextMsaa !== msaaSamples;
    enabled = nextEnabled;
    bloomScale = Number.isFinite(nextPreset.bloomScale) ? nextPreset.bloomScale : 0.5;
    bloomStrength = Number.isFinite(nextPreset.bloomStrength) ? nextPreset.bloomStrength : 0.34;
    bloomThreshold = Number.isFinite(nextPreset.bloomThreshold) ? nextPreset.bloomThreshold : 1.02;
    bloomRadius = Number.isFinite(nextPreset.bloomRadius) ? nextPreset.bloomRadius : 0.45;
    msaaSamples = nextMsaa;

    if (rebuildNeeded) {
      destroyComposer();
      if (enabled) buildComposer();
    } else if (composer && bloomPass) {
      bloomPass.strength = bloomStrength;
      bloomPass.threshold = bloomThreshold;
      bloomPass.radius = bloomRadius;
      resize(width, height, pixelRatio);
    }
  }

  if (enabled) buildComposer();

  return {
    get active() { return Boolean(composer) && enabled && !disposed; },
    get lastSceneCalls() { return lastSceneCalls; },
    get lastSceneTriangles() { return lastSceneTriangles; },
    get lastSceneGeometries() { return lastSceneGeometries; },
    get lastSceneTextures() { return lastSceneTextures; },
    setQuality,
    resize,
    render(activeCam) {
      const cam = activeCam ?? camera;
      if (disposed || !cam) return;
      if (composer && enabled && renderPass) {
        renderPass.camera = cam;
        composer.render();
      } else {
        renderer.render(scene, cam);
        lastSceneCalls = renderer.info?.render?.calls ?? 0;
        lastSceneTriangles = renderer.info?.render?.triangles ?? 0;
        lastSceneGeometries = renderer.info?.memory?.geometries ?? 0;
        lastSceneTextures = renderer.info?.memory?.textures ?? 0;
      }
    },
    setBloomBoost(multiplier = 1.0) {
      if (bloomPass) {
        bloomPass.strength = bloomStrength * Math.max(0.2, Math.min(2.0, multiplier));
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      destroyComposer();
    },
  };
}
