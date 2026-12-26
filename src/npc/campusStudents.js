/**
 * Days in Islamic Uni | Procedural Normal-Proportioned Campus Students
 *
 * Clean, stylized-natural everyday university students wearing regular shirts & pants
 * (plus modest female student variants with hijab/long-sleeve top + pants or niqab abaya).
 * Local coordinate convention: +Z forward, soles resting strictly at Y = 0.
 * Shared immutable geometries and cached CanvasTextures keep draw overhead tiny.
 */
import * as THREE from 'three';
import { createNiqabCharacter, animateCharacterWalk, disposeCampusCharacter } from '../player/campusCharacters.js';

const PI = Math.PI;
const SHARED_GEOS = new Map();
const FABRIC_TEXTURES = new Map();

function cachedGeo(key, factory) {
  let geo = SHARED_GEOS.get(key);
  if (!geo) {
    geo = factory();
    SHARED_GEOS.set(key, geo);
  }
  return geo;
}

function getFabricTexture(pattern = 'solid', baseHex = '#ffffff', accentHex = '#d4dce6') {
  const key = `${pattern}:${baseHex}:${accentHex}`;
  if (FABRIC_TEXTURES.has(key)) return FABRIC_TEXTURES.get(key);
  if (typeof document === 'undefined') return null;
  try {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, size, size);

    if (pattern === 'stripe-v') {
      ctx.fillStyle = accentHex;
      for (let x = 0; x < size; x += 12) ctx.fillRect(x, 0, 3, size);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      for (let x = 6; x < size; x += 12) ctx.fillRect(x, 0, 1, size);
    } else if (pattern === 'stripe-h') {
      ctx.fillStyle = accentHex;
      for (let y = 0; y < size; y += 22) ctx.fillRect(0, y, size, 7);
    } else if (pattern === 'plaid') {
      ctx.fillStyle = accentHex;
      for (let x = 0; x < size; x += 32) ctx.fillRect(x, 0, 7, size);
      for (let y = 0; y < size; y += 32) ctx.fillRect(0, y, size, 7);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      for (let x = 16; x < size; x += 32) ctx.fillRect(x, 0, 2, size);
      for (let y = 16; y < size; y += 32) ctx.fillRect(0, y, size, 2);
    } else if (pattern === 'denim') {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let i = -size; i < size * 2; i += 6) {
        ctx.fillRect(i, 0, 1, size);
        ctx.fillRect(0, (i + size) % size, size, 1);
      }
      ctx.fillStyle = 'rgba(10,18,32,0.08)';
      for (let y = 0; y < size; y += 4) ctx.fillRect(0, y, size, 2);
    } else {
      // Fine cotton weave grain
      ctx.fillStyle = 'rgba(0,0,0,0.03)';
      for (let x = 0; x < size; x += 4) ctx.fillRect(x, 0, 1, size);
      ctx.fillStyle = 'rgba(255,255,255,0.04)';
      for (let y = 0; y < size; y += 4) ctx.fillRect(0, y, size, 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat?.set?.(2, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    FABRIC_TEXTURES.set(key, tex);
    return tex;
  } catch {
    return null;
  }
}

function makeMat(hex, roughness = 0.86, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.map ? 0xffffff : hex,
    map: opts.map ?? null,
    roughness,
    metalness: opts.metalness ?? 0,
    side: opts.side ?? THREE.FrontSide,
  });
  return mat;
}

function hexStr(n) {
  return `#${Number(n).toString(16).padStart(6, '0')}`;
}

function addPart(parent, geo, mat, x = 0, y = 0, z = 0, cast = true, receive = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = receive;
  parent.add(m);
  return m;
}

function makeScaledEllipsoid(parent, mat, rx, ry, rz, x, y, z, segs = 14) {
  const m = addPart(parent, cachedGeo(`sph:${segs}`, () => new THREE.SphereGeometry(1, segs, Math.max(10, segs - 2))), mat, x, y, z);
  m.scale.set(rx, ry, rz);
  return m;
}

function makeCyl(parent, mat, rTop, rBot, h, segs, x, y, z, scaleX = 1, scaleZ = 1) {
  const m = addPart(parent, cachedGeo(`cyl:${rTop}:${rBot}:${h}:${segs}`, () => new THREE.CylinderGeometry(rTop, rBot, h, segs)), mat, x, y, z);
  if (scaleX !== 1 || scaleZ !== 1) m.scale.set(scaleX, 1, scaleZ);
  return m;
}

function makeTorus(parent, mat, r, tube, rs, ts, x, y, z, rx = PI / 2, scaleZ = 1) {
  const m = addPart(parent, cachedGeo(`tor:${r}:${tube}:${rs}:${ts}`, () => new THREE.TorusGeometry(r, tube, rs, ts)), mat, x, y, z);
  m.rotation.x = rx;
  if (scaleZ !== 1) m.scale.y = scaleZ;
  return m;
}

function makeLatheTorso(key, profile, scaleZ = 0.62, segs = 24) {
  return cachedGeo(`lathe:${key}:${scaleZ}:${segs}`, () => {
    const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(pts, segs);
    g.scale(1, 1, scaleZ);
    g.computeVertexNormals();
    return g;
  });
}

function createBackpackGeo() {
  return cachedGeo('backpack-body', () => {
    const g = new THREE.BoxGeometry(0.28, 0.36, 0.125, 4, 4, 3);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Softly round corners and slightly taper top of backpack
      const ny = (y + 0.18) / 0.36;
      x *= 1 - 0.14 * ny * ny;
      const nx = x / 0.14;
      const edge = Math.max(0, nx * nx + ((y / 0.18) ** 2) - 0.9);
      if (z < 0) z += edge * 0.028;
      if (ny > 0.72) z -= (ny - 0.72) * 0.08 * (z > 0 ? 1 : -0.4);
      // Gentle convex rear face
      if (z < -0.02) z -= (1 - Math.min(1, nx * nx)) * (1 - Math.min(1, (y / 0.19) ** 2)) * 0.028;
      pos.setXYZ(i, x, y, z);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  });
}

function createBackpackStrapGeo(sign) {
  return cachedGeo(`bp-strap:${sign}`, () => {
    // Follows torso ellipse (rx≈0.18, rz≈0.125 at scaleZ=0.68) tightly with zero floating or side clipping.
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.095, 1.350, -0.118),
      new THREE.Vector3(sign * 0.118, 1.418, -0.020),
      new THREE.Vector3(sign * 0.118, 1.365, 0.088),
      new THREE.Vector3(sign * 0.118, 1.240, 0.110),
      new THREE.Vector3(sign * 0.128, 1.100, 0.098),
      new THREE.Vector3(sign * 0.168, 1.030, 0.022),
      new THREE.Vector3(sign * 0.148, 1.035, -0.105),
    ]);
    return new THREE.TubeGeometry(curve, 20, 0.013, 6, false);
  });
}

/**
 * Curated everyday university student appearance catalog.
 * Normal shirts (button-down short/long, polo, crew t-shirt) & regular jeans/chinos/dress pants,
 * plus modest female campus variants (hijab + modest shirt/pants, niqab abaya).
 */
export const CAMPUS_STUDENT_VARIANTS = Object.freeze([
  // 0: Light blue Oxford short-sleeve + dark navy chinos + side-part hair + clean-shaven + charcoal backpack
  { kind: 'male', shirtStyle: 'button-short', tucked: false, shirt: 0x7ba4c7, shirtPattern: 'stripe-v', shirtAccent: '#e6eff6', pants: 0x222e42, pantsPattern: 'solid', skin: 0xb9825a, hair: 0x1a1512, hairStyle: 'side-part', facialHair: 'clean', shoe: 0x2e343d, sole: 0xe6e3dc, bag: 0x3b424c, glasses: false },
  // 1: Crisp white long-sleeve button-down (tucked) + charcoal dress pants + brown belt + cropped hair + neat short beard
  { kind: 'male', shirtStyle: 'button-long', tucked: true, shirt: 0xedeae2, shirtPattern: 'solid', shirtAccent: '#dedad0', pants: 0x34383f, pantsPattern: 'solid', skin: 0xa66f48, hair: 0x1d1814, hairStyle: 'short-crop', facialHair: 'short-beard', shoe: 0x3a2a20, sole: 0x2b221c, belt: 0x3e2a1e, bag: null, glasses: true },
  // 2: Olive polo shirt + khaki chinos + swept-back hair + stubble + tan backpack
  { kind: 'male', shirtStyle: 'polo', tucked: false, shirt: 0x4f6647, shirtPattern: 'solid', shirtAccent: '#42563b', pants: 0x9c8b6e, pantsPattern: 'solid', skin: 0xc89068, hair: 0x221a14, hairStyle: 'swept-back', facialHair: 'stubble', shoe: 0x3b2f27, sole: 0xe3dfd6, bag: 0x6f5841, glasses: false },
  // 3: Modest female student — sage long-sleeve tunic shirt + charcoal wide pants + cream hijab + maroon bag
  { kind: 'female-hijab', shirt: 0x5c7d6d, shirtPattern: 'solid', shirtAccent: '#4f6d5e', pants: 0x2d323a, hijab: 0xdfd5c2, skin: 0xc28f6a, shoe: 0x2b272c, sole: 0xd8d3c9, bag: 0x6b323a },
  // 4: Burgundy crew-neck t-shirt + medium denim jeans + curly textured hair + clean-shaven + navy backpack
  { kind: 'male', shirtStyle: 'tshirt', tucked: false, shirt: 0x7d303c, shirtPattern: 'solid', shirtAccent: '#692631', pants: 0x355070, pantsPattern: 'denim', skin: 0x97603c, hair: 0x151210, hairStyle: 'textured-curly', facialHair: 'clean', shoe: 0x282c33, sole: 0xe8e5df, bag: 0x243447, glasses: false },
  // 5: Navy striped polo + stone/gray chinos + side-part hair + clean-shaven
  { kind: 'male', shirtStyle: 'polo', tucked: true, shirt: 0x284361, shirtPattern: 'stripe-h', shirtAccent: '#d9dfe6', pants: 0x6b6f75, pantsPattern: 'solid', skin: 0x8e5938, hair: 0x191512, hairStyle: 'side-part', facialHair: 'clean', shoe: 0x22252b, sole: 0xdbd8d0, belt: 0x231d19, bag: null, glasses: false },
  // 6: Subtle plaid long-sleeve shirt (untucked) + black jeans + swept-back hair + clean-shaven + olive backpack
  { kind: 'male', shirtStyle: 'button-long', tucked: false, shirt: 0xd4d9df, shirtPattern: 'plaid', shirtAccent: '#4a647c', pants: 0x23252a, pantsPattern: 'denim', skin: 0xc38c64, hair: 0x231c17, hairStyle: 'swept-back', facialHair: 'clean', shoe: 0x3d3632, sole: 0xe4e0d8, bag: 0x4b5c43, glasses: true },
  // 7: Authentic modest female niqab student (reuses upgraded createNiqabCharacter)
  { kind: 'female-niqab', robeColor: '#191a1f', scarfColor: '#121318', skinColor: '#c99f80', shoeColor: '#29242a' },
  // 8: Warm gray crew-neck t-shirt + olive chinos + short-crop hair + clean-shaven
  { kind: 'male', shirtStyle: 'tshirt', tucked: false, shirt: 0x767c84, shirtPattern: 'solid', shirtAccent: '#636970', pants: 0x48523d, pantsPattern: 'solid', skin: 0xad754e, hair: 0x1b1613, hairStyle: 'short-crop', facialHair: 'clean', shoe: 0x2b3440, sole: 0xe5e2db, bag: null, glasses: false },
  // 9: Muted mustard button-down short-sleeve + dark denim jeans + textured hair + stubble + black backpack
  { kind: 'male', shirtStyle: 'button-short', tucked: false, shirt: 0xbc9143, shirtPattern: 'solid', shirtAccent: '#a57c33', pants: 0x283a50, pantsPattern: 'denim', skin: 0x9e6641, hair: 0x181412, hairStyle: 'textured-curly', facialHair: 'stubble', shoe: 0x292522, sole: 0xdedad2, bag: 0x25282e, glasses: false },
  // 10: Modest female student — dusty navy shirt + beige pants + muted rose hijab
  { kind: 'female-hijab', shirt: 0x344a63, shirtPattern: 'solid', shirtAccent: '#2b3e54', pants: 0xbcb19b, hijab: 0x8d5e63, skin: 0xb6815c, shoe: 0x2c282b, sole: 0xdcd7cd, bag: 0x3e3a38 },
  // 11: Sage green button-down short-sleeve (tucked) + navy dress pants + short-crop hair + neat short beard
  { kind: 'male', shirtStyle: 'button-short', tucked: true, shirt: 0x67856d, shirtPattern: 'solid', shirtAccent: '#56725b', pants: 0x1f2836, pantsPattern: 'solid', skin: 0xc58e67, hair: 0x201813, hairStyle: 'short-crop', facialHair: 'short-beard', shoe: 0x3b2c22, sole: 0x2a211b, belt: 0x36261c, bag: 0x52453b, glasses: false },
]);

function addSneaker(parent, shoeMat, soleMat, sockMat, formal = false) {
  // Grounded strictly at world Y = 0 (knee pivot at 0.46 -> sole bottom at -0.46)
  const sole = makeCyl(parent, soleMat, 0.049, 0.050, 0.026, 14, 0, -0.447, 0.044, 0.96, 2.38);
  sole.castShadow = true;

  // Main upper shoe body seated cleanly on top of sole (-0.434)
  const upper = makeScaledEllipsoid(parent, shoeMat, 0.047, 0.036, 0.114, 0, -0.410, 0.043, 14);
  if (!formal) {
    // Crisp white sneaker toe cap accent
    makeScaledEllipsoid(parent, soleMat, 0.042, 0.021, 0.040, 0, -0.422, 0.122, 10);
  }
  // Ankle collar & subtle sock tuck inside pant hem
  makeCyl(parent, shoeMat, 0.042, 0.046, 0.036, 12, 0, -0.388, -0.008, 0.95, 1.12);
  makeCyl(parent, sockMat, 0.036, 0.037, 0.040, 10, 0, -0.365, -0.004, 0.95, 1.02);
  return upper;
}

function addMaleHeadAndHair(headPivot, mats, v) {
  // Natural oval adult head (~0.236m tall: chin y=0.0, crown y=0.236)
  makeScaledEllipsoid(headPivot, mats.skin, 0.095, 0.117, 0.104, 0, 0.118, 0, 18);

  // Ears positioned neatly at sides
  for (const s of [-1, 1]) {
    makeScaledEllipsoid(headPivot, mats.skin, 0.016, 0.029, 0.015, s * 0.094, 0.112, -0.006, 10);
    // Eyes
    makeScaledEllipsoid(headPivot, mats.eyeWhite, 0.018, 0.009, 0.007, s * 0.035, 0.127, 0.092, 10);
    makeScaledEllipsoid(headPivot, mats.eyeDark, 0.008, 0.009, 0.006, s * 0.034, 0.127, 0.098, 8);
    // Eyebrows
    const brow = makeScaledEllipsoid(headPivot, mats.hair, 0.022, 0.005, 0.006, s * 0.036, 0.149, 0.092, 8);
    brow.rotation.z = s * -0.06;
  }

  // Natural nose bridge & subtle warm lips
  const nose = makeScaledEllipsoid(headPivot, mats.skin, 0.013, 0.024, 0.017, 0, 0.100, 0.103, 10);
  nose.rotation.x = -0.15;
  makeScaledEllipsoid(headPivot, mats.lips, 0.018, 0.006, 0.008, 0, 0.060, 0.097, 8);

  // Optional clean thin eyeglasses
  if (v.glasses) {
    for (const s of [-1, 1]) {
      const rim = makeTorus(headPivot, mats.glasses, 0.023, 0.0026, 6, 18, s * 0.035, 0.127, 0.102, 0);
      rim.scale.y = 0.80;
      const temple = addPart(headPivot, cachedGeo('glass-temple', () => new THREE.BoxGeometry(0.003, 0.003, 0.11)), mats.glasses, s * 0.062, 0.130, 0.048, false);
      temple.rotation.y = s * -0.22;
    }
    addPart(headPivot, cachedGeo('glass-bridge', () => new THREE.BoxGeometry(0.022, 0.003, 0.003)), mats.glasses, 0, 0.130, 0.103, false);
  }

  // Varied hairstyles (seated cleanly around forehead & temples with zero floating rim)
  const capGeo = cachedGeo('hair-base-cap-v2', () => new THREE.SphereGeometry(0.102, 18, 12, 0, 2 * PI, 0, PI * 0.54));
  const cap = addPart(headPivot, capGeo, mats.hair, 0, 0.122, -0.008);
  cap.rotation.x = -0.22;
  cap.scale.set(0.98, 1.06, 1.05);

  // Back hair taper covering nape cleanly above collar
  const nape = makeScaledEllipsoid(headPivot, mats.hair, 0.088, 0.064, 0.052, 0, 0.108, -0.060, 12);
  nape.rotation.x = 0.2;

  if (v.hairStyle === 'side-part') {
    const wave = makeScaledEllipsoid(headPivot, mats.hair, 0.084, 0.036, 0.084, 0.016, 0.212, 0.010, 12);
    wave.rotation.z = -0.18;
    makeScaledEllipsoid(headPivot, mats.hair, 0.052, 0.028, 0.070, -0.040, 0.203, 0.008, 10);
  } else if (v.hairStyle === 'swept-back') {
    const quiff = makeScaledEllipsoid(headPivot, mats.hair, 0.080, 0.038, 0.080, 0, 0.216, 0.012, 12);
    quiff.rotation.x = -0.24;
    makeScaledEllipsoid(headPivot, mats.hair, 0.086, 0.030, 0.066, 0, 0.203, -0.032, 12);
  } else if (v.hairStyle === 'textured-curly') {
    const offsets = [
      [-0.044, 0.212, 0.028, 0.034], [0.0, 0.224, 0.032, 0.036], [0.045, 0.212, 0.024, 0.033],
      [-0.058, 0.200, -0.012, 0.033], [0.0, 0.222, -0.018, 0.038], [0.056, 0.201, -0.014, 0.033],
      [-0.032, 0.206, -0.052, 0.032], [0.032, 0.206, -0.052, 0.032],
    ];
    for (const [ox, oy, oz, r] of offsets) {
      makeScaledEllipsoid(headPivot, mats.hair, r, r * 0.85, r, ox, oy, oz, 8);
    }
  } else {
    // short-crop: clean subtle crown ridge hugging base cap
    makeScaledEllipsoid(headPivot, mats.hair, 0.090, 0.030, 0.088, 0, 0.204, -0.002, 12);
  }

  // Subtle sideburns on all male students
  for (const s of [-1, 1]) {
    makeScaledEllipsoid(headPivot, mats.hair, 0.011, 0.034, 0.018, s * 0.089, 0.114, 0.014, 8);
  }

  // Facial hair: MOSTLY clean-shaven; selective stubble or short neat beard
  if (v.facialHair === 'short-beard') {
    makeScaledEllipsoid(headPivot, mats.hair, 0.080, 0.052, 0.066, 0, 0.040, 0.038, 14);
    for (const s of [-1, 1]) {
      const stache = makeScaledEllipsoid(headPivot, mats.hair, 0.025, 0.008, 0.009, s * 0.018, 0.072, 0.097, 8);
      stache.rotation.z = s * -0.14;
    }
  } else if (v.facialHair === 'stubble') {
    const stubbleMat = makeMat(v.skin, 0.92);
    stubbleMat.color.lerp(new THREE.Color(v.hair), 0.36);
    makeScaledEllipsoid(headPivot, stubbleMat, 0.076, 0.044, 0.062, 0, 0.041, 0.039, 12);
    headPivot.userData.extraMats = [stubbleMat];
  }
}

function addFemaleHijabHead(headPivot, mats) {
  // Smooth continuous sculpted hijab wrap leaving face/eyes cleanly visible with zero clipping
  makeScaledEllipsoid(headPivot, mats.skin, 0.090, 0.110, 0.096, 0, 0.115, 0.010, 16);

  // Expressive eyes, brows, nose, lips
  for (const s of [-1, 1]) {
    makeScaledEllipsoid(headPivot, mats.eyeWhite, 0.017, 0.0085, 0.007, s * 0.033, 0.123, 0.097, 10);
    makeScaledEllipsoid(headPivot, mats.eyeDark, 0.0075, 0.0085, 0.006, s * 0.032, 0.123, 0.103, 8);
    const brow = makeScaledEllipsoid(headPivot, mats.brow, 0.020, 0.004, 0.005, s * 0.034, 0.144, 0.097, 8);
    brow.rotation.z = s * -0.05;
  }
  makeScaledEllipsoid(headPivot, mats.skin, 0.011, 0.020, 0.015, 0, 0.098, 0.106, 8);
  makeScaledEllipsoid(headPivot, mats.lips, 0.017, 0.0055, 0.007, 0, 0.062, 0.100, 8);

  // Smooth crown & rear hijab dome completely covering hair & nape (>2cm clearance)
  makeScaledEllipsoid(headPivot, mats.hijab, 0.114, 0.128, 0.118, 0, 0.126, -0.014, 20);
  // Soft rounded forehead arch framing top of face opening
  const browBand = makeTorus(headPivot, mats.hijab, 0.092, 0.022, 8, 22, 0, 0.115, 0.044, 0.06, 1.18);
  browBand.scale.z = 0.85;
  // Soft draped neck/shoulder collar wrap tucked seamlessly onto upper chest
  const wrapGeo = cachedGeo('hijab-collar-wrap', () => {
    const pts = [
      [0.096, 0.040],
      [0.118, 0.00],
      [0.150, -0.055],
      [0.178, -0.108],
      [0.184, -0.130],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(pts, 22);
    g.scale(1.06, 1, 0.84);
    g.computeVertexNormals();
    return g;
  });
  addPart(headPivot, wrapGeo, mats.hijab, 0, 0.012, -0.005);
}

function addArticulatedArm(body, sign, mats, { longSleeve = false } = {}) {
  const shoulder = new THREE.Group();
  shoulder.position.set(sign * 0.198, 1.352, 0);
  shoulder.rotation.z = sign * 0.065; // Relaxed natural arm hang (NOT flared A-pose!)
  body.add(shoulder);

  // Smooth fitted shoulder cap tucked neatly into sloped shirt yoke (no epaulette bump)
  makeScaledEllipsoid(shoulder, mats.shirt, 0.052, 0.052, 0.052, -sign * 0.012, -0.008, 0, 14);

  if (longSleeve) {
    makeCyl(shoulder, mats.shirt, 0.050, 0.043, 0.275, 14, 0, -0.138, 0);
  } else {
    // Neat short sleeve terminating mid-bicep with subtle hem band
    makeCyl(shoulder, mats.shirt, 0.051, 0.047, 0.185, 14, 0, -0.092, 0);
    makeTorus(shoulder, mats.shirtTrim, 0.0475, 0.005, 6, 16, 0, -0.184, 0);
    makeCyl(shoulder, mats.skin, 0.043, 0.039, 0.105, 12, 0, -0.228, 0);
  }

  const elbow = new THREE.Group();
  elbow.position.set(0, -0.274, 0);
  elbow.rotation.x = -0.14; // Subtle natural resting elbow flex
  shoulder.add(elbow);

  if (longSleeve) {
    makeScaledEllipsoid(elbow, mats.shirt, 0.045, 0.044, 0.045, 0, 0, 0, 12);
    makeCyl(elbow, mats.shirt, 0.044, 0.036, 0.225, 14, 0, -0.112, 0);
    makeCyl(elbow, mats.shirtTrim, 0.038, 0.037, 0.028, 14, 0, -0.230, 0);
    makeCyl(elbow, mats.skin, 0.028, 0.026, 0.026, 10, 0, -0.252, 0);
  } else {
    makeScaledEllipsoid(elbow, mats.skin, 0.040, 0.040, 0.040, 0, 0, 0, 12);
    makeCyl(elbow, mats.skin, 0.039, 0.031, 0.245, 12, 0, -0.122, 0);
  }

  // Sculpted hand & thumb
  makeScaledEllipsoid(elbow, mats.skin, 0.030, 0.046, 0.022, 0, -0.278, 0.006, 12);
  makeScaledEllipsoid(elbow, mats.skin, 0.012, 0.024, 0.012, -sign * 0.022, -0.262, 0.020, 8);

  return { shoulder, elbow };
}

function addArticulatedLeg(body, sign, mats, { formal = false } = {}) {
  const hip = new THREE.Group();
  hip.position.set(sign * 0.094, 0.86, 0);
  body.add(hip);

  // Smooth hip cap tucked cleanly inside pelvis
  makeScaledEllipsoid(hip, mats.pants, 0.077, 0.076, 0.077, 0, 0, 0, 12);
  // Thigh cylinder
  makeCyl(hip, mats.pants, 0.077, 0.061, 0.40, 16, 0, -0.20, 0);

  const knee = new THREE.Group();
  knee.position.set(0, -0.40, 0);
  hip.add(knee);

  makeScaledEllipsoid(knee, mats.pants, 0.061, 0.060, 0.061, 0, 0, 0, 12);
  makeCyl(knee, mats.pants, 0.060, 0.049, 0.365, 16, 0, -0.184, 0);
  // Subtle neat pant hem cuff
  makeTorus(knee, mats.pantsHem, 0.0505, 0.005, 6, 16, 0, -0.356, 0);

  addSneaker(knee, mats.shoe, mats.sole, mats.sock, formal);
  return { hip, knee };
}

function addBackpack(body, mat, strapMat) {
  const pack = addPart(body, createBackpackGeo(), mat, 0, 1.195, -0.172);
  pack.castShadow = true;
  // Subtle front zip pocket
  addPart(body, cachedGeo('bp-pocket', () => new THREE.BoxGeometry(0.20, 0.16, 0.032)), strapMat, 0, 1.135, -0.238);
  // Top grab handle loop
  const handle = makeTorus(body, strapMat, 0.036, 0.007, 6, 14, 0, 1.385, -0.158, 0.15);
  handle.scale.y = 0.65;
  // Curved shoulder straps hugging shoulder arc cleanly with zero clipping
  for (const s of [-1, 1]) {
    addPart(body, createBackpackStrapGeo(s), strapMat, 0, 0, 0);
  }
}

/**
 * Build one clean, normal-proportioned campus student character (shirt & pants,
 * or modest female student variant). Returns a THREE.Group whose `userData.studentRig`
 * supports smooth walking, idle, conversation gesture, lookYaw, and reaction animations.
 */
export function createCampusStudentCharacter(variantIndex = 0, options = {}) {
  const v = options.variant ?? CAMPUS_STUDENT_VARIANTS[((variantIndex % CAMPUS_STUDENT_VARIANTS.length) + CAMPUS_STUDENT_VARIANTS.length) % CAMPUS_STUDENT_VARIANTS.length];

  // Reuse upgraded Niqab student for authentic modest campus diversity
  if (v.kind === 'female-niqab') {
    const niqab = createNiqabCharacter({
      robeColor: v.robeColor ?? '#191a1f',
      scarfColor: v.scarfColor ?? '#121318',
      skinColor: v.skinColor ?? '#c99f80',
      shoeColor: v.shoeColor ?? '#29242a',
      scale: options.scale ?? 0.80,
    });
    niqab.name = 'campus-student-niqab';
    niqab.userData.isCampusCharacter = true;
    return niqab;
  }

  const isFemaleHijab = v.kind === 'female-hijab';
  const group = new THREE.Group();
  group.name = `campus-student-${v.kind}-${variantIndex}`;
  const scale = options.scale ?? (isFemaleHijab ? 0.94 : 0.985 + (Math.abs(variantIndex) % 3) * 0.02);
  group.scale.setScalar(scale);

  const ownedMaterials = [];
  const track = (m) => { ownedMaterials.push(m); return m; };

  const shirtTex = getFabricTexture(v.shirtPattern ?? 'solid', hexStr(v.shirt), v.shirtAccent ?? '#d8dce2');
  const pantsTex = getFabricTexture(v.pantsPattern ?? 'solid', hexStr(v.pants), '#1f2c3f');
  const shirtTrimColor = new THREE.Color(v.shirt).multiplyScalar(0.86);
  const pantsHemColor = new THREE.Color(v.pants).multiplyScalar(0.84);
  const lipColor = new THREE.Color(v.skin).lerp(new THREE.Color(0x8e4c44), 0.42);

  const mats = {
    shirt: track(makeMat(v.shirt, 0.86, { map: shirtTex })),
    shirtTrim: track(makeMat(shirtTrimColor.getHex(), 0.88)),
    pants: track(makeMat(v.pants, 0.90, { map: pantsTex })),
    pantsHem: track(makeMat(pantsHemColor.getHex(), 0.92)),
    skin: track(makeMat(v.skin, 0.80)),
    hair: track(makeMat(v.hair ?? 0x1a1512, 0.92)),
    brow: track(makeMat(v.hair ?? 0x201a16, 0.92)),
    hijab: track(makeMat(v.hijab ?? 0xdfd5c2, 0.90, { side: THREE.DoubleSide })),
    eyeWhite: track(makeMat(0xf4f0e8, 0.42)),
    eyeDark: track(makeMat(0x1b1614, 0.25)),
    lips: track(makeMat(lipColor.getHex(), 0.78)),
    shoe: track(makeMat(v.shoe ?? 0x2d323b, 0.72)),
    sole: track(makeMat(v.sole ?? 0xe4e1da, 0.88)),
    sock: track(makeMat(0xe7e5df, 0.90)),
    belt: track(makeMat(v.belt ?? 0x2d2018, 0.58)),
    buckle: track(makeMat(0xc4c0b4, 0.32, { metalness: 0.78 })),
    button: track(makeMat(0xedeae2, 0.50)),
    glasses: track(makeMat(0x2a2d33, 0.35, { metalness: 0.65 })),
  };

  const body = new THREE.Group();
  group.add(body);

  // Pelvis / hips in pants material (tucked cleanly inside untucked shirt hem with zero poke-through)
  makeScaledEllipsoid(body, mats.pants, 0.156, 0.096, 0.092, 0, 0.892, 0, 18);

  if (isFemaleHijab) {
    // Modest well-proportioned long-sleeve university shirt/tunic down to mid-thigh (y = 0.69..1.45)
    const tunicGeo = makeLatheTorso('female-tunic-v2', [
      [0.0, 0.69],
      [0.218, 0.69],
      [0.222, 0.74],
      [0.208, 0.88],
      [0.178, 1.04],
      [0.176, 1.18],
      [0.188, 1.32],
      [0.184, 1.39],
      [0.145, 1.434],
      [0.080, 1.450],
      [0.0, 1.450],
    ], 0.68, 24);
    addPart(body, tunicGeo, mats.shirt, 0, 0, 0);
    makeTorus(body, mats.shirtTrim, 0.216, 0.006, 6, 24, 0, 0.70, 0).scale.y = 0.68;
  } else if (v.tucked) {
    // Tucked button-down / polo meeting neat leather belt + buckle cleanly at waist
    const tuckedGeo = makeLatheTorso('male-tucked-v2', [
      [0.0, 0.942],
      [0.156, 0.942],
      [0.168, 1.06],
      [0.186, 1.24],
      [0.198, 1.34],
      [0.188, 1.402],
      [0.136, 1.440],
      [0.082, 1.454],
      [0.0, 1.454],
    ], 0.65, 24);
    addPart(body, tuckedGeo, mats.shirt, 0, 0, 0);
    // Leather belt + buckle
    makeCyl(body, mats.belt, 0.162, 0.164, 0.036, 22, 0, 0.960, 0, 1.0, 0.68);
    addPart(body, cachedGeo('belt-buckle', () => new THREE.BoxGeometry(0.044, 0.038, 0.014)), mats.buckle, 0, 0.960, 0.114);
  } else {
    // Untucked waist-length regular shirt / polo / t-shirt (clears pelvis with zero poke-through!)
    const untuckedGeo = makeLatheTorso('male-untucked-v2', [
      [0.0, 0.840],
      [0.178, 0.840],
      [0.182, 0.878],
      [0.178, 0.96],
      [0.176, 1.07],
      [0.188, 1.24],
      [0.198, 1.34],
      [0.188, 1.402],
      [0.136, 1.440],
      [0.082, 1.454],
      [0.0, 1.454],
    ], 0.68, 24);
    addPart(body, untuckedGeo, mats.shirt, 0, 0, 0);
    makeTorus(body, mats.shirtTrim, 0.177, 0.005, 6, 24, 0, 0.848, 0).scale.y = 0.68;
  }

  // Neck seated cleanly inside collar
  makeCyl(body, mats.skin, 0.049, 0.055, 0.10, 14, 0, 1.475, 0);

  // Shirt neckline / collar & front placket details
  if (!isFemaleHijab) {
    const placketZ = v.tucked ? 0.123 : 0.129;
    const buttonZ = placketZ + 0.007;
    if (v.shirtStyle === 'button-short' || v.shirtStyle === 'button-long') {
      // Turned-down shirt collar
      const collar = makeTorus(body, mats.shirtTrim, 0.072, 0.016, 8, 22, 0, 1.454, 0.002, PI / 2, 0.88);
      collar.rotation.x = PI / 2 + 0.06;
      // Front center button placket hugging chest curve (+Z)
      const placketTopY = 1.430;
      const placketBotY = v.tucked ? 0.985 : 0.878;
      const placketH = placketTopY - placketBotY;
      addPart(body, cachedGeo(`placket:${placketH.toFixed(3)}`, () => new THREE.BoxGeometry(0.028, placketH, 0.012)), mats.shirtTrim, 0, (placketTopY + placketBotY) * 0.5, placketZ);
      for (let by = placketBotY + 0.07; by < placketTopY - 0.03; by += 0.085) {
        makeScaledEllipsoid(body, mats.button, 0.006, 0.006, 0.004, 0, by, buttonZ, 6);
      }
      // Left chest pocket welt
      addPart(body, cachedGeo('chest-pocket', () => new THREE.BoxGeometry(0.058, 0.066, 0.010)), mats.shirtTrim, 0.086, 1.275, placketZ - 0.009);
    } else if (v.shirtStyle === 'polo') {
      makeTorus(body, mats.shirtTrim, 0.072, 0.017, 8, 22, 0, 1.454, 0.002, PI / 2, 0.88);
      addPart(body, cachedGeo('polo-placket', () => new THREE.BoxGeometry(0.026, 0.135, 0.012)), mats.shirtTrim, 0, 1.365, placketZ);
      makeScaledEllipsoid(body, mats.button, 0.006, 0.006, 0.004, 0, 1.40, buttonZ, 6);
      makeScaledEllipsoid(body, mats.button, 0.006, 0.006, 0.004, 0, 1.35, buttonZ, 6);
    } else {
      // Crew-neck t-shirt ribbed trim
      makeTorus(body, mats.shirtTrim, 0.069, 0.012, 8, 20, 0, 1.448, 0.002, PI / 2, 0.88);
    }
  }

  // Arms & legs
  const longSleeve = isFemaleHijab || v.shirtStyle === 'button-long';
  const formalShoe = Boolean(v.belt);
  const armL = addArticulatedArm(body, 1, mats, { longSleeve });
  const armR = addArticulatedArm(body, -1, mats, { longSleeve });
  const legL = addArticulatedLeg(body, 1, mats, { formal: formalShoe });
  const legR = addArticulatedLeg(body, -1, mats, { formal: formalShoe });

  // Head & face
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.505, 0);
  body.add(headPivot);

  if (isFemaleHijab) {
    addFemaleHijabHead(headPivot, mats);
  } else {
    addMaleHeadAndHair(headPivot, mats, v);
    if (headPivot.userData.extraMats) {
      ownedMaterials.push(...headPivot.userData.extraMats);
      delete headPivot.userData.extraMats;
    }
  }

  // Optional neat rounded backpack with shoulder straps hugging shirt cleanly
  if (v.bag != null) {
    const bagMat = track(makeMat(v.bag, 0.88));
    const bagStrapColor = new THREE.Color(v.bag).multiplyScalar(0.72);
    const strapMat = track(makeMat(bagStrapColor.getHex(), 0.90));
    addBackpack(body, bagMat, strapMat);
  }

  group.userData.studentRig = {
    body,
    headPivot,
    armL,
    armR,
    legL,
    legR,
    phase: (Math.abs(variantIndex) * 1.37) % (PI * 2),
    blend: 0,
    ownedMaterials,
  };
  return group;
}

/**
 * Smooth articulated walk/idle/gesture/reaction updater for procedural campus students.
 */
export function updateCampusStudent(model, dt, {
  speed = 0,
  elapsed = 0,
  id = 0,
  conversation = false,
  lookYawOffset = 0,
  reactionState = 'idle',
  reactionBlend = 0,
  reactionTime = 0,
  reactionDuration = 0.01,
  reactionStrength = 1,
} = {}) {
  if (!model) return;
  if (model.userData?.campusRig) {
    animateCharacterWalk(model, dt, speed);
    const cRig = model.userData.campusRig;
    const stumble = reactionState === 'stumble'
      ? Math.sin((1 - reactionTime / Math.max(0.01, reactionDuration)) * PI) * reactionStrength
      : 0;
    model.position.y = reactionBlend * 0.23 - stumble * 0.045;
    model.rotation.x = stumble * 0.36;
    model.rotation.z = reactionBlend * 1.28 + stumble * 0.18;
    if (cRig.headPivot) cRig.headPivot.rotation.y = THREE.MathUtils.clamp(lookYawOffset, -0.65, 0.65);
    return;
  }

  const rig = model.userData?.studentRig;
  if (!rig) return;
  const safeDt = Math.max(0, Math.min(Number(dt) || 0, 0.075));
  const moving = Math.abs(Number(speed) || 0);
  const goal = Math.min(1, moving / 1.45);
  rig.blend += (goal - rig.blend) * (1 - Math.exp(-10 * safeDt));
  const stride = rig.blend;

  if (stride > 0.01) {
    rig.phase += safeDt * (6.2 + Math.min(5.0, moving * 2.2));
  }
  const s = Math.sin(rig.phase);
  const c = Math.cos(rig.phase);
  const bob = Math.abs(s) * 0.022 * stride + Math.sin(elapsed * 1.9 + id * 0.7) * 0.005 * (1 - stride);

  const stumble = reactionState === 'stumble'
    ? Math.sin((1 - reactionTime / Math.max(0.01, reactionDuration)) * PI) * reactionStrength
    : 0;

  // Legs with natural knee bend on backward swing
  rig.legL.hip.rotation.x = -s * 0.44 * stride + stumble * 0.35;
  rig.legR.hip.rotation.x = s * 0.44 * stride - stumble * 0.30;
  rig.legL.knee.rotation.x = Math.max(0, c) * 0.42 * stride + reactionBlend * 0.55;
  rig.legR.knee.rotation.x = Math.max(0, -c) * 0.42 * stride + reactionBlend * 0.45;

  // Counter-swinging arms with subtle elbow bend
  rig.armL.shoulder.rotation.x = s * 0.36 * stride - stumble * 0.45;
  rig.armR.shoulder.rotation.x = -s * 0.36 * stride - stumble * 0.35;
  rig.armL.elbow.rotation.x = -0.14 - Math.max(0, -s) * 0.34 * stride;
  rig.armR.elbow.rotation.x = -0.14 - Math.max(0, s) * 0.34 * stride;

  if (conversation && reactionState === 'idle' && stride < 0.15) {
    const targetArm = id % 2 === 0 ? rig.armL : rig.armR;
    const gesture = Math.sin(elapsed * 2.4 + id) * 0.14;
    targetArm.shoulder.rotation.x = -0.52 - gesture;
    targetArm.elbow.rotation.x = -0.68 + gesture * 0.6;
  }

  // Torso bob, slight forward walk lean, shoulder counter-twist, reaction pose
  rig.body.position.y = bob + reactionBlend * 0.22 - stumble * 0.04;
  rig.body.rotation.x = 0.03 * stride + stumble * 0.34;
  rig.body.rotation.y = s * 0.05 * stride;
  rig.body.rotation.z = reactionBlend * 1.25 + stumble * 0.16;

  // Subtle head stabilization + look tracking
  rig.headPivot.rotation.y = THREE.MathUtils.clamp(lookYawOffset, -0.65, 0.65);
  rig.headPivot.rotation.x = -0.02 * stride;
}

/**
 * Dispose only per-student cloned materials; shared immutable geometries and fabric
 * textures remain cached for reuse by other students.
 */
export function disposeCampusStudent(model) {
  if (!model) return;
  if (model.userData?.campusRig) {
    disposeCampusCharacter(model);
    return;
  }
  const rig = model.userData?.studentRig;
  if (!rig) return;
  for (const mat of rig.ownedMaterials ?? []) {
    mat?.dispose?.();
  }
  rig.ownedMaterials = [];
  model.clear?.();
}
