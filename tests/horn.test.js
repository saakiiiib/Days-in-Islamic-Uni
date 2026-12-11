import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOsm, buildMapData } from '../src/map/index.js';
import { CampusQueries } from '../src/navigation/campusQueries.js';
import { buildPedestrianGraph } from '../src/navigation/graph.js';
import { PedestrianSystem } from '../src/npc/pedestrians.js';
import { VehicleHornAudio, hornAudio } from '../src/audio/horn.js';

const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));
const queries = new CampusQueries(map);
const graph = buildPedestrianGraph(map, queries);

test('VehicleHornAudio operates safely without throwing in headless environment', () => {
  const horn = new VehicleHornAudio();
  assert.equal(horn.sirenActive, false);

  // Honk van and bus
  horn.honk(false);
  horn.honk(true);

  // Siren
  horn.startSiren();
  horn.stopSiren();
  horn.dispose();
  assert.equal(horn.sirenActive, false);
});

test('PedestrianSystem honkAt startles students and scatters them outward', () => {
  const crowd = new PedestrianSystem(map, queries, graph, { count: 30, render: false });
  const firstAgent = crowd.agents[0];

  // Position horn 5m behind first student facing directly at them
  const hornPos = { x: firstAgent.position.x, z: firstAgent.position.z + 5.0 };
  const hornYaw = 0; // Facing negative Z (directly towards first student)

  const scattered = crowd.honkAt(hornPos, hornYaw, 25);
  assert.ok(scattered > 0, 'At least one student should react to the horn');
  assert.equal(firstAgent.reactionState, 'startled');
  assert.ok(firstAgent.impulse.x !== 0 || firstAgent.impulse.z !== 0);

  // Test healStudent
  firstAgent.health = 20;
  firstAgent.reactionState = 'fallen';
  crowd.healStudent(firstAgent.id);
  assert.equal(firstAgent.health, 100);
  assert.equal(firstAgent.reactionState, 'recover');

  crowd.dispose();
});

test('VehicleHornAudio respects mute, volume, suspend, and disconnects honk/siren nodes cleanly', () => {
  const nodes = { oscillators: [], gains: [], filters: [], suspends: 0, resumes: 0, closed: false };
  const makeParam = (initial = 0) => ({
    value: initial,
    canceled: 0,
    ramps: [],
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; this.ramps.push(v); },
    cancelScheduledValues() { this.canceled += 1; },
  });
  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1;
      this.destination = { id: 'dest' };
    }
    suspend() { this.state = 'suspended'; nodes.suspends += 1; return Promise.resolve(); }
    resume() { this.state = 'running'; nodes.resumes += 1; return Promise.resolve(); }
    close() { this.state = 'closed'; nodes.closed = true; return Promise.resolve(); }
    createGain() {
      const g = { gain: makeParam(1), disconnected: false, connect() {}, disconnect() { this.disconnected = true; } };
      nodes.gains.push(g);
      return g;
    }
    createBiquadFilter() {
      const f = { type: 'lowpass', frequency: makeParam(), Q: makeParam(), disconnected: false, connect() {}, disconnect() { this.disconnected = true; } };
      nodes.filters.push(f);
      return f;
    }
    createOscillator() {
      const o = { type: 'sine', frequency: makeParam(), detune: makeParam(), stopped: false, disconnected: false, onended: null, connect() {}, disconnect() { this.disconnected = true; }, start() {}, stop() { this.stopped = true; } };
      nodes.oscillators.push(o);
      return o;
    }
  }

  const horn = new VehicleHornAudio({ host: { AudioContext: MockAudioContext }, volume: 0.6 });
  horn.honk(false);
  assert.equal(nodes.oscillators.length, 2);
  const masterGain = nodes.gains[0];
  assert.equal(masterGain.gain.value, 0.6);

  // Trigger onended on last honk oscillator -> cleans up honk nodes
  nodes.oscillators[1].onended();
  assert.equal(nodes.oscillators[0].disconnected, true);
  assert.equal(nodes.oscillators[1].disconnected, true);

  // Muted -> no honk oscillators created, context suspends, master gain drops to 0
  horn.setMuted(true);
  assert.equal(masterGain.gain.value, 0);
  assert.equal(nodes.suspends, 1);
  const beforeMutedHonk = nodes.oscillators.length;
  horn.honk(true);
  assert.equal(nodes.oscillators.length, beforeMutedHonk, 'honk must not create oscillators while muted');

  // Active siren obeys suspend & volume, and stopSiren disconnects lfoGain too
  horn.setMuted(false);
  horn.setVolume(0.4);
  assert.equal(masterGain.gain.value, 0.4);
  horn.startSiren();
  assert.equal(horn.sirenActive, true);
  const lfoGain = horn.sirenNodes.lfoGain;
  assert.ok(lfoGain);
  horn.updateSiren({ x: 10, z: 0 }, { x: 0, z: 0 });
  assert.ok(horn.sirenNodes.gain.gain.canceled > 0, 'updateSiren cancels prior scheduled ramps');

  horn.setSuspended(true);
  assert.equal(masterGain.gain.value, 0);
  horn.setSuspended(false);
  assert.equal(masterGain.gain.value, 0.4);

  horn.dispose();
  assert.equal(horn.sirenActive, false);
  assert.equal(lfoGain.disconnected, true);
  assert.equal(masterGain.disconnected, true);
  assert.equal(nodes.closed, true);
});
