import type { BaitId } from './fishData';

export type GearTierId = 'cane_pole' | 'spinning_reel' | 'heavy_rod';

export interface GearConfig {
  id: GearTierId;
  name: string;
  shortLabel: string;
  cost: number;
  description: string;
  badgeText: string;
  maxCastDist: number;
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

export interface BaitConfig {
  id: BaitId;
  name: string;
  cost: number;
  description: string;
  badgeText: string;
}

export const GEAR_TIERS: GearConfig[] = [
  {
    id: 'cane_pole',
    name: 'Cane Pole',
    shortLabel: 'Cane Pole',
    cost: 0,
    description: 'Starter dock rod. Solid for reeds & shallow trout.',
    badgeText: 'Starter',
    maxCastDist: 17,
    tensionBuildRate: 30,
    surgeTensionMultiplier: 2.1,
    tensionDecayRate: 34,
    safeThreshold: 55,
    warnThreshold: 80,
    reelPullSpeed: 5.5,
    staminaDrainRate: 16,
  },
  {
    id: 'spinning_reel',
    name: 'Spinning Reel',
    shortLabel: 'Spinning Reel',
    cost: 45,
    description: 'Longer cast + smoother drag for a wider safe tension window.',
    badgeText: 'Drag Upgrade',
    maxCastDist: 22,
    tensionBuildRate: 22,
    surgeTensionMultiplier: 1.65,
    tensionDecayRate: 42,
    safeThreshold: 66,
    warnThreshold: 86,
    reelPullSpeed: 6.8,
    staminaDrainRate: 21,
  },
  {
    id: 'heavy_rod',
    name: 'Heavy Lake Rod',
    shortLabel: 'Heavy Rod',
    cost: 95,
    description: 'Built for Mackinaw dives and massive deep-basin Sturgeon runs.',
    badgeText: 'Pro Rig',
    maxCastDist: 27,
    tensionBuildRate: 18,
    surgeTensionMultiplier: 1.45,
    tensionDecayRate: 48,
    safeThreshold: 72,
    warnThreshold: 89,
    reelPullSpeed: 8.2,
    staminaDrainRate: 26,
  },
];

export const GEAR_MAP: Record<GearTierId, GearConfig> = {
  cane_pole: GEAR_TIERS[0],
  spinning_reel: GEAR_TIERS[1],
  heavy_rod: GEAR_TIERS[2],
};

export const BAIT_ITEMS: BaitConfig[] = [
  {
    id: 'worm',
    name: 'Worm & Bobber',
    cost: 0,
    description: 'Balanced starter rig — reliable for Trout & Bass.',
    badgeText: 'All-Round',
  },
  {
    id: 'spinner',
    name: 'Spinnerbait',
    cost: 20,
    description: 'Flashes near reeds to tempt aggressive Bass & Rainbows.',
    badgeText: 'Shallows',
  },
  {
    id: 'deep_jig',
    name: 'Deep Spoon Jig',
    cost: 35,
    description: 'Sinks fast down the drop-off for Lake Trout (Mackinaw).',
    badgeText: 'Drop-Off',
  },
  {
    id: 'cut_bait',
    name: 'Heavy Cut Bait',
    cost: 50,
    description: 'Odor-rich bottom bait favored by giant White Sturgeon.',
    badgeText: 'Deep Basin',
  },
];

export const BAIT_MAP: Record<BaitId, BaitConfig> = {
  worm: BAIT_ITEMS[0],
  spinner: BAIT_ITEMS[1],
  deep_jig: BAIT_ITEMS[2],
  cut_bait: BAIT_ITEMS[3],
};

export function computeEffectiveGear(owned: Set<GearTierId>): GearConfig {
  if (owned.has('heavy_rod')) {
    return { ...GEAR_MAP.heavy_rod };
  }
  if (owned.has('spinning_reel')) {
    return { ...GEAR_MAP.spinning_reel };
  }
  return { ...GEAR_MAP.cane_pole };
}
