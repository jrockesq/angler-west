import * as THREE from 'three';
import {
  rollCatchAtDepth,
  type BaitId,
  type FishSpeciesConfig,
  type FishSpeciesId,
} from '../data/fishData';
import type { LakeWorld } from '../world/LakeWorld';

export type ChaseStatus = 'NONE' | 'CURIOUS' | 'FOLLOW' | 'STRIKE';

type FishAIState = 'CRUISE' | 'CURIOUS' | 'FOLLOW' | 'STRIKE';

interface UnderwaterFishActor {
  species: FishSpeciesConfig;
  root: THREE.Group;
  tailPivot: THREE.Group;
  pos: THREE.Vector3;
  yaw: number;
  speed: number;
  state: FishAIState;
  followTime: number;
  patrolTarget: THREE.Vector3;
  patrolTimer: number;
  wagPhase: number;
}

const SPECIES_PALETTE: Record<
  FishSpeciesId,
  { back: number; side: number; belly: number; fin: number; lengthScale: number }
> = {
  rainbow_trout: { back: 0x3b6f60, side: 0xd96e8a, belly: 0xdce2d8, fin: 0x9aa48a, lengthScale: 1.0 },
  largemouth_bass: { back: 0x335830, side: 0x5d7a47, belly: 0xd9dcc0, fin: 0x4b633c, lengthScale: 1.08 },
  lake_trout: { back: 0x364746, side: 0x62736d, belly: 0xcbd2cc, fin: 0x55645f, lengthScale: 1.28 },
  white_sturgeon: { back: 0x455866, side: 0x768996, belly: 0xcfd6da, fin: 0x627683, lengthScale: 1.65 },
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
 * Sega Bass Fishing-style underwater crankbait retrieve and low-poly chase AI.
 *
 * Spawns 3-4 lightweight procedural fish near the cast depth band weighted by
 * rollCatchAtDepth(depthFt, baitId). Fish cruise in the murky teal haze, turn
 * CURIOUS, FOLLOW behind the wobbling crankbait, and STRIKE on a twitch/pause
 * or sustained close follow.
 */
export class LureRetrieve {
  public readonly group = new THREE.Group();
  public active = false;

  private readonly world: LakeWorld;
  private readonly onStrike: (species: FishSpeciesConfig) => void;

  // Crankbait lure
  private readonly lureGroup = new THREE.Group();
  private readonly lurePos = new THREE.Vector3();
  private lureSpeed = 0;
  private wobblePhase = 0;
  private twitchTimer = 0;
  private retrieveDir = new THREE.Vector3(0, 0, 1);

  // Chase fish actors
  private fishActors: UnderwaterFishActor[] = [];
  private followStatus: ChaseStatus = 'NONE';
  private hitStopTimer = 0;
  private strikeFired = false;

  // Reusable camera rig vectors
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();

  constructor(scene: THREE.Scene, world: LakeWorld, onStrike: (species: FishSpeciesConfig) => void) {
    this.world = world;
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

  private buildLowPolyFishMesh(species: FishSpeciesConfig): { root: THREE.Group; tailPivot: THREE.Group } {
    const pal = SPECIES_PALETTE[species.id];
    const root = new THREE.Group();

    const backMat = new THREE.MeshStandardMaterial({ color: pal.back, roughness: 0.55, flatShading: true });
    const sideMat = new THREE.MeshStandardMaterial({ color: pal.side, roughness: 0.58, flatShading: true });
    const bellyMat = new THREE.MeshStandardMaterial({ color: pal.belly, roughness: 0.62, flatShading: true });
    const finMat = new THREE.MeshStandardMaterial({ color: pal.fin, roughness: 0.68, flatShading: true });

    // Local +Z is snout/head, -Z is tail
    const torso = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.45, 5), sideMat);
    torso.rotation.x = Math.PI / 2;
    torso.scale.set(0.62, 1.0, 1.0);
    torso.position.z = 0.15;
    root.add(torso);

    const head = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.68, 5), backMat);
    head.rotation.x = Math.PI / 2;
    head.scale.set(0.62, 1.0, 1.0);
    head.position.z = -0.35;
    root.add(head);

    // Subtle belly & dorsal wedge for crisp fish silhouette in murky haze
    const dorsal = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.28, 0.52), finMat);
    dorsal.position.set(0, 0.28, -0.05);
    dorsal.rotation.x = -0.3;
    root.add(dorsal);

    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.92), bellyMat);
    belly.position.set(0, -0.17, 0.0);
    root.add(belly);

    // Articulated tail fin pivot
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0, -0.58);
    const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.56, 0.42), finMat);
    tailFin.position.set(0, 0, -0.2);
    tailFin.rotation.x = 0.18;
    tailPivot.add(tailFin);
    root.add(tailPivot);

    root.scale.setScalar(pal.lengthScale * (0.85 + Math.random() * 0.28));
    return { root, tailPivot };
  }

  public start(landingPos: THREE.Vector3, anglerPos: THREE.Vector3, baitId: BaitId): void {
    this.clearFishActors();
    this.active = true;
    this.strikeFired = false;
    this.hitStopTimer = 0;
    this.followStatus = 'NONE';
    this.lureSpeed = 0;
    this.twitchTimer = 0;

    // Start crankbait just beneath the splashdown point
    this.lurePos.set(landingPos.x, -0.75, landingPos.z);
    this.retrieveDir.set(anglerPos.x - landingPos.x, 0, anglerPos.z - landingPos.z).normalize();
    this.lureGroup.position.copy(this.lurePos);
    this.group.visible = true;

    // Spawn 3-4 low-poly chase fish weighted by actual depth at landing point + bait
    const depthFt = this.world.getWaterDepthFt(landingPos.x, landingPos.z);
    const fishCount = 3 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < fishCount; i++) {
      const species = rollCatchAtDepth(depthFt, baitId);
      const { root, tailPivot } = this.buildLowPolyFishMesh(species);

      // Scatter slightly ahead/beside the retrieve corridor in the murky haze
      const side = (i % 2 === 0 ? -1 : 1) * (2.8 + Math.random() * 4.5);
      const ahead = 2.5 + Math.random() * 9.0;
      const rightX = -this.retrieveDir.z;
      const rightZ = this.retrieveDir.x;

      const fx = landingPos.x + this.retrieveDir.x * ahead + rightX * side;
      const fz = landingPos.z + this.retrieveDir.z * ahead + rightZ * side;
      const bedY = this.world.getTerrainHeight(fx, fz);
      const fy = clamp(-1.2 - Math.random() * 2.2, Math.min(-0.9, bedY + 0.7), -0.8);

      root.position.set(fx, fy, fz);
      const yaw = Math.random() * Math.PI * 2;
      root.rotation.y = yaw;
      this.group.add(root);

      this.fishActors.push({
        species,
        root,
        tailPivot,
        pos: root.position,
        yaw,
        speed: 1.4,
        state: 'CRUISE',
        followTime: 0,
        patrolTarget: new THREE.Vector3(fx + (Math.random() - 0.5) * 8, fy, fz + (Math.random() - 0.5) * 8),
        patrolTimer: 1.5 + Math.random() * 2.0,
        wagPhase: Math.random() * Math.PI * 2,
      });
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
    }
    this.fishActors = [];
  }

  /** Darting twitch burst that triggers curious/following fish to strike! */
  public triggerTwitch(): void {
    if (!this.active || this.strikeFired) return;
    this.twitchTimer = 0.28;
    this.lureSpeed = Math.max(this.lureSpeed, 5.2);

    // Reward well-timed twitch while a fish is shadowing or curious
    for (const f of this.fishActors) {
      const dist = f.pos.distanceTo(this.lurePos);
      if ((f.state === 'FOLLOW' && dist < 4.8) || (f.state === 'CURIOUS' && dist < 3.4)) {
        f.state = 'STRIKE';
        this.followStatus = 'STRIKE';
        break;
      }
    }
  }

  public getLurePosition(): THREE.Vector3 {
    return this.lurePos;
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
   * Updates crankbait retrieve & chase AI.
   * Returns `true` if the lure has been reeled all the way back to the angler.
   */
  public update(dt: number, isReeling: boolean, anglerPos: THREE.Vector3): boolean {
    if (!this.active) return false;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      return false;
    }

    // Update retrieve direction toward angler/kayak
    const toAnglerX = anglerPos.x - this.lurePos.x;
    const toAnglerZ = anglerPos.z - this.lurePos.z;
    const distToAngler = Math.hypot(toAnglerX, toAnglerZ);
    if (distToAngler < 3.6) {
      return true;
    }
    this.retrieveDir.set(toAnglerX / distToAngler, 0, toAnglerZ / distToAngler);

    // Crankbait motion: dives & wobbles when reeled, slowly suspends/floats when paused
    if (this.twitchTimer > 0) {
      this.twitchTimer = Math.max(0, this.twitchTimer - dt);
    }
    const targetSpeed = isReeling ? 3.8 : this.twitchTimer > 0 ? 4.8 : 0.25;
    this.lureSpeed += (targetSpeed - this.lureSpeed) * Math.min(1, dt * 6.5);

    const bedY = this.world.getTerrainHeight(this.lurePos.x, this.lurePos.z);
    const maxDiveY = Math.max(bedY + 0.72, -Math.min(Math.abs(bedY) * 0.72, 4.6));
    const diveVel = isReeling ? -1.45 : 0.55;

    if (!this.strikeFired) {
      this.lurePos.x += this.retrieveDir.x * this.lureSpeed * dt;
      this.lurePos.z += this.retrieveDir.z * this.lureSpeed * dt;
      this.lurePos.y = clamp(this.lurePos.y + diveVel * dt, Math.min(-0.45, maxDiveY), -0.42);
    }

    // Side-to-side diving crankbait wobble
    this.wobblePhase += dt * (4.0 + this.lureSpeed * 4.5);
    const wobbleAmp = clamp(this.lureSpeed / 4.2, 0.08, 1.0);
    const lureYaw = Math.atan2(this.retrieveDir.x, this.retrieveDir.z);
    this.lureGroup.position.copy(this.lurePos);
    this.lureGroup.rotation.set(
      (isReeling ? 0.24 : -0.06) + Math.sin(this.twitchTimer * 26) * 0.14,
      lureYaw + Math.sin(this.wobblePhase) * 0.24 * wobbleAmp,
      Math.cos(this.wobblePhase) * 0.32 * wobbleAmp + (this.twitchTimer > 0 ? 0.45 : 0)
    );

    // Update low-poly chase fish AI
    let bestStatus: ChaseStatus = 'NONE';

    for (const f of this.fishActors) {
      const toLureX = this.lurePos.x - f.pos.x;
      const toLureY = this.lurePos.y - f.pos.y;
      const toLureZ = this.lurePos.z - f.pos.z;
      const dist = Math.hypot(toLureX, toLureY, toLureZ);

      let targetSpeedFish = 1.4;
      let goalX = f.patrolTarget.x;
      let goalY = f.patrolTarget.y;
      let goalZ = f.patrolTarget.z;
      let wagRate = 3.2;

      switch (f.state) {
        case 'CRUISE': {
          f.patrolTimer -= dt;
          if (f.patrolTimer <= 0 || f.pos.distanceTo(f.patrolTarget) < 1.2) {
            f.patrolTarget.set(
              this.lurePos.x + (Math.random() - 0.5) * 14,
              clamp(this.lurePos.y + (Math.random() - 0.5) * 2.0, -4.4, -0.8),
              this.lurePos.z + (Math.random() - 0.5) * 14
            );
            f.patrolTimer = 2.0 + Math.random() * 2.2;
          }
          // Notice wobbling/twitching crankbait in the murky haze
          const detectRange = this.twitchTimer > 0 ? 15.5 : isReeling ? 12.0 : 8.5;
          if (!this.strikeFired && dist < detectRange) {
            f.state = 'CURIOUS';
          }
          break;
        }

        case 'CURIOUS': {
          goalX = this.lurePos.x;
          goalY = this.lurePos.y;
          goalZ = this.lurePos.z;
          targetSpeedFish = 3.3;
          wagRate = 6.2;
          if (bestStatus === 'NONE') bestStatus = 'CURIOUS';
          if (dist < 3.6) {
            f.state = 'FOLLOW';
            f.followTime = 0;
          } else if (dist > 18) {
            f.state = 'CRUISE';
          }
          break;
        }

        case 'FOLLOW': {
          // Shadow right behind the lure matching speed
          goalX = this.lurePos.x - this.retrieveDir.x * 1.45;
          goalY = this.lurePos.y - 0.1;
          goalZ = this.lurePos.z - this.retrieveDir.z * 1.45;
          targetSpeedFish = Math.max(2.0, this.lureSpeed * 1.05);
          wagRate = 8.4;
          f.followTime += dt;
          if (bestStatus !== 'STRIKE') bestStatus = 'FOLLOW';

          if (!this.strikeFired && (f.followTime > 2.2 || (this.twitchTimer > 0 && dist < 5.0))) {
            f.state = 'STRIKE';
          }
          break;
        }

        case 'STRIKE': {
          goalX = this.lurePos.x;
          goalY = this.lurePos.y;
          goalZ = this.lurePos.z;
          targetSpeedFish = 9.2;
          wagRate = 18.0;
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
      f.yaw = lerpAngle(f.yaw, desiredYaw, Math.min(1, dt * (f.state === 'STRIKE' ? 14 : 5.5)));
      f.speed += (targetSpeedFish - f.speed) * Math.min(1, dt * 6);

      f.pos.x += Math.sin(f.yaw) * f.speed * dt;
      f.pos.z += Math.cos(f.yaw) * f.speed * dt;
      f.pos.y += (gy / gDist) * Math.min(f.speed * 0.65, 2.8) * dt;

      const fBedY = this.world.getTerrainHeight(f.pos.x, f.pos.z);
      f.pos.y = clamp(f.pos.y, Math.min(-0.85, fBedY + 0.55), -0.58);

      f.root.rotation.y = f.yaw;
      f.wagPhase += dt * wagRate;
      f.tailPivot.rotation.y = Math.sin(f.wagPhase) * (f.state === 'STRIKE' ? 0.52 : 0.34);
    }

    this.followStatus = bestStatus;
    return false;
  }
}
