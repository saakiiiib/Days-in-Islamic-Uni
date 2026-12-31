import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createShellGeometry, createSidePanel, createCrossPane, createRoadWheel } from '../vehicle/bodyShell.js';

function createVertexColorBuilder() {
  const positions = [];
  const normals = [];
  const colors = [];
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const posVec = new THREE.Vector3();
  const normVec = new THREE.Vector3();
  const rotEuler = new THREE.Euler();
  const rotQuat = new THREE.Quaternion();
  const transVec = new THREE.Vector3();
  const scaleVec = new THREE.Vector3();
  const color = new THREE.Color();

  return {
    add(geometry, hex, position = [0, 0, 0], rotation = [0, 0, 0], scale = [1, 1, 1]) {
      const source = geometry.index ? geometry.toNonIndexed() : geometry;
      transVec.set(position[0], position[1], position[2]);
      rotEuler.set(rotation[0], rotation[1], rotation[2]);
      rotQuat.setFromEuler(rotEuler);
      scaleVec.set(scale[0], scale[1], scale[2]);
      matrix.compose(transVec, rotQuat, scaleVec);
      normalMatrix.getNormalMatrix(matrix);
      color.setHex(hex);

      const pAttr = source.getAttribute('position');
      const nAttr = source.getAttribute('normal');
      for (let i = 0; i < pAttr.count; i++) {
        posVec.fromBufferAttribute(pAttr, i).applyMatrix4(matrix);
        normVec.fromBufferAttribute(nAttr, i).applyMatrix3(normalMatrix).normalize();
        positions.push(posVec.x, posVec.y, posVec.z);
        normals.push(normVec.x, normVec.y, normVec.z);
        colors.push(color.r, color.g, color.b);
      }
      if (source !== geometry) source.dispose();
    },
    rod(cylinderGeo, hex, a, b, radius) {
      const start = new THREE.Vector3(a[0], a[1], a[2]);
      const end = new THREE.Vector3(b[0], b[1], b[2]);
      const dir = end.clone().sub(start);
      const len = dir.length();
      if (len < 1e-4) return;
      const mid = start.add(end).multiplyScalar(0.5);
      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        dir.normalize()
      );
      const euler = new THREE.Euler().setFromQuaternion(quat);
      this.add(cylinderGeo, hex, [mid.x, mid.y, mid.z], [euler.x, euler.y, euler.z], [radius, len, radius]);
    },
    toGeometry() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    },
  };
}

function addHumanFigure(builder, boxGeo, cylGeo, sphereGeo, {
  seatPos,
  facingYaw = 0,
  skinHex = 0xa97654,
  shirtHex = 0x9bb8d4,
  pantsHex = 0x26354a,
  hairHex = 0x1a1715,
  hijabHex = null,
  gamchaHex = null,
  stripedPolo = false,
  sideSaddle = false,
  reachTarget = null,
}) {
  const cos = Math.cos(facingYaw);
  const sin = Math.sin(facingYaw);
  const toWorld = (lx, ly, lz) => [
    seatPos[0] + lx * cos + lz * sin,
    seatPos[1] + ly,
    seatPos[2] - lx * sin + lz * cos,
  ];
  const rotY = (rx = 0, ry = 0, rz = 0) => [rx, facingYaw + ry, rz];

  // Pelvis / hips
  builder.add(boxGeo, pantsHex, toWorld(0, 0.08, 0), rotY(), [0.30, 0.14, 0.24]);

  // Torso (with optional horizontal polo stripes)
  if (stripedPolo) {
    builder.add(boxGeo, 0x1e354f, toWorld(0, 0.23, 0), rotY(), [0.31, 0.11, 0.20]);
    builder.add(boxGeo, 0xba312b, toWorld(0, 0.34, 0), rotY(), [0.32, 0.11, 0.205]);
    builder.add(boxGeo, 0x1e354f, toWorld(0, 0.44, 0), rotY(), [0.32, 0.09, 0.20]);
  } else {
    builder.add(boxGeo, shirtHex, toWorld(0, 0.33, 0), rotY(), [0.31, 0.36, 0.20]);
  }

  // Gamcha draped over shoulders (van puller)
  if (gamchaHex) {
    for (const sx of [-0.11, 0.11]) {
      builder.add(boxGeo, gamchaHex, toWorld(sx, 0.38, -0.02), rotY(0.08), [0.075, 0.28, 0.23]);
      builder.add(boxGeo, 0xc9352b, toWorld(sx, 0.29, -0.09), rotY(), [0.07, 0.12, 0.05]);
    }
    builder.add(boxGeo, gamchaHex, toWorld(0, 0.50, 0.05), rotY(), [0.28, 0.06, 0.12]);
  }

  // Head & hair / hijab
  builder.add(sphereGeo, skinHex, toWorld(0, 0.63, -0.01), rotY(), [0.105, 0.12, 0.11]);
  if (hijabHex) {
    builder.add(sphereGeo, hijabHex, toWorld(0, 0.64, 0.01), rotY(), [0.122, 0.132, 0.126]);
    builder.add(boxGeo, hijabHex, toWorld(0, 0.50, 0.03), rotY(), [0.26, 0.16, 0.18]);
  } else {
    builder.add(sphereGeo, hairHex, toWorld(0, 0.68, 0.02), rotY(), [0.106, 0.08, 0.11]);
  }

  // Seated legs & feet
  if (sideSaddle) {
    // Hanging legs forward along local -Z from edge of flatbed
    for (const lx of [-0.09, 0.09]) {
      builder.rod(cylGeo, pantsHex, toWorld(lx, 0.07, -0.06), toWorld(lx, 0.05, -0.32), 0.052);
      builder.rod(cylGeo, pantsHex, toWorld(lx, 0.05, -0.32), toWorld(lx, -0.32, -0.36), 0.044);
      builder.add(boxGeo, 0x3b281c, toWorld(lx, -0.35, -0.40), rotY(), [0.085, 0.04, 0.16]);
    }
  } else {
    for (const lx of [-0.09, 0.09]) {
      builder.rod(cylGeo, pantsHex, toWorld(lx, 0.06, -0.05), toWorld(lx, 0.02, -0.30), 0.054);
      builder.rod(cylGeo, pantsHex, toWorld(lx, 0.02, -0.30), toWorld(lx, -0.30, -0.33), 0.046);
      builder.add(boxGeo, 0x262626, toWorld(lx, -0.33, -0.37), rotY(), [0.085, 0.045, 0.16]);
    }
  }

  // Arms
  for (const lx of [-0.18, 0.18]) {
    const shoulder = toWorld(lx, 0.44, 0);
    const hand = reachTarget
      ? toWorld(lx * 0.85, reachTarget[1], reachTarget[2])
      : toWorld(lx * 0.9, 0.18, -0.22);
    builder.rod(cylGeo, stripedPolo ? 0xba312b : shirtHex, shoulder, hand, 0.04);
    builder.add(sphereGeo, skinHex, hand, [0, 0, 0], [0.04, 0.04, 0.04]);
  }
}

/**
 * 5-View Turnaround-matched Electric Campus Shuttle (`electric-shuttle-car__turnaround-sheet__01`).
 * Glossy white molded fiberglass body, black lower grille, dual round headlights,
 * panoramic curved windshield, 3 tan bench rows with red side straps, canopy struts,
 * alloy wheels, triple-pod taillights, seated driver + university student riders.
 */
export function createElectricCampusShuttleProp({ liveryTex = null, name = 'electric-campus-shuttle' } = {}) {
  const group = new THREE.Group();
  group.name = name;

  const ownedGeometries = [];
  const ownedMaterials = [];

  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
  const sphere = new THREE.SphereGeometry(1, 10, 8);
  const wheelTire = new THREE.TorusGeometry(0.24, 0.065, 8, 20);
  const wheelRim = new THREE.CylinderGeometry(0.18, 0.18, 0.12, 12);

  const b = createVertexColorBuilder();
  const WHITE = 0xf4f5f7;
  const TRIM_SILVER = 0xc9d0d8;
  const BLACK = 0x16191e;
  const DARK_RUBBER = 0x202328;
  const TAN = 0xc79f72;
  const TAN_DARK = 0xab8257;
  const STRAP_RED = 0xb8242e;
  const HEADLIGHT = 0xfef5d4;
  const AMBER = 0xf3921f;
  const RED_LIGHT = 0xd92626;

  // Dimensions: W = 1.54m, L = 3.52m (-1.76 front to +1.76 rear), H = 2.12m
  // 1. Lower floor deck & glossy white fiberglass body skirt
  b.add(box, WHITE, [0, 0.34, 0.04], [0, 0, 0], [1.48, 0.16, 3.22]);
  // Molded white nose cone & upper brow above grille
  b.add(box, WHITE, [0, 0.44, -1.56], [-0.14, 0, 0], [1.44, 0.46, 0.36]);
  b.add(box, WHITE, [0, 0.72, -1.48], [-0.28, 0, 0], [1.40, 0.24, 0.28]);
  // Rear fiberglass bumper & tail skirt
  b.add(box, WHITE, [0, 0.44, 1.62], [0, 0, 0], [1.48, 0.32, 0.26]);

  // Curved black front grille insert + horizontal chrome trim
  b.add(box, BLACK, [0, 0.67, -1.66], [-0.20, 0, 0], [1.08, 0.26, 0.12]);
  b.add(box, TRIM_SILVER, [0, 0.78, -1.65], [-0.20, 0, 0], [1.14, 0.03, 0.13]);

  // Dual round headlight pods (amber outboard turn + bright inner beam)
  for (const sx of [-1, 1]) {
    b.add(cyl, TRIM_SILVER, [sx * 0.56, 0.55, -1.72], [Math.PI / 2, 0, 0], [0.068, 0.04, 0.068]);
    b.add(cyl, HEADLIGHT, [sx * 0.53, 0.55, -1.73], [Math.PI / 2, 0, 0], [0.048, 0.045, 0.048]);
    b.add(cyl, AMBER, [sx * 0.63, 0.53, -1.71], [Math.PI / 2, 0, 0], [0.036, 0.045, 0.036]);
    // Rear triple-pod taillight clusters (red / amber / clear)
    b.add(cyl, RED_LIGHT, [sx * 0.54, 0.40, 1.755], [Math.PI / 2, 0, 0], [0.04, 0.03, 0.04]);
    b.add(cyl, AMBER, [sx * 0.63, 0.40, 1.755], [Math.PI / 2, 0, 0], [0.034, 0.03, 0.034]);
    b.add(cyl, HEADLIGHT, [sx * 0.45, 0.40, 1.755], [Math.PI / 2, 0, 0], [0.032, 0.03, 0.032]);
  }

  // Curved white front A-pillars & canopy roof
  for (const sx of [-1, 1]) {
    b.rod(cyl, WHITE, [sx * 0.68, 0.80, -1.48], [sx * 0.68, 1.62, -1.24], 0.04);
    b.rod(cyl, WHITE, [sx * 0.68, 1.62, -1.24], [sx * 0.67, 2.02, -0.78], 0.042);
    // Exterior side mirrors
    b.rod(cyl, TRIM_SILVER, [sx * 0.69, 1.62, -1.24], [sx * 0.80, 1.74, -1.32], 0.015);
    b.add(box, WHITE, [sx * 0.81, 1.68, -1.34], [0, 0, 0], [0.07, 0.22, 0.11]);
    // Thin vertical canopy support struts (front, mid, rear)
    for (const sz of [-0.40, 0.48, 1.38]) {
      b.rod(cyl, TRIM_SILVER, [sx * 0.68, 0.42, sz], [sx * 0.67, 2.02, sz], 0.02);
    }
    // Rounded white side sill arch blocks & wheel arch trim
    for (const wz of [-1.06, 1.06]) {
      b.add(box, WHITE, [sx * 0.70, 0.50, wz], [0, 0, 0], [0.11, 0.16, 0.58]);
    }
  }

  // Flat overhanging white canopy roof
  b.add(box, WHITE, [0, 2.06, 0.22], [0, 0, 0], [1.46, 0.075, 2.86]);
  b.add(box, TRIM_SILVER, [0, 2.02, 0.22], [0, 0, 0], [1.48, 0.03, 2.88]);

  // Dual black windshield wipers & steering column
  for (const sx of [-0.26, 0.22]) {
    b.rod(cyl, BLACK, [sx, 0.84, -1.52], [sx + 0.18, 1.32, -1.36], 0.011);
  }
  b.add(box, BLACK, [0, 0.84, -1.32], [-0.2, 0, 0], [1.20, 0.14, 0.22]);
  b.rod(cyl, BLACK, [-0.36, 0.78, -1.16], [-0.36, 0.98, -1.04], 0.024);
  b.add(wheelTire, BLACK, [-0.36, 1.00, -1.03], [1.05, 0, 0], [0.58, 0.58, 0.25]);

  // 4 Silver multi-spoke alloy wheels
  for (const sx of [-1, 1]) {
    for (const wz of [-1.06, 1.06]) {
      b.add(wheelTire, DARK_RUBBER, [sx * 0.66, 0.30, wz], [0, Math.PI / 2, 0]);
      b.add(wheelRim, TRIM_SILVER, [sx * 0.66, 0.30, wz], [0, 0, Math.PI / 2]);
      b.add(cyl, BLACK, [sx * 0.72, 0.30, wz], [0, 0, Math.PI / 2], [0.045, 0.02, 0.045]);
    }
  }

  // 3 Tan/Beige cushioned bench rows + rear-facing tail bench + red side safety straps
  const benchRows = [
    { z: -0.78, seatY: 0.62, backZ: -0.60, backDir: 1 },  // Row 1: Driver + front rider
    { z: 0.06, seatY: 0.62, backZ: 0.24, backDir: 1 },    // Row 2: Forward-facing students
    { z: 0.86, seatY: 0.62, backZ: 1.04, backDir: 1 },    // Row 3: Forward-facing students
    { z: 1.44, seatY: 0.62, backZ: 1.18, backDir: -1 },   // Row 4: Rear-facing back bench
  ];
  for (const row of benchRows) {
    // White molded bench pedestal
    b.add(box, WHITE, [0, 0.48, row.z], [0, 0, 0], [1.22, 0.22, 0.38]);
    // Tan cushioned seat & backrest
    b.add(box, TAN, [0, row.seatY, row.z], [0, 0, 0], [1.24, 0.11, 0.40]);
    b.add(box, TAN_DARK, [0, row.seatY + 0.24, row.backZ], [0, 0, 0], [1.22, 0.34, 0.09]);
    // Red fabric safety side straps at outer bench ends
    for (const sx of [-1, 1]) {
      b.add(box, STRAP_RED, [sx * 0.64, row.seatY + 0.14, row.z - row.backDir * 0.08], [0, 0, 0], [0.03, 0.04, 0.26]);
    }
  }

  // Seated Bangladeshi Driver + 4 Student Riders (matching 5-view turnaround sheet)
  // Driver at front-left (-0.34, 0.68, -0.76) in casual light-blue collared shirt
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [-0.32, 0.68, -0.76],
    facingYaw: 0,
    shirtHex: 0x9ab7d1,
    pantsHex: 0x222933,
    reachTarget: [0, 0.30, -0.26],
  });
  // Row 2 students (one female in burgundy pattern, one in white/blue hijab)
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [-0.30, 0.68, 0.06],
    facingYaw: 0,
    shirtHex: 0x5c2432,
    pantsHex: 0x1e2530,
  });
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [0.30, 0.68, 0.06],
    facingYaw: 0,
    shirtHex: 0xdce4ee,
    pantsHex: 0x2e3b4e,
    hijabHex: 0xc2cde0,
  });
  // Row 3 student (plaid / dark shirt)
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [-0.26, 0.68, 0.86],
    facingYaw: 0,
    shirtHex: 0x3b4e68,
    pantsHex: 0x1f2836,
  });
  // Row 4 rear-facing student (facing +Z / Math.PI)
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [0.24, 0.68, 1.44],
    facingYaw: Math.PI,
    shirtHex: 0x8b4638,
    pantsHex: 0x24344c,
  });

  const bodyGeo = b.toGeometry();
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.14,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'ev-shuttle-body';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);
  ownedGeometries.push(bodyGeo);
  ownedMaterials.push(bodyMat);

  // Curved Panoramic Tinted Front Windshield
  const glassGeo = new THREE.PlaneGeometry(1.30, 1.06, 1, 4);
  const gPos = glassGeo.getAttribute('position');
  for (let i = 0; i < gPos.count; i++) {
    const y = gPos.getY(i);
    const t = (y + 0.53) / 1.06; // 0 bottom .. 1 top
    gPos.setZ(i, Math.sin(t * Math.PI * 0.5) * 0.22);
  }
  glassGeo.computeVertexNormals();
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x8eb8cf,
    roughness: 0.12,
    metalness: 0.28,
    transparent: true,
    opacity: 0.40,
    side: THREE.DoubleSide,
  });
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.name = 'ev-shuttle-windshield';
  glassMesh.position.set(0, 1.38, -1.42);
  glassMesh.rotation.set(0.28, Math.PI, 0);
  group.add(glassMesh);
  ownedGeometries.push(glassGeo);
  ownedMaterials.push(glassMat);

  // Optional photographic "নিরাপদ ক্যাম্পাস বাহন EV" front nose livery plate
  if (liveryTex) {
    const decalGeo = new THREE.PlaneGeometry(0.96, 0.44);
    const uvAttr = decalGeo.getAttribute('uv');
    const u0 = 0.46, v0 = 0.14, u1 = 0.69, v1 = 0.41;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, u0 + uvAttr.getX(i) * (u1 - u0), v0 + uvAttr.getY(i) * (v1 - v0));
    }
    uvAttr.needsUpdate = true;
    const decalMat = new THREE.MeshStandardMaterial({
      map: liveryTex,
      roughness: 0.35,
      metalness: 0.05,
    });
    const decalMesh = new THREE.Mesh(decalGeo, decalMat);
    decalMesh.name = 'ev-shuttle-banner';
    decalMesh.position.set(0, 0.40, -1.755);
    decalMesh.rotation.y = Math.PI;
    group.add(decalMesh);
    ownedGeometries.push(decalGeo);
    ownedMaterials.push(decalMat);
  }

  for (const tmp of [box, cyl, sphere, wheelTire, wheelRim]) tmp.dispose();

  return {
    group,
    geometries: ownedGeometries,
    materials: ownedMaterials,
  };
}

/**
 * 5-View Turnaround-matched Bangladeshi Cycle Van & Riders (`bangladeshi-cycle-van__turnaround-sheet__01`).
 * Weathered dark-steel tricycle frame, spoked wheels, elevated wooden plank *pataton* bed
 * with red/yellow/green folk-art painted side rails, van puller in striped polo + checkered lungi
 * + gamcha, and seated campus passenger in maroon shirt & blue jeans.
 */
export function createBangladeshiCycleVanProp({ name = 'bangladeshi-cycle-van' } = {}) {
  const group = new THREE.Group();
  group.name = name;

  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 10);
  const sphere = new THREE.SphereGeometry(1, 10, 8);
  const tireGeo = new THREE.TorusGeometry(0.35, 0.028, 8, 22);
  const rimGeo = new THREE.TorusGeometry(0.32, 0.009, 6, 22);

  const b = createVertexColorBuilder();
  const STEEL_DARK = 0x3b3532;
  const CHROME = 0xaeb5ba;
  const BLACK = 0x16181a;
  const WOOD = 0xb08b5c;
  const WOOD_DARK = 0x85643c;
  const FOLK_RED = 0xbc2824;
  const FOLK_YELLOW = 0xf2c638;
  const FOLK_GREEN = 0x1d8a42;

  // Front fork + bicycle diamond frame (-Z forward)
  const crank = [0, 0.44, -0.32];
  const saddleTop = [0, 1.06, -0.46];
  const headBottom = [0, 0.72, -1.04];
  const headTop = [0, 1.14, -0.96];
  const frontAxle = [0, 0.36, -1.16];

  b.rod(cyl, STEEL_DARK, crank, saddleTop, 0.022);
  b.rod(cyl, STEEL_DARK, saddleTop, headTop, 0.021);
  b.rod(cyl, STEEL_DARK, crank, headBottom, 0.024);
  b.rod(cyl, STEEL_DARK, headBottom, headTop, 0.024);
  b.rod(cyl, STEEL_DARK, [0, 0.44, -0.32], [0, 0.44, 0.56], 0.018);

  // Fork arms to front wheel + wide handlebar + dynamo headlight
  for (const sx of [-0.07, 0.07]) {
    b.rod(cyl, STEEL_DARK, [sx * 0.4, headBottom[1], headBottom[2]], [sx, frontAxle[1], frontAxle[2]], 0.013);
  }
  b.rod(cyl, CHROME, headTop, [0, 1.32, -0.98], 0.016);
  b.rod(cyl, CHROME, [-0.34, 1.33, -0.97], [0.34, 1.33, -0.97], 0.015);
  for (const sx of [-0.34, 0.34]) {
    b.rod(cyl, BLACK, [sx, 1.33, -0.97], [sx, 1.32, -0.84], 0.018);
  }
  // Round chrome front headlight
  b.add(cyl, CHROME, [0, 1.15, -1.04], [Math.PI / 2, 0, 0], [0.052, 0.08, 0.052]);
  b.add(cyl, 0xfef4cc, [0, 1.15, -1.08], [Math.PI / 2, 0, 0], [0.044, 0.02, 0.044]);

  // Saddle & crankset
  b.add(box, BLACK, [0, 1.09, -0.48], [0, 0, 0], [0.22, 0.05, 0.28]);
  b.add(cyl, STEEL_DARK, crank, [0, 0, Math.PI / 2], [0.08, 0.03, 0.08]);

  // Three large thin spoked wheels (1 front at z=-1.16, 2 rear at x=±0.56, z=0.56)
  const addSpokedWheel = (wx, wy, wz) => {
    b.add(tireGeo, BLACK, [wx, wy, wz], [0, Math.PI / 2, 0]);
    b.add(rimGeo, CHROME, [wx, wy, wz], [0, Math.PI / 2, 0]);
    b.add(cyl, STEEL_DARK, [wx, wy, wz], [0, 0, Math.PI / 2], [0.035, 0.07, 0.035]);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      b.rod(
        cyl,
        CHROME,
        [wx, wy, wz],
        [wx, wy + Math.cos(a) * 0.315, wz + Math.sin(a) * 0.315],
        0.004
      );
    }
  };
  addSpokedWheel(0, 0.36, -1.16);
  addSpokedWheel(-0.56, 0.36, 0.56);
  addSpokedWheel(0.56, 0.36, 0.56);
  // Rear axle + support struts under wooden bed
  b.rod(cyl, STEEL_DARK, [-0.56, 0.36, 0.56], [0.56, 0.36, 0.56], 0.018);
  for (const sx of [-0.42, 0.42]) {
    b.rod(cyl, STEEL_DARK, [sx, 0.36, 0.56], [sx, 0.72, 0.05], 0.014);
    b.rod(cyl, STEEL_DARK, [sx, 0.36, 0.56], [sx, 0.72, 1.05], 0.014);
  }

  // Elevated Wooden Plank Flatbed (*Pataton*, y = 0.74m, W = 1.06m, L = 1.38m centered at z = 0.55)
  b.add(box, WOOD_DARK, [0, 0.725, 0.55], [0, 0, 0], [1.06, 0.04, 1.36]);
  for (let p = 0; p < 6; p++) {
    const px = -0.42 + p * 0.168;
    b.add(box, p % 2 === 0 ? WOOD : 0xa37c4d, [px, 0.76, 0.55], [0, 0, 0], [0.15, 0.028, 1.32]);
  }

  // Traditional Folk-Art Painted Side Rails (Red base + Yellow & Green floral/diamond accents)
  for (const sx of [-0.54, 0.54]) {
    b.add(box, FOLK_RED, [sx, 0.795, 0.55], [0, 0, 0], [0.045, 0.095, 1.40]);
    for (let d = -0.45; d <= 0.45; d += 0.22) {
      b.add(box, FOLK_YELLOW, [sx + (sx > 0 ? 0.025 : -0.025), 0.795, 0.55 + d], [Math.PI / 4, 0, 0], [0.008, 0.042, 0.042]);
      b.add(box, FOLK_GREEN, [sx + (sx > 0 ? 0.027 : -0.027), 0.795, 0.55 + d + 0.11], [0, 0, 0], [0.008, 0.036, 0.05]);
    }
  }
  for (const sz of [-0.14, 1.24]) {
    b.add(box, FOLK_RED, [0, 0.795, sz], [0, 0, 0], [1.12, 0.095, 0.045]);
    for (let dx = -0.36; dx <= 0.36; dx += 0.18) {
      b.add(box, FOLK_YELLOW, [dx, 0.795, sz + (sz > 0.5 ? 0.025 : -0.025)], [0, 0, Math.PI / 4], [0.042, 0.042, 0.008]);
      b.add(box, FOLK_GREEN, [dx + 0.09, 0.795, sz + (sz > 0.5 ? 0.027 : -0.027)], [0, 0, 0], [0.05, 0.036, 0.008]);
    }
  }

  // 1. Van Puller (striped polo, checkered lungi, gamcha over shoulder)
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [0, 1.11, -0.44],
    facingYaw: 0,
    stripedPolo: true,
    pantsHex: 0x3b6078, // checkered indigo lungi look
    gamchaHex: 0x268c3e,
    reachTarget: [0, 0.24, -0.42],
  });

  // 2. Seated Passenger on the wooden deck (maroon patterned shirt + blue jeans, legs dangling off left side)
  addHumanFigure(b, box, cyl, sphere, {
    seatPos: [-0.28, 0.78, 0.62],
    facingYaw: Math.PI * 0.5, // Facing left side (-X) with legs dangling outside left edge
    shirtHex: 0x721c2c,
    pantsHex: 0x3e6896,
    sideSaddle: true,
  });

  const geo = b.toGeometry();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.16,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'bangladeshi-cycle-van-mesh';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  for (const tmp of [box, cyl, sphere, tireGeo, rimGeo]) tmp.dispose();

  return {
    group,
    geometries: [geo],
    materials: [mat],
  };
}

/**
 * Parked White & Orange Single-Decker IU Student/Staff Coach (`iu-red-double-decker-bus__vehicle-livery__06`).
 */
export function createParkedCampusCoachProp({ liveryTex = null, name = 'iu-white-orange-coach' } = {}) {
  const group = new THREE.Group();
  group.name = name;

  const ownedGeometries = [];
  const ownedMaterials = [];

  const box = new THREE.BoxGeometry(1, 1, 1);

  const b = createVertexColorBuilder();
  const WHITE = 0xf4f4f0;
  const ORANGE = 0xd65e26;
  const BLACK = 0x1b1e23;
  const CHROME = 0xcfd5db;

  // Dimensions: W = 2.48m, L ≈ 9.4m, H ≈ 3.05m, with real wheel arches.
  const R = 0.52, AXLES = [-2.75, 2.45];
  const arches = AXLES.map(z => ({ z, y: R, r: R + 0.1 }));
  const shell = createShellGeometry({
    top: [[-4.6, 0.45], [-4.7, 0.9], [-4.66, 1.35], [-4.42, 2.66], [-4.1, 3.0], [4.45, 3.0], [4.65, 2.8], [4.7, 0.5]],
    sill: 0.45, width: 2.48, arches, bevel: 0.1,
  });
  b.add(shell, WHITE);
  b.add(box, BLACK, [0, 0.62, 0], [0, 0, 0], [1.9, 0.42, 9.0]);
  for (const sign of [-1, 1]) {
    // Orange skirt follows the arches tightly; twin waist pinstripes.
    for (const [z0, z1] of [[-4.64, AXLES[0] - 0.63], [AXLES[0] + 0.63, AXLES[1] - 0.63], [AXLES[1] + 0.63, 4.66]]) {
      b.add(box, ORANGE, [sign * 1.243, 0.76, (z0 + z1) / 2], [0, 0, 0], [0.012, 0.6, z1 - z0]);
    }
    b.add(box, ORANGE, [sign * 1.243, 1.22, 0], [0, 0, 0], [0.012, 0.08, 9.2]);
    b.add(box, ORANGE, [sign * 1.243, 1.36, 0], [0, 0, 0], [0.012, 0.05, 9.2]);
    // Passenger door, mirrors, lamps
    for (const z of [-3.95, -3.5, -3.05]) b.add(box, BLACK, [sign * 1.244, 1.5, z], [0, 0, 0], [0.012, 1.9, 0.03]);
    b.add(box, BLACK, [sign * 1.34, 2.35, -4.62], [0, 0, 0], [0.22, 0.05, 0.05]);
    b.add(box, BLACK, [sign * 1.46, 2.14, -4.64], [0, 0, 0], [0.1, 0.42, 0.18]);
    b.add(box, 0xfef4d0, [sign * 0.86, 0.9, -4.71], [0, 0, 0], [0.3, 0.14, 0.04]);
    b.add(box, 0xf28c1f, [sign * 1.08, 0.9, -4.7], [0, 0, 0], [0.12, 0.14, 0.04]);
    b.add(box, 0xb01818, [sign * 0.98, 1.0, 4.71], [0, 0, 0], [0.18, 0.4, 0.03]);
  }
  b.add(box, BLACK, [0, 0.92, -4.71], [0, 0, 0], [1.2, 0.26, 0.03]);
  b.add(box, BLACK, [0, 0.56, -4.64], [0, 0, 0], [2.46, 0.26, 0.2]);
  b.add(box, BLACK, [0, 0.56, 4.66], [0, 0, 0], [2.46, 0.26, 0.16]);
  shell.dispose();

  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.9 });
  const rimMat = new THREE.MeshStandardMaterial({ color: CHROME, roughness: 0.3, metalness: 0.75 });
  ownedMaterials.push(tyreMat, rimMat);
  const tyreParts = [];
  const rimParts = [];
  for (const z of AXLES) for (const sign of [-1, 1]) {
    const wheel = createRoadWheel(R, 0.34, tyreMat, rimMat);
    wheel.position.set(sign * 1.04, R, z);
    wheel.updateMatrixWorld(true);
    wheel.traverse(o => {
      if (!o.isMesh) return;
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      g.deleteAttribute('uv');
      (o.material === rimMat ? rimParts : tyreParts).push(g);
      o.geometry.dispose();
    });
  }
  const mergedTyres = mergeGeometries(tyreParts, false);
  const mergedRims = mergeGeometries(rimParts, false);
  for (const g of tyreParts) g.dispose();
  for (const g of rimParts) g.dispose();
  if (mergedTyres) {
    const tyreMesh = new THREE.Mesh(mergedTyres, tyreMat);
    tyreMesh.name = 'iu-coach-tyres';
    tyreMesh.castShadow = true;
    group.add(tyreMesh);
    ownedGeometries.push(mergedTyres);
  }
  if (mergedRims) {
    const rimMesh = new THREE.Mesh(mergedRims, rimMat);
    rimMesh.name = 'iu-coach-rims';
    rimMesh.castShadow = true;
    group.add(rimMesh);
    ownedGeometries.push(mergedRims);
  }

  const bodyGeo = b.toGeometry();
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.14,
  });
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  bodyMesh.name = 'iu-coach-body';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);
  ownedGeometries.push(bodyGeo);
  ownedMaterials.push(bodyMat);

  // Individual tinted windows, windscreen and rear glass
  const glassBuilder = createVertexColorBuilder();
  const panes = [createCrossPane([-4.63, 1.55], [-4.43, 2.6], 2.24), createCrossPane([4.68, 1.6], [4.66, 2.55], 1.9)];
  for (const sign of [-1, 1]) {
    for (let z = -2.95; z < 3.9; z += 1.16) {
      panes.push(createSidePanel([[z, 1.62], [z, 2.58], [z + 1.02, 2.58], [z + 1.02, 1.62]], 1.246, sign));
    }
    panes.push(createSidePanel([[-4.44, 1.62], [-4.3, 2.55], [-3.1, 2.55], [-3.1, 1.62]], 1.246, sign));
  }
  for (const pane of panes) { glassBuilder.add(pane, 0x1e2730); pane.dispose(); }
  const glassGeo = glassBuilder.toGeometry();
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x24323f,
    roughness: 0.14,
    metalness: 0.45,
  });
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.name = 'iu-coach-glass';
  group.add(glassMesh);
  ownedGeometries.push(glassGeo);
  ownedMaterials.push(glassMat);

  // Side livery photo panels ("ইসলামী বিশ্ববিদ্যালয় ২০১৯" from __06)
  if (liveryTex) {
    const decalMat = new THREE.MeshStandardMaterial({
      map: liveryTex,
      roughness: 0.38,
      metalness: 0.08,
    });
    ownedMaterials.push(decalMat);
    for (const sign of [-1, 1]) {
      const pGeo = new THREE.PlaneGeometry(5.6, 0.56);
      const uvAttr = pGeo.getAttribute('uv');
      const u0 = 0.15, v0 = 0.36, u1 = 0.71, v1 = 0.53;
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, u0 + uvAttr.getX(i) * (u1 - u0), v0 + uvAttr.getY(i) * (v1 - v0));
      }
      uvAttr.needsUpdate = true;
      const pMesh = new THREE.Mesh(pGeo, decalMat);
      pMesh.name = sign < 0 ? 'iu-coach-livery-left' : 'iu-coach-livery-right';
      pMesh.position.set(sign * 1.258, 1.44, 0.1);
      pMesh.rotation.y = sign < 0 ? -Math.PI / 2 : Math.PI / 2;
      group.add(pMesh);
      ownedGeometries.push(pGeo);
    }
  }

  box.dispose();

  return {
    group,
    geometries: ownedGeometries,
    materials: ownedMaterials,
  };
}
