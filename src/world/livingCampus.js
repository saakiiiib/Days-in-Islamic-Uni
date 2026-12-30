import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInMultiPolygon, pointToSegmentDistance } from '../map/geometry.js';
import { tintGeometry } from './facades.js';
import { MAIN_GATE_CONFIG } from './mainGate.js';
import { MONUMENT_PLACEMENTS } from './landmarks/monumentsPlaza.js';
import { buildMarigoldClusterGeometry, buildGrassTuftGeometry } from './foliageCards.js';
import { attachFoliageShader } from './shaders/foliageShader.js';

const MURAL_EXCLUSIONS = Object.freeze([
  { x: 259.70, z: -59.81, r: 14 }, // Mural Center
  { x: 271.50, z: -66.80, r: 8 },  // Tool Table
  { x: 272.20, z: -49.60, r: 10 }, // Excavator start
  { x: 271.00, z: -45.00, r: 9 },  // Red Bus bay
]);

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildBicycleGeometry() {
  const parts = [];
  const push = (g, hex) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    if (n.getAttribute('uv')) n.deleteAttribute('uv');
    tintGeometry(n, hex);
    parts.push(n);
  };
  const wheel = (z) => {
    push(new THREE.TorusGeometry(0.32, 0.026, 6, 14).rotateY(Math.PI / 2).translate(0, 0.34, z), 0x1d2024);
    push(new THREE.TorusGeometry(0.28, 0.014, 5, 12).rotateY(Math.PI / 2).translate(0, 0.34, z), 0xcfd5da);
    push(new THREE.CylinderGeometry(0.025, 0.025, 0.08, 6).rotateZ(Math.PI / 2).translate(0, 0.34, z), 0x7b828a);
  };
  wheel(-0.52);
  wheel(0.52);
  // Frame tubes
  const tube = (r, len, rx, y, z, hex = 0xffffff) => push(new THREE.CylinderGeometry(r, r, len, 6).rotateX(rx).translate(0, y, z), hex);
  tube(0.019, 0.62, -0.18, 0.63, -0.10, 0xffffff); // Seat tube
  tube(0.018, 0.58, Math.PI / 2, 0.78, 0.14, 0xffffff); // Top tube
  tube(0.020, 0.68, 0.85, 0.56, 0.16, 0xffffff); // Down tube
  tube(0.017, 0.66, -0.26, 0.68, 0.43, 0xffffff); // Fork
  // Handlebar & saddle
  push(new THREE.CylinderGeometry(0.015, 0.015, 0.48, 6).rotateZ(Math.PI / 2).translate(0, 0.96, 0.37), 0x262a30);
  push(new THREE.BoxGeometry(0.14, 0.055, 0.24).translate(0, 0.90, -0.19), 0x22201e);
  // Kickstand
  push(new THREE.CylinderGeometry(0.01, 0.01, 0.34, 4).rotateZ(0.32).translate(0.09, 0.17, -0.05), 0x44494e);

  const merged = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

function buildSittingStudentParts() {
  const bodyParts = [];
  const push = (arr, g, hex) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    if (n.getAttribute('uv')) n.deleteAttribute('uv');
    tintGeometry(n, hex);
    arr.push(n);
  };
  // Seated Bangladeshi student torso + bent thighs + folded shins (tinted via instanceColor per shirt!)
  push(bodyParts, new THREE.BoxGeometry(0.38, 0.50, 0.22).translate(0, 0.42, -0.04), 0xffffff);
  push(bodyParts, new THREE.BoxGeometry(0.16, 0.14, 0.42).translate(-0.11, 0.16, 0.16), 0x2c3648);
  push(bodyParts, new THREE.BoxGeometry(0.16, 0.14, 0.42).translate(0.11, 0.16, 0.16), 0x2c3648);
  push(bodyParts, new THREE.BoxGeometry(0.10, 0.38, 0.11).rotateX(-0.35).translate(-0.24, 0.42, 0.06), 0xffffff);
  push(bodyParts, new THREE.BoxGeometry(0.10, 0.38, 0.11).rotateX(-0.35).translate(0.24, 0.42, 0.06), 0xffffff);
  // Subtle backpack leaning behind
  push(bodyParts, new THREE.BoxGeometry(0.28, 0.32, 0.13).translate(0, 0.40, -0.20), 0x3b424c);

  const headParts = [];
  push(headParts, new THREE.SphereGeometry(0.115, 8, 6).translate(0, 0.80, -0.01), 0xab744d);
  push(headParts, new THREE.SphereGeometry(0.122, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52).translate(0, 0.81, -0.02), 0x1a1512);

  const bodyGeo = mergeGeometries(bodyParts, false);
  const headGeo = mergeGeometries(headParts, false);
  bodyParts.forEach(p => p.dispose());
  headParts.forEach(p => p.dispose());
  bodyGeo.computeVertexNormals();
  headGeo.computeVertexNormals();
  return { bodyGeo, headGeo };
}

function createIUSignTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext?.('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 192);
  ctx.fillStyle = '#0c3f33';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#eab859';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 176);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 124px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IU', 256, 86);
  ctx.fillStyle = '#ffe1a0';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('ISLAMIC UNIVERSITY · কুষ্টিয়া', 256, 152);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Checks whether a candidate `(x, z)` sits safely outside roads, buildings,
 * water, Main Gate archway, monuments, and the mural/excavator corridor.
 */
function isClearSpot(x, z, mapData, { allowOnGrass = true, minBuildingDist = 2.0, minRoadDist = 2.2 } = {}) {
  if (mapData?.campus?.polygons && !pointInMultiPolygon([x, z], mapData.campus.polygons)) return false;
  if (Math.hypot(x - MAIN_GATE_CONFIG.position.x, z - MAIN_GATE_CONFIG.position.z) < 16) return false;
  for (const ex of MURAL_EXCLUSIONS) {
    if (Math.hypot(x - ex.x, z - ex.z) < ex.r) return false;
  }
  for (const m of MONUMENT_PLACEMENTS) {
    if (Math.hypot(x - m.x, z - m.z) < (m.clearRadius ?? 10) + 1.5) return false;
  }
  for (const b of mapData?.buildings ?? []) {
    if (pointInMultiPolygon([x, z], b.polygons ?? [])) return false;
    if (minBuildingDist > 0) {
      for (const poly of b.polygons ?? []) {
        const ring = poly[0];
        if (!ring) continue;
        for (let i = 1; i < ring.length; i++) {
          if (pointToSegmentDistance([x, z], ring[i - 1], ring[i]) < minBuildingDist) return false;
        }
      }
    }
  }
  for (const w of mapData?.water ?? []) {
    if (pointInMultiPolygon([x, z], w.polygons ?? [])) return false;
  }
  for (const r of mapData?.roads ?? []) {
    if (pointInMultiPolygon([x, z], r.polygons ?? [])) return false;
    if (minRoadDist > 0) {
      for (const path of r.paths ?? []) {
        for (let i = 1; i < path.length; i++) {
          if (pointToSegmentDistance([x, z], path[i - 1], path[i]) < (r.width ?? 4) * 0.5 + minRoadDist) return false;
        }
      }
    }
  }
  return allowOnGrass;
}

/**
 * Builds the DIU-inspired Living Campus kit:
 * - Instanced parked commuter bicycles (1 draw call)
 * - Instanced sitting/chatting students in Bangladeshi attire (2 draw calls)
 * - Glowing 3D "IU" campus lawn monument sign (2 draw calls — Recommended Default 6A)
 * - Alpha-cut marigold borders lining IU Lake & garden curbs (1 draw call)
 * - Alpha-cut grass tufts scattered around lawns (1 draw call, distance-culled > 80 m)
 * - Soft contact blob shadow batch for grounding static bikes/students (1 draw call)
 */
export function buildLivingCampus(mapData = {}, { textures = null, uniforms = null, preset = {} } = {}) {
  const group = new THREE.Group();
  group.name = 'living-campus-polish';
  const rng = makeRng(20261227);
  const ownedGeos = [];
  const ownedMats = [];
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // ---- 1. Parked Bicycles (InstancedMesh, 1 draw call) ----
  const bikeCap = Math.max(0, preset.bicycleCount ?? 24);
  const bikeAnchors = [];
  const bikeClusters = [
    [MAIN_GATE_CONFIG.position.x - 18, MAIN_GATE_CONFIG.position.z - 16, 4],
    [-40, -172, 6],   // Central Library
    [172, -124, 5],   // Administration Building
    [104, 88, 5],     // Auditorium / TSCC
    [306, 26, 4],     // Shahid Minar edge
    [-125, -48, 4],   // Central Mosque approach
  ];
  for (const [cx, cz, n] of bikeClusters) {
    for (let i = 0; i < n && bikeAnchors.length < bikeCap; i++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const bx = cx + (rng() - 0.5) * 14;
        const bz = cz + (rng() - 0.5) * 14;
        if (isClearSpot(bx, bz, mapData, { minBuildingDist: 1.4, minRoadDist: 1.0 })) {
          bikeAnchors.push({ x: bx, z: bz, yaw: rng() * Math.PI * 2 });
          break;
        }
      }
    }
  }
  const bikeColors = [0xc22b2b, 0x1e5c8f, 0x1e6b45, 0x262b30, 0x7a3b69, 0xb8762a, 0x2d6d73];
  let bikeMesh = null;
  if (bikeAnchors.length) {
    const bikeGeo = buildBicycleGeometry();
    const bikeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.42, metalness: 0.55 });
    bikeMesh = new THREE.InstancedMesh(bikeGeo, bikeMat, bikeAnchors.length);
    bikeMesh.name = 'campus-parked-bicycles';
    bikeMesh.castShadow = false; // Grounded via soft contact blob shadows in campus-contact-shadows.
    bikeMesh.receiveShadow = true;
    bikeAnchors.forEach((b, i) => {
      dummy.position.set(b.x, 0, b.z);
      dummy.rotation.set(0, b.yaw, 0.08);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bikeMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(bikeColors[i % bikeColors.length]);
      bikeMesh.setColorAt(i, color);
    });
    bikeMesh.instanceMatrix.needsUpdate = true;
    bikeMesh.instanceColor.needsUpdate = true;
    bikeMesh.computeBoundingSphere();
    group.add(bikeMesh);
    ownedGeos.push(bikeGeo);
    ownedMats.push(bikeMat);
  }

  // ---- 2. Sitting / Chatting Students on Lawns (2 draw calls, zero Rapier/AI cost!) ----
  const sitCap = Math.max(0, preset.sittingStudentCount ?? 32);
  const sitPositions = [];
  const socialSpots = [
    [292, -32], [295, -80], [202, -55], [160, -68], [22, 220], [-20, 240],
    [-120, -35], [-330, -210], [88, 122], [295, 22], [-30, -172],
  ];
  for (const [cx, cz] of socialSpots) {
    if (sitPositions.length >= sitCap) break;
    const groupSize = 2 + Math.floor(rng() * 3);
    const centerX = cx + (rng() - 0.5) * 10;
    const centerZ = cz + (rng() - 0.5) * 10;
    if (!isClearSpot(centerX, centerZ, mapData, { minBuildingDist: 2.5, minRoadDist: 2.6 })) continue;
    for (let k = 0; k < groupSize && sitPositions.length < sitCap; k++) {
      const a = (k / groupSize) * Math.PI * 2 + rng() * 0.6;
      const r = 0.85 + rng() * 0.55;
      const sx = centerX + Math.cos(a) * r;
      const sz = centerZ + Math.sin(a) * r;
      if (isClearSpot(sx, sz, mapData, { minBuildingDist: 2.0, minRoadDist: 2.2 })) {
        sitPositions.push({ x: sx, z: sz, yaw: Math.atan2(centerX - sx, centerZ - sz) });
      }
    }
  }
  const shirtPalette = [0x3b7ea1, 0xd4554a, 0x2e856e, 0xe8b946, 0x8f4e7e, 0xe6e0d2, 0x465d85, 0xc9703c, 0x568049, 0x1e2028];
  let sitBodyMesh = null;
  let sitHeadMesh = null;
  if (sitPositions.length) {
    const { bodyGeo, headGeo } = buildSittingStudentParts();
    const sitMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88 });
    sitBodyMesh = new THREE.InstancedMesh(bodyGeo, sitMat, sitPositions.length);
    sitHeadMesh = new THREE.InstancedMesh(headGeo, sitMat, sitPositions.length);
    sitBodyMesh.name = 'campus-sitting-students-body';
    sitHeadMesh.name = 'campus-sitting-students-head';
    sitBodyMesh.castShadow = sitHeadMesh.castShadow = false; // Grounded via soft contact blob shadows.
    sitBodyMesh.receiveShadow = sitHeadMesh.receiveShadow = true;
    sitPositions.forEach((s, i) => {
      dummy.position.set(s.x, 0, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.setScalar(0.95 + (i % 3) * 0.04);
      dummy.updateMatrix();
      sitBodyMesh.setMatrixAt(i, dummy.matrix);
      sitHeadMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(shirtPalette[i % shirtPalette.length]);
      sitBodyMesh.setColorAt(i, color);
      color.setRGB(0.95 + (i % 2) * 0.05, 0.92 + (i % 3) * 0.03, 0.9);
      sitHeadMesh.setColorAt(i, color);
    });
    sitBodyMesh.instanceMatrix.needsUpdate = sitHeadMesh.instanceMatrix.needsUpdate = true;
    sitBodyMesh.instanceColor.needsUpdate = sitHeadMesh.instanceColor.needsUpdate = true;
    sitBodyMesh.computeBoundingSphere();
    sitHeadMesh.computeBoundingSphere();
    group.add(sitBodyMesh, sitHeadMesh);
    ownedGeos.push(bodyGeo, headGeo);
    ownedMats.push(sitMat);
  }

  // ---- 3. Glowing 3D "IU" Campus Landmark Sign (Recommended Default 6A) ----
  const signGroup = new THREE.Group();
  signGroup.name = 'campus-glowing-iu-sign';
  const signCandidates = [
    [286.0, -41.5], [283.0, -82.0], [292.0, -34.0], [244.0, -42.0], [238.0, -76.0],
  ];
  let signPos = { x: 286.0, z: -41.5 };
  for (const [cx, cz] of signCandidates) {
    if (isClearSpot(cx, cz, mapData, { minBuildingDist: 2.0, minRoadDist: 1.5 })) {
      signPos = { x: cx, z: cz };
      break;
    }
  }
  const plinthGeo = new THREE.BoxGeometry(5.6, 0.72, 1.15).translate(0, 0.36, 0);
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x8d4939, roughness: 0.86 });
  const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
  plinthMesh.castShadow = plinthMesh.receiveShadow = true;
  signGroup.add(plinthMesh);

  const panelGeo = new THREE.BoxGeometry(5.0, 1.9, 0.42).translate(0, 1.67, 0);
  const signTex = createIUSignTexture();
  const signMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: signTex,
    emissive: 0xfff0c8,
    emissiveMap: signTex,
    emissiveIntensity: 0.25,
    roughness: 0.28,
    metalness: 0.08,
  });
  const panelMesh = new THREE.Mesh(panelGeo, signMat);
  panelMesh.castShadow = true;
  signGroup.add(panelMesh);
  signGroup.position.set(signPos.x, 0, signPos.z);
  signGroup.rotation.y = Math.atan2(MAIN_GATE_CONFIG.position.x - signPos.x, MAIN_GATE_CONFIG.position.z - signPos.z);
  group.add(signGroup);
  ownedGeos.push(plinthGeo, panelGeo);
  ownedMats.push(plinthMat, signMat);
  if (signTex) ownedMats.push({ dispose: () => signTex.dispose() });

  // ---- 4. Marigold Borders along IU Lake (`lake-01.jpg`) + Grass Tufts (2 draw calls) ----
  const marigoldCap = Math.max(0, preset.marigoldCount ?? 150);
  const marigoldSpots = [];
  for (const w of mapData?.water ?? []) {
    if (marigoldSpots.length >= marigoldCap) break;
    const isLake = /lake/i.test(w.name ?? '') || String(w.id) === '1317423265';
    const ring = w.polygons?.[0]?.[0];
    if (!ring || ring.length < 4) continue;
    const stepM = isLake ? 1.8 : 4.2;
    for (let i = 1; i < ring.length && marigoldSpots.length < marigoldCap; i++) {
      const a = ring[i - 1], b = ring[i];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1.5) continue;
      const nx = dz / len, nz = -dx / len;
      for (let d = 0.6; d < len && marigoldSpots.length < marigoldCap; d += stepM) {
        for (const side of [1, -1]) {
          const px = a[0] + (dx / len) * d + nx * side * 1.45;
          const pz = a[1] + (dz / len) * d + nz * side * 1.45;
          if (!pointInMultiPolygon([px, pz], w.polygons)) {
            marigoldSpots.push({ x: px, z: pz, yaw: rng() * Math.PI * 2, s: 0.85 + rng() * 0.45 });
            break;
          }
        }
      }
    }
  }
  let marigoldMesh = null;
  if (marigoldSpots.length && textures?.accentFloraAtlas) {
    const mGeo = buildMarigoldClusterGeometry();
    const mMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.accentFloraAtlas,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.78,
      vertexColors: true,
    });
    attachFoliageShader(mMat, uniforms, { cacheKey: 'iu-marigolds', sssEnabled: Boolean(preset.sssEnabled), windSway: Boolean(preset.windSway) });
    marigoldMesh = new THREE.InstancedMesh(mGeo, mMat, marigoldSpots.length);
    marigoldMesh.name = 'campus-marigold-borders';
    marigoldMesh.receiveShadow = true;
    marigoldSpots.forEach((p, i) => {
      dummy.position.set(p.x, 0.015, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      marigoldMesh.setMatrixAt(i, dummy.matrix);
    });
    marigoldMesh.instanceMatrix.needsUpdate = true;
    marigoldMesh.computeBoundingSphere();
    group.add(marigoldMesh);
    ownedGeos.push(mGeo);
    ownedMats.push(mMat);
  }

  const grassCap = Math.max(0, preset.grassTuftCount ?? 220);
  const grassSpots = [];
  const lawnAnchors = [
    [MAIN_GATE_CONFIG.position.x - 24, MAIN_GATE_CONFIG.position.z - 22, 26],
    [MAIN_GATE_CONFIG.position.x - 24, MAIN_GATE_CONFIG.position.z + 24, 24],
    [298, 38, 22],
    [160, -60, 28],
    [-335, -218, 26],
    [-145, -45, 24],
  ];
  for (const [cx, cz, rad] of lawnAnchors) {
    for (let i = 0; i < Math.ceil(grassCap / lawnAnchors.length) && grassSpots.length < grassCap; i++) {
      const gx = cx + (rng() - 0.5) * rad * 2;
      const gz = cz + (rng() - 0.5) * rad * 2;
      if (isClearSpot(gx, gz, mapData, { minBuildingDist: 0.8, minRoadDist: 0.6 })) {
        grassSpots.push({ x: gx, z: gz, yaw: rng() * Math.PI * 2, s: 0.72 + rng() * 0.55 });
      }
    }
  }
  let grassMesh = null;
  if (grassSpots.length && textures?.accentFloraAtlas) {
    const gGeo = buildGrassTuftGeometry();
    const gMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.accentFloraAtlas,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
      roughness: 0.90,
      vertexColors: true,
    });
    attachFoliageShader(gMat, uniforms, { cacheKey: 'iu-grasstufts', sssEnabled: Boolean(preset.sssEnabled), windSway: Boolean(preset.windSway) });
    grassMesh = new THREE.InstancedMesh(gGeo, gMat, grassSpots.length);
    grassMesh.name = 'campus-grass-tufts';
    grassMesh.receiveShadow = true;
    grassSpots.forEach((p, i) => {
      dummy.position.set(p.x, 0.0, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(i, dummy.matrix);
    });
    grassMesh.instanceMatrix.needsUpdate = true;
    grassMesh.computeBoundingSphere();
    group.add(grassMesh);
    ownedGeos.push(gGeo);
    ownedMats.push(gMat);
  }

  // ---- 5. Static + Dynamic Soft Contact Blob Shadows (1 draw call) ----
  const maxDynamicBlobs = 64;
  const staticBlobPoints = [
    ...bikeAnchors.map(b => ({ x: b.x, z: b.z, sx: 0.95, sz: 1.55, yaw: b.yaw })),
    ...sitPositions.map(s => ({ x: s.x, z: s.z, sx: 0.92, sz: 0.92, yaw: 0 })),
  ];
  const totalBlobs = staticBlobPoints.length + maxDynamicBlobs;
  let blobMesh = null;
  if (totalBlobs > 0 && textures?.blobShadow) {
    const bGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const bMat = new THREE.MeshBasicMaterial({
      map: textures.blobShadow,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    blobMesh = new THREE.InstancedMesh(bGeo, bMat, totalBlobs);
    blobMesh.name = 'campus-contact-shadows';
    blobMesh.renderOrder = 2;
    blobMesh.frustumCulled = false;
    staticBlobPoints.forEach((p, i) => {
      dummy.position.set(p.x, 0.022, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(p.sx, 1, p.sz);
      dummy.updateMatrix();
      blobMesh.setMatrixAt(i, dummy.matrix);
    });
    blobMesh.count = staticBlobPoints.length;
    blobMesh.instanceMatrix.needsUpdate = true;
    group.add(blobMesh);
    ownedGeos.push(bGeo);
    ownedMats.push(bMat);
  }

  function applyTimeOfDay(config = {}, lightsOn = true) {
    const boost = lightsOn ? (config.emissiveBoost ?? 0) : 0;
    signMat.emissiveIntensity = config.timeOfDay === 'night'
      ? boost * 1.95
      : (config.timeOfDay === 'bluehour' || config.timeOfDay === 'dusk')
        ? boost * 1.65
        : 0.14 + boost * 0.55;
  }

  function update(viewerPos, { playerPos = null, agents = [] } = {}) {
    if (viewerPos) {
      if (grassMesh) {
        grassMesh.visible = grassSpots.some(p => Math.hypot(p.x - viewerPos.x, p.z - viewerPos.z) < 95);
      }
      if (marigoldMesh) {
        marigoldMesh.visible = marigoldSpots.some(p => Math.hypot(p.x - viewerPos.x, p.z - viewerPos.z) < 165);
      }
      if (bikeMesh) {
        bikeMesh.visible = bikeAnchors.some(p => Math.hypot(p.x - viewerPos.x, p.z - viewerPos.z) < 160);
      }
      if (sitBodyMesh && sitHeadMesh) {
        const showSit = sitPositions.some(p => Math.hypot(p.x - viewerPos.x, p.z - viewerPos.z) < 140);
        sitBodyMesh.visible = showSit;
        sitHeadMesh.visible = showSit;
      }
    }
    if (blobMesh) {
      let idx = staticBlobPoints.length;
      if (playerPos && idx < totalBlobs) {
        dummy.position.set(playerPos.x, Math.max(0.025, (playerPos.y ?? 0) + 0.025), playerPos.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.95, 1, 0.95);
        dummy.updateMatrix();
        blobMesh.setMatrixAt(idx++, dummy.matrix);
      }
      for (const a of agents) {
        if (idx >= totalBlobs) break;
        if (!a?.position) continue;
        if (viewerPos && Math.hypot(a.position.x - viewerPos.x, a.position.z - viewerPos.z) > 85) continue;
        dummy.position.set(a.position.x, 0.025, a.position.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.85, 1, 0.85);
        dummy.updateMatrix();
        blobMesh.setMatrixAt(idx++, dummy.matrix);
      }
      blobMesh.count = idx;
      blobMesh.instanceMatrix.needsUpdate = true;
    }
  }

  let disposed = false;
  return {
    group,
    diagnostics: {
      bicycles: bikeAnchors.length,
      sittingStudents: sitPositions.length,
      marigolds: marigoldSpots.length,
      grassTufts: grassSpots.length,
      drawCalls: [bikeMesh, sitBodyMesh, sitHeadMesh, plinthMesh, panelMesh, marigoldMesh, grassMesh, blobMesh].filter(Boolean).length,
    },
    applyTimeOfDay,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const m of [bikeMesh, sitBodyMesh, sitHeadMesh, marigoldMesh, grassMesh, blobMesh]) m?.dispose?.();
      for (const g of ownedGeos) g.dispose?.();
      for (const m of ownedMats) m.dispose?.();
      group.removeFromParent();
      group.clear();
    },
  };
}
