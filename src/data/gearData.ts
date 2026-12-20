import type { BaitId } from './fishData';

export type GearTierId = 'cane_pole' | 'spinning_reel' | 'heavy_rod';
export type VesselId = 'kayak' | 'jon_boat' | 'harbor_patrol';

export interface MarketplaceMeta {
  seller: string;
  rating: string;
  reviews: number;
  distance: string;
  condition: string;
  blurb: string;
  icon: string;
  accentHex: string;
  modelPath?: string;
}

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
  market: MarketplaceMeta;
}

export interface BaitConfig {
  id: BaitId;
  name: string;
  cost: number;
  description: string;
  badgeText: string;
  market: MarketplaceMeta;
}

export interface VesselConfig {
  id: VesselId;
  name: string;
  shortLabel: string;
  cost: number;
  maxSpeed: number;
  description: string;
  modelPath?: string;
  market: MarketplaceMeta;
}

export const GEAR_TIERS: GearConfig[] = [
  {
    id: 'cane_pole',
    name: 'Bank Rod (Cane Pole)',
    shortLabel: 'Bank Rod',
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
    market: {
      seller: 'Uncle Dale',
      rating: '4.2',
      reviews: 19,
      distance: '2 mi away · Porch pickup',
      condition: 'Used — Slight curve',
      blurb: 'Pulled out of my shed. Still bends the right way most days.',
      icon: '🎣',
      accentHex: '#4f6d52',
    },
  },
  {
    id: 'spinning_reel',
    name: 'Spinning Reel Combo',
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
    market: {
      seller: 'Kevin T.',
      rating: '4.8',
      reviews: 44,
      distance: '9 mi away · Local pickup',
      condition: 'Good — Barely birds-nested',
      blurb: 'Used twice before I remembered I hate waking up at 5 AM.',
      icon: '🧵',
      accentHex: '#2f657a',
      modelPath: 'assets/models/gear/fishing_rod.glb',
    },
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
    market: {
      seller: 'Randy "BassMaster"',
      rating: '4.6',
      reviews: 71,
      distance: '14 mi away · Cash only',
      condition: 'Like New — No lowballers',
      blurb: 'Overkill for bluegill. Will haul a couch off the drop-off.',
      icon: '🪝',
      accentHex: '#5a432f',
      modelPath: 'assets/models/gear/fishing_rod.glb',
    },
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
    name: 'Worm & Bobber Tub',
    cost: 0,
    description: 'Balanced starter rig — reliable for Trout & Bass.',
    badgeText: 'All-Round',
    market: {
      seller: 'Pine Creek Bait Shack',
      rating: '4.5',
      reviews: 108,
      distance: '3 mi away · Cooler outside',
      condition: 'Fresh-ish',
      blurb: 'About two dozen nightcrawlers. Leave exact change in the tin.',
      icon: '🪱',
      accentHex: '#5d4a3a',
    },
  },
  {
    id: 'spinner',
    name: 'Minnow Jerkbait',
    cost: 20,
    description: 'Darts & flashes near reeds to tempt aggressive Bass & Rainbows.',
    badgeText: 'Shallows',
    market: {
      seller: 'Trevor M.',
      rating: '4.9',
      reviews: 33,
      distance: '7 mi away · Meet at gas station',
      condition: 'Barely snagged',
      blurb: 'Suspended in the garage for 3 summers. Paint is still crispy.',
      icon: '🐟',
      accentHex: '#3f7650',
      modelPath: 'assets/models/lures/jerkbait.glb',
    },
  },
  {
    id: 'deep_jig',
    name: 'Hammered Spoon',
    cost: 35,
    description: 'Sinks fast down the drop-off for Lake Trout (Mackinaw).',
    badgeText: 'Drop-Off',
    market: {
      seller: 'Brenda K.',
      rating: '4.7',
      reviews: 62,
      distance: '11 mi away · Local pickup',
      condition: 'Shiny — One tooth mark',
      blurb: 'Found it stuck on my husband’s waders. Price is firm.',
      icon: '🥄',
      accentHex: '#4f6478',
      modelPath: 'assets/models/lures/spoon.glb',
    },
  },
  {
    id: 'cut_bait',
    name: 'Heavy Cut Bait',
    cost: 50,
    description: 'Odor-rich bottom bait favored by giant White Sturgeon.',
    badgeText: 'Deep Basin',
    market: {
      seller: 'Big Al (Behind Laundromat)',
      rating: '3.9',
      reviews: 14,
      distance: '18 mi away · Bring cooler',
      condition: 'Aromatic',
      blurb: 'Keep it double-bagged. Sturgeon can smell this two counties over.',
      icon: '🥩',
      accentHex: '#6c3e3b',
    },
  },
];

export const BAIT_MAP: Record<BaitId, BaitConfig> = {
  worm: BAIT_ITEMS[0],
  spinner: BAIT_ITEMS[1],
  deep_jig: BAIT_ITEMS[2],
  cut_bait: BAIT_ITEMS[3],
};

export const VESSEL_ITEMS: VesselConfig[] = [
  {
    id: 'kayak',
    name: 'Beat-Up Orange Kayak',
    shortLabel: 'Kayak',
    cost: 0,
    maxSpeed: 10.6,
    description: 'Plastic sit-on-top hull with paddle. Gets you past the reeds.',
    market: {
      seller: 'Garrett S.',
      rating: '4.4',
      reviews: 27,
      distance: '4 mi away · Curb pickup',
      condition: 'Fair — Flex-taped',
      blurb: 'Only leaks a cup an hour if you lean left. Includes mismatched paddle.',
      icon: '🛶',
      accentHex: '#b95524',
    },
  },
  {
    id: 'jon_boat',
    name: '12ft Aluminum Jon Boat',
    shortLabel: 'Jon Boat',
    cost: 160,
    maxSpeed: 13.8,
    description: 'Flat-bottom aluminum hull with bench seats & clamp-on trolling motor.',
    market: {
      seller: 'Duane H.',
      rating: '4.7',
      reviews: 51,
      distance: '14 mi away · Bring truck',
      condition: 'Solid — Few dents',
      blurb: 'Battery holds most of a morning. Great for the drop-off. No trades.',
      icon: '🚤',
      accentHex: '#506472',
    },
  },
  {
    id: 'harbor_patrol',
    name: 'Rusty Harbor Patrol Boat',
    shortLabel: 'Patrol Boat',
    cost: 420,
    maxSpeed: 16.5,
    description: 'Fixer-upper steel patrol hull for conquering the deepest basin runs.',
    modelPath: 'assets/models/boats/rusty_harbor_patrol.glb',
    market: {
      seller: 'County Surplus Auction',
      rating: '3.6',
      reviews: 8,
      distance: '24 mi away · Dock pickup',
      condition: 'Ran when parked',
      blurb: 'Decommissioned in 1998. Siren still chirps when it rains. As-is.',
      icon: '🚢',
      accentHex: '#465258',
      modelPath: 'assets/models/boats/rusty_harbor_patrol.glb',
    },
  },
];

export const VESSEL_MAP: Record<VesselId, VesselConfig> = {
  kayak: VESSEL_ITEMS[0],
  jon_boat: VESSEL_ITEMS[1],
  harbor_patrol: VESSEL_ITEMS[2],
};

export const SELLER_REPLIES: readonly string[] = [
  'Yes.',
  'Pending.',
  'No lowballers, I know what I got.',
  "If it's up, it's available.",
  'Read the ad.',
  'Cash only, porch pickup.',
  'First come first serve, no holds.',
];

export function computeEffectiveGear(owned: Set<GearTierId>): GearConfig {
  if (owned.has('heavy_rod')) {
    return { ...GEAR_MAP.heavy_rod };
  }
  if (owned.has('spinning_reel')) {
    return { ...GEAR_MAP.spinning_reel };
  }
  return { ...GEAR_MAP.cane_pole };
}
