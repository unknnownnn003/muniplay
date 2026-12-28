import type { ChartFormat } from '@muniplay/core';
import { type StudioLocale, t } from '../i18n/index.js';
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
  readonly subtitleKey: 'demoPrismSubtitle' | 'demoParallaxSubtitle' | 'demoHyperionSubtitle';
  readonly artist: string;
  readonly bpmDisplay: string;
  readonly difficulty: number;
  readonly difficultyLabel: 'BASIC' | 'ADVANCED' | 'EXPERT' | 'MASTER' | 'ULTIMA';
  readonly level: number;
  readonly defaultFormat: ChartFormat;
  readonly sources: DemoSources;
  readonly recipe: DemoMusicRecipe;
  synthesizePcm(sampleRate?: number): DemoAudioPcm;
}

export const PRISM_CALIBRATION_DEMO: DemoEntry = Object.freeze({
  id: 'prism-calibration',
  title: 'Prism Calibration',
  subtitleKey: 'demoPrismSubtitle',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '140',
  difficulty: 2,
  difficultyLabel: 'EXPERT',
  level: 12.5,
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
  subtitleKey: 'demoParallaxSubtitle',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '150 (75–300)',
  difficulty: 3,
  difficultyLabel: 'MASTER',
  level: 13.8,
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
  subtitleKey: 'demoHyperionSubtitle',
  artist: 'MuniPlay Sound Lab',
  bpmDisplay: '180',
  difficulty: 4,
  difficultyLabel: 'ULTIMA',
  level: 15.2,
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

export function demoSubtitle(demo: DemoEntry, locale: StudioLocale): string {
  return t(locale, demo.subtitleKey);
}

export function getDemoById(id: string): DemoEntry | undefined {
  for (let i = 0; i < DEMO_CATALOG.length; i++) {
    if (DEMO_CATALOG[i].id === id) return DEMO_CATALOG[i];
  }
  return undefined;
}
