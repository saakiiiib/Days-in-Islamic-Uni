import * as THREE from 'three';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function periodicHash(ix, iy, period, seed = 1337) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(period, 1442695041) + Math.imul(seed, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(u, v, period, seed = 1337) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = periodicHash(ix, iy, period, seed);
  const n10 = periodicHash(ix + 1, iy, period, seed);
  const n01 = periodicHash(ix, iy + 1, period, seed);
  const n11 = periodicHash(ix + 1, iy + 1, period, seed);
  return (n00 + (n10 - n00) * sx) * (1 - sy) + (n01 + (n11 - n01) * sx) * sy;
}

function clampByte(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

function makeCanvas(width, height) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext?.('2d');
    if (!ctx) return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

function finalizeTexture(canvas, {
  srgb = false,
  repeat = [1, 1],
  clamp = false,
  anisotropy = 4,
} = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Converts a periodic float heightfield [0..1] into a tangent-space normal + height alpha RGBA DataTexture/CanvasTexture. */
function buildNormalHeightTexture(height, size, strength = 2.8, anisotropy = 4) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const img = holder.ctx.createImageData(size, size);
  const data = img.data;
  const sample = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nx = -dx;
      const ny = dy;
      const nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      data[idx] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte((nz * inv * 0.5 + 0.5) * 255);
      data[idx + 3] = clampByte(height[y * size + x] * 255);
    }
  }
  holder.ctx.putImageData(img, 0, 0);
  return finalizeTexture(holder.canvas, { srgb: false, anisotropy });
}

/** 1. Checkered red/cream brick plaza PBR set (DIU Immersive 1.0 inspired + IU terracotta palette). */
export function createCheckeredBrickTextures(size = 512, anisotropy = 4) {
  const albedoC = makeCanvas(size, size);
  const ormC = makeCanvas(size, size);
  if (!albedoC || !ormC) return null;

  const imgA = albedoC.ctx.createImageData(size, size);
  const imgO = ormC.ctx.createImageData(size, size);
  const height = new Float32Array(size * size);
  const tiles = 8;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const tx = Math.floor(u * tiles);
      const ty = Math.floor(v * tiles);
      const fx = u * tiles - tx;
      const fy = v * tiles - ty;
      const isRed = (tx + ty) % 2 === 0;
      const groutDist = Math.min(fx, 1 - fx, fy, 1 - fy);
      const grout = Math.max(0, Math.min(1, (0.065 - groutDist) / 0.032));
      const grain = periodicValueNoise(u, v, 32, 41) * 0.65 + periodicValueNoise(u, v, 64, 79) * 0.35;
      const tileVar = periodicHash(tx, ty, tiles, 901) - 0.5;
      const edgeBevel = Math.max(0, Math.min(1, (groutDist - 0.05) / 0.06));
      const h = (1 - grout) * (0.68 + edgeBevel * 0.24 + (grain - 0.5) * 0.14 + tileVar * 0.06);
      height[y * size + x] = Math.max(0, Math.min(1, h));

      let r, g, b;
      if (isRed) {
        r = 166 + tileVar * 26 + (grain - 0.5) * 20;
        g = 82 + tileVar * 16 + (grain - 0.5) * 14;
        b = 64 + tileVar * 12 + (grain - 0.5) * 12;
      } else {
        r = 228 + tileVar * 18 + (grain - 0.5) * 16;
        g = 219 + tileVar * 16 + (grain - 0.5) * 16;
        b = 204 + tileVar * 14 + (grain - 0.5) * 14;
      }
      // Recessed sandy mortar joints with subtle moss tint
      const mr = 148 + (grain - 0.5) * 20;
      const mg = 140 + (grain - 0.5) * 20;
      const mb = 122 + (grain - 0.5) * 18;
      r = r * (1 - grout) + mr * grout;
      g = g * (1 - grout) + mg * grout;
      b = b * (1 - grout) + mb * grout;

      const idx = (y * size + x) * 4;
      imgA.data[idx] = clampByte(r);
      imgA.data[idx + 1] = clampByte(g);
      imgA.data[idx + 2] = clampByte(b);
      imgA.data[idx + 3] = 255;

      const ao = 1 - grout * 0.42;
      const rough = Math.max(0.55, Math.min(0.98, 0.72 + grout * 0.24 + (grain - 0.5) * 0.12));
      imgO.data[idx] = clampByte(ao * 255);
      imgO.data[idx + 1] = clampByte(rough * 255);
      imgO.data[idx + 2] = 0;
      imgO.data[idx + 3] = clampByte(height[y * size + x] * 255);
    }
  }
  albedoC.ctx.putImageData(imgA, 0, 0);
  ormC.ctx.putImageData(imgO, 0, 0);

  return {
    map: finalizeTexture(albedoC.canvas, { srgb: true, anisotropy }),
    normalMap: buildNormalHeightTexture(height, size, 3.6, anisotropy),
    ormMap: finalizeTexture(ormC.canvas, { srgb: false, anisotropy }),
  };
}

/** 2. Authentic IU Shahid Minar circular alpana mandala painted on terracotta brick (`shahid-minar-02.jpg`). */
export function createShahidMinarAlpanaTextures(size = 1024, anisotropy = 4) {
  const holder = makeCanvas(size, size);
  const bumpHolder = makeCanvas(size, size);
  if (!holder || !bumpHolder) return null;
  const { canvas, ctx } = holder;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const R = size * 0.47;

  // Base weathered terracotta brick grid beneath the painted alpana
  ctx.fillStyle = '#995542';
  ctx.fillRect(0, 0, size, size);
  const rng = mulberry32(21021952);
  const bw = size / 24;
  const bh = size / 48;
  for (let row = 0; row < 48; row++) {
    const offset = (row % 2) * (bw * 0.5);
    for (let col = -1; col < 25; col++) {
      const tone = Math.round((rng() - 0.5) * 28);
      ctx.fillStyle = `rgb(${clampByte(152 + tone)}, ${clampByte(82 + tone * 0.55)}, ${clampByte(63 + tone * 0.45)})`;
      ctx.fillRect(col * bw + offset + 1.2, row * bh + 1.2, bw - 2.4, bh - 2.4);
    }
  }

  // Paint vibrant Bangladeshi alpana lotus mandala (inspired directly by shahid-minar-02.jpg)
  ctx.save();
  ctx.translate(cx, cy);

  const drawPetalRing = (count, innerR, outerR, widthFrac, fill, stroke = '#f8f5ec', lw = size * 0.006, innerDot = null) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, -innerR);
      const midR = (innerR + outerR) * 0.52;
      const spread = ((outerR - innerR) * widthFrac);
      ctx.quadraticCurveTo(spread, -midR, 0, -outerR);
      ctx.quadraticCurveTo(-spread, -midR, 0, -innerR);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      if (innerDot) {
        ctx.beginPath();
        ctx.arc(0, -midR, lw * 1.45, 0, Math.PI * 2);
        ctx.fillStyle = innerDot;
        ctx.fill();
      }
      ctx.restore();
    }
  };

  // Outer sweeping crimson/pink teardrop petals
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.99, 0, Math.PI * 2);
  ctx.strokeStyle = '#f8f3e6';
  ctx.lineWidth = size * 0.009;
  ctx.stroke();

  drawPetalRing(24, R * 0.72, R * 0.97, 0.44, '#e64d56', '#faf7ef', size * 0.0055, '#ffe066');
  drawPetalRing(24, R * 0.74, R * 0.89, 0.25, '#f29a3a', '#fff8eb', size * 0.003);

  // Mid cobalt-blue / teal / emerald geometric band
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.71, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(42, 72, 130, 0.90)';
  ctx.fill();
  ctx.lineWidth = size * 0.008;
  ctx.strokeStyle = '#f8f5ec';
  ctx.stroke();

  const colors = ['#e54e2e', '#f2b724', '#2a9d6e', '#5664b8'];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    ctx.save();
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -R * 0.46);
    ctx.quadraticCurveTo(R * 0.14, -R * 0.60, 0, -R * 0.70);
    ctx.quadraticCurveTo(-R * 0.14, -R * 0.60, 0, -R * 0.46);
    ctx.closePath();
    ctx.fillStyle = colors[i % colors.length];
    ctx.fill();
    ctx.lineWidth = size * 0.005;
    ctx.strokeStyle = '#fcf9f0';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -R * 0.59, R * 0.025, 0, Math.PI * 2);
    ctx.fillStyle = '#fff9eb';
    ctx.fill();
    ctx.restore();
  }

  // White lace ring & inner marigold ring
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.45, 0, Math.PI * 2);
  ctx.fillStyle = '#f5f1e4';
  ctx.fill();
  drawPetalRing(12, R * 0.25, R * 0.43, 0.48, '#38a85c', '#ffffff', size * 0.0045, '#ffd046');
  drawPetalRing(12, R * 0.14, R * 0.30, 0.42, '#f07428', '#fff8eb', size * 0.004, '#ffffff');

  // Radiant central red/gold lotus core
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.16, 0, Math.PI * 2);
  ctx.fillStyle = '#1e7b5a';
  ctx.fill();
  ctx.lineWidth = size * 0.006;
  ctx.strokeStyle = '#fff9ee';
  ctx.stroke();

  drawPetalRing(8, R * 0.04, R * 0.14, 0.55, '#ffd13f', '#fffdf5', size * 0.003);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.055, 0, Math.PI * 2);
  ctx.fillStyle = '#dc2626';
  ctx.fill();
  ctx.lineWidth = size * 0.004;
  ctx.strokeStyle = '#fffdf5';
  ctx.stroke();
  ctx.restore();

  // Subtle brick mortar bleed-through so paint looks genuinely hand-brushed onto bricks
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = '#4e2d24';
  ctx.lineWidth = Math.max(1, size / 512);
  for (let row = 0; row < 48; row++) {
    ctx.beginPath();
    ctx.moveTo(0, row * bh);
    ctx.lineTo(size, row * bh);
    ctx.stroke();
  }
  ctx.restore();

  // Heightfield matching brick mortar joints for relief shading
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / bh);
    const fy = (y - row * bh) / bh;
    const offset = (row % 2) * (bw * 0.5);
    for (let x = 0; x < size; x++) {
      const fx = (((x - offset) % bw) + bw) % bw / bw;
      const d = Math.min(fx, 1 - fx, fy, 1 - fy);
      const mortar = Math.max(0, Math.min(1, (0.08 - d) / 0.05));
      height[y * size + x] = (1 - mortar) * 0.85 + 0.1 * periodicValueNoise(x / size, y / size, 32, 11);
    }
  }

  return {
    map: finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy }),
    normalMap: buildNormalHeightTexture(height, size, 2.8, anisotropy),
  };
}

/** 3. Weathered Bangladeshi running-bond red brick (Auditorium/TSCC, Shahid Monument, boundary walls). */
export function createWeatheredBrickTextures(size = 512, anisotropy = 4) {
  const albedoC = makeCanvas(size, size);
  const ormC = makeCanvas(size, size);
  if (!albedoC || !ormC) return null;
  const imgA = albedoC.ctx.createImageData(size, size);
  const imgO = ormC.ctx.createImageData(size, size);
  const height = new Float32Array(size * size);
  const rows = 12;
  const cols = 6;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = Math.floor(v * rows);
    const fy = v * rows - row;
    const uShift = (row % 2) * 0.5;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = (u * cols + uShift) % cols;
      const col = Math.floor(cu);
      const fx = cu - col;
      const mortar = Math.max(
        Math.max(0, Math.min(1, (0.085 - Math.min(fy, 1 - fy)) / 0.04)),
        Math.max(0, Math.min(1, (0.045 - Math.min(fx, 1 - fx)) / 0.025)),
      );
      const n = periodicValueNoise(u, v, 24, 303) * 0.6 + periodicValueNoise(u, v, 64, 507) * 0.4;
      const tileVar = periodicHash(col, row, cols, 617) - 0.5;
      const h = (1 - mortar) * (0.72 + (n - 0.5) * 0.2 + tileVar * 0.08);
      height[y * size + x] = Math.max(0, Math.min(1, h));

      let r = 160 + tileVar * 44 + (n - 0.5) * 28;
      let g = 82 + tileVar * 22 + (n - 0.5) * 18;
      let b = 62 + tileVar * 16 + (n - 0.5) * 14;
      // Mortar joint
      r = r * (1 - mortar) + (178 + (n - 0.5) * 16) * mortar;
      g = g * (1 - mortar) + (168 + (n - 0.5) * 16) * mortar;
      b = b * (1 - mortar) + (152 + (n - 0.5) * 14) * mortar;

      const idx = (y * size + x) * 4;
      imgA.data[idx] = clampByte(r);
      imgA.data[idx + 1] = clampByte(g);
      imgA.data[idx + 2] = clampByte(b);
      imgA.data[idx + 3] = 255;

      const ao = 1 - mortar * 0.48;
      const rough = Math.max(0.65, Math.min(0.98, 0.84 + mortar * 0.12 + (n - 0.5) * 0.1));
      imgO.data[idx] = clampByte(ao * 255);
      imgO.data[idx + 1] = clampByte(rough * 255);
      imgO.data[idx + 2] = 0;
      imgO.data[idx + 3] = clampByte(height[y * size + x] * 255);
    }
  }
  albedoC.ctx.putImageData(imgA, 0, 0);
  ormC.ctx.putImageData(imgO, 0, 0);
  return {
    map: finalizeTexture(albedoC.canvas, { srgb: true, anisotropy }),
    normalMap: buildNormalHeightTexture(height, size, 3.8, anisotropy),
    ormMap: finalizeTexture(ormC.canvas, { srgb: false, anisotropy }),
  };
}

/** 4. Trowel-stippled weathered plaster normal/roughness set (tints cleanly via vertex colors). */
export function createPaintedPlasterTextures(size = 256, anisotropy = 4) {
  const albedoC = makeCanvas(size, size);
  const ormC = makeCanvas(size, size);
  if (!albedoC || !ormC) return null;
  const imgA = albedoC.ctx.createImageData(size, size);
  const imgO = ormC.ctx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const stipple = periodicValueNoise(u, v, 32, 101) * 0.5 + periodicValueNoise(u, v, 64, 211) * 0.5;
      const macro = periodicValueNoise(u, v, 8, 313);
      const streak = periodicValueNoise(u * 1.0, v * 0.15, 16, 709);
      const stain = Math.max(0, (streak - 0.62) * 0.6) * (0.35 + 0.65 * Math.pow(v, 1.4));
      const h = 0.5 + (stipple - 0.5) * 0.25 + (macro - 0.5) * 0.15;
      height[y * size + x] = Math.max(0, Math.min(1, h));

      const base = 242 - stain * 36 + (macro - 0.5) * 14 + (stipple - 0.5) * 8;
      const idx = (y * size + x) * 4;
      imgA.data[idx] = clampByte(base + 2);
      imgA.data[idx + 1] = clampByte(base);
      imgA.data[idx + 2] = clampByte(base - 4);
      imgA.data[idx + 3] = 255;

      imgO.data[idx] = clampByte((0.92 - stain * 0.16) * 255);
      imgO.data[idx + 1] = clampByte((0.86 + (stipple - 0.5) * 0.1) * 255);
      imgO.data[idx + 2] = 0;
      imgO.data[idx + 3] = 255;
    }
  }
  albedoC.ctx.putImageData(imgA, 0, 0);
  ormC.ctx.putImageData(imgO, 0, 0);
  return {
    map: finalizeTexture(albedoC.canvas, { srgb: true, anisotropy }),
    normalMap: buildNormalHeightTexture(height, size, 1.6, anisotropy),
    ormMap: finalizeTexture(ormC.canvas, { srgb: false, anisotropy }),
  };
}

/** 5. Royal palm bark texture with ringed grey segments + whitewashed lower trunk band (`hall-khaleda-zia-road-01.jpg`). */
export function createPalmBarkTexture(size = 256, anisotropy = 4) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = 1 - y / size; // 0 = bottom ground, 1 = top beneath crownshaft
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const ring = 0.5 + 0.5 * Math.sin(v * Math.PI * 38 + periodicValueNoise(u, v, 8, 55) * 1.4);
      const n = periodicValueNoise(u, v, 24, 99);
      let r = 132 + ring * 26 + (n - 0.5) * 20;
      let g = 130 + ring * 24 + (n - 0.5) * 18;
      let b = 120 + ring * 22 + (n - 0.5) * 18;
      // Authentic IU whitewashed lower trunk band + terracotta stripe accent
      if (v < 0.24) {
        r = 232 + (n - 0.5) * 12;
        g = 228 + (n - 0.5) * 12;
        b = 216 + (n - 0.5) * 10;
      } else if (v < 0.28) {
        r = 158; g = 62; b = 46;
      }
      const idx = (y * size + x) * 4;
      img.data[idx] = clampByte(r);
      img.data[idx + 1] = clampByte(g);
      img.data[idx + 2] = clampByte(b);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy });
}

/**
 * 6. 4-Quadrant Alpha-Cut Foliage Card Atlas (`512x512` RGBA):
 * - Top-Left  (u 0..0.5, v 0.5..1.0): Rain-tree / Mango leafy branch cluster
 * - Top-Right (u 0.5..1.0, v 0.5..1.0): Krishnachura feathery bipinnate green leaf frond
 * - Bot-Left  (u 0..0.5, v 0..0.5): Krishnachura fiery scarlet-orange blossom cluster
 * - Bot-Right (u 0.5..1.0, v 0..0.5): Royal palm serrated pinnate frond blade
 */
export function createFoliageCardAtlas(size = 512, anisotropy = 4) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  ctx.clearRect(0, 0, size, size);
  const half = size * 0.5;
  const rng = mulberry32(88421);

  // Q0 Top-Left: Mango / Rain-tree dense ovate leaf cluster
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, half, half); ctx.clip();
  ctx.strokeStyle = '#3d2f22';
  ctx.lineWidth = size * 0.008;
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI * 0.5 + (i - 2.5) * 0.42;
    ctx.beginPath();
    ctx.moveTo(half * 0.5, half * 0.92);
    ctx.lineTo(half * 0.5 + Math.cos(a) * half * 0.36, half * 0.5 + Math.sin(a) * half * 0.32);
    ctx.stroke();
  }
  for (let i = 0; i < 46; i++) {
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * half * 0.40;
    const lx = half * 0.5 + Math.cos(ang) * rad;
    const ly = half * 0.48 + Math.sin(ang) * rad * 0.88;
    const lw = half * (0.058 + rng() * 0.048);
    const ll = lw * (1.75 + rng() * 0.55);
    const rot = Math.atan2(ly - half * 0.65, lx - half * 0.5) + (rng() - 0.5) * 0.6;
    const shade = 0.72 + (1 - Math.hypot(lx - half * 0.5, ly - half * 0.42) / (half * 0.55)) * 0.42;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.moveTo(-ll * 0.5, 0);
    ctx.quadraticCurveTo(0, -lw, ll * 0.5, 0);
    ctx.quadraticCurveTo(0, lw, -ll * 0.5, 0);
    ctx.fillStyle = `rgb(${clampByte((58 + rng() * 34) * shade)}, ${clampByte((118 + rng() * 44) * shade)}, ${clampByte((42 + rng() * 20) * shade)})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(148, 198, 92, 0.35)`;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-ll * 0.35, 0); ctx.lineTo(ll * 0.4, 0); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Q1 Top-Right: Krishnachura feathery bipinnate fern-like leaf spray
  ctx.save();
  ctx.beginPath(); ctx.rect(half, 0, half, half); ctx.clip();
  ctx.translate(half, 0);
  const sprays = 7;
  for (let s = 0; s < sprays; s++) {
    const a = -Math.PI * 0.5 + (s - 3) * 0.28;
    const len = half * (0.68 + (s % 2) * 0.14);
    const ex = half * 0.5 + Math.cos(a) * len * 0.55;
    const ey = half * 0.90 + Math.sin(a) * len * 0.85;
    ctx.strokeStyle = '#3f5a2a';
    ctx.lineWidth = size * 0.005;
    ctx.beginPath(); ctx.moveTo(half * 0.5, half * 0.92); ctx.lineTo(ex, ey); ctx.stroke();
    const pairs = 11;
    for (let p = 2; p <= pairs; p++) {
      const t = p / pairs;
      const px = half * 0.5 + (ex - half * 0.5) * t;
      const py = half * 0.92 + (ey - half * 0.92) * t;
      const leafL = half * 0.088 * (1 - t * 0.44);
      for (const side of [-1, 1]) {
        const la = a + side * 1.18;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(la);
        ctx.fillStyle = `rgb(${clampByte(54 + rng() * 34)}, ${clampByte(128 + rng() * 44)}, ${clampByte(38 + rng() * 20)})`;
        ctx.beginPath();
        ctx.ellipse(leafL * 0.5, 0, leafL * 0.52, leafL * 0.145, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  ctx.restore();

  // Q2 Bottom-Left: Krishnachura fiery scarlet-orange flame blossom cluster
  ctx.save();
  ctx.beginPath(); ctx.rect(0, half, half, half); ctx.clip();
  ctx.translate(0, half);
  // Subtle green leaflet backing
  for (let i = 0; i < 24; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * half * 0.36;
    ctx.fillStyle = `rgb(${clampByte(44 + rng() * 24)}, ${clampByte(104 + rng() * 34)}, ${clampByte(34 + rng() * 18)})`;
    ctx.beginPath();
    ctx.ellipse(half * 0.5 + Math.cos(a) * r, half * 0.52 + Math.sin(a) * r, half * 0.07, half * 0.024, a, 0, Math.PI * 2);
    ctx.fill();
  }
  // Clustered 5-petal scarlet/vermilion/orange flame flowers
  for (let f = 0; f < 30; f++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * half * 0.36;
    const fx = half * 0.5 + Math.cos(a) * r;
    const fy = half * 0.50 + Math.sin(a) * r;
    const pr = half * (0.042 + rng() * 0.032);
    const isOrange = rng() > 0.35;
    for (let p = 0; p < 5; p++) {
      const pa = (p / 5) * Math.PI * 2 + rng() * 0.3;
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(pa);
      ctx.fillStyle = isOrange
        ? `rgb(${clampByte(238 + rng() * 17)}, ${clampByte(68 + rng() * 52)}, ${clampByte(18 + rng() * 18)})`
        : `rgb(${clampByte(216 + rng() * 28)}, ${clampByte(32 + rng() * 28)}, ${clampByte(20 + rng() * 16)})`;
      ctx.beginPath();
      ctx.ellipse(pr * 0.72, 0, pr * 0.75, pr * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#ffe05a';
    ctx.beginPath(); ctx.arc(fx, fy, pr * 0.22, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // Q3 Bottom-Right: Royal palm pinnate serrated frond blade (vertical stem bottom->top)
  ctx.save();
  ctx.beginPath(); ctx.rect(half, half, half, half); ctx.clip();
  ctx.translate(half, half);
  ctx.strokeStyle = '#4e7c34';
  ctx.lineWidth = size * 0.012;
  ctx.beginPath(); ctx.moveTo(half * 0.5, half * 0.98); ctx.lineTo(half * 0.5, half * 0.04); ctx.stroke();
  const leaflets = 26;
  for (let i = 0; i < leaflets; i++) {
    const t = i / (leaflets - 1);
    const y = half * (0.94 - t * 0.88);
    const envelope = Math.sin(t * Math.PI * 0.92 + 0.12);
    const span = half * 0.44 * (0.28 + 0.72 * envelope);
    for (const side of [-1, 1]) {
      ctx.fillStyle = `rgb(${clampByte(50 + t * 38 + rng() * 18)}, ${clampByte(116 + t * 44 + rng() * 22)}, ${clampByte(40 + rng() * 16)})`;
      ctx.beginPath();
      ctx.moveTo(half * 0.5, y + half * 0.010);
      ctx.quadraticCurveTo(half * 0.5 + side * span * 0.55, y - half * 0.022, half * 0.5 + side * span, y - half * 0.068 * (0.5 + 0.5 * t));
      ctx.quadraticCurveTo(half * 0.5 + side * span * 0.55, y + half * 0.002, half * 0.5, y - half * 0.006);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();

  return finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy });
}

/** 7. Flower & Grass-Tuft Alpha-Cut Atlas (`256x256` RGBA): left half = marigold cluster, right half = grass blades. */
export function createAccentFloraAtlas(size = 256, anisotropy = 4) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  ctx.clearRect(0, 0, size, size);
  const half = size * 0.5;
  const rng = mulberry32(44192);

  // Left half: lush green base + vibrant orange/gold marigolds (`lake-01.jpg`)
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, half, size); ctx.clip();
  for (let i = 0; i < 20; i++) {
    const x = half * (0.15 + rng() * 0.7);
    const h = size * (0.35 + rng() * 0.35);
    ctx.strokeStyle = `rgb(${clampByte(42 + rng() * 28)}, ${clampByte(110 + rng() * 38)}, ${clampByte(36 + rng() * 16)})`;
    ctx.lineWidth = size * 0.016;
    ctx.beginPath();
    ctx.moveTo(half * 0.5 + (rng() - 0.5) * half * 0.28, size);
    ctx.quadraticCurveTo(x, size - h * 0.5, x + (rng() - 0.5) * half * 0.2, size - h);
    ctx.stroke();
  }
  for (let b = 0; b < 9; b++) {
    const bx = half * (0.20 + rng() * 0.60);
    const by = size * (0.20 + rng() * 0.44);
    const br = half * (0.13 + rng() * 0.08);
    const isGold = rng() > 0.74;
    for (let p = 0; p < 10; p++) {
      const a = (p / 10) * Math.PI * 2 + rng() * 0.3;
      ctx.fillStyle = isGold
        ? `rgb(${clampByte(250)}, ${clampByte(188 + rng() * 44)}, ${clampByte(22 + rng() * 20)})`
        : `rgb(${clampByte(242 + rng() * 13)}, ${clampByte(96 + rng() * 58)}, ${clampByte(12 + rng() * 18)})`;
      ctx.beginPath();
      ctx.arc(bx + Math.cos(a) * br * 0.45, by + Math.sin(a) * br * 0.45, br * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = isGold ? '#d97706' : '#c2410c';
    ctx.beginPath(); ctx.arc(bx, by, br * 0.22, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  // Right half: natural curved grass blades
  ctx.save();
  ctx.beginPath(); ctx.rect(half, 0, half, size); ctx.clip();
  ctx.translate(half, 0);
  for (let i = 0; i < 16; i++) {
    const bx = half * (0.12 + rng() * 0.76);
    const tipX = bx + (rng() - 0.5) * half * 0.45;
    const tipY = size * (0.08 + rng() * 0.42);
    const w = half * (0.032 + rng() * 0.025);
    const grad = ctx.createLinearGradient(0, size, 0, tipY);
    grad.addColorStop(0, '#2a5a26');
    grad.addColorStop(0.55, '#4f8c35');
    grad.addColorStop(1, rng() > 0.35 ? '#85be48' : '#a8c84e');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - w, size);
    ctx.quadraticCurveTo((bx + tipX) * 0.5 - w * 0.4, (size + tipY) * 0.52, tipX, tipY);
    ctx.quadraticCurveTo((bx + tipX) * 0.5 + w * 0.5, (size + tipY) * 0.52, bx + w, size);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  return finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy });
}

/** 8. Stochastic lit-window emissive texture (`256x256` RGBA): warm tungsten + occasional cool office glow. */
export function createWindowEmissiveTexture(size = 256) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  ctx.fillStyle = '#070a0f';
  ctx.fillRect(0, 0, size, size);
  const rng = mulberry32(90210);
  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const roll = rng();
      if (roll < 0.44) continue; // Dark unlit window
      const warm = roll < 0.88;
      const bright = 0.65 + rng() * 0.35;
      const x = c * cw + 3;
      const y = r * ch + 3;
      const w = cw - 6;
      const h = ch - 6;
      const grad = ctx.createLinearGradient(0, y, 0, y + h);
      if (warm) {
        grad.addColorStop(0, `rgb(${clampByte(255 * bright)}, ${clampByte(212 * bright)}, ${clampByte(132 * bright)})`);
        grad.addColorStop(1, `rgb(${clampByte(230 * bright)}, ${clampByte(152 * bright)}, ${clampByte(72 * bright)})`);
      } else {
        grad.addColorStop(0, `rgb(${clampByte(195 * bright)}, ${clampByte(226 * bright)}, ${clampByte(255 * bright)})`);
        grad.addColorStop(1, `rgb(${clampByte(142 * bright)}, ${clampByte(188 * bright)}, ${clampByte(235 * bright)})`);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
      // Subtle curtain / blind silhouette
      ctx.fillStyle = 'rgba(22, 16, 12, 0.32)';
      if (rng() > 0.45) ctx.fillRect(x, y, w * (0.18 + rng() * 0.16), h);
      if (rng() > 0.55) ctx.fillRect(x + w * 0.72, y, w * 0.28, h);
    }
  }
  return finalizeTexture(canvas, { srgb: true });
}

/** 9. Radial soft contact / blob shadow texture for grounding characters, bikes & vehicles. */
export function createSoftBlobShadowTexture(size = 128) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(10, 16, 12, 0.62)');
  grad.addColorStop(0.50, 'rgba(10, 16, 12, 0.34)');
  grad.addColorStop(0.82, 'rgba(10, 16, 12, 0.08)');
  grad.addColorStop(1.0, 'rgba(10, 16, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return finalizeTexture(canvas, { srgb: true, clamp: true });
}

/** 10. Single-atlas Bangla + English IU Building Signboards (6x6 = 36 slots -> 1 draw call!). */
export function createBuildingSignAtlas(entries = [], width = 2048, height = 1024, anisotropy = 4) {
  const holder = makeCanvas(width, height);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  const cols = 6;
  const rows = 6;
  const cellW = width / cols;
  const cellH = height / rows;
  ctx.fillStyle = '#1b3830';
  ctx.fillRect(0, 0, width, height);

  const rects = new Map();
  const slotList = [...entries.slice(0, 32)];
  const generics = [
    { key: '__generic_academic', bn: 'একাডেমিক ভবন', en: 'ACADEMIC BUILDING', bg: '#6e2026' },
    { key: '__generic_hall', bn: 'আবাসিক হল', en: 'RESIDENTIAL HALL', bg: '#183d5c' },
    { key: '__generic_admin', bn: 'প্রশাসনিক ভবন', en: 'IU OFFICE BUILDING', bg: '#114232' },
    { key: '__generic_campus', bn: 'ইসলামী বিশ্ববিদ্যালয়', en: 'ISLAMIC UNIVERSITY', bg: '#233647' },
  ];
  for (const g of generics) slotList.push(g);

  for (let idx = 0; idx < Math.min(cols * rows, slotList.length); idx++) {
    const item = slotList[idx];
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const x = col * cellW;
    const y = row * cellH;
    const pad = Math.max(4, Math.round(cellH * 0.05));
    ctx.fillStyle = item.bg ?? (idx % 3 === 0 ? '#6f1f26' : idx % 3 === 1 ? '#0e4134' : '#183a5c');
    ctx.fillRect(x + pad, y + pad, cellW - pad * 2, cellH - pad * 2);
    ctx.strokeStyle = '#e5bd67';
    ctx.lineWidth = Math.max(2, Math.round(cellH * 0.025));
    ctx.strokeRect(x + pad + 2, y + pad + 2, cellW - pad * 2 - 4, cellH - pad * 2 - 4);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = x + cellW * 0.5;
    const bnText = String(item.bn ?? '').trim();
    const enText = String(item.en ?? '').trim().toUpperCase();
    if (bnText) {
      ctx.fillStyle = '#fff5dc';
      ctx.font = `bold ${Math.round(cellH * 0.22)}px "Noto Sans Bengali", "Lohit Bengali", "Kalpurush", sans-serif`;
      ctx.fillText(bnText, cx, y + cellH * 0.36, cellW - pad * 4);
      ctx.fillStyle = '#f2ce7c';
      ctx.font = `bold ${Math.round(cellH * 0.145)}px Georgia, serif`;
      ctx.fillText(enText, cx, y + cellH * 0.70, cellW - pad * 4);
    } else {
      ctx.fillStyle = '#fff5dc';
      ctx.font = `bold ${Math.round(cellH * 0.17)}px Georgia, serif`;
      ctx.fillText(enText, cx, y + cellH * 0.50, cellW - pad * 4);
    }

    // Canvas Y=0 is top; WebGL texture flipY=true maps V=1 to top.
    const u0 = (x + pad) / width;
    const u1 = (x + cellW - pad) / width;
    const v1 = 1 - (y + pad) / height;
    const v0 = 1 - (y + cellH - pad) / height;
    rects.set(item.key, [u0, v0, u1, v1]);
  }
  return {
    texture: finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy }),
    rects,
  };
}

/** 11. Sports Field Atlas (2048x1024): Cricket [0..0.5], Football [0.5..0.85], Badminton [0.85..1.0]. */
export function createSportsFieldAtlas(width = 2048, height = 1024, anisotropy = 4) {
  const holder = makeCanvas(width, height);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  const rng = mulberry32(19791122);
  ctx.clearRect(0, 0, width, height);

  // Natural textured Bangladeshi campus field grass with subtle mowed stripes and organic soil/blade grain
  const drawNaturalTurf = (x0, y0, w, h, stripeCount, cA, cB) => {
    for (let i = 0; i < stripeCount; i++) {
      ctx.fillStyle = i % 2 === 0 ? cA : cB;
      ctx.fillRect(x0, y0 + (h * i) / stripeCount, w, h / stripeCount + 1);
    }
    // Multi-scale organic grass mottling & dry earth patches (matches field-01.jpg)
    for (let i = 0; i < 420; i++) {
      const px = x0 + rng() * w;
      const py = y0 + rng() * h;
      const r = 6 + rng() * 26;
      ctx.fillStyle = rng() < 0.55
        ? `rgba(62, 84, 44, ${(0.05 + rng() * 0.08).toFixed(3)})`
        : `rgba(128, 118, 76, ${(0.04 + rng() * 0.07).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(px, py, r * (0.7 + rng() * 0.8), r * (0.5 + rng() * 0.7), rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    // Fine grass blade micro-speckle
    for (let i = 0; i < 1200; i++) {
      ctx.fillStyle = rng() < 0.5 ? 'rgba(42, 62, 32, 0.14)' : 'rgba(138, 152, 86, 0.11)';
      ctx.fillRect(x0 + rng() * w, y0 + rng() * h, 1 + rng() * 2.5, 2 + rng() * 4);
    }
  };

  // Softly feather only the 4 outer strips of (x0, y0, w, h) via destination-out (never affects sibling atlas regions!)
  const featherRegionEdges = (x0, y0, w, h, padFrac = 0.055) => {
    const px = Math.max(6, Math.round(w * padFrac));
    const py = Math.max(6, Math.round(h * padFrac));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, w, h);
    ctx.clip();
    ctx.globalCompositeOperation = 'destination-out';
    const fadeL = ctx.createLinearGradient(x0, 0, x0 + px, 0);
    fadeL.addColorStop(0, 'rgba(0,0,0,1)'); fadeL.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fadeL; ctx.fillRect(x0, y0, px, h);
    const fadeR = ctx.createLinearGradient(x0 + w, 0, x0 + w - px, 0);
    fadeR.addColorStop(0, 'rgba(0,0,0,1)'); fadeR.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fadeR; ctx.fillRect(x0 + w - px, y0, px, h);
    const fadeT = ctx.createLinearGradient(0, y0, 0, y0 + py);
    fadeT.addColorStop(0, 'rgba(0,0,0,1)'); fadeT.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fadeT; ctx.fillRect(x0, y0, w, py);
    const fadeB = ctx.createLinearGradient(0, y0 + h, 0, y0 + h - py);
    fadeB.addColorStop(0, 'rgba(0,0,0,1)'); fadeB.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fadeB; ctx.fillRect(x0, y0 + h - py, w, py);
    ctx.restore();
  };

  // --- REGION 1: Cricket Field, IU (128.5m wide x 203.1m long) -> [0..0.5, 0..1] ---
  // Keep canvas transparent outside the mowed oval so campus lawn matches seamlessly
  // in midday, dusk, night, and monsoon with zero rectangular patch seam.
  const cw = width * 0.5;
  const cScaleX = cw / 128.5;
  const cScaleZ = height / 203.1;
  const ccx = cw * 0.5;
  const ccy = height * 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(ccx, ccy, 56 * cScaleX, 85 * cScaleZ, 0, 0, Math.PI * 2);
  ctx.clip();
  // Subtle semi-transparent mowed stripes blend naturally over the textured campus grass
  const stripeCountC = 16;
  for (let i = 0; i < stripeCountC; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(130, 168, 88, 0.22)' : 'rgba(68, 102, 46, 0.20)';
    ctx.fillRect(0, (height * i) / stripeCountC, cw, height / stripeCountC + 1);
  }
  for (let i = 0; i < 240; i++) {
    const px = rng() * cw;
    const py = rng() * height;
    const r = 8 + rng() * 26;
    ctx.fillStyle = rng() < 0.55
      ? `rgba(56, 82, 38, ${(0.04 + rng() * 0.06).toFixed(3)})`
      : `rgba(148, 138, 86, ${(0.03 + rng() * 0.05).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(px, py, r * 0.9, r * 0.65, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // Soft radial fade at outer oval apron so no hard mowed edge shows
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, cw, height);
  ctx.clip();
  ctx.globalCompositeOperation = 'destination-out';
  const ovalFade = ctx.createRadialGradient(ccx, ccy, 50 * cScaleX, ccx, ccy, 58 * cScaleX);
  ovalFade.addColorStop(0, 'rgba(0,0,0,0)');
  ovalFade.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.save();
  ctx.translate(ccx, ccy);
  ctx.scale(1, (85 * cScaleZ) / Math.max(1e-3, 56 * cScaleX));
  ctx.translate(-ccx, -ccy);
  ctx.fillStyle = ovalFade;
  ctx.fillRect(0, ccy - 120 * cScaleX, cw, 240 * cScaleX);
  ctx.restore();
  ctx.restore();

  // High-contrast, modestly widened chalk markings readable from 10 m, 30 m, 60 m, 100 m & overview
  // Subtle dark-grass backing under chalk keeps lines crisp without shimmering.
  const drawCricketOval = (rx, ry, lineW, alpha, dash = null) => {
    ctx.save();
    if (dash) ctx.setLineDash(dash);
    ctx.strokeStyle = `rgba(38, 56, 28, ${(alpha * 0.35).toFixed(2)})`;
    ctx.lineWidth = lineW + 2.2;
    ctx.beginPath();
    ctx.ellipse(ccx, ccy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(252, 252, 246, ${alpha.toFixed(2)})`;
    ctx.lineWidth = lineW;
    ctx.beginPath();
    ctx.ellipse(ccx, ccy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };
  drawCricketOval(50 * cScaleX, 78 * cScaleZ, Math.max(4.4, cScaleX * 0.56), 0.98);
  drawCricketOval(27.4 * cScaleX, 27.4 * cScaleZ, Math.max(3.6, cScaleX * 0.44), 0.95, [13, 10]);

  // Central 22-yard (20.12m x 3.2m) rolled clay cricket pitch strip + crisp creases
  const stripW = 3.3 * cScaleX;
  const stripH = 22.8 * cScaleZ;
  ctx.fillStyle = '#c0a372';
  ctx.fillRect(ccx - stripW * 0.5, ccy - stripH * 0.5, stripW, stripH);
  ctx.strokeStyle = 'rgba(130, 108, 72, 0.75)';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(ccx - stripW * 0.5, ccy - stripH * 0.5, stripW, stripH);
  ctx.strokeStyle = 'rgba(254, 254, 248, 0.98)';
  ctx.lineWidth = Math.max(3.0, cScaleX * 0.36);
  for (const sgn of [-1, 1]) {
    const bowlY = ccy + sgn * 10.06 * cScaleZ;
    const popY = ccy + sgn * 8.84 * cScaleZ;
    ctx.beginPath();
    ctx.moveTo(ccx - 1.32 * cScaleX, bowlY); ctx.lineTo(ccx + 1.32 * cScaleX, bowlY);
    ctx.moveTo(ccx - 1.83 * cScaleX, popY); ctx.lineTo(ccx + 1.83 * cScaleX, popY);
    ctx.moveTo(ccx - 1.32 * cScaleX, bowlY); ctx.lineTo(ccx - 1.32 * cScaleX, popY + sgn * 1.2 * cScaleZ);
    ctx.moveTo(ccx + 1.32 * cScaleX, bowlY); ctx.lineTo(ccx + 1.32 * cScaleX, popY + sgn * 1.2 * cScaleZ);
    ctx.stroke();
  }

  // --- REGION 2: Football Playground, IU (78.4m wide x 162.1m long) -> [0.5..0.85, 0..1] ---
  const fx0 = width * 0.5;
  const fw = width * 0.35;
  const fScaleX = fw / 78.4;
  const fScaleZ = height / 162.1;
  const fcx = fx0 + fw * 0.5;
  const fcy = height * 0.5;
  const pW = 62 * fScaleX;
  const pH = 102 * fScaleZ;
  const pL = fcx - pW * 0.5;
  const pT = fcy - pH * 0.5;
  // Semi-transparent mowed stripes only inside pitch + runoff so lawn blends seamlessly
  const fPadX = 3.5 * fScaleX;
  const fPadZ = 5.0 * fScaleZ;
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(130, 168, 88, 0.22)' : 'rgba(68, 102, 46, 0.20)';
    ctx.fillRect(pL - fPadX, pT - fPadZ + ((pH + fPadZ * 2) * i) / 14, pW + fPadX * 2, (pH + fPadZ * 2) / 14 + 1);
  }
  // Worn earth patches in goalmouths and center circle
  for (const [gx, gy, rad] of [[fcx, pT + 2.5 * fScaleZ, 9.5], [fcx, pT + pH - 2.5 * fScaleZ, 9.5], [fcx, fcy, 6.0]]) {
    const mg = ctx.createRadialGradient(gx, gy, 1, gx, gy, rad * fScaleX);
    mg.addColorStop(0, 'rgba(126, 108, 74, 0.42)');
    mg.addColorStop(1, 'rgba(126, 108, 74, 0.0)');
    ctx.fillStyle = mg;
    ctx.fillRect(gx - rad * fScaleX, gy - rad * fScaleZ, rad * 2 * fScaleX, rad * 2 * fScaleZ);
  }
  // Crisp chalk pitch lines readable from distance
  ctx.strokeStyle = 'rgba(252, 252, 246, 0.98)';
  ctx.lineWidth = Math.max(3.2, fScaleX * 0.40);
  ctx.strokeRect(pL, pT, pW, pH);
  ctx.beginPath();
  ctx.moveTo(pL, fcy); ctx.lineTo(pL + pW, fcy);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(fcx, fcy, 9.15 * fScaleX, 9.15 * fScaleZ, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(238, 240, 228, 0.85)';
  ctx.beginPath(); ctx.ellipse(fcx, fcy, 0.35 * fScaleX, 0.35 * fScaleZ, 0, 0, Math.PI * 2); ctx.fill();
  for (const isTop of [true, false]) {
    const sgn = isTop ? 1 : -1;
    const goalY = isTop ? pT : pT + pH;
    ctx.strokeRect(fcx - 20.16 * fScaleX, isTop ? goalY : goalY - 16.5 * fScaleZ, 40.32 * fScaleX, 16.5 * fScaleZ);
    ctx.strokeRect(fcx - 9.16 * fScaleX, isTop ? goalY : goalY - 5.5 * fScaleZ, 18.32 * fScaleX, 5.5 * fScaleZ);
    const spotY = goalY + sgn * 11 * fScaleZ;
    ctx.beginPath(); ctx.ellipse(fcx, spotY, 0.28 * fScaleX, 0.28 * fScaleZ, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    ctx.ellipse(fcx, spotY, 9.15 * fScaleX, 9.15 * fScaleZ, 0, isTop ? 0.65 : Math.PI + 0.65, isTop ? Math.PI - 0.65 : Math.PI * 2 - 0.65);
    ctx.stroke();
  }
  const cr = 1.4;
  for (const [cx0, cy0, a0, a1] of [
    [pL, pT, 0, Math.PI * 0.5],
    [pL + pW, pT, Math.PI * 0.5, Math.PI],
    [pL + pW, pT + pH, Math.PI, Math.PI * 1.5],
    [pL, pT + pH, Math.PI * 1.5, Math.PI * 2],
  ]) {
    ctx.beginPath();
    ctx.ellipse(cx0, cy0, cr * fScaleX, cr * fScaleZ, 0, a0, a1);
    ctx.stroke();
  }
  featherRegionEdges(fx0, 0, fw, height, 0.095);

  // --- REGION 3: Badminton Court (22.7m wide x 38.0m long) -> [0.85..1.0, 0..1] ---
  const bx0 = width * 0.85;
  const bw = width * 0.15;
  const bScaleX = bw / 22.7;
  const bScaleZ = height / 38.0;
  const bcx = bx0 + bw * 0.5;
  for (const offsetZ of [-8.8, 8.8]) {
    const cy = height * 0.5 + offsetZ * bScaleZ;
    const cw2 = 13.4 * bScaleX;
    const ch2 = 6.1 * bScaleZ;
    ctx.fillStyle = '#335d52';
    ctx.fillRect(bcx - cw2 * 0.5 - 1.1 * bScaleX, cy - ch2 * 0.5 - 1.1 * bScaleZ, cw2 + 2.2 * bScaleX, ch2 + 2.2 * bScaleZ);
    ctx.strokeStyle = 'rgba(248, 248, 242, 0.96)';
    ctx.lineWidth = Math.max(1.6, bScaleX * 0.12);
    ctx.strokeRect(bcx - cw2 * 0.5, cy - ch2 * 0.5, cw2, ch2);
    ctx.strokeRect(bcx - cw2 * 0.5, cy - 2.59 * bScaleZ, cw2, 5.18 * bScaleZ);
    ctx.beginPath();
    ctx.moveTo(bcx, cy - ch2 * 0.5); ctx.lineTo(bcx, cy + ch2 * 0.5);
    ctx.moveTo(bcx - 1.98 * bScaleX, cy - ch2 * 0.5); ctx.lineTo(bcx - 1.98 * bScaleX, cy + ch2 * 0.5);
    ctx.moveTo(bcx + 1.98 * bScaleX, cy - ch2 * 0.5); ctx.lineTo(bcx + 1.98 * bScaleX, cy + ch2 * 0.5);
    ctx.moveTo(bcx - cw2 * 0.5, cy); ctx.lineTo(bcx - 1.98 * bScaleX, cy);
    ctx.moveTo(bcx + 1.98 * bScaleX, cy); ctx.lineTo(bcx + cw2 * 0.5, cy);
    ctx.stroke();
  }
  featherRegionEdges(bx0, 0, bw, height, 0.08);

  return finalizeTexture(canvas, { srgb: true, clamp: true, anisotropy });
}

/** 12. Alpha-cut nylon diamond net texture for football goals and badminton nets. */
export function createGoalNetTexture(size = 128, anisotropy = 2) {
  const holder = makeCanvas(size, size);
  if (!holder) return null;
  const { canvas, ctx } = holder;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(242, 244, 240, 0.92)';
  ctx.lineWidth = Math.max(2, Math.round(size / 22));
  const step = size / 6;
  for (let i = -6; i <= 12; i++) {
    ctx.beginPath();
    ctx.moveTo(i * step, 0); ctx.lineTo((i + 6) * step, size);
    ctx.moveTo(i * step, 0); ctx.lineTo((i - 6) * step, size);
    ctx.stroke();
  }
  return finalizeTexture(canvas, { srgb: true, clamp: false, anisotropy });
}

/** Convenience bundle with safe Node.js fallback and single idempotent dispose(). */
export function createOverhaulTextureBundle(preset = { textureSize: 512, alpanaSize: 512, anisotropy: 4 }) {
  const size = preset?.textureSize ?? 512;
  const alpanaSize = preset?.alpanaSize ?? 512;
  const anisotropy = preset?.anisotropy ?? 4;

  const checkeredBrick = createCheckeredBrickTextures(Math.min(512, size), anisotropy);
  const alpana = createShahidMinarAlpanaTextures(alpanaSize, anisotropy);
  const redBrick = createWeatheredBrickTextures(Math.min(512, size), anisotropy);
  const plaster = createPaintedPlasterTextures(Math.min(256, size), anisotropy);
  const palmBark = createPalmBarkTexture(Math.min(256, size), anisotropy);
  const foliageAtlas = createFoliageCardAtlas(size >= 512 ? 512 : 256, anisotropy);
  const accentFloraAtlas = createAccentFloraAtlas(size >= 512 ? 256 : 128, anisotropy);
  const windowEmissive = createWindowEmissiveTexture(256);
  const blobShadow = createSoftBlobShadowTexture(128);
  const sportsFieldAtlas = createSportsFieldAtlas(
    size >= 1024 ? 2048 : 1024,
    size >= 1024 ? 1024 : 512,
    size >= 1024 ? Math.max(anisotropy, 16) : Math.max(anisotropy, 4),
  );
  const goalNet = createGoalNetTexture(128, anisotropy);

  const all = [
    checkeredBrick?.map, checkeredBrick?.normalMap, checkeredBrick?.ormMap,
    alpana?.map, alpana?.normalMap,
    redBrick?.map, redBrick?.normalMap, redBrick?.ormMap,
    plaster?.map, plaster?.normalMap, plaster?.ormMap,
    palmBark, foliageAtlas, accentFloraAtlas, windowEmissive, blobShadow,
    sportsFieldAtlas, goalNet,
  ].filter(Boolean);

  let disposed = false;
  return {
    active: all.length > 0,
    checkeredBrick,
    alpana,
    redBrick,
    plaster,
    palmBark,
    foliageAtlas,
    accentFloraAtlas,
    windowEmissive,
    blobShadow,
    sportsFieldAtlas,
    goalNet,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const tex of all) tex.dispose?.();
    },
  };
}
