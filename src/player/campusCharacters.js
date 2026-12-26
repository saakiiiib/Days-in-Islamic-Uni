/**
 * Days in Islamic Uni | Procedural Campus Characters
 * Three.js ES module.
 *
 * Provides:
 * - createHujurCharacter: Islamic University scholar / Hujur with draped thobe/robe,
 *   patterned red houndstooth keffiyeh/ghutrah with dual agal cords, trimmed beard, and sandals.
 * - createNiqabCharacter: Female student with draped modest abaya, curved niqab veil,
 *   contoured eye opening, and layered shoulder khimar shawl.
 * - animateCharacterWalk: Fluid joint and robe-bobbing walking/running animation gait.
 * - moveCampusNPCTo: Path navigation helper for campus side characters.
 */
import * as THREE from 'three';

const PI = Math.PI;
const cache = new Map();
const SCARF_TEXTURES = new Map();
const CLOTH_TEXTURES = new Map();
const GEOMETRIES = new Map();
const GEOMETRY_USERS = new WeakMap();
const MATERIAL_ENTRIES = new WeakMap();
const CHARACTER_MATERIALS = new WeakMap();
const RELEASED_CHARACTERS = new WeakSet();

// These meshes only animate through Object3D transforms. Reusing their immutable
// buffers preserves every vertex while avoiding regeneration for each scholar.
function sharedGeometry(key, create) {
  if (!GEOMETRIES.has(key)) {
    const geometry = create();
    GEOMETRIES.set(key, geometry);
    GEOMETRY_USERS.set(geometry, { key, references: 0 });
  }
  return GEOMETRIES.get(key);
}

function standard(color, roughness = 0.86, side = THREE.FrontSide) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0, side });
}

function mesh(g, m, parent, x = 0, y = 0, z = 0, shadow = true) {
  const ownership = GEOMETRY_USERS.get(g);
  if (ownership) ownership.references++;
  const obj = new THREE.Mesh(g, m);
  obj.position.set(x, y, z);
  obj.castShadow = shadow;
  obj.receiveShadow = true;
  parent.add(obj);
  return obj;
}

function ellipsoid(parent, mat, size, pos, detail = 16) {
  const obj = mesh(sharedGeometry(`sphere:${detail}`, () => new THREE.SphereGeometry(1, detail, Math.max(10, detail - 4))), mat, parent, ...pos);
  obj.scale.set(...size);
  return obj;
}

function cylinder(parent, mat, top, bottom, length, segments, pos) {
  return mesh(sharedGeometry(`cylinder:${top}:${bottom}:${length}:${segments}`, () => new THREE.CylinderGeometry(top, bottom, length, segments)), mat, parent, ...pos);
}

function torus(parent, mat, radius, tube, radialSegs, tubularSegs, pos) {
  return mesh(sharedGeometry(`torus:${radius}:${tube}:${radialSegs}:${tubularSegs}`, () => new THREE.TorusGeometry(radius, tube, radialSegs, tubularSegs)), mat, parent, ...pos);
}

function roundLine(parent, mat, from, to, radius = 0.01, segs = 7) {
  const A = new THREE.Vector3(...from);
  const B = new THREE.Vector3(...to);
  const dir = B.clone().sub(A);
  const length = dir.length();
  const line = mesh(sharedGeometry(`cylinder:${radius}:${radius}:${length}:${segs}`, () => new THREE.CylinderGeometry(radius, radius, length, segs)), mat, parent, ...A.clone().add(B).multiplyScalar(0.5).toArray(), false);
  line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return line;
}

/**
 * Builds an owned LatheGeometry robe with gentle vertical cloth folds below the waist.
 */
function createDrapedRobeGeometry(profile, {
  segments = 28,
  folds = 6,
  amplitude = 0.022,
  yStart = 0.09,
  yEnd = 1.02,
} = {}) {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geometry = new THREE.LatheGeometry(points, segments);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.08 && y >= yStart && y <= yEnd) {
      const t = 1 - (y - yStart) / Math.max(0.001, yEnd - yStart);
      const weight = Math.sin(Math.min(1, t) * PI * 0.86);
      const angle = Math.atan2(z, x);
      const wave = 1 + amplitude * weight * (0.76 * Math.sin(angle * folds) + 0.24 * Math.cos(angle * (folds + 2) + 0.55));
      pos.setX(i, x * wave);
      pos.setZ(i, z * wave);
    }
  }
  pos.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Builds a multi-segment curved cloth surface (owned BufferGeometry) for natural scarf drapes.
 */
function addCurvedPanel(parent, material, corners, uvRange, {
  uSegs = 6,
  vSegs = 8,
  curveOut = 0.035,
  ripple = 0.01,
} = {}) {
  const [tl, tr, br, bl] = corners;
  const [u0, v0, u1, v1] = uvRange;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const tv = iv / vSegs;
    for (let iu = 0; iu <= uSegs; iu++) {
      const tu = iu / uSegs;
      const topX = tl[0] + (tr[0] - tl[0]) * tu;
      const topY = tl[1] + (tr[1] - tl[1]) * tu;
      const topZ = tl[2] + (tr[2] - tl[2]) * tu;
      const botX = bl[0] + (br[0] - bl[0]) * tu;
      const botY = bl[1] + (br[1] - bl[1]) * tu;
      const botZ = bl[2] + (br[2] - bl[2]) * tu;

      const arch = Math.sin(tu * PI) * Math.sin(tv * PI * 0.9) * curveOut;
      const fold = Math.sin(tu * PI * 2.5) * tv * ripple;
      const x = topX + (botX - topX) * tv;
      const y = topY + (botY - topY) * tv;
      const z = topZ + (botZ - topZ) * tv + arch + fold;

      positions.push(x, y, z);
      uvs.push(u0 + (u1 - u0) * tu, v0 + (v1 - v0) * tv);
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return mesh(geometry, material, parent);
}

/**
 * Builds a gracefully curved partial-cylinder cloth drape with soft folds and tapered edges.
 */
function createCurvedArcDrape(parent, material, {
  radiusTop,
  radiusBottom,
  height,
  radialSegments = 20,
  heightSegments = 8,
  thetaStart,
  thetaLength,
  pos = [0, 0, 0],
  topCurve = 0,
  bottomCurve = 0,
  bulge = 0,
  foldCount = 3,
  foldAmp = 0.012,
  taperBottomX = 1,
}) {
  const geometry = new THREE.CylinderGeometry(
    radiusTop,
    radiusBottom,
    height,
    radialSegments,
    heightSegments,
    true,
    thetaStart,
    thetaLength,
  );
  const posAttr = geometry.attributes.position;
  const halfH = height * 0.5;
  const centerTheta = thetaStart + thetaLength * 0.5;

  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);
    const r = Math.hypot(x, z);
    const v = (halfH - y) / Math.max(0.001, height); // 0 at top, 1 at bottom
    const theta = Math.atan2(x, z);
    let dTheta = theta - centerTheta;
    while (dTheta > PI) dTheta -= 2 * PI;
    while (dTheta < -PI) dTheta += 2 * PI;
    const uNorm = Math.max(-1, Math.min(1, dTheta / Math.max(0.001, thetaLength * 0.5)));
    const centerWeight = Math.cos(uNorm * PI * 0.5);

    // Sculpt top bridge contour & soft curved lower hem
    y += topCurve * (1 - v) * centerWeight;
    y -= bottomCurve * v * centerWeight;

    // Convex shoulder drape curve + gentle fabric ripples growing toward bottom edge
    const convex = bulge * Math.sin(v * PI);
    const fold = foldAmp * v * v * Math.cos(uNorm * PI * foldCount);
    const radialScale = r > 0.001 ? (r + convex + fold) / r : 1;
    x *= radialScale * (1 - (1 - taperBottomX) * v);
    z *= radialScale;

    posAttr.setXYZ(i, x, y, z);
  }
  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
  return mesh(geometry, material, parent, ...pos);
}

/**
 * Procedural fine-weave white cotton fabric texture for thobe/panjabi shading.
 * Uses only fillRect so minimal test canvas stubs work cleanly.
 */
function wovenCottonTexture(baseHex = '#ebe7dc') {
  const key = String(baseHex).toLowerCase();
  if (CLOTH_TEXTURES.has(key)) return CLOTH_TEXTURES.get(key);
  if (typeof document === 'undefined') return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const c = canvas.getContext('2d');
    if (!c) return null;

    c.fillStyle = baseHex;
    c.fillRect(0, 0, 256, 256);

    // Subtle vertical woven drape variation + delicate cross-thread grain
    for (let x = 0; x < 256; x += 4) {
      const shade = (Math.sin(x * 0.25) * 0.5 + 0.5) * 0.045;
      c.fillStyle = `rgba(110, 98, 82, ${shade.toFixed(3)})`;
      c.fillRect(x, 0, 2, 256);
    }
    for (let y = 0; y < 256; y += 6) {
      c.fillStyle = 'rgba(255, 252, 246, 0.06)';
      c.fillRect(0, y, 256, 2);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat?.set?.(2, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    CLOTH_TEXTURES.set(key, tex);
    return tex;
  } catch {
    return null;
  }
}

/**
 * Procedural red/white houndstooth weave pattern with traditional border stripes for keffiyeh.
 */
function patternedScarf(accent = '#b73332') {
  const key = String(accent).toLowerCase();
  if (SCARF_TEXTURES.has(key)) return SCARF_TEXTURES.get(key);
  if (typeof document === 'undefined') return null;

  try {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext('2d');
    if (!c) return null;

    c.fillStyle = '#f5f1e8';
    c.fillRect(0, 0, size, size);

    const step = 32;
    // Fine background cross-hatch weave
    c.strokeStyle = 'rgba(183, 51, 50, 0.22)';
    c.lineWidth = 2;
    for (let n = -size; n < size * 2; n += 16) {
      c.beginPath(); c.moveTo(n, 0); c.lineTo(n + size, size); c.stroke();
      c.beginPath(); c.moveTo(n, size); c.lineTo(n + size, 0); c.stroke();
    }

    // Crisp traditional red lattice diagonals
    c.strokeStyle = accent;
    c.lineWidth = 6;
    for (let n = -size; n < size * 2; n += step) {
      c.beginPath(); c.moveTo(n, 0); c.lineTo(n + size, size); c.stroke();
      c.beginPath(); c.moveTo(n, size); c.lineTo(n + size, 0); c.stroke();
    }

    // Alternating woven houndstooth diamond tufts
    c.fillStyle = accent;
    for (let y = 16; y < size; y += step) {
      for (let x = 16; x < size; x += step) {
        if (((x + y) / step) % 2 < 1) {
          c.fillRect(x - 4, y - 10, 8, 20);
          c.fillRect(x - 10, y - 4, 20, 8);
          c.fillStyle = '#7e1e1f';
          c.fillRect(x - 3, y - 3, 6, 6);
          c.fillStyle = accent;
        }
      }
    }

    // Subtle traditional woven border bands near the bottom hem
    c.fillStyle = '#8b2022';
    c.fillRect(0, size - 44, size, 12);
    c.fillStyle = '#f5f1e8';
    c.fillRect(0, size - 32, size, 6);
    c.fillStyle = accent;
    c.fillRect(0, size - 26, size, 16);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    SCARF_TEXTURES.set(key, tex);
    return tex;
  } catch {
    return null;
  }
}

function makeMaterials(type, opt) {
  const key = JSON.stringify({
    type,
    robeColor: opt.robeColor,
    scarfColor: opt.scarfColor,
    skinColor: opt.skinColor,
    beardColor: opt.beardColor,
    shoeColor: opt.shoeColor,
  });
  if (cache.has(key)) {
    const entry = cache.get(key);
    entry.references++;
    return entry.materials;
  }

  const tex = patternedScarf(opt.scarfColor);
  const clothTex = type === 'hujur' ? wovenCottonTexture(opt.robeColor) : null;
  const trimHex = type === 'hujur' ? 0xd9d2c0 : 0xd4cfbf;
  const m = {
    robe: clothTex
      ? new THREE.MeshStandardMaterial({ map: clothTex, color: 0xffffff, roughness: 0.90, metalness: 0 })
      : standard(opt.robeColor, 0.88),
    robeTrim: standard(trimHex, 0.78),
    skin: standard(opt.skinColor, 0.84),
    eyes: standard(0x1f1916, 0.35),
    eyeWhite: standard(0xf3eee3, 0.45),
    lips: standard(0x8e5642, 0.78),
    beard: standard(opt.beardColor, 0.96),
    shoes: standard(opt.shoeColor, 0.72),
    sole: standard(0x3a2e22, 0.90),
    scarf: tex
      ? new THREE.MeshStandardMaterial({ map: tex, roughness: 0.94, metalness: 0, side: THREE.DoubleSide })
      : standard(opt.scarfColor, 0.94, THREE.DoubleSide),
    agal: standard('#151517', 0.62),
    shadow: standard(0xc8bfa8, 0.55),
  };
  const entry = { key, materials: m, references: 1 };
  cache.set(key, entry);
  MATERIAL_ENTRIES.set(m, entry);
  return m;
}

/** Release one character's buffers without invalidating another character's
 * shared materials or the bounded scarf-texture cache. Safe to call twice. */
export function disposeCampusCharacter(group) {
  if (!group || RELEASED_CHARACTERS.has(group)) return;
  RELEASED_CHARACTERS.add(group);
  const entry = CHARACTER_MATERIALS.get(group);
  const sharedMaterials = new Set(Object.values(entry?.materials ?? {}));
  const geometries = new Map(), ownMaterials = new Set();
  group.traverse(object => {
    if (object.geometry) geometries.set(object.geometry, (geometries.get(object.geometry) ?? 0) + 1);
    for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
      if (!sharedMaterials.has(material)) ownMaterials.add(material);
    }
  });
  for (const [geometry, count] of geometries) {
    const ownership = GEOMETRY_USERS.get(geometry);
    if (!ownership) geometry.dispose();
    else if ((ownership.references -= count) <= 0) {
      GEOMETRIES.delete(ownership.key);
      GEOMETRY_USERS.delete(geometry);
      geometry.dispose();
    }
  }
  ownMaterials.forEach(material => material.dispose());
  if (entry && --entry.references === 0) {
    cache.delete(entry.key);
    new Set(Object.values(entry.materials)).forEach(material => material.dispose());
  }
  CHARACTER_MATERIALS.delete(group);
}

function createRobe(body, m) {
  // Tailored waist-to-hem draped thobe/jubbah profile with smooth rounded shoulders
  const profile = [
    [0.0, 0.125],
    [0.425, 0.125],
    [0.478, 0.145],
    [0.492, 0.19],
    [0.488, 0.30],
    [0.468, 0.46],
    [0.440, 0.63],
    [0.405, 0.80],
    [0.376, 0.96],
    [0.368, 1.12],
    [0.366, 1.24],
    [0.352, 1.325],
    [0.312, 1.385],
    [0.236, 1.422],
    [0.165, 1.434],
    [0.0, 1.434],
  ];
  const robe = mesh(createDrapedRobeGeometry(profile, { segments: 36, folds: 8, amplitude: 0.020, yStart: 0.135, yEnd: 1.02 }), m.robe, body);

  // Hem stitched trim band
  const hemTrim = torus(body, m.robeTrim, 0.486, 0.010, 8, 36, [0, 0.165, 0]);
  hemTrim.rotation.x = PI / 2;

  // Tailored center placket hugging the chest exterior (+Z) with pearl buttons
  roundLine(body, m.robeTrim, [0, 1.42, 0.246], [0, 1.335, 0.362], 0.009);
  roundLine(body, m.robeTrim, [0, 1.335, 0.362], [0, 0.88, 0.398], 0.010);
  roundLine(body, m.robeTrim, [-0.032, 1.33, 0.358], [-0.032, 0.89, 0.394], 0.0045);
  roundLine(body, m.robeTrim, [0.032, 1.33, 0.358], [0.032, 0.89, 0.394], 0.0045);
  for (const [y, z] of [[1.325, 0.368], [1.215, 0.376], [1.105, 0.380], [0.995, 0.386]]) {
    ellipsoid(body, m.shadow, [0.012, 0.012, 0.006], [0, y, z], 8);
  }

  // Left chest pocket welt trim (authentic thobe tailoring)
  roundLine(body, m.robeTrim, [0.135, 1.195, 0.346], [0.235, 1.195, 0.295], 0.0065);
  roundLine(body, m.robeTrim, [0.135, 1.195, 0.346], [0.135, 1.085, 0.352], 0.004);
  roundLine(body, m.robeTrim, [0.235, 1.195, 0.295], [0.235, 1.085, 0.300], 0.004);

  const neck = cylinder(body, m.skin, 0.126, 0.136, 0.20, 18, [0, 1.485, 0]);
  neck.castShadow = false;

  // Standing mandarin band collar with crisp trim edge
  cylinder(body, m.robe, 0.156, 0.178, 0.088, 28, [0, 1.445, 0]);
  const collarBase = torus(body, m.robe, 0.178, 0.024, 8, 28, [0, 1.412, 0]);
  collarBase.rotation.x = PI / 2;
  const collarTrim = torus(body, m.robeTrim, 0.159, 0.013, 8, 28, [0, 1.485, 0]);
  collarTrim.rotation.x = PI / 2;

  return robe;
}

function makeSleeve(parent, material, skin, sign, config = {}) {
  const opts = typeof config === 'boolean' ? { long: config } : config;
  const long = opts.long ?? true;
  const shoulderX = opts.shoulderX ?? 0.34;
  const shoulderY = opts.shoulderY ?? 1.265;
  const cuffMat = opts.cuffMat ?? material;

  const shoulder = new THREE.Group();
  shoulder.position.set(sign * shoulderX, shoulderY, 0);
  parent.add(shoulder);

  // Smooth rounded shoulder cap flowing organically from the thobe yoke
  ellipsoid(shoulder, material, [0.150, 0.136, 0.146], [sign * 0.016, -0.008, 0], 16);

  // Upper sleeve gently angled outward
  const upper = cylinder(shoulder, material, 0.142, 0.122, 0.31, 16, [sign * 0.056, -0.155, 0]);
  upper.rotation.z = sign * 0.15;

  // Soft rounded elbow joint blends upper sleeve seamlessly into forearm with no step lip
  ellipsoid(shoulder, material, [0.124, 0.118, 0.124], [sign * 0.082, -0.305, 0.008], 16);

  // Tapered forearm sleeve with subtle natural forward pitch
  const forearmLen = long ? 0.320 : 0.23;
  const forearmY = long ? -0.452 : -0.41;
  const forearm = cylinder(shoulder, material, 0.120, 0.090, forearmLen, 16, [sign * 0.106, forearmY, 0.024]);
  forearm.rotation.z = sign * 0.085;
  forearm.rotation.x = -0.09;

  // Tailored sleeve cuff band with subtle trim seam
  const cuffY = long ? -0.598 : -0.51;
  const cuff = cylinder(shoulder, cuffMat, 0.094, 0.091, 0.044, 16, [sign * 0.120, cuffY, 0.039]);
  cuff.rotation.z = sign * 0.085;
  cuff.rotation.x = -0.09;
  const wrist = cylinder(shoulder, skin, 0.062, 0.056, 0.048, 12, [sign * 0.125, long ? -0.631 : -0.54, 0.043]);
  wrist.rotation.z = sign * 0.08;
  wrist.rotation.x = -0.09;

  // Sculpted hand + thumb emerging neatly past the wrist
  const handY = long ? -0.674 : -0.58;
  ellipsoid(shoulder, skin, [0.068, 0.092, 0.058], [sign * 0.130, handY, 0.048], 14);
  ellipsoid(shoulder, skin, [0.030, 0.046, 0.028], [sign * 0.094, long ? -0.656 : -0.562, 0.085], 10);

  // Real right-hand tool sockets (local +Z is character forward -> -X / sign=-1 is anatomical right hand,
  // which aligns to the player's screen-right when camera trails behind the character facing -Z).
  if (opts.attachToolSockets) {
    const weaponSocket = new THREE.Object3D();
    weaponSocket.name = 'Weapon_Socket';
    weaponSocket.position.set(sign * 0.130, handY, 0.062);
    shoulder.add(weaponSocket);

    const handRSocket = new THREE.Object3D();
    handRSocket.name = 'Hand_R_Socket';
    handRSocket.position.set(sign * 0.130, handY, 0.062);
    shoulder.add(handRSocket);

    shoulder.userData.weaponSocket = weaponSocket;
    shoulder.userData.handRSocket = handRSocket;
  }
  return shoulder;
}

function makeFeet(group, shoeMat, skinMat, sign, sandal = true, soleMat = shoeMat) {
  const pivot = new THREE.Group();
  pivot.position.set(sign * 0.195, 0.27, 0);
  group.add(pivot);

  if (sandal) {
    // Flat grounded sandal sole resting cleanly at world Y=0 (pivot y=0.27 -> sole bottom at -0.27)
    const sole = cylinder(pivot, soleMat, 0.138, 0.142, 0.042, 16, [0, -0.249, 0.095]);
    sole.scale.set(0.95, 1, 1.55);
    // Warm leather footbed
    const bed = cylinder(pivot, shoeMat, 0.126, 0.130, 0.022, 16, [0, -0.219, 0.092]);
    bed.scale.set(0.93, 1, 1.48);
    // Sculpted foot & ankle emerging below the thobe hem
    cylinder(pivot, skinMat, 0.082, 0.092, 0.22, 12, [0, -0.09, 0.015]);
    ellipsoid(pivot, skinMat, [0.104, 0.058, 0.175], [0, -0.172, 0.095], 14);
    // Crossed leather sandal straps
    ellipsoid(pivot, shoeMat, [0.118, 0.026, 0.068], [0, -0.142, 0.125], 12);
    ellipsoid(pivot, shoeMat, [0.112, 0.024, 0.055], [0, -0.132, 0.045], 12);
  } else {
    const shoe = ellipsoid(pivot, shoeMat, [0.145, 0.085, 0.235], [0, -0.192, 0.092], 14);
    shoe.position.y = -0.185;
  }
  return pivot;
}

function createFace(headGroup, mats) {
  const skin = mats.skin, eye = mats.eyes;
  // Slightly refined adult oval head silhouette (back extends to z = -0.238)
  ellipsoid(headGroup, skin, [0.228, 0.292, 0.242], [0, 0.025, 0.008], 24);
  // Subtle dark hair cap tucked neatly behind the ghutrah forehead edge (zero peeking at temples)
  const underCap = mesh(
    new THREE.SphereGeometry(0.228, 20, 14, 0, 2 * PI, 0, PI * 0.50),
    mats.beard,
    headGroup,
    0, 0.082, -0.028
  );
  underCap.scale.set(0.96, 0.98, 0.98);

  for (const sign of [-1, 1]) {
    // Ears tucked neatly behind cheekbones
    ellipsoid(headGroup, skin, [0.050, 0.096, 0.044], [sign * 0.224, 0.015, -0.008], 12);
    // Expressive almond eyes + darker upper brow arches
    ellipsoid(headGroup, mats.eyeWhite, [0.054, 0.024, 0.019], [sign * 0.094, 0.066, 0.224], 12);
    ellipsoid(headGroup, eye, [0.023, 0.024, 0.015], [sign * 0.091, 0.065, 0.240], 12);
    const brow = ellipsoid(headGroup, mats.beard, [0.064, 0.015, 0.018], [sign * 0.094, 0.118, 0.222], 12);
    brow.rotation.z = sign * -0.08;
    // Neat sideburns connecting cleanly down into the beard
    ellipsoid(headGroup, mats.beard, [0.068, 0.132, 0.052], [sign * 0.178, -0.145, 0.092], 12);
  }
  // Clean single sculpted nose bridge (dignified natural silhouette)
  const nose = ellipsoid(headGroup, skin, [0.036, 0.068, 0.046], [0, -0.022, 0.238], 14);
  nose.rotation.x = -0.18;
  // Subtle warm lower lip peeking beneath neat mustache
  ellipsoid(headGroup, mats.lips, [0.048, 0.016, 0.022], [0, -0.138, 0.236], 10);

  // Full yet neatly rounded trimmed beard (smooth contoured ellipsoid wrap, no sharp cone)
  ellipsoid(headGroup, mats.beard, [0.212, 0.172, 0.170], [0, -0.200, 0.095], 20);
  ellipsoid(headGroup, mats.beard, [0.166, 0.138, 0.140], [0, -0.298, 0.105], 18);
  ellipsoid(headGroup, mats.beard, [0.106, 0.084, 0.092], [0, -0.356, 0.102], 14);

  // Neat parted curved mustache
  for (const sign of [-1, 1]) {
    const stache = ellipsoid(headGroup, mats.beard, [0.074, 0.023, 0.024], [sign * 0.054, -0.108, 0.238], 12);
    stache.rotation.z = sign * -0.16;
  }
}

/**
 * Builds one continuous parametric draped ghutrah/keffiyeh cloth covering crown,
 * back of head, temples, and flaring softly over the shoulders & upper back.
 * Guarantees >6cm clearance behind the skull (z <= -0.31 vs head back z = -0.234)
 * so ZERO skin ever pokes through from any camera angle or walk pose.
 */
function createContinuousGhutrah(headGroup, mat) {
  const uSegs = 40;
  const vSegs = 22;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs; // 0 = crown apex, 1 = lower draped hem over back/shoulders
    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      // Angle sweeps around the head from right-front temple (+faceEdge) -> back (PI) -> left-front (-faceEdge)
      // At crown (v < 0.30) it closes full 360 deg around the forehead!
      const faceOpen = Math.max(0, Math.min(1, (v - 0.24) / 0.16));
      const openHalf = faceOpen * 0.88; // front face opening half-angle (~50 deg each side)
      const angle = (openHalf) + u * (2 * PI - 2 * openHalf); // 0 = +Z front, PI = -Z back

      let y;
      let rx;
      let rz;
      let centerZ = -0.025;
      if (v <= 0.36) {
        // Crown dome cleanly arching over head top (y=0.365) down to temple/forehead brow (y=0.14)
        const t = v / 0.36;
        const phi = t * (PI * 0.48);
        rx = 0.015 + Math.sin(phi) * 0.285;
        rz = 0.015 + Math.sin(phi) * 0.300;
        y = 0.370 - (1 - Math.cos(phi)) * 0.215;
      } else {
        // Draped skirt sweeping past occiput (z <= -0.325!) and flaring cleanly over shoulders/upper back
        const t = (v - 0.36) / 0.64;
        const backWeight = (1 - Math.cos(angle)) * 0.5; // 0 near front, 1 at center back
        // Slight outward flare over shoulders/back with soft cloth bell curve
        const flare = Math.pow(t, 1.15);
        rx = 0.298 + flare * (0.14 + 0.04 * (1 - backWeight));
        rz = 0.312 + flare * (0.10 + 0.06 * backWeight);
        centerZ = -0.032 - flare * 0.055;
        // Back falls lower down shoulder blades; sides sweep forward down upper chest
        const maxDrop = 0.72 + backWeight * 0.22;
        y = 0.165 - t * maxDrop;
        // Sculpted natural vertical fabric ripples increasing toward hem
        const ripple = Math.sin(angle * 7.0) * 0.014 * flare + Math.cos(angle * 11.0 + 0.4) * 0.006 * flare;
        rx += ripple;
        rz += ripple;
      }

      // Soften front brow lip curve downward slightly at temples, never blocking eyes
      const x = Math.sin(angle) * rx;
      const z = centerZ + Math.cos(angle) * rz;

      positions.push(x, y, z);
      uvs.push(u * 2.1, 1.0 - v * 1.15);
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      indices.push(a, d, c, a, c, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return mesh(geometry, mat, headGroup);
}

function createScarf(headGroup, mats) {
  // Seamless continuous hood wrapping crown, occiput, temples, and flaring over shoulders & upper back
  createContinuousGhutrah(headGroup, mats.scarf);

  // Subtle folded front cheek-frame drapes resting cleanly clear of the shoulder cap & chest
  for (const sign of [-1, 1]) {
    addCurvedPanel(headGroup, mats.scarf,
      [[sign * 0.228, 0.16, 0.135], [sign * 0.295, 0.145, 0.02],
       [sign * 0.345, -0.44, 0.06], [sign * 0.208, -0.48, 0.185]],
      [0, 0, 0.55, 0.85],
      { uSegs: 6, vSegs: 8, curveOut: 0.042, ripple: 0.010 });
  }

  // Twin traditional black braided agal cords seated snugly on the crown with slight authentic tilt
  const agalGroup = new THREE.Group();
  agalGroup.position.set(0, 0.285, -0.025);
  agalGroup.rotation.x = -0.07;
  headGroup.add(agalGroup);

  for (const [height, rad] of [[-0.018, 0.264], [0.022, 0.252]]) {
    const ring = torus(agalGroup, mats.agal, rad, 0.025, 10, 32, [0, height, 0]);
    ring.rotation.x = PI / 2;
    ring.scale.z = 1.02;
  }
  // Rear agal knot & twin resting cords placed cleanly outside the back ghutrah slope
  ellipsoid(agalGroup, mats.agal, [0.036, 0.038, 0.028], [0, 0.002, -0.272], 10);
  roundLine(agalGroup, mats.agal, [-0.012, -0.01, -0.295], [-0.044, -0.22, -0.395], 0.009, 8);
  roundLine(agalGroup, mats.agal, [0.012, -0.01, -0.295], [0.044, -0.22, -0.395], 0.009, 8);
}

function createSeatedUpperRobe(body, profile, mat, { yStart = 0.87, yEnd = 1.06 } = {}) {
  const seated = mesh(
    createDrapedRobeGeometry(profile, { segments: 24, folds: 5, amplitude: 0.013, yStart, yEnd }),
    mat,
    body
  );
  seated.visible = false;
  return seated;
}

function makeSeatedLegs(group, legMat, shoeMat, skinMat, sandal = true) {
  const seatedGroup = new THREE.Group();
  seatedGroup.visible = false;
  group.add(seatedGroup);

  const hips = [];
  const knees = [];
  for (const sign of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(sign * 0.15, 0.95, 0.03);
    seatedGroup.add(hip);

    ellipsoid(hip, legMat, [0.145, 0.132, 0.145], [0, -0.02, 0], 12);
    cylinder(hip, legMat, 0.14, 0.118, 0.42, 14, [0, -0.21, 0]);

    const knee = new THREE.Group();
    knee.position.set(0, -0.42, 0);
    hip.add(knee);

    ellipsoid(knee, legMat, [0.118, 0.105, 0.118], [0, 0, 0.008], 12);
    cylinder(knee, legMat, 0.115, 0.088, 0.39, 14, [0, -0.195, 0]);
    ellipsoid(knee, shoeMat, [0.135, 0.072, 0.215], [0, -0.415, 0.075], 12);
    if (sandal) {
      ellipsoid(knee, skinMat, [0.095, 0.042, 0.135], [0, -0.376, 0.082], 10);
      ellipsoid(knee, shoeMat, [0.11, 0.02, 0.07], [0, -0.35, 0.10], 10);
    }

    hips.push(hip);
    knees.push(knee);
  }
  return { seatedGroup, hips, knees };
}

function newRig(group, robe, headPivot, armL, armR, legL, legR, kind, materials, seated = {}) {
  CHARACTER_MATERIALS.set(group, MATERIAL_ENTRIES.get(materials));
  const standingParts = seated.standingParts ?? [];
  const seatedParts = seated.seatedParts ?? [];
  const rig = {
    kind,
    torso: robe,
    headPivot,
    leftArmPivot: armL,
    rightArmPivot: armR,
    leftLegPivot: legL,
    rightLegPivot: legR,
    weaponSocket: armL.userData?.weaponSocket ?? armR.userData?.weaponSocket ?? null,
    handRSocket: armL.userData?.handRSocket ?? armR.userData?.handRSocket ?? null,
    leftHipPivotSeated: seated.hips?.[0] ?? null,
    rightHipPivotSeated: seated.hips?.[1] ?? null,
    leftKneePivot: seated.knees?.[0] ?? null,
    rightKneePivot: seated.knees?.[1] ?? null,
    seated: false,
    phase: 0,
    blend: 0,
    initialTorsoY: robe.position.y,
    initialHeadY: headPivot.position.y,
    setSeated(enabled) {
      const next = !!enabled;
      rig.seated = next;
      for (const p of standingParts) if (p) p.visible = !next;
      for (const p of seatedParts) if (p) p.visible = next;
      if (!next) {
        for (const h of seated.hips ?? []) h?.rotation.set(0, 0, 0);
        for (const k of seated.knees ?? []) k?.rotation.set(0, 0, 0);
      } else {
        legL.rotation.set(0, 0, 0);
        legR.rotation.set(0, 0, 0);
      }
    },
  };
  group.userData.campusRig = rig;
  Object.assign(group.userData, {
    leftArmPivot: armL,
    rightArmPivot: armR,
    leftLegPivot: legL,
    rightLegPivot: legR,
    walkTime: 0,
  });
  return group;
}

/**
 * Creates the Islamic University Hujur scholar 3D character.
 * Coordinate convention: local +Z is forward; soles at ground Y=0.
 * Raw height is 2.06 m (ghutrah top); default scale 0.88 yields ~1.813 m
 * (in-game createCharacterRig fallback scale 0.81 yields ~1.669 m).
 */
export function createHujurCharacter(options = {}) {
  const opt = {
    robeColor: '#eae8dc',
    skinColor: '#ba8667',
    scarfColor: '#b42b2d',
    beardColor: '#27201d',
    shoeColor: '#695844',
    scale: 0.88,
    ...options,
  };
  const mats = makeMaterials('hujur', opt);
  const group = new THREE.Group();
  group.name = 'Campus Story - Hujur';
  group.scale.setScalar(opt.scale);

  const body = new THREE.Group();
  group.add(body);
  const standingRobe = createRobe(body, mats);
  const seatedUpperRobe = createSeatedUpperRobe(body, [
    [0.0, 0.85],
    [0.415, 0.85],
    [0.41, 0.90],
    [0.39, 0.96],
    [0.378, 1.12],
    [0.375, 1.26],
    [0.355, 1.335],
    [0.31, 1.385],
    [0.23, 1.415],
    [0.16, 1.422],
    [0.0, 1.422],
  ], mats.robe);
  const leftArm = makeSleeve(body, mats.robe, mats.skin, -1, { cuffMat: mats.robeTrim, attachToolSockets: true });
  const rightArm = makeSleeve(body, mats.robe, mats.skin, 1, { cuffMat: mats.robeTrim });
  const leftLeg = makeFeet(group, mats.shoes, mats.skin, -1, true, mats.sole);
  const rightLeg = makeFeet(group, mats.shoes, mats.skin, 1, true, mats.sole);
  const seatedLegs = makeSeatedLegs(group, mats.robe, mats.shoes, mats.skin, true);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.69, 0);
  body.add(headGroup);

  createFace(headGroup, mats);
  createScarf(headGroup, mats);

  newRig(group, body, headGroup, leftArm, rightArm, leftLeg, rightLeg, 'hujur', mats, {
    standingParts: [standingRobe, leftLeg, rightLeg],
    seatedParts: [seatedUpperRobe, seatedLegs.seatedGroup],
    hips: seatedLegs.hips,
    knees: seatedLegs.knees,
  });
  return group;
}

/**
 * Creates the Islamic University Niqab student 3D character.
 */
export function createNiqabCharacter(options = {}) {
  const opt = {
    robeColor: '#161619',
    skinColor: '#c9a285',
    scarfColor: '#111115',
    beardColor: '#111115',
    shoeColor: '#29242a',
    scale: 0.88,
    ...options,
  };
  const m = makeMaterials('niqab', opt);
  const veil = standard(opt.scarfColor, 0.96, THREE.DoubleSide);
  const root = new THREE.Group();
  root.name = 'Campus Story - Niqab Student';
  root.scale.setScalar(opt.scale);

  const body = new THREE.Group();
  root.add(body);

  // Flowing modest abaya with graceful A-line hem and subtle draped pleats
  const robeProfile = [
    [0.0, 0.06],
    [0.47, 0.06],
    [0.525, 0.095],
    [0.51, 0.22],
    [0.48, 0.42],
    [0.44, 0.64],
    [0.40, 0.86],
    [0.365, 1.06],
    [0.352, 1.24],
    [0.335, 1.33],
    [0.285, 1.39],
    [0.21, 1.43],
    [0.145, 1.455],
    [0.0, 1.455],
  ];
  const standingAbaya = mesh(createDrapedRobeGeometry(robeProfile, { segments: 28, folds: 7, amplitude: 0.026, yStart: 0.075, yEnd: 1.06 }), m.robe, body);
  const seatedAbaya = createSeatedUpperRobe(body, [
    [0.0, 0.85],
    [0.40, 0.85],
    [0.398, 0.89],
    [0.365, 1.06],
    [0.352, 1.24],
    [0.335, 1.33],
    [0.285, 1.39],
    [0.21, 1.43],
    [0.145, 1.455],
    [0.0, 1.455],
  ], m.robe);

  // Natural draped shoulder shawl / khimar mantle uniting shoulders and upper chest smoothly
  createCurvedArcDrape(body, veil, {
    radiusTop: 0.235,
    radiusBottom: 0.398,
    height: 0.38,
    radialSegments: 24,
    heightSegments: 6,
    thetaStart: -PI,
    thetaLength: PI * 2,
    pos: [0, 1.28, 0],
    topCurve: 0.01,
    bottomCurve: 0.048,
    bulge: 0.068,
    foldCount: 5,
    foldAmp: 0.012,
  });

  const armL = makeSleeve(body, m.robe, m.robe, -1, { shoulderX: 0.335, shoulderY: 1.265, attachToolSockets: true });
  const armR = makeSleeve(body, m.robe, m.robe, 1, { shoulderX: 0.335, shoulderY: 1.265 });
  const legL = makeFeet(root, m.shoes, m.shoes, -1, false);
  const legR = makeFeet(root, m.shoes, m.shoes, 1, false);
  const seatedLegs = makeSeatedLegs(root, m.robe, m.shoes, m.shoes, false);

  const head = new THREE.Group();
  head.position.y = 1.66;
  body.add(head);

  // Sculpted hijab head wrap + soft layered crown fold
  ellipsoid(head, veil, [0.282, 0.32, 0.282], [0, 0.072, -0.012], 20);
  const crownFold = mesh(new THREE.SphereGeometry(0.292, 20, 12, 0, 2 * PI, 0, PI * 0.56), veil, head, 0, 0.115, -0.025);
  crownFold.scale.set(1.03, 0.96, 1.04);

  // Contoured recessed eye opening with natural skin curvature and expressive eyes
  const eyeBand = standard(opt.skinColor, 0.9);
  ellipsoid(head, eyeBand, [0.218, 0.112, 0.215], [0, 0.098, 0.068], 16);
  for (const s of [-1, 1]) {
    ellipsoid(head, m.eyeWhite, [0.048, 0.022, 0.016], [s * 0.095, 0.106, 0.272], 12);
    ellipsoid(head, m.eyes, [0.022, 0.022, 0.012], [s * 0.093, 0.106, 0.285], 12);
    ellipsoid(head, m.beard, [0.055, 0.011, 0.014], [s * 0.096, 0.143, 0.267], 10);
  }

  // Soft curved forehead / brow wrap framing the top of the contoured eye opening
  createCurvedArcDrape(head, veil, {
    radiusTop: 0.272,
    radiusBottom: 0.260,
    height: 0.145,
    radialSegments: 18,
    heightSegments: 3,
    thetaStart: -PI * 0.44,
    thetaLength: PI * 0.88,
    pos: [0, 0.228, 0.030],
    topCurve: 0.01,
    bottomCurve: -0.014,
    foldCount: 2,
    foldAmp: 0.005,
  });

  // Gracefully curved draped front niqab veil wrapping smoothly across cheeks and over chest
  createCurvedArcDrape(head, veil, {
    radiusTop: 0.252,
    radiusBottom: 0.368,
    height: 0.45,
    radialSegments: 20,
    heightSegments: 8,
    thetaStart: -PI * 0.45,
    thetaLength: PI * 0.90,
    pos: [0, -0.163, 0.042],
    topCurve: 0.012,
    bottomCurve: 0.038,
    bulge: 0.018,
    foldCount: 3,
    foldAmp: 0.014,
    taperBottomX: 0.92,
  });

  // Curved back khimar cascade wrapping gently around the sides and draping over the upper back
  createCurvedArcDrape(head, veil, {
    radiusTop: 0.258,
    radiusBottom: 0.44,
    height: 0.64,
    radialSegments: 22,
    heightSegments: 6,
    thetaStart: PI * 0.36,
    thetaLength: PI * 1.28,
    pos: [0, -0.22, -0.028],
    topCurve: 0.01,
    bottomCurve: 0.045,
    bulge: 0.025,
    foldCount: 4,
    foldAmp: 0.016,
  });

  newRig(root, body, head, armL, armR, legL, legR, 'niqab', m, {
    standingParts: [standingAbaya, legL, legR],
    seatedParts: [seatedAbaya, seatedLegs.seatedGroup],
    hips: seatedLegs.hips,
    knees: seatedLegs.knees,
  });
  return root;
}

/**
 * Animates a procedural character's gait, limbs, robe bobbing, and head sway.
 */
export function animateCharacterWalk(character, delta, speed = 0) {
  const rig = character?.userData?.campusRig;
  if (!rig || rig.seated) return;

  delta = Math.max(0, Math.min(Number(delta) || 0, 0.075));
  const moving = typeof speed === 'boolean' ? Number(speed) * 1.8 : Math.abs(Number(speed) || 0);
  const goal = Math.min(1, moving / 1.8);
  rig.blend += (goal - rig.blend) * (1 - Math.exp(-11 * delta));
  const stride = rig.blend;

  if (stride > 0.01) {
    rig.phase += delta * (6.5 + Math.min(6, moving * 1.5));
  }
  const s = Math.sin(rig.phase);
  const bounce = Math.abs(Math.sin(rig.phase)) * 0.018 * stride;

  rig.leftArmPivot.rotation.x = s * 0.37 * stride;
  rig.rightArmPivot.rotation.x = -s * 0.37 * stride;
  rig.leftLegPivot.rotation.x = -s * 0.41 * stride;
  rig.rightLegPivot.rotation.x = s * 0.41 * stride;
  rig.torso.position.y = rig.initialTorsoY + bounce;
  rig.headPivot.rotation.z = s * 0.02 * stride;
  rig.headPivot.rotation.x = 0.035 * stride;
  character.userData.walkTime = rig.phase;
}

/**
 * Helper: Moves an NPC smoothly toward a target point on the campus ground.
 */
export function moveCampusNPCTo(npc, target, delta, speed = 1.1) {
  const vector = new THREE.Vector3(target.x, npc.position.y, target.z).sub(npc.position);
  const dist = vector.length();
  if (dist < 0.12) return 0;
  const dir = vector.normalize();
  const step = Math.min(dist - 0.12, speed * Math.min(delta, 0.075));
  npc.position.addScaledVector(dir, step);
  npc.rotation.y = Math.atan2(dir.x, dir.z);
  return speed;
}
