export type GearTierId = 'cane_pole' | 'spinning_reel' | 'kayak';

export interface GearConfig {
  id: GearTierId;
  name: string;
  shortLabel: string;
  cost: number;
  description: string;
  badgeText: string;
  anglerX: number;
  isKayak: boolean;
  maxCastX: number;
  tensionBuildRate: number;
  surgeTensionMultiplier: number;
  tensionDecayRate: number;
  /** Upper bound of Green zone (0..100). */
  safeThreshold: number;
  /** Upper bound of Amber zone before Red danger (0..100). */
  warnThreshold: number;
  reelPullSpeed: number;
  staminaDrainRate: number;
}

export const GEAR_TIERS: GearConfig[] = [
  {
    id: 'cane_pole',
    name: 'Shore / Cane Pole',
    shortLabel: 'Cane Pole',
    cost: 0,
    description: 'Simple dockside setup. Reaches the shallow reeds & mid shelf.',
    badgeText: 'Starter',
    anglerX: 208,
    isKayak: false,
    maxCastX: 620,
    tensionBuildRate: 34,
    surgeTensionMultiplier: 2.35,
    tensionDecayRate: 30,
    safeThreshold: 55,
    warnThreshold: 80,
    reelPullSpeed: 118,
    staminaDrainRate: 15,
  },
  {
    id: 'spinning_reel',
    name: 'Spinning Reel',
    shortLabel: 'Spinning Reel',
    cost: 45,
    description: 'Smooth drag system gives a wider safe tension window and stronger reeling.',
    badgeText: 'Drag Upgrade',
    anglerX: 208,
    isKayak: false,
    maxCastX: 700,
    tensionBuildRate: 23,
    surgeTensionMultiplier: 1.75,
    tensionDecayRate: 40,
    safeThreshold: 66,
    warnThreshold: 86,
    reelPullSpeed: 145,
    staminaDrainRate: 20,
  },
  {
    id: 'kayak',
    name: 'Angler Kayak',
    shortLabel: 'Kayak',
    cost: 120,
    description: 'Paddle out past the reeds to unlock the Drop-Off & Deep Basin giants.',
    badgeText: 'Deep Water',
    anglerX: 545,
    isKayak: true,
    maxCastX: 1215,
    tensionBuildRate: 27,
    surgeTensionMultiplier: 1.95,
    tensionDecayRate: 36,
    safeThreshold: 62,
    warnThreshold: 84,
    reelPullSpeed: 138,
    staminaDrainRate: 19,
  },
];

export const GEAR_MAP: Record<GearTierId, GearConfig> = {
  cane_pole: GEAR_TIERS[0],
  spinning_reel: GEAR_TIERS[1],
  kayak: GEAR_TIERS[2],
};

/**
 * Combines all owned gear upgrades cleanly so launching the Kayak
 * never downgrades an already-owned Spinning Reel drag system.
 */
export function computeEffectiveGear(owned: Set<GearTierId>): GearConfig {
  const hasReel = owned.has('spinning_reel');
  const hasKayak = owned.has('kayak');

  if (hasKayak && hasReel) {
    return {
      ...GEAR_MAP.kayak,
      name: 'Kayak + Spinning Reel',
      shortLabel: 'Kayak + Reel',
      tensionBuildRate: 21,
      surgeTensionMultiplier: 1.65,
      tensionDecayRate: 44,
      safeThreshold: 68,
      warnThreshold: 88,
      reelPullSpeed: 158,
      staminaDrainRate: 23,
    };
  }
  if (hasKayak) {
    return { ...GEAR_MAP.kayak };
  }
  if (hasReel) {
    return { ...GEAR_MAP.spinning_reel };
  }
  return { ...GEAR_MAP.cane_pole };
}
