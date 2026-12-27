import * as THREE from 'three';

interface DustParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startSize: number;
  endSize: number;
  rot: number;
  rotSpeed: number;
  baseOpacity: number;
  tint: THREE.Color;
}

interface ChipParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  age: number;
  life: number;
  scale: number;
  resting: boolean;
}

/** Soft layered radial puff CanvasTexture for batched dust point billboards */
function createDustPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  const lobes: [number, number, number, number][] = [
    [half, half, half * 0.88, 0.55],
    [half - 18, half + 8, half * 0.52, 0.35],
    [half + 16, half - 10, half * 0.54, 0.34],
    [half + 10, half + 16, half * 0.45, 0.28],
    [half - 12, half - 16, half * 0.46, 0.26],
  ];
  for (const [cx, cy, r, a] of lobes) {
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0.0, `rgba(232, 224, 212, ${a})`);
    g.addColorStop(0.55, `rgba(196, 188, 176, ${a * 0.45})`);
    g.addColorStop(1.0, 'rgba(180, 172, 160, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const CHIP_PALETTE = [
  new THREE.Color(0x9b9286),
  new THREE.Color(0x7d756b),
  new THREE.Color(0xb8aea0),
  new THREE.Color(0x6b635a),
  new THREE.Color(0x9f6c4a),
  new THREE.Color(0x9ec4cf),
];

/**
 * Pooled single-draw-call dust billboard Points shader + InstancedMesh micro-debris chips
 * + spark motes (3 draw calls total instead of 110+ separate SpriteMaterials!).
 */
export class DebrisAndDustPool {
  private readonly dustState: DustParticle[] = [];
  private readonly dustPositions: Float32Array;
  private readonly dustSizes: Float32Array;
  private readonly dustRotations: Float32Array;
  private readonly dustOpacities: Float32Array;
  private readonly dustColors: Float32Array;
  private readonly dustPoints: THREE.Points;
  private dustDirty = false;
  private dustCursor = 0;

  private readonly sparkPositions: Float32Array;
  private readonly sparkVelocities: Float32Array;
  private readonly sparkAges: Float32Array;
  private readonly sparkLifes: Float32Array;
  private readonly sparkPoints: THREE.Points;
  private sparkCursor = 0;

  private readonly chipMesh: THREE.InstancedMesh;
  private readonly chipState: ChipParticle[] = [];
  private chipCursor = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly dustTex: THREE.CanvasTexture;
  private readonly getGroundHeight?: (x: number, z: number) => number;

  constructor(
    scene: THREE.Object3D,
    maxDust = 110,
    maxChips = 180,
    getGroundHeight?: (x: number, z: number) => number
  ) {
    this.getGroundHeight = getGroundHeight;
    this.dustTex = createDustPuffTexture();

    this.dustPositions = new Float32Array(maxDust * 3);
    this.dustSizes = new Float32Array(maxDust);
    this.dustRotations = new Float32Array(maxDust);
    this.dustOpacities = new Float32Array(maxDust);
    this.dustColors = new Float32Array(maxDust * 3);

    for (let i = 0; i < maxDust; i++) {
      this.dustPositions[i * 3 + 1] = -9999;
      this.dustSizes[i] = 0;
      this.dustOpacities[i] = 0;
      this.dustColors[i * 3] = 0.85;
      this.dustColors[i * 3 + 1] = 0.81;
      this.dustColors[i * 3 + 2] = 0.76;
      this.dustState.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        life: 1,
        startSize: 0.3,
        endSize: 1.8,
        rot: 0,
        rotSpeed: 0,
        baseOpacity: 0.55,
        tint: new THREE.Color(0xd8cfc2),
      });
    }

    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(this.dustSizes, 1));
    dustGeo.setAttribute('aRot', new THREE.BufferAttribute(this.dustRotations, 1));
    dustGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.dustOpacities, 1));
    dustGeo.setAttribute('aColor', new THREE.BufferAttribute(this.dustColors, 3));

    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uMap: { value: this.dustTex },
        uScale: { value: typeof window !== 'undefined' ? Math.max(300, window.innerHeight * 0.85) : 600 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aRot;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying float vRot;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vRot = aRot;
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          float dist = max(0.25, -mvPos.z);
          gl_PointSize = (aAlpha > 0.001) ? clamp(aSize * (uScale / dist), 1.0, 220.0) : 0.0;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying float vRot;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          if (vAlpha <= 0.002) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c) + vec2(0.5);
          if (ruv.x < 0.0 || ruv.x > 1.0 || ruv.y < 0.0 || ruv.y > 1.0) discard;
          vec4 tex = texture2D(uMap, ruv);
          float a = tex.a * vAlpha;
          if (a <= 0.003) discard;
          gl_FragColor = vec4(tex.rgb * vColor, a);
        }
      `,
    });

    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.dustPoints.name = 'mural-dust-batched-points';
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);

    // Micro-debris angular chip pool
    const chipGeo = new THREE.DodecahedronGeometry(0.052, 0);
    chipGeo.scale(1.25, 0.58, 0.92);
    const chipMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 0.35,
    });
    this.chipMesh = new THREE.InstancedMesh(chipGeo, chipMat, maxChips);
    this.chipMesh.castShadow = false;
    this.chipMesh.receiveShadow = true;
    this.chipMesh.frustumCulled = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < maxChips; i++) {
      this.chipMesh.setMatrixAt(i, zeroMat);
      this.chipMesh.setColorAt(i, CHIP_PALETTE[i % CHIP_PALETTE.length]);
      this.chipState.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        age: 0,
        life: 4,
        scale: 1,
        resting: false,
      });
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    if (this.chipMesh.instanceColor) this.chipMesh.instanceColor.needsUpdate = true;
    scene.add(this.chipMesh);

    // Brief hot steel-on-concrete spark motes
    const maxSparks = 28;
    this.sparkPositions = new Float32Array(maxSparks * 3);
    this.sparkVelocities = new Float32Array(maxSparks * 3);
    this.sparkAges = new Float32Array(maxSparks);
    this.sparkLifes = new Float32Array(maxSparks);
    for (let i = 0; i < maxSparks; i++) {
      this.sparkPositions[i * 3 + 1] = -9999;
      this.sparkAges[i] = 1;
      this.sparkLifes[i] = 0;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0xffd27a,
      size: 0.095,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.sparkPoints = new THREE.Points(sparkGeo, sparkMat);
    this.sparkPoints.frustumCulled = false;
    scene.add(this.sparkPoints);
  }

  private writeDustSlot(idx: number, p: DustParticle, size: number, opacity: number): void {
    const o = idx * 3;
    this.dustPositions[o] = p.pos.x;
    this.dustPositions[o + 1] = p.pos.y;
    this.dustPositions[o + 2] = p.pos.z;
    this.dustSizes[idx] = size;
    this.dustRotations[idx] = p.rot;
    this.dustOpacities[idx] = opacity;
    this.dustColors[o] = p.tint.r;
    this.dustColors[o + 1] = p.tint.g;
    this.dustColors[o + 2] = p.tint.b;
    this.dustDirty = true;
  }

  spawnShatterBurst(
    worldPoint: THREE.Vector3,
    normal: THREE.Vector3,
    intensity = 1.0
  ): void {
    const dustCount = Math.min(20, Math.max(5, Math.round(8 * intensity)));
    for (let i = 0; i < dustCount; i++) {
      const idx = this.dustCursor;
      this.dustCursor = (this.dustCursor + 1) % this.dustState.length;
      const p = this.dustState[idx];

      p.active = true;
      p.age = 0;
      p.life = 0.85 + Math.random() * 1.15;
      p.startSize = (0.32 + Math.random() * 0.25) * Math.min(1.6, 0.75 + intensity * 0.35);
      p.endSize = p.startSize * (3.2 + Math.random() * 1.9);
      p.rot = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 1.4;
      p.baseOpacity = 0.36 + Math.random() * 0.24;

      p.pos.copy(worldPoint);
      p.pos.x += (Math.random() - 0.5) * 0.45;
      p.pos.y += (Math.random() - 0.5) * 0.45;
      p.pos.z += (Math.random() - 0.5) * 0.45;

      const outSpd = (1.4 + Math.random() * 2.5) * Math.min(1.8, 0.75 + intensity * 0.4);
      p.vel.copy(normal).multiplyScalar(outSpd);
      p.vel.x += (Math.random() - 0.5) * 2.4;
      p.vel.y += 0.35 + Math.random() * 1.6;
      p.vel.z += (Math.random() - 0.5) * 2.4;

      const shade = 0.78 + Math.random() * 0.2;
      p.tint.setRGB(shade, shade * 0.96, shade * 0.9);
      this.writeDustSlot(idx, p, p.startSize, p.baseOpacity);
    }

    const chipCount = Math.min(32, Math.max(8, Math.round(13 * intensity)));
    for (let i = 0; i < chipCount; i++) {
      const idx = this.chipCursor;
      this.chipCursor = (this.chipCursor + 1) % this.chipState.length;
      const c = this.chipState[idx];

      c.active = true;
      c.resting = false;
      c.age = 0;
      c.life = 4.0 + Math.random() * 3.0;
      c.scale = 0.6 + Math.random() * 1.3;
      c.pos.copy(worldPoint);
      c.pos.x += (Math.random() - 0.5) * 0.36;
      c.pos.y += (Math.random() - 0.5) * 0.36;
      c.pos.z += (Math.random() - 0.5) * 0.36;

      const spd = (3.4 + Math.random() * 5.2) * Math.min(1.65, 0.78 + intensity * 0.32);
      c.vel.copy(normal).multiplyScalar(spd);
      c.vel.x += (Math.random() - 0.5) * 4.4;
      c.vel.y += 1.2 + Math.random() * 4.0;
      c.vel.z += (Math.random() - 0.5) * 4.4;

      c.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      c.angVel.set(
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20
      );
    }
  }

  spawnGroundPuff(worldPoint: THREE.Vector3, strength = 0.5): void {
    const idx = this.dustCursor;
    this.dustCursor = (this.dustCursor + 1) % this.dustState.length;
    const p = this.dustState[idx];

    p.active = true;
    p.age = 0;
    p.life = 0.65 + Math.random() * 0.45;
    p.startSize = 0.18 + strength * 0.18;
    p.endSize = p.startSize * 3.0;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 1.1;
    p.baseOpacity = Math.min(0.44, 0.18 + strength * 0.24);
    p.pos.copy(worldPoint);
    p.pos.y += 0.08;
    p.vel.set((Math.random() - 0.5) * 0.9, 0.4 + Math.random() * 0.6, (Math.random() - 0.5) * 0.9);
    p.tint.setRGB(0.84, 0.80, 0.74);
    this.writeDustSlot(idx, p, p.startSize, p.baseOpacity);
  }

  spawnSprayMist(worldPoint: THREE.Vector3, normal: THREE.Vector3, hexColor: string): void {
    const idx = this.dustCursor;
    this.dustCursor = (this.dustCursor + 1) % this.dustState.length;
    const p = this.dustState[idx];

    p.active = true;
    p.age = 0;
    p.life = 0.26 + Math.random() * 0.16;
    p.startSize = 0.14;
    p.endSize = 0.42;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 2.0;
    p.baseOpacity = 0.24;
    p.pos.copy(worldPoint).addScaledVector(normal, 0.08);
    p.vel.copy(normal).multiplyScalar(0.55);
    p.vel.x += (Math.random() - 0.5) * 0.45;
    p.vel.y += 0.1 + Math.random() * 0.25;
    p.vel.z += (Math.random() - 0.5) * 0.45;
    p.tint.set(hexColor);
    this.writeDustSlot(idx, p, p.startSize, p.baseOpacity);
  }

  spawnSparks(worldPoint: THREE.Vector3, normal: THREE.Vector3, count = 6): void {
    const n = this.sparkLifes.length;
    const bursts = Math.min(14, Math.max(2, Math.round(count)));
    for (let i = 0; i < bursts; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % n;
      const o = idx * 3;
      this.sparkPositions[o] = worldPoint.x + (Math.random() - 0.5) * 0.08;
      this.sparkPositions[o + 1] = worldPoint.y + (Math.random() - 0.5) * 0.08;
      this.sparkPositions[o + 2] = worldPoint.z + (Math.random() - 0.5) * 0.08;
      const spd = 2.8 + Math.random() * 4.5;
      this.sparkVelocities[o] = normal.x * spd + (Math.random() - 0.5) * 3.8;
      this.sparkVelocities[o + 1] = normal.y * spd + 0.8 + Math.random() * 2.8;
      this.sparkVelocities[o + 2] = normal.z * spd + (Math.random() - 0.5) * 3.8;
      this.sparkAges[idx] = 0;
      this.sparkLifes[idx] = 0.14 + Math.random() * 0.18;
    }
    this.sparkPoints.geometry.getAttribute('position').needsUpdate = true;
  }

  update(dt: number): void {
    for (let i = 0; i < this.dustState.length; i++) {
      const p = this.dustState[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.dustOpacities[i] = 0;
        this.dustPositions[i * 3 + 1] = -9999;
        this.dustDirty = true;
        continue;
      }
      const t = p.age / p.life;
      const damp = Math.exp(-2.8 * dt);
      p.vel.multiplyScalar(damp);
      p.vel.y += 0.35 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot += p.rotSpeed * dt;
      const size = p.startSize + (p.endSize - p.startSize) * (1 - Math.pow(1 - t, 2));
      const fade = Math.pow(1 - t, 1.5);
      this.writeDustSlot(i, p, size, p.baseOpacity * fade);
    }
    if (this.dustDirty) {
      const g = this.dustPoints.geometry;
      g.getAttribute('position').needsUpdate = true;
      g.getAttribute('aSize').needsUpdate = true;
      g.getAttribute('aRot').needsUpdate = true;
      g.getAttribute('aAlpha').needsUpdate = true;
      g.getAttribute('aColor').needsUpdate = true;
      this.dustDirty = false;
    }

    let chipsDirty = false;
    for (let i = 0; i < this.chipState.length; i++) {
      const c = this.chipState[i];
      if (!c.active) continue;
      chipsDirty = true;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.chipMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      if (!c.resting) {
        c.vel.y -= 16.5 * dt;
        c.pos.addScaledVector(c.vel, dt);
        c.rot.x += c.angVel.x * dt;
        c.rot.y += c.angVel.y * dt;
        c.rot.z += c.angVel.z * dt;
        const floorY = (this.getGroundHeight ? this.getGroundHeight(c.pos.x, c.pos.z) : 0) + 0.03;
        if (c.pos.y < floorY) {
          c.pos.y = floorY;
          c.vel.y = -c.vel.y * 0.34;
          c.vel.x *= 0.65;
          c.vel.z *= 0.65;
          c.angVel.multiplyScalar(0.55);
          if (Math.abs(c.vel.y) < 0.35 && c.vel.lengthSq() < 0.25) c.resting = true;
        }
      }
      const t = c.age / c.life;
      const shrink = t > 0.75 ? Math.max(0.01, (1 - t) / 0.25) : 1;
      const s = c.scale * shrink;
      this.dummy.position.copy(c.pos);
      this.dummy.rotation.copy(c.rot);
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.chipMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (chipsDirty) this.chipMesh.instanceMatrix.needsUpdate = true;

    let sparksDirty = false;
    for (let i = 0; i < this.sparkLifes.length; i++) {
      if (this.sparkLifes[i] <= 0) continue;
      sparksDirty = true;
      this.sparkAges[i] += dt;
      const o = i * 3;
      if (this.sparkAges[i] >= this.sparkLifes[i]) {
        this.sparkLifes[i] = 0;
        this.sparkPositions[o + 1] = -9999;
      } else {
        this.sparkVelocities[o + 1] -= 14.0 * dt;
        this.sparkPositions[o] += this.sparkVelocities[o] * dt;
        this.sparkPositions[o + 1] += this.sparkVelocities[o + 1] * dt;
        this.sparkPositions[o + 2] += this.sparkVelocities[o + 2] * dt;
      }
    }
    if (sparksDirty) this.sparkPoints.geometry.getAttribute('position').needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < this.dustState.length; i++) {
      this.dustState[i].active = false;
      this.dustOpacities[i] = 0;
      this.dustPositions[i * 3 + 1] = -9999;
    }
    this.dustDirty = true;
    const g = this.dustPoints.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('aAlpha').needsUpdate = true;
    this.dustDirty = false;

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.chipState.length; i++) {
      this.chipState[i].active = false;
      this.chipMesh.setMatrixAt(i, zeroMat);
    }
    this.chipMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < this.sparkLifes.length; i++) {
      this.sparkLifes[i] = 0;
      this.sparkPositions[i * 3 + 1] = -9999;
    }
    this.sparkPoints.geometry.getAttribute('position').needsUpdate = true;
  }
}
