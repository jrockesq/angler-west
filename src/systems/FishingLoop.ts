import * as THREE from 'three';
import type { SoundFx } from '../audio/soundFx';
import {
  FISH_SPECIES,
  rollCatchAtDepth,
  rollFishSpecimen,
  type BaitId,
  type CaughtFishRecord,
  type FishSpeciesConfig,
  type FishSpeciesId,
} from '../data/fishData';
import type { GearConfig } from '../data/gearData';
import type { LakeWorld } from '../world/LakeWorld';
import type { PlayerController } from '../world/PlayerController';
import {
  LureRetrieve,
  type ChaseStatus,
  type HeroBreachInstance,
  type LureAction,
} from './LureRetrieve';

export type RetrieveCamMode = 'SEGA_LURE' | 'SURFACE';

export type FishingState =
  | 'IDLE'
  | 'CHARGING'
  | 'CASTING'
  | 'WAITING'
  | 'RETRIEVING'
  | 'BITE'
  | 'FIGHTING'
  | 'LANDED';

export interface FishingHudSnapshot {
  state: FishingState;
  camMode: RetrieveCamMode;
  chaseStatus: ChaseStatus;
  chargePower: number;
  tension: number;
  staminaPct: number;
  isSurging: boolean;
  isRevealed: boolean;
  speciesName: string;
  fishLateralDir: number; // -1 left run, +1 right run, 0 neutral
  bobberDepthFt: number;
  lureDepthFt: number;
  lureAction: LureAction;
}

export interface FishingLoopCallbacks {
  onLanded: (record: CaughtFishRecord) => void;
  onToast: (message: string, alert?: boolean) => void;
  getGear: () => GearConfig;
  getBait: () => BaitId;
  getPersonalBest: (speciesId: FishSpeciesId) => number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Complete 3D mystery-fishing state machine:
 *   Hold/Release Cast -> Hidden Depth+Bait Roll -> Nibble & Bite Tells
 *   -> Tension/Stamina Fight with A/D steering -> Billboarded Style 3 Breach Reveal
 *   -> Trophy Catch Card handoff.
 */
export class FishingLoop {
  public state: FishingState = 'IDLE';
  public camMode: RetrieveCamMode = 'SEGA_LURE';

  private readonly scene: THREE.Scene;
  private readonly world: LakeWorld;
  private readonly player: PlayerController;
  private readonly soundFx: SoundFx;
  private readonly callbacks: FishingLoopCallbacks;
  private readonly lureRetrieve: LureRetrieve;
  private lastActionUpTime = -10;
  private fromRetrieveStrike = false;

  // 3D fishing visual actors
  private readonly bobberGroup = new THREE.Group();
  private readonly lineGeo: THREE.BufferGeometry;
  private readonly lineMat: THREE.LineBasicMaterial;
  private readonly lineMesh: THREE.Line;
  private readonly breachSprite: THREE.Sprite;
  private readonly breachMat: THREE.SpriteMaterial;

  // Preloaded Style 3 fish textures (swim & 3/4 turn frame)
  private readonly swimTextures = new Map<FishSpeciesId, THREE.Texture>();
  private readonly turnTextures = new Map<FishSpeciesId, THREE.Texture>();

  // State machine variables
  private chargePower = 0;
  private chargeDir = 1;
  private castReleasePulse = 0;
  private castStart = new THREE.Vector3();
  private castTarget = new THREE.Vector3();
  private castProgress = 0;
  private castDuration = 0.55;
  private castDist = 12;
  private castLaunchDelay = 0;
  private castLaunched = false;

  private bobberPos = new THREE.Vector3();
  private bobberDip = 0;
  private bobberDepthFt = 0;
  private elapsed = 0;

  // Hidden rolled fish
  private currentSpecies: FishSpeciesConfig | null = null;
  private currentSpecimen: { weightLbs: number; lengthIn: number; value: number; sizeRatio: number } | null = null;
  private waitTimer = 0;
  private nibbleCount = 0;
  private maxNibbles = 2;
  private biteTimer = 0;
  private rodTwitch = 0;

  // Fight simulation
  private fishWorldPos = new THREE.Vector3();
  private fishLateralDir = 0; // -1 left, +1 right
  private stamina = 0;
  private maxStamina = 1;
  private tension = 0;
  private redlineTimer = 0;
  private isSurging = false;
  private surgeTimer = 0;
  private surgeCooldown = 1.6;
  private fishSplashTimer = 0;
  private isRevealed = false;
  private guaranteedBreachDone = false;
  private breachActive = false;
  private breachT = 0;
  private breachDuration = 0.72;
  private breachOrigin = new THREE.Vector3();
  private breachApex = 2.1;

  // 3D hero breach GLB ballistic state
  private breachHero: HeroBreachInstance | null = null;
  private breachSizeFactor = 1;
  private readonly breachPos = new THREE.Vector3();
  private readonly breachVel = new THREE.Vector3();
  private breachPrevY = 0;
  private breachExitedWater = false;
  private breachReenteredWater = false;
  private breachWagPhase = 0;
  private readonly dryTint = new THREE.Color(0xffffff);
  private readonly waterTint = new THREE.Color(0x98c2c0);
  private readonly tmpTint = new THREE.Color();
  private readonly tmpMouth = new THREE.Vector3();

  // Live input state
  private isHoldingCastOrReel = false;
  private readonly tmpTip = new THREE.Vector3();
  private readonly tmpFocus = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    world: LakeWorld,
    player: PlayerController,
    soundFx: SoundFx,
    callbacks: FishingLoopCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.soundFx = soundFx;
    this.callbacks = callbacks;

    this.preloadFishTextures();

    // Red-and-white 3D bobber
    const redHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: 0xe3453a, roughness: 0.4 })
    );
    const whiteHalf = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.5 })
    );
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.24, 6),
      new THREE.MeshStandardMaterial({ color: 0xf7f2e8 })
    );
    stem.position.y = 0.22;
    this.bobberGroup.add(redHalf, whiteHalf, stem);
    this.bobberGroup.visible = false;
    scene.add(this.bobberGroup);

    // Dynamic 18-point catenary 3D fishing line
    const linePts: THREE.Vector3[] = [];
    for (let i = 0; i < 18; i++) linePts.push(new THREE.Vector3());
    this.lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    this.lineMat = new THREE.LineBasicMaterial({ color: 0xf2fbff, transparent: true, opacity: 0.9 });
    this.lineMesh = new THREE.Line(this.lineGeo, this.lineMat);
    this.lineMesh.visible = false;
    scene.add(this.lineMesh);

    // Billboarded surface breach sprite (uses Style 3 *_turn.png or *.png)
    this.breachMat = new THREE.SpriteMaterial({
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.08,
      depthWrite: false,
    });
    this.breachSprite = new THREE.Sprite(this.breachMat);
    this.breachSprite.visible = false;
    scene.add(this.breachSprite);

    this.lureRetrieve = new LureRetrieve(scene, world, this.swimTextures, (species) => {
      this.handleUnderwaterStrike(species);
    });
  }

  public toggleCamMode(): RetrieveCamMode {
    this.camMode = this.camMode === 'SEGA_LURE' ? 'SURFACE' : 'SEGA_LURE';
    return this.camMode;
  }

  public onTwitch(): void {
    if (this.state === 'RETRIEVING') {
      this.lureRetrieve.triggerTwitch();
      this.rodTwitch = 0.7;
      this.soundFx.playNibble();
    }
  }

  public isUnderwaterCamActive(): boolean {
    if (this.camMode !== 'SEGA_LURE') return false;
    if (this.state === 'RETRIEVING') return true;
    return this.state === 'BITE' && this.fromRetrieveStrike;
  }

  public getUnderwaterCamera(): { pos: THREE.Vector3; lookAt: THREE.Vector3 } | null {
    if (!this.isUnderwaterCamActive() || !this.lureRetrieve.active) return null;
    return this.lureRetrieve.getCameraRig(this.player.position);
  }

  private handleUnderwaterStrike(species: FishSpeciesConfig): void {
    if (this.state !== 'RETRIEVING') return;
    this.currentSpecies = species;
    this.currentSpecimen = rollFishSpecimen(species);
    const lurePos = this.lureRetrieve.getLurePosition();
    this.bobberPos.set(lurePos.x, 0.04, lurePos.z);
    this.fromRetrieveStrike = true;
    this.state = 'BITE';
    this.biteTimer = 1.6;
    this.rodTwitch = 1.0;
    this.soundFx.playBite();
    this.world.spawnSplashRing(lurePos.x, lurePos.z, 3.8, 0xffffff);
    this.world.spawnWaterSpray(lurePos.x, lurePos.z, 10, 1.1);
  }

  private preloadFishTextures(): void {
    const loader = new THREE.TextureLoader();
    for (const sp of FISH_SPECIES) {
      loader.load(
        sp.spritePath,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          this.swimTextures.set(sp.id, tex);
        },
        undefined,
        () => {
          // Silently ignore if missing
        }
      );
      loader.load(
        sp.turnSpritePath,
        (tex) => {
          tex.colorSpace = THREE.SRGBColorSpace;
          this.turnTextures.set(sp.id, tex);
        },
        undefined,
        () => {
          // Silently falls back to swim sprite
        }
      );
    }
  }

  public isMovementLocked(): boolean {
    return this.state !== 'IDLE';
  }

  public getFocusPoint(): THREE.Vector3 | null {
    if (this.state === 'WAITING' || this.state === 'BITE') {
      return this.tmpFocus.copy(this.bobberPos);
    }
    if (this.state === 'CASTING' && this.castLaunched) {
      return this.tmpFocus.copy(this.bobberPos);
    }
    if (this.state === 'RETRIEVING') {
      return this.tmpFocus.copy(this.lureRetrieve.getLurePosition());
    }
    if (this.state === 'FIGHTING') {
      return this.tmpFocus.copy(this.fishWorldPos);
    }
    return null;
  }

  public getSnapshot(): FishingHudSnapshot {
    return {
      state: this.state,
      camMode: this.camMode,
      chaseStatus: this.state === 'RETRIEVING' ? this.lureRetrieve.getFollowStatus() : 'NONE',
      chargePower: this.chargePower,
      tension: this.tension,
      staminaPct: this.maxStamina > 0 ? clamp((this.stamina / this.maxStamina) * 100, 0, 100) : 0,
      isSurging: this.isSurging,
      isRevealed: this.isRevealed,
      speciesName: this.isRevealed && this.currentSpecies ? this.currentSpecies.name : 'Mystery Fish',
      fishLateralDir: this.fishLateralDir,
      bobberDepthFt: this.bobberDepthFt,
      lureDepthFt: this.state === 'RETRIEVING' ? this.lureRetrieve.getLureDepthFt() : 0,
      lureAction: this.state === 'RETRIEVING' ? this.lureRetrieve.getLureAction() : 'PAUSED',
    };
  }

  public onActionDown(): void {
    this.soundFx.unlock();
    this.isHoldingCastOrReel = true;

    if (this.state === 'IDLE') {
      // Allow casting when stationary or drifting slowly
      if (this.player.speed > 2.4) {
        this.callbacks.onToast('Slow down to cast!', false);
        return;
      }
      this.state = 'CHARGING';
      this.chargePower = 0.12;
      this.chargeDir = 1;
      const aim = this.player.getAimDirection(this.tmpFwd);
      this.player.faceDirection(aim.x, aim.z);
      return;
    }

    if (this.state === 'WAITING') {
      // Reel back in cleanly to recast
      this.resetToIdle();
      return;
    }

    if (this.state === 'RETRIEVING') {
      // Quick release-and-tap gives the crankbait a crisp arcade twitch!
      if (this.elapsed - this.lastActionUpTime > 0.08 && this.elapsed - this.lastActionUpTime < 0.75) {
        this.onTwitch();
      }
      return;
    }

    if (this.state === 'BITE') {
      this.setHook();
    }
  }

  public onActionUp(): void {
    this.isHoldingCastOrReel = false;
    this.lastActionUpTime = this.elapsed;
    if (this.state === 'CHARGING') {
      this.releaseCast();
    }
  }

  /** Dedicated REEL button input (mobile touch): reels/sets hook without charging a cast in IDLE. */
  public onReelDown(): void {
    this.soundFx.unlock();
    if (this.state === 'BITE') {
      this.isHoldingCastOrReel = true;
      this.setHook();
      return;
    }
    if (this.state === 'RETRIEVING' || this.state === 'FIGHTING') {
      this.isHoldingCastOrReel = true;
    }
  }

  public onReelUp(): void {
    this.isHoldingCastOrReel = false;
    this.lastActionUpTime = this.elapsed;
  }

  private clearBreachHero(): void {
    if (!this.breachHero) return;
    this.scene.remove(this.breachHero.root);
    for (const m of this.breachHero.materials) m.dispose();
    this.breachHero = null;
  }

  public resetToIdle(): void {
    this.state = 'IDLE';
    this.chargePower = 0;
    this.tension = 0;
    this.redlineTimer = 0;
    this.isSurging = false;
    this.isRevealed = false;
    this.fromRetrieveStrike = false;
    this.breachActive = false;
    this.breachSprite.visible = false;
    this.clearBreachHero();
    this.bobberGroup.visible = false;
    this.lineMesh.visible = false;
    this.lureRetrieve.stop();
    this.currentSpecies = null;
    this.currentSpecimen = null;
    this.castReleasePulse = 0;
    this.castLaunchDelay = 0;
    this.castLaunched = false;
    this.player.setRodBend(0, 0, 0);
    this.player.setCastPose(0, 0);
  }

  private releaseCast(): void {
    const gear = this.callbacks.getGear();
    const aim =
      this.player.mode === 'KAYAK'
        ? this.player.getForwardDirection(this.tmpFwd)
        : this.player.getAimDirection(this.tmpFwd);
    this.player.faceDirection(aim.x, aim.z);

    const dist = 7.0 + this.chargePower * (gear.maxCastDist - 7.0);
    this.castDist = dist;
    this.player.getRodTipWorldPosition(this.castStart);
    this.castTarget.set(
      this.player.position.x + aim.x * dist,
      0.06,
      this.player.position.z + aim.z * dist
    );

    this.castProgress = 0;
    this.castDuration = clamp(0.32 + dist * 0.015, 0.34, 0.68);
    // Wait for the Mixamo fishing_cast forward whip before launching bobber from the rod tip
    this.castLaunchDelay = 0.5;
    this.castLaunched = false;
    this.bobberGroup.visible = false;
    this.lineMesh.visible = false;
    this.state = 'CASTING';
    this.castReleasePulse = 1.0;
  }

  private setHook(): void {
    if (!this.currentSpecies || !this.currentSpecimen) {
      this.resetToIdle();
      return;
    }

    this.state = 'FIGHTING';
    this.lureRetrieve.stop();
    this.fromRetrieveStrike = false;
    this.fishWorldPos.set(this.bobberPos.x, 0.05, this.bobberPos.z);
    this.maxStamina = this.currentSpecies.maxStamina * (0.85 + this.currentSpecimen.sizeRatio * 0.42);
    this.stamina = this.maxStamina;
    this.tension = 30;
    this.redlineTimer = 0;
    this.isSurging = true;
    this.surgeTimer = this.randRange(this.currentSpecies.surgeDurationRange) * 0.7;
    this.surgeCooldown = this.randRange(this.currentSpecies.surgeCooldownRange);
    this.fishLateralDir = Math.random() < 0.5 ? -1 : 1;
    this.isRevealed = false;
    this.guaranteedBreachDone = false;
    this.bobberGroup.visible = false;

    this.soundFx.playHookSet();
    this.world.spawnSplashRing(this.fishWorldPos.x, this.fishWorldPos.z, 3.6, 0xf2fbff);
    this.world.spawnWaterSpray(this.fishWorldPos.x, this.fishWorldPos.z, 12, 1.15);
  }

  private triggerSurfaceBreach(): void {
    if (!this.currentSpecies || !this.currentSpecimen || this.breachActive || this.breachHero) {
      return;
    }

    this.isRevealed = true;
    this.guaranteedBreachDone = true;

    // Prefer true 3D ballistic jump for hero GLB species (Rainbow Trout)
    const heroScale = 1.18 + this.currentSpecimen.sizeRatio * 0.25;
    const hero = this.lureRetrieve.createHeroBreachInstance(this.currentSpecies.id, heroScale);
    if (hero) {
      this.breachSizeFactor = clamp((hero.baseLen * heroScale) / 1.95, 0.38, 3.0);
      const sizeT = clamp((this.breachSizeFactor - 0.4) / 2.2, 0, 1);

      // Broadside jump arc across the angler's sightline scaled by real-world fish length
      const toFishX = this.fishWorldPos.x - this.player.position.x;
      const toFishZ = this.fishWorldPos.z - this.player.position.z;
      const dist = Math.max(0.1, Math.hypot(toFishX, toFishZ));
      const dirX = toFishX / dist;
      const dirZ = toFishZ / dist;
      const rightX = -dirZ;
      const rightZ = dirX;
      const latSign = this.fishLateralDir !== 0 ? this.fishLateralDir : Math.random() < 0.5 ? -1 : 1;

      const launchVy = THREE.MathUtils.lerp(5.2, 8.6, sizeT);
      const horizSpeed = THREE.MathUtils.lerp(2.4, 4.1, sizeT);

      this.breachPos.set(
        this.fishWorldPos.x,
        -0.25 * Math.max(0.75, this.breachSizeFactor * 0.55),
        this.fishWorldPos.z
      );
      this.breachPrevY = this.breachPos.y;
      this.breachVel.set(
        (rightX * latSign * 0.9 + dirX * 0.25) * horizSpeed,
        launchVy,
        (rightZ * latSign * 0.9 + dirZ * 0.25) * horizSpeed
      );
      this.breachExitedWater = false;
      this.breachReenteredWater = false;
      this.breachWagPhase = Math.random() * Math.PI * 2;

      hero.root.rotation.order = 'YXZ';
      hero.root.position.copy(this.breachPos);
      this.scene.add(hero.root);
      this.breachHero = hero;
      return;
    }

    // Fallback billboarded Style 3 breach sprite for the other 3 species
    const tex =
      this.turnTextures.get(this.currentSpecies.id) ??
      this.swimTextures.get(this.currentSpecies.id);

    this.world.spawnSplashRing(this.fishWorldPos.x, this.fishWorldPos.z, 4.4, 0xffffff);
    this.world.spawnWaterSpray(this.fishWorldPos.x, this.fishWorldPos.z, 16, 1.45);
    this.soundFx.playSplash(1.3);

    if (!tex) return;

    this.breachMat.map = tex;
    this.breachMat.needsUpdate = true;

    const img = tex.image as HTMLImageElement | undefined;
    const aspect = img && img.height > 0 ? img.width / img.height : 1.3;
    const baseH = this.currentSpecies.breachScale * 0.85;
    this.breachSprite.scale.set(baseH * aspect, baseH, 1);

    this.breachOrigin.copy(this.fishWorldPos);
    this.breachOrigin.y = 0.0;
    this.breachApex = 1.9 + Math.min(1.1, this.currentSpecies.breachScale * 0.25);
    this.breachDuration = 0.72;
    this.breachT = 0;
    this.breachActive = true;
    this.breachSprite.visible = true;
  }

  public update(dt: number): void {
    this.elapsed += dt;
    this.rodTwitch = Math.max(0, this.rodTwitch - dt * 2.8);
    this.castReleasePulse = Math.max(0, this.castReleasePulse - dt * 3.6);
    this.player.setCastPose(this.state === 'CHARGING' ? this.chargePower : 0, this.castReleasePulse);

    switch (this.state) {
      case 'CHARGING': {
        this.chargePower += this.chargeDir * dt * 1.15;
        if (this.chargePower >= 1) {
          this.chargePower = 1;
          this.chargeDir = -1;
        } else if (this.chargePower <= 0.12) {
          this.chargePower = 0.12;
          this.chargeDir = 1;
        }
        // Pull rod gently back during charge
        this.player.setRodBend(-0.18 * this.chargePower + 0.08, 0, 0);
        break;
      }

      case 'CASTING': {
        if (!this.castLaunched) {
          this.castLaunchDelay -= dt;
          if (this.castLaunchDelay <= 0) {
            this.castLaunched = true;
            this.player.getRodTipWorldPosition(this.castStart);
            this.bobberPos.copy(this.castStart);
            this.bobberGroup.position.copy(this.bobberPos);
            this.bobberGroup.visible = true;
            this.lineMesh.visible = true;
            this.soundFx.playCast();
          }
          break;
        }
        this.castProgress += dt / this.castDuration;
        const t = Math.min(1, this.castProgress);
        const arcHeight = clamp(0.95 + this.castDist * 0.1, 1.35, 3.15);
        const horizT = 1 - Math.pow(1 - t, 1.18);
        this.bobberPos.x = THREE.MathUtils.lerp(this.castStart.x, this.castTarget.x, horizT);
        this.bobberPos.z = THREE.MathUtils.lerp(this.castStart.z, this.castTarget.z, horizT);
        this.bobberPos.y =
          THREE.MathUtils.lerp(this.castStart.y, this.castTarget.y, t) +
          4 * t * (1 - t) * arcHeight;
        this.bobberGroup.position.copy(this.bobberPos);
        this.updateFishingLine(this.bobberPos, 0.4, 0);

        if (t >= 1) {
          const depth = this.world.getWaterDepthFt(this.castTarget.x, this.castTarget.z);
          if (depth < 2.0) {
            this.callbacks.onToast('Aim for deeper open water!', false);
            this.resetToIdle();
            break;
          }

          this.bobberDepthFt = depth;
          this.bobberPos.y = 0.05;
          this.soundFx.playSplash(0.85);
          this.world.spawnSplashRing(this.bobberPos.x, this.bobberPos.z, 2.5);
          this.world.spawnWaterSpray(this.bobberPos.x, this.bobberPos.z, 6, 0.7);

          if (this.camMode === 'SEGA_LURE') {
            this.state = 'RETRIEVING';
            this.fromRetrieveStrike = false;
            this.bobberGroup.visible = false;
            this.lureRetrieve.start(this.bobberPos, this.player.position, this.callbacks.getBait());
          } else {
            this.state = 'WAITING';
            // Hidden probability roll weighted by actual water depth + equipped bait
            this.currentSpecies = rollCatchAtDepth(depth, this.callbacks.getBait());
            this.currentSpecimen = rollFishSpecimen(this.currentSpecies);
            this.nibbleCount = 0;
            this.maxNibbles = 1 + Math.floor(Math.random() * 3);
            this.waitTimer = 1.6 + Math.random() * 2.2;
          }
        }
        break;
      }

      case 'RETRIEVING': {
        const returned = this.lureRetrieve.update(dt, this.isHoldingCastOrReel, this.player.position);
        const lurePos = this.lureRetrieve.getLurePosition();
        this.bobberDepthFt = Math.max(this.bobberDepthFt, this.world.getWaterDepthFt(lurePos.x, lurePos.z));
        this.player.setRodBend(this.isHoldingCastOrReel ? 0.22 + this.rodTwitch * 0.25 : this.rodTwitch * 0.25, 0, 0);
        this.updateFishingLine(lurePos, this.isHoldingCastOrReel ? 0.14 : 0.48, 0);
        if (this.isHoldingCastOrReel && !this.lureRetrieve.isHitStopActive()) {
          this.soundFx.playReelTick(0.18);
        }
        if (returned) {
          this.callbacks.onToast('Lure retrieved — cast again!', false);
          this.resetToIdle();
        }
        break;
      }

      case 'WAITING': {
        this.bobberDip += (0 - this.bobberDip) * Math.min(1, dt * 7);
        this.bobberPos.y = 0.04 + Math.sin(this.elapsed * 2.2) * 0.045 - this.bobberDip;
        this.bobberGroup.position.copy(this.bobberPos);
        this.player.setRodBend(this.rodTwitch * 0.35, 0, 0);
        this.updateFishingLine(this.bobberPos, 0.55, 0);

        this.waitTimer -= dt;
        if (this.waitTimer <= 0) {
          this.nibbleCount++;
          if (this.nibbleCount >= this.maxNibbles) {
            // Full strike!
            this.state = 'BITE';
            this.biteTimer = 1.65;
            this.bobberDip = 0.45;
            this.rodTwitch = 1.0;
            this.soundFx.playBite();
            this.world.spawnSplashRing(this.bobberPos.x, this.bobberPos.z, 3.6, 0xf5fdff);
            this.world.spawnWaterSpray(this.bobberPos.x, this.bobberPos.z, 10, 1.05);
          } else {
            // Subtle tap-tap nibble tell
            this.bobberDip = 0.16;
            this.rodTwitch = 0.55;
            this.soundFx.playNibble();
            this.world.spawnSplashRing(this.bobberPos.x, this.bobberPos.z, 1.5, 0xd8f0f6);
            this.waitTimer = 0.9 + Math.random() * 0.95;
          }
        }
        break;
      }

      case 'BITE': {
        this.biteTimer -= dt;
        if (this.fromRetrieveStrike) {
          this.lureRetrieve.update(dt, false, this.player.position);
          const lp = this.lureRetrieve.getLurePosition();
          this.updateFishingLine(lp, 0.08, 0.7);
          this.player.setRodBend(0.75, Math.sin(this.elapsed * 28) * 0.2, 0.65);
        } else {
          this.bobberPos.y = -0.32 + Math.sin(this.elapsed * 28) * 0.06;
          this.bobberGroup.position.copy(this.bobberPos);
          this.player.setRodBend(0.65, Math.sin(this.elapsed * 26) * 0.18, 0.5);
          this.updateFishingLine(this.bobberPos, 0.12, 0.65);
        }

        if (this.biteTimer <= 0) {
          if (this.fromRetrieveStrike) {
            this.callbacks.onToast('Missed the strike — cast again!', false);
            this.resetToIdle();
          } else {
            this.callbacks.onToast('Missed the strike — wait for another bite!', false);
            this.nibbleCount = 0;
            this.bobberDip = 0;
            this.state = 'WAITING';
            this.waitTimer = 1.8 + Math.random() * 1.5;
          }
        }
        break;
      }

      case 'FIGHTING': {
        this.updateFighting(dt);
        break;
      }

      case 'IDLE':
      case 'LANDED':
        break;
    }

    // Animate true 3D ballistic hero breach (Rainbow Trout GLB)
    if (this.breachHero) {
      const hero = this.breachHero;
      this.breachPrevY = this.breachPos.y;
      this.breachVel.y -= 17.6 * dt;
      this.breachPos.addScaledVector(this.breachVel, dt);

      // Exact upward surface break splash at y = 0 (scaled by fish size)
      const exitRingR = clamp(1.5 + this.breachSizeFactor * 2.1, 2.0, 7.6);
      const dropCount = Math.round(clamp(5 + this.breachSizeFactor * 9, 7, 28));
      const dropPower = clamp(0.6 + this.breachSizeFactor * 0.55, 0.72, 2.1);
      const splashVol = clamp(0.55 + this.breachSizeFactor * 0.5, 0.65, 1.8);

      if (!this.breachExitedWater && this.breachPrevY <= 0 && this.breachPos.y > 0) {
        this.breachExitedWater = true;
        this.world.spawnSplashRing(this.breachPos.x, this.breachPos.z, exitRingR, 0xffffff);
        this.world.spawnWaterSpray(this.breachPos.x, this.breachPos.z, dropCount, dropPower);
        this.soundFx.playSplash(splashVol);
      }

      // Exact downward re-entry splash at y = 0
      if (
        this.breachExitedWater &&
        !this.breachReenteredWater &&
        this.breachPrevY > 0 &&
        this.breachPos.y <= 0
      ) {
        this.breachReenteredWater = true;
        this.world.spawnSplashRing(this.breachPos.x, this.breachPos.z, exitRingR * 0.9, 0xffffff);
        this.world.spawnWaterSpray(
          this.breachPos.x,
          this.breachPos.z,
          Math.max(5, Math.round(dropCount * 0.85)),
          dropPower * 0.88
        );
        this.soundFx.playSplash(splashVol * 0.85);
      }

      // Velocity-tangent pitch alignment around normalized +Z snout / +Y dorsal
      const horizSpeed = Math.hypot(this.breachVel.x, this.breachVel.z);
      const yaw = Math.atan2(this.breachVel.x, this.breachVel.z);
      const pitch = clamp(-Math.atan2(this.breachVel.y, Math.max(0.8, horizSpeed)), -0.95, 0.95);

      // Dynamic mid-air headshake/tail-thrash & subtle body roll
      const airborne = clamp((this.breachPos.y + 0.1) / 0.5, 0, 1);
      const wagRate = 9.0 + (28.0 - 9.0) * airborne;
      this.breachWagPhase += dt * wagRate;
      const wagAmp = hero.baseLen * (0.09 + (0.23 - 0.09) * airborne);
      const roll = clamp(Math.sin(this.breachWagPhase * 0.55) * 0.36 * airborne, -0.42, 0.42);

      hero.uniforms.uWagPhase.value = this.breachWagPhase;
      hero.uniforms.uWagAmp.value = wagAmp;

      hero.root.position.copy(this.breachPos);
      hero.root.rotation.set(pitch, yaw, roll);

      // Smooth sunlit wet-scale tint in air -> murky teal underwater tint below y = 0
      const submerge = clamp(-this.breachPos.y / 0.45, 0, 1);
      this.tmpTint.copy(this.dryTint).lerp(this.waterTint, submerge);
      for (const m of hero.materials) {
        if ('color' in m && m.color instanceof THREE.Color) {
          m.color.copy(this.tmpTint);
        }
      }

      const clearDepthY = -0.45 * Math.max(0.8, this.breachSizeFactor * 0.5);
      if (this.breachReenteredWater && this.breachPos.y < clearDepthY) {
        this.fishWorldPos.set(this.breachPos.x, 0.04, this.breachPos.z);
        this.clearBreachHero();
      }
    }

    // Animate airborne billboarded breach sprite independent of fight frame (other 3 species)
    if (this.breachActive) {
      this.breachT += dt;
      const u = this.breachT / this.breachDuration;
      if (u >= 1) {
        this.breachActive = false;
        this.breachSprite.visible = false;
        this.world.spawnSplashRing(this.breachSprite.position.x, this.breachSprite.position.z, 3.8, 0xffffff);
        this.world.spawnWaterSpray(this.breachSprite.position.x, this.breachSprite.position.z, 12, 1.2);
      } else {
        const arcY = Math.sin(u * Math.PI) * this.breachApex;
        const driftX = this.fishLateralDir * u * 1.35;
        this.breachSprite.position.set(
          this.breachOrigin.x + driftX,
          arcY + 0.15,
          this.breachOrigin.z
        );
        // Subtle dynamic jump tilt across the arc
        this.breachMat.rotation = (0.5 - u) * 0.55 * (this.fishLateralDir >= 0 ? 1 : -1);
      }
    }
  }

  private updateFighting(dt: number): void {
    const sp = this.currentSpecies;
    const specimen = this.currentSpecimen;
    if (!sp || !specimen) {
      this.resetToIdle();
      return;
    }

    const gear = this.callbacks.getGear();
    const staminaRatio = this.stamina / this.maxStamina;
    const steerIn = this.player.getSteerInput(); // -1 left, +1 right

    // Counter-steering bonus when pulling opposite the fish's lateral run
    const isCounterSteering =
      steerIn !== 0 && this.fishLateralDir !== 0 && Math.sign(steerIn) !== Math.sign(this.fishLateralDir);

    // Surge / rest cycle
    if (this.isSurging) {
      this.surgeTimer -= dt;
      if (this.surgeTimer <= 0) {
        this.isSurging = false;
        this.surgeCooldown = this.randRange(sp.surgeCooldownRange) * (1.2 - staminaRatio * 0.35);
      }
    } else {
      this.surgeCooldown -= dt;
      if (this.surgeCooldown <= 0 && staminaRatio > 0.12) {
        this.isSurging = true;
        this.surgeTimer = this.randRange(sp.surgeDurationRange) * (0.55 + staminaRatio * 0.5);
        this.fishLateralDir = Math.random() < 0.5 ? -1 : 1;

        // Trigger dramatic surface breach reveal on surge!
        if (!this.guaranteedBreachDone && staminaRatio < 0.85) {
          this.triggerSurfaceBreach();
        } else if (Math.random() < 0.38) {
          this.triggerSurfaceBreach();
        }
      }
    }

    // Also guarantee the iconic breach reveal once the fish dips under 68% stamina
    if (!this.guaranteedBreachDone && staminaRatio < 0.68) {
      this.triggerSurfaceBreach();
    }

    // Vector from angler to hooked fish
    const toFishX = this.fishWorldPos.x - this.player.position.x;
    const toFishZ = this.fishWorldPos.z - this.player.position.z;
    const dist = Math.max(0.1, Math.hypot(toFishX, toFishZ));
    const dirX = toFishX / dist;
    const dirZ = toFishZ / dist;

    // Lateral tangent perpendicular to line
    this.tmpRight.set(-dirZ, 0, dirX);

    // Fish movement: pulls outward/laterally during surge, yields smoothly when reeling
    if (this.isSurging) {
      const pull = sp.surgeSpeed * (0.5 + staminaRatio * 0.5);
      const outSpeed = this.isHoldingCastOrReel ? pull * 0.42 : pull * 0.72;
      const latSpeed = pull * 0.68 * this.fishLateralDir * (isCounterSteering ? 0.48 : 1.0);
      this.fishWorldPos.x += (dirX * outSpeed + this.tmpRight.x * latSpeed) * dt;
      this.fishWorldPos.z += (dirZ * outSpeed + this.tmpRight.z * latSpeed) * dt;

      this.fishSplashTimer -= dt;
      if (this.fishSplashTimer <= 0) {
        this.fishSplashTimer = 0.22;
        this.world.spawnSplashRing(this.fishWorldPos.x, this.fishWorldPos.z, 2.35, 0xeefaff);
        this.world.spawnWaterSpray(this.fishWorldPos.x, this.fishWorldPos.z, 5, 0.72);
        this.soundFx.playSurgeSplash();
      }
    } else if (this.isHoldingCastOrReel) {
      const pullIn = gear.reelPullSpeed * (staminaRatio < 0.28 ? 1.28 : 1.0);
      this.fishWorldPos.x -= dirX * pullIn * dt;
      this.fishWorldPos.z -= dirZ * pullIn * dt;
      // Gentle lateral drift
      this.fishWorldPos.x += this.tmpRight.x * this.fishLateralDir * 1.4 * dt;
      this.fishWorldPos.z += this.tmpRight.z * this.fishLateralDir * 1.4 * dt;
    }

    // Keep hooked fish in navigable water so it never runs onto dry land
    if (this.world.getWaterDepthFt(this.fishWorldPos.x, this.fishWorldPos.z) < 2.2) {
      this.fishWorldPos.x -= dirX * 1.2;
      this.fishWorldPos.z -= dirZ * 1.2;
      this.fishLateralDir *= -1;
    }
    this.fishWorldPos.y = 0.04;

    // Tension & stamina physics
    if (this.isHoldingCastOrReel) {
      const surgeMult = this.isSurging ? gear.surgeTensionMultiplier * sp.surgePullForce : 0.68;
      const steerRelief = isCounterSteering ? 0.72 : 1.0;
      this.tension += gear.tensionBuildRate * surgeMult * steerRelief * dt;
      this.stamina -= gear.staminaDrainRate * (this.isSurging ? 0.55 : 1.0) * (isCounterSteering ? 1.28 : 1.0) * dt;
      this.soundFx.playReelTick(this.tension / 100);
    } else {
      const decayMult = this.isSurging ? 0.72 : 1.15;
      this.tension -= gear.tensionDecayRate * decayMult * dt;
      if (this.isSurging) {
        this.stamina -= (isCounterSteering ? 6.5 : 3.2) * dt;
      }
    }
    this.tension = clamp(this.tension, 0, 100);
    this.stamina = Math.max(0, this.stamina);

    // Update rod bend & fishing line straight from rod tip to fish (or leaping trout snout!)
    const tNorm = this.tension / 100;
    this.player.setRodBend(0.22 + tNorm * 0.88, steerIn * 0.45, tNorm > 0.7 ? tNorm : 0);
    if (this.breachHero) {
      this.tmpMouth.set(0, 0, this.breachHero.baseLen * 0.5);
      this.breachHero.root.localToWorld(this.tmpMouth);
      this.updateFishingLine(this.tmpMouth, (1 - tNorm) * 0.35, tNorm);
    } else {
      this.updateFishingLine(this.fishWorldPos, (1 - tNorm) * 0.7, tNorm);
    }

    // Snap check
    if (this.tension >= 99.5) {
      this.redlineTimer += dt;
      if (this.redlineTimer >= 0.3) {
        this.soundFx.playSnap();
        this.callbacks.onToast('LINE SNAPPED! Ease off Space during surges and counter-steer with A/D.', true);
        this.resetToIdle();
        return;
      }
    } else {
      this.redlineTimer = Math.max(0, this.redlineTimer - dt * 2);
    }

    // Land check
    const newDist = Math.hypot(
      this.fishWorldPos.x - this.player.position.x,
      this.fishWorldPos.z - this.player.position.z
    );
    if (this.stamina <= 0.1 || (newDist < 4.2 && staminaRatio < 0.28)) {
      this.completeLanding(sp, specimen);
    }
  }

  private completeLanding(
    species: FishSpeciesConfig,
    specimen: { weightLbs: number; lengthIn: number; value: number; sizeRatio: number }
  ): void {
    const prevBest = this.callbacks.getPersonalBest(species.id);
    const isNewRecord = specimen.weightLbs > prevBest;

    const record: CaughtFishRecord = {
      uid: `${species.id}_${Date.now()}`,
      species,
      weightLbs: specimen.weightLbs,
      lengthIn: specimen.lengthIn,
      value: specimen.value,
      depthCaughtFt: this.bobberDepthFt,
      portraitSrc: species.spritePath, // Exact Style 3 PNG!
      isNewRecord,
    };

    this.soundFx.playLanded();
    this.state = 'LANDED';
    this.breachActive = false;
    this.breachSprite.visible = false;
    this.clearBreachHero();
    this.bobberGroup.visible = false;
    this.lineMesh.visible = false;
    this.player.setRodBend(0, 0, 0);
    this.callbacks.onLanded(record);
  }

  private updateFishingLine(targetPos: THREE.Vector3, sagFactor: number, tensionNorm: number): void {
    this.player.getRodTipWorldPosition(this.tmpTip);
    const pos = this.lineGeo.attributes.position as THREE.BufferAttribute;
    const dist = this.tmpTip.distanceTo(targetPos);
    const sag = sagFactor * Math.min(3.5, dist * 0.16);
    const vibe = tensionNorm > 0.72 ? Math.sin(this.elapsed * 58) * 0.12 * tensionNorm : 0;

    const midX = (this.tmpTip.x + targetPos.x) * 0.5;
    const midY = (this.tmpTip.y + targetPos.y) * 0.5 - sag + vibe;
    const midZ = (this.tmpTip.z + targetPos.z) * 0.5;

    for (let i = 0; i < 18; i++) {
      const t = i / 17;
      const omt = 1 - t;
      const x = omt * omt * this.tmpTip.x + 2 * omt * t * midX + t * t * targetPos.x;
      const y = omt * omt * this.tmpTip.y + 2 * omt * t * midY + t * t * targetPos.y;
      const z = omt * omt * this.tmpTip.z + 2 * omt * t * midZ + t * t * targetPos.z;
      pos.setXYZ(i, x, y, z);
    }
    pos.needsUpdate = true;

    const gear = this.callbacks.getGear();
    const tPct = tensionNorm * 100;
    if (tPct >= gear.warnThreshold) {
      this.lineMat.color.setHex(0xff6b63);
    } else if (tPct >= gear.safeThreshold) {
      this.lineMat.color.setHex(0xffd066);
    } else {
      this.lineMat.color.setHex(0xf2fbff);
    }
  }

  private randRange([min, max]: [number, number]): number {
    return min + Math.random() * (max - min);
  }
}
