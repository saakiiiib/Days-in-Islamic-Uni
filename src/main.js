import { landing } from './landing.js';
import * as THREE from 'three';
import { loadMap } from './map/index.js';
import { buildWorld, bridgeHeightAt } from './world/index.js';
import { InputController } from './player/index.js';
import { HUD } from './ui/hud.js';
import { InspectionCamera, InspectionSession } from './player/inspection.js';
import { PlaceLabels } from './ui/labels.js';
import { mountPlaceSearch, mountLandmarkPhotoCard } from './ui/placeSearch.js';
import './ui/placeSearch.css';
import { campusTimeOfDayLighting } from './world/solarLighting.js';
import { createCampusAtmosphere } from './world/atmosphere.js';
import { CampusSimulation } from './game/simulation.js';
import { TravelCamera } from './vehicle/camera.js';
import { ReactionAudio } from './audio/reactions.js';
import { CampusAmbientAudio } from './audio/ambient.js';
import { buildActivityHubs } from './activity/hubs.js';
import { TouchControls } from './player/touch.js';
import { deviceProfile, renderPixelRatio } from './platform/device.js';
import { createWorldAssetPipeline } from './world/assets.js';
import { loadCampusPreparation, requestCampusPreparation } from './world/prepared.js';
import { CAMPUS_MAP_SHA256, CAMPUS_MAP_BYTES } from './generated/campus-source.js';
import { MAIN_GATE_CONFIG } from './world/mainGate.js';
import { inspectionFocusForPlace } from './map/places.js';
import { CampusVisibility } from './activity/visibility.js';
import { GateMenuCamera, CameraHandoff } from './ui/gateCamera.js';
import { createMuralMission } from './bongo/muralMission.js';
import { createCorridorPolish } from './world/corridorPolish.js';
import {
  resolveQualityLevel,
  getQualityPreset,
  getShadowMode,
  saveQuality,
  isSoftwareWebGLRenderer,
} from './world/qualityPresets.js';
import { createCampusPostProcessing } from './world/postProcessing.js';
import { createWeatherEffects } from './world/weatherEffects.js';
import { attachCharacterWrapShader } from './world/shaders/characterWrapShader.js';
import { mountGraphicsPanel } from './ui/graphicsPanel.js';

const $ = id => document.getElementById(id);
const canvas = $('game');
const device = deviceProfile(window);
document.body.classList.toggle('touch-device', device.touch);
$('touch-instructions').hidden = !device.touch;
let state = 'loading', renderer, scene, camera, world, mapData, player, input, chase, hud, sun;
let inspection, inspectionSession, labels, gameplayFog, hemisphere, atmosphere;
let placeSearch, placeSearchOpen = false, landmarkPhotoCard;
let simulation;
let reactions, ambient, campusHubs = [];
let touch, shadowElapsed = Infinity;
let visibility;
let muralMission;
let corridorPolish;
let postProcessing;
let weatherEffects;
let graphicsPanel;
let currentQualityId = 'high';
let currentQualityPreset = getQualityPreset('high');
let currentShadowMode = 'soft';
let graphicsOverrides = { timeOfDay: null, weather: 'clear', wind: 0.35, fogScale: 1.0, campusLights: true, sunShafts: null, autoCycle: false };
let autoCycleElapsed = 0;
const AUTO_CYCLE_ORDER = ['sunrise', 'morning', 'midday', 'golden', 'bluehour', 'night'];
let lastDrawCalls = 0;
let gateCamera, gateFrameDirty = true, liveLandingPreview = false;
const handoff = new CameraHandoff();
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let assetPipeline, startupStage = 'map', latestAssetProgress;
let accumulator = 0, lastTime = performance.now(), fps = 60;
const STEP = 1 / 60;
const sunOffset = new THREE.Vector3();
let lightingConfig = campusTimeOfDayLighting({ season: 'march', timeOfDay: 'golden', sky: 'clear' });

const LANDMARK_SPAWNS = Object.freeze({
  'main-gate': { ...MAIN_GATE_CONFIG.exteriorSpawn, label: 'Main Gate' },
  'central-mosque': { x: -95.0, y: 0, z: -55.67, yaw: Math.PI / 2, pitch: 0.14, label: 'Central Mosque' },
  'central-library': { x: -8.5, y: 0, z: -204.5, yaw: 1.843, pitch: 0.14, label: 'Central Library' },
  'iu-lake': { x: -337.0, y: 0, z: -221.8, yaw: 1.422, pitch: 0.22, label: 'IU Lake' },
});
const selectedSpawn = () => LANDMARK_SPAWNS[landing.spawnLocation?.value] ?? LANDMARK_SPAWNS['main-gate'];

const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
function progress(message, counts) { landing.progress(message, counts); }
async function warmOpeningFrame() {
  // Wait briefly for the realistic hero GLB so frame 1 renders without a swap.
  if (player?.rig?.ready) {
    await Promise.race([player.rig.ready, new Promise(r => setTimeout(r, 2500))]);
    muralMission?.syncHeroVisibility?.();
  }
  // Parallel shader compilation avoids the first Enter click paying for linking.
  await paint();
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
  renderer.render(scene, camera);
  await new Promise(resolve => requestAnimationFrame(resolve));
}
function resize() {
  if (!renderer) return;
  const width = window.innerWidth, height = window.innerHeight;
  const baseRatio = renderPixelRatio(device, width, height, window.devicePixelRatio);
  const qRatio = Math.min(baseRatio, currentQualityPreset.maxDPR, Math.sqrt((currentQualityPreset.maxPixels || Infinity) / Math.max(1, width * height)));
  renderer.setPixelRatio(qRatio);
  renderer.setSize(width, height, false);
  postProcessing?.resize?.(width, height, qRatio);
  camera.aspect = width / Math.max(1, height); camera.updateProjectionMatrix();
  inspection?.resize(width / Math.max(1, height));
  gateFrameDirty = true;
  handoff.cancel(); document.body.classList.remove('entering-campus');
  input?.clear(); // Rotation/browser chrome changes cannot leave a captured stick held.
}
function syncTouch() {
  document.body.dataset.gameState = state;
  document.body.classList.toggle('excavator-driving', Boolean(muralMission?.isDrivingExcavator));
  if (!['playing', 'inspection'].includes(state)) setPlaceSearchVisible(false);
  if (!touch) return;
  touch.setMode(inspectionSession.active ? 'inspection' : simulation.session.driving ? 'van' : 'foot');
  touch.setEnabled(['playing', 'inspection'].includes(state));
  $('orientation-hint').hidden = !touch.enabled;
}
function pause(reason = 'escape') {
  if (!['playing', 'inspection'].includes(state)) return;
  state = 'paused'; accumulator = 0;
  handoff.cancel(); document.body.classList.remove('entering-campus');
  input.setEnabled(false); inspectionSession.suspend(); simulation.setSuspended(true);
  muralMission?.setSuspended?.(true);
  reactions?.setSuspended(true);
  ambient?.setSuspended(true);
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  $('pause-reason').textContent = reason === 'focus' ? 'The game paused while you stepped away.' : 'Your campus is waiting.';
  $('pause-screen').hidden = false;
  graphicsPanel?.setVisible?.(false);
  syncTouch();
  $('announcer').textContent = 'Game paused.';
  $('resume-button').focus({ preventScroll: true });
}
async function play() {
  if (!['ready', 'paused'].includes(state) || document.hidden) return;
  if (state === 'ready' && !landing.ready) return;
  const firstStart = state === 'ready';
  state = inspectionSession.active ? 'inspection' : 'playing'; accumulator = 0; lastTime = performance.now();
  inspectionSession.resume();
  simulation.setSuspended(inspectionSession.active);
  muralMission?.setSuspended?.(inspectionSession.active);
  reactions?.setSuspended(inspectionSession.active);
  ambient?.setSuspended(inspectionSession.active);
  if (!inspectionSession.active) { reactions?.unlock(); ambient?.unlock(); }
  if (firstStart) {
    // Initialization already placed this unchanged campus. Rebuilding/resetting
    // its crowd a second time here adds a needless first-click stall.
    const spawn = selectedSpawn();
    const atGate = (landing.spawnLocation?.value ?? 'main-gate') === 'main-gate';
    if (!atGate) {
      player.teleport(spawn, spawn.yaw);
      sun.target.position.set(spawn.x, 0, spawn.z);
      sun.position.copy(sun.target.position).add(sunOffset);
      sun.shadow.needsUpdate = true;
    }
    chase.setDriving(false); chase.reset(spawn);
    if (Number.isFinite(spawn.pitch)) {
      chase.pitch = spawn.pitch;
      chase.update(0, player.position, { dx: 0, dy: 0 });
    }
    if (atGate) {
      handoff.begin(gateCamera.fit(window.innerWidth / Math.max(1, window.innerHeight)), camera, { reducedMotion: reducedMotion.matches });
      document.body.classList.toggle('entering-campus', handoff.active);
    } else {
      handoff.cancel();
      document.body.classList.remove('entering-campus');
    }
    simulation.updateDistanceCulling?.(simulation.entity?.position ?? null);
    world?.update?.(0, simulation.entity?.position ?? null);
    simulation.animate(0);
  }
  const landingElement = $('landing'); if (landingElement) landingElement.hidden = true;
  $('start-screen').hidden = true; $('pause-screen').hidden = true; $('play-hud').hidden = false;
  $('pause-button').disabled = false;
  $('view-toolbar').hidden = false;
  graphicsPanel?.setVisible?.(true);
  document.querySelector('.game-header').hidden = false;
  document.querySelector('#app > .attribution').hidden = false;
  syncTouch();
  canvas.focus({ preventScroll: true });
  $('announcer').textContent = device.touch ? 'Use the left stick to move, swipe the right side to look, and approach a van to tap Enter.' : 'Explore campus. WASD moves, Shift sprints, Space jumps. Walk through the Main Gate and drive the IU Red Bus or vans.';
  if (inspectionSession.active) { syncView(); return; }
  const locked = await input.requestPointerLock();
  const spawnInfo = selectedSpawn();
  const firstMsg = (landing.spawnLocation?.value ?? 'main-gate') === 'main-gate'
    ? 'Walk through the Main Gate into campus. The iconic IU Red Bus is parked ahead!'
    : `Welcome to ${spawnInfo.label} · Days in Islamic Uni.`;
  if (device.touch && state === 'playing') hud.toast(firstStart ? 'Left stick: move · Swipe right: look · Approach the van and tap Enter.' : 'Touch controls ready.', 5000);
  else if (!locked && state === 'playing') hud.toast(firstStart ? 'WASD to move. Move your mouse over the game to look. Approach a van and press E.' : 'Move your mouse over the game to look. Click the game to capture the pointer when supported.', 6500);
  else if (firstStart) hud.toast(firstMsg, 5500);
}
function resetPlayer() {
  handoff.cancel(); document.body.classList.remove('entering-campus');
  if (inspectionSession.active) { inspectionSession.exit(); syncView(); }
  muralMission?.exitExcavator?.({ teleportToExit: false, notify: false });
  simulation.reset(MAIN_GATE_CONFIG.exteriorSpawn); simulation.setSuspended(false); chase.setDriving(false); chase.reset(MAIN_GATE_CONFIG.exteriorSpawn); accumulator = 0;
  simulation.updateDistanceCulling?.(MAIN_GATE_CONFIG.exteriorSpawn);
  muralMission?.syncHeroVisibility?.();
  muralMission?.setSuspended?.(false);
  reactions?.reset();
  input.clear(); syncTouch();
  hud.toast('Back at Main Gate. Vans, 3 campus shuttles, and traffic restored.');
}

function syncView() {
  const active = inspectionSession.active;
  if (!active) setPlaceSearchVisible(false);
  scene.fog = active ? null : gameplayFog;
  if (world?.overhaul?.uniforms?.uFogEnabled) {
    world.overhaul.uniforms.uFogEnabled.value = active ? 0.0 : 1.0;
  }
  simulation.setSuspended(active);
  muralMission?.setSuspended?.(active);
  reactions?.setSuspended(active);
  ambient?.setSuspended(active);
  if (!active && state === 'playing') { reactions?.unlock(); ambient?.unlock(); }
  document.body.classList.toggle('inspecting', active);
  $('inspection-button').setAttribute('aria-pressed', String(active));
  $('inspection-button').querySelector('span').textContent = active ? simulation.session.driving ? 'Back to van' : 'Back to student' : 'Inspect campus';
  if (device.touch) $('inspection-button').querySelector('kbd').textContent = active ? 'Back' : 'View';
  $('inspection-banner').hidden = !active;
  if (!active) landmarkPhotoCard?.hide();
  $('announcer').textContent = active ? device.touch ? 'Inspection camera. Simulation paused. Left stick pans, swipe right to orbit, use zoom buttons. Tap Back to return.' : 'Inspection camera. Student, van and pedestrians paused. Mouse drag or arrows orbit, right drag or WASD pan, wheel zoom. I or Escape returns.' : simulation.session.driving ? 'Back to the electric van.' : 'Back to the student.';
  labels.elapsed = 1;
  syncTouch();
}
function toggleInspection() {
  if (!['playing', 'inspection'].includes(state)) return;
  accumulator = 0; lastTime = performance.now();
  handoff.cancel(); document.body.classList.remove('entering-campus');
  if (inspectionSession.active) {
    inspectionSession.exit(); state = 'playing'; syncView();
    canvas.focus({ preventScroll: true }); input.requestPointerLock();
  } else {
    state = 'inspection'; inspectionSession.enter(); syncView();
    canvas.focus({ preventScroll: true });
  }
}
function toggleLabels() {
  if (!labels) return;
  labels.setEnabled(!labels.enabled);
  $('labels-button').setAttribute('aria-pressed', String(labels.enabled));
  hud.toast(`Place labels ${labels.enabled ? 'on' : 'off'}.`, 1800);
}
function setPlaceSearchVisible(visible) {
  placeSearchOpen = !!visible;
  placeSearch?.setVisible(placeSearchOpen);
  $('place-search-button').setAttribute('aria-expanded', String(placeSearchOpen));
}
function togglePlaceSearch() {
  if (!placeSearch || !['playing', 'inspection'].includes(state)) return;
  if (placeSearchOpen) { setPlaceSearchVisible(false); canvas.focus({ preventScroll: true }); return; }
  if (!inspectionSession.active) toggleInspection();
  input.clear(); inspection.clear();
  setPlaceSearchVisible(true); placeSearch.focus();
}
function toggleAlignment() {
  if (!world) return;
  world.footprintDebug.visible = !world.footprintDebug.visible;
  $('alignment-button')?.setAttribute('aria-pressed', String(world.footprintDebug.visible));
  hud.toast(world.footprintDebug.visible ? 'Map alignment: cyan roads · amber building outlines.' : 'Map alignment hidden.', 2400);
}

function applyShadowSettings() {
  if (!renderer || !sun) return;
  const mode = getShadowMode(currentShadowMode);
  renderer.shadowMap.enabled = mode.enabled;
  renderer.shadowMap.type = currentQualityPreset.shadowType === 'basic'
    ? THREE.BasicShadowMap
    : THREE.PCFShadowMap; // Three.js 0.186.1 removed PCFSoftShadowMap; PCFShadowMap + radius gives soft shadows with zero warnings.
  sun.castShadow = mode.enabled;
  sun.shadow.radius = mode.radius * (currentQualityPreset.shadowRadius / 3.0);
  sun.shadow.intensity = mode.intensity;
  const extent = currentQualityPreset.shadowExtent;
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: 360 });
  sun.shadow.camera.updateProjectionMatrix();
  if (sun.shadow.mapSize.x !== currentQualityPreset.shadowSize) {
    sun.shadow.mapSize.set(currentQualityPreset.shadowSize, currentQualityPreset.shadowSize);
    sun.shadow.map?.dispose?.();
    sun.shadow.map = null;
  }
  sun.shadow.needsUpdate = true;
  renderer.shadowMap.needsUpdate = true;
}

function applyQualityPreset(nextId, { persist = false } = {}) {
  currentQualityPreset = getQualityPreset(nextId);
  currentQualityId = currentQualityPreset.id;
  if (persist) saveQuality(currentQualityId);
  world?.overhaul?.setQuality?.(currentQualityPreset);
  weatherEffects?.setQuality?.(currentQualityPreset);
  postProcessing?.setQuality?.(currentQualityPreset);
  applyShadowSettings();
  resize();
  applyLighting();
  if (canvas) canvas.dataset.quality = currentQualityId;
}

function boostVehicleEmissives(boost = 0, timeOfDay = 'golden') {
  const isDark = timeOfDay === 'night' || timeOfDay === 'bluehour' || timeOfDay === 'dusk';
  const target = isDark ? Math.max(0.8, boost * 2.4) : boost * 0.4;
  for (const grp of [simulation?.busGroup, simulation?.shuttleGroup, simulation?.fleetGroup]) {
    if (!grp) continue;
    grp.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat?.isMeshStandardMaterial) continue;
        if (/headlight|lamp|marquee|led|tail|brake|beacon/i.test(`${obj.name} ${mat.name}`)) {
          if (mat.emissive && (mat.emissive.r + mat.emissive.g + mat.emissive.b) > 0.05) {
            mat.emissiveIntensity = target;
          }
        }
      }
    });
  }
}

function lighting() {
  atmosphere = createCampusAtmosphere(renderer, scene);
  hemisphere = new THREE.HemisphereLight(); scene.add(hemisphere);
  sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(currentQualityPreset.shadowSize, currentQualityPreset.shadowSize);
  const extent = currentQualityPreset.shadowExtent;
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: 360 });
  sun.shadow.bias = -.00018; sun.shadow.normalBias = .035;
  sun.shadow.radius = currentQualityPreset.shadowRadius;
  sun.shadow.intensity = .72;
  scene.add(sun, sun.target);
  sun.position.copy(player.position).add(sunOffset); sun.target.position.copy(player.position);
  applyShadowSettings();
  applyLighting();
}
function applyLighting() {
  if (!sun || !hemisphere) return;
  const season = $('lighting-season')?.value || 'march';
  const timeOfDay = graphicsOverrides.timeOfDay || landing.timeOfDay?.value || $('lighting-time')?.value || 'golden';
  const sky = graphicsOverrides.weather || $('lighting-sky')?.value || 'clear';
  lightingConfig = campusTimeOfDayLighting({ season, timeOfDay, sky });
  const config = lightingConfig;
  if (scene.background?.isColor) {
    scene.background.setHex(config.skyColor);
  }
  gameplayFog.color.setHex(config.fog.color);
  gameplayFog.near = config.fog.near / Math.max(0.25, graphicsOverrides.fogScale || 1);
  gameplayFog.far = config.fog.far / Math.max(0.25, graphicsOverrides.fogScale || 1);
  sun.color.setHex(config.sun.color); sun.intensity = config.sun.intensity;
  hemisphere.color.setHex(config.hemisphere.skyColor); hemisphere.groundColor.setHex(config.hemisphere.groundColor); hemisphere.intensity = config.hemisphere.intensity;
  sunOffset.set(config.sunOffset.x, config.sunOffset.y, config.sunOffset.z);
  sun.position.copy(sun.target.position).add(sunOffset);
  atmosphere?.apply(config);
  world?.waveCResources?.applyTimeOfDay?.(config);
  corridorPolish?.applyTimeOfDay?.(config);
  world?.overhaul?.applyTimeOfDay?.(config, graphicsOverrides);
  weatherEffects?.applyLighting?.(config, { wind: graphicsOverrides.wind });
  const rawBoost = config.emissiveBoost ?? 0;
  const emissiveBoost = graphicsOverrides.campusLights !== false ? rawBoost : 0;
  if (world?.materials?.windows) {
    if (currentQualityPreset.interiorParallax) {
      // Interior parallax shader owns per-window warm/cool/dark emissive masking.
      world.materials.windows.emissive?.setHex(0x000000);
      world.materials.windows.emissiveIntensity = 0;
    } else {
      world.materials.windows.emissive?.setHex(0xffc978);
      world.materials.windows.emissiveIntensity = config.timeOfDay === 'night' ? emissiveBoost * 0.62 : emissiveBoost * 0.34;
    }
  }
  world?.scenery?.setNightLighting?.(emissiveBoost);
  boostVehicleEmissives(emissiveBoost, config.timeOfDay);
  postProcessing?.setBloomBoost?.(config.timeOfDay === 'night' || config.timeOfDay === 'bluehour' ? 0.62 : 0.72);
  if (world?.mainGate?.applyTimeOfDay) {
    world.mainGate.applyTimeOfDay(config);
  }
  const gateGroup = world?.mainGate?.group;
  if (gateGroup) {
    for (const lightName of [
      'gate-approach-ext-near',
      'gate-approach-ext-left',
      'gate-approach-ext-right',
      'gate-approach-ext-far',
      'gate-approach-int-near',
      'gate-approach-int-mid',
    ]) {
      const approachLight = gateGroup.getObjectByName(lightName);
      if (approachLight) approachLight.intensity = emissiveBoost * 4.8;
    }
  }
  sun.shadow.needsUpdate = true; renderer.shadowMap.needsUpdate = true; gateFrameDirty = true;
  canvas.dataset.solarAltitude = config.solar.altitude.toFixed(3);
  canvas.dataset.solarAzimuth = config.solar.azimuth.toFixed(3);
  canvas.dataset.lightingDate = config.solar.date;
  canvas.dataset.skyPreset = config.preset;
  canvas.dataset.timeOfDay = config.timeOfDay;
  canvas.dataset.weather = sky;
  canvas.dataset.quality = currentQualityId;
}
function tick(t) {
  const elapsed = Math.max(0, Math.min((t - lastTime) / 1000, .1)); lastTime = t;
  fps += ((1 / Math.max(.001, elapsed)) - fps) * .06;
  if (state === 'playing') {
    // Consume camera motion once per render; one-shot jump/reset on each physics tick.
    const look = input.consumeLook(elapsed);
    if (muralMission?.isDrivingExcavator) {
      muralMission.applyExcavatorLook(look);
    } else {
      chase.setDriving(simulation.session.driving);
      // Apply mouse/touch orbit angle before physics step WITHOUT running 5 raycasts twice per frame
      chase.yaw -= (look.dx ?? 0) * 0.0025;
      chase.pitch = THREE.MathUtils.clamp(chase.pitch + (look.dy ?? 0) * 0.0025, 0.1, 1.05);
    }
    visibility.prepare(camera);
    simulation.crowd.setView?.({ position: simulation.entity.position, camera, visible: visibility.visible });
    accumulator = Math.min(accumulator + elapsed, STEP * 5);
    while (accumulator >= STEP) {
      const controls = input.snapshot();
      if (controls.reset) { resetPlayer(); break; }
      if (controls.interact && muralMission?.tryInteract?.()) controls.interact = false;
      if (muralMission?.isDrivingExcavator) {
        // Guard: keep campus vans/shuttles/bus/ambulance/pedestrians live with neutral {} controls (never setSuspended).
        muralMission.setExcavatorControls(controls);
        simulation.update(STEP, {}, chase.yaw);
        muralMission.syncSeatedPlayer();
      } else {
        const event = simulation.update(STEP, controls, chase.yaw);
        muralMission?.block(player);
        if (event.message) {
          if (device.touch && event.changed) {
            $('toast').hidden = true;
            $('announcer').textContent = simulation.session.driving ? 'Riding behind the driver. Hold Go to accelerate, Brake / Reverse to slow down or reverse, and Exit to jump off at any speed.' : 'You jumped off the van. Use the stick to move after landing.';
          } else hud.toast(event.message);
        }
        if (event.changed) { input.clear(); chase.setDriving(simulation.session.driving); syncTouch(); }
      }
      accumulator -= STEP;
    }
    simulation.animate(elapsed);
    const simEvents = simulation.drainEvents();
    for (const evt of simEvents) {
      if (evt.type === 'ambulanceDispatched') {
        hud.toast('🚨 CRITICAL INJURY! IU Ambulance dispatched from Medical Centre...', 5500);
      } else if (evt.type === 'ambulanceArrived') {
        hud.toast('🚨 IU Ambulance arrived! Paramedics stabilizing student...', 4000);
      } else if (evt.type === 'patientStabilized') {
        hud.toast('✚ Student stabilized and transported to IU Medical Centre! 100 HP restored.', 5500);
      }
    }
    const audioHeading = muralMission?.isDrivingExcavator ? muralMission.excavatorAimYaw : chase.yaw;
    reactions.consume(simEvents, simulation.entity.position, audioHeading);
    reactions.update(elapsed, simulation.entity.position, audioHeading, simulation.crowd.agents);
    if (ambient) {
      const entity = simulation.entity;
      const ex = entity.position.x, ez = entity.position.z;
      const onBridge = bridgeHeightAt(ex, ez, mapData.bridges ?? []) !== null;
      const surface = onBridge ? 'bridge' : simulation.queries.onRoad(ex, ez) ? 'asphalt' : 'grass';
      const nearWater = simulation.queries.water.near({ minX: ex - 42, maxX: ex + 42, minZ: ez - 42, maxZ: ez + 42 }).length > 0;
      const nearHub = campusHubs.some(hub => Math.hypot(ex - hub.x, ez - hub.z) < 70);
      ambient.update(elapsed, {
        position: entity.position,
        speed: entity.speed,
        grounded: entity.grounded,
        driving: simulation.session.driving,
        isBus: Boolean(simulation.session.driving && simulation.session.van?.isBus),
        nearWater,
        nearHub,
        surface,
        timeOfDay: lightingConfig.timeOfDay,
      });
    }
    for (const agent of simulation.crowd.agents) {
      agent.voicePlaying = String(agent.id) === reactions.active?.npcId;
      if (agent.voicePlaying) agent.lastVoiceAt = simulation.crowd.time;
    }
    if (!muralMission?.isDrivingExcavator) chase.updateTravel(elapsed, simulation.entity, { dx: 0, dy: 0 });
    world.update(elapsed, simulation.entity.position, { playerPos: player.position, agents: simulation.crowd.agents });
    world.scenery?.update(simulation.entity.position);
    corridorPolish?.update?.(simulation.entity.position, elapsed);
    weatherEffects?.update?.(elapsed, simulation.entity.position, graphicsOverrides.wind);
    muralMission?.update(elapsed);
    if (graphicsOverrides.autoCycle) {
      autoCycleElapsed += elapsed;
      if (autoCycleElapsed >= 14) {
        autoCycleElapsed = 0;
        const cur = graphicsOverrides.timeOfDay || lightingConfig.timeOfDay;
        const nextTod = AUTO_CYCLE_ORDER[(AUTO_CYCLE_ORDER.indexOf(cur) + 1) % AUTO_CYCLE_ORDER.length];
        graphicsOverrides.timeOfDay = nextTod;
        graphicsPanel?.setState?.({ timeOfDay: nextTod });
        applyLighting();
      }
    }
    // Snap shadow target to exact shadow-map texel step to prevent shadow swimming!
    const texelStep = Math.max(0.02, (currentQualityPreset.shadowExtent * 2) / Math.max(256, currentQualityPreset.shadowSize));
    const snapX = Math.round(simulation.entity.position.x / texelStep) * texelStep;
    const snapZ = Math.round(simulation.entity.position.z / texelStep) * texelStep;
    if (Math.abs(sun.target.position.x - snapX) > 1e-4 || Math.abs(sun.target.position.z - snapZ) > 1e-4) {
      sun.target.position.set(snapX, 0, snapZ);
      sun.position.copy(sun.target.position).add(sunOffset);
      if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true;
    }
    hud.update(elapsed, simulation.entity, renderer, fps, { simulation, visibility: visibility.sample(elapsed, simulation, simulation.entity.position), headingYaw: muralMission?.isDrivingExcavator ? muralMission.excavatorAimYaw : chase.yaw });
  } else if (state === 'inspection') {
    // No physics, character animation or catch-up accumulation in inspection.
    if (touch?.enabled) {
      const control = touch.snapshot(), look = touch.consumeLook();
      const speed = inspection.distance * .35 * elapsed;
      if (control.moveX || control.moveZ) inspection.pan(control.moveX * speed, -control.moveZ * speed);
      if (look.dx || look.dy) inspection.orbit(look.dx, look.dy);
      if (control.zoom) inspection.zoom(control.zoom * elapsed * 500);
    }
    inspection.update(elapsed);
    visibility.prepare(inspection.camera);
    hud.update(elapsed, simulation.entity, renderer, fps, { inspection: true, simulation, visibility: visibility.sample(elapsed, simulation, simulation.entity.position), headingYaw: inspection.yaw });
  }
  if (renderer && scene && camera) {
    // The normal landing uses its immediate poster until ready; expanding the gate
    // or switching Atmosphere time-of-day draws the live 3D Main Gate scene cleanly.
    if (state === 'ready') {
      const wantsLive = $('landing').classList.contains('gate-expanded') || liveLandingPreview;
      if (wantsLive && gateFrameDirty && !document.hidden) renderGatePreview();
      requestAnimationFrame(tick); return;
    }
    const shadowRefreshInterval = device.touch ? device.shadowInterval : 1 / 30;
    shadowElapsed += elapsed;
    if (shadowElapsed >= shadowRefreshInterval) { renderer.shadowMap.needsUpdate = true; shadowElapsed = 0; }
    const activeCamera = inspectionSession.active ? inspection.camera : handoff.update(elapsed, camera);
    if (!handoff.active) document.body.classList.remove('entering-campus');
    atmosphere?.update(elapsed);
    atmosphere?.follow(activeCamera.position);
    renderer.setScissorTest(false); renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    // Distance/frustum-gated planar water reflection (0 cost at Main Gate & Mural Front!).
    const wr = world?.overhaul?.waterReflector;
    const didReflect = Boolean(
      wr && currentQualityPreset.waterReflection && wr.renderIfVisible(renderer, scene, activeCamera, activeCamera.position, {
        enabled: true,
        waterMeshes: world.overhaul.waterMeshes,
        hideObjects: weatherEffects ? [weatherEffects.rainLines, weatherEffects.shaftMesh] : [],
      })
    );
    world?.overhaul?.waterEnhancer?.setReflection?.({
      enabled: didReflect,
      texture: didReflect ? wr.texture : null,
      textureMatrix: didReflect ? wr.textureMatrix : null,
    });
    const callsBeforeMain = renderer.info.render.calls;
    if (postProcessing?.active) {
      postProcessing.render(activeCamera);
      lastDrawCalls = postProcessing.lastSceneCalls;
    } else {
      renderer.render(scene, activeCamera);
      lastDrawCalls = Math.max(0, renderer.info.render.calls - callsBeforeMain);
    }
    labels.update(elapsed, activeCamera, simulation.entity.position, { inspection: inspectionSession.active, visible: !handoff.active && ['playing', 'inspection'].includes(state), width: window.innerWidth, height: window.innerHeight });
  }
  requestAnimationFrame(tick);
}

function renderGatePreview() {
  const rect = $('landing-scene').getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  gateCamera.fit(rect.width / rect.height);
  sun.target.position.set(MAIN_GATE_CONFIG.position.x, 0, MAIN_GATE_CONFIG.position.z);
  sun.position.copy(sun.target.position).add(sunOffset);
  sun.shadow.needsUpdate = true;
  renderer.shadowMap.needsUpdate = true;
  atmosphere?.follow(gateCamera.camera.position);
  renderer.setViewport(rect.left, window.innerHeight - rect.bottom, rect.width, rect.height);
  renderer.setScissor(rect.left, window.innerHeight - rect.bottom, rect.width, rect.height);
  renderer.setScissorTest(true);
  renderer.render(scene, gateCamera.camera);
  renderer.setScissorTest(false); renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  $('landing').classList.add('gate-live');
  gateFrameDirty = false;
}

async function initialize() {
  try {
    performance.mark('campus-start');
    const pendingPreparation = requestCampusPreparation();
    assetPipeline = createWorldAssetPipeline({ baseURL: import.meta.env.BASE_URL, mobile: device.touch, onProgress: data => {
      latestAssetProgress = data;
      if (startupStage === 'materials') progress('Finishing opening-view materials…', data);
    } });
    progress('Reading the supplied campus map…');
    mapData = await loadMap(`${import.meta.env.BASE_URL}data/map.osm`, message => progress(message), {
      sha256: CAMPUS_MAP_SHA256,
      expectedBytes: CAMPUS_MAP_BYTES,
      onDownload: data => progress('Downloading the supplied campus map…', data),
      trimToCampus: true,
    });
    startupStage = 'preparation';
    const preparedData = await loadCampusPreparation(mapData, { pendingPacket: pendingPreparation, onProgress: message => progress(message) });
    performance.mark('campus-map-ready');
    const initialQuality = resolveQualityLevel({ search: window.location.search, touch: device.touch });
    currentQualityId = initialQuality;
    currentQualityPreset = getQualityPreset(initialQuality);
    progress('Creating roads, courtyards, gardens and water…');
    await paint();
    world = buildWorld(mapData, { preparedData, qualityId: currentQualityId, onProgress: message => progress(message) });
    performance.mark('campus-world-ready');
    progress('Starting traffic, characters and collision systems…');
    await paint();
    simulation = new CampusSimulation(mapData, world.collisionGroup, { scenery: world.scenery, preparedData, characterType: landing.selection.value, touch: device.touch, riggedPedestrians: true, riggedOptions: { baseURL: import.meta.env.BASE_URL } }); player = simulation.player;
    simulation.setSuspended(true);
    player.teleport(MAIN_GATE_CONFIG.exteriorSpawn, MAIN_GATE_CONFIG.exteriorSpawn.yaw);
    simulation.updateDistanceCulling?.(player.position);
    world?.update?.(0, player.position);
    visibility = new CampusVisibility([player.world, player.sceneryWorld]);
    renderer = new THREE.WebGLRenderer({ canvas, antialias: device.antialias, powerPreference: 'high-performance' });
    // Refine auto-detected quality once WebGL renderer string is available (Recommended Default 8A).
    const explicitQ = new URLSearchParams(window.location.search).get('quality');
    const softwareGL = isSoftwareWebGLRenderer(renderer);
    if (!explicitQ && !localStorage?.getItem?.('iu-graphics-quality') && !device.touch && softwareGL) {
      currentQualityId = 'medium';
      currentQualityPreset = getQualityPreset('medium');
      world?.overhaul?.setQuality?.(currentQualityPreset);
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = currentQualityPreset.shadowType === 'basic' ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
    scene = new THREE.Scene(); scene.background = new THREE.Color(lightingConfig.skyColor);
    gameplayFog = new THREE.Fog(lightingConfig.fog.color, lightingConfig.fog.near, lightingConfig.fog.far); scene.fog = gameplayFog;
    weatherEffects = createWeatherEffects({ rainCount: currentQualityPreset.rainCount, sunShafts: currentQualityPreset.sunShafts, softwareRenderer: softwareGL });
    if (currentQualityPreset.characterWrapEnabled && simulation?.crowd?.renderer?.material && world?.overhaul?.uniforms) {
      attachCharacterWrapShader(simulation.crowd.renderer.material, world.overhaul.uniforms, { cacheKey: 'iu-crowd-wrap', wrap: 0.24, rimStrength: 0.14 });
    }
    scene.add(world.group, player.group, simulation.fleetGroup, simulation.shuttleGroup, simulation.busGroup, simulation.ambulanceGroup, simulation.occupants.group, simulation.crowd.group, ...(simulation.riggedCrowdGroup ? [simulation.riggedCrowdGroup] : []), simulation.sideCharactersGroup, weatherEffects.group);
    camera = new THREE.PerspectiveCamera(60, 1, .08, 3500);
    postProcessing = createCampusPostProcessing(renderer, scene, camera, currentQualityPreset);
    gateCamera = new GateMenuCamera();
    gateCamera.camera.far = 3500; gateCamera.camera.updateProjectionMatrix();
    const cameraColliders = new THREE.Group();
    cameraColliders.add(world.collisionGroup);
    if (world.scenery?.collisionGroup) cameraColliders.add(world.scenery.collisionGroup);
    chase = new TravelCamera(camera, cameraColliders);
    chase.reset(MAIN_GATE_CONFIG.exteriorSpawn);
    muralMission = createMuralMission({
      scene,
      camera,
      simulation,
      hudParent: $('app'),
      touch: device.touch,
      onToast: (message, duration) => hud?.toast?.(message, duration),
      onCameraShake: (mag, dur, opts) => chase?.shake?.(mag, dur, opts),
      onExcavatorChange: (active, { notify = true } = {}) => {
        input?.clear?.();
        syncTouch();
        if (!active && notify && player?.position) {
          chase?.setDriving?.(false);
          chase?.reset?.({
            x: player.position.x,
            y: player.position.y,
            z: player.position.z,
            yaw: muralMission?.excavatorAimYaw ?? chase.yaw,
          });
        }
      },
    });
    corridorPolish = createCorridorPolish({
      scene,
      world,
      mapData,
      queries: simulation.queries,
      touch: device.touch,
      perfPreset: currentQualityId === 'low' ? 'phone' : 'desktop',
      baseURL: import.meta.env.BASE_URL,
      onSprayableChange: (op, meshes) => {
        if (op === 'add') muralMission?.registerSprayableMeshes?.(meshes);
        else if (op === 'remove') muralMission?.unregisterSprayableMeshes?.(meshes);
      },
      onStatusChange: (kind, status) => {
        if (kind === 'main-gate') {
          if (status === 'loaded') {
            canvas.dataset.gateSource = 'bongo-glb';
            world.mainGate?.disposeProceduralMeshes?.();
            corridorPolish?.applyTimeOfDay?.(lightingConfig);
            gateFrameDirty = true;
            if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
          } else if (status === 'failed' && typeof world.mainGate?.loadExternalModel === 'function') {
            canvas.dataset.gateSource = 'loading-fallback-v4';
            world.mainGate.loadExternalModel({
              baseURL: import.meta.env.BASE_URL,
              onLoad: () => {
                canvas.dataset.gateSource = 'glb-v4';
                gateFrameDirty = true;
                if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
              },
              onError: () => {
                canvas.dataset.gateSource = 'fallback';
              },
            });
          }
        } else if (kind === 'diana-chattar') {
          canvas.dataset.dianaSource =
            status === 'loaded' ? 'bongo-glb' : status === 'failed' ? 'procedural-fallback' : 'loading';
          if (status === 'loaded') {
            corridorPolish?.applyTimeOfDay?.(lightingConfig);
            gateFrameDirty = true;
            if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
          }
        }
      },
    });
    input = new InputController(canvas, { onPause: reason => {
      if (reason === 'escape' && state === 'inspection') toggleInspection();
      else if (reason === 'escape' && state === 'paused') play();
      else pause(reason);
    } });
    if (device.touch) {
      touch = new TouchControls({ root: $('touch-controls'), canvas, onPause: pause, allowMouse: device.preview,
        onGesture: () => { if (!reactions?.unlocked) reactions?.unlock(); if (!ambient?.unlocked) ambient?.unlock(); } });
      input.setTouchControls(touch);
    }
    inspection = new InspectionCamera(new THREE.PerspectiveCamera(52, 1, .5, 3500), mapData.bounds);
    inspection.attach(canvas, pause);
    inspectionSession = new InspectionSession(input, inspection, document);
    labels = new PlaceLabels($('place-labels'), world.labelAnchors, world.buildingMeshes);
    landmarkPhotoCard = mountLandmarkPhotoCard({ parent: $('app') });
    placeSearch = mountPlaceSearch({ places: mapData.places, parent: $('app'), onSelect: place => {
      input.clear(); inspection.clear();
      const focus = inspectionFocusForPlace(place);
      inspection.target.set(focus.x, focus.y, focus.z);
      inspection.distance = focus.distance;
      if (focus.pitch != null) inspection.pitch = focus.pitch;
      inspection.adjusted = true; inspection.apply();
      setPlaceSearchVisible(false); canvas.focus({ preventScroll: true }); labels.elapsed = 1;
      landmarkPhotoCard?.hide();
      hud.toast(place.displayName ?? place.name, 4000);
    } });
    placeSearch.input.addEventListener('focus', () => { input.clear(); inspection.clear(); });
    placeSearch.input.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) { setPlaceSearchVisible(false); canvas.focus({ preventScroll: true }); }
    });
    setPlaceSearchVisible(false);
    graphicsPanel = mountGraphicsPanel({
      parent: $('app'),
      touch: device.touch,
      initial: {
        timeOfDay: landing.timeOfDay?.value || 'golden',
        weather: 'clear',
        wind: 0.35,
        fogScale: 1.0,
        campusLights: true,
        sunShafts: Boolean(currentQualityPreset.sunShafts) && !isSoftwareWebGLRenderer(renderer),
        shadowMode: currentShadowMode,
        quality: currentQualityId,
      },
      onChange: (next, changedKey) => {
        graphicsOverrides.timeOfDay = next.timeOfDay;
        graphicsOverrides.weather = next.weather;
        graphicsOverrides.wind = next.wind;
        graphicsOverrides.fogScale = next.fogScale;
        graphicsOverrides.campusLights = next.campusLights;
        graphicsOverrides.autoCycle = next.autoCycle;
        if (changedKey === 'sunShafts') {
          graphicsOverrides.sunShafts = next.sunShafts;
          weatherEffects?.setUserEnabled?.(next.sunShafts);
        }
        if ($('lighting-time') && $('lighting-time').value !== next.timeOfDay) {
          $('lighting-time').value = next.timeOfDay;
        }
        if ($('lighting-sky') && $('lighting-sky').value !== next.weather) {
          $('lighting-sky').value = next.weather;
        }
        if (changedKey === 'shadowMode') {
          currentShadowMode = next.shadowMode;
          applyShadowSettings();
        }
        if (changedKey === 'quality') {
          applyQualityPreset(next.quality, { persist: true });
        } else {
          applyLighting();
        }
      },
    });
    lighting(); resize();
    if (device.touch) {
      $('inspection-banner').querySelector('p').textContent = 'Left stick: pan · Swipe right: orbit · Zoom buttons · Tap Back to return';
      $('pause-screen').querySelector('.pause-hint').textContent = 'Left stick moves or steers. Swipe right to look. Sprint toggles. Hold Go or Brake / Reverse to drive. Exit works at any speed.';
    }
    hud = new HUD(mapData, { touch: device.touch });
    if (device.touch) {
      for (const [id, title] of [['labels-button', 'Names'], ['inspection-button', 'View'], ['sound-button', 'Sound']]) $(id)?.querySelector('kbd') && ($(id).querySelector('kbd').textContent = title);
    }
    campusHubs = buildActivityHubs(mapData);
    reactions = new ReactionAudio({ baseURL: `${import.meta.env.BASE_URL}audio/`, onStatus: status => {
      $('sound-button').setAttribute('aria-pressed', String(status.muted));
      $('sound-label').textContent = status.muted ? 'Sound off' : 'Sound on';
    } });
    ambient = new CampusAmbientAudio();
    ambient.setSuspended(true);
    try {
      const preferences = JSON.parse(localStorage.getItem('iu-reaction-audio') ?? '{}');
      const savedVol = Number.isFinite(preferences.volume) ? preferences.volume : .55;
      const savedMuted = preferences.muted === true;
      reactions.setVolume(savedVol); reactions.setMuted(savedMuted);
      ambient.setVolume(savedVol); ambient.setMuted(savedMuted);
    } catch { reactions.setVolume(.55); ambient.setVolume(.55); }
    $('sound-volume').value = Math.round(reactions.volume * 100);
    // Prepare exactly the third-person view used by the first gameplay frame.
    chase.reset(MAIN_GATE_CONFIG.exteriorSpawn);
    startupStage = 'materials';
    progress('Finishing opening-view materials…', latestAssetProgress);
    canvas.dataset.gateSource = 'loading';
    canvas.dataset.dianaSource = 'idle';
    if (corridorPolish) {
      void corridorPolish.loadMainGatePack();
      void corridorPolish.loadStaticMuralShell?.();
      void corridorPolish.loadDianaChattar?.();
    } else if (typeof world.mainGate?.loadExternalModel === 'function') {
      world.mainGate.loadExternalModel({
        baseURL: import.meta.env.BASE_URL,
        onLoad: () => {
          canvas.dataset.gateSource = 'glb-v4';
          gateFrameDirty = true;
          if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
        },
        onError: () => {
          canvas.dataset.gateSource = 'fallback';
        },
      });
    }
    const centralMosqueModel = world.landmarkModels?.find(m => m.diagnostics?.osmId === '1317423259' && typeof m.loadExternalModel === 'function');
    if (centralMosqueModel) {
      canvas.dataset.buildMarker = 'mosque-v6';
      canvas.dataset.mosqueSource = 'loading';
      centralMosqueModel.loadExternalModel({
        baseURL: import.meta.env.BASE_URL,
        overhaulUniforms: world?.overhaul?.textures?.active ? world.overhaul.uniforms : null,
        interiorParallax: Boolean(currentQualityPreset.interiorParallax),
        onLoad: ({ transform }) => {
          canvas.dataset.mosqueSource = 'glb-v2';
          canvas.dataset.mosqueRotationY = transform.rotationY.toFixed(4);
          gateFrameDirty = true;
          if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
        },
        onError: () => {
          canvas.dataset.mosqueSource = 'procedural-fallback';
        },
      });
    }
    if (world.auditoriumHeroSwap) {
      canvas.dataset.auditoriumSource = 'loading';
      world.auditoriumHeroSwap.load({
        baseURL: import.meta.env.BASE_URL,
        overhaulUniforms: world?.overhaul?.textures?.active ? world.overhaul.uniforms : null,
        interiorParallax: Boolean(currentQualityPreset.interiorParallax),
        onLoad: () => {
          canvas.dataset.auditoriumSource = 'glb-hero';
          gateFrameDirty = true;
          if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
        },
        onError: () => {
          canvas.dataset.auditoriumSource = 'procedural-fallback';
        },
      });
    }
    canvas.dataset.shuttleSource = 'loading';
    simulation.loadShuttleModels?.({
      baseURL: import.meta.env.BASE_URL,
      onLoad: ({ count }) => {
        canvas.dataset.shuttleSource = `glb:${count}`;
        gateFrameDirty = true;
        if (renderer?.shadowMap) renderer.shadowMap.needsUpdate = true;
      },
      onError: () => {
        canvas.dataset.shuttleSource = 'placeholder-fallback';
      },
    });
    await assetPipeline.applyEssential(world, { camera, renderer });
    startupStage = 'shaders';
    progress('Preparing the first playable frame…');
    do {
      player.setCharacterType(landing.selection.value);
      const selected = landing.selection.value;
      await warmOpeningFrame();
      if (selected === landing.selection.value) break;
    } while (true);
    performance.mark('campus-ready');
    performance.measure('campus-startup', 'campus-start', 'campus-ready');
    canvas.dataset.readyMs = Math.round(performance.now());
    canvas.dataset.prepared = String(Boolean(preparedData));
    canvas.dataset.character = player.characterType;
    progress('Campus ready.', { completed: 1, total: 1 });
    $('start-label').textContent = 'STEP INTO CAMPUS'; $('start-button').disabled = false;
    landing.setReady(true);
    state = 'ready'; document.body.dataset.gameState = state;
    gateFrameDirty = true;
    $('announcer').textContent = 'Campus ready. Select Enter Campus to play.';
    startupStage = 'background';
    assetPipeline.startBackground(world, { renderer }).then(() => { gateFrameDirty = true; }).catch(error => console.warn('Optional campus detail:', error));
    console.info('Campus data loaded', mapData.diagnostics.counts);
    if (mapData.diagnostics.repairs.length) console.info('Documented source geometry repairs', mapData.diagnostics.repairs);
    // DOM diagnostics support QA without exposing or changing game controls.
    setInterval(() => {
      document.body.dataset.gameState = state;
      const entity = simulation.entity;
      canvas.dataset.position = `${entity.position.x.toFixed(2)},${entity.position.y.toFixed(2)},${entity.position.z.toFixed(2)}`;
      canvas.dataset.grounded = String(entity.grounded);
      canvas.dataset.cameraMode = inspectionSession.active ? 'inspection' : muralMission?.isDrivingExcavator ? 'excavator' : simulation.session.driving ? 'vehicle' : 'student';
      canvas.dataset.vehicleSpeed = simulation.van.speed.toFixed(2); canvas.dataset.pedestrians = simulation.crowd.agents.length;
      canvas.dataset.vans = simulation.vans.length; canvas.dataset.shuttles = simulation.shuttles?.length ?? 0; canvas.dataset.durability = simulation.van.durability.toFixed(1);
      canvas.dataset.inputMode = device.touch ? 'touch' : 'desktop';
      canvas.dataset.pixelRatio = renderer.getPixelRatio().toFixed(2);
      canvas.dataset.cameraHeading = (inspectionSession.active ? inspection.yaw : muralMission?.isDrivingExcavator ? muralMission.excavatorAimYaw : chase.yaw).toFixed(3);
      canvas.dataset.nearbyNpcs = visibility.stats.npcNearby ?? 0;
      canvas.dataset.visibleNpcs = visibility.stats.npcVisible ?? 0;
      canvas.dataset.riggedNpcs = simulation.crowd.riggedLod?.activeCount ?? 0;
      canvas.dataset.visibleVans = visibility.stats.vanVisible ?? 0;
      canvas.dataset.movingVans = visibility.stats.vanMoving ?? 0;
      canvas.dataset.drawCalls = String(lastDrawCalls || renderer.info.render.calls);
      canvas.dataset.triangles = String(postProcessing?.lastSceneTriangles || renderer.info.render.triangles);
      canvas.dataset.bloomActive = String(Boolean(postProcessing?.active));
      canvas.dataset.waterReflectActive = String(Boolean(world?.overhaul?.waterReflector?.activeThisFrame));
      canvas.dataset.waterReflectCalls = String(world?.overhaul?.waterReflector?.lastReflectCalls ?? 0);
      canvas.dataset.shadowMode = currentShadowMode;
      canvas.dataset.quality = currentQualityId;
      canvas.dataset.fps = fps.toFixed(1);
    }, 250);
    lastTime = performance.now(); requestAnimationFrame(tick);
  } catch (error) {
    state = 'error'; document.body.dataset.gameState = state;
    const message = error?.message || String(error);
    landing.fail(/webgl|context/i.test(message)
      ? new Error('This prototype needs WebGL 2. Enable browser hardware acceleration and try a modern browser.')
      : error);
    $('start-label').textContent = 'UNABLE TO START';
    console.error('Campus initialization failed', error);
  }
}

$('start-button').addEventListener('click', play);
const enterButton = $('enterButton');
if (enterButton) enterButton.addEventListener('click', play);
$('mainGateView').addEventListener('click', () => { gateFrameDirty = true; });
new ResizeObserver(() => { gateFrameDirty = true; }).observe($('landing-scene'));

let selectionVersion = 0, selectionWarmup = Promise.resolve();
landing.selection.subscribe(type => {
  if (!player) return;
  player.setCharacterType(type);
  muralMission?.syncHeroVisibility?.();
  gateFrameDirty = true;
  canvas.dataset.character = player.characterType;
  if (state !== 'ready') return;
  const version = ++selectionVersion;
  landing.setReady(false);
  progress('Preparing your selected character…');
  selectionWarmup = selectionWarmup.then(warmOpeningFrame).then(() => {
    if (version === selectionVersion && state === 'ready') landing.setReady(true);
  }).catch(error => { state = 'error'; landing.fail(error); });
});
$('resume-button').addEventListener('click', play);
$('pause-button').addEventListener('click', () => pause());
$('reset-button').addEventListener('click', () => { resetPlayer(); play(); });
$('inspection-button').addEventListener('click', toggleInspection);
$('labels-button').addEventListener('click', toggleLabels);
$('place-search-button').addEventListener('click', togglePlaceSearch);
$('lighting-time')?.addEventListener('change', () => {
  graphicsOverrides.timeOfDay = $('lighting-time').value;
  graphicsPanel?.setState?.({ timeOfDay: graphicsOverrides.timeOfDay, autoCycle: false });
  applyLighting();
});
$('lighting-season').addEventListener('change', applyLighting);
$('lighting-sky')?.addEventListener('change', () => {
  graphicsOverrides.weather = $('lighting-sky').value;
  graphicsPanel?.setState?.({ weather: graphicsOverrides.weather });
  applyLighting();
});
landing.timeOfDay?.subscribe((val) => {
  graphicsOverrides.timeOfDay = val;
  graphicsPanel?.setState?.({ timeOfDay: val });
  applyLighting();
  if (state === 'ready') {
    liveLandingPreview = true;
    gateFrameDirty = true;
  }
});
$('alignment-button')?.addEventListener('click', toggleAlignment);
function saveAudioPreferences() { try { localStorage.setItem('iu-reaction-audio', JSON.stringify({ muted: reactions.muted, volume: reactions.volume })); } catch { /* Storage is optional. */ } }
function toggleSound() {
  if (!reactions) return;
  const muted = !reactions.muted;
  reactions.setMuted(muted); ambient?.setMuted(muted);
  if (!muted) { reactions.unlock(); ambient?.unlock(); }
  saveAudioPreferences();
}
$('sound-button').addEventListener('click', toggleSound);
$('sound-volume').addEventListener('input', event => {
  if (!reactions) return;
  const vol = Number(event.target.value) / 100;
  reactions.setVolume(vol); ambient?.setVolume(vol);
  reactions.unlock(); ambient?.unlock();
  saveAudioPreferences();
});
document.querySelector('.wordmark').addEventListener('click', event => { event.preventDefault(); pause(); });
window.addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
window.addEventListener('keydown', event => {
  if (event.repeat || /INPUT|TEXTAREA|SELECT/.test(event.target?.tagName ?? '')) return;
  if (event.code === 'F3') { event.preventDefault(); hud?.toggleDebug(); }
  if (event.code === 'Enter' && state === 'ready' && (event.target === document.body || event.target === canvas)) { event.preventDefault(); play(); }
  if (['playing', 'inspection'].includes(state)) {
    if (state === 'playing' && !simulation?.session?.driving) hud?.recordKey(event.code);
    if (event.code === 'Tab' && !placeSearchOpen && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      document.body.classList.toggle('hud-hidden');
      return;
    }
    if ((event.code === 'Slash' || event.key === '/') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      togglePlaceSearch();
      return;
    }
    if (event.code === 'KeyI') { event.preventDefault(); toggleInspection(); }
    if (event.code === 'KeyL') { event.preventDefault(); toggleLabels(); }
    if (event.code === 'KeyG' && hud?.debug) { event.preventDefault(); toggleAlignment(); }
    if (event.code === 'KeyM') { event.preventDefault(); toggleSound(); }
    if (event.code === 'KeyF' && state === 'playing') { event.preventDefault(); muralMission?.setUsing?.(true); }
    if (state === 'playing' && muralMission?.isAwake && !simulation?.session?.driving && !muralMission?.isDrivingExcavator && muralMission?.isUnlocked) {
      if (event.code === 'Digit1') { event.preventDefault(); muralMission.selectTool('hammer'); }
      if (event.code === 'Digit2') { event.preventDefault(); muralMission.selectTool('breaker'); }
      if (event.code === 'Digit3') { event.preventDefault(); muralMission.selectTool('spray'); }
    }
    if (event.code === 'Backspace' && state === 'playing' && muralMission?.isAwake) { event.preventDefault(); muralMission.reset(); }
  }
});
window.addEventListener('keyup', event => {
  if (event.code === 'KeyF') muralMission?.setUsing?.(false);
});
canvas.addEventListener('mousedown', event => {
  if (event.button === 0 && state === 'playing' && !simulation?.session?.driving && muralMission?.isAwake && document.pointerLockElement === canvas) {
    muralMission.setUsing?.(true);
  }
});
window.addEventListener('mouseup', event => {
  if (event.button === 0) muralMission?.setUsing?.(false);
});
window.addEventListener('blur', () => { muralMission?.setUsing?.(false); });
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas) muralMission?.setUsing?.(false);
});
canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); pause('focus'); $('pause-reason').textContent = 'The graphics context was lost. Reload the page to restore the campus.'; });
initialize();
