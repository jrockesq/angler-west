import * as THREE from 'three';
import {
  createInstancedGroup,
  loadNormalizedGlb,
  type PropTransform,
} from './SceneryLoader';

const MAX_RINGS = 48;
const MAX_DROPLETS = 160;
const MAX_SILT = 110;

const DOCK_PILINGS: ReadonlyArray<readonly [number, number]> = [
  [-1.95, 14.5], [1.95, 14.5],
  [-1.95, 19.5], [1.95, 19.5],
  [-1.95, 24.5], [1.95, 24.5],
  [-1.95, 29.5], [1.95, 29.5],
];

const REED_CLUSTERS: ReadonlyArray<readonly [number, number]> = [
  [-6.5, 18], [-10.5, 19.5], [-14.5, 16.5], [-19, 14], [-25, 11],
  [-30, 8], [-37, 2], [-44, -4], [-49, -12],
  [7.8, 18.5], [12.5, 17.5], [17.5, 15.5], [23, 12.5], [28, 9],
  [34, 4], [40, -2], [45, -10],
];

interface RingSlot {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  delay: number;
  maxAge: number;
  startR: number;
  endR: number;
  baseOpacity: number;
}

interface ShadowTell {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vz: number;
  age: number;
  maxAge: number;
}

interface DropletSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
}

interface ReedItem {
  x: number;
  y: number;
  z: number;
  scaleH: number;
  phase: number;
  baseZRot: number;
  baseXRot: number;
  headIdx: number; // -1 if stalk has no cattail head
}

interface LilyPadItem {
  x: number;
  z: number;
  baseY: number;
  scale: number;
  rotY: number;
  phase: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Stylized low-poly alpine lake world with opaque depth-colored hazy water,
 * wooden fishing dock, cattail reeds, lily pads, pine banks, snow-capped peaks,
 * and subtle diegetic surface tells (rise rings, blurred shadows, weed boils).
 *
 * Coordinate convention:
 *  - Y = 0 is water surface.
 *  - Dock runs from shore (z = 34) straight out into shallow cove (z = 14).
 *  - Heading North (-Z) moves from Reeds -> Mid-Shelf -> Drop-Off -> Deep Basin.
 */
export class LakeWorld {
  public readonly group = new THREE.Group();

  public readonly dockMinX = -2.1;
  public readonly dockMaxX = 2.1;
  public readonly dockMinZ = 14.0;
  public readonly dockMaxZ = 34.0;
  public readonly dockDeckY = 0.85;

  private scene!: THREE.Scene;
  private waterMaterial!: THREE.ShaderMaterial;
  private elapsed = 0;
  private shadowTex!: THREE.CanvasTexture;
  private ringTex!: THREE.CanvasTexture;

  private underwaterBlend = 0;
  private readonly underwaterFogColor = new THREE.Color(0x123338);
  private readonly underwaterFogDensity = 0.068;
  private readonly workFogColor = new THREE.Color();
  private siltPoints!: THREE.Points;
  private siltMat!: THREE.ShaderMaterial;
  private siltPosAttr!: THREE.BufferAttribute;
  private siltOffsets!: Float32Array;
  private siltSeeds!: Float32Array;

  private ringPool: RingSlot[] = [];
  private ringCursor = 0;
  private shadows: ShadowTell[] = [];

  private droplets: DropletSlot[] = [];
  private dropletCursor = 0;
  private dropletPosAttr!: THREE.BufferAttribute;
  private dropletSizeAttr!: THREE.BufferAttribute;
  private dropletAlphaAttr!: THREE.BufferAttribute;
  private dropletPoints!: THREE.Points;

  private reeds: ReedItem[] = [];
  private lilyPads: LilyPadItem[] = [];
  private reedStalksInst: THREE.InstancedMesh | null = null;
  private reedHeadsInst: THREE.InstancedMesh | null = null;
  private lilyPadsInst: THREE.InstancedMesh | null = null;
  private readonly instDummy = new THREE.Object3D();

  private nextAmbientRing = 1.0;
  private nextShadow = 2.2;
  private nextWeedBoil = 2.8;

  private readonly sunDir = new THREE.Vector3(0.45, 0.72, -0.52).normalize();
  private readonly fogColor = new THREE.Color(0xb9d6e4);
  private readonly fogDensity = 0.0044;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.background = this.fogColor.clone();
    scene.fog = new THREE.FogExp2(this.fogColor.getHex(), this.fogDensity);

    this.shadowTex = this.createSoftShadowTexture();
    this.ringTex = this.createConcentricRingTexture();

    this.buildLights(scene);
    this.buildTerrain();
    this.buildWater();
    this.buildDock();
    this.buildMountains();
    this.buildReedsAndLilyPads();
    this.buildWaterFxPools();
    this.buildUnderwaterSilt();
    void this.loadInstancedScenery();

    scene.add(this.group);
  }

  /* ==========================================================================
     BATHYMETRY & COLLISION API
     ========================================================================== */

  /** Deterministic world terrain height (Y < 0 underwater, Y > 0 dry land). */
  public getTerrainHeight(x: number, z: number): number {
    // Organic lake basin ellipse centered north of the dock
    const cx = 0;
    const cz = -28;
    const rx = 74;
    const rz = 56;
    const nx = (x - cx) / rx;
    const nz = (z - cz) / rz;

    // Slight organic shoreline wobble
    const wobble =
      Math.sin(x * 0.045 + z * 0.03) * 0.07 +
      Math.cos(x * 0.09 - z * 0.05) * 0.04;
    const dist = Math.hypot(nx, nz) + wobble;

    if (dist >= 1.0) {
      // Rising banks & alpine foothills
      const bank = dist - 1.0;
      const hill =
        Math.sin(x * 0.055) * Math.cos(z * 0.05) * 1.6 +
        Math.sin(x * 0.025 + 1.2) * 2.2;
      // Keep southern landing behind the dock gentle & walkable
      const dockPathFlat = Math.exp(-((x * x) / 140)) * smoothstep(20, 48, z) * smoothstep(78, 46, z);
      const raw = 0.25 + bank * 18.0 + Math.max(0, bank * bank * 16.0) + hill * Math.min(1, bank * 1.6);
      const targetFlat = Math.max(0.25, (z - 25.5) * 0.085);
      return THREE.MathUtils.lerp(raw, targetFlat, dockPathFlat * 0.85);
    }

    // Underwater depth profile: gradual shallow cove near dock -> deep basin north
    const rimFactor = smoothstep(1.0, 0.72, dist);
    // North progression: z = 25 (shallow) -> z = -68 (deep basin)
    const northT = clamp((24 - z) / 86, 0, 1);

    // Sculpt shelf zones: Reeds (~10ft) -> Mid-Shelf (~20ft) -> Drop-Off (~35ft) -> Deep Basin (~60ft)
    const baseDepthM =
      3.0 * rimFactor +
      5.5 * smoothstep(0.14, 0.36, northT) * rimFactor +
      7.2 * smoothstep(0.46, 0.68, northT) * rimFactor +
      10.8 * smoothstep(0.70, 0.92, northT) * rimFactor;

    const microBed = Math.sin(x * 0.14) * Math.cos(z * 0.12) * 0.35;
    // Keep southern cove right around the dock gently sloped (~2 to 12ft)
    const shoreFade = smoothstep(28, 17, z);
    const finalDepth = Math.max(0.35, baseDepthM * (0.28 + 0.72 * shoreFade) + microBed);

    return -finalDepth;
  }

  public getWaterDepthFt(x: number, z: number): number {
    const h = this.getTerrainHeight(x, z);
    return h < 0 ? Math.min(68, -h * 2.4) : 0;
  }

  /** Matches the water shader vertex displacement so boats bob accurately on visible ripples. */
  public getWaveHeight(x: number, z: number): number {
    const depth = this.getWaterDepthFt(x, z);
    const waveScale = smoothstep(0.0, 8.0, depth);
    return (
      (Math.sin(x * 0.28 + this.elapsed * 1.35) * 0.055 +
        Math.cos(z * 0.24 - this.elapsed * 1.05) * 0.045 +
        Math.sin((x + z) * 0.16 + this.elapsed * 0.85) * 0.03) *
      waveScale
    );
  }

  public getZoneLabel(depthFt: number): string {
    if (depthFt < 15) return 'Reeds (Shallow)';
    if (depthFt < 28) return 'Mid-Shelf';
    if (depthFt < 44) return 'Drop-Off';
    return 'Deep Basin';
  }

  public isOnDock(x: number, z: number): boolean {
    return (
      x >= this.dockMinX - 0.15 &&
      x <= this.dockMaxX + 0.15 &&
      z >= this.dockMinZ - 0.15 &&
      z <= this.dockMaxZ + 0.5
    );
  }

  public getWalkHeight(x: number, z: number): number {
    if (this.isOnDock(x, z)) {
      if (z > 30.5) {
        const t = clamp((z - 30.5) / 3.5, 0, 1);
        return THREE.MathUtils.lerp(this.dockDeckY, Math.max(0.15, this.getTerrainHeight(x, z)), t);
      }
      return this.dockDeckY;
    }
    return this.getTerrainHeight(x, z);
  }

  public isWalkable(x: number, z: number): boolean {
    if (Math.abs(x) > 95 || z > 66 || z < -98) return false;
    if (this.isOnDock(x, z)) return true;
    return this.getTerrainHeight(x, z) >= 0.08;
  }

  public isKayakNavigable(x: number, z: number): boolean {
    if (Math.abs(x) > 78 || z > 32 || z < -84) return false;
    // Avoid colliding through the wooden dock footprint
    if (
      x > this.dockMinX - 1.15 &&
      x < this.dockMaxX + 1.15 &&
      z > this.dockMinZ - 1.15 &&
      z < this.dockMaxZ + 0.8
    ) {
      return false;
    }
    return this.getWaterDepthFt(x, z) >= 2.2;
  }

  public getDockKayakSpot(): { x: number; z: number } {
    return { x: 3.45, z: 16.5 };
  }

  /* ==========================================================================
     WORLD BUILDERS
     ========================================================================== */

  private buildLights(scene: THREE.Scene): void {
    const hemi = new THREE.HemisphereLight(0xdff0ff, 0x4b634b, 0.95);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1cf, 1.45);
    sun.position.set(this.sunDir.x * 120, this.sunDir.y * 120, this.sunDir.z * 120);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 260;
    const d = 65;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const fill = new THREE.DirectionalLight(0x8ec1db, 0.35);
    fill.position.set(-50, 30, 60);
    scene.add(fill);
  }

  private buildTerrain(): void {
    const size = 240;
    const segs = 96;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    const cDeepBed = new THREE.Color(0x1f2d2c);
    const cWetGravel = new THREE.Color(0x7c715c);
    const cSand = new THREE.Color(0xb9a47a);
    const cGrass = new THREE.Color(0x567c46);
    const cForest = new THREE.Color(0x3a5d3b);
    const cRock = new THREE.Color(0x6e7372);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.getTerrainHeight(x, z);
      pos.setY(i, h);

      if (h < -0.45) {
        c.copy(cDeepBed).lerp(cWetGravel, clamp((h + 5.5) / 5.05, 0, 1));
      } else if (h < 0.35) {
        // Damp shoreline gravel/wet sand band meeting the water edge
        c.copy(cWetGravel).lerp(cSand, clamp((h + 0.45) / 0.8, 0, 1));
      } else if (h < 1.15) {
        c.copy(cSand).lerp(cGrass, clamp((h - 0.35) / 0.8, 0, 1));
      } else if (h < 3.2) {
        // Gentle meadow grass bank behind the shoreline
        c.copy(cGrass).lerp(cForest, clamp((h - 1.15) / 2.05, 0, 0.35));
      } else if (h < 9.0) {
        c.copy(cGrass).lerp(cForest, clamp(0.35 + (h - 3.2) / 5.8 * 0.65, 0, 1));
      } else {
        c.copy(cForest).lerp(cRock, clamp((h - 9.0) / 13.5, 0, 1));
      }

      // Subtle low-poly variation
      const shade = 0.94 + Math.sin(x * 0.35 + z * 0.25) * 0.06;
      colors[i * 3] = clamp(c.r * shade, 0, 1);
      colors[i * 3 + 1] = clamp(c.g * shade, 0, 1);
      colors[i * 3 + 2] = clamp(c.b * shade, 0, 1);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      flatShading: true,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildWater(): void {
    const size = 210;
    const segs = 112;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const depths = new Float32Array(pos.count);
    const foam = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const d = this.getWaterDepthFt(vx, vz);
      depths[i] = d;

      // Shoreline foam mask
      let f = 1.0 - smoothstep(0.25, 3.0, d);
      // Dock piling foam collars
      for (let p = 0; p < DOCK_PILINGS.length; p++) {
        const dx = vx - DOCK_PILINGS[p][0];
        const dz = vz - DOCK_PILINGS[p][1];
        const dist = Math.hypot(dx, dz);
        if (dist < 1.65) {
          f = Math.max(f, 1.0 - smoothstep(0.2, 1.65, dist));
        }
      }
      // Subtle reed cluster foam halos
      for (let r = 0; r < REED_CLUSTERS.length; r++) {
        const dx = vx - REED_CLUSTERS[r][0];
        const dz = vz - REED_CLUSTERS[r][1];
        const dist = Math.hypot(dx, dz);
        if (dist < 2.8) {
          f = Math.max(f, (1.0 - smoothstep(0.4, 2.8, dist)) * 0.62);
        }
      }
      foam[i] = clamp(f, 0, 1);
    }
    geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
    geo.setAttribute('aFoam', new THREE.BufferAttribute(foam, 1));

    // Single-pass opaque alpine water ShaderMaterial (60 FPS Chromebook-friendly, zero planar render targets)
    this.waterMaterial = new THREE.ShaderMaterial({
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: this.sunDir.clone() },
        uFogColor: { value: this.fogColor.clone() },
        uFogDensity: { value: this.fogDensity },
        uShallowColor: { value: new THREE.Color(0x4d7d6e) }, // Olive-teal (~10ft)
        uMidColor: { value: new THREE.Color(0x2a6878) }, // Mid-shelf teal (~20ft)
        uDropColor: { value: new THREE.Color(0x1c4357) }, // Drop-off slate (~35ft)
        uDeepColor: { value: new THREE.Color(0x0d2136) }, // Deep basin dark navy (~60ft)
        uSkyColor: { value: new THREE.Color(0xa6cde3) },
        uHorizonColor: { value: new THREE.Color(0xe5dfd0) }, // Warm sunlit mountain horizon tint
        uSunColor: { value: new THREE.Color(0xfff4d4) },
      },
      vertexShader: /* glsl */ `
        attribute float aDepth;
        attribute float aFoam;
        uniform float uTime;
        varying float vDepth;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying float vFogDepth;

        void main() {
          vec3 p = position;
          float waveScale = smoothstep(0.0, 8.0, aDepth);
          p.y += (sin(p.x * 0.28 + uTime * 1.35) * 0.055 +
                  cos(p.z * 0.24 - uTime * 1.05) * 0.045 +
                  sin((p.x + p.z) * 0.16 + uTime * 0.85) * 0.03) * waveScale;

          vec4 worldPos = modelMatrix * vec4(p, 1.0);
          vWorldPos = worldPos.xyz;
          vDepth = aDepth;
          vFoam = aFoam;

          vec4 mvPos = viewMatrix * worldPos;
          vFogDepth = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform vec3 uShallowColor;
        uniform vec3 uMidColor;
        uniform vec3 uDropColor;
        uniform vec3 uDeepColor;
        uniform vec3 uSkyColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;

        varying float vDepth;
        varying float vFoam;
        varying vec3 vWorldPos;
        varying float vFogDepth;

        // Cheap dual-harmonic ripple derivative helper for organic shimmering normals
        vec3 evalRippleLayer(vec2 p, float t) {
          float w1 = sin(p.x * 1.05 + sin(p.y * 0.55 + t * 0.7) * 0.65 + t * 1.45);
          float w2 = sin(p.y * 1.38 - cos(p.x * 0.62 - t * 0.6) * 0.55 - t * 1.18);
          float w3 = cos((p.x + p.y) * 1.95 + t * 1.85);
          float h = (w1 + w2) * 0.35 + w3 * 0.30;
          float dx = cos(p.x * 1.05 + t * 1.45) * 0.042 - sin((p.x + p.y) * 1.95 + t * 1.85) * 0.026;
          float dz = cos(p.y * 1.38 - t * 1.18) * 0.042 - sin((p.x + p.y) * 1.95 + t * 1.85) * 0.024;
          return vec3(dx, h, dz);
        }

        void main() {
          vec2 wp = vWorldPos.xz;

          // Broad moving cloud shadow & wind-gust streaks across open water
          vec2 gustUv = wp * 0.026 + vec2(uTime * 0.042, uTime * 0.028);
          float gustBand = sin(gustUv.x * 3.1 + sin(gustUv.y * 2.2) * 1.3) *
                           cos(gustUv.y * 2.6 - uTime * 0.035);
          float windCalm = 0.5 + 0.5 * gustBand;
          float gustMask = smoothstep(3.0, 18.0, vDepth);

          // Dual-layer angled ripples scrolling in opposite directions
          mat2 rotA = mat2(0.84, -0.54, 0.54, 0.84);
          mat2 rotB = mat2(0.58,  0.81, -0.81, 0.58);
          vec2 uvA = rotA * (wp * 0.62) + vec2(uTime * 0.32, -uTime * 0.18);
          vec2 uvB = rotB * (wp * 0.94) + vec2(-uTime * 0.24, uTime * 0.29);

          vec3 layerA = evalRippleLayer(uvA, uTime);
          vec3 layerB = evalRippleLayer(uvB, -uTime * 0.88);
          float rippleStrength = mix(0.68, 1.25, windCalm);
          float rippleCrest = clamp(0.5 + (layerA.y + layerB.y) * 0.52, 0.0, 1.0);

          vec3 N = normalize(vec3(
            (layerA.x + layerB.x) * rippleStrength,
            1.0,
            (layerA.z + layerB.z) * rippleStrength
          ));

          // Underwater backlit surface canopy when viewing up from the lure cam
          if (!gl_FrontFacing) {
            vec3 Vup = normalize(cameraPosition - vWorldPos);
            float sunGlow = pow(max(dot(Vup, -uSunDir), 0.0), 6.0) * 0.65;
            float canopyWave = 0.5 + 0.5 * sin(wp.x * 0.55 + uTime * 1.1) * cos(wp.y * 0.55 - uTime * 0.9);
            vec3 uCol = mix(vec3(0.08, 0.24, 0.27), vec3(0.42, 0.68, 0.68), rippleCrest * 0.5 + canopyWave * 0.22 + sunGlow);
            float uFog = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
            uCol = mix(uCol, uFogColor, clamp(uFog, 0.0, 1.0));
            gl_FragColor = vec4(uCol, 1.0);
            return;
          }

          // Rich depth-based bathymetry palette (olive-teal -> teal -> slate -> deep navy)
          vec3 col = mix(uShallowColor, uMidColor, smoothstep(4.0, 19.0, vDepth));
          col = mix(col, uDropColor, smoothstep(19.0, 35.0, vDepth));
          col = mix(col, uDeepColor, smoothstep(35.0, 58.0, vDepth));

          // Broad subtle cloud / wind contrast patches in deeper open water
          col *= 1.0 + (gustBand * 0.09) * gustMask;

          // Subtle light boost on ripple crests for mountain water clarity feel
          col += vec3(0.03, 0.06, 0.07) * smoothstep(0.55, 0.98, rippleCrest) * gustMask;

          // Improved Schlick Fresnel: grazing angles reflect warm horizon & alpine sky
          vec3 V = normalize(cameraPosition - vWorldPos);
          float ndotv = max(dot(N, V), 0.0);
          float fresnel = pow(1.0 - ndotv, 3.6);
          float horizonMix = clamp(pow(1.0 - ndotv, 1.45), 0.0, 1.0);
          vec3 reflColor = mix(uSkyColor, uHorizonColor, horizonMix * 0.58);
          col = mix(col, reflColor, clamp(fresnel * 0.72 + 0.05, 0.0, 0.78));

          // Broken sun-glint specular sparkle path stretching toward the sun
          vec3 H = normalize(uSunDir + V);
          float ndoth = max(dot(N, H), 0.0);
          float crispGlint = pow(ndoth, 165.0) * (0.45 + 0.85 * smoothstep(0.45, 0.85, rippleCrest));
          float glitterPath = pow(ndoth, 34.0) * smoothstep(0.32, 0.82, rippleCrest) * 0.58;
          col += uSunColor * (crispGlint * 1.15 + glitterPath);

          // Animated lapping foam along shallow shoreline, reeds, and dock pilings
          float lapWave = 0.5 + 0.5 * sin(vDepth * 5.2 - uTime * 2.5 + rippleCrest * 3.6);
          float shoreEdge = (1.0 - smoothstep(0.15, 1.85, vDepth));
          float foamBand = clamp(vFoam * (0.38 + 0.52 * lapWave) + shoreEdge * 0.35 * lapWave, 0.0, 1.0);
          float foamMask = smoothstep(0.34, 0.72, foamBand) * smoothstep(0.0, 0.12, vDepth + 0.08);
          col = mix(col, vec3(0.90, 0.95, 0.94), foamMask * 0.58);

          // Seamless exponential distance fog matching THREE.FogExp2
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const water = new THREE.Mesh(geo, this.waterMaterial);
    water.position.y = 0;
    this.group.add(water);
  }

  private buildDock(): void {
    const dockGroup = new THREE.Group();
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x866141,
      roughness: 0.9,
      flatShading: true,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({
      color: 0x523925,
      roughness: 0.95,
      flatShading: true,
    });

    // Individual weathered planks for crisp cel-styled lines
    const plankLen = 4.2;
    const plankW = 0.56;
    const plankGeo = new THREE.BoxGeometry(plankLen, 0.16, plankW);
    for (let z = this.dockMinZ + 0.35; z <= this.dockMaxZ - 3.6; z += 0.64) {
      const plank = new THREE.Mesh(plankGeo, woodMat);
      plank.position.set(0, this.dockDeckY - 0.08, z);
      plank.castShadow = true;
      plank.receiveShadow = true;
      dockGroup.add(plank);
    }

    // Stringer beams underneath
    const beamGeo = new THREE.BoxGeometry(0.28, 0.32, 16.8);
    for (const bx of [-1.55, 0, 1.55]) {
      const beam = new THREE.Mesh(beamGeo, darkWoodMat);
      beam.position.set(bx, this.dockDeckY - 0.3, 22.5);
      dockGroup.add(beam);
    }

    // Gentle shore approach ramp
    const rampGeo = new THREE.BoxGeometry(4.1, 0.16, 4.0);
    const ramp = new THREE.Mesh(rampGeo, woodMat);
    ramp.position.set(0, 0.56, 32.3);
    ramp.rotation.x = 0.15;
    ramp.receiveShadow = true;
    dockGroup.add(ramp);

    // Vertical wooden pilings into water + bollards
    const pileGeo = new THREE.CylinderGeometry(0.2, 0.23, 6.2, 7);
    const capGeo = new THREE.CylinderGeometry(0.23, 0.23, 0.18, 7);
    for (const [px, pz] of DOCK_PILINGS) {
      const pile = new THREE.Mesh(pileGeo, darkWoodMat);
      pile.position.set(px, -1.75, pz);
      pile.castShadow = true;
      dockGroup.add(pile);

      const cap = new THREE.Mesh(capGeo, woodMat);
      cap.position.set(px, 1.38, pz);
      dockGroup.add(cap);
    }

    this.group.add(dockGroup);
  }

  private buildMountains(): void {
    const peakMat = new THREE.MeshStandardMaterial({
      color: 0x627a8b,
      roughness: 0.96,
      flatShading: true,
    });
    const snowMat = new THREE.MeshStandardMaterial({
      color: 0xf1f3f2,
      roughness: 0.85,
      flatShading: true,
    });

    const count = 24;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const dist = 128 + (i % 3) * 14;
      const mx = Math.cos(ang) * dist;
      const mz = Math.sin(ang) * dist - 14;

      const h = 34 + ((i * 19) % 34);
      const r = 24 + ((i * 11) % 16);

      const mtn = new THREE.Mesh(new THREE.ConeGeometry(r, h, 6), peakMat);
      mtn.position.set(mx, h * 0.45 - 2, mz);
      mtn.rotation.y = i * 0.7;
      this.group.add(mtn);

      const capH = h * 0.34;
      const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.35, capH, 6), snowMat);
      cap.position.set(mx, h * 0.45 - 2 + (h - capH) * 0.5 + 0.15, mz);
      cap.rotation.y = i * 0.7;
      this.group.add(cap);
    }
  }

  /**
   * Loads all 15 CC0 Kenney GLB models in parallel and batches every repeated prop
   * with THREE.InstancedMesh (1 draw call per unique mesh/material).
   * Falls back to procedural primitives only if zero models load for a category.
   */
  private async loadInstancedScenery(): Promise<void> {
    const hash = (n: number, salt: number): number => {
      const s = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
      return s - Math.floor(s);
    };

    const isDockCorridor = (x: number, z: number): boolean =>
      Math.abs(x) < 7.8 && z > 10 && z < 48;

    const isKayakLaunch = (x: number, z: number): boolean =>
      Math.hypot(x - 3.45, z - 16.5) < 5.5;

    const generatePlacements = (
      count: number,
      salt: number,
      minH: number,
      maxH: number,
      minScale: number,
      maxScale: number,
      sinkY: number,
      radiusX = 96,
      radiusZ = 94,
      centerZ = -12
    ): PropTransform[] => {
      const list: PropTransform[] = [];
      let attempt = 0;
      while (list.length < count && attempt < count * 14) {
        attempt++;
        const x = (hash(attempt, salt) * 2 - 1) * radiusX;
        const z = (hash(attempt, salt + 3.1) * 2 - 1) * radiusZ + centerZ;
        if (isDockCorridor(x, z) || isKayakLaunch(x, z)) continue;

        const h = this.getTerrainHeight(x, z);
        if (h < minH || h > maxH) continue;

        const scale = minScale + hash(attempt, salt + 7.7) * (maxScale - minScale);
        const rotY = hash(attempt, salt + 11.3) * Math.PI * 2;
        list.push({ x, y: h - sinkY, z, rotY, scale });
      }
      return list;
    };

    // Place a couple of curated stumps & small stones flanking the dock approach
    const stumpTransforms = generatePlacements(14, 41, 0.35, 5.2, 0.85, 1.3, 0.1, 78, 72, -8);
    stumpTransforms.push(
      { x: -5.4, y: this.getTerrainHeight(-5.4, 34.5) - 0.08, z: 34.5, rotY: 0.8, scale: 1.05 },
      { x: 5.8, y: this.getTerrainHeight(5.8, 35.8) - 0.08, z: 35.8, rotY: 2.3, scale: 0.95 }
    );

    interface ModelSpec {
      file: string;
      category: 'tree' | 'rock';
      height: number;
      castShadow: boolean;
      transforms: PropTransform[];
    }

    const specs: ModelSpec[] = [
      // Primary forest ring & sloped banks (5 pine variants, ~150 instances)
      {
        file: 'tree_pineTallA_detailed.glb',
        category: 'tree',
        height: 8.6,
        castShadow: true,
        transforms: generatePlacements(34, 1, 1.1, 18.0, 0.8, 1.45, 0.18),
      },
      {
        file: 'tree_pineTallC_detailed.glb',
        category: 'tree',
        height: 9.2,
        castShadow: true,
        transforms: generatePlacements(32, 5, 1.1, 18.0, 0.8, 1.45, 0.18),
      },
      {
        file: 'tree_pineTallD_detailed.glb',
        category: 'tree',
        height: 8.8,
        castShadow: true,
        transforms: generatePlacements(32, 9, 1.1, 18.0, 0.8, 1.45, 0.18),
      },
      {
        file: 'tree_pineRoundC.glb',
        category: 'tree',
        height: 6.4,
        castShadow: true,
        transforms: generatePlacements(28, 13, 1.1, 16.5, 0.8, 1.4, 0.18),
      },
      {
        file: 'tree_pineGroundB.glb',
        category: 'tree',
        height: 5.8,
        castShadow: true,
        transforms: generatePlacements(24, 17, 1.1, 16.0, 0.8, 1.4, 0.18),
      },

      // Shoreline & camp accent trees + stumps (~48 instances)
      {
        file: 'tree_detailed.glb',
        category: 'tree',
        height: 6.5,
        castShadow: true,
        transforms: generatePlacements(12, 23, 0.75, 6.2, 0.85, 1.25, 0.14),
      },
      {
        file: 'tree_fat_darkh.glb',
        category: 'tree',
        height: 5.8,
        castShadow: true,
        transforms: generatePlacements(10, 29, 0.75, 6.2, 0.85, 1.25, 0.14),
      },
      {
        file: 'tree_small.glb',
        category: 'tree',
        height: 3.8,
        castShadow: true,
        transforms: generatePlacements(12, 35, 0.65, 5.8, 0.82, 1.25, 0.14),
      },
      {
        file: 'stump_old.glb',
        category: 'tree',
        height: 0.95,
        castShadow: true,
        transforms: stumpTransforms,
      },

      // Rock outcrops & edge boulders (6 variants, ~92 instances)
      {
        file: 'rock_tallC.glb',
        category: 'rock',
        height: 4.0,
        castShadow: true,
        transforms: generatePlacements(10, 51, 0.35, 9.5, 0.85, 1.45, 0.25, 88, 84, -14),
      },
      {
        file: 'rock_tallF.glb',
        category: 'rock',
        height: 4.4,
        castShadow: true,
        transforms: generatePlacements(10, 57, 0.35, 9.5, 0.85, 1.45, 0.25, 88, 84, -14),
      },
      {
        file: 'rock_tallI.glb',
        category: 'rock',
        height: 3.8,
        castShadow: true,
        transforms: [
          ...generatePlacements(8, 61, 0.35, 9.5, 0.85, 1.45, 0.25, 88, 84, -14),
          // Half-submerged rocky point outcrops breaking the waterline
          ...generatePlacements(6, 97, -1.25, 0.25, 0.9, 1.35, 0.05, 80, 74, -18),
        ],
      },
      {
        file: 'stone_largeD.glb',
        category: 'rock',
        height: 1.7,
        castShadow: false,
        transforms: [
          ...generatePlacements(18, 67, -0.45, 1.8, 0.85, 1.35, 0.12, 82, 76, -18),
          // Half-submerged shoreline boulders
          ...generatePlacements(14, 89, -1.25, 0.25, 0.95, 1.45, 0.05, 82, 76, -18),
        ],
      },
      {
        file: 'stone_largeF.glb',
        category: 'rock',
        height: 1.9,
        castShadow: false,
        transforms: [
          ...generatePlacements(18, 73, -0.45, 1.8, 0.85, 1.35, 0.12, 82, 76, -18),
          // Half-submerged shoreline boulders
          ...generatePlacements(14, 93, -1.25, 0.25, 0.95, 1.45, 0.05, 82, 76, -18),
        ],
      },
      {
        file: 'stone_smallD.glb',
        category: 'rock',
        height: 0.78,
        castShadow: false,
        transforms: generatePlacements(24, 79, -0.55, 1.6, 0.75, 1.3, 0.08, 80, 74, -18),
      },
    ];

    const results = await Promise.all(
      specs.map(async (spec) => ({
        spec,
        parts: await loadNormalizedGlb(`assets/models/${spec.file}`, spec.height),
      }))
    );

    let loadedTrees = 0;
    let loadedRocks = 0;

    for (const { spec, parts } of results) {
      if (!parts || spec.transforms.length === 0) continue;
      this.group.add(createInstancedGroup(parts, spec.transforms, spec.castShadow));
      if (spec.category === 'tree') loadedTrees++;
      else loadedRocks++;
    }

    if (loadedTrees === 0) this.buildFallbackTrees();
    if (loadedRocks === 0) this.buildFallbackBoulders();
  }

  private buildFallbackTrees(): void {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4028, roughness: 0.95, flatShading: true });
    const leafDark = new THREE.MeshStandardMaterial({ color: 0x264835, roughness: 0.9, flatShading: true });
    const leafMid = new THREE.MeshStandardMaterial({ color: 0x315c41, roughness: 0.9, flatShading: true });

    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.34, 2.4, 6);
    const cone1Geo = new THREE.ConeGeometry(2.1, 3.6, 6);
    const cone2Geo = new THREE.ConeGeometry(1.55, 3.1, 6);
    const cone3Geo = new THREE.ConeGeometry(0.95, 2.4, 6);

    let placed = 0;
    for (let i = 0; i < 320 && placed < 95; i++) {
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233 + 1.4) * 43758.5453;
      const x = ((s1 - Math.floor(s1)) * 2 - 1) * 92;
      const z = ((s2 - Math.floor(s2)) * 2 - 1) * 90 - 12;
      if (Math.abs(x) < 7.5 && z > 18 && z < 48) continue;

      const h = this.getTerrainHeight(x, z);
      if (h < 1.2 || h > 16.5) continue;

      const scale = 0.8 + ((i * 7) % 10) * 0.075;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.1;
      trunk.castShadow = true;
      tree.add(trunk);

      const c1 = new THREE.Mesh(cone1Geo, i % 2 === 0 ? leafDark : leafMid);
      c1.position.y = 3.2;
      c1.castShadow = true;
      tree.add(c1);

      const c2 = new THREE.Mesh(cone2Geo, i % 2 === 0 ? leafMid : leafDark);
      c2.position.y = 5.1;
      c2.castShadow = true;
      tree.add(c2);

      const c3 = new THREE.Mesh(cone3Geo, leafMid);
      c3.position.y = 6.7;
      tree.add(c3);

      tree.position.set(x, h - 0.15, z);
      tree.scale.setScalar(scale);
      tree.rotation.y = i * 1.13;
      this.group.add(tree);
      placed++;
    }
  }

  private buildFallbackBoulders(): void {
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x7a7e7b, roughness: 0.92, flatShading: true });
    const rockGeo = new THREE.DodecahedronGeometry(1.0, 0);

    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2 + 0.18;
      const dist = 66 + ((i * 13) % 14);
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist * 0.78 - 22;
      if (Math.abs(bx) < 8 && bz > 10) continue;
      const h = this.getTerrainHeight(bx, bz);
      if (h < -0.6 || h > 2.8) continue;

      const rock = new THREE.Mesh(rockGeo, rockMat);
      rock.position.set(bx, h + 0.25, bz);
      rock.scale.set(1.2 + (i % 3) * 0.6, 0.75 + (i % 2) * 0.45, 1.1 + ((i + 1) % 3) * 0.5);
      rock.rotation.set(i * 0.3, i * 0.9, 0);
      this.group.add(rock);
    }
  }

  private buildReedsAndLilyPads(): void {
    const stalkMat = new THREE.MeshStandardMaterial({ color: 0x4d7341, roughness: 0.9 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.95 });
    const padMat = new THREE.MeshStandardMaterial({ color: 0x467e46, roughness: 0.78, flatShading: true });

    // Pivot stalk & head geometry around base (y=0) so swaying pivots cleanly from the lakebed
    const stalkGeo = new THREE.CylinderGeometry(0.04, 0.055, 2.2, 5);
    stalkGeo.translate(0, 1.1, 0);
    const headGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.42, 6);
    headGeo.translate(0, 1.9, 0);
    const padGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.06, 9, 1, false, 0.22, Math.PI * 2 - 0.44);

    let headCount = 0;
    for (let c = 0; c < REED_CLUSTERS.length; c++) {
      const [cx, cz] = REED_CLUSTERS[c];
      for (let i = 0; i < 7; i++) {
        const ox = Math.cos(i * 1.1 + c) * (0.9 + (i % 3) * 0.55);
        const oz = Math.sin(i * 1.3 + c) * (0.8 + (i % 2) * 0.55);
        const rx = cx + ox;
        const rz = cz + oz;
        const depth = this.getWaterDepthFt(rx, rz);
        if (depth > 13 || depth < 1.2) continue;

        const scaleH = 0.85 + ((i + c) % 4) * 0.18;
        const baseZRot = ((i % 3) - 1) * 0.08;
        const baseXRot = (((i + c) % 3) - 1) * 0.06;
        const hasHead = i % 2 === 0;
        const headIdx = hasHead ? headCount++ : -1;

        this.reeds.push({
          x: rx,
          y: -0.35,
          z: rz,
          scaleH,
          phase: c * 0.8 + i * 0.5,
          baseZRot,
          baseXRot,
          headIdx,
        });
      }

      // Floating lily pads next to reed clusters
      for (let p = 0; p < 3; p++) {
        const px = cx + Math.cos(p * 2.1 + c) * 2.2;
        const pz = cz - 1.5 + Math.sin(p * 2.1 + c) * 1.6;
        if (this.getWaterDepthFt(px, pz) < 2) continue;

        this.lilyPads.push({
          x: px,
          z: pz,
          baseY: 0.04,
          scale: 0.75 + (p % 2) * 0.35,
          rotY: p * 1.7 + c,
          phase: p * 1.4 + c,
        });
      }
    }

    if (this.reeds.length > 0) {
      this.reedStalksInst = new THREE.InstancedMesh(stalkGeo, stalkMat, this.reeds.length);
      this.reedStalksInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(this.reedStalksInst);

      if (headCount > 0) {
        this.reedHeadsInst = new THREE.InstancedMesh(headGeo, headMat, headCount);
        this.reedHeadsInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(this.reedHeadsInst);
      }
    }

    if (this.lilyPads.length > 0) {
      this.lilyPadsInst = new THREE.InstancedMesh(padGeo, padMat, this.lilyPads.length);
      this.lilyPadsInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(this.lilyPadsInst);
    }

    this.updateReedAndPadInstances();
  }

  private updateReedAndPadInstances(): void {
    const dummy = this.instDummy;
    if (this.reedStalksInst) {
      for (let i = 0; i < this.reeds.length; i++) {
        const r = this.reeds[i];
        const rotZ = r.baseZRot + Math.sin(this.elapsed * 1.4 + r.phase) * 0.09;
        const rotX = r.baseXRot + Math.cos(this.elapsed * 1.1 + r.phase) * 0.05;
        dummy.position.set(r.x, r.y, r.z);
        dummy.rotation.set(rotX, 0, rotZ);
        dummy.scale.set(1, r.scaleH, 1);
        dummy.updateMatrix();
        this.reedStalksInst.setMatrixAt(i, dummy.matrix);
        if (this.reedHeadsInst && r.headIdx >= 0) {
          this.reedHeadsInst.setMatrixAt(r.headIdx, dummy.matrix);
        }
      }
      this.reedStalksInst.instanceMatrix.needsUpdate = true;
      if (this.reedHeadsInst) {
        this.reedHeadsInst.instanceMatrix.needsUpdate = true;
      }
    }

    if (this.lilyPadsInst) {
      for (let i = 0; i < this.lilyPads.length; i++) {
        const pad = this.lilyPads[i];
        dummy.position.set(pad.x, pad.baseY + Math.sin(this.elapsed * 1.6 + pad.phase) * 0.035, pad.z);
        dummy.rotation.set(0, pad.rotY, 0);
        dummy.scale.setScalar(pad.scale);
        dummy.updateMatrix();
        this.lilyPadsInst.setMatrixAt(i, dummy.matrix);
      }
      this.lilyPadsInst.instanceMatrix.needsUpdate = true;
    }
  }

  private createSoftShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 32, 4, 64, 32, 58);
    grad.addColorStop(0, 'rgba(6, 16, 20, 0.72)');
    grad.addColorStop(0.55, 'rgba(6, 16, 20, 0.32)');
    grad.addColorStop(1, 'rgba(6, 16, 20, 0)');
    ctx.fillStyle = grad;
    ctx.scale(1, 0.5);
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    return new THREE.CanvasTexture(c);
  }

  private createConcentricRingTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    // Outer crisp ripple ring
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 4.2;
    ctx.stroke();
    // Subtle inner concentric echo ring
    ctx.beginPath();
    ctx.arc(64, 64, 34, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(230, 248, 255, 0.52)';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    return new THREE.CanvasTexture(c);
  }

  /** Pre-allocates pooled ring decals and single-draw-call droplet Points (zero GC per frame). */
  private buildWaterFxPools(): void {
    const ringGeo = new THREE.PlaneGeometry(2, 2);
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < MAX_RINGS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.ringTex,
        color: 0xf0fbff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.ringPool.push({
        active: false,
        mesh,
        mat,
        age: 0,
        delay: 0,
        maxAge: 1,
        startR: 0.2,
        endR: 2.0,
        baseOpacity: 0.8,
      });
    }

    // Pooled droplet particle system (1 draw call!)
    const positions = new Float32Array(MAX_DROPLETS * 3);
    const sizes = new Float32Array(MAX_DROPLETS);
    const alphas = new Float32Array(MAX_DROPLETS);

    for (let i = 0; i < MAX_DROPLETS; i++) {
      this.droplets.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.5,
        size: 10,
      });
      positions[i * 3 + 1] = -100;
    }

    const pGeo = new THREE.BufferGeometry();
    this.dropletPosAttr = new THREE.BufferAttribute(positions, 3);
    this.dropletSizeAttr = new THREE.BufferAttribute(sizes, 1);
    this.dropletAlphaAttr = new THREE.BufferAttribute(alphas, 1);
    pGeo.setAttribute('position', this.dropletPosAttr);
    pGeo.setAttribute('aSize', this.dropletSizeAttr);
    pGeo.setAttribute('aAlpha', this.dropletAlphaAttr);

    const pMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (28.0 / max(1.0, -mvPos.z));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;
          float soft = smoothstep(0.5, 0.08, d);
          gl_FragColor = vec4(0.92, 0.98, 1.0, soft * vAlpha);
        }
      `,
    });

    this.dropletPoints = new THREE.Points(pGeo, pMat);
    this.dropletPoints.frustumCulled = false;
    this.group.add(this.dropletPoints);
  }

  private buildUnderwaterSilt(): void {
    const positions = new Float32Array(MAX_SILT * 3);
    this.siltOffsets = new Float32Array(MAX_SILT * 3);
    this.siltSeeds = new Float32Array(MAX_SILT * 2);

    for (let i = 0; i < MAX_SILT; i++) {
      this.siltOffsets[i * 3] = (Math.random() * 2 - 1) * 14;
      this.siltOffsets[i * 3 + 1] = (Math.random() * 2 - 1) * 6;
      this.siltOffsets[i * 3 + 2] = (Math.random() * 2 - 1) * 14;
      this.siltSeeds[i * 2] = Math.random() * Math.PI * 2;
      this.siltSeeds[i * 2 + 1] = 2.5 + Math.random() * 4.5; // size
      positions[i * 3 + 1] = -20;
    }

    const geo = new THREE.BufferGeometry();
    this.siltPosAttr = new THREE.BufferAttribute(positions, 3);
    geo.setAttribute('position', this.siltPosAttr);
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(MAX_SILT).map((_, i) => this.siltSeeds[i * 2 + 1]), 1));

    this.siltMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uOpacity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        varying float vDist;
        void main() {
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vDist = -mvPos.z;
          gl_PointSize = aSize * (22.0 / max(1.0, vDist));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying float vDist;
        void main() {
          if (uOpacity <= 0.01) discard;
          float d = length(gl_PointCoord - vec2(0.5));
          if (d > 0.5) discard;
          float fade = smoothstep(22.0, 4.0, vDist);
          gl_FragColor = vec4(0.68, 0.88, 0.86, smoothstep(0.5, 0.1, d) * uOpacity * fade * 0.52);
        }
      `,
    });

    this.siltPoints = new THREE.Points(geo, this.siltMat);
    this.siltPoints.frustumCulled = false;
    this.siltPoints.visible = false;
    this.group.add(this.siltPoints);
  }

  /** Smoothly transitions scene fog, sky background, and drifting silt/bubbles for underwater retrieve cam. */
  public setUnderwaterAtmosphere(active: boolean, anchor: THREE.Vector3, dt: number): void {
    const target = active ? 1 : 0;
    this.underwaterBlend += (target - this.underwaterBlend) * Math.min(1, dt * 4.5);
    if (Math.abs(this.underwaterBlend - target) < 0.002) {
      this.underwaterBlend = target;
    }

    const b = this.underwaterBlend;
    this.workFogColor.copy(this.fogColor).lerp(this.underwaterFogColor, b);
    const density = THREE.MathUtils.lerp(this.fogDensity, this.underwaterFogDensity, b);

    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.workFogColor);
    }
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.workFogColor);
      this.scene.fog.density = density;
    }
    this.waterMaterial.uniforms.uFogColor.value.copy(this.workFogColor);
    this.waterMaterial.uniforms.uFogDensity.value = density;

    const showSilt = b > 0.02;
    this.siltPoints.visible = showSilt;
    this.siltMat.uniforms.uOpacity.value = b;

    if (showSilt) {
      for (let i = 0; i < MAX_SILT; i++) {
        const phase = this.siltSeeds[i * 2];
        const ox = this.siltOffsets[i * 3];
        let oy = this.siltOffsets[i * 3 + 1] + dt * (0.28 + (i % 3) * 0.14);
        const oz = this.siltOffsets[i * 3 + 2];
        if (oy > 6) oy = -6;
        this.siltOffsets[i * 3 + 1] = oy;

        const wx = anchor.x + ox + Math.sin(this.elapsed * 0.6 + phase) * 0.35;
        const wy = Math.min(-0.22, anchor.y + oy);
        const wz = anchor.z + oz + Math.cos(this.elapsed * 0.55 + phase) * 0.35;
        this.siltPosAttr.setXYZ(i, wx, wy, wz);
      }
      this.siltPosAttr.needsUpdate = true;
    }
  }

  /* ==========================================================================
     DIEGETIC SURFACE TELLS & POOLED ZERO-GC FX
     ========================================================================== */

  private activateRingSlot(
    x: number,
    z: number,
    startR: number,
    endR: number,
    color: number,
    delay: number,
    baseOpacity: number
  ): void {
    const slot = this.ringPool[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % MAX_RINGS;

    slot.active = true;
    slot.age = 0;
    slot.delay = delay;
    slot.maxAge = 1.05 + endR * 0.16;
    slot.startR = startR;
    slot.endR = endR;
    slot.baseOpacity = baseOpacity;
    slot.mat.color.setHex(color);
    slot.mat.opacity = 0;
    slot.mesh.position.set(x, 0.06, z);
    slot.mesh.scale.setScalar(startR);
    slot.mesh.visible = delay <= 0;
  }

  public spawnSplashRing(
    x: number,
    z: number,
    maxRadius = 2.4,
    color = 0xeefaff,
    doubleRing = maxRadius >= 2.8
  ): void {
    this.activateRingSlot(x, z, 0.22, maxRadius, color, 0, 0.8);
    if (doubleRing) {
      this.activateRingSlot(x, z, 0.18, maxRadius * 0.72, 0xffffff, 0.14, 0.68);
    }
  }

  public spawnWaterSpray(x: number, z: number, count = 8, power = 1.0): void {
    for (let i = 0; i < count; i++) {
      const slot = this.droplets[this.dropletCursor];
      this.dropletCursor = (this.dropletCursor + 1) % MAX_DROPLETS;

      const ang = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.55;
      const spd = (1.6 + Math.random() * 2.5) * power;
      slot.active = true;
      slot.x = x + Math.cos(ang) * 0.12;
      slot.y = 0.14;
      slot.z = z + Math.sin(ang) * 0.12;
      slot.vx = Math.cos(ang) * spd;
      slot.vy = (3.4 + Math.random() * 3.0) * power;
      slot.vz = Math.sin(ang) * spd;
      slot.age = 0;
      slot.maxAge = 0.48 + Math.random() * 0.26;
      slot.size = (5.5 + Math.random() * 4.5) * Math.min(1.4, 0.75 + power * 0.35);
    }
  }

  private spawnAmbientShadow(): void {
    const x = (Math.random() * 2 - 1) * 32;
    const z = -2 + Math.random() * 20;
    if (this.getWaterDepthFt(x, z) < 3.5) return;

    const geo = new THREE.PlaneGeometry(3.2 + Math.random() * 1.8, 1.4 + Math.random() * 0.8);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.85 + Math.random() * 0.9;
    mesh.position.set(x, 0.032, z);
    mesh.rotation.y = -angle;
    this.group.add(mesh);

    this.shadows.push({
      mesh,
      mat,
      vx: Math.cos(angle) * speed,
      vz: Math.sin(angle) * speed,
      age: 0,
      maxAge: 4.5 + Math.random() * 3.0,
    });
  }

  public update(dt: number): void {
    this.elapsed += dt;
    this.waterMaterial.uniforms.uTime.value = this.elapsed;

    // Gentle wind sway on instanced reeds & bobbing lily pads (3 draw calls total)
    this.updateReedAndPadInstances();

    // Periodic ambient fish rise rings across the lake
    this.nextAmbientRing -= dt;
    if (this.nextAmbientRing <= 0) {
      this.nextAmbientRing = 1.6 + Math.random() * 2.1;
      const rx = (Math.random() * 2 - 1) * 48;
      const rz = -56 + Math.random() * 72;
      if (this.getWaterDepthFt(rx, rz) >= 4) {
        this.spawnSplashRing(rx, rz, 2.2 + Math.random() * 1.6, 0xd8eff5);
      }
    }

    // Light weed boils near the reeds
    this.nextWeedBoil -= dt;
    if (this.nextWeedBoil <= 0) {
      this.nextWeedBoil = 3.2 + Math.random() * 3.0;
      const wx = (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 16);
      const wz = 12 + Math.random() * 7;
      if (this.getWaterDepthFt(wx, wz) >= 2.5) {
        this.spawnSplashRing(wx, wz, 1.5, 0xc9e4d8);
      }
    }

    // Occasional vague dark blurred shadow gliding shallow
    this.nextShadow -= dt;
    if (this.nextShadow <= 0 && this.shadows.length < 3) {
      this.nextShadow = 3.8 + Math.random() * 3.2;
      this.spawnAmbientShadow();
    }

    // Update pooled concentric rise/splash rings
    for (let i = 0; i < MAX_RINGS; i++) {
      const r = this.ringPool[i];
      if (!r.active) continue;
      if (r.delay > 0) {
        r.delay -= dt;
        if (r.delay <= 0) r.mesh.visible = true;
        continue;
      }
      r.age += dt;
      const t = r.age / r.maxAge;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 2);
      r.mesh.scale.setScalar(THREE.MathUtils.lerp(r.startR, r.endR, ease));
      r.mat.opacity = r.baseOpacity * (1 - t);
    }

    // Update gliding blurred shadow tells
    for (let i = this.shadows.length - 1; i >= 0; i--) {
      const s = this.shadows[i];
      s.age += dt;
      const t = s.age / s.maxAge;
      if (t >= 1 || this.getWaterDepthFt(s.mesh.position.x, s.mesh.position.z) < 2.2) {
        this.group.remove(s.mesh);
        s.mesh.geometry.dispose();
        s.mat.dispose();
        this.shadows.splice(i, 1);
        continue;
      }
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.z += s.vz * dt;
      const fade = Math.sin(t * Math.PI);
      s.mat.opacity = fade * 0.24;
    }

    // Update pooled droplet particles (single Points GPU upload)
    let dirty = false;
    for (let i = 0; i < MAX_DROPLETS; i++) {
      const d = this.droplets[i];
      if (!d.active) continue;
      dirty = true;
      d.age += dt;
      if (d.age >= d.maxAge || d.y < -0.1) {
        d.active = false;
        this.dropletAlphaAttr.setX(i, 0);
        this.dropletPosAttr.setXYZ(i, 0, -100, 0);
        continue;
      }
      d.vy -= 11.8 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const t = d.age / d.maxAge;
      this.dropletPosAttr.setXYZ(i, d.x, d.y, d.z);
      this.dropletSizeAttr.setX(i, d.size * (1 - t * 0.45));
      this.dropletAlphaAttr.setX(i, 0.92 * (1 - t * t));
    }
    if (dirty) {
      this.dropletPosAttr.needsUpdate = true;
      this.dropletSizeAttr.needsUpdate = true;
      this.dropletAlphaAttr.needsUpdate = true;
    }
  }
}
