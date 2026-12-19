import Phaser from 'phaser';
import {
  ensureFishTextures,
  queueFishAssetOverrides,
} from '../art/fishTextures';
import { SoundFx } from '../audio/soundFx';
import {
  FISH_SPECIES,
  FISH_SPECIES_MAP,
  rollFishSpecimen,
  type CaughtFishRecord,
  type FishSpeciesConfig,
  type FishSpeciesId,
} from '../data/fishData';
import {
  computeEffectiveGear,
  GEAR_MAP,
  type GearConfig,
  type GearTierId,
} from '../data/gearData';
import { FishEntity, type FishLabOverride } from '../objects/FishEntity';
import { LabControls, type LabSettings } from '../ui/LabControls';
import { ShopHud } from '../ui/ShopHud';
import { TrophyCard } from '../ui/TrophyCard';

const WORLD_WIDTH = 1280;
const WORLD_HEIGHT = 720;
const WATERLINE_Y = 225;

type GamePhase = 'IDLE' | 'CASTING' | 'WAITING' | 'BITE' | 'FIGHTING' | 'LANDED';

interface SplashRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface CloudItem {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
}

interface DustMote {
  x: number;
  y: number;
  r: number;
  speedX: number;
  speedY: number;
  alpha: number;
}

export class LakeScene extends Phaser.Scene {
  private failedAssetKeys = new Set<string>();
  private trophyPortraits = new Map<FishSpeciesId, string>();
  private soundFx = new SoundFx();

  // UI controllers
  private trophyCard!: TrophyCard;
  private labControls!: LabControls;
  private shopHud!: ShopHud;

  // Economy & progression
  private cash = 0;
  private ownedGear = new Set<GearTierId>(['cane_pole']);
  private effectiveGear: GearConfig = computeEffectiveGear(this.ownedGear);
  private livewell: CaughtFishRecord[] = [];
  private personalBests = new Map<FishSpeciesId, number>();

  // Gameplay state
  private phase: GamePhase = 'IDLE';
  private isHoldingAction = false;
  private spaceKey!: Phaser.Input.Keyboard.Key;
  private timeSec = 0;

  // Angler / Cast / Fight state
  private anglerX = 208;
  private anglerY = 175;
  private rodTip = { x: 268, y: 120 };
  private rodBend = 0;

  private bobberSprite!: Phaser.GameObjects.Image;
  private bobberX = 380;
  private bobberY = WATERLINE_Y;
  private bobberDip = 0;
  private lurePos = { x: 380, y: WATERLINE_Y + 46 };
  private castStart = { x: 268, y: 120 };
  private castTargetX = 430;
  private castProgress = 0;
  private castDuration = 0.55;

  private biteTimer = 0;
  private tension = 0;
  private redlineTimer = 0;
  private inspectingFish: FishEntity | null = null;
  private hookedFish: FishEntity | null = null;
  private pendingCatch: CaughtFishRecord | null = null;

  // Entities
  private fishes: FishEntity[] = [];
  private previewFish: FishEntity | null = null;
  private labSettings!: LabSettings;

  // Visual layers
  private waterGraphics!: Phaser.GameObjects.Graphics;
  private foliageGraphics!: Phaser.GameObjects.Graphics;
  private actorGraphics!: Phaser.GameObjects.Graphics;
  private lineGraphics!: Phaser.GameObjects.Graphics;
  private rippleGraphics!: Phaser.GameObjects.Graphics;
  private labOverlayGraphics!: Phaser.GameObjects.Graphics;
  private spineDebugGraphics!: Phaser.GameObjects.Graphics;
  private biteText!: Phaser.GameObjects.Text;
  private reachMarkerText!: Phaser.GameObjects.Text;

  // Particles & ambiance
  private bubbleEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private splashEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private splashRings: SplashRing[] = [];
  private clouds: CloudItem[] = [];
  private motes: DustMote[] = [];

  constructor() {
    super({ key: 'LakeScene' });
  }

  public preload(): void {
    this.failedAssetKeys = queueFishAssetOverrides(this);
  }

  public create(): void {
    this.trophyPortraits = ensureFishTextures(this, this.failedAssetKeys);

    this.buildAmbientData();
    this.drawStaticBackdrop();

    this.waterGraphics = this.add.graphics().setDepth(4);
    this.foliageGraphics = this.add.graphics().setDepth(7);
    this.labOverlayGraphics = this.add.graphics().setDepth(9);
    this.actorGraphics = this.add.graphics().setDepth(18);
    this.lineGraphics = this.add.graphics().setDepth(21);
    this.rippleGraphics = this.add.graphics().setDepth(22);
    this.spineDebugGraphics = this.add.graphics().setDepth(30);

    // Particle emitters for tail-surge bubbles & white surface splashes
    this.bubbleEmitter = this.add.particles(0, 0, 'particle_bubble', {
      lifespan: { min: 450, max: 950 },
      speedX: { min: -28, max: 28 },
      speedY: { min: -65, max: -22 },
      scale: { start: 0.45, end: 0.08 },
      alpha: { start: 0.78, end: 0 },
      emitting: false,
    });
    this.bubbleEmitter.setDepth(14);

    this.splashEmitter = this.add.particles(0, 0, 'particle_splash', {
      lifespan: { min: 280, max: 520 },
      speedX: { min: -90, max: 90 },
      speedY: { min: -145, max: -40 },
      gravityY: 360,
      scale: { start: 0.65, end: 0.12 },
      alpha: { start: 0.95, end: 0 },
      emitting: false,
    });
    this.splashEmitter.setDepth(24);

    this.bobberSprite = this.add.image(400, WATERLINE_Y, 'bobber_sprite');
    this.bobberSprite.setDepth(20).setScale(0.75).setVisible(false);

    this.biteText = this.add.text(400, WATERLINE_Y - 46, 'BITE! CLICK / SPACE!', {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '18px',
      fontStyle: 'bold',
      color: '#ffe073',
      stroke: '#101d28',
      strokeThickness: 5,
    });
    this.biteText.setOrigin(0.5).setDepth(28).setVisible(false);

    this.reachMarkerText = this.add.text(620, WATERLINE_Y - 14, 'Shore Reach Limit', {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '11px',
      fontStyle: 'bold',
      color: '#f3d9a2',
      stroke: '#101c26',
      strokeThickness: 3,
    });
    this.reachMarkerText.setOrigin(0.5, 1).setDepth(8);

    this.mountUI();
    this.spawnInitialFishPopulation();
    this.bindInput();
    this.syncEconomyUI();
  }

  private mountUI(): void {
    const uiRoot = document.getElementById('ui-root');
    if (!uiRoot) return;
    uiRoot.innerHTML = '';

    this.trophyCard = new TrophyCard(uiRoot);
    this.shopHud = new ShopHud(uiRoot, {
      onBuyGear: (gearId) => this.handleBuyGear(gearId),
      onSellLivewell: () => this.handleSellLivewell(),
      onToggleMute: () => {
        this.soundFx.unlock();
        this.soundFx.muted = !this.soundFx.muted;
        return this.soundFx.muted;
      },
    });
    this.labControls = new LabControls(uiRoot, {
      onChange: (settings) => this.handleLabChange(settings),
      onTriggerNibble: () => this.handleLabTriggerNibble(),
      onForceTurn: () => this.handleLabForceTurn(),
    });
    this.labSettings = this.labControls.getSettings();
    FishEntity.turnMode = this.labSettings.turnMode;
  }

  private bindInput(): void {
    this.spaceKey = this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.SPACE);

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (this.trophyCard.isOpen) return;
      this.soundFx.unlock();
      this.isHoldingAction = true;
      this.handlePrimaryActionPress(pointer.worldX);
    });

    this.input.on('pointerup', () => {
      this.isHoldingAction = false;
    });

    this.spaceKey.on('down', () => {
      if (this.trophyCard.isOpen) return;
      this.soundFx.unlock();
      this.isHoldingAction = true;
      // Space casts to a juicy target inside current gear reach
      const idealTargetX = this.effectiveGear.isKayak
        ? 780 + Math.random() * 340
        : this.anglerX + 120 + Math.random() * (this.effectiveGear.maxCastX - this.anglerX - 150);
      this.handlePrimaryActionPress(idealTargetX);
    });

    this.spaceKey.on('up', () => {
      this.isHoldingAction = false;
    });
  }

  private handlePrimaryActionPress(worldX: number): void {
    if (this.labSettings.previewMode) {
      return;
    }

    if (this.phase === 'IDLE') {
      if (worldX > this.effectiveGear.maxCastX + 20) {
        this.shopHud.showToast('Too far from shore! Buy the Kayak in Bait Shop to reach deeper water.', false, 3000);
      }
      const minCast = this.effectiveGear.anglerX + 75;
      const clampedX = Phaser.Math.Clamp(worldX, minCast, this.effectiveGear.maxCastX);
      this.startCast(clampedX);
      return;
    }

    if (this.phase === 'WAITING') {
      // Clicking again while waiting gently reels back in to re-cast
      if (this.inspectingFish) {
        this.inspectingFish.spook();
        this.inspectingFish = null;
      }
      this.bobberSprite.setVisible(false);
      this.phase = 'IDLE';
      this.shopHud.setPrompt('Click water or press Space to Cast');
      return;
    }

    if (this.phase === 'BITE') {
      this.setHook();
    }
  }

  private startCast(targetX: number): void {
    this.phase = 'CASTING';
    this.castStart = { x: this.rodTip.x, y: this.rodTip.y };
    this.castTargetX = targetX;
    this.castProgress = 0;
    this.castDuration = Phaser.Math.Clamp(Math.abs(targetX - this.rodTip.x) / 920, 0.36, 0.72);
    this.bobberDip = 0;
    this.bobberSprite.setPosition(this.rodTip.x, this.rodTip.y).setVisible(true);
    this.soundFx.playCast();
    this.shopHud.setPrompt('Line in the air...');
  }

  private setHook(): void {
    if (!this.inspectingFish) return;
    this.hookedFish = this.inspectingFish;
    this.inspectingFish = null;
    this.phase = 'FIGHTING';
    this.tension = 30;
    this.redlineTimer = 0;
    this.bobberSprite.setVisible(false);
    this.biteText.setVisible(false);

    this.hookedFish.beginFight();
    this.soundFx.playHookSet();
    this.addSplashRing(this.hookedFish.x, WATERLINE_Y, 44);
    this.emitSurfaceSplash(this.hookedFish.x, WATERLINE_Y, 12);
    this.shopHud.setPrompt('Hold Click / Space to Reel — Release when Fish Surges!');
  }

  private finishLanding(fish: FishEntity): void {
    this.phase = 'LANDED';
    this.hookedFish = null;
    this.isHoldingAction = false;
    this.rodBend = 0;
    this.tension = 0;
    this.shopHud.updateFightHud(false, '', 0, 0, false, false, this.effectiveGear);
    this.soundFx.playLanded();

    const prevBest = this.personalBests.get(fish.species.id) ?? 0;
    const isNewRecord = fish.weightLbs > prevBest;
    if (isNewRecord) {
      this.personalBests.set(fish.species.id, fish.weightLbs);
    }

    const record: CaughtFishRecord = {
      uid: fish.uid,
      species: fish.species,
      weightLbs: fish.weightLbs,
      lengthIn: fish.lengthIn,
      value: fish.value,
      portraitSrc: this.trophyPortraits.get(fish.species.id) ?? '',
      isNewRecord,
    };
    this.pendingCatch = record;

    // Remove caught fish and immediately repopulate its zone
    const species = fish.species;
    this.fishes = this.fishes.filter((f) => f !== fish);
    fish.destroy();
    this.spawnFish(species);

    this.trophyCard.show(
      record,
      () => this.keepPendingCatch(),
      () => this.sellPendingCatch()
    );
  }

  private keepPendingCatch(): void {
    if (!this.pendingCatch) return;
    this.livewell.push(this.pendingCatch);
    this.shopHud.showToast(`Kept ${this.pendingCatch.species.name} (${this.pendingCatch.weightLbs.toFixed(1)} lb) in Livewell`);
    this.pendingCatch = null;
    this.phase = 'IDLE';
    this.syncEconomyUI();
    this.shopHud.setPrompt('Click water or press Space to Cast');
  }

  private sellPendingCatch(): void {
    if (!this.pendingCatch) return;
    this.cash += this.pendingCatch.value;
    this.soundFx.playCash();
    this.shopHud.showToast(`Sold ${this.pendingCatch.species.name} for +$${this.pendingCatch.value}!`);
    this.pendingCatch = null;
    this.phase = 'IDLE';
    this.syncEconomyUI();
    this.shopHud.setPrompt('Click water or press Space to Cast');
  }

  private handleSellLivewell(): void {
    if (this.livewell.length === 0) return;
    const total = this.livewell.reduce((acc, r) => acc + r.value, 0);
    const count = this.livewell.length;
    this.cash += total;
    this.livewell = [];
    this.soundFx.playCash();
    this.shopHud.showToast(`Sold ${count} fish from Livewell for +$${total}!`);
    this.syncEconomyUI();
  }

  private handleBuyGear(gearId: GearTierId): void {
    if (this.ownedGear.has(gearId)) return;
    const tier = GEAR_MAP[gearId];
    if (this.cash < tier.cost) return;

    this.cash -= tier.cost;
    this.ownedGear.add(gearId);
    this.effectiveGear = computeEffectiveGear(this.ownedGear);
    this.soundFx.playCash();

    if (gearId === 'kayak') {
      this.shopHud.showToast('Kayak launched! Deep Drop-Off & Basin giants unlocked!', false, 3600);
      this.addSplashRing(this.effectiveGear.anglerX, WATERLINE_Y, 56);
    } else if (gearId === 'spinning_reel') {
      this.shopHud.showToast('Spinning Reel equipped! Wider safe tension window!', false, 3200);
    }

    this.syncEconomyUI();
  }

  private syncEconomyUI(): void {
    const livewellValue = this.livewell.reduce((acc, r) => acc + r.value, 0);
    this.shopHud.updateEconomy(
      this.cash,
      this.effectiveGear,
      this.ownedGear,
      this.livewell.length,
      livewellValue
    );
    this.reachMarkerText.setVisible(!this.effectiveGear.isKayak);
    this.reachMarkerText.setX(this.effectiveGear.maxCastX);
  }

  /* ==========================================================================
     PHYSICS LAB INTEGRATION
     ========================================================================== */

  private handleLabChange(settings: LabSettings): void {
    this.labSettings = settings;
    FishEntity.turnMode = settings.turnMode;

    if (settings.previewMode) {
      this.ensurePreviewFish(settings.speciesId);
      if (this.previewFish) {
        const sp = FISH_SPECIES_MAP[settings.speciesId];
        if (this.previewFish.species.id !== sp.id) {
          const showcaseLen = Math.max(210, sp.worldLengthRange[1] * 1.55);
          this.previewFish.swapSpecies(this, sp, showcaseLen);
        }
        this.previewFish.setSegmentCount(settings.segments);
        this.previewFish.setVisible(true);
      }
      // Slightly dim background fish so the Rope mesh reads razor-sharp
      for (const f of this.fishes) {
        f.setAlpha(0.28);
      }
      this.shopHud.setPrompt('Physics Lab Preview Active — Tune waveSpeed, waveAmp, & segments live');
    } else {
      if (this.previewFish) {
        this.previewFish.setVisible(false);
      }
      for (const f of this.fishes) {
        f.setAlpha(1);
      }
      if (this.phase === 'IDLE') {
        this.shopHud.setPrompt('Click water or press Space to Cast');
      }
    }
  }

  private handleLabForceTurn(): void {
    if (this.labSettings.previewMode) {
      this.ensurePreviewFish(this.labSettings.speciesId);
      this.previewFish?.forceTurn();
      return;
    }
    // Live fish: the hooked / inspecting fish if any, otherwise every fish of the selected species
    if (this.hookedFish) {
      this.hookedFish.forceTurn();
      return;
    }
    if (this.inspectingFish) {
      this.inspectingFish.forceTurn();
      return;
    }
    for (const f of this.fishes) {
      if (f.species.id === this.labSettings.speciesId) f.forceTurn();
    }
  }

  private handleLabTriggerNibble(): void {
    if (this.labSettings.previewMode && this.previewFish) {
      this.previewFish.triggerDartNibble();
      this.soundFx.playNibble();
    } else if (this.inspectingFish) {
      this.inspectingFish.triggerDartNibble();
      this.soundFx.playNibble();
    } else if (this.fishes.length > 0) {
      this.fishes[0].triggerDartNibble();
      this.soundFx.playNibble();
    }
  }

  private ensurePreviewFish(speciesId: FishSpeciesId): void {
    if (this.previewFish) return;
    const sp = FISH_SPECIES_MAP[speciesId];
    const showcaseLen = Math.max(210, sp.worldLengthRange[1] * 1.55);
    this.previewFish = new FishEntity(
      this,
      sp,
      720,
      405,
      {
        weightLbs: sp.weightRangeLbs[1],
        lengthIn: sp.lengthRangeIn[1],
        worldLength: showcaseLen,
        value: sp.baseValue,
        sizeRatio: 0.9,
      },
      26
    );
    this.previewFish.isPreviewFish = true;
  }

  /* ==========================================================================
     ECOSYSTEM & LAKEBED TOPOGRAPHY
     ========================================================================== */

  private getLakebedY(x: number): number {
    // Smooth side-view lake cutaway: shore → reeds shelf → mid shelf → steep drop-off → deep basin
    const pts: Array<[number, number]> = [
      [0, 200],
      [150, 240],
      [215, 415],
      [270, 452],
      [475, 474],
      [660, 514],
      [790, 595],
      [940, 658],
      [1280, 688],
    ];
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      if (x <= x1) {
        const t = (x - x0) / (x1 - x0);
        // Smoothstep blend for organic contour
        const s = t * t * (3 - 2 * t);
        return y0 + (y1 - y0) * s;
      }
    }
    return pts[pts.length - 1][1];
  }

  private getWaveSurfaceY(x: number): number {
    return (
      WATERLINE_Y +
      Math.sin(this.timeSec * 2.1 + x * 0.018) * 3.0 +
      Math.sin(this.timeSec * 1.1 - x * 0.032) * 1.4
    );
  }

  private spawnInitialFishPopulation(): void {
    const counts: Record<FishSpeciesId, number> = {
      rainbow_trout: 3,
      largemouth_bass: 2,
      lake_trout: 3,
      white_sturgeon: 2,
    };
    for (const sp of FISH_SPECIES) {
      for (let i = 0; i < counts[sp.id]; i++) {
        this.spawnFish(sp);
      }
    }
  }

  private spawnFish(species: FishSpeciesConfig): FishEntity {
    const [nx0, nx1] = species.xRangeNorm;
    const [nd0, nd1] = species.depthRangeNorm;
    const x = Phaser.Math.Linear(nx0, nx1, Math.random()) * WORLD_WIDTH;
    const bedY = this.getLakebedY(x);
    const span = Math.max(40, bedY - WATERLINE_Y - 26);
    const y = WATERLINE_Y + 20 + span * Phaser.Math.Linear(nd0, nd1, Math.random());

    const specimen = rollFishSpecimen(species);
    const fish = new FishEntity(this, species, x, y, specimen, 12);
    this.fishes.push(fish);
    return fish;
  }

  /* ==========================================================================
     MAIN UPDATE LOOP
     ========================================================================== */

  public update(_time: number, deltaMs: number): void {
    const dt = Math.min(0.05, deltaMs / 1000);
    this.timeSec += dt;

    // Smoothly slide angler position when transitioning from Dock → Kayak
    const targetAnglerX = this.effectiveGear.anglerX;
    this.anglerX = Phaser.Math.Linear(this.anglerX, targetAnglerX, Math.min(1, dt * 3.5));
    const bobOffset = this.effectiveGear.isKayak ? Math.sin(this.timeSec * 2.1) * 2.8 : 0;
    this.anglerY = this.effectiveGear.isKayak ? WATERLINE_Y - 12 + bobOffset : 172;

    // Rod bend relaxes smoothly outside FIGHTING
    const targetBend =
      this.phase === 'FIGHTING' ? Phaser.Math.Clamp(this.tension / 100, 0.08, 1.0) : 0;
    this.rodBend = Phaser.Math.Linear(this.rodBend, targetBend, Math.min(1, dt * 10));

    // Update fishing state machine
    this.updateGameplayState(dt);

    // Clear debug graphics before redrawing this frame
    this.spineDebugGraphics.clear();

    // Active lab override applied to live fish if enabled
    const liveLabOverride: FishLabOverride | null =
      this.labSettings.applyToLive && !this.labSettings.previewMode
        ? {
            state: this.labSettings.state,
            waveSpeed: this.labSettings.waveSpeed,
            waveAmp: this.labSettings.waveAmp,
            segments: this.labSettings.segments,
            showSpine: this.labSettings.showSpine,
          }
        : null;

    // Update all ecosystem fish
    const lureReady = this.phase === 'WAITING' && this.inspectingFish === null;
    for (const fish of this.fishes) {
      if (fish === this.hookedFish) {
        continue; // Driven separately by updateFight
      }

      // Apply live override only to matching species (or hooked/inspecting)
      const overrideForFish =
        liveLabOverride &&
        (fish.species.id === this.labSettings.speciesId || fish === this.inspectingFish)
          ? liveLabOverride
          : null;

      fish.update({
        dt,
        waterlineY: WATERLINE_Y,
        getLakebedY: (x) => this.getLakebedY(x),
        worldWidth: WORLD_WIDTH,
        lurePos: this.phase === 'WAITING' || this.phase === 'BITE' ? this.lurePos : null,
        lureAvailable: this.phase === 'WAITING' && fish === this.inspectingFish,
        onNibble: (f) => this.handleFishNibble(f),
        onBite: (f) => this.handleFishBite(f),
        onTailSplash: (x, y, intensity) => this.emitTailParticles(x, y, intensity),
        debugGraphics: this.spineDebugGraphics,
        labOverride: overrideForFish,
      });

      // Chance to attract the closest cruising fish inside reach
      if (lureReady && fish.canInspect()) {
        const distToLure = Math.hypot(fish.x - this.lurePos.x, fish.y - this.lurePos.y);
        const attractRadius = fish.species.zone === 'deep_basin' ? 290 : 220;
        if (distToLure < attractRadius) {
          this.inspectingFish = fish;
          fish.beginInspect();
          this.shopHud.setPrompt(`A ${fish.species.name} is eyeing your lure...`);
        }
      }
    }

    // Update Lab Preview Fish if active
    if (this.labSettings.previewMode && this.previewFish) {
      this.previewFish.update({
        dt,
        waterlineY: WATERLINE_Y,
        getLakebedY: (x) => this.getLakebedY(x),
        worldWidth: WORLD_WIDTH,
        lurePos: null,
        lureAvailable: false,
        onTailSplash: (x, y, intensity) => this.emitTailParticles(x, y, intensity),
        debugGraphics: this.spineDebugGraphics,
        labOverride: {
          state: this.labSettings.state,
          waveSpeed: this.labSettings.waveSpeed,
          waveAmp: this.labSettings.waveAmp,
          segments: this.labSettings.segments,
          showSpine: this.labSettings.showSpine,
        },
      });
    }

    // Render animated scene layers
    this.drawDynamicWater(dt);
    this.drawSwayingFoliage();
    this.drawLabSpotlight();
    this.drawAnglerAndRod();
    this.drawFishingLine();
    this.drawRipples(dt);
  }

  private updateGameplayState(dt: number): void {
    switch (this.phase) {
      case 'CASTING': {
        this.castProgress += dt / this.castDuration;
        const t = Math.min(1, this.castProgress);
        this.bobberX = Phaser.Math.Linear(this.castStart.x, this.castTargetX, t);
        const linearY = Phaser.Math.Linear(this.castStart.y, WATERLINE_Y, t);
        const arc = Math.sin(t * Math.PI) * 115;
        this.bobberY = linearY - arc;
        this.bobberSprite.setPosition(this.bobberX, this.bobberY);

        if (t >= 1) {
          this.phase = 'WAITING';
          this.bobberDip = 6;
          this.soundFx.playSplash(0.85);
          this.addSplashRing(this.bobberX, WATERLINE_Y, 34);
          this.emitSurfaceSplash(this.bobberX, WATERLINE_Y, 8);
          this.shopHud.setPrompt('Waiting for a nibble... (Click / Space to reel back)');
        }
        break;
      }

      case 'WAITING': {
        this.bobberDip = Phaser.Math.Linear(this.bobberDip, 0, Math.min(1, dt * 6));
        const surfaceY = this.getWaveSurfaceY(this.bobberX);
        this.bobberY = surfaceY + this.bobberDip;
        this.bobberSprite.setPosition(this.bobberX, this.bobberY);

        // Hang lure deeper out over the Drop-Off & Deep Basin so Lake Trout & Sturgeon engage easily
        const bedY = this.getLakebedY(this.bobberX);
        const waterDepth = Math.max(80, bedY - WATERLINE_Y);
        const lureDrop = this.bobberX > 880
          ? waterDepth * 0.78
          : this.bobberX > 650
            ? waterDepth * 0.56
            : Math.min(waterDepth * 0.42, 72);
        this.lurePos.x = this.bobberX;
        this.lurePos.y = WATERLINE_Y + lureDrop;
        break;
      }

      case 'BITE': {
        this.biteTimer -= dt;
        const surfaceY = this.getWaveSurfaceY(this.bobberX);
        this.bobberY = surfaceY + 18 + Math.sin(this.timeSec * 28) * 3;
        this.bobberSprite.setPosition(this.bobberX, this.bobberY);

        this.biteText.setVisible(true);
        this.biteText.setPosition(this.bobberX, WATERLINE_Y - 46 + Math.sin(this.timeSec * 14) * 4);
        this.biteText.setScale(1 + Math.sin(this.timeSec * 18) * 0.08);

        if (this.biteTimer <= 0) {
          this.biteText.setVisible(false);
          if (this.inspectingFish) {
            this.inspectingFish.spook();
            this.inspectingFish = null;
          }
          this.phase = 'WAITING';
          this.shopHud.showToast('Missed the bite — wait for the next one!', false, 2000);
          this.shopHud.setPrompt('Waiting for a nibble...');
        }
        break;
      }

      case 'FIGHTING': {
        const fish = this.hookedFish;
        if (!fish) {
          this.phase = 'IDLE';
          break;
        }

        const anglerAnchor = { x: this.anglerX + 44, y: WATERLINE_Y + 34 };
        const gear = this.effectiveGear;

        const labOverrideForHooked: FishLabOverride | null =
          this.labSettings.applyToLive && !this.labSettings.previewMode
            ? {
                state: this.labSettings.state,
                waveSpeed: this.labSettings.waveSpeed,
                waveAmp: this.labSettings.waveAmp,
                segments: this.labSettings.segments,
                showSpine: this.labSettings.showSpine,
              }
            : null;

        const surging = fish.updateFight(
          dt,
          anglerAnchor,
          this.isHoldingAction,
          gear.reelPullSpeed,
          gear.staminaDrainRate,
          WATERLINE_Y,
          (x) => this.getLakebedY(x),
          WORLD_WIDTH,
          (x, y, intensity) => {
            this.emitTailParticles(x, y, intensity);
            this.soundFx.playSurgeSplash();
          },
          labOverrideForHooked,
          this.spineDebugGraphics
        );

        // Tension physics: builds rapidly when reeling during a SURGE
        if (this.isHoldingAction) {
          const surgeMult = surging ? gear.surgeTensionMultiplier * fish.species.physics.surgePullForce : 0.72;
          this.tension += gear.tensionBuildRate * surgeMult * dt;
          this.soundFx.playReelTick(this.tension / 100);
        } else {
          const decayMult = surging ? 0.65 : 1.15;
          this.tension -= gear.tensionDecayRate * decayMult * dt;
        }
        this.tension = Phaser.Math.Clamp(this.tension, 0, 100);

        this.shopHud.updateFightHud(
          true,
          fish.species.name,
          this.tension,
          fish.getStaminaPct(),
          surging,
          fish.isTired(),
          gear
        );

        // Snap check with brief forgiving grace window
        if (this.tension >= 99.5) {
          this.redlineTimer += dt;
          if (this.redlineTimer >= 0.25) {
            this.soundFx.playSnap();
            this.shopHud.showToast('LINE SNAPPED! Release during surges to keep tension safe.', true, 3200);
            this.shopHud.updateFightHud(false, '', 0, 0, false, false, gear);
            fish.spook();
            this.hookedFish = null;
            this.isHoldingAction = false;
            this.tension = 0;
            this.phase = 'IDLE';
            this.shopHud.setPrompt('Click water or press Space to Cast');
            break;
          }
        } else {
          this.redlineTimer = Math.max(0, this.redlineTimer - dt * 2);
        }

        // Land check: drain stamina to 0% OR bring exhausted fish right up to dock/kayak
        const distToAngler = Math.hypot(fish.x - anglerAnchor.x, fish.y - anglerAnchor.y);
        if (fish.stamina <= 0.1 || (distToAngler < 58 && fish.getStaminaPct() < 28)) {
          this.finishLanding(fish);
        }
        break;
      }

      case 'IDLE':
      case 'LANDED':
        this.biteText.setVisible(false);
        break;
    }
  }

  private handleFishNibble(_fish: FishEntity): void {
    this.bobberDip = 9;
    this.addSplashRing(this.bobberX, WATERLINE_Y, 22);
    this.soundFx.playNibble();
  }

  private handleFishBite(fish: FishEntity): void {
    if (this.phase !== 'WAITING') return;
    this.inspectingFish = fish;
    this.phase = 'BITE';
    this.biteTimer = 1.6;
    this.soundFx.playBite();
    this.addSplashRing(this.bobberX, WATERLINE_Y, 42);
    this.emitSurfaceSplash(this.bobberX, WATERLINE_Y, 10);
    this.shopHud.setPrompt('BITE! Click or press Space NOW to set the hook!');
  }

  /* ==========================================================================
     PARTICLES & VISUAL RENDERING
     ========================================================================== */

  private emitTailParticles(x: number, y: number, intensity: number): void {
    this.bubbleEmitter.emitParticleAt(x, y, 2);
    if (y < WATERLINE_Y + 95) {
      this.splashEmitter.emitParticleAt(x, WATERLINE_Y + 2, Math.max(2, Math.round(3 * intensity)));
      this.addSplashRing(x, WATERLINE_Y, 26 * intensity);
    }
  }

  private emitSurfaceSplash(x: number, y: number, count: number): void {
    this.splashEmitter.emitParticleAt(x, y, count);
  }

  private addSplashRing(x: number, y: number, maxR: number): void {
    this.splashRings.push({ x, y, r: 4, maxR, alpha: 0.9 });
  }

  private buildAmbientData(): void {
    for (let i = 0; i < 6; i++) {
      this.clouds.push({
        x: Math.random() * WORLD_WIDTH,
        y: 36 + Math.random() * 88,
        w: 95 + Math.random() * 85,
        h: 22 + Math.random() * 14,
        speed: 6 + Math.random() * 10,
      });
    }
    for (let i = 0; i < 34; i++) {
      this.motes.push({
        x: 200 + Math.random() * (WORLD_WIDTH - 220),
        y: WATERLINE_Y + 24 + Math.random() * 440,
        r: 1.2 + Math.random() * 2.2,
        speedX: (Math.random() - 0.5) * 9,
        speedY: -3 - Math.random() * 6,
        alpha: 0.14 + Math.random() * 0.25,
      });
    }
  }

  private drawStaticBackdrop(): void {
    const g = this.add.graphics().setDepth(0);

    // Warm crisp mountain sky gradient
    const skySteps = 20;
    for (let i = 0; i < skySteps; i++) {
      const t = i / (skySteps - 1);
      const col = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(0x528cb0),
        Phaser.Display.Color.ValueToColor(0xeed7ae),
        skySteps - 1,
        i
      );
      g.fillStyle(Phaser.Display.Color.GetColor(col.r, col.g, col.b), 1);
      g.fillRect(0, (WATERLINE_Y * i) / skySteps, WORLD_WIDTH, WATERLINE_Y / skySteps + 2);
      void t;
    }

    // Golden sun halo
    g.fillStyle(0xfff1c4, 0.24);
    g.fillCircle(990, 108, 92);
    g.fillStyle(0xfff6d9, 0.45);
    g.fillCircle(990, 108, 52);
    g.fillStyle(0xfffbef, 0.92);
    g.fillCircle(990, 108, 30);

    // Far Sierra peaks
    g.fillStyle(0x6d8da1, 1);
    g.beginPath();
    g.moveTo(0, WATERLINE_Y);
    g.lineTo(140, 128);
    g.lineTo(280, 174);
    g.lineTo(440, 102);
    g.lineTo(620, 166);
    g.lineTo(790, 114);
    g.lineTo(950, 164);
    g.lineTo(1120, 120);
    g.lineTo(1280, 170);
    g.lineTo(1280, WATERLINE_Y);
    g.closePath();
    g.fillPath();

    // Snow caps
    g.fillStyle(0xf2efe6, 0.72);
    for (const [px, py, w] of [[440, 102, 58], [790, 114, 52], [1120, 120, 48]]) {
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px - w * 0.6, py + 24);
      g.lineTo(px - w * 0.15, py + 18);
      g.lineTo(px + w * 0.2, py + 27);
      g.lineTo(px + w * 0.6, py + 20);
      g.closePath();
      g.fillPath();
    }

    // Mid pine hills
    g.fillStyle(0x3a5d52, 1);
    g.beginPath();
    g.moveTo(0, WATERLINE_Y);
    for (let x = 0; x <= WORLD_WIDTH; x += 64) {
      const y = 186 + Math.sin(x * 0.008) * 18 + Math.cos(x * 0.022) * 8;
      g.lineTo(x, y);
    }
    g.lineTo(WORLD_WIDTH, WATERLINE_Y);
    g.closePath();
    g.fillPath();

    // Pine tree silhouettes along far shore
    g.fillStyle(0x28453e, 1);
    for (let x = 40; x < WORLD_WIDTH; x += 38) {
      const base = 196 + Math.sin(x * 0.012) * 8;
      const h = 24 + ((x * 17) % 24);
      g.beginPath();
      g.moveTo(x, base - h);
      g.lineTo(x - 10, base + 4);
      g.lineTo(x + 10, base + 4);
      g.closePath();
      g.fillPath();
    }

    // Underwater base depth gradient (shallow teal → deep indigo basin)
    const waterH = WORLD_HEIGHT - WATERLINE_Y;
    const steps = 32;
    for (let i = 0; i < steps; i++) {
      const col = Phaser.Display.Color.Interpolate.ColorWithColor(
        Phaser.Display.Color.ValueToColor(0x348ea3),
        Phaser.Display.Color.ValueToColor(0x0b2538),
        steps - 1,
        i
      );
      g.fillStyle(Phaser.Display.Color.GetColor(col.r, col.g, col.b), 1);
      g.fillRect(0, WATERLINE_Y + (waterH * i) / steps, WORLD_WIDTH, waterH / steps + 2);
    }

    // Left shoreline grassy bank
    const earth = this.add.graphics().setDepth(5);
    earth.fillStyle(0x4a6c40, 1);
    earth.beginPath();
    earth.moveTo(0, 185);
    earth.lineTo(148, 200);
    earth.lineTo(185, 224);
    earth.lineTo(0, 224);
    earth.closePath();
    earth.fillPath();

    // Detailed lakebed cutaway polygon
    earth.fillStyle(0x6b563c, 1);
    earth.beginPath();
    earth.moveTo(0, WORLD_HEIGHT);
    for (let x = 0; x <= WORLD_WIDTH; x += 12) {
      earth.lineTo(x, this.getLakebedY(x));
    }
    earth.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
    earth.closePath();
    earth.fillPath();

    // Darker sub-sediment layer
    earth.fillStyle(0x3c3227, 1);
    earth.beginPath();
    earth.moveTo(0, WORLD_HEIGHT);
    for (let x = 0; x <= WORLD_WIDTH; x += 12) {
      earth.lineTo(x, this.getLakebedY(x) + 18);
    }
    earth.lineTo(WORLD_WIDTH, WORLD_HEIGHT);
    earth.closePath();
    earth.fillPath();

    // Highlighted top sand/gravel lip
    earth.lineStyle(4, 0x8d7655, 0.85);
    earth.beginPath();
    for (let x = 0; x <= WORLD_WIDTH; x += 12) {
      const y = this.getLakebedY(x);
      if (x === 0) earth.moveTo(x, y);
      else earth.lineTo(x, y);
    }
    earth.strokePath();

    // Submerged boulders & sunken basin log for scale & character
    earth.fillStyle(0x4b5759, 1);
    earth.lineStyle(3, 0x1a262c, 0.85);
    for (const [bx, rx, ry] of [[310, 22, 12], [585, 28, 15], [765, 34, 18], [1085, 42, 20]]) {
      const by = this.getLakebedY(bx);
      earth.fillEllipse(bx, by + 2, rx * 2, ry * 2);
      earth.strokeEllipse(bx, by + 2, rx * 2, ry * 2);
    }

    // Sunken basin log
    earth.fillStyle(0x3b2c20, 1);
    earth.fillRoundedRect(960, 646, 118, 18, 8);
    earth.strokeRoundedRect(960, 646, 118, 18, 8);

    // Wooden dock (left shore)
    const dock = this.add.graphics().setDepth(15);
    // Pilings
    dock.fillStyle(0x4c3523, 1);
    dock.lineStyle(2.5, 0x1a1512, 1);
    for (const px of [95, 165, 228]) {
      dock.fillRect(px - 6, 198, 12, 240);
      dock.strokeRect(px - 6, 198, 12, 240);
    }
    // Deck planks
    dock.fillStyle(0x825b3b, 1);
    dock.fillRoundedRect(28, 192, 212, 15, 4);
    dock.strokeRoundedRect(28, 192, 212, 15, 4);
    // Bollard post
    dock.fillStyle(0x69482e, 1);
    dock.fillRect(58, 174, 10, 20);
    dock.strokeRect(58, 174, 10, 20);

    // Subtle zone depth labels along lakebed
    const labelStyle: Phaser.Types.GameObjects.Text.TextStyle = {
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '11px',
      fontStyle: 'bold',
      color: 'rgba(220, 238, 245, 0.56)',
      stroke: '#091824',
      strokeThickness: 3,
    };
    this.add.text(350, 488, 'REEDS • 10 ft', labelStyle).setOrigin(0.5).setDepth(6);
    this.add.text(565, 535, 'MID SHELF • 20 ft', labelStyle).setOrigin(0.5).setDepth(6);
    this.add.text(790, 622, 'DROP-OFF • 35 ft', labelStyle).setOrigin(0.5).setDepth(6);
    this.add.text(1095, 678, 'DEEP BASIN • 60 ft', labelStyle).setOrigin(0.5).setDepth(6);
  }

  private drawDynamicWater(dt: number): void {
    const g = this.waterGraphics;
    g.clear();

    // Gently drifting clouds
    g.fillStyle(0xfff7e8, 0.42);
    for (const c of this.clouds) {
      c.x += c.speed * dt;
      if (c.x - c.w > WORLD_WIDTH) c.x = -c.w;
      g.fillEllipse(c.x, c.y, c.w, c.h);
      g.fillEllipse(c.x - c.w * 0.24, c.y + 4, c.w * 0.55, c.h * 0.72);
      g.fillEllipse(c.x + c.w * 0.26, c.y + 3, c.w * 0.52, c.h * 0.68);
    }

    // Diagonal sunlit god-rays underwater
    for (let i = 0; i < 6; i++) {
      const sway = Math.sin(this.timeSec * 0.45 + i * 1.1) * 26;
      const topX = 270 + i * 175 + sway;
      const alpha = 0.045 + Math.sin(this.timeSec * 0.8 + i) * 0.018;
      g.fillStyle(0xdcf6ff, alpha);
      g.beginPath();
      g.moveTo(topX, WATERLINE_Y);
      g.lineTo(topX + 68, WATERLINE_Y);
      g.lineTo(topX - 90, WORLD_HEIGHT);
      g.lineTo(topX - 180, WORLD_HEIGHT);
      g.closePath();
      g.fillPath();
    }

    // Floating underwater motes
    for (const m of this.motes) {
      m.x += m.speedX * dt;
      m.y += m.speedY * dt;
      if (m.y < WATERLINE_Y + 12) {
        m.y = this.getLakebedY(m.x) - 18;
      }
      if (m.x < 210) m.x = WORLD_WIDTH - 20;
      if (m.x > WORLD_WIDTH - 10) m.x = 220;
      g.fillStyle(0xdaf4ff, m.alpha);
      g.fillCircle(m.x, m.y, m.r);
    }

    // Animated shore reach marker line (only when still on dock)
    if (!this.effectiveGear.isKayak) {
      const rx = this.effectiveGear.maxCastX;
      g.lineStyle(2, 0xf2cb77, 0.34);
      for (let y = WATERLINE_Y + 4; y < this.getLakebedY(rx); y += 16) {
        g.lineBetween(rx, y, rx, y + 8);
      }
    }

    // Crisp translucent surface highlight ripple
    g.lineStyle(4, 0xcff5ff, 0.65);
    g.beginPath();
    for (let x = 180; x <= WORLD_WIDTH; x += 16) {
      const y = this.getWaveSurfaceY(x);
      if (x === 180) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokePath();

    g.lineStyle(2, 0xffffff, 0.85);
    g.beginPath();
    for (let x = 180; x <= WORLD_WIDTH; x += 16) {
      const y = this.getWaveSurfaceY(x) - 1.5;
      if (x === 180) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.strokePath();
  }

  private drawSwayingFoliage(): void {
    const g = this.foliageGraphics;
    g.clear();

    // Shallow reeds swaying lazily in current
    for (let i = 0; i < 16; i++) {
      const rx = 248 + i * 14 + ((i * 7) % 6);
      const baseY = this.getLakebedY(rx) + 4;
      const h = 165 + ((i * 29) % 105);
      const sway = Math.sin(this.timeSec * 1.45 + i * 0.65) * 14;

      g.lineStyle(4, i % 2 === 0 ? 0x3b6e44 : 0x4f8452, 0.92);
      g.beginPath();
      g.moveTo(rx, baseY);
      g.lineTo(rx + sway * 0.45, baseY - h * 0.52);
      g.lineTo(rx + sway, baseY - h);
      g.strokePath();

      // Cattail head on a few reeds peeking near surface
      if (i % 4 === 1) {
        g.fillStyle(0x5d3d26, 1);
        g.fillEllipse(rx + sway, baseY - h + 10, 7, 18);
      }
    }

    // Surface lily pads
    for (const [lx, lw] of [[282, 42], [336, 36], [398, 48], [448, 34]]) {
      const ly = this.getWaveSurfaceY(lx);
      g.fillStyle(0x4c8a4c, 1);
      g.lineStyle(2, 0x1b3322, 0.9);
      g.fillEllipse(lx, ly + 1, lw, 9);
      g.strokeEllipse(lx, ly + 1, lw, 9);
    }
  }

  private drawLabSpotlight(): void {
    const g = this.labOverlayGraphics;
    g.clear();
    if (!this.labSettings.previewMode) return;

    // Subtle dark stage backing so the Rope fish silhouette & spine math pop
    g.fillStyle(0x06131d, 0.52);
    g.fillRect(0, WATERLINE_Y, WORLD_WIDTH, WORLD_HEIGHT - WATERLINE_Y);

    // Subtle illuminated ring around the spotlight specimen
    g.fillStyle(0x6bd5e8, 0.08);
    g.fillEllipse(620, 405, 440, 175);
    g.lineStyle(1.5, 0xf2cb77, 0.35);
    g.strokeEllipse(620, 405, 440, 175);
  }

  private drawAnglerAndRod(): void {
    const g = this.actorGraphics;
    g.clear();

    const ax = this.anglerX;
    const ay = this.anglerY;

    // Draw Kayak hull when unlocked
    if (this.effectiveGear.isKayak) {
      g.fillStyle(0xd96630, 1);
      g.lineStyle(3, 0x16202a, 1);
      const hullLeft = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(ax - 62, ay + 10),
        new Phaser.Math.Vector2(ax - 50, ay + 24),
        new Phaser.Math.Vector2(ax, ay + 25)
      ).getPoints(10);
      const hullRight = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(ax, ay + 25),
        new Phaser.Math.Vector2(ax + 50, ay + 24),
        new Phaser.Math.Vector2(ax + 68, ay + 7)
      ).getPoints(10);
      g.beginPath();
      g.moveTo(hullLeft[0].x, hullLeft[0].y);
      for (let i = 1; i < hullLeft.length; i++) g.lineTo(hullLeft[i].x, hullLeft[i].y);
      for (let i = 1; i < hullRight.length; i++) g.lineTo(hullRight[i].x, hullRight[i].y);
      g.lineTo(ax + 52, ay + 2);
      g.lineTo(ax - 46, ay + 2);
      g.closePath();
      g.fillPath();
      g.strokePath();

      // Stripe accent
      g.fillStyle(0xf5c85c, 1);
      g.fillRect(ax - 38, ay + 9, 78, 5);
    }

    // Crisp cel-shaded Angler silhouette
    const ink = 0x15202b;
    // Jacket/torso
    g.fillStyle(0xc84f3c, 1);
    g.lineStyle(2.8, ink, 1);
    g.fillRoundedRect(ax - 12, ay - 22, 24, 28, 6);
    g.strokeRoundedRect(ax - 12, ay - 22, 24, 28, 6);

    // Legs (only standing on dock)
    if (!this.effectiveGear.isKayak) {
      g.fillStyle(0x2e4559, 1);
      g.fillRect(ax - 10, ay + 5, 8, 17);
      g.strokeRect(ax - 10, ay + 5, 8, 17);
      g.fillRect(ax + 2, ay + 5, 8, 17);
      g.strokeRect(ax + 2, ay + 5, 8, 17);
    }

    // Head
    g.fillStyle(0xf0c9a3, 1);
    g.fillCircle(ax, ay - 31, 9.5);
    g.strokeCircle(ax, ay - 31, 9.5);

    // Western sun hat
    g.fillStyle(0x8c6844, 1);
    g.fillEllipse(ax, ay - 38, 30, 7);
    g.strokeEllipse(ax, ay - 38, 30, 7);
    g.fillRoundedRect(ax - 9, ay - 47, 18, 10, 4);
    g.strokeRoundedRect(ax - 9, ay - 47, 18, 10, 4);

    // Fishing rod (bends smoothly with line tension!)
    const buttX = ax + 8;
    const buttY = ay - 10;
    const tipBaseX = ax + 68;
    const tipBaseY = ay - 62;
    const bendPull = this.rodBend * 48;
    const ctrlX = (buttX + tipBaseX) * 0.5 + 14;
    const ctrlY = (buttY + tipBaseY) * 0.5 - 12;

    this.rodTip.x = tipBaseX + this.rodBend * 14;
    this.rodTip.y = tipBaseY + bendPull;

    const rodColor = this.ownedGear.has('spinning_reel') ? 0x323b44 : 0x8f6b3e;
    g.lineStyle(4.2, rodColor, 1);
    const curve = new Phaser.Curves.QuadraticBezier(
      new Phaser.Math.Vector2(buttX, buttY),
      new Phaser.Math.Vector2(ctrlX, ctrlY),
      new Phaser.Math.Vector2(this.rodTip.x, this.rodTip.y)
    );
    const pts = curve.getPoints(16);
    g.beginPath();
    pts.forEach((p, idx) => (idx === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
    g.strokePath();

    // Small spinning reel detail when unlocked
    if (this.ownedGear.has('spinning_reel')) {
      g.fillStyle(0xd9e1e6, 1);
      g.fillCircle(buttX + 12, buttY - 6, 4.5);
      g.strokeCircle(buttX + 12, buttY - 6, 4.5);
    }
  }

  private drawFishingLine(): void {
    const g = this.lineGraphics;
    g.clear();

    if (this.phase === 'FIGHTING' && this.hookedFish) {
      // Connects rod tip directly to the hooked fish's MOUTH anchor!
      const mouth = this.hookedFish.getMouthWorldPosition();
      const tNorm = this.tension / 100;
      const sag = (1 - tNorm) * 48;
      const vibe = tNorm > 0.72 ? Math.sin(this.timeSec * 65) * 3.5 * tNorm : 0;

      const midX = (this.rodTip.x + mouth.x) * 0.5;
      const midY = (this.rodTip.y + mouth.y) * 0.5 + sag + vibe;

      const lineColor =
        this.tension >= this.effectiveGear.warnThreshold
          ? 0xff7066
          : this.tension >= this.effectiveGear.safeThreshold
            ? 0xffd166
            : 0xf4fbff;

      g.lineStyle(2.2, lineColor, 0.92);
      const curve = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(this.rodTip.x, this.rodTip.y),
        new Phaser.Math.Vector2(midX, midY),
        new Phaser.Math.Vector2(mouth.x, mouth.y)
      );
      const pts = curve.getPoints(20);
      g.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
      g.strokePath();
      return;
    }

    if (this.labSettings.previewMode && this.previewFish && this.labSettings.state === 'HOOKED_SURGE') {
      // Show a crisp simulated tether straight to the preview fish's mouth point
      const mouth = this.previewFish.getMouthWorldPosition();
      g.lineStyle(2.2, 0xffd166, 0.85);
      g.lineBetween(mouth.x + 190, mouth.y - 110, mouth.x, mouth.y);
      g.fillStyle(0xff4d4d, 1);
      g.fillCircle(mouth.x, mouth.y, 4);
      return;
    }

    if (this.phase === 'CASTING' || this.phase === 'WAITING' || this.phase === 'BITE') {
      // Rod tip → Bobber
      const midX = (this.rodTip.x + this.bobberX) * 0.5;
      const midY = Math.max(this.rodTip.y, this.bobberY) + 18;
      g.lineStyle(1.7, 0xeef9ff, 0.78);
      const curve = new Phaser.Curves.QuadraticBezier(
        new Phaser.Math.Vector2(this.rodTip.x, this.rodTip.y),
        new Phaser.Math.Vector2(midX, midY),
        new Phaser.Math.Vector2(this.bobberX, this.bobberY - 4)
      );
      const pts = curve.getPoints(16);
      g.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
      g.strokePath();

      // Submerged leader line → shiny hook lure
      if (this.phase === 'WAITING' || this.phase === 'BITE') {
        g.lineStyle(1.4, 0xd8f3ff, 0.55);
        g.lineBetween(this.bobberX, this.bobberY + 8, this.lurePos.x, this.lurePos.y);
        g.fillStyle(0xffdf78, 1);
        g.lineStyle(1.8, 0x16222c, 1);
        g.fillCircle(this.lurePos.x, this.lurePos.y, 4.2);
        g.strokeCircle(this.lurePos.x, this.lurePos.y, 4.2);
      }
    }
  }

  private drawRipples(dt: number): void {
    const g = this.rippleGraphics;
    g.clear();

    for (let i = this.splashRings.length - 1; i >= 0; i--) {
      const r = this.splashRings[i];
      r.r += 48 * dt;
      r.alpha -= 1.25 * dt;
      if (r.alpha <= 0 || r.r >= r.maxR) {
        this.splashRings.splice(i, 1);
        continue;
      }
      g.lineStyle(2.2, 0xffffff, r.alpha);
      g.strokeEllipse(r.x, r.y, r.r * 2.2, Math.max(4, r.r * 0.42));
    }
  }
}
