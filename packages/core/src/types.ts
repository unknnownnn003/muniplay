import type { ScoreRank } from './constants.js';
import type { PlayOptions } from './options.js';

export type ChartFormat = 'c2s' | 'sus' | 'ugc';

export type ExTapDirection = 'UP' | 'DW' | 'CE' | 'BS' | 'LS' | 'RS' | 'LC' | 'RC';

export type AirDirection = 'AIR' | 'AUR' | 'AUL' | 'ADW' | 'ADL' | 'ADR';

export type SlideMode = 0 | 1; // 0 = SLD (with guide), 1 = NCL (no guide)

export type GroundNoteKind = 'TAP' | 'EXTAP' | 'HOLD' | 'SLIDE' | 'FLICK' | 'MINE';

export type AirNoteKind = 'AIR' | 'AIR_HOLD' | 'AIR_SLIDE' | 'AIR_CRUSH';

export type NoteKind = GroundNoteKind | 'AIR_CRUSH';

/**
 * Internal SDHD numeric note type identifiers:
 * 0 = TAP / CHR (ExTap)
 * 1 = HLD / HXD (Hold / ExHold)
 * 2 = SLD / SXD / SLC / SXC (Slide)
 * 4 = FLK (Flick)
 * 9 = ALD (AirCrush / AirLadder)
 * 11 = MNE (Mine / Damage)
 */
export type SdhdNoteType = 0 | 1 | 2 | 4 | 9 | 11;

/**
 * Internal SDHD attached air type identifiers:
 * 0 = none
 * 3 = AIR / AUR / AUL / ADW / ADL / ADR
 * 5 = AHD / AHX (AirHold)
 * 8 = ASD / ASC (AirSlide)
 */
export type SdhdAirType = 0 | 3 | 5 | 8;

export interface ChartHeader {
  format: ChartFormat;
  version: string;
  musicId: number;
  sequenceId: number;
  difficulty: number; // 0=BAS, 1=ADV, 2=EXP, 3=MAS, 4=ULT, 5=WE
  level: number;
  creator: string;
  title?: string;
  artist?: string;
  waveFile?: string;
  waveOffsetMs?: number;
  jacketFile?: string;
  bpmDef: [number, number, number, number];
  metDef: [number, number]; // [denom, num]
  resolution: number; // fixed 384
  clkDef: number;
  progJudgeBpm: number;
  progJudgeAer: number;
  tutorial: boolean;
}

export interface BpmChange {
  bar: number;
  tick: number; // beat tick within bar (0..barLen-1)
  resTick: number; // cumulative resolution ticks (384/measure in 4/4)
  bpm: number;
  msec: number; // float32 msec at this BPM change
}

export interface MeterChange {
  bar: number;
  tick: number;
  denom: number;
  num: number;
  barTicks: number; // ticks per bar = (384 * num) / denom
}

export interface SoflanInterval {
  timelineId: number;
  startBar: number;
  startTick: number;
  lengthTicks: number;
  startMs: number;
  endMs: number;
  speedRate: number;
}

/**
 * Precomputed O(log K) prefix-integral lookup table for piecewise-constant speed intervals.
 * For sorted disjoint/merged segments [startMs[i], endMs[i]] with (speedRate - 1.0) = deltaRate[i]:
 * prefixIntegral[i] = sum_{j < i} (endMs[j] - startMs[j]) * deltaRate[j].
 * Overlapping intervals (if any) are resolved cleanly by building a flat sweep-line partition
 * where the effective deltaRate on each elementary interval is the sum of active (rate - 1.0),
 * matching SDHD's loop-sum semantics identically!
 */
export interface SoflanPrefixTable {
  readonly timelineId: number;
  readonly count: number;
  readonly startMs: Float64Array;
  readonly endMs: Float64Array;
  readonly deltaRate: Float64Array;
  readonly prefix: Float64Array;
}

export interface DcmInterval {
  startBar: number;
  startTick: number;
  lengthTicks: number;
  startMs: number;
  endMs: number;
  rate: number;
}

export interface SlideArea {
  bar: number;
  tick: number;
  lane: number;
  width: number;
  lengthTicks: number;
  startBeat: number; // in resolution ticks (exact integer/float)
  endBeat: number;
  patternId: number;
}

export interface BarLine {
  bar: number;
  tick: number;
  msec: number;
  isMajor: boolean; // true for measure line, false for beat subdivision
  timelineId: number;
}

export interface SlideNode {
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  lane: number;
  width: number;
  isRelay: boolean; // true for SLD/SXD, false for SLC/SXC
  timelineId: number;
}

export interface AirHoldNode {
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  hasAction: boolean; // true for AHD end, false for AHX end
  timelineId: number;
}

export interface AirSlideNode {
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  lane: number;
  width: number;
  height: number;
  height10: number; // quantized Math.trunc(f32(f32(h * 10) + 0.5))
  isRelay: boolean; // true for ASD, false for ASC
  timelineId: number;
}

export interface AirCrushNode {
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  lane: number;
  width: number;
  height: number;
  height10: number;
  timelineId: number;
}

export type JudgeTickCategory =
  | 'TAP'
  | 'EXTAP'
  | 'HOLD_HEAD'
  | 'HOLD_TICK'
  | 'SLIDE_HEAD'
  | 'SLIDE_TICK'
  | 'FLICK'
  | 'MINE'
  | 'AIR'
  | 'AIR_HOLD_TICK'
  | 'AIR_SLIDE_TICK'
  | 'AIR_ACTION'
  | 'AIR_CRUSH_TICK';

export interface JudgeTick {
  id: number;
  noteId: number;
  category: JudgeTickCategory;
  /** Group bucket matching SDHD T_JUDGE_* counters. */
  judgeGroup: 'TAP' | 'HLD' | 'SLD' | 'AIR' | 'FLK' | 'MNE';
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  frame: number; // msec / MS_PER_FRAME
  lane: number;
  width: number;
  height: number;
  timelineId: number;
  isEx: boolean;
  isEndTick: boolean;
  airDirection?: AirDirection;
  exDirection?: ExTapDirection;
  /** Whether this tick counts toward score / T_JUDGE_ALL. (Mines do NOT count in T_JUDGE_ALL!) */
  countsInTotal: boolean;
  /** Clear gauge weight (50 for HOLD/SLIDE keep ticks, 100 for others). */
  gaugeWeight: number;
}

export interface NoteData {
  id: number;
  tag: string;
  kind: NoteKind;
  noteType: SdhdNoteType;
  bar: number;
  tick: number;
  resTick: number;
  msec: number;
  endBar: number;
  endTick: number;
  endResTick: number;
  endMsec: number;
  lane: number;
  width: number;
  endLane: number;
  endWidth: number;
  isEx: boolean;
  exDirection?: ExTapDirection;
  flickDirection?: 'L' | 'R';
  slideMode?: SlideMode;
  timelineId: number;
  endTimelineId: number;

  /** Keep checkpoints disabled by AER or tutorial rules. No grade or combo. */
  disabledKeepMsec?: number[];
  /** AER subset of disabledKeepMsec, used to match charts in earlier replay exports. */
  aerDisabledKeepMsec?: readonly number[];

  // Slide body nodes (includes head node at index 0)
  slideNodes?: SlideNode[];

  // Attached Air properties (AIR / AHD / AHX / ASD / ASC)
  airType: SdhdAirType;
  airDirection?: AirDirection;
  airColor?: string;
  airEndBar?: number;
  airEndTick?: number;
  airEndResTick?: number;
  airEndMsec?: number;
  airEndAction?: boolean;
  airHoldNodes?: AirHoldNode[];
  airSlideNodes?: AirSlideNode[];

  // Standalone AirCrush (ALD)
  airCrushDensity?: number;
  airCrushColor?: string;
  airCrushNodes?: AirCrushNode[];
  airCrushTicks?: number[]; // emitted resTicks from addAirSeg
}

export interface JudgeCounts {
  tap: number;
  hld: number;
  sld: number;
  air: number;
  flk: number;
  mne: number;
  all: number;
}

export interface C2sFooter {
  tJudgeTap?: number;
  tJudgeHld?: number;
  tJudgeSld?: number;
  tJudgeAir?: number;
  tJudgeFlk?: number;
  tJudgeAll?: number;
  tFirstMsec?: number;
  tFinalMsec?: number;
  tFirstRes?: number;
  tFinalRes?: number;
  raw: Record<string, number>;
}

export interface ChartData {
  header: ChartHeader;
  bpmTable: BpmChange[];
  bpmTableX87?: BpmChange[];
  meters: MeterChange[];
  soflanIntervals: SoflanInterval[];
  soflanTimelines: Map<number, SoflanPrefixTable>;
  dcmIntervals: DcmInterval[];
  slideAreas: SlideArea[];
  clicks: number[]; // msec timestamps of CLK events
  barLines: BarLine[];
  notes: NoteData[];
  judgeTicks: JudgeTick[];
  judgeCounts: JudgeCounts;
  firstMsec: number;
  finalMsec: number;
  firstRes: number;
  finalRes: number;
  firstMsecX87?: number;
  finalMsecX87?: number;
  c2sFooter?: C2sFooter;
}

export interface FumenSlot {
  typeId: number; // 0..5
  typeName: string; // BASIC..WORLDS END
  enable: boolean;
  file: string;
  level: number; // e.g. 13.7
  levelInt: number;
  levelDecimal: number;
  notesDesigner: string;
  defaultBpm: number;
}

export interface MusicMetadata {
  dataName: string;
  musicId: number;
  title: string;
  sortName: string;
  artist: string;
  genres: string[];
  cueId: number;
  cueName: string;
  stageId: number;
  stageName: string;
  exType: number;
  disableFlag: boolean;
  enableUltima: boolean;
  worldsEndTagId: number;
  worldsEndTagName: string;
  starDifType: number;
  jacketFile: string;
  releaseDate: string;
  releaseTagId: number;
  releaseTagName: string;
  fumens: FumenSlot[];
}

// ============================================================================
// Simulation & Replay Types
// ============================================================================

/**
 * Judge grade enum matching SDHD numeric order:
 * 0 = GUILTY (MISS)
 * 1 = ATTACK
 * 2 = JUSTICE
 * 3 = JUSTICE CRITICAL (JCR)
 * 4 = JUSTICE HEAVEN (JHV / internal exact)
 */
export const enum JudgeGrade {
  GUILTY = 0,
  ATTACK = 1,
  JUSTICE = 2,
  JUSTICE_CRITICAL = 3,
  JUSTICE_HEAVEN = 4,
}

export type JudgeTimingSide = 'NONE' | 'FAST' | 'LATE';

export type ClearLamp = 'NONE' | 'CLEAR' | 'FC' | 'AJ' | 'AJC';

export type SimulationMode = 'autoplay' | 'play' | 'replay';

export type SeEventKind =
  | 'GUIDE'
  | 'TAP'
  | 'EXTAP'
  | 'FLICK'
  | 'AIR'
  | 'AIR_HOLD_IN'
  | 'AIR_ACTION'
  | 'AIR_CRUSH'
  | 'HOLD_END'
  | 'SLIDE_END'
  | 'TAP_MISS'
  | 'MINE_HIT'
  | 'COUNT_IN'
  | 'SKILL_PENALTY'
  | 'ERROR_APPEND';

export interface SeEvent {
  kind: SeEventKind;
  frame: number;
  lane: number;
  grade?: JudgeGrade;
  timingSide?: JudgeTimingSide;
  airDirection?: AirDirection;
  isBarDownbeat?: boolean;
  /** A compound Hold/Slide action already supplies the body instead of cue 57. */
  compoundHead?: boolean;
}

export interface JudgeEvent {
  tickId: number;
  /** Measured manual slash, or NONE for a pressed Flick that timed out. */
  flickMotion?: 'L' | 'R' | 'NONE';
  noteId: number;
  category: JudgeTickCategory;
  grade: JudgeGrade;
  timingSide: JudgeTimingSide;
  deltaFrame: number; // curFrame - targetFrame (negative = fast, positive = late)
  frame: number;
  lane: number;
  width: number;
  height: number;
}

export interface StrokeFootprint {
  /** Projected lane coordinate and half-widths, in lane units. */
  readonly lane: number;
  readonly radius: number;
  readonly extra: number;
  /** Projected distance for a 0.3 mm physical snap tie. */
  readonly snapTieLanes?: number;
}

export interface TouchPointer {
  readonly id: number;
  readonly lane: number;
  readonly pressed: boolean;
  readonly stroke?: {
    readonly index: number;
    readonly generation: number;
    readonly startedMs?: number;
    readonly visible: number;
    readonly fixed: number;
    readonly visibleFootprint?: StrokeFootprint;
    readonly fixedFootprint?: StrokeFootprint;
    readonly row?: 0 | 1;
    /** Maximum difference between the two timing errors, in media frames. */
    readonly tieFrames?: number;
    readonly projectionsOverlap?: boolean;
  };
}

export interface TouchInputState {
  /** Bitmask of 16 ground lanes currently touched (bit i = lane i, 0..15). */
  lanesMask: number;
  /** Optional raw contacts, bit 2 * lane + row (0 upper, 1 lower), before merging. */
  groundMask?: number;
  /** Bitmask of lanes with a fresh rising-edge press on this step. */
  pressMask: number;
  /** Optional continuous pointer positions (lane units 0..16) for accurate flick velocity. */
  pointers?: readonly TouchPointer[];
  /** Ground bits from other adapters, before selecting each stroke projection. */
  strokeBaseMask?: number;
  /** Stroke slots explicitly placed on the glass by this event. */
  strokeStarts?: number;
  /** Contacts used only by ground HOLD and SLIDE checks. */
  keepGroundMask?: number;
}

export interface AirSensorInputState {
  /** 6-IR bitmask (bits 0..5, bottom to top) or pre-computed height 0..255. */
  irMask?: number;
  /** Optional explicit normalized hand height (0..255, active range 65..215). */
  height?: number;
  /** Screen gesture and sustain flags. Physical IR is evaluated independently. */
  touchStroke?: number;
  /** Media-frame interval reported by a qualifying touch stroke. */
  strokeFrom?: number;
  strokeUntil?: number;
}

export enum TouchStrokeFlags {
  AutoKeep = 1,
  Clock = 2,
  Poll = 4,
  Enabled = 8,
  Recover = 16,
  FixedFirst = 32,
  UnboundedTail = 64,
  NoCoverageHeads = 128,
  NoCoverageKeep = 256,
  NoCoverageSnap = 512,
  NoCoverageChord = 1024,
  BothOnProjectionTie = 2048,
  LegacyProjectionPriority = 4096,
  NearProjectionTie = 8192,
  NativeHeld = 16384,
}

export interface FrameInputEvent {
  frame: number;
  touch: TouchInputState;
  air: AirSensorInputState;
}

export interface JudgeGradeCounts {
  jhv: number;
  jcr: number;
  jus: number;
  atk: number;
  mis: number;
  fast: number;
  late: number;
}

export interface SimulationSnapshot {
  mode: SimulationMode;
  curFrame: number;
  curMs: number;
  score: number;
  ceilingScore: number;
  maxScore: number;
  combo: number;
  maxCombo: number;
  rank: ScoreRank;
  lamp: ClearLamp;
  /** Gauge normalized to the `recoveryGauge` base pool (`gaugePoints / 60000` for set 34; 1.0 = clear pool). */
  gauge: number;
  /** Final Clear Gauge points with skill modifiers (`gaugeState+0xc8`; set 34 max = 240,000). */
  gaugePoints?: number;
  /** Clear quota and capacity in stock boxes, as configured for this run. */
  gaugeSpec?: Readonly<{ norm: number; max: number }>;
  /** Raw Clear Gauge points without skill modifiers (`gaugeState+0xd8`). */
  rawGaugePoints?: number;
  /** Completed gauge boxes (`gaugeStockNum`). */
  gaugeStockBoxes?: number;
  cleared: boolean;
  /** True once a Death Penalty skill (e.g. 10 Guilty) has forced the song to end. */
  skillFailed?: boolean;
  /** First terminal judgement in chart frames. A skip sets both failure bits (bb9741). */
  finishFrame?: number;
  /** db6410 / db73b0 queue sizes, one cut-in per nonempty group. */
  startSkillCount?: number;
  afterSkillCount?: number;
  /** Gauge before the deferred (scene 2/3) group, valid when afterSkillCount > 0. */
  beforeAfterPoints?: number;
  /** DIS_NUM_limit. Undefined for a skill with no countdown. */
  skillRemaining?: number;
  /** SkillPlaying +0xe0. The HUD also refreshes on rule activation without a countdown change. */
  skillActionCount?: number;
  trackSkipped: boolean;
  judgedCount: number;
  totalCount: number;
  counts: JudgeGradeCounts;
  /** A Hold is being touched now. Its loop voice may go on, quieter, through a lapse. */
  holdLoopActive: boolean;
  slideLoopActive: boolean;
  airHoldLoopActive: boolean;
  /** Index of the note that owns each sounding Hold / Slide loop voice, `-1` when free. */
  holdLoopKeys?: Int32Array;
  /** Parallel to holdLoopKeys. A nonzero byte selects the Slide cue. */
  holdLoopSlides?: Uint8Array;
  holdLoopLevels?: Float32Array;
  /** Active AirHold/AirSlide loop owners. */
  airHoldLoopKeys?: Int32Array;
  /** Parallel to airHoldLoopKeys. Silent owners continue advancing through a gap. */
  airHoldLoopLevels?: Float32Array;
  finished: boolean;
}

export interface StepResult {
  snapshot: SimulationSnapshot;
  judgeEvents: readonly JudgeEvent[];
  seEvents: readonly SeEvent[];
}

type ReplayExpectedCounts = Omit<JudgeGradeCounts, 'fast' | 'late'> &
  Partial<Pick<JudgeGradeCounts, 'fast' | 'late'>>;

export interface ReplayData {
  skill?: import('./skills.js').SkillRuntime | null;
  gaugeConfig?: import('./simulation/score.js').ResolvedGaugeConfig;
  version: 1;
  chartId: string;
  options: PlayOptions;
  inputs: FrameInputEvent[];
  /** Practice seek origin, in media frames. */
  startFrame?: number;
  /** Held sensors before the first sample, one 16-bit lane mask per row (upper first). */
  startHeldRows?: number;
  /** Hold visibility depends on scroll settings. Indexed by input, even at equal timestamps. */
  scrollChanges?: { sample: number; speed: PlayOptions['speed']; applyDcm: boolean }[];
  /** Resolved supplemental touch presses, in sample order. */
  strokeCoverage?: { sample: number; tick: number }[];
  /** Changes to each body's extra contact rows, upper lanes in the low half. */
  strokeKeeps?: { sample: number; noteId: number; rows: number }[];
  expectedScore: number;
  expectedMaxCombo: number;
  expectedCounts: ReplayExpectedCounts;
}

export interface ReplayVerificationResult {
  valid: boolean;
  actualScore: number;
  expectedScore: number;
  actualMaxCombo: number;
  expectedMaxCombo: number;
  actualCounts: JudgeGradeCounts;
  expectedCounts: ReplayExpectedCounts;
  mismatchReason?: string;
}
