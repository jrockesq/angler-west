import type Phaser from 'phaser';
import { FISH_SPECIES, type FishSpeciesConfig, type FishSpeciesId } from '../data/fishData';

export function getFishSwimTextureKey(id: FishSpeciesId): string {
  return `fish_${id}`;
}

/** Optional 3/4 turn-frame sprite (public/assets/fish/<id>_turn.png). */
export function getFishTurnTextureKey(id: FishSpeciesId): string {
  return `fish_${id}_turn`;
}

export function getFishTrophyTextureKey(id: FishSpeciesId): string {
  return `trophy_${id}`;
}

/**
 * Attempts to load optional drop-in Grok cutout PNGs from public/assets/fish/.
 * Any missing file silently falls back to procedural hybrid canvas art.
 */
export function queueFishAssetOverrides(scene: Phaser.Scene): Set<string> {
  const failedKeys = new Set<string>();

  scene.load.on('loaderror', (file: { key?: string }) => {
    if (file && typeof file.key === 'string') {
      failedKeys.add(file.key);
    }
  });

  for (const species of FISH_SPECIES) {
    scene.load.image(getFishSwimTextureKey(species.id), `assets/fish/${species.id}.png`);
    // Optional 3/4 turn frame: silently ignored when the PNG is missing
    scene.load.image(getFishTurnTextureKey(species.id), `assets/fish/${species.id}_turn.png`);
    scene.load.image(
      getFishTrophyTextureKey(species.id),
      `assets/fish/${species.id}_trophy.png`
    );
  }

  return failedKeys;
}

function hasLoadedExternalImage(
  scene: Phaser.Scene,
  key: string,
  failedKeys: Set<string>
): boolean {
  if (failedKeys.has(key) || !scene.textures.exists(key)) {
    return false;
  }
  const tex = scene.textures.get(key);
  if (!tex || tex.key === '__MISSING') {
    return false;
  }
  const src = tex.getSourceImage() as HTMLImageElement | HTMLCanvasElement | undefined;
  if (!src) return false;
  const w = (src as HTMLImageElement).naturalWidth ?? src.width ?? 0;
  return w > 2;
}

/**
 * Ensures every species has both a crisp 2D cel-shaded in-water sprite
 * (facing RIGHT, zero trimming, snout at right edge) and a semi-realistic
 * Trophy Card portrait URL. External PNGs in public/assets/fish/ take priority.
 */
export function ensureFishTextures(
  scene: Phaser.Scene,
  failedKeys: Set<string>
): Map<FishSpeciesId, string> {
  const trophyPortraitMap = new Map<FishSpeciesId, string>();

  for (const species of FISH_SPECIES) {
    const swimKey = getFishSwimTextureKey(species.id);
    const hasExternalSwim = hasLoadedExternalImage(scene, swimKey, failedKeys);
    if (!hasExternalSwim) {
      if (scene.textures.exists(swimKey)) {
        scene.textures.remove(swimKey);
      }
      const swimCanvas = drawCelShadedFish(species.id);
      scene.textures.addCanvas(swimKey, swimCanvas);
    }

    const trophyKey = getFishTrophyTextureKey(species.id);
    if (hasLoadedExternalImage(scene, trophyKey, failedKeys)) {
      trophyPortraitMap.set(species.id, `assets/fish/${species.id}_trophy.png`);
    } else if (hasExternalSwim) {
      trophyPortraitMap.set(species.id, `assets/fish/${species.id}.png`);
    } else {
      const portraitCanvas = drawTrophyPortrait(species);
      trophyPortraitMap.set(species.id, portraitCanvas.toDataURL('image/png'));
    }
  }

  // Drop any optional turn texture that failed to load / decode so lookups stay clean
  for (const species of FISH_SPECIES) {
    const turnKey = getFishTurnTextureKey(species.id);
    if (scene.textures.exists(turnKey) && !hasLoadedExternalImage(scene, turnKey, failedKeys)) {
      scene.textures.remove(turnKey);
    }
  }

  ensureEffectTextures(scene);
  return trophyPortraitMap;
}

export function ensureEffectTextures(scene: Phaser.Scene): void {
  if (!scene.textures.exists('particle_bubble')) {
    const c = document.createElement('canvas');
    c.width = 24;
    c.height = 24;
    const ctx = c.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(12, 12, 9, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(215, 245, 255, 0.35)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(8.5, 8.5, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.fill();
    scene.textures.addCanvas('particle_bubble', c);
  }

  if (!scene.textures.exists('particle_splash')) {
    const c = document.createElement('canvas');
    c.width = 20;
    c.height = 20;
    const ctx = c.getContext('2d')!;
    ctx.beginPath();
    ctx.arc(10, 10, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(195, 232, 248, 0.85)';
    ctx.stroke();
    scene.textures.addCanvas('particle_splash', c);
  }

  if (!scene.textures.exists('bobber_sprite')) {
    const c = document.createElement('canvas');
    c.width = 36;
    c.height = 36;
    const ctx = c.getContext('2d')!;
    // Stem
    ctx.fillStyle = '#f8f2e4';
    ctx.strokeStyle = '#14202b';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(15.5, 2, 5, 11, 2);
    ctx.fill();
    ctx.stroke();
    // Red top half
    ctx.beginPath();
    ctx.arc(18, 20, 10.5, Math.PI, 0, false);
    ctx.closePath();
    ctx.fillStyle = '#e5453b';
    ctx.fill();
    // White bottom half
    ctx.beginPath();
    ctx.arc(18, 20, 10.5, 0, Math.PI, false);
    ctx.closePath();
    ctx.fillStyle = '#f8f4ea';
    ctx.fill();
    // Specular highlight
    ctx.beginPath();
    ctx.arc(14, 15.5, 2.7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fill();
    // Bold cel outline + belt
    ctx.beginPath();
    ctx.arc(18, 20, 10.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#14202b';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(7.5, 20);
    ctx.lineTo(28.5, 20);
    ctx.strokeStyle = '#14202b';
    ctx.lineWidth = 2;
    ctx.stroke();
    scene.textures.addCanvas('bobber_sprite', c);
  }
}

/* ============================================================================
   1. 2D CEL-SHADED IN-WATER SPRITES (512 x 220, facing RIGHT, zero trimming)
   ============================================================================ */

const INK = '#15202b';

function drawCelShadedFish(id: FishSpeciesId): HTMLCanvasElement {
  const w = 512;
  const h = 220;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (id) {
    case 'rainbow_trout':
      paintCelRainbowTrout(ctx);
      break;
    case 'largemouth_bass':
      paintCelLargemouthBass(ctx);
      break;
    case 'lake_trout':
      paintCelLakeTrout(ctx);
      break;
    case 'white_sturgeon':
      paintCelWhiteSturgeon(ctx);
      break;
  }

  return c;
}

function paintCelRainbowTrout(ctx: CanvasRenderingContext2D): void {
  const outline = 4.5;

  // Tail fin
  ctx.beginPath();
  ctx.moveTo(86, 108);
  ctx.lineTo(14, 52);
  ctx.quadraticCurveTo(38, 110, 14, 168);
  ctx.closePath();
  ctx.fillStyle = '#9aa88a';
  ctx.fill();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Dorsal & adipose fins
  ctx.beginPath();
  ctx.moveTo(222, 62);
  ctx.lineTo(252, 22);
  ctx.lineTo(318, 28);
  ctx.lineTo(304, 60);
  ctx.closePath();
  ctx.fillStyle = '#92a884';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(126, 77);
  ctx.quadraticCurveTo(145, 58, 160, 72);
  ctx.closePath();
  ctx.fillStyle = '#8b9d7e';
  ctx.fill();
  ctx.stroke();

  // Lower fins (anal & pelvic)
  ctx.beginPath();
  ctx.moveTo(144, 140);
  ctx.lineTo(132, 174);
  ctx.lineTo(178, 152);
  ctx.closePath();
  ctx.fillStyle = '#d38a7c';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(270, 152);
  ctx.lineTo(246, 192);
  ctx.lineTo(298, 162);
  ctx.closePath();
  ctx.fillStyle = '#df9582';
  ctx.fill();
  ctx.stroke();

  // Body silhouette (snout at x=500, y=112)
  const drawBodyPath = () => {
    ctx.beginPath();
    ctx.moveTo(500, 112);
    ctx.bezierCurveTo(476, 70, 384, 52, 278, 56);
    ctx.bezierCurveTo(190, 58, 128, 76, 76, 94);
    ctx.lineTo(76, 126);
    ctx.bezierCurveTo(128, 144, 196, 166, 288, 166);
    ctx.bezierCurveTo(394, 166, 474, 146, 500, 112);
    ctx.closePath();
  };

  drawBodyPath();
  ctx.fillStyle = '#d5e0d4';
  ctx.fill();

  // Clipped cel shading bands
  ctx.save();
  drawBodyPath();
  ctx.clip();

  // Olive-teal dorsal band
  ctx.beginPath();
  ctx.moveTo(505, 108);
  ctx.quadraticCurveTo(340, 86, 68, 102);
  ctx.lineTo(68, 40);
  ctx.lineTo(510, 40);
  ctx.closePath();
  ctx.fillStyle = '#4e7f6d';
  ctx.fill();

  // Bright rose lateral stripe
  ctx.beginPath();
  ctx.moveTo(458, 114);
  ctx.bezierCurveTo(360, 120, 210, 116, 72, 112);
  ctx.lineTo(72, 92);
  ctx.bezierCurveTo(210, 96, 360, 98, 458, 102);
  ctx.closePath();
  ctx.fillStyle = '#e56f89';
  ctx.fill();

  // Belly cream highlight
  ctx.beginPath();
  ctx.ellipse(295, 162, 180, 26, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#f3f1e5';
  ctx.fill();

  // Crisp top rim highlight
  ctx.beginPath();
  ctx.moveTo(455, 86);
  ctx.quadraticCurveTo(320, 62, 175, 76);
  ctx.strokeStyle = 'rgba(204, 240, 224, 0.72)';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Dark trout speckles
  ctx.fillStyle = '#1b2b29';
  const spots: Array<[number, number, number]> = [
    [355, 74, 3.2], [330, 82, 2.8], [300, 70, 3.4], [272, 78, 3.1],
    [244, 72, 2.8], [218, 84, 3.3], [190, 78, 2.6], [164, 86, 3.0],
    [136, 94, 2.8], [108, 98, 2.6], [312, 92, 2.5], [258, 92, 2.7],
    [206, 96, 2.5], [148, 104, 2.4], [386, 86, 2.5],
  ];
  for (const [sx, sy, r] of spots) {
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Tail speckles
  ctx.restore();

  // Tail speckles outside clip
  ctx.fillStyle = '#1e2c2a';
  for (const [sx, sy] of [[52, 84], [42, 104], [52, 126], [36, 138], [34, 74]]) {
    ctx.beginPath();
    ctx.arc(sx, sy, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Body outline
  drawBodyPath();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Gill plate
  ctx.beginPath();
  ctx.moveTo(410, 78);
  ctx.quadraticCurveTo(382, 114, 412, 148);
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Pectoral fin
  ctx.beginPath();
  ctx.moveTo(392, 132);
  ctx.lineTo(342, 168);
  ctx.quadraticCurveTo(365, 174, 396, 146);
  ctx.closePath();
  ctx.fillStyle = '#e09a82';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Mouth line
  ctx.beginPath();
  ctx.moveTo(500, 113);
  ctx.quadraticCurveTo(476, 122, 456, 122);
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Eye
  drawCelEye(ctx, 446, 98, 12);
}

function paintCelLargemouthBass(ctx: CanvasRenderingContext2D): void {
  const outline = 4.6;

  // Tail fin
  ctx.beginPath();
  ctx.moveTo(92, 108);
  ctx.lineTo(14, 46);
  ctx.quadraticCurveTo(46, 110, 14, 174);
  ctx.closePath();
  ctx.fillStyle = '#536d45';
  ctx.fill();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Spiny first dorsal + soft second dorsal
  ctx.beginPath();
  ctx.moveTo(234, 60);
  ctx.lineTo(254, 24);
  ctx.lineTo(278, 30);
  ctx.lineTo(298, 18);
  ctx.lineTo(318, 28);
  ctx.lineTo(334, 58);
  ctx.closePath();
  ctx.fillStyle = '#4e6f40';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(140, 74);
  ctx.lineTo(164, 32);
  ctx.lineTo(226, 46);
  ctx.lineTo(222, 66);
  ctx.closePath();
  ctx.fillStyle = '#597a49';
  ctx.fill();
  ctx.stroke();

  // Anal & pelvic fins
  ctx.beginPath();
  ctx.moveTo(146, 148);
  ctx.lineTo(138, 186);
  ctx.lineTo(208, 168);
  ctx.closePath();
  ctx.fillStyle = '#738c5a';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(300, 162);
  ctx.lineTo(286, 200);
  ctx.lineTo(338, 176);
  ctx.closePath();
  ctx.fillStyle = '#829c68';
  ctx.fill();
  ctx.stroke();

  // Stockier bass body
  const drawBodyPath = () => {
    ctx.beginPath();
    ctx.moveTo(500, 110);
    ctx.bezierCurveTo(476, 66, 392, 46, 290, 48);
    ctx.bezierCurveTo(192, 50, 128, 70, 78, 92);
    ctx.lineTo(78, 130);
    ctx.bezierCurveTo(128, 154, 198, 176, 298, 178);
    ctx.bezierCurveTo(404, 178, 480, 152, 500, 116);
    ctx.closePath();
  };

  drawBodyPath();
  ctx.fillStyle = '#a9c18a';
  ctx.fill();

  ctx.save();
  drawBodyPath();
  ctx.clip();

  // Dark forest green upper back
  ctx.beginPath();
  ctx.moveTo(505, 102);
  ctx.quadraticCurveTo(320, 82, 70, 102);
  ctx.lineTo(70, 36);
  ctx.lineTo(505, 36);
  ctx.closePath();
  ctx.fillStyle = '#3d6338';
  ctx.fill();

  // Creamy bass belly
  ctx.beginPath();
  ctx.ellipse(305, 174, 195, 32, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#eef0d4';
  ctx.fill();

  // Classic dark blotched lateral band
  ctx.fillStyle = '#243a24';
  for (let i = 0; i < 8; i++) {
    const bx = 112 + i * 40;
    const by = 104 + Math.sin(i * 0.9) * 6;
    ctx.beginPath();
    ctx.ellipse(bx, by, 19, 13 + (i % 2) * 5, -0.15, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rim highlight
  ctx.beginPath();
  ctx.moveTo(458, 82);
  ctx.quadraticCurveTo(318, 54, 175, 72);
  ctx.strokeStyle = 'rgba(182, 224, 154, 0.58)';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.restore();

  drawBodyPath();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Gill plate
  ctx.beginPath();
  ctx.moveTo(400, 74);
  ctx.quadraticCurveTo(372, 114, 404, 156);
  ctx.lineWidth = 4;
  ctx.stroke();

  // Pectoral fin
  ctx.beginPath();
  ctx.moveTo(388, 138);
  ctx.lineTo(344, 174);
  ctx.quadraticCurveTo(370, 180, 396, 150);
  ctx.closePath();
  ctx.fillStyle = '#8fa870';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Iconic wide hinged jaw past the eye
  ctx.beginPath();
  ctx.moveTo(500, 114);
  ctx.quadraticCurveTo(470, 136, 422, 138);
  ctx.lineWidth = 4.2;
  ctx.stroke();

  drawCelEye(ctx, 444, 96, 12.5, '#e8c456');
}

function paintCelLakeTrout(ctx: CanvasRenderingContext2D): void {
  const outline = 4.5;

  // Deeply forked Mackinaw tail!
  ctx.beginPath();
  ctx.moveTo(96, 108);
  ctx.lineTo(12, 38);
  ctx.lineTo(48, 108);
  ctx.lineTo(12, 178);
  ctx.closePath();
  ctx.fillStyle = '#5c6b66';
  ctx.fill();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Dorsal & adipose fins
  ctx.beginPath();
  ctx.moveTo(228, 60);
  ctx.lineTo(256, 20);
  ctx.lineTo(318, 28);
  ctx.lineTo(304, 58);
  ctx.closePath();
  ctx.fillStyle = '#62736d';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(128, 78);
  ctx.quadraticCurveTo(148, 56, 162, 74);
  ctx.closePath();
  ctx.fillStyle = '#576762';
  ctx.fill();
  ctx.stroke();

  // Lower fins with pale cream leading edge
  ctx.beginPath();
  ctx.moveTo(148, 142);
  ctx.lineTo(132, 178);
  ctx.lineTo(182, 154);
  ctx.closePath();
  ctx.fillStyle = '#73827a';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(278, 154);
  ctx.lineTo(248, 198);
  ctx.lineTo(304, 164);
  ctx.closePath();
  ctx.fillStyle = '#7d8a82';
  ctx.fill();
  ctx.stroke();

  const drawBodyPath = () => {
    ctx.beginPath();
    ctx.moveTo(502, 110);
    ctx.bezierCurveTo(476, 68, 392, 50, 284, 52);
    ctx.bezierCurveTo(192, 54, 128, 76, 82, 95);
    ctx.lineTo(82, 125);
    ctx.bezierCurveTo(128, 144, 194, 166, 286, 168);
    ctx.bezierCurveTo(396, 168, 476, 148, 502, 110);
    ctx.closePath();
  };

  drawBodyPath();
  ctx.fillStyle = '#6b7e78';
  ctx.fill();

  ctx.save();
  drawBodyPath();
  ctx.clip();

  // Deep slate-charcoal back
  ctx.beginPath();
  ctx.moveTo(506, 106);
  ctx.quadraticCurveTo(310, 88, 70, 102);
  ctx.lineTo(70, 38);
  ctx.lineTo(506, 38);
  ctx.closePath();
  ctx.fillStyle = '#3b4e4b';
  ctx.fill();

  // Cool silver-cream belly
  ctx.beginPath();
  ctx.ellipse(295, 162, 190, 28, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#dde4de';
  ctx.fill();

  // Signature pale cream/gold mottling spots
  ctx.fillStyle = '#e7dfc0';
  for (let i = 0; i < 24; i++) {
    const sx = 104 + ((i * 37) % 290);
    const sy = 68 + ((i * 23) % 58);
    ctx.beginPath();
    ctx.ellipse(sx, sy, 6 + (i % 3) * 2.5, 3.8, (i % 5) * 0.25 - 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Rim highlight
  ctx.beginPath();
  ctx.moveTo(458, 84);
  ctx.quadraticCurveTo(315, 58, 175, 76);
  ctx.strokeStyle = 'rgba(205, 224, 218, 0.55)';
  ctx.lineWidth = 5;
  ctx.stroke();

  ctx.restore();

  drawBodyPath();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Gill plate
  ctx.beginPath();
  ctx.moveTo(408, 74);
  ctx.quadraticCurveTo(380, 114, 410, 150);
  ctx.lineWidth = 4;
  ctx.stroke();

  // Pectoral fin
  ctx.beginPath();
  ctx.moveTo(392, 134);
  ctx.lineTo(340, 172);
  ctx.quadraticCurveTo(364, 178, 398, 148);
  ctx.closePath();
  ctx.fillStyle = '#8b958e';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Strong Mackinaw jaw
  ctx.beginPath();
  ctx.moveTo(502, 112);
  ctx.quadraticCurveTo(472, 124, 444, 126);
  ctx.lineWidth = 3.8;
  ctx.stroke();

  drawCelEye(ctx, 446, 95, 11.5);
}

function paintCelWhiteSturgeon(ctx: CanvasRenderingContext2D): void {
  const outline = 4.5;

  // Heterocercal shark-like tail fin
  ctx.beginPath();
  ctx.moveTo(86, 112);
  ctx.lineTo(12, 34);
  ctx.lineTo(54, 112);
  ctx.lineTo(34, 158);
  ctx.lineTo(94, 128);
  ctx.closePath();
  ctx.fillStyle = '#6f828e';
  ctx.fill();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Far-back sturgeon dorsal fin
  ctx.beginPath();
  ctx.moveTo(118, 86);
  ctx.lineTo(156, 36);
  ctx.lineTo(192, 74);
  ctx.closePath();
  ctx.fillStyle = '#677c89';
  ctx.fill();
  ctx.stroke();

  // Lower fins (anal & pelvic)
  ctx.beginPath();
  ctx.moveTo(118, 132);
  ctx.lineTo(106, 168);
  ctx.lineTo(152, 142);
  ctx.closePath();
  ctx.fillStyle = '#9aaab4';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(222, 144);
  ctx.lineTo(202, 180);
  ctx.lineTo(256, 148);
  ctx.closePath();
  ctx.fillStyle = '#9aaab4';
  ctx.fill();
  ctx.stroke();

  // Long, flat-bottomed armored body + shovel snout
  const drawBodyPath = () => {
    ctx.beginPath();
    ctx.moveTo(504, 128);
    ctx.quadraticCurveTo(466, 98, 412, 82);
    ctx.bezierCurveTo(332, 62, 210, 62, 80, 96);
    ctx.lineTo(80, 124);
    ctx.bezierCurveTo(185, 148, 330, 154, 430, 148);
    ctx.quadraticCurveTo(476, 146, 504, 128);
    ctx.closePath();
  };

  drawBodyPath();
  ctx.fillStyle = '#8b9fa9';
  ctx.fill();

  ctx.save();
  drawBodyPath();
  ctx.clip();

  // Slate-blue upper armor
  ctx.beginPath();
  ctx.moveTo(505, 122);
  ctx.lineTo(68, 108);
  ctx.lineTo(68, 50);
  ctx.lineTo(505, 50);
  ctx.closePath();
  ctx.fillStyle = '#536875';
  ctx.fill();

  // Pale bone belly
  ctx.beginPath();
  ctx.moveTo(505, 134);
  ctx.quadraticCurveTo(310, 128, 70, 122);
  ctx.lineTo(70, 170);
  ctx.lineTo(505, 170);
  ctx.closePath();
  ctx.fillStyle = '#dfe5e7';
  ctx.fill();

  ctx.restore();

  drawBodyPath();
  ctx.lineWidth = outline;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Iconic dorsal & lateral bony scutes (diamond plates)
  ctx.fillStyle = '#d3dce0';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  for (let i = 0; i < 10; i++) {
    const sx = 186 + i * 24;
    const sy = 74 + Math.sin(i * 0.25) * 3;
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy + 2);
    ctx.lineTo(sx, sy - 10);
    ctx.lineTo(sx + 9, sy + 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const sx = 126 + i * 25;
    const sy = 108 + (i > 6 ? 2 : 0);
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy);
    ctx.lineTo(sx, sy - 5);
    ctx.lineTo(sx + 8, sy);
    ctx.lineTo(sx, sy + 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Gill plate
  ctx.beginPath();
  ctx.moveTo(398, 92);
  ctx.quadraticCurveTo(378, 120, 404, 146);
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Broad sturgeon pectoral fin
  ctx.beginPath();
  ctx.moveTo(390, 138);
  ctx.lineTo(328, 184);
  ctx.quadraticCurveTo(366, 188, 398, 148);
  ctx.closePath();
  ctx.fillStyle = '#a0b0b9';
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.stroke();

  // Whisker barbels under shovel snout
  ctx.strokeStyle = '#d8dee0';
  ctx.lineWidth = 4.2;
  for (const bx of [458, 444, 430]) {
    ctx.beginPath();
    ctx.moveTo(bx, 144);
    ctx.quadraticCurveTo(bx - 6, 166, bx - 16, 174);
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.strokeStyle = '#d8dee0';
    ctx.lineWidth = 4.2;
  }

  // Tiny ancient eye
  drawCelEye(ctx, 424, 108, 7.5, '#d6cf9f');
}

function drawCelEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  irisColor = '#e9e5c5'
): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = irisColor;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x + r * 0.12, y, r * 0.56, 0, Math.PI * 2);
  ctx.fillStyle = '#11181f';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x - r * 0.22, y - r * 0.28, r * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

/* ============================================================================
   2. SEMI-REALISTIC TROPHY CARD PORTRAITS (560 x 320, painterly vignette)
   ============================================================================ */

function drawTrophyPortrait(species: FishSpeciesConfig): HTMLCanvasElement {
  const w = 560;
  const h = 320;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Rich alpine lake backdrop gradient
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1d3c4e');
  bg.addColorStop(0.55, '#132a38');
  bg.addColorStop(1, '#0b1822');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle sunlit radial glow behind the specimen
  const glow = ctx.createRadialGradient(w * 0.52, h * 0.42, 24, w * 0.52, h * 0.48, 280);
  glow.addColorStop(0, 'rgba(246, 224, 165, 0.28)');
  glow.addColorStop(0.5, 'rgba(110, 185, 195, 0.14)');
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Distant pine & mountain silhouette band for Western lodge aesthetic
  ctx.fillStyle = 'rgba(12, 26, 36, 0.45)';
  ctx.beginPath();
  ctx.moveTo(0, 235);
  ctx.lineTo(80, 185);
  ctx.lineTo(175, 225);
  ctx.lineTo(290, 168);
  ctx.lineTo(395, 214);
  ctx.lineTo(485, 175);
  ctx.lineTo(560, 220);
  ctx.lineTo(560, 320);
  ctx.lineTo(0, 320);
  ctx.closePath();
  ctx.fill();

  // Diagonal caustic light shafts
  ctx.save();
  ctx.fillStyle = 'rgba(210, 240, 250, 0.06)';
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(70 + i * 130, 0);
    ctx.lineTo(130 + i * 130, 0);
    ctx.lineTo(40 + i * 130, h);
    ctx.lineTo(-20 + i * 130, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Soft cast drop shadow beneath fish
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.64, 215, 32, 0, 0, Math.PI * 2);
  ctx.filter = 'blur(12px)';
  ctx.fill();
  ctx.restore();

  // Composite the detailed cel fish with semi-realistic wet lighting,
  // iridescent shimmer, metallic highlights, and painterly sheen
  const baseFish = drawCelShadedFish(species.id);
  const fw = 490;
  const fh = (fw / baseFish.width) * baseFish.height;
  const fx = (w - fw) * 0.5;
  const fy = (h - fh) * 0.5 - 4;

  // Draw crisp base slightly darkened for depth
  ctx.save();
  ctx.drawImage(baseFish, fx, fy, fw, fh);

  // Offscreen mask for semi-realistic specular + iridescent scale shimmer
  const overlay = document.createElement('canvas');
  overlay.width = w;
  overlay.height = h;
  const octx = overlay.getContext('2d')!;
  octx.drawImage(baseFish, fx, fy, fw, fh);
  octx.globalCompositeOperation = 'source-in';

  // Directional warm sunlight from upper right
  const sun = octx.createLinearGradient(0, fy, 0, fy + fh);
  sun.addColorStop(0, 'rgba(255, 248, 224, 0.34)');
  sun.addColorStop(0.32, 'rgba(255, 255, 255, 0.08)');
  sun.addColorStop(0.55, 'rgba(14, 30, 42, 0.14)');
  sun.addColorStop(0.82, 'rgba(255, 246, 225, 0.16)');
  sun.addColorStop(1, 'rgba(8, 16, 24, 0.48)');
  octx.fillStyle = sun;
  octx.fillRect(0, 0, w, h);

  // Fine crosshatch scale glint pattern
  octx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  octx.lineWidth = 1;
  for (let y = fy + 45; y < fy + fh - 35; y += 9) {
    for (let x = fx + 95; x < fx + fw - 75; x += 11) {
      const offset = ((Math.round(y) / 9) % 2) * 5;
      octx.beginPath();
      octx.arc(x + offset, y, 5.2, -0.7, 0.7);
      octx.stroke();
    }
  }

  // Glossy wet-skin highlight band along dorsal ridge
  octx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  octx.beginPath();
  octx.ellipse(w * 0.54, fy + fh * 0.38, 145, 11, -0.04, 0, Math.PI * 2);
  octx.fill();

  ctx.drawImage(overlay, 0, 0);
  ctx.restore();

  // Warm water droplets / mist flecks for realism
  ctx.fillStyle = 'rgba(235, 248, 255, 0.42)';
  for (let i = 0; i < 18; i++) {
    const px = 40 + ((i * 73) % (w - 80));
    const py = 28 + ((i * 59) % (h - 56));
    const r = 1.2 + (i % 3) * 0.9;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle brass frame vignette
  const vig = ctx.createRadialGradient(w / 2, h / 2, 160, w / 2, h / 2, 340);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(6, 12, 18, 0.55)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  // Subtle corner tag indicating art source
  ctx.font = '600 10px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(242, 224, 178, 0.55)';
  ctx.textAlign = 'right';
  ctx.fillText(`SPECIMEN STUDY • ${species.zoneLabel.toUpperCase()}`, w - 16, h - 12);

  return c;
}
