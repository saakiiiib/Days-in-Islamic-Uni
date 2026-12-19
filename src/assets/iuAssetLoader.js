import * as THREE from 'three';

function defaultTexturesBaseUrl() {
  const pathname = typeof globalThis !== 'undefined' ? globalThis.location?.pathname : undefined;
  if (typeof pathname === 'string' && pathname.startsWith('/Days-in-Islamic-Uni')) {
    return '/Days-in-Islamic-Uni/assets/textures';
  }
  const envBase =
    typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL
      ? import.meta.env.BASE_URL
      : './';
  return `${envBase.replace(/\/?$/, '/')}assets/textures`;
}

export class IUCampusAssetLoader {
  /**
   * @param {{ baseUrl?: string; renderer?: THREE.WebGLRenderer; fetchImpl?: typeof fetch; textureLoader?: THREE.TextureLoader }} options
   */
  constructor(options = {}) {
    this.baseUrl = (options.baseUrl ?? defaultTexturesBaseUrl()).replace(/\/+$/, '');
    this.renderer = options.renderer;
    this.fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.textureLoader = options.textureLoader ?? new THREE.TextureLoader();
    this.textureCache = new Map();

    this.manifest = null;
    this.atlasManifest = null;
    this.sharedAtlasMaterial = null;

    this.assetsByStem = new Map();
    this.assetsByLandmark = new Map();
    this.nightMaterials = [];
    this.trackedTextures = new Set();
    this.trackedMaterials = new Set();
    this.trackedRenderTargets = new Set();
    this.uploadQueue = Promise.resolve();
    this.disposed = false;
  }

  resolveTextureUrl(url) {
    if (/^(?:https?:|blob:|data:)/i.test(url)) return url;
    const rel = String(url).replace(/^\/+/, '').replace(/^assets\/textures\//, '');
    return `${this.baseUrl}/${rel}`;
  }

  async init() {
    if (this.disposed) throw new Error('IUCampusAssetLoader has been disposed.');
    const manifestRes = await this.fetchImpl(`${this.baseUrl}/WEBGL_TEXTURE_MANIFEST.json`);
    if (!manifestRes.ok) {
      throw new Error(`Failed to load WEBGL_TEXTURE_MANIFEST.json (${manifestRes.status})`);
    }
    this.manifest = await manifestRes.json();

    this.assetsByStem.clear();
    this.assetsByLandmark.clear();

    for (const asset of this.manifest.assets) {
      this.assetsByStem.set(asset.stem, asset);
      const list = this.assetsByLandmark.get(asset.landmark_slug) ?? [];
      list.push(asset);
      this.assetsByLandmark.set(asset.landmark_slug, list);
    }

    try {
      const atlasRes = await this.fetchImpl(`${this.baseUrl}/atlases/campus_trims_atlas.json`);
      if (atlasRes.ok) {
        this.atlasManifest = await atlasRes.json();
      } else {
        this.atlasManifest = this.manifest.shared_trim_atlas;
      }
    } catch {
      this.atlasManifest = this.manifest.shared_trim_atlas;
    }

    return this.manifest;
  }

  gpsToWorldXZ(lat, lon) {
    const lat0 = this.manifest?.campus_origin_gps?.lat ?? 23.7212;
    const lon0 = this.manifest?.campus_origin_gps?.lon ?? 89.1504;
    const x = (lon - lon0) * 111320.0 * Math.cos(THREE.MathUtils.degToRad(lat0));
    const z = -(lat - lat0) * 110540.0;
    return new THREE.Vector2(Number(x.toFixed(2)), Number(z.toFixed(2)));
  }

  placeLandmarkAtWorldCoords(object3D, landmarkSlug, yOffset = 0) {
    const records = this.assetsByLandmark.get(landmarkSlug);
    if (!records || records.length === 0) return false;

    const positioned =
      records.find((r) => r.world_x_meters !== 0 || r.world_z_meters !== 0) ?? records[0];

    object3D.position.set(positioned.world_x_meters, yOffset, positioned.world_z_meters);
    return true;
  }

  getPrimaryAsset(landmarkSlug, preferredRole) {
    const records = this.assetsByLandmark.get(landmarkSlug);
    if (!records || records.length === 0) return undefined;

    const filtered = preferredRole
      ? records.filter((r) => r.visual_role === preferredRole)
      : records;
    const pool = filtered.length > 0 ? filtered : records;

    return [...pool].sort((a, b) => {
      const areaA = a.resolution.split('x').reduce((acc, v) => acc * Number(v || 1), 1);
      const areaB = b.resolution.split('x').reduce((acc, v) => acc * Number(v || 1), 1);
      const boostA = /ultra-hd|high-res|straight-on|official/i.test(a.instruction) ? 1.5 : 1.0;
      const boostB = /ultra-hd|high-res|straight-on|official/i.test(b.instruction) ? 1.5 : 1.0;
      return areaB * boostB - areaA * boostA;
    })[0];
  }

  paceTextureUpload(tex) {
    if (!tex || this.disposed || !this.renderer?.initTexture) return Promise.resolve(tex);
    const next = this.uploadQueue.then(async () => {
      if (this.disposed) return tex;
      this.renderer.initTexture(tex);
      if (typeof requestAnimationFrame === 'function') {
        await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      } else {
        await Promise.resolve();
      }
      return tex;
    });
    this.uploadQueue = next.catch(() => {});
    return next;
  }

  loadTexture(url, options = {}) {
    if (this.disposed) return Promise.reject(new Error('IUCampusAssetLoader has been disposed.'));
    const { isSRGB = true, repeat, clamp = false, paceUpload = false } = options;
    const resolvedUrl = this.resolveTextureUrl(url);
    const cacheKey = `${resolvedUrl}|${isSRGB}|${repeat?.join(',') ?? '1,1'}|${clamp}`;

    const cached = this.textureCache.get(cacheKey);
    if (cached) return cached;

    const promise = this.textureLoader.loadAsync(resolvedUrl).then(async (tex) => {
      if (this.disposed) {
        tex.dispose();
        throw new Error('IUCampusAssetLoader disposed during texture load.');
      }
      tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;

      if (repeat) {
        tex.repeat.set(repeat[0], repeat[1]);
      }

      if (this.renderer?.capabilities?.getMaxAnisotropy) {
        tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      }

      tex.needsUpdate = true;
      this.trackedTextures.add(tex);
      if (paceUpload) {
        await this.paceTextureUpload(tex);
      }
      return tex;
    });

    this.textureCache.set(cacheKey, promise);
    return promise;
  }

  async createPBRMaterial(stem, overrides = {}) {
    const record = this.assetsByStem.get(stem);
    if (!record) {
      throw new Error(`Asset stem not found in WEBGL_TEXTURE_MANIFEST.json: ${stem}`);
    }

    const { repeat, normalScale = 1.0, nightEmissiveStem, doubleSided = false, clamp = false } = overrides;
    const urls = record.webgl_urls;

    const [albedoMap, normalMap, roughnessMap] = await Promise.all([
      urls.albedo ? this.loadTexture(urls.albedo, { isSRGB: true, repeat, clamp }) : Promise.resolve(null),
      urls.normal ? this.loadTexture(urls.normal, { isSRGB: false, repeat, clamp }) : Promise.resolve(null),
      urls.roughness
        ? this.loadTexture(urls.roughness, { isSRGB: false, repeat, clamp })
        : Promise.resolve(null),
    ]);

    const mat = new THREE.MeshStandardMaterial({
      map: albedoMap,
      normalMap: normalMap,
      normalScale: new THREE.Vector2(normalScale, normalScale),
      roughnessMap: roughnessMap,
      roughness: roughnessMap ? 1.0 : 0.75,
      metalness: record.visual_role === 'vehicle-livery' ? 0.25 : 0.04,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });
    this.trackedMaterials.add(mat);

    const emissiveUrl =
      urls.emissive ??
      (nightEmissiveStem ? this.assetsByStem.get(nightEmissiveStem)?.webgl_urls.emissive : undefined);

    if (emissiveUrl) {
      mat.emissiveMap = await this.loadTexture(emissiveUrl, { isSRGB: true, repeat, clamp });
      mat.emissive = new THREE.Color(0xffdfa8);
      mat.emissiveIntensity = 0.0;
      this.nightMaterials.push(mat);
    }

    return mat;
  }

  async createDecalMaterial(stem, polygonOffsetFactor = -2, overrides = {}) {
    const record = this.assetsByStem.get(stem);
    if (!record) {
      throw new Error(`Decal stem not found in WEBGL_TEXTURE_MANIFEST.json: ${stem}`);
    }

    const decalUrl = record.webgl_urls.decal ?? record.webgl_urls.albedo;
    if (!decalUrl) {
      throw new Error(`No decal/albedo URL defined for stem: ${stem}`);
    }

    const { alphaTest = 0.05, depthWrite = false, doubleSided = false } = overrides;
    const [decalMap, normalMap, roughnessMap] = await Promise.all([
      this.loadTexture(decalUrl, { isSRGB: true, clamp: true }),
      record.webgl_urls.normal
        ? this.loadTexture(record.webgl_urls.normal, { isSRGB: false, clamp: true })
        : Promise.resolve(null),
      record.webgl_urls.roughness
        ? this.loadTexture(record.webgl_urls.roughness, { isSRGB: false, clamp: true })
        : Promise.resolve(null),
    ]);

    const mat = new THREE.MeshStandardMaterial({
      map: decalMap,
      normalMap,
      roughnessMap,
      roughness: roughnessMap ? 1.0 : 0.7,
      transparent: true,
      alphaTest,
      depthWrite,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor,
      polygonOffsetUnits: polygonOffsetFactor,
    });
    this.trackedMaterials.add(mat);
    return mat;
  }

  async getSharedTrimAtlasMaterial() {
    if (this.sharedAtlasMaterial) return this.sharedAtlasMaterial;
    if (!this.atlasManifest) {
      throw new Error('campus_trims_atlas.json is not loaded. Call init() first.');
    }

    const { albedo, normal, roughness } = this.atlasManifest.maps;
    const [albedoMap, normalMap, roughnessMap] = await Promise.all([
      this.loadTexture(albedo, { isSRGB: true, clamp: true }),
      this.loadTexture(normal, { isSRGB: false, clamp: true }),
      this.loadTexture(roughness, { isSRGB: false, clamp: true }),
    ]);

    this.sharedAtlasMaterial = new THREE.MeshStandardMaterial({
      map: albedoMap,
      normalMap,
      roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    });
    this.trackedMaterials.add(this.sharedAtlasMaterial);

    return this.sharedAtlasMaterial;
  }

  applyUVSubRect(geometry, uvRect) {
    const uvAttr = geometry?.getAttribute?.('uv');
    if (!uvRect || !uvAttr) return false;
    const { u0 = 0, v0 = 0, u1 = 1, v1 = 1 } = uvRect;
    const uSpan = u1 - u0;
    const vSpan = v1 - v0;
    for (let i = 0; i < uvAttr.count; i++) {
      const u = THREE.MathUtils.clamp(uvAttr.getX(i), 0, 1);
      const v = THREE.MathUtils.clamp(uvAttr.getY(i), 0, 1);
      uvAttr.setXY(i, u0 + u * uSpan, v0 + v * vSpan);
    }
    uvAttr.needsUpdate = true;
    return true;
  }

  applyAtlasTileUVs(geometry, tileStem) {
    const tile = this.atlasManifest?.tiles?.[tileStem];
    if (!tile) return false;
    return this.applyUVSubRect(geometry, tile.uv_rect);
  }

  async applyEquirectangularSkybox(
    scene,
    skyboxStem = 'skybox-360__skybox-360__01',
    applyEnvironmentIBL = true
  ) {
    const record = this.assetsByStem.get(skyboxStem);
    const skyUrl = record?.webgl_urls.skybox ?? record?.webgl_urls.albedo;
    if (!skyUrl) return null;

    const skyTex = await this.loadTexture(skyUrl, { isSRGB: true, clamp: true });
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = skyTex;

    if (applyEnvironmentIBL && this.renderer) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const envRT = pmrem.fromEquirectangular(skyTex);
      this.trackedRenderTargets.add(envRT);
      scene.environment = envRT.texture;
      pmrem.dispose();
    }

    return skyTex;
  }

  setTimeOfDayMode(mode) {
    const intensity = mode === 'night' ? 1.35 : mode === 'dusk' ? 0.55 : 0.0;
    for (const mat of this.nightMaterials) {
      mat.emissiveIntensity = intensity;
    }
  }

  getLandmarkAssets(landmarkSlug) {
    return this.assetsByLandmark.get(landmarkSlug) ?? [];
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const tex of this.trackedTextures) {
      tex.dispose();
      tex.image?.close?.();
    }
    for (const mat of this.trackedMaterials) {
      mat.dispose();
    }
    for (const rt of this.trackedRenderTargets) {
      rt.dispose();
    }
    this.trackedTextures.clear();
    this.trackedMaterials.clear();
    this.trackedRenderTargets.clear();
    this.textureCache.clear();
    this.assetsByStem.clear();
    this.assetsByLandmark.clear();
    this.nightMaterials.length = 0;
    this.sharedAtlasMaterial = null;
  }
}
