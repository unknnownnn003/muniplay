/**
 * 10 distinct clean-room arcade stage palettes (0..9).
 */
export interface StagePalette {
  readonly id: number;
  readonly name: string;
  readonly skyTop: readonly [number, number, number];
  readonly skyHorizon: readonly [number, number, number];
  readonly skyGlow: readonly [number, number, number];
  readonly deckBase: readonly [number, number, number];
  readonly railTrim: readonly [number, number, number];
  readonly goalLine: readonly [number, number, number];
  readonly keyBeam: readonly [number, number, number];
  readonly wallTrim: readonly [number, number, number];
}

export const STAGE_PALETTES: readonly StagePalette[] = Object.freeze([
  // 0: Luminous Cyan / Cobalt (Classic Cyber Arcade)
  {
    id: 0,
    name: 'Luminous',
    skyTop: [0.02, 0.04, 0.12],
    skyHorizon: [0.06, 0.16, 0.34],
    skyGlow: [0.16, 0.72, 1.0],
    deckBase: [0.05, 0.08, 0.15],
    railTrim: [0.18, 0.82, 1.0],
    goalLine: [0.45, 0.92, 1.0],
    keyBeam: [0.22, 0.82, 1.0],
    wallTrim: [0.25, 0.85, 1.0],
  },
  // 1: Crimson Solar
  {
    id: 1,
    name: 'Crimson',
    skyTop: [0.12, 0.02, 0.05],
    skyHorizon: [0.32, 0.07, 0.12],
    skyGlow: [1.0, 0.28, 0.34],
    deckBase: [0.12, 0.05, 0.07],
    railTrim: [1.0, 0.32, 0.38],
    goalLine: [1.0, 0.62, 0.35],
    keyBeam: [1.0, 0.38, 0.42],
    wallTrim: [1.0, 0.35, 0.4],
  },
  // 2: Emerald Cyber
  {
    id: 2,
    name: 'Emerald',
    skyTop: [0.02, 0.1, 0.08],
    skyHorizon: [0.05, 0.26, 0.2],
    skyGlow: [0.18, 0.95, 0.62],
    deckBase: [0.04, 0.1, 0.09],
    railTrim: [0.2, 0.95, 0.65],
    goalLine: [0.48, 1.0, 0.72],
    keyBeam: [0.2, 0.92, 0.6],
    wallTrim: [0.22, 0.95, 0.65],
  },
  // 3: Royal Violet Nebula
  {
    id: 3,
    name: 'Nebula',
    skyTop: [0.07, 0.02, 0.14],
    skyHorizon: [0.22, 0.08, 0.38],
    skyGlow: [0.72, 0.36, 1.0],
    deckBase: [0.08, 0.05, 0.14],
    railTrim: [0.75, 0.42, 1.0],
    goalLine: [0.88, 0.62, 1.0],
    keyBeam: [0.74, 0.44, 1.0],
    wallTrim: [0.78, 0.45, 1.0],
  },
  // 4: Golden Amber
  {
    id: 4,
    name: 'Radiant',
    skyTop: [0.11, 0.07, 0.02],
    skyHorizon: [0.3, 0.2, 0.05],
    skyGlow: [1.0, 0.78, 0.22],
    deckBase: [0.11, 0.09, 0.05],
    railTrim: [1.0, 0.8, 0.28],
    goalLine: [1.0, 0.92, 0.55],
    keyBeam: [1.0, 0.82, 0.32],
    wallTrim: [1.0, 0.8, 0.3],
  },
  // 5: Sakura Rose
  {
    id: 5,
    name: 'Sakura',
    skyTop: [0.12, 0.04, 0.1],
    skyHorizon: [0.34, 0.14, 0.28],
    skyGlow: [1.0, 0.52, 0.82],
    deckBase: [0.11, 0.06, 0.1],
    railTrim: [1.0, 0.58, 0.84],
    goalLine: [1.0, 0.78, 0.92],
    keyBeam: [1.0, 0.56, 0.82],
    wallTrim: [1.0, 0.6, 0.85],
  },
  // 6: Arctic Silver
  {
    id: 6,
    name: 'Arctic',
    skyTop: [0.05, 0.08, 0.13],
    skyHorizon: [0.18, 0.26, 0.36],
    skyGlow: [0.76, 0.9, 1.0],
    deckBase: [0.07, 0.09, 0.12],
    railTrim: [0.78, 0.9, 1.0],
    goalLine: [0.92, 0.97, 1.0],
    keyBeam: [0.72, 0.88, 1.0],
    wallTrim: [0.8, 0.92, 1.0],
  },
  // 7: Sunset Coral
  {
    id: 7,
    name: 'Sunset',
    skyTop: [0.1, 0.04, 0.12],
    skyHorizon: [0.38, 0.15, 0.14],
    skyGlow: [1.0, 0.52, 0.28],
    deckBase: [0.11, 0.06, 0.09],
    railTrim: [1.0, 0.56, 0.34],
    goalLine: [1.0, 0.78, 0.45],
    keyBeam: [1.0, 0.58, 0.36],
    wallTrim: [1.0, 0.55, 0.32],
  },
  // 8: Abyssal Indigo
  {
    id: 8,
    name: 'Abyssal',
    skyTop: [0.01, 0.02, 0.07],
    skyHorizon: [0.05, 0.08, 0.22],
    skyGlow: [0.28, 0.46, 1.0],
    deckBase: [0.03, 0.04, 0.1],
    railTrim: [0.32, 0.52, 1.0],
    goalLine: [0.5, 0.68, 1.0],
    keyBeam: [0.34, 0.56, 1.0],
    wallTrim: [0.35, 0.55, 1.0],
  },
  // 9: Obsidian Monochrome
  {
    id: 9,
    name: 'Obsidian',
    skyTop: [0.02, 0.02, 0.03],
    skyHorizon: [0.09, 0.09, 0.11],
    skyGlow: [0.85, 0.88, 0.94],
    deckBase: [0.04, 0.04, 0.05],
    railTrim: [0.82, 0.85, 0.9],
    goalLine: [1.0, 1.0, 1.0],
    keyBeam: [0.85, 0.88, 0.94],
    wallTrim: [0.8, 0.84, 0.9],
  },
]);

export function getStagePalette(index = 0): StagePalette {
  const safe = Number.isFinite(index) ? Math.abs(Math.floor(index)) % STAGE_PALETTES.length : 0;
  return STAGE_PALETTES[safe];
}
