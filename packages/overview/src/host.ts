import type { ChartData, PlayOptions } from '@muniplay/core';
import type { GameAssetPack } from '@muniplay/renderer';
import type { MarkKind } from './model.js';
import type { Layers } from './draw.js';
import type { OverviewLocale, OverviewText } from './text.js';
import type { OverviewTheme } from './theme.js';

export type OverviewNoteSkin = 'flat' | 'official';

/** What the heading and the exported picture say about the chart. */
export interface OverviewMetadata {
  readonly title: string;
  readonly artist: string;
  readonly designer: string;
  /** 0 BASIC, 1 ADVANCED, 2 EXPERT, 3 MASTER, 4 ULTIMA, 5 WORLD'S END. Selects the colour of the label. */
  readonly difficulty: number;
  readonly difficultyLabel: string;
  readonly level: number;
  /** Shown instead of `level`, for example `14+`. */
  readonly levelDisplay?: string;
  readonly bpmDisplay: string;
  readonly jacketUrl?: string | null;
}

export const EMPTY_METADATA: OverviewMetadata = {
  title: '', artist: '', designer: '', difficulty: 3, difficultyLabel: '', level: 0, bpmDisplay: '', jacketUrl: null,
};

export interface OverviewSettings {
  readonly skin: OverviewNoteSkin;
  readonly showHeaven: boolean;
  readonly showAir: boolean;
}

export interface OverviewListener {
  time(ms: number): void;
  /** Another chart was loaded. */
  chart(): void;
  /** The play options changed, or a change of mode replaced the chart. */
  options(): void;
  settings(next: OverviewSettings, previous: OverviewSettings): void;
  /** The locale or the metadata changed. */
  metadata(): void;
}

/** The part of the game asset pack that the panel draws with. */
export type OverviewAssets = Pick<GameAssetPack, 'baseUrl' | 'notesAtlas' | 'ribbons'>
  & Partial<Pick<GameAssetPack, 'manifest' | 'notesAtlasImage' | 'ribbonImages'>>;

/** A spot in the chart. Measures count as on the picture and beats start at 1. */
export interface OverviewPosition {
  readonly ms: number;
  readonly measure: number;
  readonly beat: number;
}

export interface OverviewSelection extends OverviewPosition {
  readonly noteId: number | null;
  readonly kind: MarkKind;
  readonly lane: number;
  readonly width: number;
}

/** Everything the panel needs from the page around it: a player, or a plain embed. */
export interface OverviewHost {
  getChart(): ChartData | null;
  getAssetPack(): OverviewAssets | null;
  getPlayOptions(): PlayOptions;
  getMediaMs(): number;
  getDurationMs(): number;
  seek(ms: number): void;
  getLocale(): OverviewLocale;
  getMetadata(): OverviewMetadata;
  /** False while the chart on screen does not match the metadata yet. */
  metadataReady(): boolean;
  getSettings(): OverviewSettings;
  updateSettings(change: Partial<OverviewSettings>): void;
  saveFile(name: string, blob: Blob, signal: AbortSignal): Promise<void>;
  exportCancelled?(message: string): void;
  /** Credit line of the exported picture. */
  getCredit?(): string | undefined;
  getTheme?(): OverviewTheme | undefined;
  /** Wording that replaces the built-in text. */
  getText?(): Partial<OverviewText> | undefined;
  /** The user switched a layer, or the length of the columns. */
  layersChanged?(layers: Layers): void;
  columnsChanged?(measures: number): void;
  /** Following was switched, or the user moved the picture away while it was on. */
  followChanged?(follow: boolean, by: 'button' | 'pan'): void;
  /** The note whose card is pinned, or null. */
  selected?(selection: OverviewSelection | null): void;
  subscribe(listener: OverviewListener): () => void;
}
