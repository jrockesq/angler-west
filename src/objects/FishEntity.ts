import Phaser from 'phaser';
import {
  getFishSwimTextureKey,
  getFishTurnTextureKey,
} from '../art/fishTextures';
import {
  type FishBehaviorState,
  type FishSpeciesConfig,
  type TurnMode,
} from '../data/fishData';

export interface FishLabOverride {
  state?: FishBehaviorState;
  waveSpeed?: number;
  waveAmp?: number;
  segments?: number;
  showSpine?: boolean;
}

export interface FishUpdateContext {
  dt: number;
  waterlineY: number;
  getLakebedY: (x: number) => number;
  worldWidth: number;
  lurePos: { x: number; y: number } | null;
  lureAvailable: boolean;
  onNibble?: (fish: FishEntity) => void;
  onBite?: (fish: FishEntity) => void;
  onTailSplash?: (x: number, y: number, intensity: number) => void;
  debugGraphics?: Phaser.GameObjects.Graphics | null;
  labOverride?: FishLabOverride | null;
}

interface Vec2 {
  x: number;
  y: number;
}

const MAX_PITCH_FREE = (22 * Math.PI) / 180; // CRUISE / INSPECT
const MAX_PITCH_FIGHT = (40 * Math.PI) / 180; // HOOKED_SURGE / TIRED / fighting
const FACING_DEADZONE = 15; // px/s (signal units) before a fish is allowed to flip facing

/** Total duration of a SMOOTH_SQUASH / TURN_FRAME turn (seconds). */
const TURN_DURATION = 0.22;
/** The 3/4 turn sprite is shown for the middle ~130ms of the 220ms turn. */
const TURN_FRAME_DURATION = 0.13;
const TURN_FRAME_START = (TURN_DURATION - TURN_FRAME_DURATION) / 2 / TURN_DURATION;
const TURN_FRAME_END = 1 - TURN_FRAME_START;
/** Peak forward drift speed (px/s) while pivoting, so the fish moves through the turn. */
const TURN_DRIFT_SPEED = 62;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

/**
 * Core "paste-image-on-a-spine" Phaser.GameObjects.Rope fish controller.
 *
 * Texture orientation contract:
 *  - Right-facing side profile, zero trimming, snout near right edge (u = 1), tail at left (u = 0).
 *  - Local (0, 0) is anchored at the SNOUT/MOUTH so rotation and fishing-line tether
 *    always pivot directly around the fish's mouth point.
 */
export class FishEntity {
  /** Global turn style used by every fish (driven by the Physics Lab A/B tester). */
  public static turnMode: TurnMode = 'TURN_FRAME';

  public readonly uid: string;
  public species: FishSpeciesConfig;
  public rope: Phaser.GameObjects.Rope;

  public x: number;
  public y: number;
  /** Horizontal facing: 1 = snout points right, -1 = snout points left. */
  public facing: 1 | -1 = 1;
  /** Pitch relative to horizontal (rad). Positive = nose down. Always clamped. */
  public pitch = 0;

  public get facingLeft(): boolean {
    return this.facing < 0;
  }

  public weightLbs: number;
  public lengthIn: number;
  public worldLengthPx: number;
  public value: number;
  public sizeRatio: number;

  public state: FishBehaviorState = 'CRUISE';
  public stamina: number;
  public maxStamina: number;

  private texWidth = 512;
  private texHeight = 220;
  private baseScale = 0.22;
  private segmentCount: number;
  private localPoints: Vec2[] = [];
  private wavePhase = 0;

  // Cruise patrol state
  private targetX: number;
  private targetY: number;
  private patrolTimer = 0;
  private currentSpeed = 0;
  private vx = 0;
  private vy = 0;
  /** Smoothed horizontal mirror factor (+1 right ... -1 left) used for the turn tween. */
  private turnScale = 1;
  // Turn tween state (SMOOTH_SQUASH / TURN_FRAME)
  private turnActive = false;
  private turnT = 0;
  private turnFrom: 1 | -1 = 1;
  private turnBend = 0;
  private facingLock = 0;
  private scene: Phaser.Scene;
  private turnImage: Phaser.GameObjects.Image | null = null;
  private turnBadge: Phaser.GameObjects.Text | null = null;
  private externalVisible = true;
  private externalAlpha = 1;
  private ropeDepth = 12;
  /** Cached tail offset from the mouth (world px) for floor/surface clearance. */
  private tailDx = 0;
  private tailDy = 0;

  // Inspect / Nibble state
  private nibbleCount = 0;
  private maxNibbles = 2;
  private nibbleTimer = 0.8;
  private dartOffset = 0;
  private dartVel = 0;
  private spookCooldown = 0;

  // Fight / Surge state
  private surgeTimer = 0;
  private surgeCooldown = 1.6;
  private headshakePhase = 0;
  private splashTimer = 0;

  // Lab preview lock
  public isPreviewFish = false;

  constructor(
    scene: Phaser.Scene,
    species: FishSpeciesConfig,
    x: number,
    y: number,
    specimen: {
      weightLbs: number;
      lengthIn: number;
      worldLength: number;
      value: number;
      sizeRatio: number;
    },
    depth = 12
  ) {
    this.uid = `${species.id}_${Math.random().toString(36).slice(2, 9)}`;
    this.scene = scene;
    this.ropeDepth = depth;
    this.species = species;
    this.x = x;
    this.y = y;
    this.facing = Math.random() < 0.5 ? 1 : -1;
    this.turnScale = this.facing;

    this.weightLbs = specimen.weightLbs;
    this.lengthIn = specimen.lengthIn;
    this.worldLengthPx = specimen.worldLength;
    this.value = specimen.value;
    this.sizeRatio = specimen.sizeRatio;

    this.maxStamina = species.maxStamina * (0.85 + specimen.sizeRatio * 0.45);
    this.stamina = this.maxStamina;
    this.segmentCount = species.physics.segments;
    this.wavePhase = Math.random() * Math.PI * 2;
    this.targetX = x;
    this.targetY = y;

    const texKey = getFishSwimTextureKey(species.id);
    const frame = scene.textures.getFrame(texKey);
    this.texWidth = Math.max(64, frame ? frame.width : 512);
    this.texHeight = Math.max(32, frame ? frame.height : 220);
    this.baseScale = this.worldLengthPx / this.texWidth;

    this.initLocalPoints(this.segmentCount);
    this.rope = scene.add.rope(x, y, texKey, undefined, this.localPoints, true);
    this.rope.setDepth(depth);
    this.rope.setScale(this.baseScale * this.turnScale, this.baseScale);
    this.rope.setRotation(0);
    this.updateSpineWave(0.016, species.physics.cruiseWaveSpeed, species.physics.cruiseWaveAmp);
    this.cacheTailOffset();
  }

  public swapSpecies(scene: Phaser.Scene, species: FishSpeciesConfig, worldLength: number): void {
    this.species = species;
    this.worldLengthPx = worldLength;
    this.maxStamina = species.maxStamina;
    this.stamina = this.maxStamina;

    const texKey = getFishSwimTextureKey(species.id);
    this.rope.setTexture(texKey);
    const frame = scene.textures.getFrame(texKey);
    this.texWidth = Math.max(64, frame ? frame.width : 512);
    this.texHeight = Math.max(32, frame ? frame.height : 220);
    this.baseScale = this.worldLengthPx / this.texWidth;
    this.rope.setScale(this.baseScale, this.baseScale);
    this.setSegmentCount(species.physics.segments);
  }

  public setSegmentCount(count: number): void {
    const clamped = clamp(Math.round(count), 8, 32);
    if (clamped === this.segmentCount && this.localPoints.length === clamped) {
      return;
    }
    this.segmentCount = clamped;
    this.initLocalPoints(clamped);
    this.rope.setPoints(this.localPoints);
    this.rope.setDirty();
  }

  private initLocalPoints(count: number): void {
    const ds = this.texWidth / (count - 1);
    const pts: Vec2[] = new Array(count);
    for (let i = 0; i < count; i++) {
      // points[0] = tail (-texWidth, 0), points[count - 1] = snout (0, 0)
      pts[i] = { x: -(count - 1 - i) * ds, y: 0 };
    }
    this.localPoints = pts;
  }

  public setVisible(visible: boolean): void {
    this.externalVisible = visible;
    this.rope.setVisible(visible && !this.turnFrameShowing);
    if (!visible) {
      this.turnImage?.setVisible(false);
      this.turnBadge?.setVisible(false);
    }
  }

  public setAlpha(alpha: number): void {
    this.externalAlpha = alpha;
    this.rope.setAlpha(alpha);
    this.turnImage?.setAlpha(alpha);
  }

  /**
   * Forces an on-demand turn so the active Turn Style can be inspected in the Lab.
   * Free-swimming fish also get their velocity reversed so they keep going the new way.
   */
  public forceTurn(): void {
    const to: 1 | -1 = this.facing > 0 ? -1 : 1;
    this.beginTurn(to);
    this.facingLock = 1.1;
    if (!this.isPreviewFish && this.state === 'CRUISE') {
      this.vx = to * Math.max(Math.abs(this.vx), this.species.physics.cruiseSpeed * 0.6);
      this.targetX = clamp(this.x + to * 180, 240, 1250);
      this.patrolTimer = 3;
    }
  }

  private turnFrameShowing = false;

  private hasTurnTexture(): boolean {
    const key = getFishTurnTextureKey(this.species.id);
    if (!this.scene.textures.exists(key)) return false;
    const src = this.scene.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    return !!src && ((src as HTMLImageElement).naturalWidth ?? src.width ?? 0) > 2;
  }

  private beginTurn(to: 1 | -1): void {
    if (to === this.facing) return;
    const from = this.facing;
    this.facing = to;

    if (FishEntity.turnMode === 'INSTANT') {
      this.turnActive = false;
      this.turnScale = to;
      return;
    }

    if (this.turnActive && this.turnFrom === to) {
      // Reversal mid-turn: play the tween backwards from the current visual state
      this.turnT = Math.max(0, TURN_DURATION - this.turnT);
    } else {
      this.turnT = 0;
    }
    this.turnFrom = from;
    this.turnActive = true;
  }

  /** Advances the turn tween and returns tween progress (0..1), or -1 when idle. */
  private advanceTurn(dt: number): number {
    if (FishEntity.turnMode === 'INSTANT' && this.turnActive) {
      // Mode switched mid-turn: finish immediately
      this.turnActive = false;
    }
    if (!this.turnActive) {
      this.turnScale = this.facing;
      this.turnBend = 0;
      return -1;
    }

    this.turnT += dt;
    const u = Math.min(1, this.turnT / TURN_DURATION);
    const eased = u * u * (3 - 2 * u);
    // +1 -> 0.18 -> 0 -> -0.18 -> -1 (cosine ease through the foreshortened middle)
    this.turnScale = this.turnFrom * Math.cos(Math.PI * eased);

    // Brief tail sweep bend + small forward drift into the new facing
    const pulse = Math.sin(Math.PI * u);
    this.turnBend = this.turnFrom * pulse * Math.min(10, this.worldLengthPx * 0.06);
    this.x += this.facing * TURN_DRIFT_SPEED * pulse * dt;

    if (u >= 1) {
      this.turnActive = false;
      this.turnScale = this.facing;
      this.turnBend = 0;
      return -1;
    }
    return u;
  }

  /** Shows / hides the optional 3/4 turn sprite (or a Lab placeholder badge) for the middle of a turn. */
  private updateTurnFrame(u: number, rotSign: number): void {
    const inWindow =
      FishEntity.turnMode === 'TURN_FRAME' && u >= TURN_FRAME_START && u <= TURN_FRAME_END;
    const hasTex = inWindow && this.hasTurnTexture();
    this.turnFrameShowing = hasTex;

    this.rope.setVisible(this.externalVisible && !hasTex);

    if (hasTex) {
      const key = getFishTurnTextureKey(this.species.id);
      if (!this.turnImage) {
        this.turnImage = this.scene.add.image(this.x, this.y, key);
        this.turnImage.setDepth(this.ropeDepth);
      }
      if (this.turnImage.texture.key !== key) this.turnImage.setTexture(key);
      const frame = this.turnImage.frame;
      // Fit the 3/4 turn sprite uniformly inside a foreshortened box proportional to the active Rope bounds
      const swimWorldW = this.worldLengthPx;
      const swimWorldH = this.texHeight * this.baseScale;
      const maxW = swimWorldW * 0.78;
      const maxH = swimWorldH * 1.32;
      const s = Math.min(maxW / Math.max(1, frame.width), maxH / Math.max(1, frame.height));

      // Align center pivot with the Rope body's current center during the 130ms mid-turn swap
      const rot = rotSign * this.pitch;
      const centerOffset = -this.turnScale * (this.worldLengthPx * 0.5);
      const cx = this.x + centerOffset * Math.cos(rot);
      const cy = this.y + centerOffset * Math.sin(rot);

      const toRight = this.facing > 0;
      this.turnImage.setFlipX(!toRight);
      this.turnImage.setOrigin(0.5, 0.5);
      this.turnImage.setPosition(cx, cy);
      this.turnImage.setScale(s, s);
      this.turnImage.setRotation(rot);
      this.turnImage.setAlpha(this.externalAlpha);
      this.turnImage.setVisible(this.externalVisible);
    } else {
      this.turnImage?.setVisible(false);
    }

    // Placeholder badge so the swap timing is still visible in Lab Preview without art
    const showBadge = inWindow && !hasTex && this.isPreviewFish && this.externalVisible;
    if (showBadge && !this.turnBadge) {
      this.turnBadge = this.scene.add
        .text(0, 0, '3/4 TURN FRAME', {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: '12px',
          fontStyle: 'bold',
          color: '#14202b',
          backgroundColor: '#f2cb77',
          padding: { x: 6, y: 3 },
        })
        .setOrigin(0.5, 1)
        .setDepth(40);
    }
    if (this.turnBadge) {
      this.turnBadge.setVisible(showBadge);
      if (showBadge) this.turnBadge.setPosition(this.x - this.facing * this.worldLengthPx * 0.4, this.y - 46);
    }
  }

  public getStaminaPct(): number {
    return clamp((this.stamina / this.maxStamina) * 100, 0, 100);
  }

  public isSurging(): boolean {
    return this.state === 'HOOKED_SURGE';
  }

  public isTired(): boolean {
    return this.state === 'TIRED' || this.getStaminaPct() < 26;
  }

  /** World coordinates of the fish's mouth anchor (local 0, 0). */
  public getMouthWorldPosition(): Vec2 {
    return { x: this.rope.x, y: this.rope.y };
  }

  /** World coordinates of the fish's whipping tail tip (local points[0]). */
  public getTailWorldPosition(): Vec2 {
    const tail = this.localPoints[0];
    const cos = Math.cos(this.rope.rotation);
    const sin = Math.sin(this.rope.rotation);
    const lx = tail.x * this.rope.scaleX;
    const ly = tail.y * this.rope.scaleY;
    return {
      x: this.rope.x + lx * cos - ly * sin,
      y: this.rope.y + lx * sin + ly * cos,
    };
  }

  public canInspect(): boolean {
    return this.state === 'CRUISE' && this.spookCooldown <= 0 && !this.isPreviewFish;
  }

  public beginInspect(): void {
    this.state = 'INSPECT';
    this.nibbleCount = 0;
    this.maxNibbles = 1 + Math.floor(Math.random() * 3); // 1–3 nibbles before bite
    this.nibbleTimer = 0.65 + Math.random() * 0.45;
    this.dartOffset = 0;
    this.dartVel = 0;
  }

  public triggerDartNibble(): void {
    this.dartOffset = 22;
    this.dartVel = -110;
  }

  public spook(): void {
    this.state = 'CRUISE';
    this.spookCooldown = 5.5;
    this.patrolTimer = 0;
  }

  public beginFight(): void {
    this.stamina = this.maxStamina;
    this.state = 'HOOKED_SURGE';
    this.surgeTimer = this.randomRange(this.species.surgeDurationRange) * 0.78;
    this.surgeCooldown = this.randomRange(this.species.surgeCooldownRange);
    this.headshakePhase = 0;
  }

  /**
   * Drives a hooked fish during LakeScene's FIGHTING state.
   * Returns whether a surge is active this frame.
   */
  public updateFight(
    dt: number,
    anglerAnchor: Vec2,
    isReeling: boolean,
    gearPullSpeed: number,
    gearStaminaDrain: number,
    waterlineY: number,
    getLakebedY: (x: number) => number,
    worldWidth: number,
    onTailSplash: (x: number, y: number, intensity: number) => void,
    labOverride?: FishLabOverride | null,
    debugGraphics?: Phaser.GameObjects.Graphics | null
  ): boolean {
    const p = this.species.physics;
    const staminaRatio = this.stamina / this.maxStamina;

    if (labOverride?.segments !== undefined) {
      this.setSegmentCount(labOverride.segments);
    }

    // Drain stamina while reeling (bonus drain during non-surge windows)
    if (isReeling) {
      const mult = this.state === 'HOOKED_SURGE' ? 0.55 : 1.0;
      this.stamina = Math.max(0, this.stamina - gearStaminaDrain * mult * dt);
    } else if (this.state === 'HOOKED_SURGE') {
      // Fish spends a little energy thrashing even when line is slack
      this.stamina = Math.max(0, this.stamina - 4.2 * dt);
    }

    // Surge / rest cycle (overridable from Physics Lab)
    if (labOverride?.state) {
      this.state = labOverride.state;
    } else if (this.stamina <= 0.1) {
      this.state = 'TIRED';
    } else if (this.state === 'HOOKED_SURGE') {
      this.surgeTimer -= dt;
      if (this.surgeTimer <= 0) {
        this.state = staminaRatio < 0.28 ? 'TIRED' : 'CRUISE';
        this.surgeCooldown =
          this.randomRange(this.species.surgeCooldownRange) * (1.25 - staminaRatio * 0.45);
      }
    } else {
      this.surgeCooldown -= dt;
      if (this.surgeCooldown <= 0 && staminaRatio > 0.12) {
        this.state = 'HOOKED_SURGE';
        this.surgeTimer =
          this.randomRange(this.species.surgeDurationRange) * (0.55 + staminaRatio * 0.55);
      } else {
        this.state = staminaRatio < 0.28 ? 'TIRED' : 'CRUISE';
      }
    }

    const dxToAngler = anglerAnchor.x - this.x;
    const dyToAngler = anglerAnchor.y - this.y;
    const dist = Math.max(1, Math.hypot(dxToAngler, dyToAngler));
    const nx = dxToAngler / dist;
    const ny = dyToAngler / dist;

    let desiredHeading = Math.atan2(dyToAngler, dxToAngler);
    let waveSpeed = lerp(p.tiredWaveSpeed, p.cruiseWaveSpeed + 1.5, staminaRatio);
    let waveAmp = lerp(p.tiredWaveAmp, p.cruiseWaveAmp + 0.8, staminaRatio);

    if (this.state === 'HOOKED_SURGE') {
      this.headshakePhase += dt * 15;
      waveSpeed = p.surgeWaveSpeed;
      waveAmp = p.surgeWaveAmp;

      // Species-specific fighting geometry
      let pullDirX = -nx;
      let pullDirY = -ny;
      if (this.species.fightStyle === 'deep_dive') {
        pullDirY = Math.max(pullDirY, 0.72);
        pullDirX = Math.max(pullDirX, 0.35);
      } else if (this.species.fightStyle === 'long_run') {
        pullDirX = 0.94;
        pullDirY = 0.24;
      } else if (this.species.fightStyle === 'headshake') {
        const shake = Math.sin(this.headshakePhase) * 0.48;
        pullDirX = Math.max(0.25, pullDirX);
        pullDirY = Math.sin(this.headshakePhase * 0.7) * 0.35 - 0.1;
        desiredHeading = Math.atan2(pullDirY, pullDirX) + shake;
      }

      const len = Math.max(0.01, Math.hypot(pullDirX, pullDirY));
      pullDirX /= len;
      pullDirY /= len;

      if (this.species.fightStyle !== 'headshake') {
        desiredHeading = Math.atan2(pullDirY, pullDirX);
      }

      // Tug-of-war displacement
      const fishPull = p.surgeSpeed * (0.48 + staminaRatio * 0.52) * p.surgePullForce;
      const reelCancel = isReeling ? gearPullSpeed * 0.6 : 0;
      this.x += pullDirX * (fishPull - reelCancel * 0.45) * dt;
      this.y += pullDirY * (fishPull * 0.65) * dt;

      if (isReeling) {
        this.x += nx * (reelCancel * 0.25) * dt;
        this.y += ny * (reelCancel * 0.22) * dt;
      }

      // White splash & bubble burst from the whipping tail
      this.splashTimer -= dt;
      if (this.splashTimer <= 0) {
        this.splashTimer = 0.055;
        const tail = this.getTailWorldPosition();
        onTailSplash(tail.x, tail.y, 1.0);
      }
    } else {
      // Between surges or tired: angler makes steady progress reeling fish in
      if (isReeling) {
        const tiredBoost = this.state === 'TIRED' ? 1.32 : 1.0;
        this.x += nx * gearPullSpeed * tiredBoost * dt;
        this.y += ny * gearPullSpeed * tiredBoost * dt;
        waveSpeed += 1.0;
      } else {
        // Gentle idle drift
        this.y += Math.sin(this.wavePhase * 0.4) * 14 * dt;
      }

      if (this.state === 'TIRED') {
        waveSpeed = p.tiredWaveSpeed;
        waveAmp = p.tiredWaveAmp;
        // Tired fish wobbles gently head-up toward angler
        desiredHeading = Math.atan2(dyToAngler, dxToAngler) + Math.sin(this.wavePhase * 0.6) * 0.14;
      }
    }

    // Clamp cleanly inside water volume (strict surface / lakebed bounds, tail-aware)
    this.x = clamp(this.x, Math.min(anglerAnchor.x + 18, worldWidth - 40), worldWidth - 28);
    this.constrainToWater(waterlineY, getLakebedY);

    // Apply lab wave overrides if active
    if (labOverride?.waveSpeed !== undefined) waveSpeed = labOverride.waveSpeed;
    if (labOverride?.waveAmp !== undefined) waveAmp = labOverride.waveAmp;

    // Facing + pitch from the desired heading vector: never rotate through vertical.
    const hx = Math.cos(desiredHeading);
    const hy = Math.sin(desiredHeading);
    const hookedPitch = Math.atan2(hy, Math.max(Math.abs(hx), 0.05));
    this.updateOrientationAndRope(
      dt,
      waveSpeed,
      waveAmp,
      hx * 100,
      hookedPitch,
      MAX_PITCH_FIGHT,
      debugGraphics,
      labOverride?.showSpine
    );

    return this.state === 'HOOKED_SURGE';
  }

  /** Updates free-swimming, inspecting, or lab-preview fish. */
  public update(ctx: FishUpdateContext): void {
    const p = this.species.physics;
    const lab = ctx.labOverride;

    if (this.spookCooldown > 0) {
      this.spookCooldown = Math.max(0, this.spookCooldown - ctx.dt);
    }

    if (lab?.segments !== undefined) {
      this.setSegmentCount(lab.segments);
    }

    if (this.isPreviewFish) {
      this.updatePreview(ctx, lab ?? null);
      return;
    }

    if (lab?.state) {
      this.state = lab.state;
    }

    let waveSpeed = p.cruiseWaveSpeed;
    let waveAmp = p.cruiseWaveAmp;

    // Orientation inputs (facing signal in px/s-ish units, desired pitch in rad)
    let facingSignal = this.vx;
    let targetPitch = 0;
    const startX = this.x;
    const startY = this.y;

    switch (this.state) {
      case 'CRUISE': {
        this.patrolTimer -= ctx.dt;
        const reached = Math.abs(this.targetX - this.x) < 28;
        if (this.patrolTimer <= 0 || reached) {
          this.pickPatrolTarget(ctx);
        }

        // Horizontal-dominant velocity model: decelerate through zero to reverse,
        // never rotate through vertical.
        const dx = this.targetX - this.x;
        const dirX = dx >= 0 ? 1 : -1;
        const arrive = Math.min(1, Math.abs(dx) / 60);
        const desiredVx = dirX * p.cruiseSpeed * (0.35 + 0.65 * arrive);
        const maxVy = Math.abs(desiredVx) * 0.38 + 3;
        const desiredVy = clamp((this.targetY - this.y) * 0.9, -maxVy, maxVy);

        const accel = Math.min(1, ctx.dt * 1.7);
        this.vx += (desiredVx - this.vx) * accel;
        this.vy += (desiredVy - this.vy) * Math.min(1, ctx.dt * 2.4);

        this.x += this.vx * ctx.dt;
        this.y += this.vy * ctx.dt;

        facingSignal = this.vx;
        targetPitch = Math.atan2(this.vy, Math.max(Math.abs(this.vx), 12));

        this.currentSpeed = Math.abs(this.vx);
        waveSpeed = p.cruiseWaveSpeed * (0.62 + 0.45 * Math.min(1, this.currentSpeed / p.cruiseSpeed));
        waveAmp = p.cruiseWaveAmp;
        break;
      }

      case 'INSPECT': {
        if (!ctx.lurePos || !ctx.lureAvailable) {
          this.state = 'CRUISE';
          break;
        }
        const sideSign = this.x <= ctx.lurePos.x ? -1 : 1;
        const hoverX = ctx.lurePos.x + sideSign * (34 - this.dartOffset);
        const hoverY = ctx.lurePos.y + 4;

        // Smooth spring back for dart-nibble
        if (this.dartOffset > 0 || Math.abs(this.dartVel) > 0.1) {
          this.dartOffset += this.dartVel * ctx.dt;
          if (this.dartOffset <= 0) {
            this.dartOffset = 0;
            this.dartVel = 0;
          }
        }

        const dx = hoverX - this.x;
        const dy = hoverY - this.y;
        const dist = Math.hypot(dx, dy);

        // Horizontal approach is quicker than vertical so the fish stays mostly level
        this.x += dx * Math.min(1, ctx.dt * 4.2);
        this.y += dy * Math.min(1, ctx.dt * 2.2);

        // Face the lure; deadzone keeps the fish from jittering while hovering near it
        const toLureX = ctx.lurePos.x - this.x;
        const toLureY = ctx.lurePos.y - this.y;
        facingSignal = toLureX;
        targetPitch = Math.atan2(toLureY, Math.max(Math.abs(toLureX), 30));

        waveSpeed = p.inspectWaveSpeed + (this.dartOffset > 2 ? 3.0 : 0);
        waveAmp = p.inspectWaveAmp + (this.dartOffset > 2 ? 0.8 : 0);

        if (dist < 46) {
          this.nibbleTimer -= ctx.dt;
          if (this.nibbleTimer <= 0) {
            this.nibbleCount++;
            this.triggerDartNibble();
            if (this.nibbleCount >= this.maxNibbles) {
              ctx.onBite?.(this);
            } else {
              ctx.onNibble?.(this);
              this.nibbleTimer = 0.72 + Math.random() * 0.55;
            }
          }
        }
        break;
      }

      case 'HOOKED_SURGE': {
        waveSpeed = p.surgeWaveSpeed;
        waveAmp = p.surgeWaveAmp;
        this.coastVelocity(ctx.dt);
        targetPitch = Math.atan2(this.vy, Math.max(Math.abs(this.vx), 20));
        this.splashTimer -= ctx.dt;
        if (this.splashTimer <= 0) {
          this.splashTimer = 0.065;
          const tail = this.getTailWorldPosition();
          ctx.onTailSplash?.(tail.x, tail.y, 0.9);
        }
        break;
      }

      case 'TIRED': {
        waveSpeed = p.tiredWaveSpeed;
        waveAmp = p.tiredWaveAmp;
        this.coastVelocity(ctx.dt);
        targetPitch = Math.atan2(this.vy, Math.max(Math.abs(this.vx), 20));
        break;
      }
    }

    // Strict surface / lakebed bounds (tail-aware) so nothing leaves the water column
    this.x = clamp(this.x, 225, ctx.worldWidth - 24);
    this.constrainToWater(ctx.waterlineY, ctx.getLakebedY);

    if (this.state === 'INSPECT') {
      // Keep velocity bookkeeping consistent for a smooth hand-off back to CRUISE
      this.vx = (this.x - startX) / Math.max(ctx.dt, 0.0001);
      this.vy = (this.y - startY) / Math.max(ctx.dt, 0.0001);
    }

    if (lab?.waveSpeed !== undefined) waveSpeed = lab.waveSpeed;
    if (lab?.waveAmp !== undefined) waveAmp = lab.waveAmp;

    const maxPitch =
      this.state === 'HOOKED_SURGE' || this.state === 'TIRED' ? MAX_PITCH_FIGHT : MAX_PITCH_FREE;
    this.updateOrientationAndRope(
      ctx.dt,
      waveSpeed,
      waveAmp,
      facingSignal,
      targetPitch,
      maxPitch,
      ctx.debugGraphics,
      lab?.showSpine
    );
  }

  private pickPatrolTarget(ctx: FishUpdateContext): void {
    const [nx0, nx1] = this.species.xRangeNorm;
    const [nd0, nd1] = this.species.depthRangeNorm;

    // Prefer a target at least ~110px away horizontally so patrols are horizontal-dominant
    let tx = this.x;
    for (let attempt = 0; attempt < 6; attempt++) {
      tx = lerp(nx0, nx1, Math.random()) * ctx.worldWidth;
      if (Math.abs(tx - this.x) >= 110) break;
    }
    this.targetX = tx;

    const halfH = this.getHalfHeight();
    const minY = ctx.waterlineY + 14 + halfH;
    const maxY = Math.max(minY + 4, ctx.getLakebedY(tx) - 12 - halfH - this.worldLengthPx * 0.1);
    const bedY = ctx.getLakebedY(tx);
    const waterSpan = Math.max(40, bedY - ctx.waterlineY - 26);
    const rawY = ctx.waterlineY + 20 + waterSpan * lerp(nd0, nd1, Math.random());
    this.targetY = clamp(rawY, minY, maxY);
    this.patrolTimer = 2.6 + Math.random() * 3.2;
  }

  /** Bleed off velocity for forced lab states on free fish. */
  private coastVelocity(dt: number): void {
    const damp = Math.max(0, 1 - dt * 1.6);
    this.vx *= damp;
    this.vy *= damp;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }

  /** Approximate half-thickness of the fish body in world px. */
  private getHalfHeight(): number {
    return this.worldLengthPx * 0.12;
  }

  /**
   * Strict per-fish minY / maxY. The upper bound keeps the whole body (including the
   * pitched tail) below the waterline; the lower bound keeps it above the lakebed contour
   * evaluated at BOTH the mouth and the tail x so sturgeon / lake trout never dip into the floor.
   */
  private constrainToWater(waterlineY: number, getLakebedY: (x: number) => number): void {
    const halfH = this.getHalfHeight();
    const tailDown = Math.max(0, this.tailDy);
    const tailUp = Math.max(0, -this.tailDy);

    const minY = waterlineY + 14 + halfH + tailUp;
    const bed = Math.min(getLakebedY(this.x), getLakebedY(this.x + this.tailDx));
    let maxY = bed - 12 - halfH - tailDown;
    if (maxY < minY) maxY = minY;

    if (this.y < minY) {
      this.y = minY;
      if (this.vy < 0) this.vy = 0;
    } else if (this.y > maxY) {
      this.y = maxY;
      if (this.vy > 0) this.vy = 0;
    }
  }

  private cacheTailOffset(): void {
    const tail = this.getTailWorldPosition();
    this.tailDx = tail.x - this.rope.x;
    this.tailDy = tail.y - this.rope.y;
  }

  private updatePreview(ctx: FishUpdateContext, lab: FishLabOverride | null): void {
    const p = this.species.physics;
    const state = lab?.state ?? this.state;
    this.state = state;

    let waveSpeed = lab?.waveSpeed ?? p.cruiseWaveSpeed;
    let waveAmp = lab?.waveAmp ?? p.cruiseWaveAmp;

    // Gentle dart-nibble bounce in preview mode
    if (this.dartOffset > 0 || Math.abs(this.dartVel) > 0.1) {
      this.dartOffset += this.dartVel * ctx.dt;
      if (this.dartOffset <= 0) {
        this.dartOffset = 0;
        this.dartVel = 0;
      }
    }

    const baseX = 720;
    const baseY = 405;
    let targetY = baseY + Math.sin(this.wavePhase * 0.25) * 6;
    let targetPitch = 0;

    if (state === 'INSPECT') {
      targetPitch = Math.sin(this.wavePhase * 0.45) * 0.05;
      waveSpeed = lab?.waveSpeed ?? p.inspectWaveSpeed + (this.dartOffset > 2 ? 3 : 0);
      waveAmp = lab?.waveAmp ?? p.inspectWaveAmp + (this.dartOffset > 2 ? 0.8 : 0);
    } else if (state === 'HOOKED_SURGE') {
      targetPitch = Math.sin(this.wavePhase * 0.65) * 0.3;
      targetY = baseY + Math.sin(this.wavePhase * 0.7) * 10;
      this.splashTimer -= ctx.dt;
      if (this.splashTimer <= 0) {
        this.splashTimer = 0.055;
        const tail = this.getTailWorldPosition();
        ctx.onTailSplash?.(tail.x, tail.y, 1.0);
      }
    } else if (state === 'TIRED') {
      targetPitch = 0.1 + Math.sin(this.wavePhase * 0.4) * 0.08;
      targetY = baseY + 12 + Math.sin(this.wavePhase * 0.35) * 8;
    }

    this.x = lerp(this.x, baseX + this.dartOffset, Math.min(1, ctx.dt * 12));
    this.y = lerp(this.y, targetY, Math.min(1, ctx.dt * 6));

    const maxPitch =
      state === 'HOOKED_SURGE' || state === 'TIRED' ? MAX_PITCH_FIGHT : MAX_PITCH_FREE;
    // Preview fish always faces right (signal fixed, no flip)
    this.updateOrientationAndRope(
      ctx.dt,
      waveSpeed,
      waveAmp,
      this.facing * 100,
      targetPitch,
      maxPitch,
      ctx.debugGraphics,
      lab?.showSpine
    );
  }

  /**
   * Applies facing (with deadzone), clamped pitch and the native horizontal mirror.
   * The body is never rotated through vertical: facing flips via negative X scale while
   * pitch stays inside +/-maxPitch, so fish can't somersault.
   */
  private updateOrientationAndRope(
    dt: number,
    waveSpeed: number,
    waveAmp: number,
    facingSignal: number,
    targetPitch: number,
    maxPitch: number,
    debugGraphics?: Phaser.GameObjects.Graphics | null,
    showSpine = false
  ): void {
    // Horizontal hysteresis / deadzone: only flip when clearly moving the other way.
    // A short lock after Force Turn keeps signal-driven logic from instantly reverting it.
    if (this.facingLock > 0) {
      this.facingLock = Math.max(0, this.facingLock - dt);
    } else if (Math.abs(facingSignal) > FACING_DEADZONE) {
      const wanted: 1 | -1 = facingSignal >= 0 ? 1 : -1;
      if (wanted !== this.facing) {
        this.beginTurn(wanted);
      }
    }

    // Smooth, strictly clamped pitch (positive = nose down)
    const clampedTarget = clamp(targetPitch, -maxPitch, maxPitch);
    this.pitch = clamp(
      lerp(this.pitch, clampedTarget, Math.min(1, dt * 5.5)),
      -maxPitch,
      maxPitch
    );

    // Turn style: INSTANT mirror, or tweened foreshortened pivot (optionally with a 3/4 frame)
    const turnU = this.advanceTurn(dt);
    const mirror = Math.abs(this.turnScale) < 0.04 ? 0.04 * (this.turnScale >= 0 ? 1 : -1) : this.turnScale;
    const rotSign = this.turnScale >= 0 ? 1 : -1;

    this.rope.setPosition(this.x, this.y);
    this.rope.setScale(this.baseScale * mirror, this.baseScale);
    // With scaleX < 0 the nose points left, so pitch (nose-down positive) flips sign
    this.rope.setRotation(rotSign * this.pitch);

    this.updateSpineWave(dt, waveSpeed, waveAmp);
    this.cacheTailOffset();
    this.updateTurnFrame(turnU, this.facing);

    if (showSpine && debugGraphics) {
      this.drawSpineDebug(debugGraphics);
    }
  }

  /**
   * Head-anchored sine wave:
   *  - t = 0 at snout/head (points[N - 1], local 0, 0)
   *  - t = 1 at tail (points[0])
   *  - mask = t * t keeps head locked while whipping the tail naturally
   */
  private updateSpineWave(dt: number, waveSpeed: number, waveAmp: number): void {
    this.wavePhase += dt * waveSpeed;

    const n = this.localPoints.length;
    const ds = this.texWidth / (n - 1);
    const waveCycles = this.species.physics.waveCycles;
    // Scale amplitude into texture-space units so Grok PNGs of any resolution behave identically
    const ampTex = waveAmp / Math.max(0.05, this.baseScale);
    // Transient tail-sweep bend injected during SMOOTH_SQUASH / TURN_FRAME turns
    const bendTex = this.turnBend / Math.max(0.05, this.baseScale);

    // Side-view foreshortening: a real fish wags left/right (toward/away from camera), so the
    // back segments compress slightly along X at peak tail displacement instead of relying
    // purely on Y motion. 2%-5% scaled by amplitude; disabled when amplitude is ~0.
    const maxShorten = waveAmp > 0.01 ? clamp(0.01 + waveAmp * 0.008, 0.02, 0.05) : 0;

    // Anchor snout at local (0, 0)
    this.localPoints[n - 1].x = 0;
    this.localPoints[n - 1].y = 0;

    let curX = 0;
    let prevY = 0;

    for (let k = 1; k < n; k++) {
      const idx = n - 1 - k;
      const t = k / (n - 1); // 0 = snout/head, 1 = tail
      const mask = t * t; // head-anchored quadratic envelope
      const wave = Math.sin(this.wavePhase - t * waveCycles * Math.PI * 2);
      const targetY = wave * ampTex * mask + bendTex * mask;

      const dy = clamp(targetY - prevY, -ds * 0.85, ds * 0.85);
      const shorten = 1 - maxShorten * mask * wave * wave;
      const dx = Math.sqrt(Math.max(1, ds * ds - dy * dy)) * shorten;

      curX -= dx;
      prevY += dy;

      this.localPoints[idx].x = curX;
      this.localPoints[idx].y = prevY;
    }

    this.rope.setDirty();
  }

  private drawSpineDebug(g: Phaser.GameObjects.Graphics): void {
    const cos = Math.cos(this.rope.rotation);
    const sin = Math.sin(this.rope.rotation);
    const sx = this.rope.scaleX;
    const sy = this.rope.scaleY;

    const toWorld = (pt: Vec2): Vec2 => {
      const lx = pt.x * sx;
      const ly = pt.y * sy;
      return {
        x: this.rope.x + lx * cos - ly * sin,
        y: this.rope.y + lx * sin + ly * cos,
      };
    };

    // Spine polyline
    g.lineStyle(2, 0xffe066, 0.9);
    g.beginPath();
    for (let i = 0; i < this.localPoints.length; i++) {
      const w = toWorld(this.localPoints[i]);
      if (i === 0) g.moveTo(w.x, w.y);
      else g.lineTo(w.x, w.y);
    }
    g.strokePath();

    // Vertices
    for (let i = 0; i < this.localPoints.length; i++) {
      const w = toWorld(this.localPoints[i]);
      const isHead = i === this.localPoints.length - 1;
      const isTail = i === 0;
      g.fillStyle(isHead ? 0xff4d4d : isTail ? 0x4de8ff : 0xffe066, 1);
      g.fillCircle(w.x, w.y, isHead ? 5.5 : isTail ? 4.2 : 2.6);
    }
  }

  private randomRange([min, max]: [number, number]): number {
    return min + Math.random() * (max - min);
  }

  public destroy(): void {
    this.turnImage?.destroy();
    this.turnBadge?.destroy();
    this.rope.destroy();
  }
}
