import * as THREE from 'three';

const DEFAULT_COLOR_TOLERANCE_SQ = 0.0008;

function toColorList(entries = []) {
  const list = Array.isArray(entries) ? entries : [entries];
  return list
    .filter((entry) => entry != null)
    .map((entry) => (entry instanceof THREE.Color ? entry.clone() : new THREE.Color(entry)));
}

function matchesAnyColor(r, g, b, targets, tolSq = DEFAULT_COLOR_TOLERANCE_SQ) {
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const dr = r - t.r;
    const dg = g - t.g;
    const db = b - t.b;
    if (dr * dr + dg * dg + db * db < tolSq) return true;
  }
  return false;
}

/**
 * Creates a 3-material PBR set for procedural campus landmarks:
 * - wall: matte masonry/plaster/brick (FrontSide, accepts normal/roughness maps)
 * - glass: low-roughness reflective glazing (FrontSide, ready for interiorParallax)
 * - metal: semi-metallic mullions, railings, frames, louvers (DoubleSide)
 */
export function createLandmarkMaterialSet({
  wallRoughness = 0.85,
  wallMetalness = 0.0,
  wallEnvMapIntensity = 0.32,
  wallSide = THREE.FrontSide,
  wallMaps = null,
  normalScale = 0.45,
  glassRoughness = 0.08,
  glassMetalness = 0.25,
  glassEnvMapIntensity = 1.35,
  glassSide = THREE.FrontSide,
  metalRoughness = 0.35,
  metalMetalness = 0.65,
  metalEnvMapIntensity = 0.9,
  metalSide = THREE.DoubleSide,
} = {}) {
  const wall = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: wallRoughness,
    metalness: wallMetalness,
    envMapIntensity: wallEnvMapIntensity,
    side: wallSide,
    normalMap: wallMaps?.normalMap ?? null,
    roughnessMap: wallMaps?.roughnessMap ?? null,
  });
  if (wall.normalMap && wall.normalScale) {
    wall.normalScale.set(normalScale, normalScale);
  }

  const glass = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: glassRoughness,
    metalness: glassMetalness,
    envMapIntensity: glassEnvMapIntensity,
    side: glassSide,
  });

  const metal = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: metalRoughness,
    metalness: metalMetalness,
    envMapIntensity: metalEnvMapIntensity,
    side: metalSide,
  });

  return { wall, glass, metal };
}

function buildBucketGeometry(bucket, { hasUv, hasGlass, hasSeed }) {
  if (!bucket.pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(bucket.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(bucket.norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(bucket.col, 3));
  if (hasUv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(bucket.uv, 2));
  if (hasGlass) geo.setAttribute('aGlass', new THREE.Float32BufferAttribute(bucket.aGlass, 1));
  if (hasSeed) geo.setAttribute('aWinSeed', new THREE.Float32BufferAttribute(bucket.aWinSeed, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Partitions a single vertex-colored landmark BufferGeometry into separate
 * wall, glass, and metal BufferGeometries so each surface renders with real PBR
 * roughness/metalness contrast. Preserves uv, aGlass, and aWinSeed attributes.
 */
export function partitionLandmarkGeometry(
  sourceGeometry,
  {
    glassColors = [],
    metalColors = [],
    useGlassAttr = true,
    verticalGlassOnly = true,
    colorToleranceSq = DEFAULT_COLOR_TOLERANCE_SQ,
    bakePlinthAO = false,
    aoFloorY = 0,
    aoHeight = 0.85,
    aoMin = 0.78,
  } = {}
) {
  if (!sourceGeometry?.getAttribute?.('position')) {
    return { wall: null, glass: null, metal: null, counts: { wall: 0, glass: 0, metal: 0 } };
  }

  const geometry = sourceGeometry.index ? sourceGeometry.toNonIndexed() : sourceGeometry;
  const posAttr = geometry.getAttribute('position');
  const normAttr = geometry.getAttribute('normal');
  const colAttr = geometry.getAttribute('color');
  const uvAttr = geometry.getAttribute('uv') ?? null;
  const glassAttr = geometry.getAttribute('aGlass') ?? null;
  const seedAttr = geometry.getAttribute('aWinSeed') ?? null;

  const hasUv = Boolean(uvAttr);
  const hasGlass = Boolean(glassAttr);
  const hasSeed = Boolean(seedAttr);

  const glassTargets = toColorList(glassColors);
  const metalTargets = toColorList(metalColors);

  const makeBucket = () => ({ pos: [], norm: [], col: [], uv: [], aGlass: [], aWinSeed: [] });
  const buckets = { wall: makeBucket(), glass: makeBucket(), metal: makeBucket() };

  const count = posAttr.count;
  const safeAoHeight = Math.max(0.05, aoHeight);

  for (let i = 0; i + 2 < count; i += 3) {
    const ny = normAttr ? normAttr.getY(i) : 0;
    const cr = colAttr ? colAttr.getX(i) : 1;
    const cg = colAttr ? colAttr.getY(i) : 1;
    const cb = colAttr ? colAttr.getZ(i) : 1;

    const attrIsGlass = useGlassAttr && hasGlass && glassAttr.getX(i) > 0.5;
    const colorIsGlass =
      glassTargets.length > 0 &&
      (!verticalGlassOnly || Math.abs(ny) < 0.35) &&
      matchesAnyColor(cr, cg, cb, glassTargets, colorToleranceSq);
    const isGlass = attrIsGlass || colorIsGlass;

    const isMetal =
      !isGlass &&
      metalTargets.length > 0 &&
      matchesAnyColor(cr, cg, cb, metalTargets, colorToleranceSq);

    const key = isGlass ? 'glass' : isMetal ? 'metal' : 'wall';
    const b = buckets[key];

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const vx = posAttr.getX(idx);
      const vy = posAttr.getY(idx);
      const vz = posAttr.getZ(idx);
      b.pos.push(vx, vy, vz);

      if (normAttr) {
        b.norm.push(normAttr.getX(idx), normAttr.getY(idx), normAttr.getZ(idx));
      } else {
        b.norm.push(0, 1, 0);
      }

      let r = colAttr ? colAttr.getX(idx) : 1;
      let g = colAttr ? colAttr.getY(idx) : 1;
      let bl = colAttr ? colAttr.getZ(idx) : 1;
      if (bakePlinthAO && key === 'wall') {
        const t = Math.max(0, Math.min(1, (vy - aoFloorY) / safeAoHeight));
        const ao = aoMin + (1 - aoMin) * t * t * (3 - 2 * t);
        r *= ao;
        g *= ao;
        bl *= ao;
      }
      b.col.push(r, g, bl);

      if (hasUv) b.uv.push(uvAttr.getX(idx), uvAttr.getY(idx));
      if (hasGlass) b.aGlass.push(key === 'glass' ? 1.0 : 0.0);
      if (hasSeed) b.aWinSeed.push(seedAttr.getX(idx), seedAttr.getY(idx));
    }
  }

  if (geometry !== sourceGeometry) geometry.dispose();

  const wall = buildBucketGeometry(buckets.wall, { hasUv, hasGlass, hasSeed });
  const glass = buildBucketGeometry(buckets.glass, { hasUv, hasGlass, hasSeed });
  const metal = buildBucketGeometry(buckets.metal, { hasUv, hasGlass, hasSeed });

  return {
    wall,
    glass,
    metal,
    counts: {
      wall: buckets.wall.pos.length / 3,
      glass: buckets.glass.pos.length / 3,
      metal: buckets.metal.pos.length / 3,
    },
  };
}

/**
 * Convenience builder that partitions a landmark geometry into up to 3 named meshes
 * (`${namePrefix}-wall`, `${namePrefix}-glass`, `${namePrefix}-metal`) with shared disposal.
 */
export function buildLandmarkMeshSet(
  namePrefix,
  sourceGeometry,
  { partition = {}, materials: materialOptions = {}, castShadow = true, receiveShadow = true } = {}
) {
  const parts = partitionLandmarkGeometry(sourceGeometry, partition);
  const mats = createLandmarkMaterialSet(materialOptions);
  const meshes = {};
  const ownedGeometries = [];
  const ownedMaterials = [];

  for (const key of ['wall', 'glass', 'metal']) {
    const geo = parts[key];
    if (!geo) {
      mats[key].dispose();
      continue;
    }
    const mesh = new THREE.Mesh(geo, mats[key]);
    mesh.name = `${namePrefix}-${key}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    meshes[key] = mesh;
    ownedGeometries.push(geo);
    ownedMaterials.push(mats[key]);
  }

  let disposed = false;
  return {
    meshes,
    meshList: Object.values(meshes),
    geometries: ownedGeometries,
    materials: ownedMaterials,
    counts: parts.counts,
    drawCalls: ownedGeometries.length,
    vertexCount: parts.counts.wall + parts.counts.glass + parts.counts.metal,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const geo of ownedGeometries) geo.dispose();
      for (const mat of ownedMaterials) mat.dispose();
    },
  };
}

/**
 * Creates a crisp CanvasTexture entrance signboard (returns null in headless Node tests).
 */
export function createLandmarkSignboard({
  title,
  subtitle = '',
  bgColor = '#1c3b2e',
  textColor = '#f7f4eb',
  accentColor = '#d4af37',
  width = 512,
  height = 128,
} = {}) {
  if (typeof document === 'undefined' || !title) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, width - 12, height - 12);

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = subtitle ? 'bold 34px sans-serif' : 'bold 40px sans-serif';
    ctx.fillText(title, width / 2, subtitle ? height * 0.38 : height * 0.5);

    if (subtitle) {
      ctx.fillStyle = accentColor;
      ctx.font = 'bold 24px sans-serif';
      ctx.fillText(subtitle, width / 2, height * 0.72);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } catch {
    return null;
  }
}
