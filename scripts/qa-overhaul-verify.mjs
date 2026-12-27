/**
 * Automated headless Chromium WebGL QA runner for exp/graphics-overhaul.
 * Uses native Node 24 WebSocket + CDP against Vite dev server with a transient
 * served-only __qaOverhaul hook (never mutates src/ or dist/ on disk!).
 *
 * Captures all 7 required screenshots + qa-metrics.json into /workspace/iu-overhaul-qa/.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const REPO = resolve('/workspace/days-in-islamic-uni');
const OUT_DIR = resolve('/workspace/iu-overhaul-qa');
const PORT = Number(process.env.QA_PORT || 4191);
const CDP_PORT = Number(process.env.QA_CDP_PORT || 9241);
await mkdir(OUT_DIR, { recursive: true });

const viteProc = spawn('npx', ['vite', '--config', 'scripts/qa-vite.config.mjs', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: REPO,
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((res, rej) => {
  let out = '';
  const t = setTimeout(() => rej(new Error('Vite startup timeout: ' + out)), 25000);
  viteProc.stdout.on('data', (d) => {
    out += d.toString();
    if (out.includes(String(PORT))) { clearTimeout(t); res(); }
  });
  viteProc.stderr.on('data', (d) => { out += d.toString(); });
  viteProc.on('exit', (code) => { clearTimeout(t); rej(new Error('Vite exited ' + code + ': ' + out)); });
});
console.log(`Vite ready at http://127.0.0.1:${PORT}/`);

const chrome = spawn('/usr/bin/google-chrome', [
  '--headless=new',
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu-sandbox',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--window-size=1280,720',
  `--remote-debugging-port=${CDP_PORT}`,
  'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

async function waitForCdp() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const list = await r.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('CDP endpoint did not start');
}

const wsUrl = await waitForCdp();
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
const consoleErrors = [];
const consoleWarnings = [];
const pageErrors = [];
const failedRequests = [];
const seenUrls = [];

ws.onmessage = async (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { r, j } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) j(new Error(msg.error.message));
    else r(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    pageErrors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text || 'exception');
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (msg.params.type === 'error') consoleErrors.push(txt);
    else if (msg.params.type === 'warning') consoleWarnings.push(txt);
  } else if (msg.method === 'Network.responseReceived') {
    const url = msg.params.response.url;
    seenUrls.push(url);
    if (msg.params.response.status >= 400) {
      failedRequests.push({ url, status: msg.params.response.status });
    }
  } else if (msg.method === 'Fetch.requestPaused') {
    const { requestId, request } = msg.params;
    try {
      if (request.url.includes('/src/main.js') && !request.url.includes('?t=')) {
        const resp = await fetch(request.url);
        const src = await resp.text();
        const patchedSrc = src.replace(
          "if (!muralMission?.isDrivingExcavator) chase.updateTravel(elapsed, simulation.entity, { dx: 0, dy: 0 });",
          "if (globalThis.__qaPinCam) { camera.position.set(globalThis.__qaPinCam.cx, globalThis.__qaPinCam.cy, globalThis.__qaPinCam.cz); camera.lookAt(globalThis.__qaPinCam.lx, globalThis.__qaPinCam.ly, globalThis.__qaPinCam.lz); camera.updateMatrixWorld(true); } else if (!muralMission?.isDrivingExcavator) { chase.updateTravel(elapsed, simulation.entity, { dx: 0, dy: 0 }); }",
        );
        const injected = patchedSrc + `\n
globalThis.__qaOverhaul = {
  get ready() { return !!renderer && !!scene && !!camera && !!world && !!simulation && state === 'playing'; },
  get isInitReady() { return !!renderer && !!scene && !!camera && !!world && state === 'ready'; },
  setMode({ timeOfDay, weather, quality, shadowMode, collapsed }) {
    if (quality) applyQualityPreset(quality, { persist: false });
    if (shadowMode) { currentShadowMode = shadowMode; applyShadowSettings(); }
    if (timeOfDay) graphicsOverrides.timeOfDay = timeOfDay;
    if (weather) graphicsOverrides.weather = weather;
    graphicsPanel?.setState?.({
      timeOfDay: graphicsOverrides.timeOfDay || lightingConfig.timeOfDay,
      weather: graphicsOverrides.weather || 'clear',
      quality: currentQualityId,
      shadowMode: currentShadowMode,
      ...(collapsed !== undefined ? { collapsed } : {}),
    });
    applyLighting();
  },
  teleportAndLook(px, py, pz, yaw, cx, cy, cz, lx, ly, lz, frames = 4, { pinCam = false } = {}) {
    simulation.player.teleport({ x: px, y: py, z: pz }, yaw);
    chase.reset({ x: px, y: py, z: pz, yaw });
    globalThis.__qaPinCam = pinCam ? { cx, cy, cz, lx, ly, lz } : null;
    world.update(0.016, { x: px, y: py, z: pz }, { playerPos: player.position, agents: simulation.crowd.agents });
    world.scenery?.update({ x: px, y: py, z: pz });
    corridorPolish?.update?.({ x: px, y: py, z: pz }, 0.016);
    muralMission?.update?.(0.016);
    weatherEffects?.update?.(0.016, { x: cx, y: cy, z: cz }, graphicsOverrides.wind);
    sun.target.position.set(px, 0, pz);
    sun.position.copy(sun.target.position).add(sunOffset);
    sun.shadow.needsUpdate = true;
    renderer.shadowMap.needsUpdate = true;
    camera.position.set(cx, cy, cz);
    camera.lookAt(lx, ly, lz);
    camera.updateMatrixWorld(true);
    atmosphere?.follow(camera.position);
    let reflectActive = false, reflectCalls = 0, mainCalls = 0, triangles = 0, renderMs = 0;
    for (let f = 0; f < frames; f++) {
      const t0 = performance.now();
      const wr = world?.overhaul?.waterReflector;
      reflectActive = Boolean(
        wr && currentQualityPreset.waterReflection && wr.renderIfVisible(renderer, scene, camera, camera.position, {
          enabled: true,
          waterMeshes: world.overhaul.waterMeshes,
          hideObjects: weatherEffects ? [weatherEffects.rainLines, weatherEffects.shaftMesh] : [],
        })
      );
      reflectCalls = wr?.lastReflectCalls ?? 0;
      world?.overhaul?.waterEnhancer?.setReflection?.({
        enabled: reflectActive,
        texture: reflectActive ? wr.texture : null,
        textureMatrix: reflectActive ? wr.textureMatrix : null,
      });
      if (postProcessing?.active) {
        postProcessing.render(camera);
        mainCalls = postProcessing.lastSceneCalls;
        triangles = postProcessing.lastSceneTriangles;
      } else {
        renderer.render(scene, camera);
        mainCalls = renderer.info.render.calls;
        triangles = renderer.info.render.triangles;
      }
      renderMs = performance.now() - t0;
      weatherEffects?.update?.(0.032, camera.position, graphicsOverrides.wind);
      world?.overhaul?.waterEnhancer?.update?.(0.032);
    }
    return {
      mainCalls,
      reflectActive,
      reflectCalls,
      triangles,
      renderMs: +renderMs.toFixed(2),
      quality: currentQualityId,
      bloomActive: Boolean(postProcessing?.active),
      timeOfDay: lightingConfig.timeOfDay,
      weather: lightingConfig.preset,
      living: world?.livingCampus?.diagnostics ?? null,
    };
  },
  muralCheck() {
    return {
      isAwake: Boolean(muralMission?.isAwake),
      isUnlocked: Boolean(muralMission?.isUnlocked),
      shardCount: muralMission?.diagnostics?.totalShards ?? null,
      excavatorDriving: Boolean(muralMission?.isDrivingExcavator),
      isSkinnedHero: Boolean(player?.rig?.isSkinnedHero),
    };
  },
};
`;
        await cdp('Fetch.fulfillRequest', {
          requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/javascript; charset=utf-8' }],
          body: Buffer.from(injected).toString('base64'),
        });
      } else {
        await cdp('Fetch.continueRequest', { requestId });
      }
    } catch {
      try { await cdp('Fetch.continueRequest', { requestId }); } catch {}
    }
  }
};

function cdp(method, params = {}) {
  const id = ++msgId;
  return new Promise((r, j) => {
    pending.set(id, { r, j });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expr, awaitPromise = true) {
  const res = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
  if (res.exceptionDetails) {
    throw new Error('evalJs failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
  }
  return res.result?.value;
}

async function saveShot(filename) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(resolve(OUT_DIR, filename), Buffer.from(data, 'base64'));
  console.log('Saved', filename);
}

let exitCode = 0;
try {
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Page.enable');
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/src/main.js*' }] });

  // Load with explicit ?quality=high so we validate the full 10-item overhaul under budget!
  await cdp('Page.navigate', { url: `http://127.0.0.1:${PORT}/?quality=high` });

  // Wait for campus ready
  for (let i = 0; i < 120; i++) {
    const ok = await evalJs('Boolean(globalThis.__qaOverhaul?.isInitReady)').catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const initOk = await evalJs('Boolean(globalThis.__qaOverhaul?.isInitReady)');
  if (!initOk) throw new Error('Timed out waiting for campus initialization');

  // Check lazy Rapier BEFORE approaching mural!
  const rapierAtSpawn = seenUrls.some((u) => /rapier/i.test(u));
  console.log('Rapier fetched at Main Gate spawn:', rapierAtSpawn);

  // Enter campus
  await evalJs('document.getElementById("enterButton")?.click()');
  for (let i = 0; i < 40; i++) {
    const ok = await evalJs('Boolean(globalThis.__qaOverhaul?.ready)').catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  await new Promise((r) => setTimeout(r, 1200));

  const shots = {};

  // 1. Main Gate Day
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "midday", weather: "clear", quality: "high", shadowMode: "soft", collapsed: false })');
  shots.mainGateDay = await evalJs('globalThis.__qaOverhaul.teleportAndLook(317.75, 0, -68.66, 1.885, 326.5, 4.2, -71.5, 300, 3.6, -63.0, 3)');
  await saveShot('qa-main-gate-day.png');

  // 2. Main Gate Golden Hour (with sun shafts + backlit krishnachura SSS)
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "golden", weather: "clear", collapsed: true })');
  shots.goldenHour = await evalJs('globalThis.__qaOverhaul.teleportAndLook(317.75, 0, -68.66, 1.885, 326.5, 4.2, -71.5, 300, 3.6, -63.0, 3)');
  await saveShot('qa-golden-hour.png');

  // 3. Night Bloom (streetlights, glowing Kalima/signage, lit windows, headlights)
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "night", weather: "clear", collapsed: false })');
  shots.nightBloom = await evalJs('globalThis.__qaOverhaul.teleportAndLook(317.75, 0, -68.66, 1.885, 326.5, 4.4, -71.8, 294, 3.6, -61.5, 3)');
  await saveShot('qa-night-bloom.png');

  // 4. Monsoon Rainy (wet-plaza puddle sheen, slanted rain streaks, height fog)
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "golden", weather: "monsoon", collapsed: false })');
  shots.monsoonRain = await evalJs('globalThis.__qaOverhaul.teleportAndLook(292.0, 0, -58.0, 1.885, 298.0, 3.4, -57.5, 265, 2.5, -59.5, 4)');
  await saveShot('qa-monsoon-rain.png');

  // 5. IU Lake Planar Reflection + Bridge + Marigolds
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "midday", weather: "clear", collapsed: true })');
  shots.iuLakeReflection = await evalJs('globalThis.__qaOverhaul.teleportAndLook(-337.0, 0, -221.8, 1.422, -334.0, 3.8, -238.0, -356.0, 1.0, -205.0, 4)');
  await saveShot('qa-iu-lake-reflection.png');

  // 6. Shahid Minar Alpana Mandala on top terracotta platform (elevated front -Z angle, player facing South toward Minar!)
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "golden", weather: "clear", collapsed: true })');
  shots.shahidMinarAlpana = await evalJs('globalThis.__qaOverhaul.teleportAndLook(315.4, 0, 39.2, 3.04, 314.8, 8.8, 33.4, 317.05, 1.4, 50.0, 4, { pinCam: true })');
  await saveShot('qa-shahid-minar-alpana.png');

  // 7. Mural Front (verify < 250 draw calls + Hujur hero + mural wake & shards)
  await evalJs('globalThis.__qaOverhaul.setMode({ timeOfDay: "midday", weather: "clear", collapsed: true })');
  shots.muralFront = await evalJs('globalThis.__qaOverhaul.teleportAndLook(266.2, 0, -59.8, 1.57, 273.5, 3.6, -61.8, 259.7, 3.8, -59.8, 4)');
  await new Promise((r) => setTimeout(r, 1500));
  const muralAfterApproach = await evalJs('globalThis.__qaOverhaul.muralCheck()');
  await saveShot('qa-mural-front.png');

  const pcfWarnings = consoleWarnings.filter((w) => /PCFSoftShadowMap/i.test(w));
  const metrics = {
    timestamp: new Date().toISOString(),
    rapierLoadedAtSpawn: rapierAtSpawn,
    consoleErrorCount: consoleErrors.length,
    pageErrorCount: pageErrors.length,
    failedRequestCount: failedRequests.length,
    pcfSoftWarningCount: pcfWarnings.length,
    consoleErrors,
    pageErrors,
    failedRequests,
    consoleWarningsCount: consoleWarnings.length,
    sampleWarnings: consoleWarnings.slice(0, 12),
    muralAfterApproach,
    shots,
  };
  await writeFile(resolve(OUT_DIR, 'qa-metrics.json'), JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify(metrics, null, 2));
} catch (err) {
  exitCode = 1;
  console.error('QA runner failed:', err);
} finally {
  try { ws.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
  try { viteProc.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 400));
  process.exit(exitCode);
}
