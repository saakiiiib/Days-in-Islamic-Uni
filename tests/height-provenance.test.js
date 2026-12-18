import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseOsm, buildMapData, estimateHeight, parseMetres } from '../src/map/index.js';
import { validateCampusLandmarks, CAMPUS_LANDMARKS, getCampusLandmark } from '../src/data/campus-landmarks.js';
import { heightPolicyChanges } from './helpers/phase1-height-policy.js';
const map = buildMapData(parseOsm(readFileSync(new URL('../public/data/map.osm', import.meta.url), 'utf8')));
test('height units are complete positive dimensions, never prefixes or ambiguous ranges', () => {
  assert.equal(parseMetres('30 ft'), 9.144); assert.equal(parseMetres(' .5 metres '), .5);
  for (const value of ['12 garbage','12;15','10-12 m','Infinity','-4 m','0 m','4.2.1']) assert.equal(parseMetres(value), null);
});
test('OSM height/levels take precedence over sourced art, and worship outranks Hall', () => {
  const art={renderHeight:true,fields:{heightMeters:{value:18,status:'reported',confidence:'medium',sourceUrl:'https://iu.ac.bd/',observedAt:'2026-11-07'}}};
  assert.equal(estimateHeight({height:'30 ft','building:levels':'4'},art).height,9.144);
  assert.equal(estimateHeight({'building:levels':'4'},art).height,12.8);
  assert.deepEqual(estimateHeight({name:'Jia Hall Mosque'}),{height:9.6,heightSource:'estimate:worship'});
  assert.equal(estimateHeight({building:'university',name:'Faculty Hall'}).heightSource,'estimate:academic');
  assert.equal(estimateHeight({building:'construction',name:'New Hall'}).heightSource,'estimate:construction');
  assert.equal(estimateHeight({},art).heightSource,'art:reported');
  art.fields.heightMeters.status='planned'; assert.equal(estimateHeight({},art).height,9.6);
  assert.equal(estimateHeight({'building:levels':'4;6'}).heightSource,'estimate:unclassified');
});
test('all imported buildings expose honest height provenance without claiming measurement', () => {
  for (const b of map.buildings) {
    assert.ok(b.heightEvidence); assert.equal(b.heightEvidence.measured,false);
    if(b.heightSource.startsWith('estimate:')) { assert.equal(b.heightEvidence.status,'inferred'); assert.equal(b.heightEvidence.sourceUrl,null); }
    if(b.heightSource==='building:levels') { assert.equal(b.heightEvidence.source,'osm'); assert.equal(b.heightEvidence.metresPerStorey,3.2); }
  }
  for(const c of heightPolicyChanges) {
    const b=map.buildings.find(b=>b.id===c.id);
    const base=estimateHeight(b.tags, getCampusLandmark(b), { includeOpenBuildings: false });
    assert.ok(Math.abs(base.height-c.after.height)<1e-9); assert.equal(base.heightSource,c.after.heightSource);
  }
  assert.deepEqual(heightPolicyChanges.filter(c=>c.before.height!==c.after.height).map(c=>c.id).sort(),['1317423300','18079384','18079386']);
});
test('planned dimensions cannot be activated in the registry', () => {
  const r=structuredClone(CAMPUS_LANDMARKS[0]); r.renderHeight=true;
  r.fields.heightMeters={value:45.7,status:'planned',confidence:'medium',sourceUrl:'https://iu.ac.bd/',observedAt:'2026-11-07'};
  assert.throws(()=>validateCampusLandmarks([r]),/Unverified height/);
});

test('reported extension storeys use explicit provisional envelopes, not measured heights', () => {
  for (const [id, expected] of [['18079384',16],['18079386',19.2]]) {
    const b=map.buildings.find(b=>b.id===id);
    assert.ok(Math.abs(b.height-expected)<1e-9); assert.equal(b.heightEvidence.status,'provisional');
    assert.equal(b.heightEvidence.measured,false); assert.equal(b.heightEvidence.metresPerStorey,3.2);
    assert.equal(b.heightEvidence.source,'reported-storey-art-envelope');
  }
  const record=structuredClone(CAMPUS_LANDMARKS.find(r=>r.osmId==='532464097'));
  record.renderStoreyEnvelope=true; record.storeyEnvelopeNote='Must not activate disputed floors';
  assert.throws(()=>validateCampusLandmarks([record]),/Unverified storey/);
  const bba=CAMPUS_LANDMARKS.find(r=>r.osmId==='18079386');
  assert.equal(estimateHeight({height:'11 m'},bba).height,11);
  assert.equal(estimateHeight({'building:levels':'4'},bba).height,12.8);
});

test('verified ground-photo storey landmarks resolve to storeys * 3.2 while disputed, dedicated-model, and unknown records are preserved', () => {
  const expectedVerified = [
    ['relation', '18079380', 3], ['relation', '18079386', 6], ['way', '532464636', 2],
    ['relation', '18079381', 4], ['relation', '18079379', 4], ['relation', '18079384', 5],
    ['way', '1317423241', 2], ['way', '1468680463', 3], ['way', '532464846', 5],
    ['way', '970015480', 4], ['way', '532464760', 4], ['way', '1317423240', 4],
    ['relation', '18079382', 3], ['way', '532464712', 4], ['way', '532464837', 5],
    ['way', '967967198', 5], ['way', '967967197', 4], ['way', '930117137', 5],
    ['way', '1317423257', 2],
  ];
  for (const [osmType, id, storeys] of expectedVerified) {
    const b = map.buildings.find(item => item.osmType === osmType && item.id === id);
    assert.ok(b, `missing building ${osmType}/${id}`);
    assert.ok(Math.abs(b.height - storeys * 3.2) < 1e-9, `${osmType}/${id} expected ${storeys * 3.2}, got ${b.height}`);
    const expectedSource = id === '18079379' ? 'building:levels' : 'art:storeys-envelope';
    assert.equal(b.heightSource, expectedSource);
  }

  for (const [osmType, id, expectedSource] of [
    ['way', '532464097', 'estimate:academic'],
    ['way', '1317423259', 'estimate:worship'],
    ['way', '1317423300', 'estimate:worship'],
    ['relation', '7650711', 'estimate:academic'],
  ]) {
    const record = CAMPUS_LANDMARKS.find(r => r.osmType === osmType && r.osmId === id);
    assert.notEqual(record?.renderStoreyEnvelope, true, `${osmType}/${id} must not enable storey envelope`);
    const b = map.buildings.find(item => item.osmType === osmType && item.id === id);
    assert.equal(b.height, 9.6);
    assert.equal(b.heightSource, expectedSource);
  }

  for (const unknownId of ['929202651', '970122772', '970015482']) {
    const record = CAMPUS_LANDMARKS.find(r => r.osmId === unknownId);
    assert.equal(record.fields.storeys.status, 'unknown');
    assert.notEqual(record.renderStoreyEnvelope, true);
  }
});

test('unnamed background buildings pick up finite clamped Open Buildings 2.5D heights as Tier 3 fallback', () => {
  const obBuildings = map.buildings.filter(b => b.heightSource === 'open-buildings-2.5d-2023');
  assert.ok(obBuildings.length >= 100, `expected >= 100 Open Buildings fallback buildings, got ${obBuildings.length}`);
  for (const b of obBuildings) {
    assert.ok(Number.isFinite(b.height) && b.height >= 3.0 && b.height <= 28.0);
    assert.equal(b.heightEvidence.source, 'google-open-buildings-2.5d-v1');
    assert.equal(b.heightEvidence.measured, false);
  }
  const sampleOb = obBuildings[0];
  assert.equal(estimateHeight({ height: '14 m' }, null, { featureKey: `${sampleOb.osmType}/${sampleOb.id}` }).heightSource, 'height');
});
