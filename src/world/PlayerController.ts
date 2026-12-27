import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VESSEL_MAP, type VesselId } from '../data/gearData';
import {
  buildProceduralBoat,
  type ProceduralBoatRig,
} from '../systems/ProceduralBoats';
import type { LakeWorld } from './LakeWorld';
import {
  buildAnglerModel,
  updateRodFlex,
  type AnglerRig,
} from './PlayerModels';

export type PlayerMode = 'WALK' | 'KAYAK';

export type CharacterModelId = 'boy';
export const CHARACTER_MODELS: Record<CharacterModelId, string> = {
  boy: 'assets/models/characters/boy_hoodie_rigged.glb',
};

const FISHING_ROD_MODEL_URL = 'assets/models/gear/fishing_rod.glb';
const HARBOR_PATROL_MODEL_URL = 'assets/models/boats/rusty_harbor_patrol.glb';

// Tuned from Blender sitting_idle bounds (hips sit at y≈0.53 above feet):
// kayak seat pad top ≈ 0.45 -> -0.08; jon_boat cushion top ≈ 0.60 -> +0.07; harbor_patrol deck standing ≈ +0.58.
const VESSEL_SEAT_Y: Record<VesselId, number> = {
  kayak: -0.08,
  jon_boat: 0.07,
  harbor_patrol: 0.58,
};

const VESSEL_SEAT_Z: Record<VesselId, number> = {
  kayak: 0.12,
  jon_boat: 0.18,
  harbor_patrol: 0.55,
};

const GLB_ROD_LEN = 2.15;

type AnimClipName = 'fishing_idle' | 'fishing_cast' | 'walk' | 'sitting_idle' | 'paddling';

function createWakeRibbonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const vGrad = ctx.createLinearGradient(0, 0, 0, 128);
  vGrad.addColorStop(0, 'rgba(240, 250, 255, 0.0)');
  vGrad.addColorStop(0.14, 'rgba(245, 252, 255, 0.82)');
  vGrad.addColorStop(0.55, 'rgba(220, 242, 248, 0.42)');
  vGrad.addColorStop(1, 'rgba(205, 236, 244, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 64, 128);

  ctx.globalCompositeOperation = 'destination-in';
  const hGrad = ctx.createLinearGradient(0, 0, 64, 0);
  hGrad.addColorStop(0, 'rgba(0,0,0,0)');
  hGrad.addColorStop(0.38, 'rgba(0,0,0,1)');
  hGrad.addColorStop(0.62, 'rgba(0,0,0,1)');
  hGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, 64, 128);

  return new THREE.CanvasTexture(c);
}

function attachBoatWakeRibbons(
  root: THREE.Group,
  sternZ: number,
  spreadX: number
): { wakeLeft: THREE.Mesh; wakeRight: THREE.Mesh; wakeMat: THREE.MeshBasicMaterial } {
  const wakeMat = new THREE.MeshBasicMaterial({
    map: createWakeRibbonTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wakeGeo = new THREE.PlaneGeometry(1.3, 6.2);
  wakeGeo.rotateX(-Math.PI / 2);
  wakeGeo.translate(0, 0, 3.1);

  const wakeLeft = new THREE.Mesh(wakeGeo, wakeMat);
  wakeLeft.position.set(-spreadX, 0.05, sternZ);
  wakeLeft.rotation.y = -0.32;
  root.add(wakeLeft);

  const wakeRight = new THREE.Mesh(wakeGeo, wakeMat);
  wakeRight.position.set(spreadX, 0.05, sternZ);
  wakeRight.rotation.y = 0.32;
  root.add(wakeRight);

  return { wakeLeft, wakeRight, wakeMat };
}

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
 * Over-the-shoulder articulated angler (with async GLB swap behind CHARACTER_MODELS),
 * swappable vessels (procedural kayak / jon_boat + GLB rusty_harbor_patrol),
 * dynamic flexing rod with GLB mount, wave-synced bobbing, V-wake ribbons, and chase camera.
 *
 * Forward direction for yaw = 0 is -Z (straight down the dock toward the deep basin).
 */
export class PlayerController {
  public mode: PlayerMode = 'WALK';

  public readonly anglerGroup: THREE.Group;
  public kayakGroup: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly anglerRig: AnglerRig;
  private activeVesselId: VesselId = 'kayak';
  private maxBoatSpeed: number = VESSEL_MAP.kayak.maxSpeed;
  private boatRig: ProceduralBoatRig;
  private harborPatrolRig: ProceduralBoatRig | null = null;

  // Optional loaded GLB angler, AnimationMixer & bone-attached rod (procedural rig serves as instant fallback)
  private glbAnglerGroup: THREE.Group | null = null;
  private glbAnglerModel: THREE.Object3D | null = null;
  private proceduralFallbackEnabled = false;
  private mixer: THREE.AnimationMixer | null = null;
  private animActions = new Map<AnimClipName, THREE.AnimationAction>();
  private currentAnim: AnimClipName | null = null;
  private isCastAnimPlaying = false;
  private rightHandBone: THREE.Bone | null = null;
  private handRodMount: THREE.Group | null = null;
  private rodMountedOnBone = false;

  private glbRodGroup: THREE.Group | null = null;
  private glbRodTipMarker: THREE.Object3D | null = null;
  private glbRodBaseQuat = new THREE.Quaternion();
  private readonly glbRodFlexEuler = new THREE.Euler();
  private readonly glbRodFlexQuat = new THREE.Quaternion();
  private activeCharacterId: CharacterModelId = 'boy';

  public position = new THREE.Vector3(0, 0.85, 19.5);
  public yaw = 0; // 0 = facing -Z (north out over the lake)
  public speed = 0;

  // Camera orbit & touch return transition state
  private camYaw = 0;
  private camPitch = 0.28;
  private camDist = 8.4;
  private readonly currentCamPos = new THREE.Vector3(1.6, 5.2, 27.5);
  private readonly currentLookAt = new THREE.Vector3(0, 1.8, 13.0);
  private isRightDragging = false;
  private touchOrbitPointerId: number | null = null;
  private lastDragX = 0;
  private lastDragY = 0;
  private wasExternalCam = false;
  private camReturnTimer = 0;

  // Virtual thumbstick input (from TouchControls)
  private virtualStickX = 0;
  private virtualStickY = 0;

  // Vessel bicycle-model physics state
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
  private walkRodBlend = 0;
  private kayakCastBlend = 0;
  private walkPhase = 0;
  private elapsed = 0;

  private readonly keys = new Set<string>();
  private readonly world: LakeWorld;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpWorldQuat = new THREE.Quaternion();
  private readonly tmpAnglerQuat = new THREE.Quaternion();
  private readonly tmpTargetQuat = new THREE.Quaternion();
  private readonly negX = new THREE.Vector3(-1, 0, 0);

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, world: LakeWorld) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;

    const spot = world.getDockKayakSpot();
    this.kayakPos.set(spot.x, 0, spot.z);
    this.kayakYaw = 0;

    this.anglerRig = buildAnglerModel();
    this.setProceduralAnglerVisible(false);
    this.boatRig = buildProceduralBoat('kayak');
    this.anglerGroup = this.anglerRig.root;
    this.kayakGroup = this.boatRig.root;

    this.position.set(0, world.getWalkHeight(0, 19.5), 19.5);
    this.anglerGroup.position.copy(this.position);
    this.kayakGroup.position.copy(this.kayakPos);

    scene.add(this.anglerGroup);
    scene.add(this.kayakGroup);

    this.bindInput();
    void this.preloadCharacterModel(this.activeCharacterId);
    void this.preloadFishingRodModel();
    void this.preloadHarborPatrolModel();
  }

  private setProceduralAnglerVisible(visible: boolean): void {
    this.anglerRig.leftHip.visible = visible;
    this.anglerRig.rightHip.visible = visible;
    for (const child of this.anglerRig.bodyGroup.children) {
      if (child !== this.anglerRig.rodPivot) {
        child.visible = visible;
      }
    }
  }

  private async preloadCharacterModel(id: CharacterModelId): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(CHARACTER_MODELS[id]);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = 1.88 / Math.max(0.01, size.y);

      const wrapper = new THREE.Group();
      model.position.set(-center.x, -box.min.y, -center.z);
      // Orient facing -Z (toward the lake; Mixamo export faces +Z in Three.js Y-up)
      model.rotation.y = Math.PI;
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj instanceof THREE.SkinnedMesh) {
            obj.frustumCulled = false;
          }
        }
        if (obj instanceof THREE.Bone && /RightHand$/i.test(obj.name) && !this.rightHandBone) {
          this.rightHandBone = obj;
        }
      });

      const holder = new THREE.Group();
      holder.add(model);
      holder.scale.setScalar(scale);
      wrapper.add(holder);

      // Keep procedural body/limb meshes hidden while contactShadow and rodPivot remain active
      this.setProceduralAnglerVisible(false);

      this.glbAnglerGroup = wrapper;
      this.glbAnglerModel = model;
      this.anglerGroup.add(wrapper);

      // Set up AnimationMixer with all 5 Mixamo clips
      if (gltf.animations && gltf.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(model);
        for (const clip of gltf.animations) {
          const name = clip.name as AnimClipName;
          const action = mixer.clipAction(clip);
          if (name === 'fishing_cast') {
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = false;
            action.timeScale = 2.1;
          } else {
            action.setLoop(THREE.LoopRepeat, Infinity);
          }
          this.animActions.set(name, action);
        }

        mixer.addEventListener('finished', (e) => {
          const castAction = this.animActions.get('fishing_cast');
          if (e.action === castAction) {
            this.isCastAnimPlaying = false;
            const fallbackClip: AnimClipName =
              this.mode === 'KAYAK' && this.activeVesselId !== 'harbor_patrol'
                ? 'sitting_idle'
                : 'fishing_idle';
            this.fadeToAnim(fallbackClip, 0.22);
          }
        });

        this.mixer = mixer;
        this.fadeToAnim('fishing_idle', 0);
        mixer.update(0);
      }

      if (this.rightHandBone) {
        this.handRodMount = new THREE.Group();
        this.rightHandBone.add(this.handRodMount);
      }

      this.attachRodToBestParent();
    } catch {
      // Only show the procedural angler rig if the rigged GLB actually fails to load
      this.proceduralFallbackEnabled = true;
      this.setProceduralAnglerVisible(true);
    }
  }

  private fadeToAnim(name: AnimClipName, duration = 0.2): void {
    const next = this.animActions.get(name);
    if (!next || this.currentAnim === name) return;

    const prev = this.currentAnim ? this.animActions.get(this.currentAnim) : null;
    next.reset();
    next.setEffectiveWeight(1);
    if (prev && duration > 0) {
      prev.fadeOut(duration);
      next.fadeIn(duration);
    } else if (prev) {
      prev.stop();
    }
    next.play();
    this.currentAnim = name;
  }

  private attachRodToBestParent(): void {
    if (!this.glbRodGroup) return;

    if (this.handRodMount && this.rightHandBone && this.glbAnglerModel) {
      // Orient the mount once in fishing_idle pose so the flipped (-X) rod tip
      // points forward (-Z in anglerGroup space) and ~38° upward over the water.
      this.anglerGroup.updateMatrixWorld(true);
      const boneWorldQuat = this.rightHandBone.getWorldQuaternion(new THREE.Quaternion());
      const boneWorldScale = this.rightHandBone.getWorldScale(new THREE.Vector3());
      const anglerWorldQuat = this.anglerGroup.getWorldQuaternion(new THREE.Quaternion());

      const desiredDir = new THREE.Vector3(0.04, 0.62, -0.78)
        .normalize()
        .applyQuaternion(anglerWorldQuat);
      const targetWorldQuat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(-1, 0, 0),
        desiredDir
      );
      const localMountQuat = boneWorldQuat.clone().invert().multiply(targetWorldQuat);

      this.handRodMount.quaternion.copy(localMountQuat);
      this.handRodMount.scale.set(
        1 / Math.max(0.001, boneWorldScale.x),
        1 / Math.max(0.001, boneWorldScale.y),
        1 / Math.max(0.001, boneWorldScale.z)
      );

      this.glbRodBaseQuat.identity();
      this.glbRodGroup.quaternion.identity();
      this.glbRodGroup.position.set(0, 0, 0);
      this.handRodMount.add(this.glbRodGroup);
      this.rodMountedOnBone = true;
    } else {
      const rodAxis = new THREE.Vector3(0.04, 0.58, -0.81).normalize();
      this.glbRodBaseQuat.setFromUnitVectors(new THREE.Vector3(-1, 0, 0), rodAxis);
      this.glbRodGroup.quaternion.copy(this.glbRodBaseQuat);
      this.glbRodGroup.position.set(0, 0, 0);
      this.anglerRig.rodPivot.add(this.glbRodGroup);
      this.rodMountedOnBone = false;
    }
  }

  private async preloadFishingRodModel(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(FISHING_ROD_MODEL_URL);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());

      // Verified via vertex inspection: handle+reel sit near max.x, thin tip sits at min.x.
      // Shift handle/grip to origin (0,0,0) so the tip extends along -X.
      const scale = GLB_ROD_LEN / Math.max(0.01, size.x);
      const orient = new THREE.Group();
      const center = box.getCenter(new THREE.Vector3());
      model.position.set(-box.max.x + 0.18, -center.y, -center.z);
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
        }
      });
      orient.add(model);
      orient.scale.setScalar(scale);

      const holder = new THREE.Group();
      holder.add(orient);

      const tipMarker = new THREE.Object3D();
      tipMarker.position.set(-GLB_ROD_LEN, 0, 0);
      holder.add(tipMarker);

      // Hide procedural rod meshes inside rodPivot
      for (const child of this.anglerRig.rodPivot.children) {
        child.visible = false;
      }

      this.glbRodGroup = holder;
      this.glbRodTipMarker = tipMarker;
      this.attachRodToBestParent();
    } catch {
      // Keep procedural flexing rod as graceful fallback
    }
  }

  private async preloadHarborPatrolModel(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(HARBOR_PATROL_MODEL_URL);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      // Raw boat is longest along X; scale longest axis to ~6.0 world units
      const longest = Math.max(0.01, size.x, size.z);
      const scale = 6.0 / longest;

      const root = new THREE.Group();
      const hullGroup = new THREE.Group();
      root.add(hullGroup);

      const inner = new THREE.Group();
      model.position.set(-center.x, -box.min.y, -center.z);
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      inner.add(model);
      // Rotate Y so bow/stern aligns along Z (-Z forward)
      if (size.x >= size.z) {
        inner.rotation.y = Math.PI / 2;
      }
      inner.scale.setScalar(scale);
      // Seat hull cleanly into waterline
      inner.position.y = -0.16;
      hullGroup.add(inner);

      const propOrPaddle = new THREE.Group();
      hullGroup.add(propOrPaddle);

      const wake = attachBoatWakeRibbons(root, 3.05, 0.9);
      this.harborPatrolRig = {
        root,
        hullGroup,
        propOrPaddle,
        ...wake,
        isMotorized: true,
      };

      // If player already selected harbor_patrol while loading, swap in immediately
      if (this.activeVesselId === 'harbor_patrol') {
        this.applyBoatRig(this.harborPatrolRig);
      }
    } catch {
      // Keep jon_boat fallback if GLB fails to load
    }
  }

  private applyBoatRig(nextRig: ProceduralBoatRig): void {
    if (this.boatRig === nextRig) return;
    this.scene.remove(this.boatRig.root);
    this.boatRig = nextRig;
    this.kayakGroup = nextRig.root;
    this.kayakGroup.position.copy(this.kayakPos);
    this.kayakGroup.rotation.set(0, this.kayakYaw, 0);
    this.scene.add(this.kayakGroup);
  }

  public setVessel(vesselId: VesselId): void {
    this.activeVesselId = vesselId;
    this.maxBoatSpeed = VESSEL_MAP[vesselId].maxSpeed;

    if (vesselId === 'harbor_patrol') {
      if (this.harborPatrolRig) {
        this.applyBoatRig(this.harborPatrolRig);
      } else {
        // Clean temporary fallback until rusty_harbor_patrol.glb finishes loading
        this.applyBoatRig(buildProceduralBoat('jon_boat', { trollingMotor: true }));
      }
    } else if (vesselId === 'jon_boat') {
      this.applyBoatRig(buildProceduralBoat('jon_boat', { trollingMotor: true }));
    } else {
      this.applyBoatRig(buildProceduralBoat('kayak'));
    }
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
        return;
      }
      // Single-finger touch drag on the canvas smoothly orbits the chase camera
      if (
        e.pointerType === 'touch' &&
        this.touchOrbitPointerId === null &&
        e.target instanceof HTMLCanvasElement
      ) {
        this.touchOrbitPointerId = e.pointerId;
        this.lastDragX = e.clientX;
        this.lastDragY = e.clientY;
      }
    });
    window.addEventListener('pointermove', (e) => {
      const isTouchOrbit =
        e.pointerType === 'touch' && e.pointerId === this.touchOrbitPointerId;
      if (!this.isRightDragging && !isTouchOrbit) return;
      const dx = e.clientX - this.lastDragX;
      const dy = e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.camYaw -= dx * 0.0055;
      this.camPitch = clamp(this.camPitch + dy * 0.0038, 0.14, 0.78);
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) this.isRightDragging = false;
      if (e.pointerId === this.touchOrbitPointerId) this.touchOrbitPointerId = null;
    });
    window.addEventListener('pointercancel', (e) => {
      if (e.pointerId === this.touchOrbitPointerId) this.touchOrbitPointerId = null;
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
    const nextRelease = clamp(releasePulse01, 0, 1);
    if (nextRelease > 0.65 && this.castRelease <= 0.65 && this.animActions.has('fishing_cast')) {
      this.isCastAnimPlaying = true;
      this.fadeToAnim('fishing_cast', 0.14);
    }
    this.castCharge = clamp(charge01, 0, 1);
    this.castRelease = nextRelease;
  }

  public getRodTipWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    if (this.glbRodGroup && this.glbRodTipMarker && this.glbRodGroup.visible) {
      this.anglerGroup.updateMatrixWorld(true);
      this.glbRodTipMarker.getWorldPosition(out);
      out.y -= this.rodBend * 0.55;
      return out;
    }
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

  public setVirtualStick(x: number, y: number): void {
    this.virtualStickX = clamp(x, -1, 1);
    this.virtualStickY = clamp(y, -1, 1);
  }

  public getSteerInput(): number {
    let s = this.virtualStickX;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) s -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) s += 1;
    return clamp(s, -1, 1);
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

    if (this.mixer) {
      this.mixer.update(dt);
    }

    updateRodFlex(this.anglerRig, this.rodBend, this.rodLateral, this.rodShake, this.elapsed);

    if (this.glbRodGroup) {
      const vib = this.rodShake * Math.sin(this.elapsed * 28) * 0.03;
      this.glbRodFlexEuler.set(
        this.rodBend * -0.45 + vib,
        0,
        this.rodLateral * -0.22
      );
      this.glbRodFlexQuat.setFromEuler(this.glbRodFlexEuler);
      this.glbRodGroup.quaternion.copy(this.glbRodBaseQuat).multiply(this.glbRodFlexQuat);

      // Smoothly blend rod carry angle when walking or casting from a boat
      const targetWalkBlend = this.currentAnim === 'walk' ? 1 : 0;
      const targetKayakBlend = this.mode === 'KAYAK' && this.glbRodGroup.visible ? 1 : 0;
      this.walkRodBlend = lerp(this.walkRodBlend, targetWalkBlend, Math.min(1, dt * 8));
      this.kayakCastBlend = lerp(this.kayakCastBlend, targetKayakBlend, Math.min(1, dt * 8));

      if (
        this.glbRodGroup.visible &&
        this.rodMountedOnBone &&
        this.handRodMount &&
        (this.walkRodBlend > 0.001 || this.kayakCastBlend > 0.001)
      ) {
        this.anglerGroup.updateMatrixWorld(true);
        this.anglerGroup.getWorldQuaternion(this.tmpAnglerQuat);
        this.handRodMount.getWorldQuaternion(this.tmpWorldQuat);
        this.tmpWorldQuat.invert();

        if (this.walkRodBlend > 0.001) {
          // Carry rod angled safely upward/forward (~52° up) so it clears dock & grass
          this.tmpDir.set(0.12, 0.79, -0.6).normalize().applyQuaternion(this.tmpAnglerQuat);
          this.tmpTargetQuat.setFromUnitVectors(this.negX, this.tmpDir);
          this.tmpTargetQuat.premultiply(this.tmpWorldQuat);
          this.glbRodGroup.quaternion.slerp(this.tmpTargetQuat, this.walkRodBlend);
        }

        if (this.kayakCastBlend > 0.001) {
          // Keep kayak rod aimed cleanly forward over the bow (-Z), no left-shoulder swing
          const lift = clamp(
            0.6 + this.castCharge * 0.45 - this.castRelease * 0.35 - this.rodBend * 0.25 + vib * 0.5,
            0.18,
            1.15
          );
          const lat = 0.05 + this.rodLateral * 0.28;
          this.tmpDir.set(lat, lift, -0.82).normalize().applyQuaternion(this.tmpAnglerQuat);
          this.tmpTargetQuat.setFromUnitVectors(this.negX, this.tmpDir);
          this.tmpTargetQuat.premultiply(this.tmpWorldQuat);
          this.glbRodGroup.quaternion.slerp(this.tmpTargetQuat, this.kayakCastBlend);
        }
      }

      if (!this.rodMountedOnBone) {
        // Sync local fallback fishing line anchor directly to the flipped (-X) rod tip
        this.anglerRig.rodTipLocal
          .set(-GLB_ROD_LEN, 0, 0)
          .applyQuaternion(this.glbRodGroup.quaternion)
          .add(this.glbRodGroup.position);
        this.anglerRig.rodTipLocal.y -= this.rodBend * 0.55;
      }
    }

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
      inX += this.virtualStickX;
      inZ += this.virtualStickY;
    }

    const len = Math.hypot(inX, inZ);
    const isMoving = len > 0.08;
    if (isMoving) {
      const mag = Math.min(1, len);
      inX /= len;
      inZ /= len;
      const cos = Math.cos(this.camYaw);
      const sin = Math.sin(this.camYaw);
      const wx = inX * cos + inZ * sin;
      const wz = -inX * sin + inZ * cos;

      const moveSpeed = 7.4 * mag;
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

    // Articulated legs + natural knee bend (procedural fallback only)
    if (this.proceduralFallbackEnabled) {
      this.anglerRig.leftHip.visible = true;
      this.anglerRig.rightHip.visible = true;
    }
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

    if (this.glbAnglerGroup) {
      if (this.mixer) {
        this.glbAnglerGroup.position.set(0, 0, 0);
        this.glbAnglerGroup.rotation.set(0, 0, 0);
        if (isMoving) {
          this.isCastAnimPlaying = false;
          this.fadeToAnim('walk', 0.18);
        } else if (!this.isCastAnimPlaying) {
          this.fadeToAnim('fishing_idle', 0.22);
        }
        if (this.glbRodGroup) this.glbRodGroup.visible = true;
      } else {
        this.glbAnglerGroup.position.set(0, breath + walkBob, 0);
        this.glbAnglerGroup.rotation.set(
          castPitch * 0.55,
          0,
          isMoving ? Math.sin(this.walkPhase) * 0.04 : Math.sin(this.elapsed * 1.3) * 0.012
        );
      }
    }

    // Natural head balance
    this.anglerRig.headGroup.rotation.set(-castPitch * 0.45, Math.sin(this.elapsed * 0.9) * 0.05, 0);

    // Arms hold fishing rod cleanly; right arm swings back on cast charge & snaps forward on release
    const rodSwingX = this.castCharge * 0.82 - this.castRelease * 0.48;
    this.anglerRig.rightShoulder.rotation.set(lerp(this.anglerRig.rightShoulder.rotation.x, 0.95 - rodSwingX, dt * 12), 0, -0.1);
    this.anglerRig.rightForearm.rotation.set(0.35 + this.castCharge * 0.35, 0, 0);

    const leftArmSwing = isMoving ? -stride * 0.32 : 0.14;
    this.anglerRig.leftShoulder.rotation.set(0.38 + leftArmSwing, 0, 0.12);
    this.anglerRig.leftForearm.rotation.set(0.32, 0, 0);

    // Rod pivot tracks right hand (lowered to hip/chest height for boy_hoodie.glb)
    if (this.glbAnglerGroup) {
      this.anglerRig.rodPivot.position.set(0.32, 0.12, -0.18);
    } else {
      this.anglerRig.rodPivot.position.set(0.36, 0.38, -0.34);
    }
    this.anglerRig.rodPivot.rotation.set(
      rodSwingX,
      0,
      this.rodLateral * -0.16
    );

    // Docked vessel bobs gently on actual surface waves (hide paddle when stowed/idle)
    this.applyKayakWavePose(0);
    if (!this.boatRig.isMotorized) {
      this.boatRig.propOrPaddle.visible = false;
    }
    this.boatRig.wakeMat.opacity = 0;
  }

  private updateKayak(dt: number, movementLocked: boolean): void {
    let throttle = 0;
    let steerIn = 0;
    if (!movementLocked) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steerIn += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steerIn -= 1;
      throttle = clamp(throttle - this.virtualStickY, -1, 1);
      steerIn = clamp(steerIn - this.virtualStickX, -1, 1);
    }

    // Smooth steering angle + bicycle-model yaw rate (weighty natural arcs, NO strafing)
    const targetSteer = steerIn * 0.62;
    this.kayakSteer += (targetSteer - this.kayakSteer) * Math.min(1, dt * 6.5);

    const accel = throttle > 0 ? 9.5 : throttle < 0 ? 5.2 : 0;
    this.kayakSpeed += throttle * accel * dt;
    this.kayakSpeed *= Math.max(0, 1 - dt * (throttle === 0 ? 1.55 : 0.72));
    this.kayakSpeed = clamp(this.kayakSpeed, -4.5, this.maxBoatSpeed);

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

    const seatY = VESSEL_SEAT_Y[this.activeVesselId];
    const seatZ = VESSEL_SEAT_Z[this.activeVesselId];
    const fwdXSeat = -Math.sin(this.kayakYaw);
    const fwdZSeat = -Math.cos(this.kayakYaw);
    this.anglerGroup.position.set(
      this.kayakPos.x - fwdXSeat * seatZ,
      waveY + (this.glbAnglerGroup ? seatY : -0.34),
      this.kayakPos.z - fwdZSeat * seatZ
    );
    this.anglerGroup.rotation.set(0, this.kayakYaw, bank * 0.65);

    const breath = Math.sin(this.elapsed * 2.0) * 0.015;
    const isMovingBoat = !movementLocked && (Math.abs(throttle) > 0.08 || Math.abs(steerIn) > 0.08);
    const isPaddling = isMovingBoat && !this.boatRig.isMotorized;
    const castPitch = -this.castCharge * 0.22 + this.castRelease * 0.18;

    this.anglerRig.bodyGroup.position.y = 0.84 + breath;

    if (this.glbAnglerGroup) {
      if (this.mixer) {
        this.glbAnglerGroup.position.set(0, 0, 0);
        this.glbAnglerGroup.rotation.set(0, 0, 0);
        if (isPaddling) {
          this.isCastAnimPlaying = false;
          this.fadeToAnim('paddling', 0.2);
          if (this.glbRodGroup) this.glbRodGroup.visible = false;
        } else if (this.isCastAnimPlaying) {
          if (this.glbRodGroup) this.glbRodGroup.visible = true;
        } else {
          const idleClip: AnimClipName =
            this.activeVesselId === 'harbor_patrol' ? 'fishing_idle' : 'sitting_idle';
          this.fadeToAnim(idleClip, 0.22);
          if (this.glbRodGroup) this.glbRodGroup.visible = true;
        }
      } else {
        this.glbAnglerGroup.position.set(0, breath, 0);
        this.glbAnglerGroup.rotation.set(
          isPaddling ? 0.08 : castPitch * 0.5,
          isPaddling ? Math.sin(this.paddlePhase) * 0.12 : 0,
          0
        );
      }
    }

    if (this.boatRig.isMotorized) {
      // Spin trolling motor prop proportional to speed; angler stays ready on rod
      if (this.speed > 0.15) {
        this.boatRig.propOrPaddle.rotation.z += dt * (4 + this.speed * 2.5);
      }

      const rodSwingX = this.castCharge * 0.78 - this.castRelease * 0.45;
      this.anglerRig.bodyGroup.rotation.set(castPitch, 0, 0);
      this.anglerRig.headGroup.rotation.set(-castPitch * 0.4, 0, 0);

      this.anglerRig.rightShoulder.rotation.set(lerp(this.anglerRig.rightShoulder.rotation.x, 0.95 - rodSwingX, dt * 12), 0, -0.1);
      this.anglerRig.rightForearm.rotation.set(0.35 + this.castCharge * 0.35, 0, 0);
      this.anglerRig.leftShoulder.rotation.set(0.42, 0, 0.14);
      this.anglerRig.leftForearm.rotation.set(0.34, 0, 0);

      if (this.glbAnglerGroup) {
        this.anglerRig.rodPivot.position.set(0.32, 0.12, -0.18);
      } else {
        this.anglerRig.rodPivot.position.set(0.36, 0.38, -0.34);
      }
      this.anglerRig.rodPivot.rotation.set(rodSwingX, 0, this.rodLateral * -0.16);
    } else if (isPaddling) {
      // Show & animate paddle only while actively moving/paddling
      this.boatRig.propOrPaddle.visible = true;
      const strokeDir = throttle < 0 ? -1 : 1;
      const strokeRate = 2.6 + Math.min(3.8, this.speed * 0.4);
      this.paddlePhase += dt * strokeRate * strokeDir;

      const yawSwing = Math.sin(this.paddlePhase) * 0.56;
      const dipTilt = Math.cos(this.paddlePhase) * 0.34;
      this.boatRig.propOrPaddle.position.set(0, 0.96, -0.48);
      this.boatRig.propOrPaddle.rotation.set(0.18, yawSwing, dipTilt);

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
      // Hide paddle bar while stopped/idle/casting so it never cuts across the angler's back
      this.boatRig.propOrPaddle.visible = false;

      const rodSwingX = this.castCharge * 0.78 - this.castRelease * 0.45;
      this.anglerRig.bodyGroup.rotation.set(castPitch, 0, 0);
      this.anglerRig.headGroup.rotation.set(-castPitch * 0.4, 0, 0);

      this.anglerRig.rightShoulder.rotation.set(lerp(this.anglerRig.rightShoulder.rotation.x, 0.95 - rodSwingX, dt * 12), 0, -0.1);
      this.anglerRig.rightForearm.rotation.set(0.35 + this.castCharge * 0.35, 0, 0);
      this.anglerRig.leftShoulder.rotation.set(0.42, 0, 0.14);
      this.anglerRig.leftForearm.rotation.set(0.34, 0, 0);

      if (this.glbAnglerGroup) {
        this.anglerRig.rodPivot.position.set(0.32, 0.12, -0.18);
      } else {
        this.anglerRig.rodPivot.position.set(0.36, 0.38, -0.34);
      }
      this.anglerRig.rodPivot.rotation.set(rodSwingX, 0, this.rodLateral * -0.16);
    }

    // Crisp V-wake foam ribbons trailing behind the stern proportional to speed
    const wakeStrength = clamp((this.speed - 0.8) / 8.0, 0, 1);
    this.boatRig.wakeMat.opacity = wakeStrength * 0.68;
    const wakeScaleZ = 0.38 + wakeStrength * 0.85;
    const wakeScaleX = 0.65 + wakeStrength * 0.45;
    this.boatRig.wakeLeft.scale.set(wakeScaleX, 1, wakeScaleZ);
    this.boatRig.wakeRight.scale.set(wakeScaleX, 1, wakeScaleZ);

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
    this.boatRig.hullGroup.rotation.set(pitch, 0, waveRoll + bankRoll);
    return hCenter;
  }

  private updateCamera(
    dt: number,
    focusPoint: THREE.Vector3 | null,
    externalCam: { pos: THREE.Vector3; lookAt: THREE.Vector3 } | null = null
  ): void {
    if (externalCam) {
      this.wasExternalCam = true;
      this.camReturnTimer = 0;
      this.currentCamPos.lerp(externalCam.pos, Math.min(1, dt * 5.8));
      this.currentLookAt.lerp(externalCam.lookAt, Math.min(1, dt * 7.2));
      this.camera.position.copy(this.currentCamPos);
      this.camera.lookAt(this.currentLookAt);
      return;
    }

    // Smooth upward arc when returning from underwater lure camera back to boat/angler
    if (this.wasExternalCam) {
      this.wasExternalCam = false;
      this.camReturnTimer = 0.65;
      this.currentCamPos.y = Math.max(this.currentCamPos.y, 1.35);
    }

    let returnArcLift = 0;
    if (this.camReturnTimer > 0) {
      this.camReturnTimer = Math.max(0, this.camReturnTimer - dt);
      returnArcLift = Math.sin((this.camReturnTimer / 0.65) * Math.PI) * 1.45;
    }

    if (
      this.mode === 'KAYAK' &&
      !this.isRightDragging &&
      this.touchOrbitPointerId === null &&
      !this.keys.has('KeyQ') &&
      !this.keys.has('KeyE')
    ) {
      if (this.speed > 1.0 && !focusPoint) {
        this.camYaw = lerpAngle(this.camYaw, this.kayakYaw, Math.min(1, dt * 2.2));
      }
    }

    const backX = Math.sin(this.camYaw);
    const backZ = Math.cos(this.camYaw);
    const rightX = Math.cos(this.camYaw);
    const rightZ = -Math.sin(this.camYaw);

    const effectiveDist = this.mode === 'KAYAK' ? Math.max(this.camDist, 9.2) : this.camDist;
    const horiz = Math.cos(this.camPitch) * effectiveDist;
    const vert = Math.sin(this.camPitch) * effectiveDist + 2.15;
    const shoulderOffset = 1.15;

    const desiredX = this.position.x + backX * horiz + rightX * shoulderOffset;
    const desiredZ = this.position.z + backZ * horiz + rightZ * shoulderOffset;
    const minGroundY = Math.max(this.world.getTerrainHeight(desiredX, desiredZ) + 1.1, 1.35);
    const desiredY = Math.max(minGroundY, this.position.y + vert + returnArcLift);

    this.tmpVec.set(desiredX, desiredY, desiredZ);
    this.currentCamPos.lerp(this.tmpVec, Math.min(1, dt * 7.5));

    // Smooth radial clearance over the kayak & rear milk crate when returning from underwater lure cam
    if (this.mode === 'KAYAK') {
      const horizToBoat = Math.hypot(
        this.currentCamPos.x - this.position.x,
        this.currentCamPos.z - this.position.z
      );
      const clearance = clamp(1 - (horizToBoat - 2.6) / 2.8, 0, 1);
      if (clearance > 0) {
        const safeY = this.position.y + 2.45 * clearance + 1.35 * (1 - clearance);
        this.currentCamPos.y = Math.max(this.currentCamPos.y, safeY);
      }
    }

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
