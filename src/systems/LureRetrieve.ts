import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  rollCatchAtDepth,
  type BaitId,
  type FishSpeciesConfig,
  type FishSpeciesId,
} from '../data/fishData';
import type { LakeWorld } from '../world/LakeWorld';

export type ChaseStatus = 'NONE' | 'CURIOUS' | 'FOLLOW' | 'STRIKE';
export type LureAction = 'SINKING' | 'DIVING' | 'PAUSED' | 'TWITCH';

type FishAIState = 'CRUISE' | 'CURIOUS' | 'FOLLOW' | 'STRIKE';

interface HeroModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export interface HeroSwimUniforms {
  uWagPhase: { value: number };
  uWagAmp: { value: number };
  uHalfLen: { value: number };
  uBodyLen: { value: number };
}

export interface HeroBreachInstance {
  root: THREE.Group;
  uniforms: HeroSwimUniforms;
  materials: THREE.Material[];
  baseLen: number;
  sizeScale: number;
}

interface UnderwaterFishActor {
  species: FishSpeciesConfig;
  root: THREE.Group;
  bodyLen: number;
  sizeScale: number;
  // Style 3 flexing plane fields (null when using 3D hero FBX)
  geometry: THREE.PlaneGeometry | null;
  baseX: Float32Array | null;
  normT: Float32Array | null; // 0 = snout (+Z), 1 = tail (-Z)
  // 3D hero FBX fields (null when using Style 3 plane)
  heroUniforms: HeroSwimUniforms | null;
  clonedMaterials: THREE.Material[];
  pos: THREE.Vector3;
  yaw: number;
  speed: number;
  state: FishAIState;
  hesitateTimer: number;
  followTime: number;
  patrolTarget: THREE.Vector3;
  patrolTimer: number;
  wagPhase: number;
}

export const SPECIES_LENGTH: Record<FishSpeciesId, number> = {
  yellow_perch: 0.68, // ~0.41x bass
  rainbow_trout: 1.45, // ~0.88x bass
  smallmouth_bass: 1.5, // ~0.91x bass
  largemouth_bass: 1.65, // 1.00x baseline
  golden_carp: 2.15, // ~1.30x bass
  lake_trout: 2.35, // ~1.42x bass
  white_sturgeon: 4.35, // ~2.64x bass
};

const HERO_MODEL_URLS: Partial<Record<FishSpeciesId, string>> = {
  rainbow_trout: 'assets/models/fish/rainbow_trout.glb',
  lake_trout: 'assets/models/fish/lake_trout.glb',
  largemouth_bass: 'assets/models/fish/largemouth_bass.glb',
  white_sturgeon: 'assets/models/fish/white_sturgeon.glb',
  golden_carp: 'assets/models/fish/golden_carp.glb',
  yellow_perch: 'assets/models/fish/yellow_perch.glb',
  smallmouth_bass: 'assets/models/fish/smallmouth_bass.glb',
};

const HERO_MODEL_ROT_OFFSET: Partial<Record<FishSpeciesId, { x?: number; y?: number; z?: number }>> = {
  // White Sturgeon's wide pectoral fins exceed its vertical height, so auto-roll tips it +90°;
  // apply -PI/2 Z-roll to restore dorsal fin & scutes upright (+Y) and barbels below (-Y).
  white_sturgeon: { z: -Math.PI / 2 },
};

const SPECIES_FALLBACK_TINT: Record<FishSpeciesId, number> = {
  rainbow_trout: 0x6f9e95,
  largemouth_bass: 0x4f7854,
  lake_trout: 0x5c7574,
  white_sturgeon: 0x688292,
  golden_carp: 0xb88b3a,
  yellow_perch: 0x9aa44c,
  smallmouth_bass: 0x7c6e46,
};

const LURE_MODEL_URLS = {
  jerkbait: 'assets/models/lures/jerkbait.glb',
  spoon: 'assets/models/lures/spoon.glb',
} as const;

type LureStyle = keyof typeof LURE_MODEL_URLS;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Sega Bass Fishing-style underwater crankbait retrieve and flexing Style 3 fish AI.
 *
 * Uses the exact preloaded Style 3 PNGs mapped onto 14-segment double-sided planes
 * with head-anchored sine-wave spine flex, tinted softly into the murky teal fog.
 * Spawns 0-2 fish further out in the sightline with picky chase/hesitation/twitch AI.
 */
export class LureRetrieve {
  public readonly group = new THREE.Group();
  public active = false;

  private readonly world: LakeWorld;
  private readonly swimTextures: Map<FishSpeciesId, THREE.Texture>;
  private readonly heroModels = new Map<FishSpeciesId, HeroModelPart[]>();
  private readonly onStrike: (species: FishSpeciesConfig) => void;

  // Crankbait / Spoon lure
  private readonly lureGroup = new THREE.Group();
  private readonly fallbackLureGroup = new THREE.Group();
  private readonly lureModels = new Map<LureStyle, THREE.Group>();
  private activeLureStyle: LureStyle = 'jerkbait';
  private readonly lurePos = new THREE.Vector3();
  private lureSpeed = 0;
  private lurePitch = 0;
  private wobblePhase = 0;
  private twitchTimer = 0;
  private settleTimer = 0;
  private reelHoldTime = 0;
  private wasReeling = false;
  private retrieveDir = new THREE.Vector3(0, 0, 1);

  // Chase fish actors
  private fishActors: UnderwaterFishActor[] = [];
  private followStatus: ChaseStatus = 'NONE';
  private hitStopTimer = 0;
  private strikeFired = false;

  // Reusable camera rig vectors
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: LakeWorld,
    swimTextures: Map<FishSpeciesId, THREE.Texture>,
    onStrike: (species: FishSpeciesConfig) => void
  ) {
    this.world = world;
    this.swimTextures = swimTextures;
    this.onStrike = onStrike;
    this.buildCrankbait();
    this.group.visible = false;
    scene.add(this.group);

    for (const [speciesId, url] of Object.entries(HERO_MODEL_URLS) as Array<[FishSpeciesId, string]>) {
      void this.preloadHeroModel(speciesId, url, SPECIES_LENGTH[speciesId]);
    }
    void this.preloadLureModel('jerkbait', LURE_MODEL_URLS.jerkbait, 0.58, false);
    void this.preloadLureModel('spoon', LURE_MODEL_URLS.spoon, 0.44, true);
  }

  private async preloadLureModel(
    style: LureStyle,
    url: string,
    targetLen: number,
    rotateToZFromY: boolean
  ): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      const tint = new THREE.Color(0xc5dedd);
      model.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const applyFog = (src: THREE.Material): THREE.Material => {
          const m = src.clone();
          if ('fog' in m) m.fog = true;
          if ('color' in m && m.color instanceof THREE.Color) {
            m.color.multiply(tint);
          }
          return m;
        };
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(applyFog)
          : applyFog(obj.material);
      });

      const inner = new THREE.Group();
      model.position.set(-center.x, -center.y, -center.z);
      inner.add(model);

      if (rotateToZFromY) {
        // Raw spoon.glb hangs vertically along Y; rotate so longest axis runs along Z
        inner.rotation.x = Math.PI / 2;
      }

      const longest = Math.max(0.01, size.x, size.y, size.z);
      inner.scale.setScalar(targetLen / longest);

      const holder = new THREE.Group();
      holder.add(inner);
      holder.visible = false;
      this.lureGroup.add(holder);
      this.lureModels.set(style, holder);
      this.syncLureModelVisibility();
    } catch {
      // Keep procedural crankbait fallback if GLB fails to load
    }
  }

  private syncLureModelVisibility(): void {
    const activeModel = this.lureModels.get(this.activeLureStyle) ?? null;
    for (const [style, grp] of this.lureModels.entries()) {
      grp.visible = style === this.activeLureStyle;
    }
    this.fallbackLureGroup.visible = !activeModel;
  }

  /**
   * Loads a GLB hero fish model, auto-orients snout along +Z and dorsal along +Y,
   * centers it at the origin, and scales it proportionally to `targetLength`.
   */
  private async preloadHeroModel(
    speciesId: FishSpeciesId,
    url: string,
    targetLength: number
  ): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(model);
      if (rawBox.isEmpty()) return;
      const rawSize = rawBox.getSize(new THREE.Vector3());

      // Align longest axis with Z (nose-to-tail)
      const orient = new THREE.Matrix4();
      if (rawSize.x >= rawSize.z && rawSize.x >= rawSize.y) {
        orient.makeRotationY(-Math.PI / 2);
      } else if (rawSize.y >= rawSize.x && rawSize.y >= rawSize.z) {
        orient.makeRotationX(Math.PI / 2);
      }

      const rawParts: Array<{ geo: THREE.BufferGeometry; mat: THREE.Material | THREE.Material[] }> = [];
      const combined = new THREE.Box3();
      model.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const geo = obj.geometry.clone();
        geo.applyMatrix4(obj.matrixWorld);
        geo.applyMatrix4(orient);
        geo.computeBoundingBox();
        if (geo.boundingBox) combined.union(geo.boundingBox);
        rawParts.push({ geo, mat: obj.material });
      });
      if (rawParts.length === 0 || combined.isEmpty()) return;

      // Ensure thinnest axis is X (width) and dorsal/height is Y
      const midSize = combined.getSize(new THREE.Vector3());
      if (midSize.y < midSize.x) {
        const rollFix = new THREE.Matrix4().makeRotationZ(Math.PI / 2);
        combined.makeEmpty();
        for (const p of rawParts) {
          p.geo.applyMatrix4(rollFix);
          p.geo.computeBoundingBox();
          if (p.geo.boundingBox) combined.union(p.geo.boundingBox);
        }
      }

      // Center at origin before checking nose-vs-tail taper
      const center = combined.getCenter(new THREE.Vector3());
      let posWidthSum = 0;
      let posCount = 0;
      let negWidthSum = 0;
      let negCount = 0;

      for (const p of rawParts) {
        p.geo.translate(-center.x, -center.y, -center.z);
        const pos = p.geo.attributes.position as THREE.BufferAttribute;
        const step = Math.max(1, Math.floor(pos.count / 600));
        for (let i = 0; i < pos.count; i += step) {
          const z = pos.getZ(i);
          const absX = Math.abs(pos.getX(i));
          if (z > 0) {
            posWidthSum += absX;
            posCount++;
          } else {
            negWidthSum += absX;
            negCount++;
          }
        }
      }

      // Thicker half is the head/snout -> ensure it points along +Z
      const avgPosW = posCount > 0 ? posWidthSum / posCount : 0;
      const avgNegW = negCount > 0 ? negWidthSum / negCount : 0;
      const flipZ = avgNegW > avgPosW ? new THREE.Matrix4().makeRotationY(Math.PI) : null;

      const rotOffset = HERO_MODEL_ROT_OFFSET[speciesId];
      const rotOffsetMat = rotOffset
        ? new THREE.Matrix4().makeRotationFromEuler(
            new THREE.Euler(rotOffset.x ?? 0, rotOffset.y ?? 0, rotOffset.z ?? 0, 'YXZ')
          )
        : null;

      const finalSize = combined.getSize(new THREE.Vector3());
      const unitScale = targetLength / Math.max(0.01, finalSize.z);

      const parts: HeroModelPart[] = rawParts.map((p) => {
        if (flipZ) p.geo.applyMatrix4(flipZ);
        if (rotOffsetMat) p.geo.applyMatrix4(rotOffsetMat);
        p.geo.scale(unitScale, unitScale, unitScale);
        if (!p.geo.attributes.normal) {
          p.geo.computeVertexNormals();
        }
        p.geo.computeBoundingSphere();
        return { geometry: p.geo, material: p.mat };
      });

      this.heroModels.set(speciesId, parts);
    } catch {
      // Missing or unparseable GLB gracefully stays on the flexing Style 3 plane fallback
    }
  }

  private buildCrankbait(): void {
    const backMat = new THREE.MeshStandardMaterial({ color: 0x5c7f3e, roughness: 0.35, metalness: 0.25, flatShading: true });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xe6e57b, roughness: 0.4, metalness: 0.2, flatShading: true });
    const throatMat = new THREE.MeshStandardMaterial({ color: 0xd94235, roughness: 0.45, flatShading: true });
    const lipMat = new THREE.MeshStandardMaterial({ color: 0xcbe8f0, transparent: true, opacity: 0.65, roughness: 0.15 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x11171c, roughness: 0.2 });

    // Minnow-style fallback crankbait torso aligned along +Z (facing forward toward angler on retrieve)
    const bodyTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.15, 0.56), backMat);
    bodyTop.position.set(0, 0.04, 0);
    this.fallbackLureGroup.add(bodyTop);

    const bodyBelly = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.52), bellyMat);
    bodyBelly.position.set(0, -0.05, 0.01);
    this.fallbackLureGroup.add(bodyBelly);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), throatMat);
    nose.rotation.x = Math.PI / 2;
    nose.rotation.z = Math.PI / 4;
    nose.position.set(0, 0, 0.34);
    this.fallbackLureGroup.add(nose);

    // Diving bill / lip
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.025, 0.26), lipMat);
    lip.position.set(0, -0.1, 0.42);
    lip.rotation.x = 0.62;
    this.fallbackLureGroup.add(lip);

    // Eyes
    const eyeGeo = new THREE.SphereGeometry(0.032, 6, 5);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx * 0.095, 0.04, 0.21);
      this.fallbackLureGroup.add(eye);
    }

    // Small rear treble hook silhouette
    const hook = new THREE.Mesh(
      new THREE.TorusGeometry(0.055, 0.012, 4, 7, Math.PI * 1.4),
      new THREE.MeshStandardMaterial({ color: 0xbcc7cc, metalness: 0.85, roughness: 0.25 })
    );
    hook.position.set(0, -0.12, -0.18);
    hook.rotation.y = Math.PI / 2;
    this.fallbackLureGroup.add(hook);

    this.lureGroup.add(this.fallbackLureGroup);
    this.group.add(this.lureGroup);
  }

  /**
   * Builds a smooth 14-segment 3D-textured flexing fish mesh using the species'
   * preloaded Style 3 PNG, tinted gently into the murky teal fog.
   *
   * After rotateY(-PI/2), the right-facing PNG snout (u = 1) points along local +Z
   * (swim direction), tail (u = 0) points along -Z, dorsal stays +Y, and spine flex
   * displaces local X laterally.
   */
  private buildFlexingFishMesh(species: FishSpeciesConfig): {
    root: THREE.Group;
    mesh: THREE.Mesh;
    geometry: THREE.PlaneGeometry;
    material: THREE.MeshStandardMaterial;
    baseX: Float32Array;
    normT: Float32Array;
    bodyLen: number;
  } {
    const tex = this.swimTextures.get(species.id);
    const img = tex?.image as HTMLImageElement | undefined;
    const aspect = img && img.height > 0 ? img.width / img.height : 2.3;

    const sizeJitter = 0.88 + Math.random() * 0.28;
    const bodyLen = SPECIES_LENGTH[species.id] * sizeJitter;
    const bodyH = bodyLen / Math.max(1.2, aspect);

    const geometry = new THREE.PlaneGeometry(bodyLen, bodyH, 14, 2);
    // Align right-facing texture (+X) so snout points forward along +Z swim axis
    geometry.rotateY(-Math.PI / 2);

    const posAttr = geometry.attributes.position as THREE.BufferAttribute;
    const baseX = new Float32Array(posAttr.count);
    const normT = new Float32Array(posAttr.count);
    const halfLen = Math.max(0.01, bodyLen * 0.5);

    for (let i = 0; i < posAttr.count; i++) {
      baseX[i] = posAttr.getX(i);
      const z = posAttr.getZ(i);
      // t = 0 at snout (+halfLen), t = 1 at tail (-halfLen)
      normT[i] = clamp((halfLen - z) / bodyLen, 0, 1);
    }

    const material = new THREE.MeshStandardMaterial({
      map: tex ?? null,
      color: tex ? 0x9ac2c0 : SPECIES_FALLBACK_TINT[species.id],
      roughness: 0.68,
      metalness: 0.05,
      side: THREE.DoubleSide,
      alphaTest: tex ? 0.16 : 0,
      fog: true,
    });

    const mesh = new THREE.Mesh(geometry, material);
    const root = new THREE.Group();
    root.add(mesh);

    return { root, mesh, geometry, material, baseX, normT, bodyLen };
  }

  private applySpineFlex(actor: UnderwaterFishActor, wagAmp: number): void {
    if (actor.heroUniforms) {
      actor.heroUniforms.uWagPhase.value = actor.wagPhase;
      actor.heroUniforms.uWagAmp.value = wagAmp / Math.max(0.01, actor.sizeScale);
      return;
    }
    if (!actor.geometry || !actor.baseX || !actor.normT) return;
    const posAttr = actor.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const t = actor.normT[i];
      const mask = t * t; // head-anchored quadratic envelope
      const bend = Math.sin(actor.wagPhase - t * 5.2) * wagAmp * mask;
      posAttr.setX(i, actor.baseX[i] + bend);
    }
    posAttr.needsUpdate = true;
  }

  /**
   * Creates a reusable 3D hero breach instance sharing the normalized template geometries,
   * with fresh cloned materials wired to the GPU spine-wave swim shader.
   */
  public createHeroBreachInstance(
    speciesId: FishSpeciesId,
    sizeScale = 1.2
  ): HeroBreachInstance | null {
    const parts = this.heroModels.get(speciesId);
    if (!parts || parts.length === 0) return null;

    const baseLen = SPECIES_LENGTH[speciesId];
    const heroUniforms: HeroSwimUniforms = {
      uWagPhase: { value: 0 },
      uWagAmp: { value: 0.1 * baseLen },
      uHalfLen: { value: baseLen * 0.5 },
      uBodyLen: { value: baseLen },
    };

    const materials: THREE.Material[] = [];
    const root = new THREE.Group();

    const patch = (src: THREE.Material): THREE.Material => {
      const m = src.clone();
      if ('fog' in m) m.fog = true;
      if ('emissive' in m && m.emissive instanceof THREE.Color) {
        m.emissive.setHex(0x000000);
      }
      if ('roughness' in m && typeof m.roughness === 'number') {
        m.roughness = Math.max(m.roughness, 0.42);
      }
      m.customProgramCacheKey = () => 'aw-hero-fish-swim-v1';
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uWagPhase = heroUniforms.uWagPhase;
        shader.uniforms.uWagAmp = heroUniforms.uWagAmp;
        shader.uniforms.uHalfLen = heroUniforms.uHalfLen;
        shader.uniforms.uBodyLen = heroUniforms.uBodyLen;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uWagPhase;
            uniform float uWagAmp;
            uniform float uHalfLen;
            uniform float uBodyLen;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float fishT = clamp((uHalfLen - transformed.z) / max(0.001, uBodyLen), 0.0, 1.0);
            transformed.x += sin(uWagPhase - fishT * 5.2) * uWagAmp * (fishT * fishT);`
          );
      };
      materials.push(m);
      return m;
    };

    for (const part of parts) {
      const mat = Array.isArray(part.material) ? part.material.map(patch) : patch(part.material);
      const mesh = new THREE.Mesh(part.geometry, mat);
      root.add(mesh);
    }

    root.scale.setScalar(sizeScale);
    return { root, uniforms: heroUniforms, materials, baseLen, sizeScale };
  }

  /**
   * Instantiates a normalized 3D hero FBX fish sharing geometry with a per-actor
   * GPU head-anchored quadratic sine-wave swim shader (0 CPU vertex loops/frame).
   */
  private buildHeroFishActor(
    species: FishSpeciesConfig,
    parts: HeroModelPart[]
  ): {
    root: THREE.Group;
    bodyLen: number;
    sizeScale: number;
    heroUniforms: HeroSwimUniforms;
    clonedMaterials: THREE.Material[];
  } {
    const baseLen = SPECIES_LENGTH[species.id];
    const sizeScale = 0.9 + Math.random() * 0.26;
    const bodyLen = baseLen * sizeScale;
    const heroUniforms: HeroSwimUniforms = {
      uWagPhase: { value: 0 },
      uWagAmp: { value: 0.08 * baseLen },
      uHalfLen: { value: baseLen * 0.5 },
      uBodyLen: { value: baseLen },
    };

    const tint = new THREE.Color(0x98c2c0);
    const clonedMaterials: THREE.Material[] = [];
    const root = new THREE.Group();

    const patchMaterial = (src: THREE.Material): THREE.Material => {
      const m = src.clone();
      if ('fog' in m) m.fog = true;
      if ('color' in m && m.color instanceof THREE.Color) {
        m.color.multiply(tint);
      }
      if ('emissive' in m && m.emissive instanceof THREE.Color) {
        m.emissive.setHex(0x000000);
      }
      if ('roughness' in m && typeof m.roughness === 'number') {
        m.roughness = Math.max(m.roughness, 0.55);
      }
      m.customProgramCacheKey = () => 'aw-hero-fish-swim-v1';
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uWagPhase = heroUniforms.uWagPhase;
        shader.uniforms.uWagAmp = heroUniforms.uWagAmp;
        shader.uniforms.uHalfLen = heroUniforms.uHalfLen;
        shader.uniforms.uBodyLen = heroUniforms.uBodyLen;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uWagPhase;
            uniform float uWagAmp;
            uniform float uHalfLen;
            uniform float uBodyLen;`
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
            float fishT = clamp((uHalfLen - transformed.z) / max(0.001, uBodyLen), 0.0, 1.0);
            transformed.x += sin(uWagPhase - fishT * 5.2) * uWagAmp * (fishT * fishT);`
          );
      };
      clonedMaterials.push(m);
      return m;
    };

    for (const part of parts) {
      const mat = Array.isArray(part.material)
        ? part.material.map(patchMaterial)
        : patchMaterial(part.material);
      const mesh = new THREE.Mesh(part.geometry, mat);
      root.add(mesh);
    }

    root.scale.setScalar(sizeScale);
    return { root, bodyLen, sizeScale, heroUniforms, clonedMaterials };
  }

  public start(landingPos: THREE.Vector3, anglerPos: THREE.Vector3, baitId: BaitId): void {
    this.clearFishActors();
    this.active = true;
    this.strikeFired = false;
    this.hitStopTimer = 0;
    this.followStatus = 'NONE';
    this.lureSpeed = 0;
    this.lurePitch = 0.35;
    this.twitchTimer = 0;
    this.settleTimer = 0.65;
    this.reelHoldTime = 0;
    this.wasReeling = false;

    this.activeLureStyle = baitId === 'deep_jig' ? 'spoon' : 'jerkbait';
    this.syncLureModelVisibility();

    // Start lure just beneath the splashdown point
    this.lurePos.set(landingPos.x, -0.75, landingPos.z);
    this.retrieveDir.set(anglerPos.x - landingPos.x, 0, anglerPos.z - landingPos.z).normalize();
    this.lureGroup.position.copy(this.lurePos);
    this.group.visible = true;

    // Realistic abundance: 0 (~28%), 1 (~44%), or 2 (~28%) fish per cast
    const roll = Math.random();
    const fishCount = roll < 0.28 ? 0 : roll < 0.72 ? 1 : 2;
    const depthFt = this.world.getWaterDepthFt(landingPos.x, landingPos.z);
    const rightX = -this.retrieveDir.z;
    const rightZ = this.retrieveDir.x;

    for (let i = 0; i < fishCount; i++) {
      const species = rollCatchAtDepth(depthFt, baitId);
      const heroParts = this.heroModels.get(species.id);

      let actorRoot: THREE.Group;
      let actorBodyLen: number;
      let actorSizeScale = 1;
      let actorGeo: THREE.PlaneGeometry | null = null;
      let actorBaseX: Float32Array | null = null;
      let actorNormT: Float32Array | null = null;
      let actorHeroUniforms: HeroSwimUniforms | null = null;
      let actorClonedMats: THREE.Material[] = [];

      if (heroParts && heroParts.length > 0) {
        const hero = this.buildHeroFishActor(species, heroParts);
        actorRoot = hero.root;
        actorBodyLen = hero.bodyLen;
        actorSizeScale = hero.sizeScale;
        actorHeroUniforms = hero.heroUniforms;
        actorClonedMats = hero.clonedMaterials;
      } else {
        const built = this.buildFlexingFishMesh(species);
        actorRoot = built.root;
        actorBodyLen = built.bodyLen;
        actorGeo = built.geometry;
        actorBaseX = built.baseX;
        actorNormT = built.normT;
        actorClonedMats = [built.material];
      }

      // Spread spawns further out in the hazy sightline rather than on top of the splash
      const side = (i % 2 === 0 ? -1 : 1) * (4.5 + Math.random() * 5.0);
      const ahead = 8.5 + Math.random() * 9.0;

      const fx = landingPos.x + this.retrieveDir.x * ahead + rightX * side;
      const fz = landingPos.z + this.retrieveDir.z * ahead + rightZ * side;
      const bedY = this.world.getTerrainHeight(fx, fz);
      const fy = clamp(-1.3 - Math.random() * 2.2, Math.min(-0.95, bedY + 0.75), -0.85);

      actorRoot.position.set(fx, fy, fz);
      const yaw = Math.random() * Math.PI * 2;
      actorRoot.rotation.y = yaw;
      this.group.add(actorRoot);

      const actor: UnderwaterFishActor = {
        species,
        root: actorRoot,
        bodyLen: actorBodyLen,
        sizeScale: actorSizeScale,
        geometry: actorGeo,
        baseX: actorBaseX,
        normT: actorNormT,
        heroUniforms: actorHeroUniforms,
        clonedMaterials: actorClonedMats,
        pos: actorRoot.position,
        yaw,
        speed: 1.2,
        state: 'CRUISE',
        hesitateTimer: 0,
        followTime: 0,
        patrolTarget: new THREE.Vector3(
          fx + (Math.random() - 0.5) * 10,
          fy,
          fz + (Math.random() - 0.5) * 10
        ),
        patrolTimer: 2.0 + Math.random() * 2.4,
        wagPhase: Math.random() * Math.PI * 2,
      };
      this.applySpineFlex(actor, 0.08 * actorBodyLen);
      this.fishActors.push(actor);
    }
  }

  public stop(): void {
    this.active = false;
    this.strikeFired = false;
    this.hitStopTimer = 0;
    this.followStatus = 'NONE';
    this.group.visible = false;
    this.clearFishActors();
  }

  private clearFishActors(): void {
    for (const actor of this.fishActors) {
      this.group.remove(actor.root);
      if (actor.geometry) actor.geometry.dispose();
      for (const m of actor.clonedMaterials) m.dispose();
    }
    this.fishActors = [];
  }

  /** Darting twitch burst that triggers curious/following fish to strike! */
  public triggerTwitch(): void {
    if (!this.active || this.strikeFired) return;
    this.twitchTimer = 0.28;
    this.lureSpeed = Math.max(this.lureSpeed, 5.0);

    for (const f of this.fishActors) {
      const dist = f.pos.distanceTo(this.lurePos);
      if ((f.state === 'FOLLOW' && dist < 5.5) || (f.state === 'CURIOUS' && dist < 3.6)) {
        f.state = 'STRIKE';
        this.followStatus = 'STRIKE';
        break;
      }
    }
  }

  public getLurePosition(): THREE.Vector3 {
    return this.lurePos;
  }

  public getLureDepthFt(): number {
    return Math.max(0, -this.lurePos.y * 2.4);
  }

  public getLureAction(): LureAction {
    if (this.twitchTimer > 0) return 'TWITCH';
    if (this.settleTimer > 0) return 'SINKING';
    if (this.wasReeling) return 'DIVING';
    return 'PAUSED';
  }

  public getFollowStatus(): ChaseStatus {
    return this.followStatus;
  }

  public isHitStopActive(): boolean {
    return this.hitStopTimer > 0;
  }

  /**
   * Returns underwater camera positioned behind & slightly above the crankbait,
   * looking forward past the lure toward the angler/kayak silhouette in the haze.
   */
  public getCameraRig(anglerPos: THREE.Vector3): { pos: THREE.Vector3; lookAt: THREE.Vector3 } {
    this.retrieveDir.set(anglerPos.x - this.lurePos.x, 0, anglerPos.z - this.lurePos.z);
    if (this.retrieveDir.lengthSq() > 0.01) {
      this.retrieveDir.normalize();
    } else {
      this.retrieveDir.set(0, 0, 1);
    }

    const backDist = 3.8;
    const cx = this.lurePos.x - this.retrieveDir.x * backDist;
    const cz = this.lurePos.z - this.retrieveDir.z * backDist;
    const bedY = this.world.getTerrainHeight(cx, cz);
    const cy = clamp(this.lurePos.y + 1.05, Math.min(-0.4, bedY + 0.65), -0.35);

    this.camPos.set(cx, cy, cz);
    this.camLook.set(
      this.lurePos.x + this.retrieveDir.x * 3.8,
      this.lurePos.y + 0.15,
      this.lurePos.z + this.retrieveDir.z * 3.8
    );
    return { pos: this.camPos, lookAt: this.camLook };
  }

  /**
   * Updates crankbait retrieve & picky flexing-fish chase AI.
   * Returns `true` if the lure has been reeled all the way back to the angler.
   */
  public update(dt: number, isReeling: boolean, anglerPos: THREE.Vector3): boolean {
    if (!this.active) return false;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      return false;
    }

    // Track intentional reel -> pause transition (great strike trigger!)
    const justPaused = this.wasReeling && !isReeling && this.reelHoldTime > 0.4;
    if (isReeling) {
      this.reelHoldTime += dt;
      this.settleTimer = 0;
    } else {
      this.reelHoldTime = 0;
    }
    this.wasReeling = isReeling;

    // Update retrieve direction toward angler/kayak
    const toAnglerX = anglerPos.x - this.lurePos.x;
    const toAnglerZ = anglerPos.z - this.lurePos.z;
    const distToAngler = Math.hypot(toAnglerX, toAnglerZ);
    if (distToAngler < 3.6) {
      return true;
    }
    this.retrieveDir.set(toAnglerX / distToAngler, 0, toAnglerZ / distToAngler);

    // Crankbait depth behavior: initial settle sink -> diving on reel -> buoyant suspend/float when paused
    if (this.settleTimer > 0) {
      this.settleTimer = Math.max(0, this.settleTimer - dt);
    }
    if (this.twitchTimer > 0) {
      this.twitchTimer = Math.max(0, this.twitchTimer - dt);
    }

    const isSpoon = this.activeLureStyle === 'spoon';
    const targetSpeed = isReeling
      ? isSpoon ? 3.2 : 3.7
      : this.twitchTimer > 0
      ? isSpoon ? 4.4 : 5.4
      : 0.2;
    this.lureSpeed += (targetSpeed - this.lureSpeed) * Math.min(1, dt * 6.5);

    const bedY = this.world.getTerrainHeight(this.lurePos.x, this.lurePos.z);
    const maxDiveCap = isSpoon ? 5.6 : 4.6;
    const maxDiveY = Math.max(bedY + 0.72, -Math.min(Math.abs(bedY) * 0.76, maxDiveCap));
    const verticalVel = isSpoon
      ? isReeling ? -0.45 : -1.15 // Spoon sinks steadily & flutters on pause
      : isReeling ? -1.4 : this.settleTimer > 0 ? -0.95 : 0.35; // Jerkbait suspends / rises gently

    if (!this.strikeFired) {
      this.lurePos.x += this.retrieveDir.x * this.lureSpeed * dt;
      this.lurePos.z += this.retrieveDir.z * this.lureSpeed * dt;
      this.lurePos.y = clamp(this.lurePos.y + verticalVel * dt, Math.min(-0.45, maxDiveY), -0.42);
    }

    // Distinct visual pitch & wobble/flutter per lure type
    const targetPitch = isSpoon
      ? isReeling ? 0.14 : 0.42
      : isReeling ? 0.32 : this.settleTimer > 0 ? 0.2 : -0.1;
    this.lurePitch += (targetPitch - this.lurePitch) * Math.min(1, dt * 6);

    const wobbleRate = isSpoon
      ? isReeling ? 3.2 + this.lureSpeed * 3.1 : 5.4
      : 3.6 + this.lureSpeed * 4.4;
    this.wobblePhase += dt * wobbleRate;
    const wobbleAmp = isSpoon ? 1.0 : clamp(this.lureSpeed / 4.2, 0.06, 1.0);
    const lureYaw = Math.atan2(this.retrieveDir.x, this.retrieveDir.z);

    this.lureGroup.position.copy(this.lurePos);
    if (isSpoon) {
      // Fluttering side-to-side flash on sink/pause, steady wide wobble on retrieve
      const flutterRoll = isReeling
        ? Math.cos(this.wobblePhase) * 0.48
        : Math.sin(this.wobblePhase * 1.15) * 0.85;
      this.lureGroup.rotation.set(
        this.lurePitch + Math.sin(this.twitchTimer * 22) * 0.16,
        lureYaw + Math.sin(this.wobblePhase) * (isReeling ? 0.28 : 0.36) * wobbleAmp,
        flutterRoll + (this.twitchTimer > 0 ? 0.55 : 0)
      );
    } else {
      // Tight nose-down jerkbait wobble + snappy dart kick on twitch (W)
      const dartKick = this.twitchTimer > 0 ? Math.sin(this.twitchTimer * 30) * 0.36 : 0;
      this.lureGroup.rotation.set(
        this.lurePitch + Math.sin(this.twitchTimer * 26) * 0.14,
        lureYaw + Math.sin(this.wobblePhase) * 0.22 * wobbleAmp + dartKick,
        Math.cos(this.wobblePhase) * 0.26 * wobbleAmp + (this.twitchTimer > 0 ? 0.48 : 0)
      );
    }

    // Update low-poly flexing Style 3 fish AI
    let bestStatus: ChaseStatus = 'NONE';

    for (const f of this.fishActors) {
      const toLureX = this.lurePos.x - f.pos.x;
      const toLureY = this.lurePos.y - f.pos.y;
      const toLureZ = this.lurePos.z - f.pos.z;
      const dist = Math.hypot(toLureX, toLureY, toLureZ);

      let targetSpeedFish = 1.25;
      let goalX = f.patrolTarget.x;
      let goalY = f.patrolTarget.y;
      let goalZ = f.patrolTarget.z;
      let wagRate = 3.2;
      let wagAmp = 0.075 * f.bodyLen;

      switch (f.state) {
        case 'CRUISE': {
          f.patrolTimer -= dt;
          if (f.patrolTimer <= 0 || f.pos.distanceTo(f.patrolTarget) < 1.2) {
            f.patrolTarget.set(
              this.lurePos.x + (Math.random() - 0.5) * 16,
              clamp(this.lurePos.y + (Math.random() - 0.5) * 2.2, -4.4, -0.85),
              this.lurePos.z + (Math.random() - 0.5) * 16
            );
            f.patrolTimer = 2.2 + Math.random() * 2.5;
          }
          // Smaller auto-curious radius so players draw fish in with wobble/twitch
          const twitchBonus =
            this.twitchTimer > 0
              ? f.species.id === 'smallmouth_bass' && this.activeLureStyle === 'jerkbait'
                ? 13.5
                : 11.5
              : isReeling
              ? 8.2
              : 5.2;
          if (!this.strikeFired && dist < twitchBonus) {
            f.state = 'CURIOUS';
            const quickPerch = f.species.id === 'yellow_perch' && this.activeLureStyle === 'spoon';
            f.hesitateTimer = quickPerch ? 0.28 + Math.random() * 0.28 : 0.65 + Math.random() * 0.7;
          }
          break;
        }

        case 'CURIOUS': {
          goalX = this.lurePos.x;
          goalY = this.lurePos.y;
          goalZ = this.lurePos.z;
          // Cautious approach + brief hesitation before committing to FOLLOW
          if (dist < 4.8) {
            targetSpeedFish = 1.05;
            wagRate = 4.2;
            wagAmp = 0.08 * f.bodyLen;
            f.hesitateTimer -= dt;
            if (f.hesitateTimer <= 0) {
              f.state = 'FOLLOW';
              f.followTime = 0;
            }
          } else {
            targetSpeedFish = 2.7;
            wagRate = 5.4;
            wagAmp = 0.095 * f.bodyLen;
          }
          if (bestStatus === 'NONE') bestStatus = 'CURIOUS';
          if (dist > 14.5) {
            f.state = 'CRUISE';
          }
          break;
        }

        case 'FOLLOW': {
          goalX = this.lurePos.x - this.retrieveDir.x * 1.9;
          goalY = this.lurePos.y - 0.1;
          goalZ = this.lurePos.z - this.retrieveDir.z * 1.9;
          targetSpeedFish = Math.max(1.6, this.lureSpeed * 1.02);
          wagRate = 7.4;
          wagAmp = 0.115 * f.bodyLen;
          f.followTime += dt;
          if (bestStatus !== 'STRIKE') bestStatus = 'FOLLOW';

          // Reward twitch OR intentional pause; late fallback after long close follow
          const triggeredByTwitch = this.twitchTimer > 0 && dist < 5.5;
          const triggeredByPause = justPaused && f.followTime > 0.7 && dist < 5.2;
          if (!this.strikeFired && (triggeredByTwitch || triggeredByPause || f.followTime > 4.2)) {
            f.state = 'STRIKE';
          } else if (dist > 12.5) {
            f.state = 'CRUISE';
          }
          break;
        }

        case 'STRIKE': {
          goalX = this.lurePos.x;
          goalY = this.lurePos.y;
          goalZ = this.lurePos.z;
          targetSpeedFish = 9.0;
          wagRate = 16.5;
          wagAmp = 0.16 * f.bodyLen;
          bestStatus = 'STRIKE';

          if (!this.strikeFired && dist < 0.95) {
            this.strikeFired = true;
            this.hitStopTimer = 0.14;
            this.onStrike(f.species);
          }
          break;
        }
      }

      const gx = goalX - f.pos.x;
      const gy = goalY - f.pos.y;
      const gz = goalZ - f.pos.z;
      const gDist = Math.max(0.01, Math.hypot(gx, gy, gz));
      const desiredYaw = Math.atan2(gx, gz);
      f.yaw = lerpAngle(f.yaw, desiredYaw, Math.min(1, dt * (f.state === 'STRIKE' ? 14 : 4.8)));
      f.speed += (targetSpeedFish - f.speed) * Math.min(1, dt * 5.5);

      f.pos.x += Math.sin(f.yaw) * f.speed * dt;
      f.pos.z += Math.cos(f.yaw) * f.speed * dt;
      f.pos.y += (gy / gDist) * Math.min(f.speed * 0.6, 2.5) * dt;

      const fBedY = this.world.getTerrainHeight(f.pos.x, f.pos.z);
      f.pos.y = clamp(f.pos.y, Math.min(-0.85, fBedY + 0.55), -0.62);

      // Keep fish upright & smoothly pitched along swim vector
      f.root.rotation.order = 'YXZ';
      f.root.rotation.y = f.yaw;
      f.root.rotation.x = clamp(-gy / gDist * 0.35, -0.32, 0.32);

      f.wagPhase += dt * wagRate;
      this.applySpineFlex(f, wagAmp);
    }

    this.followStatus = bestStatus;
    return false;
  }
}
