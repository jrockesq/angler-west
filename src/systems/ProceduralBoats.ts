import * as THREE from 'three';

export type ProceduralBoatType = 'kayak' | 'jon_boat';

export interface ProceduralBoatOptions {
  trollingMotor?: boolean;
}

export interface ProceduralBoatRig {
  root: THREE.Group;
  hullGroup: THREE.Group;
  propOrPaddle: THREE.Group;
  wakeLeft: THREE.Mesh;
  wakeRight: THREE.Mesh;
  wakeMat: THREE.MeshBasicMaterial;
  isMotorized: boolean;
}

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

function attachWakeRibbons(root: THREE.Group, sternZ: number, spreadX: number): {
  wakeLeft: THREE.Mesh;
  wakeRight: THREE.Mesh;
  wakeMat: THREE.MeshBasicMaterial;
} {
  const wakeMat = new THREE.MeshBasicMaterial({
    map: createWakeRibbonTexture(),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wakeGeo = new THREE.PlaneGeometry(0.95, 5.4);
  wakeGeo.rotateX(-Math.PI / 2);
  wakeGeo.translate(0, 0, 2.7);

  const wakeLeft = new THREE.Mesh(wakeGeo, wakeMat);
  wakeLeft.position.set(-spreadX, 0.045, sternZ);
  wakeLeft.rotation.y = -0.32;
  root.add(wakeLeft);

  const wakeRight = new THREE.Mesh(wakeGeo, wakeMat);
  wakeRight.position.set(spreadX, 0.045, sternZ);
  wakeRight.rotation.y = 0.32;
  root.add(wakeRight);

  return { wakeLeft, wakeRight, wakeMat };
}

/**
 * Builds lean procedural starter/mid-tier boats with zero external asset overhead:
 *  - `kayak`: plastic sit-on-top orange hull, rocker tips, seat pad & backrest, paddle
 *  - `jon_boat`: flat-bottom aluminum hull, bench seats, wood transom, optional trolling motor
 */
export function buildProceduralBoat(
  type: ProceduralBoatType,
  options: ProceduralBoatOptions = {}
): ProceduralBoatRig {
  if (type === 'jon_boat') {
    return buildJonBoat(options.trollingMotor ?? true);
  }
  return buildKayak();
}

function buildKayak(): ProceduralBoatRig {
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

  const centerHull = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.36, 2.75), orangeMat);
  centerHull.position.y = 0.14;
  centerHull.castShadow = true;
  centerHull.receiveShadow = true;
  hullGroup.add(centerHull);

  const keel = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.16, 2.95), keelMat);
  keel.position.y = -0.02;
  hullGroup.add(keel);

  const bowGeo = new THREE.ConeGeometry(0.76, 1.65, 4);
  bowGeo.rotateX(-Math.PI / 2);
  bowGeo.rotateZ(Math.PI / 4);
  const bow = new THREE.Mesh(bowGeo, orangeMat);
  bow.scale.set(1.12, 0.44, 1.0);
  bow.position.set(0, 0.21, -2.12);
  bow.rotation.x = 0.12;
  bow.castShadow = true;
  hullGroup.add(bow);

  const stern = new THREE.Mesh(bowGeo, orangeMat);
  stern.rotation.y = Math.PI;
  stern.scale.set(1.08, 0.42, 0.9);
  stern.position.set(0, 0.2, 2.02);
  stern.rotation.x = -0.1;
  stern.castShadow = true;
  hullGroup.add(stern);

  const railGeo = new THREE.BoxGeometry(0.11, 0.11, 2.9);
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, rimMat);
    rail.position.set(sx * 0.59, 0.33, 0);
    hullGroup.add(rail);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 2.85), yellowMat);
    stripe.position.set(sx * 0.6, 0.18, -0.05);
    hullGroup.add(stripe);
  }

  const cockpitFloor = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.09, 1.55), darkMat);
  cockpitFloor.position.set(0, 0.33, -0.08);
  hullGroup.add(cockpitFloor);

  const pegGeo = new THREE.BoxGeometry(0.12, 0.12, 0.16);
  for (const sx of [-1, 1]) {
    const peg = new THREE.Mesh(pegGeo, bungeeMat);
    peg.position.set(sx * 0.36, 0.41, -0.68);
    hullGroup.add(peg);
  }

  const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.12, 0.58), darkMat);
  seatBase.position.set(0, 0.39, 0.14);
  hullGroup.add(seatBase);

  const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.54, 0.12), darkMat);
  backrest.position.set(0, 0.66, 0.48);
  backrest.rotation.x = -0.22;
  backrest.castShadow = true;
  hullGroup.add(backrest);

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

  const paddlePivot = new THREE.Group();
  paddlePivot.position.set(0, 0.92, -0.45);
  hullGroup.add(paddlePivot);

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 2.8, 6), pvcMat);
  shaft.rotation.z = Math.PI / 2;
  paddlePivot.add(shaft);

  const buildBlade = (side: -1 | 1): THREE.Group => {
    const bg = new THREE.Group();
    bg.position.x = side * 1.48;
    bg.rotation.x = side > 0 ? 0.55 : -0.12;
    bg.add(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.035), bungeeMat));
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.036), yellowMat);
    tip.position.x = side * 0.24;
    bg.add(tip);
    return bg;
  };
  paddlePivot.add(buildBlade(-1), buildBlade(1));

  const wake = attachWakeRibbons(root, 2.25, 0.34);
  return { root, hullGroup, propOrPaddle: paddlePivot, ...wake, isMotorized: false };
}

function buildJonBoat(trollingMotor: boolean): ProceduralBoatRig {
  const root = new THREE.Group();
  const hullGroup = new THREE.Group();
  root.add(hullGroup);

  const alumMat = new THREE.MeshStandardMaterial({
    color: 0xb5c0c8,
    roughness: 0.44,
    metalness: 0.58,
    flatShading: true,
  });
  const alumDark = new THREE.MeshStandardMaterial({
    color: 0x6f7c85,
    roughness: 0.55,
    metalness: 0.5,
    flatShading: true,
  });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x263139, roughness: 0.72, flatShading: true });
  const padMat = new THREE.MeshStandardMaterial({ color: 0x3b493c, roughness: 0.88, flatShading: true });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7b5636, roughness: 0.9, flatShading: true });

  // Flat-bottom aluminum hull floor
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.14, 4.35), alumDark);
  floor.position.set(0, 0.06, 0);
  floor.castShadow = true;
  floor.receiveShadow = true;
  hullGroup.add(floor);

  // Flared side walls + dark gunwale trim rails
  const sideGeo = new THREE.BoxGeometry(0.11, 0.62, 4.45);
  const railGeo = new THREE.BoxGeometry(0.16, 0.09, 4.5);
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(sideGeo, alumMat);
    side.position.set(sx * 0.98, 0.36, 0);
    side.rotation.z = sx * -0.14;
    side.castShadow = true;
    hullGroup.add(side);

    const rail = new THREE.Mesh(railGeo, trimMat);
    rail.position.set(sx * 1.03, 0.68, 0);
    hullGroup.add(rail);
  }

  // Interior aluminum floor ribs
  const ribGeo = new THREE.BoxGeometry(1.86, 0.05, 0.08);
  for (const rz of [-1.4, -0.65, 0.15, 0.95, 1.65]) {
    const rib = new THREE.Mesh(ribGeo, alumMat);
    rib.position.set(0, 0.15, rz);
    hullGroup.add(rib);
  }

  // Sloped flat bow plate (-Z)
  const bowPlate = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.62, 0.12), alumMat);
  bowPlate.position.set(0, 0.38, -2.26);
  bowPlate.rotation.x = -0.35;
  bowPlate.castShadow = true;
  hullGroup.add(bowPlate);

  const bowCap = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.12, 0.56), alumMat);
  bowCap.position.set(0, 0.66, -2.02);
  hullGroup.add(bowCap);

  // Square stern transom (+Z) with wooden motor board
  const stern = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.66, 0.12), alumMat);
  stern.position.set(0, 0.36, 2.2);
  stern.castShadow = true;
  hullGroup.add(stern);

  const board = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.42, 0.09), woodMat);
  board.position.set(0, 0.48, 2.28);
  hullGroup.add(board);

  // 3 Bench seats (bow, mid, stern) + dark foam cushions
  const benchGeo = new THREE.BoxGeometry(1.9, 0.1, 0.48);
  const padGeo = new THREE.BoxGeometry(0.95, 0.08, 0.42);
  for (const bz of [-1.25, 0.18, 1.68]) {
    const bench = new THREE.Mesh(benchGeo, alumMat);
    bench.position.set(0, 0.48, bz);
    hullGroup.add(bench);

    if (bz !== -1.25) {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.set(0, 0.56, bz);
      hullGroup.add(pad);
    }
  }

  // Optional clamp-on electric transom trolling motor
  const propPivot = new THREE.Group();
  if (trollingMotor) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, 0.48), trimMat);
    head.position.set(0, 1.1, 2.34);
    head.castShadow = true;
    hullGroup.add(head);

    const tiller = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.58, 6), trimMat);
    tiller.rotation.x = Math.PI / 2 - 0.15;
    tiller.position.set(0, 1.12, 1.92);
    hullGroup.add(tiller);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 1.25, 6), alumDark);
    shaft.position.set(0, 0.46, 2.36);
    hullGroup.add(shaft);

    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.34, 8), trimMat);
    pod.rotation.x = Math.PI / 2;
    pod.position.set(0, -0.1, 2.38);
    hullGroup.add(pod);

    propPivot.position.set(0, -0.1, 2.58);
    const bladeGeo = new THREE.BoxGeometry(0.38, 0.08, 0.03);
    const b1 = new THREE.Mesh(bladeGeo, trimMat);
    const b2 = new THREE.Mesh(bladeGeo, trimMat);
    b2.rotation.z = Math.PI / 2;
    propPivot.add(b1, b2);
    hullGroup.add(propPivot);
  }

  const wake = attachWakeRibbons(root, 2.55, 0.62);
  return { root, hullGroup, propOrPaddle: propPivot, ...wake, isMotorized: trollingMotor };
}
