import * as THREE from 'three';
import { createHujurCharacter, createNiqabCharacter, animateCharacterWalk, moveCampusNPCTo, disposeCampusCharacter } from '../player/campusCharacters.js';
import { chooseEntries, wallEdges } from './facades.js';

function isClear(queries, x, z, radius = 0.45) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return !queries || queries.discClear(x, z, radius);
}

function isSegmentClear(queries, a, b, radius = 0.45) {
  if (!queries) return true;
  return queries.segmentClear([a.x, a.z], [b.x, b.z], radius);
}

function buildingCenter(building) {
  const ring = building?.polygons?.[0]?.[0];
  if (!ring?.length) return null;
  const pts = ring.slice(0, -1);
  if (!pts.length) return null;
  let sx = 0, sz = 0;
  for (const p of pts) { sx += p[0]; sz += p[1]; }
  return { x: sx / pts.length, z: sz / pts.length };
}

function nearestWalkablePair(mapData, queries, buildingId, fallbackA, fallbackB = null) {
  const building = mapData?.buildings?.find(b => String(b.id) === String(buildingId));
  if (!building) {
    const a = isClear(queries, fallbackA.x, fallbackA.z) ? fallbackA : null;
    const b = fallbackB && isClear(queries, fallbackB.x, fallbackB.z) ? fallbackB : null;
    return { a: a ?? fallbackA, b };
  }

  const candidates = [];
  const entries = chooseEntries(building, mapData.roads ?? [], mapData.entrances ?? []);
  for (const entry of entries) {
    for (const off of [2.4, 3.6, 5.0, 7.0]) {
      for (const lat of [0, -2.5, 2.5]) {
        const p = entry.edge.at(
          Math.max(0.5, Math.min(entry.edge.length - 0.5, entry.distance + lat)),
          0,
          off,
        );
        candidates.push({ x: p[0], z: p[2], tx: entry.edge.tx, tz: entry.edge.tz, nx: entry.edge.nx, nz: entry.edge.nz });
      }
    }
  }
  for (const poly of building.polygons ?? []) {
    for (const edge of wallEdges(poly)) {
      if (edge.ringIndex || edge.length < 4) continue;
      for (const frac of [0.5, 0.25, 0.75]) {
        for (const off of [3.0, 4.5, 6.5, -3.0, -4.5, -6.5]) {
          const p = edge.at(edge.length * frac, 0, off);
          candidates.push({ x: p[0], z: p[2], tx: edge.tx, tz: edge.tz, nx: edge.nx, nz: edge.nz });
        }
      }
    }
  }
  const center = buildingCenter(building);
  if (center) {
    const roadPts = [];
    for (const road of mapData.roads ?? []) {
      for (const path of road.paths ?? []) {
        for (const pt of path) {
          roadPts.push({ x: pt[0], z: pt[1], d: Math.hypot(pt[0] - center.x, pt[1] - center.z) });
        }
      }
    }
    roadPts.sort((u, v) => u.d - v.d);
    for (const rp of roadPts.slice(0, 12)) {
      candidates.push({ x: rp.x, z: rp.z, tx: 1, tz: 0, nx: 0, nz: -1 });
    }
  }

  const anchor = candidates.find(c => isClear(queries, c.x, c.z)) ?? fallbackA;
  if (!fallbackB) return { a: anchor, b: null };

  const partnerCandidates = [
    { x: anchor.x + (anchor.tx ?? 1) * 7.5, z: anchor.z + (anchor.tz ?? 0) * 7.5 },
    { x: anchor.x - (anchor.tx ?? 1) * 7.5, z: anchor.z - (anchor.tz ?? 0) * 7.5 },
    { x: anchor.x + (anchor.tx ?? 1) * 5.0, z: anchor.z + (anchor.tz ?? 0) * 5.0 },
    { x: anchor.x - (anchor.tx ?? 1) * 5.0, z: anchor.z - (anchor.tz ?? 0) * 5.0 },
    { x: anchor.x + (anchor.nx ?? 0) * 4.5, z: anchor.z + (anchor.nz ?? 1) * 4.5 },
    fallbackB,
  ];
  const partner = partnerCandidates.find(c => isClear(queries, c.x, c.z) && isSegmentClear(queries, anchor, c)) ?? anchor;
  return { a: anchor, b: partner };
}

function resolveMainGatePatrol(mapData, queries, fallbackA, fallbackB) {
  const gateNode = mapData?.entrances?.find(e => String(e.id) === '9027931168');
  if (!gateNode) return { a: fallbackA, b: fallbackB };
  const road = mapData?.roads?.find(r => String(r.id) === '975575586');
  const pts = road?.paths?.[0] ?? [];
  const gateIdx = pts.findIndex(p => Math.hypot(p[0] - gateNode.x, p[1] - gateNode.z) < 2);
  if (gateIdx >= 0 && gateIdx + 2 < pts.length) {
    const insideA = { x: pts[gateIdx + 1][0], z: pts[gateIdx + 1][1] };
    const insideB = { x: pts[gateIdx + 2][0], z: pts[gateIdx + 2][1] };
    if (isClear(queries, insideA.x, insideA.z) && isClear(queries, insideB.x, insideB.z) && isSegmentClear(queries, insideA, insideB)) {
      return { a: insideA, b: insideB };
    }
  }
  const a = { x: gateNode.x - 16, z: gateNode.z + 4 };
  const b = { x: gateNode.x - 28, z: gateNode.z + 6 };
  if (isClear(queries, a.x, a.z) && isClear(queries, b.x, b.z) && isSegmentClear(queries, a, b)) return { a, b };
  return { a: fallbackA, b: fallbackB };
}

/**
 * Authentic 3D Campus Side Characters anchored to real OSM landmark locations across Islamic University:
 * 1. Central Mosque (way/1317423259): Senior Imam at mosque entrance plaza.
 * 2. Faculty Building / Theology (relation/18079381): Scholar along faculty entrance promenade.
 * 3. Main Gate Promenade (node/9027931168): Niqab student walking inside Main Gate approach.
 * 4. Central Library (way/532464097): Researcher & Niqab student outside Central Library entrance.
 */
export class CampusSideCharacters {
  constructor(queries, mapData = queries?.map ?? null) {
    this.queries = queries;
    this.mapData = mapData;
    this.group = new THREE.Group();
    this.group.name = 'islamic-university-side-characters';
    this.characters = [];
    this.time = 0;

    this.spawnCharacters();
  }

  spawnCharacters() {
    const mosqueAnchor = nearestWalkablePair(
      this.mapData,
      this.queries,
      '1317423259',
      { x: -144.2, z: -92.6, tx: 1, tz: 0, nx: 0, nz: -1 },
    );
    const theologyAnchor = nearestWalkablePair(
      this.mapData,
      this.queries,
      '18079381',
      { x: 19.4, z: -18.5, tx: 1, tz: 0, nx: 0, nz: -1 },
      { x: 27.0, z: -18.5 },
    );
    const gatePatrol = resolveMainGatePatrol(
      this.mapData,
      this.queries,
      { x: 288.0, z: -56.0 },
      { x: 278.5, z: -67.1 },
    );
    const libraryPair = nearestWalkablePair(
      this.mapData,
      this.queries,
      '532464097',
      { x: -23.6, z: -204.8, tx: 0, tz: 1, nx: 1, nz: 0 },
      { x: -23.6, z: -202.2 },
    );

    // Offset second library character cleanly on a clear nearby spot facing the researcher
    let libCompanion = {
      x: libraryPair.a.x + (libraryPair.a.tx ?? 0) * 2.2,
      z: libraryPair.a.z + (libraryPair.a.tz ?? 1) * 2.2,
    };
    if (!isClear(this.queries, libCompanion.x, libCompanion.z)) {
      libCompanion = libraryPair.b && isClear(this.queries, libraryPair.b.x, libraryPair.b.z)
        ? libraryPair.b
        : libraryPair.a;
    }

    const faceToward = (from, to, fallbackYaw = 0) => {
      const dx = to.x - from.x, dz = to.z - from.z;
      return Math.hypot(dx, dz) > 0.1 ? Math.atan2(dx, dz) : fallbackYaw;
    };

    const sideNpcDefs = [
      {
        id: 'central-mosque-imam',
        name: 'Imam (কেন্দ্রীয় মসজিদ)',
        anchorId: '1317423259',
        type: 'hujur',
        options: {
          robeColor: '#f7f6ee',
          scarfColor: '#9e2528',
          beardColor: '#2b231f',
          skinColor: '#ba8667',
          scale: 0.88,
        },
        x: mosqueAnchor.a.x,
        z: mosqueAnchor.a.z,
        yaw: mosqueAnchor.a.nx != null ? Math.atan2(mosqueAnchor.a.nx, mosqueAnchor.a.nz) : 0,
        behavior: 'idle',
      },
      {
        id: 'theology-faculty-scholar',
        name: 'Professor of Hadith (ধর্মতত্ত্ব অনুষদ)',
        anchorId: '18079381',
        type: 'hujur',
        options: {
          robeColor: '#e5ded0',
          scarfColor: '#246345',
          beardColor: '#453c35',
          skinColor: '#c4906f',
          scale: 0.88,
        },
        x: theologyAnchor.a.x,
        z: theologyAnchor.a.z,
        yaw: faceToward(theologyAnchor.a, theologyAnchor.b, 0),
        behavior: theologyAnchor.b && (theologyAnchor.b.x !== theologyAnchor.a.x || theologyAnchor.b.z !== theologyAnchor.a.z) ? 'patrol' : 'idle',
        waypointA: { x: theologyAnchor.a.x, z: theologyAnchor.a.z },
        waypointB: { x: theologyAnchor.b.x, z: theologyAnchor.b.z },
      },
      {
        id: 'main-gate-student-niqab',
        name: 'Student (প্রধান ফটক)',
        anchorId: '9027931168',
        type: 'niqab',
        options: {
          robeColor: '#1a1a1f',
          scarfColor: '#121216',
          skinColor: '#cca383',
          scale: 0.85,
        },
        x: gatePatrol.a.x,
        z: gatePatrol.a.z,
        yaw: faceToward(gatePatrol.a, gatePatrol.b, 2.1),
        behavior: 'patrol',
        waypointA: { x: gatePatrol.a.x, z: gatePatrol.a.z },
        waypointB: { x: gatePatrol.b.x, z: gatePatrol.b.z },
      },
      {
        id: 'library-scholar',
        name: 'Researcher (কেন্দ্রীয় গ্রন্থাগার)',
        anchorId: '532464097',
        type: 'hujur',
        options: {
          robeColor: '#ebe7da',
          scarfColor: '#8a2325',
          beardColor: '#201b17',
          scale: 0.86,
        },
        x: libraryPair.a.x,
        z: libraryPair.a.z,
        yaw: faceToward(libraryPair.a, libCompanion, -1.8),
        behavior: 'idle',
      },
      {
        id: 'library-student-niqab',
        name: 'Student (কেন্দ্রীয় গ্রন্থাগার)',
        anchorId: '532464097',
        type: 'niqab',
        options: {
          robeColor: '#202228',
          scarfColor: '#181a20',
          skinColor: '#d2aa8c',
          scale: 0.84,
        },
        x: libCompanion.x,
        z: libCompanion.z,
        yaw: faceToward(libCompanion, libraryPair.a, 1.3),
        behavior: 'idle',
      },
    ];

    for (const def of sideNpcDefs) {
      const model = def.type === 'niqab'
        ? createNiqabCharacter(def.options)
        : createHujurCharacter(def.options);

      const y = this.queries ? this.queries.groundHeight(def.x, def.z) : 0;
      model.position.set(def.x, y, def.z);
      model.rotation.y = def.yaw;

      this.group.add(model);
      this.characters.push({
        ...def,
        model,
        currentTarget: def.behavior === 'patrol' ? def.waypointB || null : null,
        walkSpeed: 0.95,
      });
    }
  }

  update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.time += dt;

    for (const char of this.characters) {
      if (char.behavior === 'patrol' && char.currentTarget) {
        const speed = moveCampusNPCTo(char.model, char.currentTarget, dt, char.walkSpeed);
        if (this.queries) {
          char.model.position.y = this.queries.groundHeight(char.model.position.x, char.model.position.z);
        }
        animateCharacterWalk(char.model, dt, speed);

        const dist = Math.hypot(char.model.position.x - char.currentTarget.x, char.model.position.z - char.currentTarget.z);
        if (dist < 0.25) {
          char.currentTarget = char.currentTarget === char.waypointB ? char.waypointA : char.waypointB;
        }
      } else {
        // Idle animation: subtle breathing and gentle head look
        animateCharacterWalk(char.model, dt, 0);
        const rig = char.model.userData?.campusRig;
        if (rig?.headPivot) {
          rig.headPivot.rotation.y = Math.sin(this.time * 0.8 + char.x) * 0.18;
          rig.headPivot.rotation.x = 0.02 + Math.sin(this.time * 1.4) * 0.015;
        }
      }
    }
  }

  dispose() {
    for (const char of this.characters) {
      disposeCampusCharacter(char.model);
    }
    this.characters.length = 0;
    this.group.clear();
  }
}
