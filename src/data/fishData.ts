export type FishSpeciesId =
  | 'rainbow_trout'
  | 'lake_trout'
  | 'largemouth_bass'
  | 'white_sturgeon'
  | 'golden_carp'
  | 'yellow_perch'
  | 'smallmouth_bass';

export type FishZoneId = 'reeds' | 'shallow_mid' | 'dropoff' | 'deep_basin';

export type FightStyle = 'balanced' | 'headshake' | 'deep_dive' | 'long_run';

export type BaitId = 'worm' | 'spinner' | 'deep_jig' | 'cut_bait';

export interface FishSpeciesConfig {
  id: FishSpeciesId;
  name: string;
  subtitle: string;
  description: string;
  zone: FishZoneId;
  zoneLabel: string;
  /** Style 3 cutout PNG relative to public/ */
  spritePath: string;
  /** Optional 3/4 turn sprite used for dramatic surface breaches */
  turnSpritePath: string;
  /** Preferred water depth range (ft) for the hidden probability roll */
  preferredDepthFt: [number, number];
  /** Baits that significantly boost bite odds for this species */
  preferredBaits: BaitId[];
  weightRangeLbs: [number, number];
  lengthRangeIn: [number, number];
  baseValue: number;
  valuePerLb: number;
  maxStamina: number;
  surgeSpeed: number;
  surgePullForce: number;
  surgeDurationRange: [number, number];
  surgeCooldownRange: [number, number];
  fightStyle: FightStyle;
  /** Billboarded sprite scale (world units) when breaching above the water surface */
  breachScale: number;
  accentColor: string;
}

export const FISH_SPECIES: FishSpeciesConfig[] = [
  {
    id: 'rainbow_trout',
    name: 'Rainbow Trout',
    subtitle: 'Sierra Stream Fighter',
    description: 'Agile shallow-to-mid cruiser with crisp runs and sparkling surface leaps.',
    zone: 'shallow_mid',
    zoneLabel: 'Mid-Shelf',
    spritePath: 'assets/fish/rainbow_trout.png',
    turnSpritePath: 'assets/fish/rainbow_trout_turn.png',
    preferredDepthFt: [8, 28],
    preferredBaits: ['worm', 'spinner'],
    weightRangeLbs: [1.5, 6.5],
    lengthRangeIn: [13, 24],
    baseValue: 14,
    valuePerLb: 3.5,
    maxStamina: 62,
    surgeSpeed: 5.8,
    surgePullForce: 1.0,
    surgeDurationRange: [1.2, 2.0],
    surgeCooldownRange: [1.5, 2.6],
    fightStyle: 'balanced',
    breachScale: 2.35,
    accentColor: '#e86f8c',
  },
  {
    id: 'largemouth_bass',
    name: 'Largemouth Bass',
    subtitle: 'Lily Pad Ambush Predator',
    description: 'Lurks near the cattail reeds and erupts with aggressive surges and headshakes.',
    zone: 'reeds',
    zoneLabel: 'Reeds (Shallow)',
    spritePath: 'assets/fish/largemouth_bass.png',
    turnSpritePath: 'assets/fish/largemouth_bass_turn.png',
    preferredDepthFt: [4, 18],
    preferredBaits: ['worm', 'spinner'],
    weightRangeLbs: [2.2, 10.5],
    lengthRangeIn: [14, 25],
    baseValue: 18,
    valuePerLb: 4.0,
    maxStamina: 78,
    surgeSpeed: 6.4,
    surgePullForce: 1.18,
    surgeDurationRange: [1.0, 1.8],
    surgeCooldownRange: [1.2, 2.2],
    fightStyle: 'headshake',
    breachScale: 2.55,
    accentColor: '#6fbf59',
  },
  {
    id: 'lake_trout',
    name: 'Lake Trout',
    subtitle: 'Mackinaw',
    description: 'Deep drop-off heavyweight with relentless stamina and stubborn downward dives.',
    zone: 'dropoff',
    zoneLabel: 'Drop-Off',
    spritePath: 'assets/fish/lake_trout.png',
    turnSpritePath: 'assets/fish/lake_trout_turn.png',
    preferredDepthFt: [24, 48],
    preferredBaits: ['deep_jig'],
    weightRangeLbs: [6.0, 24.0],
    lengthRangeIn: [22, 38],
    baseValue: 34,
    valuePerLb: 3.2,
    maxStamina: 112,
    surgeSpeed: 7.0,
    surgePullForce: 1.32,
    surgeDurationRange: [1.6, 2.6],
    surgeCooldownRange: [1.4, 2.4],
    fightStyle: 'deep_dive',
    breachScale: 3.1,
    accentColor: '#d9c27c',
  },
  {
    id: 'white_sturgeon',
    name: 'White Sturgeon',
    subtitle: 'Ancient Basin Giant',
    description: 'Armored deep-basin oddball with massive weight and slow, unstoppable runs.',
    zone: 'deep_basin',
    zoneLabel: 'Deep Basin',
    spritePath: 'assets/fish/white_sturgeon.png',
    turnSpritePath: 'assets/fish/white_sturgeon_turn.png',
    preferredDepthFt: [40, 66],
    preferredBaits: ['cut_bait', 'deep_jig'],
    weightRangeLbs: [38.0, 185.0],
    lengthRangeIn: [48, 92],
    baseValue: 90,
    valuePerLb: 1.5,
    maxStamina: 160,
    surgeSpeed: 7.5,
    surgePullForce: 1.6,
    surgeDurationRange: [2.0, 3.2],
    surgeCooldownRange: [1.7, 2.9],
    fightStyle: 'long_run',
    breachScale: 4.3,
    accentColor: '#8baec2',
  },
  {
    id: 'golden_carp',
    name: 'Golden Carp',
    subtitle: 'Shallows & Dock Cruiser',
    description: 'Warm-water bruiser that cruises patiently along the reeds and wooden dock pilings.',
    zone: 'reeds',
    zoneLabel: 'Shallows & Docks',
    spritePath: 'assets/fish/golden_carp.png',
    turnSpritePath: 'assets/fish/golden_carp_turn.png',
    preferredDepthFt: [3, 16],
    preferredBaits: ['worm', 'cut_bait'],
    weightRangeLbs: [4.5, 16.0],
    lengthRangeIn: [17, 30],
    baseValue: 26,
    valuePerLb: 2.2,
    maxStamina: 95,
    surgeSpeed: 6.2,
    surgePullForce: 1.0,
    surgeDurationRange: [1.3, 2.2],
    surgeCooldownRange: [1.5, 2.6],
    fightStyle: 'balanced',
    breachScale: 2.3,
    accentColor: '#d9a441',
  },
  {
    id: 'yellow_perch',
    name: 'Yellow Perch',
    subtitle: 'Schooling Panfish',
    description: 'Striped weed-edge cruiser that flashes quickly at fluttering spoons and nightcrawlers.',
    zone: 'shallow_mid',
    zoneLabel: 'Weed Edges & Mid-Shelf',
    spritePath: 'assets/fish/yellow_perch.png',
    turnSpritePath: 'assets/fish/yellow_perch_turn.png',
    preferredDepthFt: [5, 24],
    preferredBaits: ['deep_jig', 'worm'],
    weightRangeLbs: [0.5, 2.2],
    lengthRangeIn: [8, 14.5],
    baseValue: 14,
    valuePerLb: 4.5,
    maxStamina: 48,
    surgeSpeed: 5.0,
    surgePullForce: 0.65,
    surgeDurationRange: [0.8, 1.4],
    surgeCooldownRange: [1.2, 2.0],
    fightStyle: 'balanced',
    breachScale: 1.6,
    accentColor: '#d4b84a',
  },
  {
    id: 'smallmouth_bass',
    name: 'Smallmouth Bass',
    subtitle: 'Bronzeback Acrobatic Fighter',
    description: 'Patrols rocky drop-offs and explodes on twitching jerkbaits with leaping runs.',
    zone: 'dropoff',
    zoneLabel: 'Rocky Drop-Offs',
    spritePath: 'assets/fish/smallmouth_bass.png',
    turnSpritePath: 'assets/fish/smallmouth_bass_turn.png',
    preferredDepthFt: [10, 34],
    preferredBaits: ['spinner', 'deep_jig'],
    weightRangeLbs: [1.8, 6.2],
    lengthRangeIn: [13, 21],
    baseValue: 32,
    valuePerLb: 3.8,
    maxStamina: 88,
    surgeSpeed: 6.8,
    surgePullForce: 1.05,
    surgeDurationRange: [1.1, 1.9],
    surgeCooldownRange: [1.2, 2.1],
    fightStyle: 'headshake',
    breachScale: 2.25,
    accentColor: '#a68c54',
  },
];

export const FISH_SPECIES_MAP: Record<FishSpeciesId, FishSpeciesConfig> = {
  rainbow_trout: FISH_SPECIES[0],
  largemouth_bass: FISH_SPECIES[1],
  lake_trout: FISH_SPECIES[2],
  white_sturgeon: FISH_SPECIES[3],
  golden_carp: FISH_SPECIES[4],
  yellow_perch: FISH_SPECIES[5],
  smallmouth_bass: FISH_SPECIES[6],
};

export interface CaughtFishRecord {
  uid: string;
  species: FishSpeciesConfig;
  weightLbs: number;
  lengthIn: number;
  value: number;
  depthCaughtFt: number;
  portraitSrc: string;
  isNewRecord: boolean;
}

/**
 * Hidden probability roll weighted by actual water depth at the bobber
 * and equipped bait preference. Keeps soft tails so surprise catches occur.
 */
export function rollCatchAtDepth(depthFt: number, baitId: BaitId): FishSpeciesConfig {
  const weights: number[] = FISH_SPECIES.map((sp) => {
    const [dMin, dMax] = sp.preferredDepthFt;
    let depthWeight = 1.0;

    if (depthFt >= dMin && depthFt <= dMax) {
      // Center of preferred range gets a modest peak
      const mid = (dMin + dMax) * 0.5;
      const halfSpan = Math.max(1, (dMax - dMin) * 0.5);
      const norm = Math.abs(depthFt - mid) / halfSpan;
      depthWeight = 1.0 + (1 - norm) * 0.35;
    } else {
      const dist = depthFt < dMin ? dMin - depthFt : depthFt - dMax;
      // Soft exponential falloff — rare surprises still happen near borders
      depthWeight = Math.max(0.06, Math.exp(-(dist * dist) / (2 * 9.5 * 9.5)));
    }

    const baitBonus = sp.preferredBaits.includes(baitId) ? 1.8 : 0.85;
    return depthWeight * baitBonus;
  });

  const total = weights.reduce((sum, w) => sum + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < FISH_SPECIES.length; i++) {
    r -= weights[i];
    if (r <= 0) return FISH_SPECIES[i];
  }
  return FISH_SPECIES[0];
}

export function rollFishSpecimen(species: FishSpeciesConfig): {
  weightLbs: number;
  lengthIn: number;
  value: number;
  sizeRatio: number;
} {
  // Slight bell bias so trophies feel exciting while common catches stay grounded
  const u = Math.min(1, Math.max(0, (Math.random() + Math.random()) * 0.55));
  const [minW, maxW] = species.weightRangeLbs;
  const [minL, maxL] = species.lengthRangeIn;

  const weightLbs = Math.round((minW + (maxW - minW) * u) * 10) / 10;
  const lengthIn = Math.round((minL + (maxL - minL) * Math.pow(u, 0.78)) * 10) / 10;
  const value = Math.round(species.baseValue + weightLbs * species.valuePerLb);

  return { weightLbs, lengthIn, value, sizeRatio: u };
}
