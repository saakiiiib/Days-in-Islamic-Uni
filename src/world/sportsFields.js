import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { shapeFromPolygon } from './geometry.js';
import { ringBounds } from '../map/geometry.js';
import { tintGeometry } from './facades.js';
import { attachVolumetricFogAndHooks } from './shaders/parallaxRelief.js';

export const SPORTS_FIELD_IDS = Object.freeze({
  CRICKET: '532464907',
  FOOTBALL: '1317423245',
  BADMINTON: '1317423244',
});

const FIELD_UV_REGIONS = Object.freeze({
  cricket: [0.0, 0.50],
  football: [0.50, 0.85],
  badminton: [0.85, 1.0],
});

function prepPart(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  if (g.getAttribute('uv1')) g.deleteAttribute('uv1');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  tintGeometry(g, hex);
  return g;
}

function buildPlanarMappedField(polygon, u0, u1, elev = 0.019) {
  const b = ringBounds(polygon[0]);
  const geo = new THREE.ShapeGeometry(shapeFromPolygon(polygon), 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, elev, 0);
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  const spanX = Math.max(1e-3, b.maxX - b.minX);
  const spanZ = Math.max(1e-3, b.maxZ - b.minZ);
  for (let i = 0; i < pos.count; i++) {
    const tx = Math.max(0, Math.min(1, (pos.getX(i) - b.minX) / spanX));
    const tz = Math.max(0, Math.min(1, 1 - (pos.getZ(i) - b.minZ) / spanZ));
    uv[i * 2] = u0 + tx * (u1 - u0);
    uv[i * 2 + 1] = tz;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const non = geo.index ? geo.toNonIndexed() : geo;
  if (non !== geo) geo.dispose();
  if (!non.getAttribute('normal')) non.computeVertexNormals();
  return { geometry: non, bounds: b };
}

/**
 * Builds OSM-aligned IU Kushtia sports fields in EXACTLY 3 draw calls (zero colliders):
 * 1. `campus-sports-turf-and-lines` (1 shared atlas across Cricket, Football & Badminton)
 * 2. `campus-sports-fixtures` (goalposts, stumps/bails, sightscreens, corner flags, dugout benches, net posts)
 * 3. `campus-sports-nets-alpha` (alpha-cut diamond goal nets & badminton nets)
 */
export function buildSportsFields(mapData = {}, { textures = null, uniforms = null } = {}) {
  const group = new THREE.Group();
  group.name = 'campus-sports-fields';

  const turfParts = [];
  const fixtureParts = [];
  const netParts = [];
  const fieldCenters = [];
  const stats = { cricket: false, football: false, badminton: false };

  const pushNetQuad = (a, b, c, d, uMax = 4, vMax = 2) => {
    const pos = [...a, ...b, ...c, ...a, ...c, ...d];
    const uv = [0, 0, uMax, 0, uMax, vMax, 0, 0, uMax, vMax, 0, vMax];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    netParts.push(g);
  };

  for (const green of mapData.greens ?? []) {
    if (!/pitch|recreation_ground/.test(green.kind ?? '') || !green.polygons?.length) continue;
    const id = String(green.id ?? '');
    const poly = green.polygons[0];
    if (!poly?.[0]?.length) continue;

    if (id === SPORTS_FIELD_IDS.CRICKET || green.tags?.sport === 'cricket') {
      stats.cricket = true;
      const [u0, u1] = FIELD_UV_REGIONS.cricket;
      const { geometry, bounds } = buildPlanarMappedField(poly, u0, u1, 0.019);
      turfParts.push(geometry);
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      fieldCenters.push([cx, cz]);

      // Twin wooden wickets (3 stumps + 2 bails) at both ends of 22-yard (20.12 m) strip
      for (const sgn of [-1, 1]) {
        const wz = cz + sgn * 10.06;
        for (const ox of [-0.11, 0, 0.11]) {
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.022, 0.024, 0.72, 6).translate(cx + ox, 0.36, wz), 0xd8be8c));
        }
        fixtureParts.push(prepPart(new THREE.BoxGeometry(0.26, 0.03, 0.03).translate(cx, 0.735, wz), 0xc4a46a));
      }
      // Twin white rolling sightscreens outside boundary oval along N–S axis (inside OSM ring!)
      for (const sgn of [-1, 1]) {
        const sz = cz + sgn * 88.5;
        fixtureParts.push(prepPart(new THREE.BoxGeometry(5.6, 3.8, 0.24).translate(cx, 2.0, sz), 0xf4f4ee));
        fixtureParts.push(prepPart(new THREE.BoxGeometry(5.8, 0.22, 0.9).translate(cx, 0.11, sz), 0x4b555a));
        for (const sx of [-2.4, 2.4]) {
          fixtureParts.push(prepPart(new THREE.BoxGeometry(0.14, 3.9, 0.16).translate(cx + sx, 1.95, sz), 0x3b4448));
        }
      }
    } else if (id === SPORTS_FIELD_IDS.FOOTBALL || green.tags?.sport === 'soccer') {
      stats.football = true;
      const [u0, u1] = FIELD_UV_REGIONS.football;
      const { geometry, bounds } = buildPlanarMappedField(poly, u0, u1, 0.019);
      turfParts.push(geometry);
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      fieldCenters.push([cx, cz]);

      // Regulation 7.32m wide × 2.44m tall white steel goalposts at North & South goal lines (105m pitch length)
      const halfPitchZ = 52.5;
      const halfGoalW = 3.66;
      const goalH = 2.44;
      const goalD = 2.0;
      for (const sgn of [-1, 1]) {
        const gz = cz + sgn * halfPitchZ;
        const backZ = gz + sgn * goalD;
        // Front vertical posts & crossbar
        for (const side of [-1, 1]) {
          const px = cx + side * halfGoalW;
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.065, 0.065, goalH, 8).translate(px, goalH * 0.5, gz), 0xf6f7f5));
          // Rear angled net stanchion bars & ground frame
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.045, 0.045, goalH, 6).translate(px, goalH * 0.5, backZ), 0xd8dddc));
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.045, 0.045, goalD, 6).rotateX(Math.PI / 2).translate(px, 0.045, gz + sgn * goalD * 0.5), 0xd8dddc));
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.045, 0.045, goalD, 6).rotateX(Math.PI / 2).translate(px, goalH, gz + sgn * goalD * 0.5), 0xd8dddc));
        }
        fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.065, 0.065, halfGoalW * 2, 8).rotateZ(Math.PI / 2).translate(cx, goalH, gz), 0xf6f7f5));
        fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.045, 0.045, halfGoalW * 2, 6).rotateZ(Math.PI / 2).translate(cx, 0.045, backZ), 0xd8dddc));

        // Alpha-cut goal nets (back + top + sides)
        pushNetQuad([cx - halfGoalW, 0.05, backZ], [cx + halfGoalW, 0.05, backZ], [cx + halfGoalW, goalH, backZ], [cx - halfGoalW, goalH, backZ], 7, 2.5);
        pushNetQuad([cx - halfGoalW, goalH, gz], [cx + halfGoalW, goalH, gz], [cx + halfGoalW, goalH, backZ], [cx - halfGoalW, goalH, backZ], 7, 2);
        pushNetQuad([cx - halfGoalW, 0.05, gz], [cx - halfGoalW, 0.05, backZ], [cx - halfGoalW, goalH, backZ], [cx - halfGoalW, goalH, gz], 2, 2.5);
        pushNetQuad([cx + halfGoalW, 0.05, backZ], [cx + halfGoalW, 0.05, gz], [cx + halfGoalW, goalH, gz], [cx + halfGoalW, goalH, backZ], 2, 2.5);
      }
      // 4 corner flags on 64m × 105m field
      for (const sx of [-32, 32]) for (const sz of [-52.5, 52.5]) {
        fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6).translate(cx + sx, 0.75, cz + sz), 0xf5f5ef));
        fixtureParts.push(prepPart(new THREE.BoxGeometry(0.38, 0.24, 0.03).translate(cx + sx + 0.19, 1.38, cz + sz), 0xdc362e));
      }
      // 2 modest steel/wood team dugout benches inside West touchline runoff
      for (const bz of [-16, 16]) {
        const bx = cx - 35.2;
        fixtureParts.push(prepPart(new THREE.BoxGeometry(0.55, 0.10, 4.4).translate(bx, 0.48, cz + bz), 0x8d6f4e));
        for (const lz of [-1.8, 0, 1.8]) {
          fixtureParts.push(prepPart(new THREE.BoxGeometry(0.46, 0.46, 0.12).translate(bx, 0.23, cz + bz + lz), 0x455054));
        }
      }
    } else if (id === SPORTS_FIELD_IDS.BADMINTON || green.tags?.sport === 'badminton') {
      stats.badminton = true;
      const [u0, u1] = FIELD_UV_REGIONS.badminton;
      const { geometry, bounds } = buildPlanarMappedField(poly, u0, u1, 0.019);
      turfParts.push(geometry);
      const cx = (bounds.minX + bounds.maxX) * 0.5;
      const cz = (bounds.minZ + bounds.maxZ) * 0.5;
      fieldCenters.push([cx, cz]);

      // Twin badminton court net posts & alpha-cut nets (1.55 m tall, 6.1 m wide)
      for (const offsetZ of [-8.8, 8.8]) {
        const nz = cz + offsetZ;
        for (const side of [-3.05, 3.05]) {
          fixtureParts.push(prepPart(new THREE.CylinderGeometry(0.032, 0.032, 1.55, 6).translate(cx, 0.775, nz + side), 0x3b4448));
        }
        pushNetQuad([cx, 0.78, nz - 3.05], [cx, 0.78, nz + 3.05], [cx, 1.52, nz + 3.05], [cx, 1.52, nz - 3.05], 8, 1);
      }
    }
  }

  const ownedGeos = [];
  const ownedMats = [];
  const meshes = [];

  if (turfParts.length) {
    const turfGeo = mergeGeometries(turfParts, false);
    turfParts.forEach((p) => p.dispose());
    turfGeo.computeBoundingBox();
    turfGeo.computeBoundingSphere();
    const turfMat = new THREE.MeshStandardMaterial({
      color: textures?.sportsFieldAtlas ? 0xffffff : 0x4c6d39,
      map: textures?.sportsFieldAtlas ?? null,
      transparent: Boolean(textures?.sportsFieldAtlas),
      depthWrite: !textures?.sportsFieldAtlas,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.20,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    if (uniforms) {
      attachVolumetricFogAndHooks(turfMat, uniforms, { cacheKey: 'iu-sports-turf', macroGrass: true });
    }
    const turfMesh = new THREE.Mesh(turfGeo, turfMat);
    turfMesh.name = 'campus-sports-turf-and-lines';
    turfMesh.receiveShadow = true;
    turfMesh.castShadow = false;
    group.add(turfMesh);
    ownedGeos.push(turfGeo);
    ownedMats.push(turfMat);
    meshes.push(turfMesh);
  }

  if (fixtureParts.length) {
    const fixGeo = mergeGeometries(fixtureParts, false);
    fixtureParts.forEach((p) => p.dispose());
    fixGeo.computeBoundingBox();
    fixGeo.computeBoundingSphere();
    const fixMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.65,
      metalness: 0.18,
    });
    if (uniforms) {
      attachVolumetricFogAndHooks(fixMat, uniforms, { cacheKey: 'iu-solid-weathered', groundAO: true });
    }
    const fixMesh = new THREE.Mesh(fixGeo, fixMat);
    fixMesh.name = 'campus-sports-fixtures';
    fixMesh.castShadow = true;
    fixMesh.receiveShadow = true;
    group.add(fixMesh);
    ownedGeos.push(fixGeo);
    ownedMats.push(fixMat);
    meshes.push(fixMesh);
  }

  if (netParts.length) {
    const netGeo = mergeGeometries(netParts, false);
    netParts.forEach((p) => p.dispose());
    netGeo.computeBoundingBox();
    netGeo.computeBoundingSphere();
    const netMat = new THREE.MeshStandardMaterial({
      color: 0xf4f6f2,
      map: textures?.goalNet ?? null,
      alphaTest: textures?.goalNet ? 0.35 : 0.0,
      transparent: !textures?.goalNet,
      opacity: textures?.goalNet ? 1.0 : 0.32,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
    const netMesh = new THREE.Mesh(netGeo, netMat);
    netMesh.name = 'campus-sports-nets-alpha';
    netMesh.castShadow = false;
    netMesh.receiveShadow = false;
    group.add(netMesh);
    ownedGeos.push(netGeo);
    ownedMats.push(netMat);
    meshes.push(netMesh);
  }

  let disposed = false;
  return {
    group,
    meshes,
    fieldCenters,
    diagnostics: {
      ...stats,
      drawCalls: meshes.length,
      collisionObjects: 0,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const g of ownedGeos) g.dispose?.();
      for (const m of ownedMats) m.dispose?.();
      group.removeFromParent();
      group.clear();
    },
  };
}
