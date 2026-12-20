import * as THREE from 'three';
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

interface UnderwaterFishActor {
  species: FishSpeciesConfig;
  root: THREE.Group;
  mesh: THREE.Mesh;
  geometry: THREE.PlaneGeometry;
  material: THREE.MeshStandardMaterial;
  baseX: Float32Array;
  normT: Float32Array; // 0 = snout (+Z), 1 = tail (-Z)
  bodyLen: number;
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

const SPECIES_LENGTH: Record<FishSpeciesId, number> = {
  rainbow_trout: 1.55,
  largemouth_bass: 1.65,
  lake_trout: 2.05,
  white_sturgeon: 3.0,
};

const SPECIES_FALLBACK_TINT: Record<FishSpeciesId, number> = {
  rainbow_trout: 0x6f9e95,
  largemouth_bass: 0x4f7854,
  lake_trout: 0x5c7574,
  white_sturgeon: 0x688292,
};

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
  private readonly onStrike: (species: FishSpeciesConfig) => void;

  // Crankbait lure
  private readonly lureGroup = new THREE.Group();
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
  }

  private buildCrankbait(): void {
    const backMat = new THREE.MeshStandardMaterial({ color: 0x5c7f3e, roughness: 0.35, metalness: 0.25, flatShading: true });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xe6e57b, roughness: 0.4, metalness: 0.2, flatShading: true });
    const throatMat = new THREE.MeshStandardMaterial({ color: 0xd94235, roughness: 0.45, flatShading: true });
    const lipMat = new THREE.MeshStandardMaterial({ color: 0xcbe8f0, transparent: true, opacity: 0.65, roughness: 0.15 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x11171c, roughness: 0.2 });

    // Minnow-style crankbait torso aligned along +Z (facing forward toward angler on retrieve)
    const bodyTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.15, 0.56), backMat);
    bodyTop.position.set(0, 0.04, 0);
    this.lureGroup.add(bodyTop);

    const bodyBelly = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.52), bellyMat);
    bodyBelly.position.set(0, -0.05, 0.01);
    this.lureGroup.add(bodyBelly);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), throatMat);
    nose.rotation.x = Math.PI / 2;
    nose.rotation.z = Math.PI / 4;
    nose.position.set(0, 0, 0.34);
    this.lureGroup.add(nose);

    // Diving bill / lip
    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.025, 0.26), lipMat);
    lip.position.set(0, -0.1, 0.42);
    lip.rotation.x = 0.62;
    this.lureGroup.add(lip);

    // Eyes
    const eyeGeo = new THREE.SphereGeometry(0.032, 6, 5);
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx * 0.095, 0.04, 0.21);
      this.lureGroup.add(eye);
    }

    // Small rear treble hook silhouette
    const hook = new THREE.Mesh(
      new THREE.TorusGeometry(0.055, 0.012, 4, 7, Math.PI * 1.4),
      new THREE.MeshStandardMaterial({ color: 0xbcc7cc, metalness: 0.85, roughness: 0.25 })
    );
    hook.position.set(0, -0.12, -0.18);
    hook.rotation.y = Math.PI / 2;
    this.lureGroup.add(hook);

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
    const posAttr = actor.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const t = actor.normT[i];
      const mask = t * t; // head-anchored quadratic envelope
      const bend = Math.sin(actor.wagPhase - t * 5.2) * wagAmp * mask;
      posAttr.setX(i, actor.baseX[i] + bend);
    }
    posAttr.needsUpdate = true;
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

    // Start crankbait just beneath the splashdown point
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
      const built = this.buildFlexingFishMesh(species);

      // Spread spawns further out in the hazy sightline rather than on top of the splash
      const side = (i % 2 === 0 ? -1 : 1) * (4.5 + Math.random() * 5.0);
      const ahead = 8.5 + Math.random() * 9.0;

      const fx = landingPos.x + this.retrieveDir.x * ahead + rightX * side;
      const fz = landingPos.z + this.retrieveDir.z * ahead + rightZ * side;
      const bedY = this.world.getTerrainHeight(fx, fz);
      const fy = clamp(-1.3 - Math.random() * 2.2, Math.min(-0.95, bedY + 0.75), -0.85);

      built.root.position.set(fx, fy, fz);
      const yaw = Math.random() * Math.PI * 2;
      built.root.rotation.y = yaw;
      this.group.add(built.root);

      const actor: UnderwaterFishActor = {
        species,
        root: built.root,
        mesh: built.mesh,
        geometry: built.geometry,
        material: built.material,
        baseX: built.baseX,
        normT: built.normT,
        bodyLen: built.bodyLen,
        pos: built.root.position,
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
      this.applySpineFlex(actor, 0.08 * built.bodyLen);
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
      actor.geometry.dispose();
      actor.material.dispose();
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

    const targetSpeed = isReeling ? 3.7 : this.twitchTimer > 0 ? 4.8 : 0.2;
    this.lureSpeed += (targetSpeed - this.lureSpeed) * Math.min(1, dt * 6.5);

    const bedY = this.world.getTerrainHeight(this.lurePos.x, this.lurePos.z);
    const maxDiveY = Math.max(bedY + 0.72, -Math.min(Math.abs(bedY) * 0.72, 4.6));
    const verticalVel = isReeling ? -1.4 : this.settleTimer > 0 ? -0.95 : 0.5;

    if (!this.strikeFired) {
      this.lurePos.x += this.retrieveDir.x * this.lureSpeed * dt;
      this.lurePos.z += this.retrieveDir.z * this.lureSpeed * dt;
      this.lurePos.y = clamp(this.lurePos.y + verticalVel * dt, Math.min(-0.45, maxDiveY), -0.42);
    }

    // Distinct visual pitch: nose down when diving/sinking, nose up when pausing/floating
    const targetPitch = isReeling ? 0.3 : this.settleTimer > 0 ? 0.22 : -0.14;
    this.lurePitch += (targetPitch - this.lurePitch) * Math.min(1, dt * 6);

    // Side-to-side diving crankbait wobble
    this.wobblePhase += dt * (3.6 + this.lureSpeed * 4.4);
    const wobbleAmp = clamp(this.lureSpeed / 4.2, 0.06, 1.0);
    const lureYaw = Math.atan2(this.retrieveDir.x, this.retrieveDir.z);
    this.lureGroup.position.copy(this.lurePos);
    this.lureGroup.rotation.set(
      this.lurePitch + Math.sin(this.twitchTimer * 26) * 0.14,
      lureYaw + Math.sin(this.wobblePhase) * 0.24 * wobbleAmp,
      Math.cos(this.wobblePhase) * 0.3 * wobbleAmp + (this.twitchTimer > 0 ? 0.42 : 0)
    );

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
          const detectRange = this.twitchTimer > 0 ? 11.5 : isReeling ? 8.2 : 5.2;
          if (!this.strikeFired && dist < detectRange) {
            f.state = 'CURIOUS';
            f.hesitateTimer = 0.65 + Math.random() * 0.7;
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
