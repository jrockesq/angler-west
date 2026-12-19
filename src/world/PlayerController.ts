import * as THREE from 'three';
import type { LakeWorld } from './LakeWorld';

export type PlayerMode = 'WALK' | 'KAYAK';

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
 * Over-the-shoulder angler, orange kayak with bicycle-model turning physics,
 * dynamic bending 3D fishing rod, and GTA / Animal-Crossing-style chase camera.
 *
 * Forward direction for yaw = 0 is -Z (straight down the dock toward the deep basin).
 */
export class PlayerController {
  public mode: PlayerMode = 'WALK';

  public readonly anglerGroup = new THREE.Group();
  public readonly kayakGroup = new THREE.Group();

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
  private readonly kayakWheelbase = 3.2;

  // Character animation parts
  private legL!: THREE.Mesh;
  private legR!: THREE.Mesh;
  private armR!: THREE.Mesh;
  private paddleGroup!: THREE.Group;
  private rodLine!: THREE.Line;
  private rodTipLocal = new THREE.Vector3(0.45, 2.55, -2.15);
  private rodBend = 0;
  private rodLateral = 0;
  private rodShake = 0;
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

    this.buildAngler();
    this.buildKayak();

    this.position.set(0, world.getWalkHeight(0, 19.5), 19.5);
    this.anglerGroup.position.copy(this.position);
    this.kayakGroup.position.copy(this.kayakPos);

    scene.add(this.anglerGroup);
    scene.add(this.kayakGroup);

    this.bindInput();
  }

  private buildAngler(): void {
    const ink = 0x1a232b;
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0xc84f3c, roughness: 0.72, flatShading: true });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x2d4354, roughness: 0.85, flatShading: true });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xefc7a0, roughness: 0.78, flatShading: true });
    const hatMat = new THREE.MeshStandardMaterial({ color: 0x8e6b43, roughness: 0.88, flatShading: true });
    const bootMat = new THREE.MeshStandardMaterial({ color: ink, roughness: 0.9, flatShading: true });

    // Legs
    const legGeo = new THREE.BoxGeometry(0.24, 0.76, 0.24);
    this.legL = new THREE.Mesh(legGeo, pantsMat);
    this.legL.position.set(-0.16, 0.38, 0);
    this.legL.castShadow = true;
    this.anglerGroup.add(this.legL);

    this.legR = new THREE.Mesh(legGeo, pantsMat);
    this.legR.position.set(0.16, 0.38, 0);
    this.legR.castShadow = true;
    this.anglerGroup.add(this.legR);

    // Boots
    const bootGeo = new THREE.BoxGeometry(0.26, 0.14, 0.34);
    const bootL = new THREE.Mesh(bootGeo, bootMat);
    bootL.position.set(0, -0.34, -0.05);
    this.legL.add(bootL);
    const bootR = new THREE.Mesh(bootGeo, bootMat);
    bootR.position.set(0, -0.34, -0.05);
    this.legR.add(bootR);

    // Torso (red-rust field jacket)
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.82, 0.4), jacketMat);
    torso.position.y = 1.15;
    torso.castShadow = true;
    this.anglerGroup.add(torso);

    // Arms
    const armGeo = new THREE.BoxGeometry(0.2, 0.62, 0.2);
    const armL = new THREE.Mesh(armGeo, jacketMat);
    armL.position.set(-0.44, 1.16, -0.04);
    armL.rotation.x = 0.22;
    this.anglerGroup.add(armL);

    this.armR = new THREE.Mesh(armGeo, jacketMat);
    this.armR.position.set(0.44, 1.16, -0.18);
    this.armR.rotation.x = 0.85;
    this.anglerGroup.add(this.armR);

    // Head
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.29, 0), skinMat);
    head.position.y = 1.82;
    head.castShadow = true;
    this.anglerGroup.add(head);

    // Western sun hat
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.56, 0.08, 8), hatMat);
    brim.position.y = 2.02;
    brim.castShadow = true;
    this.anglerGroup.add(brim);

    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, 0.28, 7), hatMat);
    crown.position.y = 2.18;
    crown.castShadow = true;
    this.anglerGroup.add(crown);

    // Dynamic 7-point flexing 3D fishing rod
    const rodPts: THREE.Vector3[] = [];
    for (let i = 0; i < 7; i++) rodPts.push(new THREE.Vector3());
    const rodGeo = new THREE.BufferGeometry().setFromPoints(rodPts);
    const rodMat = new THREE.LineBasicMaterial({ color: 0x3b2c1d, linewidth: 2 });
    this.rodLine = new THREE.Line(rodGeo, rodMat);
    this.anglerGroup.add(this.rodLine);

    this.updateRodGeometry();
  }

  private buildKayak(): void {
    const orangeMat = new THREE.MeshStandardMaterial({ color: 0xe36b2c, roughness: 0.58, flatShading: true });
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf4c759, roughness: 0.65, flatShading: true });
    const hullDark = new THREE.MeshStandardMaterial({ color: 0x26323c, roughness: 0.88, flatShading: true });

    // Main hull
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.42, 3.2), orangeMat);
    body.position.y = 0.14;
    body.castShadow = true;
    body.receiveShadow = true;
    this.kayakGroup.add(body);

    // Pointed bow (-Z) and stern (+Z)
    const bowGeo = new THREE.ConeGeometry(0.68, 1.35, 4);
    bowGeo.rotateX(-Math.PI / 2);
    bowGeo.rotateZ(Math.PI / 4);
    const bow = new THREE.Mesh(bowGeo, orangeMat);
    bow.scale.set(1.15, 0.46, 1.0);
    bow.position.set(0, 0.14, -2.25);
    bow.castShadow = true;
    this.kayakGroup.add(bow);

    const stern = new THREE.Mesh(bowGeo, orangeMat);
    stern.rotation.y = Math.PI;
    stern.scale.set(1.12, 0.44, 0.9);
    stern.position.set(0, 0.14, 2.2);
    stern.castShadow = true;
    this.kayakGroup.add(stern);

    // Yellow racing stripe along top
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.08, 2.85), stripeMat);
    stripe.position.y = 0.34;
    this.kayakGroup.add(stripe);

    // Recessed dark cockpit seat
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 1.35), hullDark);
    cockpit.position.set(0, 0.36, 0.1);
    this.kayakGroup.add(cockpit);

    // Double-blade kayak paddle
    this.paddleGroup = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.035, 2.75, 6),
      new THREE.MeshStandardMaterial({ color: 0x3b444b, roughness: 0.6 })
    );
    shaft.rotation.z = Math.PI / 2;
    this.paddleGroup.add(shaft);

    const bladeGeo = new THREE.BoxGeometry(0.48, 0.22, 0.04);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xf4c759, roughness: 0.55 });
    const bL = new THREE.Mesh(bladeGeo, bladeMat);
    bL.position.x = -1.45;
    this.paddleGroup.add(bL);
    const bR = new THREE.Mesh(bladeGeo, bladeMat);
    bR.position.x = 1.45;
    bR.rotation.x = Math.PI / 3;
    this.paddleGroup.add(bR);

    this.paddleGroup.position.set(0, 0.72, -0.35);
    this.kayakGroup.add(this.paddleGroup);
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

  public getRodTipWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    out.copy(this.rodTipLocal);
    return this.anglerGroup.localToWorld(out);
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

  public update(dt: number, movementLocked: boolean, focusPoint: THREE.Vector3 | null): void {
    this.elapsed += dt;

    // Gentle camera orbit with Q / E
    if (this.keys.has('KeyQ')) this.camYaw += 1.75 * dt;
    if (this.keys.has('KeyE')) this.camYaw -= 1.75 * dt;

    if (this.mode === 'WALK') {
      this.updateWalk(dt, movementLocked);
    } else {
      this.updateKayak(dt, movementLocked);
    }

    this.updateRodGeometry();
    this.updateCamera(dt, focusPoint);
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
    if (len > 0.01) {
      inX /= len;
      inZ /= len;
      const cos = Math.cos(this.camYaw);
      const sin = Math.sin(this.camYaw);
      // Camera-relative world movement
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
      this.walkPhase += dt * 11.5;
    } else {
      this.speed = 0;
      this.walkPhase *= Math.max(0, 1 - dt * 8);
    }

    this.position.y = this.world.getWalkHeight(this.position.x, this.position.z);
    this.anglerGroup.position.copy(this.position);
    this.anglerGroup.rotation.set(0, this.yaw, 0);

    // Subtle leg stride
    const swing = this.speed > 0.2 ? Math.sin(this.walkPhase) * 0.45 : 0;
    this.legL.visible = true;
    this.legR.visible = true;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;

    // Docked kayak bobs softly in place
    this.kayakGroup.position.set(
      this.kayakPos.x,
      Math.sin(this.elapsed * 1.9) * 0.045,
      this.kayakPos.z
    );
    this.kayakGroup.rotation.set(
      Math.sin(this.elapsed * 1.3) * 0.02,
      this.kayakYaw,
      Math.cos(this.elapsed * 1.7) * 0.025
    );
    this.paddleGroup.rotation.set(0, 0, 0);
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
    // Water drag
    this.kayakSpeed *= Math.max(0, 1 - dt * (throttle === 0 ? 1.55 : 0.72));
    this.kayakSpeed = clamp(this.kayakSpeed, -4.0, 10.6);

    // Bicycle model turn rate + gentle paddle pivot when nearly stationary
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
      // Gentle bump off shore / dock pilings
      this.kayakSpeed *= -0.25;
    }

    const bob = Math.sin(this.elapsed * 2.0) * 0.05;
    this.kayakPos.y = bob;
    this.position.copy(this.kayakPos);
    this.yaw = this.kayakYaw;
    this.speed = Math.abs(this.kayakSpeed);

    // Sync kayak hull with subtle bank into turns
    this.kayakGroup.position.copy(this.kayakPos);
    this.kayakGroup.rotation.set(
      Math.sin(this.elapsed * 1.4) * 0.025,
      this.kayakYaw,
      -this.kayakSteer * Math.min(1, Math.abs(this.kayakSpeed) / 7) * 0.14 + Math.cos(this.elapsed * 1.8) * 0.02
    );

    // Seat angler inside kayak cockpit
    this.legL.visible = false;
    this.legR.visible = false;
    this.anglerGroup.position.set(this.kayakPos.x, bob - 0.36, this.kayakPos.z);
    this.anglerGroup.rotation.set(0, this.kayakYaw, 0);

    // Animate double-blade paddle while paddling
    const isPaddling = Math.abs(throttle) > 0.1 || Math.abs(steerIn) > 0.1;
    if (isPaddling) {
      this.walkPhase += dt * 5.2;
      this.paddleGroup.rotation.y = Math.sin(this.walkPhase) * 0.55;
      this.paddleGroup.rotation.z = Math.cos(this.walkPhase) * 0.25;
    } else {
      this.paddleGroup.rotation.y *= Math.max(0, 1 - dt * 5);
      this.paddleGroup.rotation.z *= Math.max(0, 1 - dt * 5);
    }

    // Spawn soft kayak wake ripples while moving
    if (this.speed > 1.3) {
      this.wakeTimer -= dt;
      if (this.wakeTimer <= 0) {
        this.wakeTimer = 0.22;
        this.world.spawnSplashRing(
          this.kayakPos.x - fwdX * 1.6,
          this.kayakPos.z - fwdZ * 1.6,
          2.1,
          0xd8eff6
        );
      }
    }
  }

  private updateRodGeometry(): void {
    const pos = this.rodLine.geometry.attributes.position as THREE.BufferAttribute;
    const base = new THREE.Vector3(0.42, 1.15, -0.35);
    const vib = this.rodShake * Math.sin(this.elapsed * 48) * 0.06;

    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const flex = t * t * this.rodBend;
      const x = base.x + t * 0.15 + t * t * this.rodLateral * 0.95 + vib * t;
      const y = base.y + t * 1.68 - flex * 1.25;
      const z = base.z - t * 2.25 - flex * 0.28;
      pos.setXYZ(i, x, y, z);
      if (i === 6) {
        this.rodTipLocal.set(x, y, z);
      }
    }
    pos.needsUpdate = true;
  }

  private updateCamera(dt: number, focusPoint: THREE.Vector3 | null): void {
    // Gently follow kayak yaw behind the stern when moving and not dragging
    if (this.mode === 'KAYAK' && !this.isRightDragging && !this.keys.has('KeyQ') && !this.keys.has('KeyE')) {
      if (this.speed > 1.0 && !focusPoint) {
        this.camYaw = lerpAngle(this.camYaw, this.kayakYaw, Math.min(1, dt * 2.2));
      }
    }

    const backX = Math.sin(this.camYaw);
    const backZ = Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    // Over-the-right-shoulder offset
    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist + (this.mode === 'KAYAK' ? 1.55 : 2.15);
    const shoulderOffset = 1.15;

    const desiredX = this.position.x + backX * horiz + rightX * shoulderOffset;
    const desiredZ = this.position.z + backZ * horiz + rightZ * shoulderOffset;
    const minGroundY = Math.max(this.world.getTerrainHeight(desiredX, desiredZ) + 1.1, 1.35);
    const desiredY = Math.max(minGroundY, this.position.y + vert);

    this.tmpVec.set(desiredX, desiredY, desiredZ);
    this.currentCamPos.lerp(this.tmpVec, Math.min(1, dt * 7.5));

    // Look ahead over the shoulder, blending gently toward the bobber/fish while fishing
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
