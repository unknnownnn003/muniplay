import type { JudgeGrade, JudgeTickCategory } from '../types.js';

/** Sensor rows used on every covered key: 1 lower, 2 upper, 3 both. */
export type SlideRows = 1 | 2 | 3;

export interface SlideContactPoint {
  readonly ms: number;
  /** Left edge and width in lane units, both fractional while a slide moves or widens. */
  readonly lane: number;
  readonly width: number;
  /** A slide interpolates both edges up to the next point. */
  readonly toNext: 'hold' | 'slide';
}

/** One uninterrupted touch. The last point is the release. */
export interface SlideContact {
  readonly rows: SlideRows;
  readonly points: readonly SlideContactPoint[];
}

/** Contacts in time order. They may overlap when two hands or fingers are down. */
export type SlideRoute = readonly SlideContact[];

/** Why a judgement fell below JHV. Each cause is a failure path in the game's judging. */
export type SlideMissCause =
  | 'head-early' | 'head-late' | 'head-missing'
  | 'never-released' // On target, but the keys were never free since they came into range.
  | 'gap' // Contact was lost for too long before this checkpoint.
  | 'covered' // The route holds every key this note could be pressed on.
  | 'pressed-early' | 'pressed-late' // The route itself struck a nearby head off time.
  | 'taken' // The press went to an earlier note on the same key.
  | 'flick' | 'mine'
  | 'other';

export interface SlideTickResult {
  readonly noteId: number;
  readonly tickIndex: number;
  readonly category: JudgeTickCategory;
  /** The checkpoint's own chart time with the current offsets, in media time. */
  readonly ms: number;
  /** Worst grade over the tested sampling grids. */
  readonly grade: JudgeGrade;
  readonly cause: SlideMissCause | null;
  /** A timing grid has no possible JHV press, even with free sensors and priority ignored. */
  readonly unavoidable: boolean;
  /** For a gap or a wrong press: when it happened. */
  readonly fromMs?: number;
  readonly toMs?: number;
}

/** A press the simulation added for a nearby note, on keys the route leaves free. */
export interface SlideHelperPress {
  readonly noteId: number;
  readonly fromMs: number;
  readonly toMs: number;
  readonly lane: number;
  readonly width: number;
  readonly rows: SlideRows;
}

export interface SlideVerdict {
  /** The selected SLIDE's head and ground checkpoints, in time order. */
  readonly slide: readonly SlideTickResult[];
  /** Ground judgements the selected route can affect, in time order. */
  readonly nearby: readonly SlideTickResult[];
  readonly helpers: readonly SlideHelperPress[];
  readonly allJhv: boolean;
}

/** Quantizes contact edges to key boundaries, including the touched key at a half-key tie. */
export function slideContactKeyMask(lane: number, width: number): number {
  if (!(width > 0)) return 0;
  const left = Math.max(0, Math.min(16, Math.round(lane - 1e-9)));
  const right = Math.max(0, Math.min(16, Math.round(lane + width + 1e-9)));
  return right > left ? (1 << right) - (1 << left) : 0;
}
