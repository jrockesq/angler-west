import * as THREE from 'three';

export interface AnglerRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  leftShoulder: THREE.Group;
  leftForearm: THREE.Group;
  rightShoulder: THREE.Group;
  rightForearm: THREE.Group;
  rodPivot: THREE.Group;
  rodSegments: THREE.Mesh[];
  rodGuides: THREE.Mesh[];
  rodTipLocal: THREE.Vector3;
  contactShadow: THREE.Mesh;
}

export interface KayakRig {
  root: THREE.Group;
  hullGroup: THREE.Group;
  paddlePivot: THREE.Group;
  wakeLeft: THREE.Mesh;
  wakeRight: THREE.Mesh;
  wakeMat: THREE.MeshBasicMaterial;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 18, 22, 0.48)');
  grad.addColorStop(0.55, 'rgba(10, 18, 22, 0.22)');
  grad.addColorStop(1, 'rgba(10, 18, 22, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function createWakeRibbonTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  // Fade from bright near stern (top/v=0) to transparent aft (bottom/v=1)
  const vGrad = ctx.createLinearGradient(0, 0, 0, 128);
  vGrad.addColorStop(0, 'rgba(240, 250, 255, 0.0)');
  vGrad.addColorStop(0.14, 'rgba(245, 252, 255, 0.82)');
  vGrad.addColorStop(0.55, 'rgba(220, 242, 248, 0.42)');
  vGrad.addColorStop(1, 'rgba(205, 236, 244, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 64, 128);

  // Soft horizontal feathering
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

const UP = new THREE.Vector3(0, 1, 0);
const tmpStart = new THREE.Vector3();
const tmpEnd = new THREE.Vector3();
const tmpDir = new THREE.Vector3();

/**
 * Builds a crisp, proportioned low-poly angler with canvas bucket hat,
 * sunglasses, olive fishing vest over warm red flannel, hip waders/rolled pants,
 * sturdy boots, articulated limbs, contact shadow, and detailed flexing rod.
 */
export function buildAnglerModel(): AnglerRig {
  const root = new THREE.Group();

  // Shared flat-shaded materials for low draw-call feel & cohesive Angler West palette
  const shirtMat = new THREE.MeshStandardMaterial({ color: 0xb94737, roughness: 0.82, flatShading: true });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0x4f6344, roughness: 0.86, flatShading: true });
  const vestPocketMat = new THREE.MeshStandardMaterial({ color: 0x425438, roughness: 0.88, flatShading: true });
  const beltMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1e, roughness: 0.9, flatShading: true });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a84e, roughness: 0.45, metalness: 0.65, flatShading: true });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x344a58, roughness: 0.86, flatShading: true });
  const cuffMat = new THREE.MeshStandardMaterial({ color: 0x526b7a, roughness: 0.86, flatShading: true });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x2f241c, roughness: 0.9, flatShading: true });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0x16191c, roughness: 0.95, flatShading: true });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xefc7a0, roughness: 0.78, flatShading: true });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0xa28862, roughness: 0.9, flatShading: true });
  const hatBandMat = new THREE.MeshStandardMaterial({ color: 0x2e3b2f, roughness: 0.9, flatShading: true });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x18222b, roughness: 0.28, metalness: 0.7, flatShading: true });

  // Soft contact shadow directly under boots
  const shadowMat = new THREE.MeshBasicMaterial({
    map: createContactShadowTexture(),
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(new THREE.CircleGeometry(0.56, 16), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.028;
  root.add(contactShadow);

  // Articulated legs (origin at hip height ~0.82)
  const buildLeg = (side: -1 | 1): { hip: THREE.Group; knee: THREE.Group } => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.16, 0.82, 0);

    const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.25), pantsMat);
    thigh.position.y = -0.19;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.39, 0);
    hip.add(knee);

    // Rolled wader cuff
    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.27), cuffMat);
    cuff.position.y = -0.02;
    knee.add(cuff);

    const shin = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.34, 0.22), pantsMat);
    shin.position.y = -0.2;
    shin.castShadow = true;
    knee.add(shin);

    // Sturdy boot
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.34), bootMat);
    boot.position.set(0, -0.37, -0.05);
    boot.castShadow = true;
    knee.add(boot);

    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.05, 0.36), soleMat);
    sole.position.set(0, -0.43, -0.05);
    knee.add(sole);

    return { hip, knee };
  };

  const legL = buildLeg(-1);
  const legR = buildLeg(1);
  root.add(legL.hip, legR.hip);

  // Pelvis / Upper Body Pivot (for breathing, walk bob, & cast lean)
  const bodyGroup = new THREE.Group();
  bodyGroup.position.set(0, 0.84, 0);
  root.add(bodyGroup);

  // Belt + brass buckle
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.1, 0.38), beltMat);
  belt.position.y = 0.04;
  bodyGroup.add(belt);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.05), brassMat);
  buckle.position.set(0, 0.04, -0.19);
  bodyGroup.add(buckle);

  // Warm red flannel shirt core
  const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.72, 0.35), shirtMat);
  shirt.position.y = 0.42;
  shirt.castShadow = true;
  bodyGroup.add(shirt);

  // Olive fishing vest layered over flannel (left/right front panels + back)
  const vestBack = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.62, 0.14), vestMat);
  vestBack.position.set(0, 0.42, 0.13);
  vestBack.castShadow = true;
  bodyGroup.add(vestBack);

  const vestSideGeo = new THREE.BoxGeometry(0.25, 0.6, 0.31);
  const vestL = new THREE.Mesh(vestSideGeo, vestMat);
  vestL.position.set(-0.2, 0.42, -0.03);
  vestL.castShadow = true;
  bodyGroup.add(vestL);

  const vestR = new THREE.Mesh(vestSideGeo, vestMat);
  vestR.position.set(0.2, 0.42, -0.03);
  vestR.castShadow = true;
  bodyGroup.add(vestR);

  // 4 front tackle vest pocket boxes
  const pocketSmall = new THREE.BoxGeometry(0.15, 0.12, 0.06);
  const pocketLow = new THREE.BoxGeometry(0.17, 0.15, 0.07);
  for (const sx of [-1, 1]) {
    const pTop = new THREE.Mesh(pocketSmall, vestPocketMat);
    pTop.position.set(sx * 0.19, 0.54, -0.2);
    bodyGroup.add(pTop);
    const pBot = new THREE.Mesh(pocketLow, vestPocketMat);
    pBot.position.set(sx * 0.19, 0.28, -0.205);
    bodyGroup.add(pBot);
  }

  // Collar lapels
  const collarGeo = new THREE.BoxGeometry(0.16, 0.1, 0.14);
  for (const sx of [-1, 1]) {
    const col = new THREE.Mesh(collarGeo, shirtMat);
    col.position.set(sx * 0.12, 0.78, -0.05);
    col.rotation.z = sx * -0.22;
    bodyGroup.add(col);
  }

  // Subtle back backpack pouch / landing net strap detail on rear of vest
  const rearPouch = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.1), vestPocketMat);
  rearPouch.position.set(0, 0.28, 0.23);
  bodyGroup.add(rearPouch);

  // Head & Canvas Bucket / Boonie Hat
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.82, 0);
  bodyGroup.add(headGroup);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.14, 7), skinMat);
  neck.position.y = 0.04;
  headGroup.add(neck);

  const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.25, 0), skinMat);
  head.position.y = 0.24;
  head.scale.set(0.95, 1.02, 0.96);
  head.castShadow = true;
  headGroup.add(head);

  // Dark sunglasses + visor shadow strip facing -Z
  const glasses = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.09, 0.08), glassMat);
  glasses.position.set(0, 0.25, -0.22);
  headGroup.add(glasses);

  // Canvas bucket/boonie hat
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.56, 0.06, 10), hatMat);
  brim.position.set(0, 0.38, -0.01);
  brim.rotation.x = 0.05;
  brim.castShadow = true;
  headGroup.add(brim);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.29, 0.075, 9), hatBandMat);
  band.position.y = 0.43;
  headGroup.add(band);

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.27, 0.23, 9), hatMat);
  crown.position.y = 0.55;
  crown.castShadow = true;
  headGroup.add(crown);

  // Articulated Arms
  const buildArm = (side: -1 | 1): { shoulder: THREE.Group; forearm: THREE.Group } => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.41, 0.68, 0);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, 0.19), shirtMat);
    upper.position.y = -0.14;
    upper.castShadow = true;
    shoulder.add(upper);

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.3, 0);
    shoulder.add(forearm);

    const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), shirtMat);
    cuff.position.y = -0.07;
    forearm.add(cuff);

    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.22, 0.13), skinMat);
    lower.position.y = -0.21;
    lower.castShadow = true;
    forearm.add(lower);

    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, 0.14), skinMat);
    hand.position.set(0, -0.32, -0.02);
    forearm.add(hand);

    return { shoulder, forearm };
  };

  const armL = buildArm(-1);
  const armR = buildArm(1);
  bodyGroup.add(armL.shoulder, armR.shoulder);

  // Upgraded 3D Fishing Rod (attached to bodyGroup near right hand)
  const rodPivot = new THREE.Group();
  rodPivot.position.set(0.36, 0.36, -0.32);
  bodyGroup.add(rodPivot);

  const corkMat = new THREE.MeshStandardMaterial({ color: 0xc8a372, roughness: 0.92, flatShading: true });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xcfd8de, roughness: 0.35, metalness: 0.78, flatShading: true });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x35424c, roughness: 0.45, metalness: 0.65, flatShading: true });
  const blankMat = new THREE.MeshStandardMaterial({ color: 0x2c3842, roughness: 0.5, metalness: 0.35 });

  // Cork grip handle aligned along rod launch direction
  const gripAxis = new THREE.Vector3(0.06, 0.58, -0.81).normalize();
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.62, 7), corkMat);
  grip.position.copy(gripAxis).multiplyScalar(0.12);
  grip.quaternion.setFromUnitVectors(UP, gripAxis);
  rodPivot.add(grip);

  // Butt cap
  const buttCap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 7), darkMetalMat);
  buttCap.position.copy(gripAxis).multiplyScalar(-0.19);
  buttCap.quaternion.setFromUnitVectors(UP, gripAxis);
  rodPivot.add(buttCap);

  // Metallic reel seat + spinning reel underneath handle
  const reelSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.16, 7), metalMat);
  reelSeat.position.copy(gripAxis).multiplyScalar(0.28);
  reelSeat.quaternion.setFromUnitVectors(UP, gripAxis);
  rodPivot.add(reelSeat);

  const reelStem = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.14, 0.05), darkMetalMat);
  reelStem.position.set(0.02, 0.09, -0.2);
  rodPivot.add(reelStem);

  const reelBody = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.09, 8), darkMetalMat);
  reelBody.rotation.z = Math.PI / 2;
  reelBody.position.set(0.02, 0.01, -0.21);
  rodPivot.add(reelBody);

  const reelSpool = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.11, 8), metalMat);
  reelSpool.rotation.x = Math.PI / 2;
  reelSpool.position.set(0.02, 0.03, -0.29);
  rodPivot.add(reelSpool);

  const crank = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.025, 0.025), metalMat);
  crank.position.set(-0.07, 0.01, -0.2);
  rodPivot.add(crank);

  // 6 flexing blank segments + 5 metallic eyelet guide rings
  const segGeo = new THREE.CylinderGeometry(1, 1.18, 1, 6);
  const guideGeo = new THREE.TorusGeometry(1, 0.24, 5, 8);
  const rodSegments: THREE.Mesh[] = [];
  const rodGuides: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const seg = new THREE.Mesh(segGeo, blankMat);
    rodPivot.add(seg);
    rodSegments.push(seg);

    if (i < 5) {
      const guide = new THREE.Mesh(guideGeo, metalMat);
      rodPivot.add(guide);
      rodGuides.push(guide);
    }
  }

  return {
    root,
    bodyGroup,
    headGroup,
    leftHip: legL.hip,
    leftKnee: legL.knee,
    rightHip: legR.hip,
    rightKnee: legR.knee,
    leftShoulder: armL.shoulder,
    leftForearm: armL.forearm,
    rightShoulder: armR.shoulder,
    rightForearm: armR.forearm,
    rodPivot,
    rodSegments,
    rodGuides,
    rodTipLocal: new THREE.Vector3(0.12, 1.65, -2.3),
    contactShadow,
  };
}

/**
 * Updates the flexing 6-segment rod blank and eyelet rings inside rodPivot space.
 */
export function updateRodFlex(
  rig: AnglerRig,
  bend01: number,
  lateral: number,
  shake: number,
  elapsed: number
): void {
  const vib = shake * Math.sin(elapsed * 48) * 0.055;
  const pts: THREE.Vector3[] = [];
  const start = new THREE.Vector3(0.02, 0.21, -0.28);

  for (let i = 0; i < 7; i++) {
    const t = i / 6;
    const flex = t * t * bend01;
    const x = start.x + t * 0.1 + t * t * lateral * 0.92 + vib * t;
    const y = start.y + t * 1.56 - flex * 1.25;
    const z = start.z - t * 2.15 - flex * 0.28;
    pts.push(new THREE.Vector3(x, y, z));
  }

  for (let i = 0; i < 6; i++) {
    tmpStart.copy(pts[i]);
    tmpEnd.copy(pts[i + 1]);
    tmpDir.subVectors(tmpEnd, tmpStart);
    const len = Math.max(0.001, tmpDir.length());
    tmpDir.normalize();

    const seg = rig.rodSegments[i];
    const radius = 0.028 - i * 0.0036;
    seg.position.copy(tmpStart).addScaledVector(tmpDir, len * 0.5);
    seg.quaternion.setFromUnitVectors(UP, tmpDir);
    seg.scale.set(radius, len * 1.03, radius);

    if (i < 5) {
      const guide = rig.rodGuides[i];
      const gR = 0.042 - i * 0.004;
      guide.position.copy(tmpEnd).add(new THREE.Vector3(0, -gR * 0.95, 0));
      guide.scale.setScalar(gR);
    }
  }

  rig.rodTipLocal.copy(pts[6]);
}

/**
 * Builds an orange sit-on-top fishing kayak with tapered rocker bow/stern,
 * beveled gunwales, dark cockpit seat + backrest, foot pegs, bow bungee hatch,
 * rear milk-crate rod holders, styled double-blade paddle, and V-wake ribbons.
 */
export function buildKayakModel(): KayakRig {
  const root = new THREE.Group();
  const hullGroup = new THREE.Group();
  root.add(hullGroup);

  const orangeMat = new THREE.MeshStandardMaterial({ color: 0xe36b2c, roughness: 0.54, flatShading: true });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xf48b42, roughness: 0.58, flatShading: true });
  const keelMat = new THREE.MeshStandardMaterial({ color: 0xb94d1e, roughness: 0.72, flatShading: true });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf4c759, roughness: 0.55, flatShading: true });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x222c34, roughness: 0.88, flatShading: true });
  const crateMat = new THREE.MeshStandardMaterial({ color: 0x455847, roughness: 0.86, flatShading: true });
  const bungeeMat = new THREE.MeshStandardMaterial({ color: 0x192026, roughness: 0.7 });
  const pvcMat = new THREE.MeshStandardMaterial({ color: 0x35424d, roughness: 0.65, flatShading: true });

  // Central hull body
  const centerHull = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.36, 2.75), orangeMat);
  centerHull.position.y = 0.14;
  centerHull.castShadow = true;
  centerHull.receiveShadow = true;
  hullGroup.add(centerHull);

  // Lower dark keel belly
  const keel = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.16, 2.95), keelMat);
  keel.position.y = -0.02;
  hullGroup.add(keel);

  // Upturned rocker bow (-Z)
  const bowGeo = new THREE.ConeGeometry(0.76, 1.65, 4);
  bowGeo.rotateX(-Math.PI / 2);
  bowGeo.rotateZ(Math.PI / 4);
  const bow = new THREE.Mesh(bowGeo, orangeMat);
  bow.scale.set(1.12, 0.44, 1.0);
  bow.position.set(0, 0.21, -2.12);
  bow.rotation.x = 0.12;
  bow.castShadow = true;
  hullGroup.add(bow);

  // Upturned rocker stern (+Z)
  const stern = new THREE.Mesh(bowGeo, orangeMat);
  stern.rotation.y = Math.PI;
  stern.scale.set(1.08, 0.42, 0.9);
  stern.position.set(0, 0.2, 2.02);
  stern.rotation.x = -0.1;
  stern.castShadow = true;
  hullGroup.add(stern);

  // Beveled outer gunwales / rim rails along both sides
  const railGeo = new THREE.BoxGeometry(0.11, 0.11, 2.9);
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, rimMat);
    rail.position.set(sx * 0.59, 0.33, 0);
    hullGroup.add(rail);

    // Side yellow sport accent stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 2.85), yellowMat);
    stripe.position.set(sx * 0.6, 0.18, -0.05);
    hullGroup.add(stripe);
  }

  // Recessed dark cockpit floor + foot pegs
  const cockpitFloor = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.09, 1.55), darkMat);
  cockpitFloor.position.set(0, 0.33, -0.08);
  hullGroup.add(cockpitFloor);

  const pegGeo = new THREE.BoxGeometry(0.12, 0.12, 0.16);
  for (const sx of [-1, 1]) {
    const peg = new THREE.Mesh(pegGeo, bungeeMat);
    peg.position.set(sx * 0.36, 0.41, -0.68);
    hullGroup.add(peg);
  }

  // Contoured seat cushion + angled backrest
  const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.58), darkMat);
  seatBase.position.set(0, 0.39, 0.14);
  hullGroup.add(seatBase);

  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.54, 0.12), darkMat);
  backrest.position.set(0, 0.66, 0.48);
  backrest.rotation.x = -0.22;
  backrest.castShadow = true;
  hullGroup.add(backrest);

  // Bow storage hatch + crossed bungee straps
  const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.08, 8), darkMat);
  hatch.position.set(0, 0.35, -1.42);
  hullGroup.add(hatch);

  const strapGeo = new THREE.BoxGeometry(0.72, 0.03, 0.04);
  for (const ang of [0.55, -0.55]) {
    const strap = new THREE.Mesh(strapGeo, bungeeMat);
    strap.position.set(0, 0.4, -1.42);
    strap.rotation.y = ang;
    hullGroup.add(strap);
  }

  // Rear milk-crate tackle box + angled rod-holder tubes on stern deck
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.38, 0.54), crateMat);
  crate.position.set(0, 0.51, 1.08);
  crate.castShadow = true;
  hullGroup.add(crate);

  const tubeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.46, 7);
  for (const sx of [-1, 1]) {
    const tube = new THREE.Mesh(tubeGeo, pvcMat);
    tube.position.set(sx * 0.34, 0.68, 1.28);
    tube.rotation.x = 0.25;
    tube.rotation.z = sx * -0.18;
    hullGroup.add(tube);
  }

  // Styled double-blade paddle (black/yellow angled blades)
  const paddlePivot = new THREE.Group();
  paddlePivot.position.set(0, 0.92, -0.45);
  hullGroup.add(paddlePivot);

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 2.8, 6), pvcMat);
  shaft.rotation.z = Math.PI / 2;
  paddlePivot.add(shaft);

  const gripTapeGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.28, 6);
  for (const sx of [-0.45, 0.45]) {
    const tape = new THREE.Mesh(gripTapeGeo, bungeeMat);
    tape.rotation.z = Math.PI / 2;
    tape.position.x = sx;
    paddlePivot.add(tape);
  }

  const buildBlade = (side: -1 | 1): THREE.Group => {
    const bg = new THREE.Group();
    bg.position.x = side * 1.48;
    bg.rotation.x = side > 0 ? 0.55 : -0.12;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.035), bungeeMat);
    bg.add(base);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.036), yellowMat);
    tip.position.x = side * 0.24;
    bg.add(tip);
    return bg;
  };
  paddlePivot.add(buildBlade(-1), buildBlade(1));

  // Soft V-wake foam ribbons trailing behind the stern
  const wakeMat = new THREE.MeshBasicMaterial({
    map: createWakeRibbonTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wakeGeo = new THREE.PlaneGeometry(0.95, 5.2);
  wakeGeo.rotateX(-Math.PI / 2);
  // Shift geometry so ribbon pivots right at the stern origin
  wakeGeo.translate(0, 0, 2.6);

  const wakeLeft = new THREE.Mesh(wakeGeo, wakeMat);
  wakeLeft.position.set(-0.34, 0.045, 2.25);
  wakeLeft.rotation.y = -0.32;
  root.add(wakeLeft);

  const wakeRight = new THREE.Mesh(wakeGeo, wakeMat);
  wakeRight.position.set(0.34, 0.045, 2.25);
  wakeRight.rotation.y = 0.32;
  root.add(wakeRight);

  return {
    root,
    hullGroup,
    paddlePivot,
    wakeLeft,
    wakeRight,
    wakeMat,
  };
}
