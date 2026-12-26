import type { ChartFormat } from '@muniplay/core';
import {
  type DemoAudioPcm,
  type DemoMusicRecipe,
  createMulberry32,
  midiToFreq,
  polyBlep,
  renderDemoAudioPcm,
  synthesizeChartGuideAudio,
  synthesizeChartGuidePcm,
} from './dsp.js';
import { HYPERION_120_C2S, HYPERION_120_RECIPE } from './hyperion-120.js';
import { PARALLAX_PARADOX_C2S, PARALLAX_PARADOX_RECIPE } from './parallax-paradox.js';
import { PRISM_CALIBRATION_RECIPE, PRISM_CALIBRATION_SOURCES } from './prism-calibration.js';

export type {
  BassSection,
  ChordSection,
  DemoAudioPcm,
  DemoMusicRecipe,
  DrumSection,
  DrumStyle,
  SynthNoteEvent,
  TempoSegment,
} from './dsp.js';
export {
  createMulberry32,
  midiToFreq,
  polyBlep,
  renderDemoAudioPcm,
  synthesizeChartGuideAudio,
  synthesizeChartGuidePcm,
};
export {
  HYPERION_120_C2S,
  HYPERION_120_RECIPE,
  PARALLAX_PARADOX_C2S,
  PARALLAX_PARADOX_RECIPE,
  PRISM_CALIBRATION_RECIPE,
  PRISM_CALIBRATION_SOURCES,
};

export interface DemoSources {
  readonly c2s: string;
  readonly sus?: string;
  readonly ugc?: string;
}

export interface DemoEntry {
  readonly id: 'prism-calibration' | 'parallax-paradox' | 'hyperion-120';
  readonly title: string;
  readonly subtitle: string;
  readonly artist: string;
  readonly bpmDisplay: string;
  readonly difficulty: number;
  readonly difficultyLabel: 'BASIC' | 'ADVANCED' | 'EXPERT' | 'MASTER' | 'ULTIMA';
  readonly level: number;
  readonly tags: readonly string[];
  readonly defaultFormat: ChartFormat;
  readonly sources: DemoSources;
  readonly recipe: DemoMusicRecipe;
  synthesizePcm(sampleRate?: number): DemoAudioPcm;
}

export const PRISM_CALIBRATION_DEMO: DemoEntry = Object.freeze({
  id: 'prism-calibration',
  title: 'Prism Calibration',
  subtitle: 'Full Note-Type & Format Parity Suite (.c2s / .sus / .ugc)',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '140',
  difficulty: 2,
  difficultyLabel: 'EXPERT',
  level: 12.5,
  tags: [
    'C2S + SUS + UGC',
    'Width 2..16',
    'All 8 ExTap',
    'All 6 Air',
    'All 16 AirCrush',
    'AER + NCL + MNE',
  ],
  defaultFormat: 'c2s',
  sources: Object.freeze({
    c2s: PRISM_CALIBRATION_SOURCES.c2s,
    sus: PRISM_CALIBRATION_SOURCES.sus,
    ugc: PRISM_CALIBRATION_SOURCES.ugc,
  }),
  recipe: PRISM_CALIBRATION_RECIPE,
  synthesizePcm(sampleRate = 44100): DemoAudioPcm {
    return renderDemoAudioPcm(PRISM_CALIBRATION_RECIPE, sampleRate);
  },
});

export const PARALLAX_PARADOX_DEMO: DemoEntry = Object.freeze({
  id: 'parallax-paradox',
  title: 'Parallax Paradox',
  subtitle: 'Multi-Timeline Soflan, Reverse Scroll & DCM Kinematics',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '150 (75–300)',
  difficulty: 3,
  difficultyLabel: 'MASTER',
  level: 13.8,
  tags: [
    'BPM 75–300 Invariance',
    'SFL Freeze & Reverse',
    'SLP + SLA Split',
    'DCM Gates',
  ],
  defaultFormat: 'c2s',
  sources: Object.freeze({
    c2s: PARALLAX_PARADOX_C2S,
  }),
  recipe: PARALLAX_PARADOX_RECIPE,
  synthesizePcm(sampleRate = 44100): DemoAudioPcm {
    return renderDemoAudioPcm(PARALLAX_PARADOX_RECIPE, sampleRate);
  },
});

export const HYPERION_120_DEMO: DemoEntry = Object.freeze({
  id: 'hyperion-120',
  title: 'Hyperion 120',
  subtitle: '3,000-Judge 120fps Stress Benchmark & Quad-Weave Climax',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '180',
  difficulty: 4,
  difficultyLabel: 'ULTIMA',
  level: 15.2,
  tags: [
    '3,000 Judges Exact',
    'Quad SLC/ASC Weaves',
    'Rainbow ALD Curtains',
    '120fps Benchmark',
  ],
  defaultFormat: 'c2s',
  sources: Object.freeze({
    c2s: HYPERION_120_C2S,
  }),
  recipe: HYPERION_120_RECIPE,
  synthesizePcm(sampleRate = 44100): DemoAudioPcm {
    return renderDemoAudioPcm(HYPERION_120_RECIPE, sampleRate);
  },
});

export const DEMO_CATALOG: readonly DemoEntry[] = Object.freeze([
  PRISM_CALIBRATION_DEMO,
  PARALLAX_PARADOX_DEMO,
  HYPERION_120_DEMO,
]);

export function getDemoById(id: string): DemoEntry | undefined {
  for (let i = 0; i < DEMO_CATALOG.length; i++) {
    if (DEMO_CATALOG[i].id === id) return DEMO_CATALOG[i];
  }
  return undefined;
}
