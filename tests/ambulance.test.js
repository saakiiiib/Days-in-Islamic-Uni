import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { createAmbulanceModel, AmbulanceController, MEDICAL_CENTRE_BAY } from '../src/vehicle/ambulance.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));
const queries = new CampusQueries(map);

test('Ambulance 3D model creates emergency van with 4 wheels and strobe beacons', () => {
  const model = createAmbulanceModel();
  assert.ok(model.group.isGroup);
  assert.equal(model.group.name, 'islamic-university-ambulance');
  assert.equal(model.wheels.length, 4);
  assert.ok(model.redBeacon);
  assert.ok(model.blueBeacon);
  model.dispose();
  assert.equal(model.group.children.length, 0);
});

test('AmbulanceController dispatches from Medical Centre, navigates, treats victim, and returns', () => {
  const ambulance = new AmbulanceController(map, queries);

  assert.equal(ambulance.state, 'idle');
  assert.equal(ambulance.position.x, MEDICAL_CENTRE_BAY.x);
  assert.equal(ambulance.position.z, MEDICAL_CENTRE_BAY.z);

  // Mock crowd with healStudent
  let healedNpcId = null;
  const mockCrowd = {
    healStudent: id => { healedNpcId = id; },
    honkAt: () => {},
  };

  // Dispatch to an accident site
  const victimPos = { x: -180.0, z: -140.0 };
  const dispatched = ambulance.dispatch(victimPos, 5);
  assert.ok(dispatched);
  assert.equal(ambulance.state, 'en_route');
  assert.equal(ambulance.target.npcId, 5);
  assert.ok(ambulance.path.length > 0);

  // Run update steps until arrived or close
  for (let i = 0; i < 300 && ambulance.state === 'en_route'; i++) {
    ambulance.update(1 / 30, { crowd: mockCrowd });
  }

  // Force close proximity to trigger on-scene treatment if not already there
  if (ambulance.state === 'en_route') {
    ambulance.position.set(victimPos.x + 1.0, 0, victimPos.z + 1.0);
    ambulance.update(1 / 30, { crowd: mockCrowd });
  }

  assert.equal(ambulance.state, 'treating');

  // Complete treatment
  for (let i = 0; i < 90 && ambulance.state === 'treating'; i++) {
    ambulance.update(1 / 30, { crowd: mockCrowd });
  }

  assert.equal(healedNpcId, 5, 'Student must be stabilized with 100 HP');
  assert.equal(ambulance.state, 'returning');

  // Reset restores ambulance to Medical Centre
  ambulance.reset();
  assert.equal(ambulance.state, 'idle');
  assert.equal(ambulance.position.x, MEDICAL_CENTRE_BAY.x);

  const collider = ambulance.createParkedCollider();
  assert.ok(collider.isGroup);

  ambulance.dispose();
});

test('Disabled ambulance halts movement, duplicate en_route dispatch is ignored, and player collides with ambulance', async () => {
  const { PlayerController } = await import('../src/player/controller.js');
  const { VehicleSession } = await import('../src/vehicle/session.js');
  const { ElectricVan } = await import('../src/vehicle/controller.js');
  const THREE = await import('three');

  const ambulance = new AmbulanceController(map, queries);
  const victimPos = { x: -180.0, z: -140.0 };
  assert.equal(ambulance.dispatch(victimPos, 5), true);
  assert.equal(ambulance.dispatch(victimPos, 5), false, 'duplicate dispatch for same NPC returns false');

  ambulance.applyDamage(500, { speed: 15 });
  assert.equal(ambulance.disabled, true);
  const posAfterDamage = ambulance.position.clone();
  ambulance.update(1 / 30, { crowd: { healStudent: () => {}, honkAt: () => {} } });
  assert.ok(ambulance.position.equals(posAfterDamage), 'disabled ambulance must not move');
  assert.equal(ambulance.dispatch({ x: -175, z: -135 }, 6), false, 'disabled ambulance cannot be dispatched');

  const floor = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  const plane = new THREE.Mesh(new THREE.BoxGeometry(80, 0.2, 80), mat);
  plane.position.y = -0.1;
  floor.add(plane);
  floor.updateMatrixWorld(true);

  const flatQueries = new CampusQueries({ bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 } });
  const parkedAmb = new AmbulanceController({ bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 } }, flatQueries);
  parkedAmb.position.set(0, 0, 0);
  parkedAmb.yaw = 0;

  const farVan = new ElectricVan({ queries: flatQueries, spawn: { x: 25, z: 25, yaw: 0 } });
  const player = new PlayerController({ collisionGroup: floor, mapData: { bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 }, spawn: { x: -3.2, y: 0, z: 0, yaw: 0 } } });
  const session = new VehicleSession(player, [farVan], flatQueries, { ambulance: parkedAmb });

  assert.equal(session.nearestVehicle(), farVan, 'ambulance is not enterable');
  assert.equal(session.canEnter(parkedAmb), false);
  for (let i = 0; i < 90; i++) player.update(1 / 60, { right: true }, 0);
  assert.ok(player.position.x < -1.1, `player blocked outside ambulance hull (x=${player.position.x})`);

  player.dispose();
  farVan.dispose();
  parkedAmb.dispose();
  ambulance.dispose();
  plane.geometry.dispose();
  mat.dispose();
});
