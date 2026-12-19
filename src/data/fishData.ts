export type FishSpeciesId =
  | 'rainbow_trout'
  | 'lake_trout'
  | 'largemouth_bass'
  | 'white_sturgeon';

export type FishZoneId = 'reeds' | 'shallow_mid' | 'dropoff' | 'deep_basin';

export type FishBehaviorState = 'CRUISE' | 'INSPECT' | 'HOOKED_SURGE' | 'TIRED';

/** How a fish visually turns around when its facing changes (A/B tested in the Physics Lab). */
export type TurnMode = 'INSTANT' | 'SMOOTH_SQUASH' | 'TURN_FRAME';

export type FightStyle = 'balanced' | 'headshake' | 'deep_dive' | 'long_run';

export interface FishPhysicsParams {
  /** Number of Rope spine vertices (16–20 recommended). */
  segments: number;
  /** Number of sine wave cycles from snout to tail. */
  waveCycles: number;
  /** Base horizontal patrol speed (px/s). */
  cruiseSpeed: number;
  cruiseWaveSpeed: number;
  cruiseWaveAmp: number;
  inspectWaveSpeed: number;
  inspectWaveAmp: number;
  /** Surge pull speed (px/s). */
  surgeSpeed: number;
  surgeWaveSpeed: number;
  surgeWaveAmp: number;
  /** Multiplier applied to line pull & tension while surging. */
  surgePullForce: number;
  tiredWaveSpeed: number;
  tiredWaveAmp: number;
}

export interface FishSpeciesConfig {
  id: FishSpeciesId;
  name: string;
  subtitle: string;
  description: string;
  zone: FishZoneId;
  zoneLabel: string;
  /** Normalized horizontal lake bounds [0..1] of 1280px scene width. */
  xRangeNorm: [number, number];
  /** Normalized depth bounds [0..1] between waterline and local lakebed. */
  depthRangeNorm: [number, number];
  /** Rendered world length (px) regardless of source PNG resolution. */
  worldLengthRange: [number, number];
  weightRangeLbs: [number, number];
  lengthRangeIn: [number, number];
  baseValue: number;
  valuePerLb: number;
  maxStamina: number;
  surgeDurationRange: [number, number];
  surgeCooldownRange: [number, number];
  fightStyle: FightStyle;
  physics: FishPhysicsParams;
  accentColor: string;
}

export const FISH_SPECIES: FishSpeciesConfig[] = [
  {
    id: 'rainbow_trout',
    name: 'Rainbow Trout',
    subtitle: 'Sierra Stream Fighter',
    description: 'Agile shallow-to-mid cruiser with a crisp, fast tail kick and clean acrobatic pulls.',
    zone: 'shallow_mid',
    zoneLabel: 'Shallow / Mid',
    xRangeNorm: [0.22, 0.56],
    depthRangeNorm: [0.16, 0.54],
    worldLengthRange: [88, 122],
    weightRangeLbs: [1.5, 6.5],
    lengthRangeIn: [13, 24],
    baseValue: 12,
    valuePerLb: 3.5,
    maxStamina: 62,
    surgeDurationRange: [1.2, 2.1],
    surgeCooldownRange: [1.6, 2.7],
    fightStyle: 'balanced',
    accentColor: '#e86f8c',
    physics: {
      segments: 18,
      waveCycles: 1.2,
      cruiseSpeed: 56,
      cruiseWaveSpeed: 4.2,
      cruiseWaveAmp: 2.5,
      inspectWaveSpeed: 2.6,
      inspectWaveAmp: 1.5,
      surgeSpeed: 148,
      surgeWaveSpeed: 9.0,
      surgeWaveAmp: 5.0,
      surgePullForce: 1.0,
      tiredWaveSpeed: 1.9,
      tiredWaveAmp: 3.0,
    },
  },
  {
    id: 'largemouth_bass',
    name: 'Largemouth Bass',
    subtitle: 'Lily Pad Ambush Predator',
    description: 'Hugs the shallow reeds and erupts with aggressive surges and rattling headshakes.',
    zone: 'reeds',
    zoneLabel: 'Reeds & Pads',
    xRangeNorm: [0.18, 0.40],
    depthRangeNorm: [0.12, 0.44],
    worldLengthRange: [92, 128],
    weightRangeLbs: [2.2, 10.5],
    lengthRangeIn: [14, 25],
    baseValue: 16,
    valuePerLb: 4.0,
    maxStamina: 78,
    surgeDurationRange: [1.0, 1.9],
    surgeCooldownRange: [1.3, 2.3],
    fightStyle: 'headshake',
    accentColor: '#6fbf59',
    physics: {
      segments: 18,
      waveCycles: 1.15,
      cruiseSpeed: 48,
      cruiseWaveSpeed: 4.0,
      cruiseWaveAmp: 2.8,
      inspectWaveSpeed: 2.6,
      inspectWaveAmp: 1.6,
      surgeSpeed: 162,
      surgeWaveSpeed: 10.0,
      surgeWaveAmp: 6.0,
      surgePullForce: 1.18,
      tiredWaveSpeed: 1.8,
      tiredWaveAmp: 3.3,
    },
  },
  {
    id: 'lake_trout',
    name: 'Lake Trout',
    subtitle: 'Mackinaw',
    description: 'Deep drop-off heavyweight with relentless stamina and stubborn downward dives.',
    zone: 'dropoff',
    zoneLabel: 'Mid-Lake Drop-Off',
    xRangeNorm: [0.55, 0.78],
    depthRangeNorm: [0.45, 0.84],
    worldLengthRange: [115, 158],
    weightRangeLbs: [6.0, 24.0],
    lengthRangeIn: [22, 38],
    baseValue: 32,
    valuePerLb: 3.2,
    maxStamina: 118,
    surgeDurationRange: [1.7, 2.8],
    surgeCooldownRange: [1.5, 2.5],
    fightStyle: 'deep_dive',
    accentColor: '#d9c27c',
    physics: {
      segments: 18,
      waveCycles: 1.25,
      cruiseSpeed: 42,
      cruiseWaveSpeed: 3.4,
      cruiseWaveAmp: 2.2,
      inspectWaveSpeed: 2.2,
      inspectWaveAmp: 1.3,
      surgeSpeed: 134,
      surgeWaveSpeed: 8.0,
      surgeWaveAmp: 5.0,
      surgePullForce: 1.35,
      tiredWaveSpeed: 1.6,
      tiredWaveAmp: 2.8,
    },
  },
  {
    id: 'white_sturgeon',
    name: 'White Sturgeon',
    subtitle: 'Ancient Basin Giant',
    description: 'Armored deep-basin oddball with massive weight and slow, unstoppable runs.',
    zone: 'deep_basin',
    zoneLabel: 'Deep Basin',
    xRangeNorm: [0.74, 0.96],
    depthRangeNorm: [0.72, 0.94],
    worldLengthRange: [165, 225],
    weightRangeLbs: [38.0, 185.0],
    lengthRangeIn: [48, 92],
    baseValue: 85,
    valuePerLb: 1.5,
    maxStamina: 175,
    surgeDurationRange: [2.2, 3.6],
    surgeCooldownRange: [1.8, 3.0],
    fightStyle: 'long_run',
    accentColor: '#8baec2',
    physics: {
      segments: 20,
      waveCycles: 1.45,
      cruiseSpeed: 30,
      cruiseWaveSpeed: 2.4,
      cruiseWaveAmp: 2.0,
      inspectWaveSpeed: 1.8,
      inspectWaveAmp: 1.0,
      surgeSpeed: 112,
      surgeWaveSpeed: 6.5,
      surgeWaveAmp: 4.5,
      surgePullForce: 1.75,
      tiredWaveSpeed: 1.4,
      tiredWaveAmp: 2.5,
    },
  },
];

export const FISH_SPECIES_MAP: Record<FishSpeciesId, FishSpeciesConfig> = {
  rainbow_trout: FISH_SPECIES[0],
  largemouth_bass: FISH_SPECIES[1],
  lake_trout: FISH_SPECIES[2],
  white_sturgeon: FISH_SPECIES[3],
};

export interface CaughtFishRecord {
  uid: string;
  species: FishSpeciesConfig;
  weightLbs: number;
  lengthIn: number;
  value: number;
  portraitSrc: string;
  isNewRecord: boolean;
}

export function rollFishSpecimen(species: FishSpeciesConfig): {
  weightLbs: number;
  lengthIn: number;
  worldLength: number;
  value: number;
  sizeRatio: number;
} {
  // Slight bell bias so trophies feel exciting and common catches stay grounded
  const u = Math.min(1, Math.max(0, (Math.random() + Math.random()) * 0.55));
  const [minW, maxW] = species.weightRangeLbs;
  const [minL, maxL] = species.lengthRangeIn;
  const [minPx, maxPx] = species.worldLengthRange;

  const weightLbs = Math.round((minW + (maxW - minW) * u) * 10) / 10;
  const lengthIn = Math.round((minL + (maxL - minL) * Math.pow(u, 0.78)) * 10) / 10;
  const worldLength = minPx + (maxPx - minPx) * Math.pow(u, 0.85);
  const value = Math.round(species.baseValue + weightLbs * species.valuePerLb);

  return { weightLbs, lengthIn, worldLength, value, sizeRatio: u };
}
