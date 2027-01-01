import { Minimap, nearestPlace, formatCompassHeading } from './minimap.js';
const $ = id => document.getElementById(id);

export const VAN_GUIDE_DISTANCE_M = 40;
export const FOOT_CONTROLS_HIDE_S = 12;
export const PLACE_BANNER_FADE_S = 4;
export const FOOT_KEY_GROUPS = Object.freeze(['move', 'sprint', 'jump', 'interact']);
const ACTIVE_HP_MOTIONS = new Set(['jumpOff', 'stumble', 'fallen', 'recover']);

export function footKeyGroup(code) {
  if (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD') return 'move';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'sprint';
  if (code === 'Space') return 'jump';
  if (code === 'KeyE') return 'interact';
  return null;
}

export function computeHudVisibility({
  inspection = false,
  driving = false,
  health = 100,
  motion = '',
  vanDistance = Infinity,
  touch = false,
  footElapsed = 0,
  usedFootKeysCount = 0,
  placeElapsed = 0,
} = {}) {
  const showSpeed = !inspection && driving;
  const showVanGuide = !inspection && !driving && Number.isFinite(vanDistance) && vanDistance <= VAN_GUIDE_DISTANCE_M;
  const showPlayerHealth = !inspection && (health < 100 || ACTIVE_HP_MOTIONS.has(motion));
  const hideFootControls = driving || (!touch && (footElapsed >= FOOT_CONTROLS_HIDE_S || usedFootKeysCount >= FOOT_KEY_GROUPS.length));
  const fadePlaceBanner = !inspection && placeElapsed >= PLACE_BANNER_FADE_S;
  return { showSpeed, showVanGuide, showPlayerHealth, hideFootControls, fadePlaceBanner };
}

export class HUD {
  constructor(data, { touch = false } = {}) {
    this.touch = touch;
    this.data = data; this.map = new Minimap($('minimap'), data); this.accumulated = 1;
    this.toastUntil = 0; this.debug = false; this.lastCompassLabel = '';
    this.lastPlaceName = ''; this.placeElapsed = 0;
    this.footElapsed = 0; this.usedFootKeys = new Set();
    const countEl = $('building-count');
    if (countEl) countEl.textContent = data.buildings.length;
  }
  recordKey(code) {
    const group = footKeyGroup(code);
    if (group) this.usedFootKeys.add(group);
  }
  updateCompass(yaw) {
    const compass = formatCompassHeading(yaw);
    const dial = $('compass-dial');
    if (dial) dial.style.transform = `rotate(${compass.dialRotationDeg.toFixed(2)}deg)`;
    if (compass.label !== this.lastCompassLabel) {
      this.lastCompassLabel = compass.label;
      const heading = $('compass-heading');
      if (heading) heading.textContent = compass.label;
      const widget = $('minimap-compass');
      if (widget) widget.setAttribute('aria-label', `Compass showing camera heading: ${compass.label}`);
    }
  }
  update(dt, player, renderer, fps, { inspection = false, simulation, visibility = {}, headingYaw } = {}) {
    this.updateCompass(headingYaw ?? player.yaw);
    const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.5)) : 0;
    const driving = !!player.driving;
    if (!inspection && !driving && !this.touch) this.footElapsed += safeDt;
    if (!inspection) this.placeElapsed += safeDt;
    this.accumulated += dt;
    if (this.accumulated < .1) return;
    this.accumulated = 0;
    const p = player.position;
    this.map.draw(p, player.yaw, { vans: simulation?.session?.allVehicles ?? simulation?.vans, shuttles: simulation?.shuttles, van: simulation?.van, ambulance: simulation?.ambulance, pedestrians: simulation?.crowd.agents, driving });
    const placeName = nearestPlace(p, this.data);
    if (placeName !== this.lastPlaceName) {
      this.lastPlaceName = placeName;
      this.placeElapsed = 0;
    }
    const character = simulation?.player, motion = character?.state.motionState;
    const health = character?.health ?? 100;
    const van = simulation?.van;
    const vanDist = van ? Math.hypot(van.position.x - p.x, van.position.z - p.z) : Infinity;
    const vis = computeHudVisibility({
      inspection,
      driving,
      health,
      motion,
      vanDistance: vanDist,
      touch: this.touch,
      footElapsed: this.footElapsed,
      usedFootKeysCount: this.usedFootKeys.size,
      placeElapsed: this.placeElapsed,
    });
    $('location-name').textContent = placeName;
    $('location-banner')?.classList.toggle('is-faded', vis.fadePlaceBanner);
    const speedReadout = $('speed-readout');
    if (speedReadout) speedReadout.hidden = !vis.showSpeed;
    $('speed').textContent = driving ? (player.speed * 3.6).toFixed(0) : '0';
    const modeLabel = !driving ? 'ON FOOT' : player.isScooter ? 'SUZUKI ACCESS 125' : player.isBus ? 'IU RED BUS' : player.isShuttle ? 'ELECTRIC SHUTTLE' : 'ELECTRIC VAN';
    $('travel-mode').textContent = modeLabel;
    $('speed-unit').textContent = 'KM / H';
    const disabledLabel = `${player.isShuttle ? 'SHUTTLE' : player.isBus ? 'BUS' : 'VAN'} DISABLED · E TO STEP OFF`;
    const scooterState = player.scooterState === 'MOUNTING' ? 'MOUNTING' : player.scooterState === 'DISMOUNTING' ? 'DISMOUNTING' : player.reversing ? 'REVERSING' : player.speed > .1 ? 'RIDING SCOOTER' : 'PARKED · E TO DISMOUNT';
    const drivingState = player.isScooter ? scooterState : player.disabled ? disabledLabel : player.reversing ? (player.isShuttle ? 'REVERSING · FRONT-LEFT SEAT' : player.isBus ? 'REVERSING · DRIVER' : 'REVERSING · PASSENGER') : player.speed > .1 ? (player.isShuttle ? 'RIDING WITH THE DRIVER' : player.isBus ? 'DRIVING RED BUS' : 'RIDING BEHIND THE DRIVER') : (player.isShuttle ? 'PARKED · FRONT-LEFT SEAT' : player.isBus ? 'PARKED · DRIVER' : 'PARKED · PASSENGER');
    $('movement-state').textContent = inspection ? 'CAMPUS VIEW' : driving ? drivingState : !player.grounded ? 'IN THE AIR' : player.state?.motionState === 'land' ? 'LANDING' : player.speed > 4.5 ? 'SPRINTING' : player.speed > .2 ? 'EXPLORING' : 'TAKING IT IN';
    $('foot-controls').hidden = vis.hideFootControls;
    $('van-controls').hidden = !driving;
    $('player-health-card').hidden = !vis.showPlayerHealth;
    $('player-health').value = health;
    $('player-health-label').textContent = `YOU · ${Math.round(health)} HP${ACTIVE_HP_MOTIONS.has(motion) ? ` · ${motion === 'jumpOff' ? 'JUMPING OFF' : motion.toUpperCase()}` : ''}`;
    let hint = simulation?.session.hint ?? '';
    if (this.touch && hint) {
      if (driving) {
        hint = player.isScooter ? 'Slow to ≤ 1.5 m/s · Tap EXIT to dismount' : player.isBus ? 'Tap EXIT to step off IU Red Bus' : player.isShuttle ? 'Tap EXIT to step off shuttle' : 'Tap EXIT to jump off · Fast landings can hurt';
      } else {
        hint = van?.isScooter ? 'Tap ENTER to ride Suzuki Access 125' : van?.isBus ? 'Tap ENTER to drive IU Red Bus' : van?.isShuttle ? 'Tap ENTER to ride Electric Shuttle' : 'Tap ENTER to ride behind the driver';
      }
    }
    $('interaction-prompt').hidden = inspection || !hint;
    $('interaction-text').textContent = hint;
    $('vehicle-guide').hidden = !vis.showVanGuide;
    if (van && vis.showVanGuide) $('vehicle-guide').textContent = `${van.isScooter ? '🛵 SUZUKI ACCESS 125' : `⚡ ${van.isBus ? 'IU RED BUS' : van.isShuttle ? 'ELECTRIC SHUTTLE' : 'ELECTRIC VAN'}`} · ${Math.round(vanDist)} m`;
    const nearVan = van && vanDist < 7;
    $('durability-card').hidden = inspection || Boolean(van?.isScooter) || !(driving || nearVan);
    if (van && !van.isScooter) {
      $('durability').value = van.durability;
      const vehName = van.isBus ? 'RED BUS' : van.isShuttle ? `SHUTTLE ${(van.id ?? 0) + 1}` : `VAN ${(van.id ?? 0) + 1}`;
      $('durability-label').textContent = `${vehName} · ${van.disabled ? 'DISABLED' : `${Math.round(van.durability)}% DURABILITY`}`;
      $('durability-card').classList.toggle('damaged', van.durability < 35);
    }
    const collision = simulation?.lastCollision;
    const injured = collision && simulation.impacts.time - collision.time < 8 ? simulation.crowd.agents.find(a => a.id === collision.npcId) : null;
    $('pedestrian-health').hidden = inspection || !injured;
    if (injured) {
      $('health').value = injured.health;
      $('pedestrian-status').textContent = `STUDENT ${String(injured.id + 1).padStart(2, '0')} · ${Math.round(injured.health)} HP · ${injured.reactionState.toUpperCase()}`;
    }
    const scale = document.querySelector('.map-caption i');
    scale.style.width = `${$('minimap').clientWidth * 100 / this.map.span}px`;
    if (this.toastUntil && performance.now() > this.toastUntil) { $('toast').hidden = true; this.toastUntil = 0; }
    const shuttles = simulation?.shuttles ?? [];
    const shActive = shuttles.filter(s => !s.disabled && Math.abs(s.speed) > 0.1).length;
    const shDisabled = shuttles.filter(s => s.disabled).length;
    const shParked = shuttles.length - shActive - shDisabled;
    if (this.debug) $('debug-text').textContent = [
      `Days in Islamic Uni · LIVING CAMPUS · ${inspection ? 'INSPECTION' : driving ? modeLabel : 'STUDENT'}`,
      `FPS ${fps.toFixed(0)} · draw calls ${renderer.info.render.calls} · triangles ${renderer.info.render.triangles.toLocaleString()}`,
      `Position ${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)} m`,
      `Grounded ${player.grounded} · speed ${player.speed.toFixed(2)} m/s`,
      `Buildings ${this.data.buildings.length} · roads ${this.data.roads.length} · bridge ${this.data.bridges.length}`,
      `Map warnings ${this.data.diagnostics.warnings.length} · repairs ${this.data.diagnostics.repairs.length}`,
      `Vans ${simulation?.vans.length ?? 0} · pedestrians ${simulation?.crowd.agents.length ?? 0} · durability ${Math.round(van?.durability ?? 100)}%`,
      `Shuttles ${shuttles.length} (active ${shActive}, parked ${shParked}, disabled ${shDisabled})`,
      `NPCs nearby (80m) ${visibility.npcNearby ?? '—'} · visible estimate (160m) ${visibility.npcVisible ?? '—'}`,
      `Vans nearby ${visibility.vanNearby ?? '—'} · visible estimate ${visibility.vanVisible ?? '—'} · moving ${visibility.vanMoving ?? '—'}`,
      `Traffic parked ${visibility.vanParked ?? '—'} · yielding ${visibility.vanYielding ?? '—'}`,
      `Activity: ${simulation?.crowd.activity?.primary?.name ?? simulation?.crowd.stats?.primaryHub ?? 'Campus approaches'}`,
      `Walking ${simulation?.crowd.stats?.walking ?? 0} · paired students ${simulation?.crowd.stats?.pairs ?? 0} · chatting ${simulation?.crowd.stats?.conversation ?? 0} · waiting ${simulation?.crowd.stats?.waiting ?? 0}`,
      `Water blocks movement; the mapped bridge remains walkable.`,
      `G toggles OSM outlines · F3 hides this panel.`,
    ].join('\n');
  }
  toast(message, duration = 4500) {
    $('toast').textContent = message; $('toast').hidden = false;
    this.toastUntil = performance.now() + duration;
    $('announcer').textContent = message;
  }
  toggleDebug() { this.debug = !this.debug; $('debug-panel').hidden = !this.debug; }
}
