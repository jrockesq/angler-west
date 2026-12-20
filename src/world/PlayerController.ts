import * as THREE from 'three';
import type { LakeWorld } from './LakeWorld';
import {
  buildAnglerModel,
  buildKayakModel,
  updateRodFlex,
  type AnglerRig,
  type KayakRig,
} from './PlayerModels';

export type PlayerMode = 'WALK' | 'KAYAK';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Over-the-shoulder articulated angler, sit-on-top orange kayak with bicycle-model
 * turning physics, dynamic flexing rod with casting back-swing/follow-through,
 * wave-synced bobbing, V-wake ribbons, and chase camera.
 *
 * Forward direction for yaw = 0 is -Z (straight down the dock toward the deep basin).
 */
export class PlayerController {
  public mode: PlayerMode = 'WALK';

  public readonly anglerGroup: THREE.Group;
  public readonly kayakGroup: THREE.Group;

  private readonly anglerRig: AnglerRig;
  private readonly kayakRig: KayakRig;

  public position = new THREE.Vector3(0, 0.85, 19.5);
  public yaw = 0; // 0 = facing -Z (north out over the lake)
  public speed = 0;

  // Camera orbit controls
  private camYaw = 0;
  private camPitch = 0.28;
  private camDist = 8.4;
  private readonly currentCamPos = new THREE.Vector3(1.6, 5.2, 27.5);
  private readonly currentLookAt = new THREE.Vector3(0, 1.8, 13.0);
  private isRightDragging = false;
  private lastDragX = 0;
  private lastDragY = 0;

  // Kayak bicycle-model physics state
  private kayakPos = new THREE.Vector3();
  private kayakYaw = 0;
  private kayakSpeed = 0;
  private kayakSteer = 0;
  private wakeTimer = 0;
  private paddlePhase = 0;
  private readonly kayakWheelbase = 3.2;

  // Rod & casting animation state
  private rodBend = 0;
  private rodLateral = 0;
  private rodShake = 0;
  private castCharge = 0;
  private castRelease = 0;
  private walkPhase = 0;
  private elapsed = 0;

  private readonly keys = new Set<string>();
  private readonly world: LakeWorld;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly tmpVec = new THREE.Vector3();

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, world: LakeWorld) {
    this.camera = camera;
    this.world = world;

    const spot = world.getDockKayakSpot();
    this.kayakPos.set(spot.x, 0, spot.z);
    this.kayakYaw = 0;

    this.anglerRig = buildAnglerModel();
    this.kayakRig = buildKayakModel();
    this.anglerGroup = this.anglerRig.root;
    this.kayakGroup = this.kayakRig.root;

    this.position.set(0, world.getWalkHeight(0, 19.5), 19.5);
    this.anglerGroup.position.copy(this.position);
    this.kayakGroup.position.copy(this.kayakPos);

    scene.add(this.anglerGroup);
    scene.add(this.kayakGroup);

    this.bindInput();
  }

  private bindInput(): void {
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });
    window.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        this.isRightDragging = true;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
    });
    window.addEventListener('pointermove', (e) => {
      if (!this.isRightDragging) return;
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.camYaw -= dx * 0.0055;
      this.camPitch = clamp(this.camPitch + dy * 0.0038, 0.14, 0.78);
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) this.isRightDragging = false;
    });
    window.addEventListener(
      'wheel',
      (e) => {
        this.camDist = clamp(this.camDist + e.deltaY * 0.006, 5.6, 13.5);
      },
      { passive: true }
    );
  }

  public isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }

  public getForwardDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const yaw = this.mode === 'KAYAK' ? this.kayakYaw : this.yaw;
    return out.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
  }

  public getAimDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
  }

  public faceDirection(dirX: number, dirZ: number): void {
    const targetYaw = Math.atan2(-dirX, -dirZ);
    if (this.mode === 'WALK') {
      this.yaw = targetYaw;
    }
  }

  public setRodBend(bend01: number, lateral = 0, shake = 0): void {
    this.rodBend = clamp(bend01, 0, 1.2);
    this.rodLateral = clamp(lateral, -1, 1);
    this.rodShake = shake;
  }

  public setCastPose(charge01: number, releasePulse01: number): void {
    this.castCharge = clamp(charge01, 0, 1);
    this.castRelease = clamp(releasePulse01, 0, 1);
  }

  public getRodTipWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    out.copy(this.anglerRig.rodTipLocal);
    return this.anglerRig.rodPivot.localToWorld(out);
  }

  public canBoardKayak(): boolean {
    if (this.mode !== 'WALK') return false;
    const dist = Math.hypot(this.position.x - this.kayakPos.x, this.position.z - this.kayakPos.z);
    return dist < 6.8 || (this.world.isOnDock(this.position.x, this.position.z) && this.position.z < 20.5);
  }

  public canDockKayak(): boolean {
    if (this.mode !== 'KAYAK') return false;
    const dockSpot = this.world.getDockKayakSpot();
    const nearDock = Math.hypot(this.kayakPos.x - dockSpot.x, this.kayakPos.z - dockSpot.z) < 7.2;
    const nearShore = this.world.getWaterDepthFt(this.kayakPos.x, this.kayakPos.z) < 9.5;
    return nearDock || nearShore;
  }

  public toggleKayak(): boolean {
    if (this.mode === 'WALK' && this.canBoardKayak()) {
      this.mode = 'KAYAK';
      this.kayakSpeed = 0;
      this.kayakSteer = 0;
      this.speed = 0;
      this.position.copy(this.kayakPos);
      this.camYaw = this.kayakYaw;
      this.world.spawnSplashRing(this.kayakPos.x, this.kayakPos.z, 3.0);
      return true;
    }

    if (this.mode === 'KAYAK' && this.canDockKayak()) {
      this.mode = 'WALK';
      this.kayakSpeed = 0;
      this.kayakSteer = 0;
      this.speed = 0;

      const dockSpot = this.world.getDockKayakSpot();
      const nearDock = Math.hypot(this.kayakPos.x - dockSpot.x, this.kayakPos.z - dockSpot.z) < 8.5;
      if (nearDock) {
        this.kayakPos.set(dockSpot.x, 0, dockSpot.z);
        this.kayakYaw = 0;
        this.position.set(0.6, this.world.dockDeckY, 17.2);
      } else {
        // Step onto the nearest dry shoreline point
        let bestX = this.kayakPos.x;
        let bestZ = this.kayakPos.z;
        outer: for (let r = 2; r <= 12; r += 1.5) {
          for (let i = 0; i < 16; i++) {
            const ang = (i / 16) * Math.PI * 2;
            const tx = this.kayakPos.x + Math.cos(ang) * r;
            const tz = this.kayakPos.z + Math.sin(ang) * r;
            if (this.world.isWalkable(tx, tz)) {
              bestX = tx;
              bestZ = tz;
              break outer;
            }
          }
        }
        this.position.set(bestX, this.world.getWalkHeight(bestX, bestZ), bestZ);
      }

      this.world.spawnSplashRing(this.kayakPos.x, this.kayakPos.z, 2.4);
      return true;
    }

    return false;
  }

  public getSteerInput(): number {
    let s = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) s -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) s += 1;
    return s;
  }

  public update(
    dt: number,
    movementLocked: boolean,
    focusPoint: THREE.Vector3 | null,
    externalCam: { pos: THREE.Vector3; lookAt: THREE.Vector3 } | null = null
  ): void {
    this.elapsed += dt;

    // Gentle camera orbit with Q / E
    if (this.keys.has('KeyQ')) this.camYaw += 1.75 * dt;
    if (this.keys.has('KeyE')) this.camYaw -= 1.75 * dt;

    if (this.mode === 'WALK') {
      this.updateWalk(dt, movementLocked);
    } else {
      this.updateKayak(dt, movementLocked);
    }

    updateRodFlex(this.anglerRig, this.rodBend, this.rodLateral, this.rodShake, this.elapsed);
    this.updateCamera(dt, focusPoint, externalCam);
  }

  private updateWalk(dt: number, movementLocked: boolean): void {
    let inX = 0;
    let inZ = 0;
    if (!movementLocked) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inZ -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inZ += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inX -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inX += 1;
    }

    const len = Math.hypot(inX, inZ);
    const isMoving = len > 0.01;
    if (isMoving) {
      inX /= len;
      inZ /= len;
      const cos = Math.cos(this.camYaw);
      const sin = Math.sin(this.camYaw);
      const wx = inX * cos + inZ * sin;
      const wz = -inX * sin + inZ * cos;

      const moveSpeed = 7.4;
      const nx = this.position.x + wx * moveSpeed * dt;
      const nz = this.position.z + wz * moveSpeed * dt;

      if (this.world.isWalkable(nx, nz)) {
        this.position.x = nx;
        this.position.z = nz;
      } else if (this.world.isWalkable(nx, this.position.z)) {
        this.position.x = nx;
      } else if (this.world.isWalkable(this.position.x, nz)) {
        this.position.z = nz;
      }

      const targetYaw = Math.atan2(-wx, -wz);
      this.yaw = lerpAngle(this.yaw, targetYaw, Math.min(1, dt * 11));
      this.speed = moveSpeed;
      this.walkPhase += dt * 10.5;
    } else {
      this.speed = 0;
      this.walkPhase *= Math.max(0, 1 - dt * 8);
    }

    this.position.y = this.world.getWalkHeight(this.position.x, this.position.z);
    this.anglerGroup.position.copy(this.position);
    this.anglerGroup.rotation.set(0, this.yaw, 0);

    // Contact shadow visible & flat on dock/shore
    this.anglerRig.contactShadow.visible = true;

    // Articulated legs + natural knee bend
    this.anglerRig.leftHip.visible = true;
    this.anglerRig.rightHip.visible = true;
    const stride = isMoving ? Math.sin(this.walkPhase) : 0;
    const liftL = isMoving ? Math.max(0, Math.cos(this.walkPhase)) : 0;
    const liftR = isMoving ? Math.max(0, -Math.cos(this.walkPhase)) : 0;
    this.anglerRig.leftHip.rotation.x = stride * 0.48;
    this.anglerRig.rightHip.rotation.x = -stride * 0.48;
    this.anglerRig.leftKnee.rotation.x = -liftL * 0.42;
    this.anglerRig.rightKnee.rotation.x = -liftR * 0.42;

    // Upper body bob + breathing sway + casting lean
    const breath = Math.sin(this.elapsed * 2.1) * 0.016;
    const walkBob = isMoving ? Math.abs(Math.sin(this.walkPhase)) * 0.065 : 0;
    const castPitch = -this.castCharge * 0.24 + this.castRelease * 0.2;
    this.anglerRig.bodyGroup.position.y = 0.84 + breath + walkBob;
    this.anglerRig.bodyGroup.rotation.set(castPitch, 0, Math.sin(this.elapsed * 1.3) * 0.018);

    // Natural head balance
    this.anglerRig.headGroup.rotation.set(-castPitch * 0.45, Math.sin(this.elapsed * 0.9) * 0.05, 0);

    // Arms hold fishing rod cleanly; right arm swings back on cast charge & snaps forward on release
    const rodSwingX = this.castCharge * 0.82 - this.castRelease * 0.48;
    this.anglerRig.rightShoulder.rotation.set(lerp(this.anglerRig.rightShoulder.rotation.x, 0.95 - rodSwingX, dt * 12), 0, -0.1);
    this.anglerRig.rightForearm.rotation.set(0.35 + this.castCharge * 0.35, 0, 0);

    const leftArmSwing = isMoving ? -stride * 0.32 : 0.14;
    this.anglerRig.leftShoulder.rotation.set(0.38 + leftArmSwing, 0, 0.12);
    this.anglerRig.leftForearm.rotation.set(0.32, 0, 0);

    // Rod pivot tracks right hand + casting back-swing/follow-through
    this.anglerRig.rodPivot.position.set(0.36, 0.38, -0.34);
    this.anglerRig.rodPivot.rotation.set(
      rodSwingX,
      0,
      this.rodLateral * -0.16
    );

    // Docked kayak bobs gently on actual surface waves
    this.applyKayakWavePose(0);
    this.kayakRig.paddlePivot.position.set(0, 0.92, -0.45);
    this.kayakRig.paddlePivot.rotation.set(0.1, 0, 0);
    this.kayakRig.wakeMat.opacity = 0;
  }

  private updateKayak(dt: number, movementLocked: boolean): void {
    let throttle = 0;
    let steerIn = 0;
    if (!movementLocked) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steerIn += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steerIn -= 1;
    }

    // Smooth steering angle + bicycle-model yaw rate (weighty natural arcs, NO strafing)
    const targetSteer = steerIn * 0.62;
    this.kayakSteer += (targetSteer - this.kayakSteer) * Math.min(1, dt * 6.5);

    const accel = throttle > 0 ? 9.5 : throttle < 0 ? 5.2 : 0;
    this.kayakSpeed += throttle * accel * dt;
    this.kayakSpeed *= Math.max(0, 1 - dt * (throttle === 0 ? 1.55 : 0.72));
    this.kayakSpeed = clamp(this.kayakSpeed, -4.0, 10.6);

    const bicycleRate = (this.kayakSpeed / this.kayakWheelbase) * Math.tan(this.kayakSteer) * 0.85;
    const pivotRate = Math.abs(this.kayakSpeed) < 1.2 ? this.kayakSteer * 1.25 : 0;
    this.kayakYaw += (bicycleRate + pivotRate) * dt;

    const fwdX = -Math.sin(this.kayakYaw);
    const fwdZ = -Math.cos(this.kayakYaw);
    const nextX = this.kayakPos.x + fwdX * this.kayakSpeed * dt;
    const nextZ = this.kayakPos.z + fwdZ * this.kayakSpeed * dt;

    if (this.world.isKayakNavigable(nextX, nextZ)) {
      this.kayakPos.x = nextX;
      this.kayakPos.z = nextZ;
    } else {
      this.kayakSpeed *= -0.25;
    }

    this.yaw = this.kayakYaw;
    this.speed = Math.abs(this.kayakSpeed);

    // Bank gently into bicycle-model arcs + match water wave height/pitch/roll
    const bank = -this.kayakSteer * Math.min(1, this.speed / 7.0) * 0.16;
    const waveY = this.applyKayakWavePose(bank);
    this.position.set(this.kayakPos.x, waveY, this.kayakPos.z);

    // Hide contact shadow & tuck legs inside cockpit
    this.anglerRig.contactShadow.visible = false;
    this.anglerRig.leftHip.visible = false;
    this.anglerRig.rightHip.visible = false;

    this.anglerGroup.position.set(this.kayakPos.x, waveY - 0.34, this.kayakPos.z);
    this.anglerGroup.rotation.set(0, this.kayakYaw, bank * 0.65);

    const breath = Math.sin(this.elapsed * 2.0) * 0.015;
    const isPaddling = !movementLocked && (Math.abs(throttle) > 0.08 || Math.abs(steerIn) > 0.08);
    const castPitch = -this.castCharge * 0.22 + this.castRelease * 0.18;

    this.anglerRig.bodyGroup.position.y = 0.84 + breath;

    if (isPaddling) {
      // Smooth alternating paddle stroke proportional to thrust
      const strokeDir = throttle < 0 ? -1 : 1;
      const strokeRate = 2.6 + Math.min(3.8, this.speed * 0.4);
      this.paddlePhase += dt * strokeRate * strokeDir;

      const yawSwing = Math.sin(this.paddlePhase) * 0.56;
      const dipTilt = Math.cos(this.paddlePhase) * 0.34;
      this.kayakRig.paddlePivot.position.set(0, 0.96, -0.48);
      this.kayakRig.paddlePivot.rotation.set(0.18, yawSwing, dipTilt);

      // Subtle torso twist driving the paddle stroke
      this.anglerRig.bodyGroup.rotation.set(0.1, yawSwing * 0.28, -dipTilt * 0.12);
      this.anglerRig.headGroup.rotation.set(-0.06, -yawSwing * 0.18, 0);

      // Shift arms forward onto paddle shaft grips
      this.anglerRig.leftShoulder.rotation.set(0.95 + yawSwing * 0.32, 0.14, 0.22);
      this.anglerRig.leftForearm.rotation.set(0.45 - dipTilt * 0.25, 0, 0);
      this.anglerRig.rightShoulder.rotation.set(0.95 - yawSwing * 0.32, -0.14, -0.22);
      this.anglerRig.rightForearm.rotation.set(0.45 + dipTilt * 0.25, 0, 0);

      // Stow fishing rod upright in rear milk-crate rod holder while paddling
      this.anglerRig.rodPivot.position.set(-0.34, 0.42, 0.98);
      this.anglerRig.rodPivot.rotation.set(-0.52, -0.35, 0.18);
    } else {
      // Rest paddle cleanly across lap mount while fishing / stopped
      this.kayakRig.paddlePivot.position.set(0, 0.62, -0.58);
      this.kayakRig.paddlePivot.rotation.set(0.08, 0, 0);

      const rodSwingX = this.castCharge * 0.78 - this.castRelease * 0.45;
      this.anglerRig.bodyGroup.rotation.set(castPitch, 0, 0);
      this.anglerRig.headGroup.rotation.set(-castPitch * 0.4, 0, 0);

      this.anglerRig.rightShoulder.rotation.set(lerp(this.anglerRig.rightShoulder.rotation.x, 0.95 - rodSwingX, dt * 12), 0, -0.1);
      this.anglerRig.rightForearm.rotation.set(0.35 + this.castCharge * 0.35, 0, 0);
      this.anglerRig.leftShoulder.rotation.set(0.42, 0, 0.14);
      this.anglerRig.leftForearm.rotation.set(0.34, 0, 0);

      this.anglerRig.rodPivot.position.set(0.36, 0.38, -0.34);
      this.anglerRig.rodPivot.rotation.set(rodSwingX, 0, this.rodLateral * -0.16);
    }

    // Crisp V-wake foam ribbons trailing behind the stern proportional to speed
    const wakeStrength = clamp((this.speed - 0.8) / 8.0, 0, 1);
    this.kayakRig.wakeMat.opacity = wakeStrength * 0.68;
    const wakeScaleZ = 0.38 + wakeStrength * 0.85;
    const wakeScaleX = 0.65 + wakeStrength * 0.45;
    this.kayakRig.wakeLeft.scale.set(wakeScaleX, 1, wakeScaleZ);
    this.kayakRig.wakeRight.scale.set(wakeScaleX, 1, wakeScaleZ);

    // Subtle fading stern ripple rings while moving
    if (this.speed > 1.2) {
      this.wakeTimer -= dt;
      if (this.wakeTimer <= 0) {
        this.wakeTimer = clamp(0.38 - wakeStrength * 0.18, 0.18, 0.38);
        this.world.spawnSplashRing(
          this.kayakPos.x - fwdX * 1.9,
          this.kayakPos.z - fwdZ * 1.9,
          1.9 + wakeStrength * 1.1,
          0xdcf2f8
        );
      }
    }
  }

  private applyKayakWavePose(bankRoll: number): number {
    const x = this.kayakPos.x;
    const z = this.kayakPos.z;
    const hCenter = this.world.getWaveHeight(x, z);
    const fwdX = -Math.sin(this.kayakYaw);
    const fwdZ = -Math.cos(this.kayakYaw);
    const rightX = Math.cos(this.kayakYaw);
    const rightZ = -Math.sin(this.kayakYaw);

    const hBow = this.world.getWaveHeight(x + fwdX * 1.8, z + fwdZ * 1.8);
    const hStern = this.world.getWaveHeight(x - fwdX * 1.8, z - fwdZ * 1.8);
    const hRight = this.world.getWaveHeight(x + rightX * 0.65, z + rightZ * 0.65);
    const hLeft = this.world.getWaveHeight(x - rightX * 0.65, z - rightZ * 0.65);

    const pitch = clamp((hBow - hStern) * 0.48, -0.14, 0.14);
    const waveRoll = clamp((hLeft - hRight) * 0.65, -0.14, 0.14);

    this.kayakPos.y = hCenter;
    this.kayakGroup.position.set(x, hCenter, z);
    this.kayakGroup.rotation.set(0, this.kayakYaw, 0);
    this.kayakRig.hullGroup.rotation.set(pitch, 0, waveRoll + bankRoll);
    return hCenter;
  }

  private updateCamera(
    dt: number,
    focusPoint: THREE.Vector3 | null,
    externalCam: { pos: THREE.Vector3; lookAt: THREE.Vector3 } | null = null
  ): void {
    if (externalCam) {
      this.currentCamPos.lerp(externalCam.pos, Math.min(1, dt * 5.8));
      this.currentLookAt.lerp(externalCam.lookAt, Math.min(1, dt * 7.2));
      this.camera.position.copy(this.currentCamPos);
      this.camera.lookAt(this.currentLookAt);
      return;
    }

    if (this.mode === 'KAYAK' && !this.isRightDragging && !this.keys.has('KeyQ') && !this.keys.has('KeyE')) {
      if (this.speed > 1.0 && !focusPoint) {
        this.camYaw = lerpAngle(this.camYaw, this.kayakYaw, Math.min(1, dt * 2.2));
      }
    }

    const backX = Math.sin(this.camYaw);
    const backZ = Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist + (this.mode === 'KAYAK' ? 1.55 : 2.15);
    const shoulderOffset = 1.15;

    const desiredX = this.position.x + backX * horiz + rightX * shoulderOffset;
    const desiredZ = this.position.z + backZ * horiz + rightZ * shoulderOffset;
    const minGroundY = Math.max(this.world.getTerrainHeight(desiredX, desiredZ) + 1.1, 1.35);
    const desiredY = Math.max(minGroundY, this.position.y + vert);

    this.tmpVec.set(desiredX, desiredY, desiredZ);
    this.currentCamPos.lerp(this.tmpVec, Math.min(1, dt * 7.5));

    let lookX = this.position.x - backX * 7.5 + rightX * 0.45;
    let lookY = this.position.y + (this.mode === 'KAYAK' ? 1.15 : 1.55);
    let lookZ = this.position.z - backZ * 7.5 + rightZ * 0.45;

    if (focusPoint) {
      lookX = THREE.MathUtils.lerp(lookX, focusPoint.x, 0.42);
      lookY = THREE.MathUtils.lerp(lookY, focusPoint.y + 0.35, 0.42);
      lookZ = THREE.MathUtils.lerp(lookZ, focusPoint.z, 0.42);
    }

    this.tmpVec.set(lookX, lookY, lookZ);
    this.currentLookAt.lerp(this.tmpVec, Math.min(1, dt * 8.0));

    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentLookAt);
  }
}
