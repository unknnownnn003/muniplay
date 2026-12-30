import { JUDGE_TIMING_PRESETS, type JudgeTimingPreset, MS_PER_FRAME, resolveSpeedValue, SPACE } from '../constants.js';
import { buildSlideContactAreas, calcPosZ, getDcmMultiplier, integrateSoflan } from '../kinematics.js';
import { resTickToMsec } from '../parsers/c2s-time.js';
import { transformChartMirror } from '../mirror.js';
import { type PlayOptions, getPlayFrame, normalizePlayOptions, replayOptions } from '../options.js';
import {
  type SkillDefinition,
  type SkillRuntime,
  buildSkillRuntime,
  findBuiltinSkill,
  resolveSkillDefinition,
} from '../skills.js';
import {
  type AirDirection,
  type ChartData,
  type FrameInputEvent,
  type JudgeEvent,
  JudgeGrade,
  type JudgeGradeCounts,
  type JudgeTick,
  type NoteData,
  type JudgeTimingSide,
  type ReplayData,
  type ReplayVerificationResult,
  type SeEvent,
  type SeEventKind,
  type SimulationMode,
  type SimulationSnapshot,
  type StepResult,
  type StrokeFootprint,
  type TouchPointer,
  TouchStrokeFlags,
} from '../types.js';
import { judgeTargetFrame as frameAt, LaneArbiter, selectHeadWindow } from './arbiter.js';
import {
  AirInputProcessor,
  type ExpandedFlickBounds,
  type GradeEvaluation,
  airWindowCentre,
  computeFlickCentroid,
  evaluateAirKeepGrade,
  evaluateAirWindow,
  evaluateGroundKeepGrade,
  evaluateTapWindow,
  getExpandedFlickBounds,
  isRangeTouched,
  selectAirMotion,
  selectAirWindow,
  selectTapWindow,
} from './judge.js';
import { DisabledKeepCheckpoints, isAirHoldNote } from './keep-checkpoints.js';
import { ScoreTracker, resolveDefaultGaugeConfig, type GaugeConfig } from './score.js';

/** c3d940 accumulates a peak until c3d6f0 carries the current gap to the next tick. */
class KeepHistory {
  readonly seen: Uint8Array;
  readonly last: Float32Array;
  readonly gap: Float32Array;
  readonly peak: Float32Array;
  readonly consumed: Uint32Array;

  constructor(n: number) {
    this.seen = new Uint8Array(n);
    this.last = new Float32Array(n);
    this.gap = new Float32Array(n);
    this.peak = new Float32Array(n);
    this.consumed = new Uint32Array(n);
  }

  reset(): void {
    this.seen.fill(0);
    this.last.fill(0);
    this.gap.fill(0);
    this.peak.fill(0);
    this.consumed.fill(0);
  }

  sample(id: number, time: number, lower: number, held: boolean): void {
    if (held) {
      this.seen[id] = 1;
      this.last[id] = time;
    }
    this.gap[id] = time - Math.max(this.last[id], lower);
    this.peak[id] = Math.max(this.peak[id], this.gap[id]);
  }

  miss(id: number): number {
    return this.seen[id] ? this.peak[id] : Infinity;
  }

  consume(id: number, stamp: number): number {
    const miss = this.miss(id);
    this.peak[id] = this.gap[id];
    this.consumed[id] = stamp;
    return miss;
  }
}

/** Compact alternate bits of the interleaved controller mask. */
function rowLanes(mask: number): number {
  let m = mask & 0x55555555;
  m = (m | (m >>> 1)) & 0x33333333;
  m = (m | (m >>> 2)) & 0x0f0f0f0f;
  m = (m | (m >>> 4)) & 0x00ff00ff;
  return (m | (m >>> 8)) & 0xffff;
}

function slideMask(areas: Float32Array, frame: number): number {
  let mask = 0;
  for (let j = 0; j < areas.length; j += 3) {
    if (frame >= areas[j + 1] && frame <= areas[j + 2]) mask |= areas[j];
  }
  return mask;
}

function airPriority(grade: JudgeGrade, side: JudgeTimingSide): number {
  return grade === JudgeGrade.JUSTICE_HEAVEN ? 11 : grade * 2 + (side === 'FAST' ? 4 : 3);
}

const MAX_SCORE = 1_010_000;
const RECORD_STRIDE = 10;
function stableStrokeFlags(flags = 0): number {
  return flags & ~(TouchStrokeFlags.Clock | TouchStrokeFlags.Poll | TouchStrokeFlags.NativeHeld);
}
const STROKE_TAIL_REACH = 5;
const SEEK_GRACE = 10;
const SCAN_FRAMES = 36;
const TICK_PENDING = 0;
const TICK_RESOLVED = 1;
const TICK_FLICK_TAPPED = 2;

export type SkillEngineInput =
  | SkillRuntime
  | SkillDefinition
  | string
  | number
  | null
  | undefined;

export interface SimulationEngineOptions {
  mode?: SimulationMode;
  playOptions?: Partial<PlayOptions>;
  replay?: ReplayData;
  chartId?: string;
  recordReplay?: boolean;
  /** Character skill (`Skill.xml` / `skills.json` id) or prebuilt `SkillRuntime`. */
  skill?: SkillEngineInput;
  /** Skill grade (1 .. maxLv), defaults to 1. */
  skillGrade?: number;
  /** Optional extracted `skills.json` catalog for resolving string ids. */
  skillCatalog?: readonly SkillDefinition[] | Record<string, SkillDefinition> | null;
  /**
   * Clear Gauge fumen configuration (`Gauge.xml` values in hundredths of a box). Defaults to
   * MATE gauge set 34 for the chart difficulty (`normGauge 400`, `maxGauge 1100/1200`,
   * `recoveryGauge 400`).
   */
  gaugeConfig?: GaugeConfig | null;
}

function isSkillRuntime(value: SkillEngineInput): value is SkillRuntime {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as SkillRuntime).rules) &&
    typeof (value as SkillRuntime).damageScale === 'number'
  );
}

function isSkillDefinition(value: SkillEngineInput): value is SkillDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as SkillDefinition).substances) &&
    typeof (value as SkillDefinition).id === 'string'
  );
}

function resolveEngineSkill(
  input: SkillEngineInput,
  grade: number,
  catalog?: readonly SkillDefinition[] | Record<string, SkillDefinition> | null,
): SkillRuntime | null {
  if (!input) return null;
  if (isSkillRuntime(input)) return input;
  if (isSkillDefinition(input)) return buildSkillRuntime(input, grade);
  const def = resolveSkillDefinition(input, catalog) ?? findBuiltinSkill(input);
  return buildSkillRuntime(def, grade);
}

function encodeTimingSide(side: JudgeTimingSide): number {
  if (side === 'FAST') return 1;
  if (side === 'LATE') return 2;
  return 0;
}

function decodeTimingSide(code: number): JudgeTimingSide {
  if (code === 1) return 'FAST';
  if (code === 2) return 'LATE';
  return 'NONE';
}

/** Hold / Slide / AirHold interior ticks are silent in the arcade; ends are cued separately. */
function hitSeKind(
  tick: JudgeTick,
  note: NoteData | undefined,
  grade: JudgeGrade,
): SeEventKind | null {
  switch (tick.category) {
    case 'MINE':
      // MineNote::0xc43810 sends an avoided mine through the grade-4 Tap path.
      return grade === JudgeGrade.GUILTY ? 'MINE_HIT' : 'TAP';
    case 'TAP':
    case 'EXTAP':
    case 'HOLD_HEAD':
    case 'SLIDE_HEAD':
      if (grade === JudgeGrade.GUILTY) return 'TAP_MISS';
      return tick.isEx ? 'EXTAP' : 'TAP';
    case 'FLICK':
      return grade === JudgeGrade.GUILTY ? null : 'FLICK';
    case 'AIR':
      if (grade === JudgeGrade.GUILTY) return null;
      return note && isAirHoldNote(note) ? 'AIR_HOLD_IN' : 'AIR';
    case 'AIR_ACTION':
      return grade === JudgeGrade.GUILTY ? null : 'AIR_ACTION';
    case 'AIR_CRUSH_TICK':
      return grade === JudgeGrade.GUILTY ? null : 'AIR_CRUSH';
    default:
      return null;
  }
}

/** Nominal frame of the first count-in; it sounds one frame earlier, like every guide tone. */
const COUNT_IN_FIRST_FRAME = 2;
// SoundCh 27..32 and 33..38 include both range markers (0xa9bc60, 0xa9bb60).
const LOOP_CHANNELS = 6;
// Seq command 79 on 47, 48 and 85. Each has its own FIFO (0x137b32d).
const LOOP_CUE_LIMIT = 4;

/** Sound cues that follow the chart instead of a judged tick, sorted by frame. */
interface SeTimeline {
  countIn: Float64Array;
  guide: Float64Array;
  guideDownbeat: Uint8Array;
  tailFrame: Float64Array;
  tailNote: Int32Array;
  /** Slide node index of the cue (visible relay or end), or -1 for a Hold end. */
  tailNode: Int32Array;
}

function countInFrames(chart: ChartData): Float64Array {
  if (chart.header.format !== 'c2s') {
    const beats = chart.meters[0]?.num ?? 4;
    const denom = chart.meters[0]?.denom ?? 4;
    const beatMs = 240_000 / ((chart.bpmTable[0]?.bpm || 120) * denom);
    return Float64Array.from({ length: beats }, (_, k) => Math.max(COUNT_IN_FIRST_FRAME, frameAt(k * beatMs)));
  }

  // 0x11ef69e / 0x11ef7e3 advance by resolution / 4 irrespective of MET.
  // 0x11f0940 takes beats before CLK_DEF, then adds all explicit CLK entries.
  const { resolution, clkDef } = chart.header;
  const step = Math.max(1, Math.trunc(resolution / 4));
  const limit = Math.min(clkDef, (Math.floor(chart.finalRes / resolution) + 2) * resolution);
  const frames = chart.clicks.map(frameAt);
  for (let tick = 0; tick < limit; tick += step) {
    frames.push(frameAt(resTickToMsec(chart.bpmTable, tick, resolution)));
  }
  frames.sort((a, b) => a - b);
  // Retain the observed startup delay for the first count.
  return Float64Array.from(frames, f => Math.max(COUNT_IN_FIRST_FRAME, f));
}

function buildSeTimeline(chart: ChartData): SeTimeline {
  const tails: Array<{ frame: number; note: number; node: number }> = [];
  for (let i = 0; i < chart.notes.length; i++) {
    const n = chart.notes[i];
    if (n.noteType === 1) {
      tails.push({ frame: frameAt(n.endMsec), note: i, node: -1 });
    } else if (n.noteType === 2) {
      const nodes = n.slideNodes ?? [];
      for (let k = 1; k < nodes.length; k++) {
        if (k === nodes.length - 1 || nodes[k].isRelay) {
          tails.push({ frame: frameAt(nodes[k].msec), note: i, node: k });
        }
      }
    }
  }
  tails.sort((a, b) => a.frame - b.frame);

  const guides = tails.map((t) => ({ frame: t.frame, downbeat: false }));
  for (const t of chart.judgeTicks) {
    switch (t.category) {
      case 'TAP':
      case 'EXTAP':
      case 'HOLD_HEAD':
      case 'SLIDE_HEAD':
      case 'FLICK':
      case 'AIR':
      case 'AIR_CRUSH_TICK':
      case 'AIR_ACTION':
        guides.push({ frame: frameAt(t.msec), downbeat: t.tick === 0 });
    }
  }
  guides.sort((a, b) => a.frame - b.frame);
  const unique = guides.filter((g, i) => i === 0 || g.frame - guides[i - 1].frame > 0.01);

  return {
    countIn: countInFrames(chart),
    guide: Float64Array.from(unique, (g) => g.frame),
    guideDownbeat: Uint8Array.from(unique, (g) => (g.downbeat ? 1 : 0)),
    tailFrame: Float64Array.from(tails, (t) => t.frame),
    tailNote: Int32Array.from(tails, (t) => t.note),
    tailNode: Int32Array.from(tails, (t) => t.node),
  };
}

function firstIndexFrom(frames: Float64Array, frame: number, offset: number): number {
  let lo = 0;
  let hi = frames.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (Math.fround(frames[mid] + offset) < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function shouldEmitErrorAppend(
  mode: PlayOptions['judgeAppendSe'],
  grade: JudgeGrade,
): boolean {
  switch (mode) {
    case 'OFF':
      return false;
    case 'MISS':
      return grade === JudgeGrade.GUILTY;
    case 'ATTACK':
      return grade <= JudgeGrade.ATTACK;
    case 'JUSTICE':
      return grade <= JudgeGrade.JUSTICE;
    case 'ALL':
      return grade <= JudgeGrade.JUSTICE_CRITICAL;
    default:
      return false;
  }
}

/**
 * Zero-GC CHUNITHM SimulationEngine supporting `'autoplay' | 'play' | 'replay'`.
 */
export class SimulationEngine {
  private readonly baseChart: ChartData;
  private chart: ChartData;
  private chartId: string;
  private options: PlayOptions;
  private preset: JudgeTimingPreset;
  private mode: SimulationMode;
  private recordReplayEnabled: boolean;
  private recordingRate = 1;

  private readonly scoreTracker: ScoreTracker;
  private skillRuntime: SkillRuntime | null = null;
  private skillGrade = 1;
  private skillCatalog: readonly SkillDefinition[] | Record<string, SkillDefinition> | null = null;
  private readonly gaugeConfig: GaugeConfig;
  private appliedGauge?: GaugeConfig;
  private readonly arbiter = new LaneArbiter();
  private readonly airInput: AirInputProcessor;

  // Pre-allocated per-tick state arrays
  private tickState: Uint8Array;
  private readonly airBest: Uint8Array;
  private readonly actionStamp: Uint32Array;
  private readonly mineContact: Float32Array;
  private readonly targetFrames: Float32Array;
  private flickTapGrade: Uint8Array;
  private flickTapSide: Uint8Array;
  private readonly flickTapFrame: Float64Array;
  private flickExtrema: Float32Array;
  private flickEdge: Uint8Array;

  // Pre-allocated per-note keep state arrays
  private readonly armedRows: Uint32Array;
  private readonly holdEntered: Uint8Array;
  private checkedRows = 0;
  private readonly slideTriggers: (Float32Array | undefined)[] = [];
  private readonly groundKeep: KeepHistory;
  private readonly airKeep: KeepHistory;
  private readonly groundKeepFast: Float32Array;
  private readonly groundCheckpoints: DisabledKeepCheckpoints;
  private readonly airCheckpoints: DisabledKeepCheckpoints;
  private readonly noteAirArmed: Uint8Array;
  private keepStepCounter = 0;
  private readonly bodyOrder: number[] = [];
  private readonly bodyStart: Float64Array;
  private readonly bodyEnd: Float64Array;
  private readonly activeBodies: Uint32Array;
  private bodyCursor = 0;
  private bodyCount = 0;
  private bodyFrame = -Infinity;

  // Active scan cursor for O(active) per-frame work
  private activeScanStart = 0;
  private readonly seTimeline: SeTimeline;
  private readonly holdLoopKeys = new Int32Array(LOOP_CHANNELS).fill(-1);
  private readonly holdLoopSlides = new Uint8Array(LOOP_CHANNELS);
  private readonly holdLoopLevels = new Float32Array(LOOP_CHANNELS);
  private readonly airHoldLoopKeys = new Int32Array(LOOP_CUE_LIMIT).fill(-1);
  private readonly groundLoopStarted: Uint8Array;
  private readonly airLoopStarted: Uint8Array;
  private readonly strokeAirStart: Float32Array;
  private strokeFrom = Infinity;
  private strokeUntil = -Infinity;
  private strokeLastMove = -Infinity;
  private strokeMotionPolicy = 0;
  private readonly strokeGenerations = new Float64Array(32);
  private readonly strokeUseFixed = new Uint8Array(32);
  private readonly strokeSnap = new Float64Array(32);
  private readonly strokeLanding = new Float64Array(32);
  private readonly strokeMoved = new Float64Array(32);
  private readonly strokeKeepOwners: Uint32Array;
  private readonly strokeKeepRows: Uint32Array;
  private readonly coverageOwners: Uint32Array;
  private readonly strokeSlotRows = new Uint32Array(32);
  private readonly strokeSlotPress = new Uint16Array(32);
  private strokeSlots = 0;
  private strokeNewSlots = 0;
  private readonly recordedKeeps: number[] = [];
  private groundBodyCount = 0;
  private recordedKeepLength = 0;
  private recordedWide = false;
  private replayKeepCursor = 0;
  private readonly coveragePress: Uint32Array;
  private readonly recordedCoverage: Int32Array;
  private coverageStamp = 1;
  private replayCoverageCursor = 0;
  private prevKeepGround?: number;
  private prevRawGround = 0;
  private readonly strokeGroundInput: FrameInputEvent = {
    frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0 }, air: {},
  };
  private strokeGridFrame = Number.NaN;
  private readonly strokeGridInput: FrameInputEvent = {
    frame: 0, touch: { groundMask: 0, lanesMask: 0, pressMask: 0 }, air: {},
  };
  private readonly airLoopEndTick: Int32Array;
  private readonly airHoldLoopLevels = new Float32Array(this.airHoldLoopKeys.length);
  private countCursor = 0;
  private guideCursor = 0;
  private tailCursor = 0;
  private curFrame = -120;
  private lastStepFrame = -120;
  private prevTouchMask = 0;
  private trackSkipped = false;

  // Active loop SE flags
  private holdLoopActive = false;
  private slideLoopActive = false;
  private airHoldLoopActive = false;

  // Replay buffers
  // Numeric replay samples, materialized as objects on export.
  private readonly recordedInputs: number[] = [];
  private recordedLength = 0;
  private recordingStart?: number;
  private startHeldRows = 0;
  private readonly scrollChanges: NonNullable<ReplayData['scrollChanges']> = [];
  private scrollCursor = 0;
  private replayData: ReplayData | null = null;
  private replayCursor = 0;
  // Reusable zero-GC scratch objects & output pools
  private readonly evalScratch: GradeEvaluation = {
    grade: JudgeGrade.GUILTY,
    timingSide: 'NONE',
  };
  private readonly slideAreas: (Float32Array | undefined)[] = [];
  private readonly flickBoundsScratch: ExpandedFlickBounds = {
    left: 0,
    right: 0,
    moveThreshold: 1,
  };
  private readonly judgeEventPool: JudgeEvent[] = [];
  private readonly seEventPool: SeEvent[] = [];
  // V8 discards the backing store on length = 0. Publish a separate empty view on
  // silent frames so the next judgement can reuse the existing event array.
  private readonly emptyEvents: readonly never[] = Object.freeze([]);
  private readonly judgeEvents: JudgeEvent[] = [];
  private readonly seEvents: SeEvent[] = [];
  private stepJudgeCount = 0;
  private stepSeCount = 0;
  private pendingDanger: JudgeEvent | null = null;
  private readonly countsScratch: JudgeGradeCounts = {
    jhv: 0,
    jcr: 0,
    jus: 0,
    atk: 0,
    mis: 0,
    fast: 0,
    late: 0,
  };
  private readonly snapshotScratch: SimulationSnapshot;
  private readonly stepResultScratch: StepResult;

  constructor(chart: ChartData, engineOptions?: SimulationEngineOptions) {
    this.baseChart = chart;
    this.chartId = engineOptions?.chartId ?? `${chart.header.musicId}_${chart.header.difficulty}`;
    this.options = normalizePlayOptions(engineOptions?.playOptions);
    this.preset = JUDGE_TIMING_PRESETS[this.options.judgePreset];
    this.mode = engineOptions?.mode ?? 'autoplay';
    this.recordReplayEnabled = engineOptions?.recordReplay ?? (this.mode === 'play');
    this.replayData = engineOptions?.replay ?? null;

    if (this.mode === 'replay' && this.replayData) {
      this.options = replayOptions(this.replayData.options);
      this.preset = JUDGE_TIMING_PRESETS[this.options.judgePreset];
    }

    this.chart = this.options.mirror ? transformChartMirror(this.baseChart) : this.baseChart;
    this.airInput = new AirInputProcessor(this.options.inputRateHz);

    const tickCount = this.chart.judgeTicks.length;
    const noteCount = this.chart.notes.length;
    this.bodyStart = new Float64Array(noteCount);
    this.bodyEnd = new Float64Array(noteCount);
    this.groundKeepFast = new Float32Array(noteCount);
    this.activeBodies = new Uint32Array(noteCount);
    this.airLoopStarted = new Uint8Array(noteCount);
    this.strokeAirStart = new Float32Array(noteCount);
    this.strokeKeepOwners = new Uint32Array(noteCount);
    this.strokeKeepRows = new Uint32Array(noteCount);
    this.coverageOwners = new Uint32Array(tickCount);
    this.airLoopEndTick = new Int32Array(noteCount).fill(-1);
    for (const t of this.chart.judgeTicks) {
      if (t.category === 'HOLD_HEAD' || t.category === 'SLIDE_HEAD') this.groundBodyCount++;
      if ((t.category === 'AIR_ACTION' || t.category === 'AIR_HOLD_TICK' || t.category === 'AIR_SLIDE_TICK') &&
          t.resTick === this.chart.notes[t.noteId].airEndResTick) this.airLoopEndTick[t.noteId] = t.id;
    }
    this.groundLoopStarted = new Uint8Array(noteCount);

    let totalWeight = 0;
    let totalCounting = 0;
    for (let i = 0; i < tickCount; i++) {
      if (this.chart.judgeTicks[i].countsInTotal) {
        totalCounting++;
        totalWeight += this.chart.judgeTicks[i].gaugeWeight;
      }
    }
    this.skillGrade = engineOptions?.skillGrade ?? 1;
    this.skillCatalog = engineOptions?.skillCatalog ?? null;
    this.skillRuntime = resolveEngineSkill(engineOptions?.skill, this.skillGrade, this.skillCatalog);
    this.gaugeConfig =
      engineOptions?.gaugeConfig ?? resolveDefaultGaugeConfig(chart.header.difficulty);
    this.scoreTracker = new ScoreTracker(
      totalCounting,
      totalWeight,
      this.skillRuntime,
      this.gaugeConfig,
    );

    this.seTimeline = buildSeTimeline(this.chart);
    this.configureJudgement();
    this.tickState = new Uint8Array(tickCount);
    this.airBest = new Uint8Array(tickCount);
    this.coveragePress = new Uint32Array(tickCount);
    this.recordedCoverage = new Int32Array(tickCount);
    this.actionStamp = new Uint32Array(noteCount);
    this.mineContact = new Float32Array(noteCount);
    // c41400 uses mulss by 0.06f, not a double-precision division.
    this.targetFrames = Float32Array.from(this.chart.judgeTicks, t => frameAt(t.msec));
    this.flickTapGrade = new Uint8Array(tickCount);
    this.flickTapSide = new Uint8Array(tickCount);
    this.flickTapFrame = new Float64Array(tickCount);
    this.flickExtrema = new Float32Array(tickCount * 6);
    this.flickEdge = new Uint8Array(tickCount * 3);

    this.armedRows = new Uint32Array(noteCount);
    this.holdEntered = new Uint8Array(noteCount);
    this.groundKeep = new KeepHistory(noteCount);
    this.airKeep = new KeepHistory(noteCount);
    this.groundCheckpoints = new DisabledKeepCheckpoints(this.chart, false);
    this.airCheckpoints = new DisabledKeepCheckpoints(this.chart, true);
    this.noteAirArmed = new Uint8Array(noteCount);

    const { normGauge, maxGauge } = this.scoreTracker.getGaugeConfig();
    this.snapshotScratch = {
      mode: this.mode,
      curFrame: this.curFrame,
      curMs: this.curFrame * MS_PER_FRAME,
      score: 0,
      ceilingScore: MAX_SCORE,
      maxScore: MAX_SCORE,
      combo: 0,
      maxCombo: 0,
      rank: 'D',
      lamp: 'NONE',
      gauge: 0,
      gaugePoints: 0,
      gaugeSpec: Object.freeze({ norm: normGauge / 100, max: maxGauge / 100 }),
      rawGaugePoints: 0,
      gaugeStockBoxes: 0,
      cleared: false,
      skillFailed: false,
      finishFrame: undefined,
      startSkillCount: 0,
      afterSkillCount: 0,
      beforeAfterPoints: 0,
      skillRemaining: undefined,
      skillActionCount: 0,
      trackSkipped: false,
      judgedCount: 0,
      totalCount: totalCounting,
      counts: this.countsScratch,
      holdLoopActive: false,
      slideLoopActive: false,
      airHoldLoopActive: false,
      holdLoopSlides: this.holdLoopSlides,
      holdLoopLevels: this.holdLoopLevels,
      airHoldLoopKeys: this.airHoldLoopKeys,
      airHoldLoopLevels: this.airHoldLoopLevels,
      holdLoopKeys: this.holdLoopKeys,
      finished: totalCounting === 0,
    };

    // A seek or a long step can resolve the entire chart. A Flick can emit a
    // tap, slash and error cue, in addition to the independent SE timeline.
    const tl = this.seTimeline;
    for (let i = 0; i < tickCount; i++) {
      this.judgeEventPool.push({
        tickId: 0, noteId: 0, category: 'TAP', grade: JudgeGrade.GUILTY, timingSide: 'NONE',
        deltaFrame: 0, frame: 0, lane: 0, width: 0, height: 0, flickMotion: undefined,
      });
    }
    const maxSe = tickCount * 3 + tl.countIn.length + tl.guide.length + tl.tailFrame.length;
    for (let i = 0; i < maxSe; i++) {
      this.seEventPool.push({
        kind: 'TAP', frame: 0, lane: 0, grade: undefined, timingSide: undefined,
        airDirection: undefined, isBarDownbeat: undefined, compoundHead: undefined,
      });
    }
    this.stepResultScratch = {
      snapshot: this.snapshotScratch,
      judgeEvents: this.judgeEvents,
      seEvents: this.seEvents,
    };

    this.reset();
  }

  /** Budget steady samples plus input and sweep snapshots, including at practice speed. */
  reserveRecording(playbackRate: number): void {
    if (!(playbackRate > 0) || !Number.isFinite(playbackRate)) return;
    this.recordingRate = playbackRate;
    if (!this.recordReplayEnabled) return;
    const frames = Math.ceil(this.chart.finalMsec / MS_PER_FRAME) + 120 + 45;
    this.reserveRecordingCapacity(Math.ceil(frames * 4 / Math.min(1, playbackRate)) * RECORD_STRIDE);
  }

  /** Reserve queued events plus remaining 120 Hz polls at input acquisition time. */
  reserveInputSamples(samples: number): void {
    if (!this.recordReplayEnabled || !Number.isSafeInteger(samples) || samples <= 0) return;
    const remaining = Math.max(0, this.chart.finalMsec / MS_PER_FRAME + 45 - this.lastStepFrame);
    const polls = Math.ceil(remaining * 2 / Math.min(1, this.recordingRate));
    const required = this.recordedLength + (samples + polls) * RECORD_STRIDE;
    if (required > this.recordedInputs.length) {
      this.reserveRecordingCapacity(Math.max(required, Math.ceil(this.recordedInputs.length * 1.5)));
    }
    // An event and its steady restore can each change multiple simultaneous bodies.
    this.reserveKeepChanges(this.recordedKeepLength + 3 * (samples + 2) * this.groundBodyCount);
  }

  private reserveRecordingCapacity(capacity: number): void {
    const prev = this.recordedInputs.length;
    if (!(capacity > prev) || capacity > 0xffffffff) return;
    this.recordedInputs.length = capacity;
    this.recordedInputs.fill(Number.NaN, prev);
    if (this.groundBodyCount) this.reserveKeepChanges(Math.ceil(capacity / RECORD_STRIDE) * 3);
  }

  private reserveKeepChanges(required: number): void {
    const old = this.recordedKeeps.length;
    if (required <= old || required > 0xffffffff) return;
    this.recordedKeeps.length = Math.min(0xffffffff, Math.max(required, Math.ceil(old * 1.5)));
    this.recordedKeeps.fill(Number.NaN, old);
  }

  getChart(): ChartData {
    return this.chart;
  }

  isJudgeRangePending(tickIndex: number): boolean {
    return this.tickState[tickIndex] === TICK_PENDING;
  }

  getJudgeRangeFlickTapFrame(tickIndex: number): number | undefined {
    const frame = this.flickTapFrame[tickIndex];
    return Number.isFinite(frame) ? frame : undefined;
  }

  getOptions(): PlayOptions {
    return { ...this.options };
  }

  /** The hub retained these held lanes across a transport jump. They are not new presses. */
  seedHeldLanes(mask: number, groundMask?: number): void {
    if (this.mode !== 'play') return;
    this.prevTouchMask = mask & 0xffff;
    this.prevRawGround = groundMask ?? 0;
    if (this.keepStepCounter === 0) {
      // A lane-only caller cannot distinguish rows. Preserve the old conservative seed.
      this.startHeldRows = groundMask === undefined
        ? (this.prevTouchMask | (this.prevTouchMask << 16)) >>> 0
        : (rowLanes(groundMask) | (rowLanes(groundMask >>> 1) << 16)) >>> 0;
    }
  }

  getMode(): SimulationMode {
    return this.mode;
  }

  /**
   * Replaces (or clears) the active character skill and grade. Resets the gauge to 0 so callers
   * should invoke this before playback / seek rather than mid-song.
   */
  setSkill(skill: SkillEngineInput, grade = 1): void {
    this.skillGrade = grade;
    this.skillRuntime = resolveEngineSkill(skill, grade, this.skillCatalog);
    if (this.mode === 'replay' && this.replayData?.skill !== undefined) return;
    this.scoreTracker.setSkill(this.skillRuntime);
    this.trackSkipped = false;
    this.snapshotScratch.finishFrame = undefined;
  }

  getSkill(): SkillRuntime | null {
    return this.scoreTracker.getSkill();
  }

  setMode(mode: SimulationMode, replay?: ReplayData): void {
    this.mode = mode;
    if (replay) {
      this.replayData = replay;
      if (mode === 'replay') {
        this.updateOptions(replayOptions(replay.options));
      }
    }
    this.recordReplayEnabled = mode === 'play';
    this.reset();
  }

  updateOptions(partial: Partial<PlayOptions>): void {
    const prev = this.options;
    this.options = normalizePlayOptions({ ...this.options, ...partial });
    this.preset = JUDGE_TIMING_PRESETS[this.options.judgePreset];
    this.airInput.setInputRate(this.options.inputRateHz);
    const { speed, applyDcm } = this.options;
    if (this.mode === 'play' && this.recordedLength && (speed !== prev.speed || applyDcm !== prev.applyDcm)) {
      const changes = this.scrollChanges;
      if (!changes.length) changes.push({ sample: 0, speed: prev.speed, applyDcm: prev.applyDcm });
      const sample = this.recordedLength / RECORD_STRIDE;
      if (changes[changes.length - 1].sample === sample) changes.pop();
      changes.push({ sample, speed, applyDcm });
    }

    if (this.options.mirror !== prev.mirror) {
      this.chart = this.options.mirror ? transformChartMirror(this.baseChart) : this.baseChart;
    }
    if (this.options.mirror !== prev.mirror || this.options.offsetB !== prev.offsetB ||
        this.options.speed !== prev.speed || this.options.judgePreset !== prev.judgePreset) this.configureJudgement();
  }

  private configureJudgement(): void {
    this.bodyOrder.length = 0;
    this.bodyFrame = Infinity;
    // Broad phase only. A stop or reversal may bring a Hold into view earlier.
    let lost = 0;
    for (const s of this.chart.soflanIntervals) {
      if (s.speedRate < 1) lost += (1 - s.speedRate) * (s.endMs - s.startMs) / MS_PER_FRAME;
    }
    let minRate = 1;
    for (const d of this.chart.dcmIntervals) if (d.rate) minRate = Math.min(minRate, Math.abs(d.rate));
    const reach = (SPACE.VISIBILITY_Z_MAX - SPACE.Z_JUDGE) /
      (SPACE.SCROLL_BASE_FACTOR * resolveSpeedValue(this.options.speed) * minRate) + lost;
    const b = Math.fround(this.options.offsetB);
    for (let i = 0; i < this.chart.notes.length; i++) {
      const note = this.chart.notes[i];
      const ground = note.noteType === 1 || note.noteType === 2;
      const air = isAirHoldNote(note) && note.airEndMsec !== undefined;
      if (ground || air) {
        if (ground) {
          const win = selectTapWindow(this.preset, this.chart.header.difficulty, note.isEx);
          this.groundKeepFast[i] = Math.fround(win.FAST_MIS + b);
        }
        // The existing tick scanner looks ahead 36 frames. Include early
        // head presses and Air arming, then retain the final keep sample.
        this.bodyStart[i] = frameAt(ground ? note.msec : note.endMsec) + b - SCAN_FRAMES;
        if (note.noteType === 1) this.bodyStart[i] = Math.min(this.bodyStart[i], frameAt(note.msec) - reach);
        const end = Math.max(note.endMsec, air ? note.airEndMsec! : note.endMsec);
        this.bodyEnd[i] = Math.fround(frameAt(end) + b) + 1 -
          Math.min(0, this.preset.AIRHOLD.OFFSET);
        // The final Action may still be waiting for a late motion (0xc46718).
        if (this.chart.judgeTicks[this.airLoopEndTick[i]]?.category === 'AIR_ACTION') {
          this.bodyEnd[i] += this.preset.AIR.OFFSET + this.preset.AIR.ACTION.OFFSET + this.preset.AIR.ACTION.LATE_MIS;
        }
        this.bodyOrder.push(i);
      }
      const nodes = note.slideNodes;
      if (nodes && nodes.length > 1) {
        this.slideAreas[i] = buildSlideContactAreas(nodes, this.preset, b);
        this.slideTriggers[i] = buildSlideContactAreas(nodes, this.preset, b, true);
      }
    }
    this.bodyOrder.sort((i, j) => this.bodyStart[i] - this.bodyStart[j]);
    const ticks = this.chart.judgeTicks;
    this.arbiter.configure(ticks, this.chart.header.difficulty, this.preset, b);
    for (let i = 0; i < ticks.length; i++) {
      const t = ticks[i];
      if (t.category !== 'HOLD_HEAD' && t.category !== 'SLIDE_HEAD') continue;
      let first = Infinity;
      for (let lane = Math.max(0, t.lane); lane < Math.min(16, t.lane + t.width); lane++) {
        first = Math.min(first, this.arbiter.fastBoundary(i, lane));
      }
      if (first !== Infinity) this.groundKeepFast[t.noteId] = first;
    }
  }

  private updateBodies(frame: number): void {
    if (frame === this.bodyFrame) return;
    if (frame < this.bodyFrame) this.bodyCursor = this.bodyCount = 0;
    this.bodyFrame = frame;
    const ids = this.activeBodies;
    let n = 0;
    for (let k = 0; k < this.bodyCount; k++) {
      if (this.bodyEnd[ids[k]] >= frame) ids[n++] = ids[k];
    }
    while (this.bodyCursor < this.bodyOrder.length) {
      const id = this.bodyOrder[this.bodyCursor];
      if (this.bodyStart[id] > frame) break;
      this.bodyCursor++;
      if (this.bodyEnd[id] < frame) continue;
      // Preserve chart order for the keep checks.
      let at = n++;
      while (at && ids[at - 1] > id) {
        ids[at] = ids[at - 1];
        at--;
      }
      ids[at] = id;
    }
    this.bodyCount = n;
  }

  reset(): void {
    this.bodyFrame = Infinity;
    this.tickState.fill(TICK_PENDING);
    this.mineContact.fill(0);
    this.airBest.fill(0);
    this.actionStamp.fill(0);
    this.flickTapGrade.fill(0);
    this.flickTapSide.fill(0);
    this.flickTapFrame.fill(NaN);
    this.flickExtrema.fill(Number.NaN);
    this.flickEdge.fill(0);

    this.armedRows.fill(0);
    this.holdEntered.fill(0);
    this.checkedRows = 0;
    this.groundKeep.reset();
    this.airKeep.reset();
    this.groundCheckpoints.reset();
    this.airCheckpoints.reset();
    this.noteAirArmed.fill(0);
    this.keepStepCounter = 0;

    // The recorded runtime includes grade growth and custom catalog rules.
    const recording = this.mode === 'replay' ? this.replayData : null;
    const gauge = recording?.gaugeConfig ?? this.gaugeConfig;
    if (this.appliedGauge !== gauge) {
      this.appliedGauge = gauge;
      this.scoreTracker.setGaugeConfig(gauge);
      const { normGauge, maxGauge } = this.scoreTracker.getGaugeConfig();
      const spec = this.snapshotScratch.gaugeSpec;
      if (spec?.norm !== normGauge / 100 || spec.max !== maxGauge / 100) {
        this.snapshotScratch.gaugeSpec = Object.freeze({ norm: normGauge / 100, max: maxGauge / 100 });
      }
    }
    const skill = recording?.skill === undefined ? this.skillRuntime : recording.skill;
    if (skill !== this.scoreTracker.getSkill()) this.scoreTracker.setSkill(skill);
    else this.scoreTracker.reset();
    this.arbiter.reset();
    this.airInput.reset();

    this.activeScanStart = 0;
    this.countCursor = 0;
    this.guideCursor = 0;
    this.tailCursor = 0;
    this.curFrame = -120;
    this.lastStepFrame = -120;
    this.prevTouchMask = 0;
    this.startHeldRows = recording?.startHeldRows ?? 0;
    this.trackSkipped = false;
    this.snapshotScratch.finishFrame = undefined;
    this.holdLoopActive = false;
    this.slideLoopActive = false;
    this.airHoldLoopActive = false;
    this.airLoopStarted.fill(0);
    this.strokeAirStart.fill(Infinity);
    this.strokeFrom = Infinity;
    this.strokeUntil = -Infinity;
    this.strokeLastMove = -Infinity;
    this.strokeMotionPolicy = 0;
    this.strokeGenerations.fill(0);
    this.strokeKeepOwners.fill(0);
    this.strokeKeepRows.fill(0);
    this.strokeSlots = this.strokeNewSlots = 0;
    this.recordedKeepLength = this.replayKeepCursor = 0;
    this.recordedWide = false;
    this.coveragePress.fill(0);
    this.recordedCoverage.fill(-1);
    // The silent tail probe calls stepInteractive before the first sample.
    this.coverageStamp = 1;
    this.replayCoverageCursor = 0;
    this.prevKeepGround = undefined;
    this.prevRawGround = 0;
    this.strokeGridFrame = Number.NaN;
    this.strokeGridInput.touch.lanesMask = this.strokeGridInput.touch.groundMask = 0;
    this.strokeGridInput.touch.keepGroundMask = undefined;
    this.strokeGridInput.air.touchStroke = undefined;
    this.groundLoopStarted.fill(0);
    this.airHoldLoopKeys.fill(-1);
    this.airHoldLoopLevels.fill(0);
    this.holdLoopSlides.fill(0);
    this.holdLoopLevels.fill(0);
    this.holdLoopKeys.fill(-1);
    this.recordedLength = 0;
    this.scrollChanges.length = this.scrollCursor = 0;
    this.recordingStart = undefined;
    this.reserveRecording(this.recordingRate);
    this.replayCursor = 0;
    this.stepJudgeCount = 0;
    this.stepSeCount = 0;
    this.stepResultScratch.judgeEvents = this.emptyEvents;
    this.stepResultScratch.seEvents = this.emptyEvents;
    const start = this.replayData?.startFrame;
    if (this.mode === 'replay' && start !== undefined) this.restorePlayStart(start);
    this.syncSnapshot();
  }

  /**
   * Seeks simulation cleanly to `targetFrame`.
   * - In `'autoplay'`: resets and resolves all ticks up to `targetFrame` as JHV.
   * - In `'replay'`: resets and replays all recorded inputs up to `targetFrame`.
   * - In `'play'`: resets and advances past ticks strictly before `targetFrame` (marking prior ticks resolved without skewing forward play).
   */
  seek(targetFrame: number): SimulationSnapshot {
    this.reset();
    if (this.mode === 'replay' && this.replayData) {
      this.step(targetFrame);
      return this.getSnapshot();
    }

    const play = getPlayFrame(targetFrame, this.options);
    const offset = Math.fround(this.options.offsetB);
    if (this.mode === 'autoplay') {
      const ticks = this.chart.judgeTicks;
      for (let i = 0; i < ticks.length; i++) {
        const t = ticks[i];
        if (this.autoDue(i, play, offset)) {
          this.markLoopHead(t, Math.fround(this.targetFrames[i] + offset + this.preset.OFFSET.AUTOPLAY));
          this.tickState[i] = TICK_RESOLVED;
          if (t.countsInTotal) {
            this.scoreTracker.record(
              JudgeGrade.JUSTICE_HEAVEN,
              'NONE',
              t.category,
              t.gaugeWeight,
            );
          }
          if (i === this.activeScanStart) this.activeScanStart = i + 1;
        }
      }
      this.curFrame = targetFrame;
      this.lastStepFrame = targetFrame;
      this.seekSeTimeline(targetFrame);
      this.updateActiveLoops(targetFrame, true);
      this.syncSnapshot();
      return this.getSnapshot();
    }

    // A practice seek skips old judgements. If it skips the entire chart,
    // recover the presentation origin before restoring the unscored state.
    const last = this.targetFrames[this.targetFrames.length - 1];
    if (this.mode === 'play' && last < Math.fround(play - offset) - SEEK_GRACE) {
      const finish = this.probeSilentTail(targetFrame, last);
      this.reset();
      this.snapshotScratch.finishFrame = finish;
    }
    this.recordingStart = targetFrame;
    this.restorePlayStart(targetFrame);
    this.syncSnapshot();
    return this.getSnapshot();
  }

  /**
   * The arcade counts the final judgement (bb2650), including late AIR.
   * A detached seek has no past inputs. Sample just the last scan window
   * on the 60 Hz chart grid with the ordinary checkers. The caller resets
   * all scratch state, including scores and sounds, before returning.
   */
  private probeSilentTail(target: number, last: number): number | undefined {
    const a = this.options.applyOffsetA ? this.options.offsetA : 0;
    const first = Math.floor(last + a + this.options.offsetB) - SCAN_FRAMES;
    this.restorePlayStart(first);
    const end = Math.min(target, first + 2 * SCAN_FRAMES);
    for (let frame = first; frame <= end && Number.isSafeInteger(frame); frame++) {
      this.stepJudgeCount = this.stepSeCount = 0;
      this.stepInteractive(frame);
      // A hypothetical interruption is not part of the practice run.
      if (this.scoreTracker.isSkillFailed()) return undefined;
      if (this.activeScanStart === this.targetFrames.length) return frame;
    }
    return undefined;
  }

  private restorePlayStart(targetFrame: number): void {
    const play = getPlayFrame(targetFrame, this.options);
    const offset = Math.fround(this.options.offsetB);
    const at = Math.fround(play - offset);
    const airFrame = Math.fround(play - this.preset.AIRHOLD.OFFSET);
    this.groundCheckpoints.seek(play, offset);
    this.airCheckpoints.seek(airFrame, offset);

    // Play mode seek: skip prior ticks cleanly
    const ticks = this.chart.judgeTicks;
    const pastTail = this.targetFrames[ticks.length - 1] < at - SEEK_GRACE;
    for (let i = 0; i < ticks.length; i++) {
      if (this.targetFrames[i] < at - SEEK_GRACE) {
        // AIR deadlines can extend beyond the ordinary seek grace. Keep
        // those checkers open when jumping into the last late window.
        const t = ticks[i];
        const elapsed = Math.fround(play - this.targetFrames[i]);
        if (pastTail && elapsed < SCAN_FRAMES &&
            (t.category === 'AIR' || t.category === 'AIR_ACTION' || t.category === 'AIR_CRUSH_TICK')) {
          const win = t.category === 'AIR_CRUSH_TICK' ? this.preset.AIR.LADDER
            : selectAirMotion(this.preset, t, this.chart.notes[t.noteId]?.noteType);
          const centre = airWindowCentre(this.preset, win, offset);
          if (elapsed < Math.fround(centre + win.LATE_MIS)) continue;
        }
        // Seeking into a body skips the head event. Retain the owner for subsequent input.
        this.markLoopHead(ticks[i], Math.fround(this.targetFrames[i] + offset));
        this.tickState[i] = TICK_RESOLVED;
        if (this.activeScanStart === i) this.activeScanStart = i + 1;
      } else {
        break;
      }
    }
    this.curFrame = targetFrame;
    this.lastStepFrame = targetFrame;
    this.seekSeTimeline(targetFrame);
    this.updateActiveLoops(targetFrame, false);
  }

  /**
   * Advances simulation to `curFrame`. Zero heap allocations on steady-state frames.
   */
  step(curFrame: number, input?: FrameInputEvent): StepResult {
    this.stepJudgeCount = 0;
    this.stepSeCount = 0;

    this.curFrame = curFrame;

    if (this.scoreTracker.isSkillFailed()) {
      this.stepResultScratch.judgeEvents = this.emptyEvents;
      this.stepResultScratch.seEvents = this.emptyEvents;
      this.snapshotScratch.curFrame = curFrame;
      this.snapshotScratch.curMs = curFrame * MS_PER_FRAME;
      return this.stepResultScratch;
    }

    if (this.mode === 'replay' && this.replayData) {
      // One display update may cover multiple samples, even identical timestamps.
      // Do not feed extra display samples into the motion or contact history.
      const { inputs, scrollChanges } = this.replayData;
      while (this.replayCursor < inputs.length && inputs[this.replayCursor].frame <= curFrame) {
        const change = scrollChanges?.[this.scrollCursor];
        if (change && change.sample === this.replayCursor) {
          this.updateOptions({ speed: change.speed, applyDcm: change.applyDcm });
          this.scrollCursor++;
        }
        const sample = inputs[this.replayCursor++];
        this.curFrame = sample.frame;
        this.advanceSample(sample.frame, sample);
        this.syncSnapshot();
        if (this.scoreTracker.isSkillFailed()) break;
      }
      if (!this.scoreTracker.isSkillFailed() && this.replayCursor === inputs.length && this.lastStepFrame < curFrame) {
        this.advanceSample(curFrame);
      }
    } else if (this.mode === 'play' && input && ((input.air.touchStroke ?? 0) & TouchStrokeFlags.Clock)) {
      this.stepTouchStrokeClock(curFrame, input);
    } else if (this.mode === 'play' && input && !Number.isNaN(this.strokeGridFrame) &&
        !input.air.touchStroke && !input.air.irMask && input.air.height === undefined &&
        !input.touch.lanesMask && !input.touch.pressMask && getPlayFrame(this.strokeGridFrame, this.options) <= this.strokeUntil) {
      // Pause clears contacts, but a captured AIR interval still ends on its original grid.
      this.strokeGridInput.touch.lanesMask = this.strokeGridInput.touch.groundMask = 0;
      this.strokeGridInput.touch.keepGroundMask = undefined;
      this.stepTouchStrokeClock(curFrame, input, true);
    } else {
      this.strokeGridFrame = Number.NaN;
      this.advanceSample(curFrame, input);
      this.strokeGridInput.air.touchStroke = stableStrokeFlags(input?.air.touchStroke);
    }
    this.curFrame = curFrame;
    this.syncSnapshot();
    if (this.stepJudgeCount) this.judgeEvents.length = this.stepJudgeCount;
    if (this.stepSeCount) this.seEvents.length = this.stepSeCount;
    this.stepResultScratch.judgeEvents = this.stepJudgeCount ? this.judgeEvents : this.emptyEvents;
    this.stepResultScratch.seEvents = this.stepSeCount ? this.seEvents : this.emptyEvents;
    return this.stepResultScratch;
  }

  /**
   * Drive steady touch state on the same 60 Hz grid for all display rates.
   * Event samples still use their acquisition time and precede a tied poll.
   */
  private stepTouchStrokeClock(frame: number, input: FrameInputEvent, released = false): void {
    const held = this.strokeGridInput;
    const flick = input.air.touchStroke ?? 0;
    const isPoll = released || (flick & TouchStrokeFlags.Poll) !== 0;
    if (Number.isNaN(this.strokeGridFrame)) {
      this.strokeGridFrame = Math.floor(Math.max(this.lastStepFrame, -120)) + 1;
      if (this.keepStepCounter) {
        held.touch.lanesMask = this.prevTouchMask;
        held.touch.groundMask = this.prevRawGround;
        held.touch.keepGroundMask = this.prevKeepGround;
      }
    }
    if (isPoll) {
      // Polls contain the resting contacts, including those inherited across a seek.
      const resting = input.touch.strokeBaseMask === undefined ? input.touch : this.resolveStrokeGround(frame, input).touch;
      held.touch.groundMask = resting.groundMask;
      held.touch.lanesMask = resting.lanesMask;
      held.touch.keepGroundMask = resting.keepGroundMask;
    }
    while (this.strokeGridFrame < frame || isPoll && this.strokeGridFrame === frame) {
      const at = this.strokeGridFrame;
      this.strokeGridFrame++;
      held.frame = this.curFrame = at;
      this.advanceSample(at, held);
      this.syncSnapshot();
      if (this.scoreTracker.isSkillFailed()) return;
    }
    if (!isPoll) {
      this.curFrame = frame;
      this.advanceSample(frame, input);
      if (this.strokeGridFrame === frame) this.strokeGridFrame++;
      held.touch.groundMask = this.prevRawGround;
      held.touch.lanesMask = this.prevTouchMask;
      held.touch.keepGroundMask = this.prevKeepGround;
    }
    held.air.touchStroke = stableStrokeFlags(flick);
  }

  // Compare play - SEOFFSET against target + B in that order (0xc38091, 0xc382aa).
  private tailDueFrame(frame: number): number {
    return Math.fround(getPlayFrame(frame, this.options) - this.preset.KEEP.SEOFFSET);
  }

  private seekSeTimeline(frame: number): void {
    const tl = this.seTimeline;
    const play = getPlayFrame(frame, this.options);
    const answer = this.preset.OFFSET.ANSWER;
    this.countCursor = firstIndexFrom(tl.countIn, play, answer);
    this.guideCursor = firstIndexFrom(tl.guide, play, answer);
    this.tailCursor = firstIndexFrom(tl.tailFrame, this.tailDueFrame(frame), Math.fround(this.options.offsetB));
  }

  private emitGuideCues(curFrame: number): void {
    const tl = this.seTimeline;
    const play = getPlayFrame(curFrame, this.options);
    const answer = this.preset.OFFSET.ANSWER;
    const firstCount = this.countCursor;
    while (this.countCursor < tl.countIn.length && Math.fround(tl.countIn[this.countCursor] + answer) <= play) {
      this.countCursor++;
    }
    // Type 0 occupies one bit even when multiple counts are due (0xb4111a).
    if (this.countCursor > firstCount) this.pushSeEvent('COUNT_IN', curFrame, 0);
    while (this.guideCursor < tl.guide.length && Math.fround(tl.guide[this.guideCursor] + answer) <= play) {
      const downbeat = tl.guideDownbeat[this.guideCursor++] === 1;
      this.pushSeEvent('GUIDE', curFrame, 0, undefined, undefined, undefined, downbeat);
    }
  }

  /** Hold / Slide end cues follow the keep grade at the cue; a released note stays silent. */
  private emitTailCues(curFrame: number, autoplay: boolean): void {
    const tl = this.seTimeline;
    const dueFrame = this.tailDueFrame(curFrame);
    const offset = Math.fround(this.options.offsetB);
    while (this.tailCursor < tl.tailFrame.length && Math.fround(tl.tailFrame[this.tailCursor] + offset) <= dueFrame) {
      const i = this.tailCursor++;
      const n = this.chart.notes[tl.tailNote[i]];
      const node = tl.tailNode[i] >= 0 ? n.slideNodes?.[tl.tailNode[i]] : undefined;
      const lane = node?.lane ?? n.lane;
      const grade = autoplay
        ? JudgeGrade.JUSTICE_HEAVEN
        : evaluateGroundKeepGrade(this.groundKeep.miss(tl.tailNote[i]), this.preset);
      if (grade !== JudgeGrade.GUILTY) {
        this.pushSeEvent(n.noteType === 1 ? 'HOLD_END' : 'SLIDE_END', curFrame, lane, grade);
      }
    }
  }

  private autoDue(i: number, play: number, offset: number): boolean {
    const target = this.targetFrames[i];
    switch (this.chart.judgeTicks[i].category) {
      case 'HOLD_TICK':
      case 'SLIDE_TICK':
        return play >= Math.fround(target + offset);
      case 'AIR_HOLD_TICK':
      case 'AIR_SLIDE_TICK':
        return Math.fround(play - this.preset.AIRHOLD.OFFSET) >= Math.fround(target + offset);
      case 'AIR':
      case 'AIR_ACTION':
      case 'AIR_CRUSH_TICK':
        return Math.fround(play - target) >= offset;
      case 'MINE':
        return Math.fround(Math.fround(play - target) - Math.fround(this.preset.MINE.OFFSET))
          >= Math.fround(offset + this.preset.OFFSET.AUTOPLAY);
      default:
        return Math.fround(play - target) >= Math.fround(offset + this.preset.OFFSET.AUTOPLAY);
    }
  }

  private stepAutoplay(curFrame: number): void {
    const ticks = this.chart.judgeTicks;
    const play = getPlayFrame(curFrame, this.options);
    const offset = Math.fround(this.options.offsetB);
    const earliest = Math.fround(this.preset.OFFSET.AUTOPLAY + offset);
    const n = ticks.length;

    for (let i = this.activeScanStart; i < n; i++) {
      const t = ticks[i];
      if (this.tickState[i] === TICK_RESOLVED) {
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
        continue;
      }
      if (this.autoDue(i, play, offset)) {
        if (t.category === 'FLICK') {
          this.pushSeEvent('TAP', curFrame, t.lane, JudgeGrade.JUSTICE_HEAVEN, 'NONE');
        }
        this.resolveTick(i, t, JudgeGrade.JUSTICE_HEAVEN, 'NONE', 0, curFrame);
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
      } else if (Math.fround(play - this.targetFrames[i]) < earliest) {
        // Later entries at this timestamp may use the earlier Tap threshold.
        break;
      }
    }

    this.updateActiveLoops(curFrame, true);
  }

  private advanceSample(curFrame: number, input?: FrameInputEvent): void {
    // 1. Emit count-in and Guide / Answer SE cues at `-1.0` frame (`preset.OFFSET.ANSWER`)
    if (!this.scoreTracker.isSkillFailed()) this.emitGuideCues(curFrame);

    this.pendingDanger = null;
    // 2. Dispatch by mode
    if (this.mode === 'autoplay') {
      this.stepAutoplay(curFrame);
    } else {
      this.coverageStamp = (this.coverageStamp + 1) >>> 0;
      if (this.coverageStamp === 0) {
        this.coveragePress.fill(0);
        this.coverageStamp = 1;
      }
      if (this.mode === 'play' && input?.touch.strokeBaseMask !== undefined) {
        input = this.resolveStrokeGround(curFrame, input);
      } else if (this.mode === 'replay') {
        const coverage = this.replayData?.strokeCoverage;
        const sample = this.replayCursor - 1;
        const keeps = this.replayData?.strokeKeeps;
        while (keeps && keeps[this.replayKeepCursor]?.sample === sample) {
          const change = keeps[this.replayKeepCursor++];
          this.strokeKeepRows[change.noteId] = change.rows;
        }
        while (coverage && coverage[this.replayCoverageCursor]?.sample === sample) {
          this.coveragePress[coverage[this.replayCoverageCursor++].tick] = this.coverageStamp;
        }
      }
      if (this.mode === 'play' && this.recordReplayEnabled) {
        const effPressMask =
          input === this.strokeGroundInput || input === this.strokeGridInput ? input.touch.pressMask :
            input ? input.touch.pressMask || (input.touch.lanesMask & ~this.prevTouchMask) : 0;
        const data = this.recordedInputs;
        let p = this.recordedLength;
        data[p++] = curFrame;
        data[p++] = input?.touch.lanesMask ?? 0;
        data[p++] = effPressMask;
        data[p++] = input?.air.irMask ?? Number.NaN;
        data[p++] = input?.air.height ?? Number.NaN;
        data[p++] = input?.touch.groundMask ?? Number.NaN;
        const flick = stableStrokeFlags(input?.air.touchStroke);
        data[p++] = flick || Number.NaN;
        data[p++] = input?.air.strokeFrom ?? Number.NaN;
        data[p++] = input?.air.strokeUntil ?? Number.NaN;
        data[p++] = input?.touch.keepGroundMask ?? Number.NaN;
        if (input?.touch.keepGroundMask !== undefined) this.recordedWide = true;
        this.recordedLength = p;
      }
      this.stepInteractive(curFrame, input);
    }

    this.emitSkillDanger(curFrame);
    if (!this.scoreTracker.isSkillFailed()) this.emitTailCues(curFrame, this.mode === 'autoplay');
    this.lastStepFrame = curFrame;
    if (!this.trackSkipped && !this.scoreTracker.isSkillFailed() && this.scoreTracker.isTrackSkipped(this.options.trackSkip, this.options.trackSkipBestScore)) {
      this.trackSkipped = true;
    }
  }

  private resolveStrokeGround(frame: number, input: FrameInputEvent): FrameInputEvent {
    const touch = input.touch;
    let mask = touch.strokeBaseMask!;
    let keep = mask;
    let presses = 0;
    let inheritedContacts = 0;
    const flags = input.air.touchStroke ?? 0;
    const fixedFirst = (flags & TouchStrokeFlags.FixedFirst) !== 0;
    const play = getPlayFrame(frame, this.options);
    const offset = Math.fround(this.options.offsetB);
    const fall = Math.fround(getPlayFrame(input.frame, this.options) - offset);
    const pointers = touch.pointers;
    const starts = touch.strokeStarts ?? 0;
    this.strokeSlots = this.strokeNewSlots = 0;
    let headStart = -1;
    let headEnd = 0;
    for (let i = 0; i < (pointers?.length ?? 0); i++) {
      const stroke = pointers![i].stroke;
      if (!stroke) continue;
      const slot = stroke.index;
      const fresh = this.strokeGenerations[slot] !== stroke.generation;
      const landed = fresh && (starts & (1 << slot)) !== 0;
      if (fresh) {
        this.strokeNewSlots |= 1 << slot;
        this.strokeGenerations[slot] = stroke.generation;
        this.strokeUseFixed[slot] = Number(fixedFirst);
      }
      if (landed) {
        if (headStart < 0) {
          headStart = this.strokeHeadStart(play);
          headEnd = headStart;
          const limit = Math.fround(play - offset) + SCAN_FRAMES;
          const ticks = this.chart.judgeTicks;
          while (headEnd < ticks.length && ticks[headEnd].frame <= limit) headEnd++;
          this.arbiter.prepare(play, this.tickState, headStart, headEnd);
        }
        const visible = rowLanes(stroke.visible | stroke.visible >>> 1);
        const fixed = rowLanes(stroke.fixed | stroke.fixed >>> 1);
        if (visible === fixed || (flags & TouchStrokeFlags.LegacyProjectionPriority)) {
          const eligible = visible === fixed ? 0 : this.strokeHeads(visible, fixed, play);
          this.strokeUseFixed[slot] = Number(fixedFirst ? eligible !== 1 : eligible === 2);
        } else {
          const a = this.nearestStrokeHead(visible, play, fall, headStart, headEnd);
          const b = this.nearestStrokeHead(fixed, play, fall, headStart, headEnd);
          const visibleError = a < 0 ? Infinity : Math.abs(this.targetFrames[a] - fall);
          const fixedError = b < 0 ? Infinity : Math.abs(this.targetFrames[b] - fall);
          const tied = a >= 0 && b >= 0 && Math.abs(visibleError - fixedError) <= (stroke.tieFrames ?? 0);
          const ticks = this.chart.judgeTicks;
          let useFixed = a === b || tied ? fixedFirst : fixedError < visibleError;
          if (tied && ticks[a].resTick === ticks[b].resTick &&
              ((starts & (starts - 1)) !== 0)) {
            useFixed = this.shareStrokeChord(pointers!, starts, i, a, b, useFixed, play, fall, headStart, headEnd);
          }
          this.strokeUseFixed[slot] = Number(useFixed);
          const pressBoth = (flags & TouchStrokeFlags.BothOnProjectionTie) ||
            ((flags & TouchStrokeFlags.NearProjectionTie) && stroke.projectionsOverlap);
          if (tied && pressBoth && ticks[a].resTick === ticks[b].resTick) {
            const other = useFixed ? visible & ~fixed : fixed & ~visible;
            const time = ticks[a].resTick;
            for (let j = headStart; j < headEnd; j++) {
              if (ticks[j].resTick === time && this.coverageAccepts(j, other, play)) {
                this.coverHead(j, slot);
              }
            }
          }
        }
      }
      const chosen = this.strokeUseFixed[slot] ? stroke.fixed : stroke.visible;
      const footprint = this.strokeUseFixed[slot] ? stroke.fixedFootprint : stroke.visibleFootprint;
      mask |= chosen;
      keep |= chosen;
      if (fresh) {
        this.strokeSnap[slot] = this.strokeMoved[slot] = 0;
        if (footprint) this.strokeLanding[slot] = footprint.lane;
        if (!landed) inheritedContacts |= chosen;
      }
      if (landed) {
        presses |= chosen;
        if (footprint?.extra && !(flags & TouchStrokeFlags.NoCoverageHeads)) {
          this.strokeSnap[slot] = this.coverStrokeHeads(slot, footprint, chosen, stroke.row ?? 0, play, headStart, headEnd, flags);
        }
      }
      if (footprint && !(flags & TouchStrokeFlags.NoCoverageKeep)) {
        const row = stroke.row ?? 0;
        const edge = landed ? chosen : fresh ? 0 : chosen & ~this.prevRawGround;
        this.strokeSlotPress[slot] = rowLanes(edge >>> row);
        this.strokeSlots |= 1 << slot;
        const { lane, radius, extra } = footprint;
        // Outside the field the finger still owns its notes, with no extra rows.
        if (!extra) {
          this.strokeSlotRows[slot] = 0;
          continue;
        }
        this.strokeMoved[slot] = Math.max(this.strokeMoved[slot], Math.abs(lane - this.strokeLanding[slot]));
        const shift = this.strokeSnap[slot] * Math.max(0, 1 - this.strokeMoved[slot] / extra);
        const lo = Math.max(0, Math.floor(lane - radius - extra + Math.max(0, shift)));
        const hi = Math.min(15, Math.floor(lane + radius + extra + Math.min(0, shift)));
        for (let l = lo; l <= hi; l++) keep |= 1 << (2 * l + row);
        this.strokeSlotRows[slot] = ((1 << (hi + 1)) - (1 << lo)) << (16 * row);
      }
    }
    presses |= mask & ~this.prevRawGround & ~inheritedContacts;
    const effective = this.strokeGroundInput;
    effective.frame = input.frame;
    effective.touch.groundMask = mask >>> 0;
    effective.touch.lanesMask = rowLanes(mask | mask >>> 1);
    effective.touch.pressMask = rowLanes(presses | presses >>> 1);
    effective.touch.keepGroundMask = this.strokeSlots ? keep >>> 0 : undefined;
    effective.air = input.air;
    return effective;
  }

  private nearestStrokeHead(lanes: number, play: number, fall: number, start: number, end: number): number {
    let nearest = -1;
    let error = Infinity;
    for (let i = start; i < end; i++) {
      const distance = Math.abs(this.targetFrames[i] - fall);
      if (distance >= error || !this.coverageAccepts(i, lanes, play)) continue;
      nearest = i;
      error = distance;
    }
    return nearest;
  }

  /** Resolve a tied chord without letting the DOM contact order reserve its heads. */
  private shareStrokeChord(pointers: readonly TouchPointer[], starts: number, contact: number, a: number, b: number,
    fixed: boolean, play: number, fall: number, start: number, end: number): boolean {
    const primary = fixed ? b : a;
    const alternative = fixed ? a : b;
    let primaryClaimed = false, alternativeClaimed = false, earlierPeer = false;
    for (let i = 0; i < pointers.length; i++) {
      if (i === contact) continue;
      const peer = pointers[i].stroke;
      if (!peer || !(starts & (1 << peer.index))) continue;
      const visible = rowLanes(peer.visible | peer.visible >>> 1);
      const fixedLanes = rowLanes(peer.fixed | peer.fixed >>> 1);
      const left = this.nearestStrokeHead(visible, play, fall, start, end);
      const right = visible === fixedLanes ? left : this.nearestStrokeHead(fixedLanes, play, fall, start, end);
      const leftError = left < 0 ? Infinity : Math.abs(this.targetFrames[left] - fall);
      const rightError = right < 0 ? Infinity : Math.abs(this.targetFrames[right] - fall);
      if (left >= 0 && right >= 0 && left !== right && Math.abs(leftError - rightError) <= (peer.tieFrames ?? 0)) {
        if (left === a && right === b && pointers[i].id < pointers[contact].id) earlierPeer = true;
        continue;
      }
      const lanes = rightError < leftError ? fixedLanes : visible;
      primaryClaimed ||= this.coverageAccepts(primary, lanes, play);
      alternativeClaimed ||= this.coverageAccepts(alternative, lanes, play);
    }
    return (primaryClaimed || earlierPeer) && !alternativeClaimed ? !fixed : fixed;
  }

  /** Bit 0 marks an eligible visible head, bit 1 an eligible fixed head. */
  private strokeHeads(visible: number, fixed: number, play: number): number {
    const ticks = this.chart.judgeTicks;
    const start = this.strokeHeadStart(play);
    let eligible = 0;
    const union = visible | fixed;
    for (let i = start; i < ticks.length && ticks[i].frame <= play + SCAN_FRAMES; i++) {
      const tick = ticks[i];
      if (this.tickState[i] !== TICK_PENDING || !selectHeadWindow(tick, this.chart.header.difficulty, this.preset)) continue;
      const elapsed = Math.fround(play - this.targetFrames[i]);
      for (let lane = Math.max(0, tick.lane); lane < Math.min(16, tick.lane + tick.width); lane++) {
        const bit = 1 << lane;
        if ((union & bit) && elapsed >= this.arbiter.fastBoundary(i, lane) && elapsed < this.arbiter.lateBoundary(i, lane)) {
          if (visible & bit) eligible |= 1;
          if (fixed & bit) eligible |= 2;
          if (eligible === 3) return eligible;
        }
      }
    }
    return eligible;
  }

  private strokeHeadStart(play: number): number {
    const ticks = this.chart.judgeTicks;
    const { TAP, EXT, FLICK } = this.preset;
    const late = Math.max(TAP.EASY.LATE_MIS, TAP.HARD.LATE_MIS, EXT.EASY.LATE_MIS, EXT.HARD.LATE_MIS, FLICK.TAP.LATE_MIS);
    const earliest = play - late - this.options.offsetB - 1;
    // Long checkers can pin activeScanStart. Seek directly to the local head window.
    let lo = this.activeScanStart;
    let hi = ticks.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.targetFrames[mid] < earliest) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private coverageAccepts(i: number, lanes: number, play: number): boolean {
    return this.tickState[i] === TICK_PENDING &&
      selectHeadWindow(this.chart.judgeTicks[i], this.chart.header.difficulty, this.preset) !== null &&
      this.arbiter.accepts(i, lanes, Math.fround(play - this.targetFrames[i]));
  }

  private strokeBodyRows(id: number, continuing: number, rows: number): number {
    let owners = this.strokeKeepOwners[id] & continuing;
    this.strokeKeepOwners[id] = owners;
    let extra = 0;
    while (owners) {
      extra |= this.strokeSlotRows[31 - Math.clz32(owners & -owners)];
      owners &= owners - 1;
    }
    // Replay already has the physical rows. Store only changes to this body's expansion.
    extra = (extra & ~rows) >>> 0;
    if (this.recordReplayEnabled && extra !== this.strokeKeepRows[id]) {
      this.strokeKeepRows[id] = extra;
      this.recordedKeeps[this.recordedKeepLength++] = this.recordedLength / RECORD_STRIDE - 1;
      this.recordedKeeps[this.recordedKeepLength++] = id;
      this.recordedKeeps[this.recordedKeepLength++] = extra;
    }
    return extra;
  }

  private coverHead(tick: number, slot: number): void {
    if (this.coveragePress[tick] !== this.coverageStamp) this.coverageOwners[tick] = 0;
    this.coveragePress[tick] = this.coverageStamp;
    this.coverageOwners[tick] |= 1 << slot;
  }

  private coverStrokeHeads(slot: number, footprint: StrokeFootprint, raw: number, row: 0 | 1, play: number,
    start: number, end: number, flags: number): number {
    const { lane, radius, extra } = footprint;
    const basic = rowLanes(raw >>> row);
    const min = Math.max(0, Math.floor(lane - radius - extra));
    const max = Math.min(15, Math.floor(lane + radius + extra));
    const expansion = ((1 << (max + 1)) - (1 << min)) & ~basic;
    if (!expansion) return 0;
    const ticks = this.chart.judgeTicks;
    let hasBasic = false;
    // Any basic hit keeps its normal decision. Extra heads use its exact chart time.
    for (let first = start; first < end;) {
      let next = first + 1;
      while (next < end && ticks[next].resTick === ticks[first].resTick) next++;
      let anchor = first;
      while (anchor < next && !this.coverageAccepts(anchor, basic, play)) anchor++;
      if (anchor < next) {
        hasBasic = true;
        if (!(flags & TouchStrokeFlags.NoCoverageChord)) {
          for (let i = first; i < next; i++) {
            if (!this.coverageAccepts(i, basic, play) && this.coverageAccepts(i, expansion, play)) {
              this.coverHead(i, slot);
            }
          }
        }
      }
      first = next;
    }
    if (hasBasic || (flags & TouchStrokeFlags.NoCoverageSnap)) return 0;

    let left = -1, right = -1;
    let leftDistance = Infinity, rightDistance = Infinity;
    const center = Math.fround(play - Math.fround(this.options.offsetB));
    for (let i = start; i < end; i++) {
      if (!this.coverageAccepts(i, expansion, play)) continue;
      const tick = ticks[i];
      const distance = lane - radius - tick.lane - tick.width;
      if (distance >= 0) {
        if (distance > extra || distance >= leftDistance) continue;
        left = i; leftDistance = distance;
      } else {
        const gap = Math.max(0, tick.lane - lane - radius);
        if (gap > extra || gap >= rightDistance) continue;
        right = i; rightDistance = gap;
      }
    }
    const limit = Math.min(leftDistance, rightDistance) + (footprint.snapTieLanes ?? 0);
    if (!Number.isFinite(limit)) return 0;
    let selected = -1;
    let bestTime = Infinity;
    let bestGap = Infinity;
    let signedGap = 0;
    for (let i = start; i < end; i++) {
      if (!this.coverageAccepts(i, expansion, play)) continue;
      const tick = ticks[i];
      const distance = lane - radius - tick.lane - tick.width;
      const gap = distance >= 0 ? distance : Math.max(0, tick.lane - lane - radius);
      if (gap > extra || gap > limit) continue;
      const time = Math.abs(this.targetFrames[i] - center);
      if (time > bestTime || (time === bestTime && gap >= bestGap)) continue;
      selected = i;
      bestTime = time;
      bestGap = gap;
      signedGap = distance >= 0 ? -1 : 1;
    }
    if (selected < 0) return 0;
    this.coverHead(selected, slot);
    if (!(flags & TouchStrokeFlags.NoCoverageChord)) {
      const at = ticks[selected].resTick;
      for (let i = start; i < end; i++) {
        if (ticks[i].resTick !== at || !this.coverageAccepts(i, expansion, play)) continue;
        const tick = ticks[i];
        const blockedLeft = left >= 0 && ticks[left].resTick !== at &&
          lane - radius - tick.lane - tick.width > leftDistance;
        const blockedRight = right >= 0 && ticks[right].resTick !== at && tick.lane - lane - radius > rightDistance;
        if (!blockedLeft && !blockedRight) this.coverHead(i, slot);
      }
    }
    return signedGap * Math.min(extra, bestGap + 0.001);
  }

  // dd7265..dd72bd, b428c0. The manager adds visible notes after the
  // current update and also admits every head less than 30 frames away.
  private holdInView(note: NoteData, play: number): boolean {
    const f = Math.fround;
    const start = frameAt(note.msec);
    if (f(start - play) < 30) return true;
    const ms = integrateSoflan(this.chart.soflanTimelines.get(note.timelineId),
      f(play * f(MS_PER_FRAME)), f(start * f(MS_PER_FRAME)));
    const delta = f(frameAt(ms) - play);
    const dcm = getDcmMultiplier(this.chart, play, delta, true, this.options.applyDcm);
    const z = calcPosZ(delta, resolveSpeedValue(this.options.speed), dcm);
    return z >= SPACE.VISIBILITY_Z_MIN && z <= SPACE.VISIBILITY_Z_MAX;
  }

  private stepInteractive(
    curFrame: number,
    input?: FrameInputEvent,
  ): void {
    const playFrame = getPlayFrame(curFrame, this.options);
    const offset = Math.fround(this.options.offsetB);
    const judgeFrame = Math.fround(playFrame - offset);
    const lanesMask = input?.touch.lanesMask ?? 0;
    const pressMask = this.mode === 'replay' || input === this.strokeGroundInput || input === this.strokeGridInput
      ? input?.touch.pressMask ?? 0
      : input ? input.touch.pressMask || (lanesMask & ~this.prevTouchMask) : 0;
    const airIrMask = input?.air.irMask;
    const airHeightInput = input?.air.height;
    const rawGround = input?.touch.groundMask;
    const rows = rawGround === undefined ? lanesMask : rowLanes(rawGround) | (rowLanes(rawGround >>> 1) << 16);
    const keepGround = input?.touch.keepGroundMask;
    const previousChecked = this.checkedRows;
    const legacyKeep = this.mode === 'replay' && !this.replayData?.strokeKeeps && keepGround !== undefined;
    const continuing = keepGround === undefined ? 0 : this.strokeSlots & ~this.strokeNewSlots;
    this.strokeNewSlots = 0;
    const initialFree = this.keepStepCounter === 0 ? ~this.startHeldRows : 0;
    this.checkedRows = 0;
    this.prevTouchMask = lanesMask;
    this.prevRawGround = rawGround ?? 0;
    this.prevKeepGround = keepGround;

    // Push Air IR input sample
    const airHeight = this.airInput.push(airIrMask, airHeightInput, this.preset.AIR.DIS_LOG, this.preset.AIR.DIS_LIMIT);

    const ticks = this.chart.judgeTicks;
    const notes = this.chart.notes;
    const difficulty = this.chart.header.difficulty;
    const preset = this.preset;
    const n = ticks.length;

    // Compute active scan window [activeScanStart, scanEnd) covering all judgeable ticks
    let scanEnd = this.activeScanStart;
    while (scanEnd < n && ticks[scanEnd].frame <= judgeFrame + SCAN_FRAMES) {
      scanEnd++;
    }

    // -----------------------------------------------------------------------
    // A. Freeze per-lane priorities before resolving any head.
    if (pressMask) this.arbiter.prepare(playFrame, this.tickState, this.activeScanStart, scanEnd);

    // -----------------------------------------------------------------------
    // B. Update per-note Hold/Slide & AirHold/AirSlide KeepCheckers
    // -----------------------------------------------------------------------
    const keepOffset = preset.KEEP.OFFSET; // -0.5
    const airKeepOffset = preset.AIRHOLD.OFFSET; // -0.5
    const ahDown = preset.AIRHOLD.HEIGHT_DOWN;
    const ahUp = preset.AIRHOLD.HEIGHT_UP;
    const flick = input?.air.touchStroke ?? 0;
    const touchStroke = (flick & TouchStrokeFlags.Enabled) !== 0;
    const reportedFrom = input?.air.strokeFrom;
    const reportedUntil = input?.air.strokeUntil;
    if (touchStroke && reportedFrom !== undefined && reportedUntil !== undefined) {
      const from = getPlayFrame(reportedFrom, this.options);
      const until = getPlayFrame(reportedUntil, this.options);
      this.strokeFrom = from > this.strokeUntil ? from : Math.min(from, this.strokeFrom);
      this.strokeUntil = Math.max(until, this.strokeUntil);
      this.strokeLastMove = playFrame;
      this.strokeMotionPolicy = flick & (TouchStrokeFlags.AutoKeep | TouchStrokeFlags.UnboundedTail);
    }
    const recoverStroke = (flick & (TouchStrokeFlags.Recover | TouchStrokeFlags.AutoKeep)) ===
      (TouchStrokeFlags.Recover | TouchStrokeFlags.AutoKeep) &&
      playFrame >= this.strokeFrom && playFrame <= this.strokeUntil;
    const inAirHoldBand = airHeight >= ahDown && airHeight <= ahUp;
    const action = this.airInput.hasTriggeredMotion('ANY', preset.AIR.ACTION);
    const airFrame = Math.fround(playFrame - airKeepOffset);
    this.keepStepCounter = (this.keepStepCounter + 1) >>> 0;
    if (this.keepStepCounter === 0) {
      this.groundKeep.consumed.fill(0);
      this.airKeep.consumed.fill(0);
      this.actionStamp.fill(0);
      this.keepStepCounter = 1;
    }
    const stepStamp = this.keepStepCounter;

    this.updateBodies(playFrame);
    for (let k = 0; k < this.bodyCount; k++) {
      const i = this.activeBodies[k];
      const note = notes[i];
      if (isAirHoldNote(note) && note.airEndMsec !== undefined) {
        const start = frameAt(note.endMsec);
        const end = frameAt(note.airEndMsec);
        // AirHold uses its offset start (+154), AirSlide the unshifted start (+90).
        const origin = note.airType === 5 ? Math.fround(start + offset) : start;
        const win = selectAirWindow(preset, note.noteType, false);
        const fast = Math.fround(win.FAST_MIS + offset);
        if (airFrame >= Math.fround(origin + fast) && airFrame <= end + offset + 1) {
          if (!inAirHoldBand || action) this.noteAirArmed[i] = 1;
          const relative = Math.fround(airFrame - origin);
          if (relative >= Math.fround(fast + airKeepOffset)) {
            const time = Math.min(relative, Math.fround(Math.fround(end - start) + airKeepOffset));
            // c46418 and c4a465 pass an unheld sample before the air origin.
            const held = airFrame >= origin && inAirHoldBand && this.noteAirArmed[i] === 1;
            this.airKeep.sample(i, time, airKeepOffset, held);
          }
          if (airFrame >= origin) {
            if (recoverStroke && this.strokeAirStart[i] === Infinity) this.strokeAirStart[i] = airFrame;
            this.airInput.markChecked();
            if (this.airCheckpoints.take(i, airFrame, offset, this.tickState, TICK_RESOLVED)) {
              this.airKeep.consume(i, stepStamp);
            }
          }
        }
      }
      if (note.noteType !== 1 && note.noteType !== 2) continue;
      const start = frameAt(note.msec);
      const end = frameAt(note.endMsec);
      const origin = Math.fround(start + offset);
      if (judgeFrame > end + 1) continue;
      const areas = this.slideAreas[i];
      let trigger: number;
      let area: number;
      if (areas) {
        // c322a0..c32330 clears both row flags outside states 3..5.
        trigger = slideMask(this.slideTriggers[i]!, playFrame);
        area = slideMask(areas, playFrame);
      } else {
        if (!this.holdEntered[i]) {
          if (!this.holdInView(note, playFrame)) continue;
          this.holdEntered[i] = 1;
          if (Math.fround(start - playFrame) >= 30 || (this.keepStepCounter !== 1 && playFrame < origin)) continue;
        }
        if (playFrame < this.groundKeepFast[i]) continue;
        const lo = Math.max(0, note.lane);
        const hi = Math.min(16, note.lane + note.width);
        trigger = area = hi > lo ? (1 << hi) - (1 << lo) : 0;
      }
      let contactRows = rows;
      if (this.mode === 'replay') {
        if (legacyKeep && this.strokeKeepOwners[i]) {
          contactRows |= rowLanes(keepGround) | (rowLanes(keepGround >>> 1) << 16);
        } else if (keepGround !== undefined) {
          contactRows |= this.strokeKeepRows[i];
        }
      } else if (this.strokeKeepOwners[i]) {
        contactRows |= this.strokeBodyRows(i, continuing, rows);
      }
      // c4dee6..c4df69. Normally a free sample arms that sensor.
      // A continuing, previously accepted contact arms the occupied rows instead.
      const previous = previousChecked & contactRows;
      const shared = (previous | (previous >>> 16)) & 0xffff;
      const sharedRows = shared | (shared << 16);
      const eligible = (sharedRows & contactRows) | (~sharedRows & ~contactRows);
      const armed = (this.armedRows[i] | initialFree | eligible) & (trigger | (trigger << 16));
      this.armedRows[i] = armed;
      const accepted = armed & contactRows & (area | (area << 16));
      // c3236d can record early SLIDE contact; c4df1b forces HOLD unheld.
      const held = accepted !== 0 && (areas !== undefined || playFrame >= origin);
      if (held) this.checkedRows |= accepted;
      const relative = Math.fround(playFrame - origin);
      if (relative >= Math.fround(this.groundKeepFast[i] + keepOffset)) {
        const time = Math.min(relative, Math.fround(Math.fround(end - start) + keepOffset));
        this.groundKeep.sample(i, time, keepOffset, held);
      }
      if (playFrame >= origin && this.groundCheckpoints.take(i, playFrame, offset, this.tickState, TICK_RESOLVED)) {
        this.groundKeep.consume(i, stepStamp);
      }
    }

    // -----------------------------------------------------------------------
    // C. Resolve Flick stage 2, Mines, Keep ticks, Air/AirAction/AirCrush, and late Misses
    // -----------------------------------------------------------------------
    for (let i = this.activeScanStart; i < scanEnd; i++) {
      if (this.scoreTracker.isSkillFailed()) break;
      let state = this.tickState[i];
      if (state === TICK_RESOLVED) {
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
        continue;
      }

      const t = ticks[i];
      const elapsed = Math.fround(playFrame - this.targetFrames[i]);
      const delta = Math.fround(elapsed - offset);

      if (state === TICK_PENDING && (t.category === 'TAP' || t.category === 'EXTAP' ||
          t.category === 'HOLD_HEAD' || t.category === 'SLIDE_HEAD' || t.category === 'FLICK')) {
        if (this.arbiter.expired(i, elapsed)) {
          this.resolveTick(i, t, JudgeGrade.GUILTY, 'LATE', delta, curFrame);
          continue;
        }
        const covered = this.coveragePress[i] === this.coverageStamp;
        if (!covered && (!pressMask || !this.arbiter.accepts(i, pressMask, elapsed))) continue;
        const win = selectHeadWindow(t, difficulty, preset)!;
        if (!evaluateTapWindow(elapsed, win, this.evalScratch, offset)) continue;
        if (covered && this.mode === 'play' && this.recordReplayEnabled) {
          this.recordedCoverage[i] = this.recordedLength / RECORD_STRIDE - 1;
        }
        if (keepGround !== undefined && (t.category === 'HOLD_HEAD' || t.category === 'SLIDE_HEAD')) {
          // A wider footprint supplies contacts only. The sensor checker alone arms rows.
          if (input === this.strokeGroundInput) {
            let owners = covered ? this.coverageOwners[i] & this.strokeSlots : 0;
            for (let slots = this.strokeSlots; slots; slots &= slots - 1) {
              const bit = slots & -slots;
              if (this.arbiter.accepts(i, this.strokeSlotPress[31 - Math.clz32(bit)], elapsed)) owners |= bit;
            }
            this.strokeKeepOwners[t.noteId] = owners;
          } else if (legacyKeep) {
            this.strokeKeepOwners[t.noteId] = 1;
          }
        }
        if (this.evalScratch.grade === JudgeGrade.JUSTICE_CRITICAL &&
            this.arbiter.promotesCritical(i, win, elapsed < offset)) {
          this.evalScratch.grade = JudgeGrade.JUSTICE_HEAVEN;
          this.evalScratch.timingSide = 'NONE';
        }
        if (t.category !== 'FLICK') {
          this.resolveTick(i, t, this.evalScratch.grade, this.evalScratch.timingSide, delta, curFrame);
          continue;
        }
        state = this.tickState[i] = TICK_FLICK_TAPPED;
        this.flickTapFrame[i] = curFrame;
        this.flickTapGrade[i] = this.evalScratch.grade;
        this.flickTapSide[i] = encodeTimingSide(this.evalScratch.timingSide);
        this.pushSeEvent('TAP', curFrame, t.lane, this.evalScratch.grade, this.evalScratch.timingSide);
      }

      // c4474c checks timeout before sampling the slash.
      if (t.category === 'FLICK' && state === TICK_FLICK_TAPPED) {
        if (elapsed >= Math.fround(offset + preset.FLICK.SLASH.LATE_MIS)) {
          this.resolveTick(i, t, JudgeGrade.ATTACK, 'LATE', delta, curFrame, true, 'NONE');
          continue;
        }
        const fb = getExpandedFlickBounds(
          preset,
          t.lane,
          t.width,
          this.flickBoundsScratch,
        );
        // c44831..c44a56 tracks the union and each row independently.
        const raw = input?.touch.groundMask;
        const range = this.flickExtrema;
        let slash: 'L' | 'R' | undefined;
        for (let channel = 0; channel < (raw === undefined ? 1 : 3); channel++) {
          const mask = channel === 0 ? lanesMask : rowLanes(raw! >>> (channel - 1));
          const j = 3 * i + channel;
          let c = computeFlickCentroid(mask, fb.left, fb.right, Number.NaN);
          if (Number.isNaN(c)) {
            const edge = this.flickEdge[j];
            this.flickEdge[j] = 0;
            if (!edge) continue;
            c = edge === 1 ? -0.5 : 16.5;
          } else {
            // Edge flags read the combined lane state even for a single row.
            this.flickEdge[j] = t.lane === 0 && (lanesMask & 1) ? 1
              : t.lane + t.width === 16 && (lanesMask & 0x8000) ? 2 : 0;
          }
          const base = 2 * j;
          if (Number.isNaN(range[base])) {
            range[base] = range[base + 1] = c;
            continue;
          }
          range[base] = Math.min(range[base], c);
          range[base + 1] = Math.max(range[base + 1], c);
          if (Math.fround(range[base + 1] - range[base]) >= Math.fround(fb.moveThreshold)) {
            // 0xc44a0b..0xc44a79 uses the first channel to cross a new extremum.
            slash = c === range[base] ? 'L' : 'R';
            break;
          }
        }
        if (slash) {
          evaluateTapWindow(elapsed, preset.FLICK.SLASH, this.evalScratch, offset);
          // c44b21..c44b81 indexes 1c1ee08 by the sum of the two grades.
          const sum = this.flickTapGrade[i] + this.evalScratch.grade;
          const grade = sum >= 5 ? JudgeGrade.JUSTICE_HEAVEN : JudgeGrade.JUSTICE;
          const side = grade === JudgeGrade.JUSTICE_HEAVEN ? 'NONE' : decodeTimingSide(this.flickTapSide[i]);
          this.resolveTick(i, t, grade, side, delta, curFrame, false, slash);
        }
        continue;
      }

      // c4321c..c432c9 charges the clipped interval to the current sample.
      if (t.category === 'MINE') {
        const m = preset.MINE;
        const bias = Math.fround(m.OFFSET);
        const now = Math.fround(Math.fround(elapsed - bias) - offset);
        const start = Math.fround(m.IN);
        if (now < start) continue;
        const end = Math.fround(m.OUT);
        const limit = Math.fround(m.NG);
        const id = t.noteId;
        if (isRangeTouched(lanesMask, t.lane, t.lane + t.width)) {
          const prev = getPlayFrame(this.lastStepFrame, this.options);
          const dt = Math.fround(prev - this.targetFrames[i]);
          const before = Math.fround(Math.fround(dt - bias) - offset);
          const overlap = Math.fround(Math.min(now, end) - Math.max(before, start));
          if (overlap > 0) this.mineContact[id] += overlap;
        }
        if (now < 0) continue;
        const contact = this.mineContact[id];
        const possible = Math.fround(contact + Math.max(0, Math.fround(end - now)));
        if (possible < limit) {
          this.resolveTick(i, t, JudgeGrade.JUSTICE_HEAVEN, 'NONE', 0, curFrame);
        } else if (contact >= limit) {
          this.resolveTick(i, t, JudgeGrade.GUILTY, 'NONE', now, curFrame);
        }
        continue;
      }

      if (t.category === 'HOLD_TICK' || t.category === 'SLIDE_TICK') {
        const id = t.noteId;
        if (playFrame >= Math.fround(this.targetFrames[i] + offset) && this.groundKeep.consumed[id] !== stepStamp) {
          const disabled = this.groundCheckpoints.take(id, playFrame, offset, this.tickState, TICK_RESOLVED);
          const miss = this.groundKeep.consume(id, stepStamp);
          if (!disabled) this.resolveTick(i, t, evaluateGroundKeepGrade(miss, preset), 'NONE', 0, curFrame);
        }
        continue;
      }

      if (t.category === 'AIR_HOLD_TICK' || t.category === 'AIR_SLIDE_TICK') {
        const id = t.noteId;
        if (t.category === 'AIR_SLIDE_TICK' && airFrame < frameAt(notes[id].endMsec)) continue;
        if (airFrame >= Math.fround(this.targetFrames[i] + offset) && this.airKeep.consumed[id] !== stepStamp) {
          const disabled = this.airCheckpoints.take(id, airFrame, offset, this.tickState, TICK_RESOLVED);
          const miss = this.airKeep.consume(id, stepStamp);
          if (!disabled) {
            const grade = this.strokeAirStart[id] <= Math.fround(this.targetFrames[i] + offset)
              ? JudgeGrade.JUSTICE_HEAVEN : evaluateAirKeepGrade(this.airKeep.seen[id] === 1, miss, preset);
            this.resolveTick(i, t, grade, 'NONE', 0, curFrame);
          }
        }
        continue;
      }

      if (t.category === 'AIR' || t.category === 'AIR_ACTION' || t.category === 'AIR_CRUSH_TICK') {
        // c465b0 and c4a86b advance at most one Action checker per note per sample.
        if (t.category === 'AIR_ACTION') {
          if (this.actionStamp[t.noteId] === stepStamp) continue;
          this.actionStamp[t.noteId] = stepStamp;
        }
        const motion = selectAirMotion(preset, t, notes[t.noteId]?.noteType);
        const win = t.category === 'AIR_CRUSH_TICK' ? preset.AIR.LADDER : motion;
        const centre = airWindowCentre(preset, win, offset);
        const buffered = this.strokeFrom <= this.targetFrames[i] + Math.fround(centre + win.LATE_MIS) &&
          this.strokeUntil >= this.targetFrames[i] + Math.fround(centre + win.FAST_MIS);
        const nativeMotion = buffered ? this.airInput.hasTriggeredMotion('ANY', motion) : undefined;
        if (buffered && !nativeMotion) {
          const horizon = (this.strokeMotionPolicy & TouchStrokeFlags.UnboundedTail) ? Infinity : this.strokeLastMove + STROKE_TAIL_REACH;
          if (this.judgeStrokeAir(i, t, curFrame, centre, win, delta, playFrame, horizon)) {
            this.airInput.markChecked();
            continue;
          }
        }
        if (!evaluateAirWindow(elapsed, win, this.evalScratch, centre)) continue;
        this.airInput.markChecked();
        // c3be50 compares the saved and current priorities before reading the
        // trigger. A fast result outranks a late result of the same grade.
        const grade = this.evalScratch.grade;
        const rank = airPriority(grade, this.evalScratch.timingSide);
        const previous = this.airBest[i];
        const better = previous > rank;
        const trigger = nativeMotion ?? this.airInput.hasTriggeredMotion('ANY', motion);
        if (!better && trigger) this.airBest[i] = rank;
        if (elapsed < centre) continue;
        if (this.airBest[i] === 11) {
          this.resolveTick(i, t, JudgeGrade.JUSTICE_HEAVEN, 'NONE', delta, curFrame);
        } else if (elapsed >= Math.fround(centre + win.LATE_MIS)) {
          this.resolveTick(i, t, JudgeGrade.GUILTY, 'LATE', delta, curFrame);
        } else if (better) {
          // Only a pre-centre (FAST) result can still be pending here.
          this.resolveTick(i, t, (previous - 4) / 2 as JudgeGrade, 'FAST', delta, curFrame);
        } else if (trigger) {
          this.resolveTick(i, t, grade, this.evalScratch.timingSide, delta, curFrame);
        }
      }
    }

    // Advance activeScanStart past resolved ticks
    while (this.activeScanStart < n && this.tickState[this.activeScanStart] === TICK_RESOLVED) {
      this.activeScanStart++;
    }

    this.updateActiveLoops(curFrame, inAirHoldBand);
  }

  private judgeStrokeAir(i: number, tick: JudgeTick, frame: number, centre: number,
    win: ReturnType<typeof selectAirWindow> | JudgeTimingPreset['AIR']['LADDER'], delta: number, play: number,
    tailHorizon: number): boolean {
    const target = this.targetFrames[i];
    const from = Math.fround(this.strokeFrom - target);
    // Actual movement still uses the full window. A synthetic tail cannot supply
    // an additional early edge for a more distant centre.
    const until = target + centre <= tailHorizon ? this.strokeUntil : this.strokeLastMove;
    const to = Math.fround(Math.min(play, until) - target);
    if (from > to || !evaluateAirWindow(Math.max(from, Math.min(to, centre)), win, this.evalScratch, centre) ||
        this.evalScratch.grade === JudgeGrade.GUILTY) return false;
    if ((this.strokeMotionPolicy & TouchStrokeFlags.AutoKeep) &&
        tick.category === 'AIR' && isAirHoldNote(this.chart.notes[tick.noteId])) {
      this.strokeAirStart[tick.noteId] = Math.min(this.strokeAirStart[tick.noteId], Math.fround(play - this.preset.AIRHOLD.OFFSET));
    }
    const { grade, timingSide } = this.evalScratch;
    const rank = airPriority(grade, timingSide);
    if (rank < this.airBest[i]) return false;
    // FAST and JHV use the native priority comparison at the current sample.
    if (timingSide !== 'LATE') {
      this.airBest[i] = rank;
      return false;
    }
    this.resolveTick(i, tick, grade, timingSide, delta, frame);
    return true;
  }

  private markLoopHead(tick: JudgeTick, at: number): void {
    const id = tick.noteId;
    const note = this.chart.notes[id];
    if (tick.category === 'AIR' && isAirHoldNote(note) && note.airEndMsec !== undefined) {
      this.airLoopStarted[id] = 1;
      this.acquireLoop(this.airHoldLoopKeys, id, at, true);
    }
    if (tick.category !== 'HOLD_HEAD' && tick.category !== 'SLIDE_HEAD') return;
    // 0xc3a2b4 and 0xc34da0 use a plain Tap when at most six frames remain.
    const end = Math.fround(frameAt(note.endMsec) + Math.fround(this.options.offsetB));
    if (Math.fround(end - at) <= 6) return;
    this.groundLoopStarted[id] = 1;
    this.acquireLoop(this.holdLoopKeys, id, at, false);
  }

  // Keep request order across steps and seeks. Retiring a voice must not
  // resurrect an older owner when a newer, shorter note ends.
  private pruneLoops(keys: Int32Array, play: number, air: boolean): number {
    const offset = Math.fround(this.options.offsetB);
    const due = Math.fround(play - this.preset.KEEP.SEOFFSET);
    let n = 0;
    for (let k = 0; k < keys.length && keys[k] >= 0; k++) {
      const id = keys[k];
      const note = this.chart.notes[id];
      if (air) {
        const last = this.airLoopEndTick[id];
        if (last >= 0 ? this.tickState[last] === TICK_RESOLVED :
            play > Math.fround(frameAt(note.airEndMsec!) + offset)) continue;
      } else if (due >= Math.fround(frameAt(note.endMsec) + offset)) continue;
      keys[n++] = id;
    }
    keys.fill(-1, n);
    return n;
  }

  private acquireLoop(keys: Int32Array, id: number, play: number, air: boolean): void {
    let n = this.pruneLoops(keys, play, air);
    if (keys.includes(id)) return;
    // The game recycles the oldest channel first (0xa9ca9f..0xa9caeb).
    // If it belongs to another cue, the new cue can still hit its own limit.
    if (n === LOOP_CHANNELS) {
      keys.copyWithin(0, 1, n);
      keys[--n] = -1;
    }
    const notes = this.chart.notes;
    let first = -1;
    let count = 0;
    for (let i = 0; i < n; i++) {
      if (!air && notes[keys[i]].noteType !== notes[id].noteType) continue;
      if (first < 0) first = i;
      count++;
    }
    if (count === LOOP_CUE_LIMIT) {
      keys.copyWithin(first, first + 1, n);
      n--;
    }
    keys[n] = id;
  }

  private updateActiveLoops(curFrame: number, inAirHoldBand: boolean): void {
    let holdActive = false;
    let slideActive = false;
    let airHoldActive = false;
    const keys = this.holdLoopKeys;
    this.holdLoopLevels.fill(0);
    this.holdLoopSlides.fill(0);
    this.airHoldLoopLevels.fill(0);
    if (this.scoreTracker.isSkillFailed()) {
      keys.fill(-1);
      this.airHoldLoopKeys.fill(-1);
      this.holdLoopActive = this.slideLoopActive = this.airHoldLoopActive = false;
      return;
    }
    const notes = this.chart.notes;
    const play = getPlayFrame(curFrame, this.options);
    const offset = Math.fround(this.options.offsetB);
    const tailDue = this.tailDueFrame(curFrame);
    const isAuto = this.mode === 'autoplay';

    this.updateBodies(play);
    for (let k = 0; k < this.bodyCount; k++) {
      const i = this.activeBodies[k];
      const n = notes[i];
      if (this.groundLoopStarted[i] && tailDue < Math.fround(frameAt(n.endMsec) + offset)) {
        // The flags mean a finger is on the note; the voices also cover lapses.
        if (isAuto || (this.groundKeep.seen[i] !== 0 && this.groundKeep.gap[i] === 0)) {
          if (n.noteType === 1) holdActive = true;
          else slideActive = true;
        }
      }
      if (
        isAirHoldNote(n) &&
        n.airEndMsec !== undefined &&
        this.airLoopStarted[i]
      ) {
        const end = Math.fround(frameAt(n.airEndMsec) + offset);
        const flickHeld = this.strokeAirStart[i] !== Infinity;
        if (play <= end && (isAuto || flickHeld || (this.noteAirArmed[i] === 1 && inAirHoldBand))) airHoldActive = true;
      }
    }

    // The touch flags above include notes whose audio was stolen.
    const voices = this.pruneLoops(keys, play, false);
    for (let v = 0; v < voices; v++) {
      const i = keys[v];
      this.holdLoopSlides[v] = notes[i].noteType === 2 ? 1 : 0;
      const good = isAuto || (this.groundKeep.seen[i] !== 0 && this.groundKeep.gap[i] <= this.preset.KEEP.KEEP_JHV);
      this.holdLoopLevels[v] = good ? 1 : 0.1;
    }
    const airVoices = this.pruneLoops(this.airHoldLoopKeys, play, true);
    for (let v = 0; v < airVoices; v++) {
      const i = this.airHoldLoopKeys[v];
      const good = isAuto || this.strokeAirStart[i] !== Infinity ||
        (this.airKeep.seen[i] !== 0 && this.airKeep.gap[i] <= this.preset.AIRHOLD.KEEP_JHV);
      this.airHoldLoopLevels[v] = good ? 1 : 0;
    }

    this.holdLoopActive = holdActive;
    this.slideLoopActive = slideActive;
    this.airHoldLoopActive = airHoldActive;
  }

  private resolveTick(
    tickIdx: number,
    tick: JudgeTick,
    grade: JudgeGrade,
    timingSide: JudgeTimingSide,
    deltaFrame: number,
    curFrame: number,
    silent = false,
    flickMotion?: JudgeEvent['flickMotion'],
  ): void {
    if (this.scoreTracker.isSkillFailed()) return;
    this.markLoopHead(tick, getPlayFrame(curFrame, this.options));
    this.tickState[tickIdx] = TICK_RESOLVED;

    // JHV unconditionally suppresses FAST/LATE
    const safeSide: JudgeTimingSide =
      grade === JudgeGrade.JUSTICE_HEAVEN ? 'NONE' : timingSide;

    const remaining = this.scoreTracker.getSkillRemaining();
    if (tick.countsInTotal) {
      this.scoreTracker.record(grade, safeSide, tick.category, tick.gaugeWeight);
      // Death is evaluated first. Advisory FC/AJ/AJC/BORDER flags cannot turn it into a skip.
      if (this.scoreTracker.isSkillFailed()) {
        this.trackSkipped = false;
      } else if (this.scoreTracker.checkArcadeSkip(this.options.trackSkip, this.options.trackSkipBestScore)) {
        this.trackSkipped = true;
      }
    }

    // Write JudgeEvent into pre-allocated pool (zero array resizing)
    const evIdx = this.stepJudgeCount++;
    const ev = this.judgeEventPool[evIdx];
    this.judgeEvents[evIdx] = ev;
    ev.tickId = tick.id;
    ev.noteId = tick.noteId;
    ev.category = tick.category;
    ev.flickMotion = flickMotion;
    ev.grade = grade;
    ev.timingSide = safeSide;
    ev.deltaFrame = deltaFrame;
    ev.frame = curFrame;
    ev.lane = tick.lane;
    ev.width = tick.width;
    ev.height = tick.height;

    // Normal solo failure. The skill-failure flag gates both note and append sounds.
    if (this.scoreTracker.isSkillFailed()) {
      if (!this.trackSkipped) this.pushSeEvent('SKILL_PENALTY', curFrame, tick.lane, grade);
      return;
    }

    // Only ground heads reach the Tap/Miss entry of the grade table (0xc3fa51).
    const hitKind = silent ? null : hitSeKind(tick, this.chart.notes[tick.noteId], grade);
    if (hitKind) {
      this.pushSeEvent(
        hitKind,
        curFrame,
        tick.lane,
        grade,
        safeSide,
        tick.airDirection,
        undefined,
        (tick.category === 'HOLD_HEAD' || tick.category === 'SLIDE_HEAD') && this.groundLoopStarted[tick.noteId] === 1,
      );
    }

    // 0xd07c91..0xd07cf5 compares the counter once after the judgement batch.
    if (this.options.judgeAppendSe === 'SKILL' && remaining !== this.scoreTracker.getSkillRemaining()) {
      this.pendingDanger = ev;
    } else if (shouldEmitErrorAppend(this.options.judgeAppendSe, grade)) {
      this.pushSeEvent(
        'ERROR_APPEND',
        curFrame,
        tick.lane,
        grade,
        safeSide,
        undefined,
        undefined,
      );
    }
  }

  private emitSkillDanger(frame: number): void {
    const ev = this.pendingDanger;
    if (ev && !this.scoreTracker.isSkillFailed()) {
      this.pushSeEvent('ERROR_APPEND', frame, ev.lane, ev.grade, ev.timingSide);
    }
  }

  private pushSeEvent(
    kind: SeEventKind,
    frame: number,
    lane: number,
    grade?: JudgeGrade,
    timingSide?: JudgeTimingSide,
    airDirection?: AirDirection,
    isBarDownbeat?: boolean,
    compoundHead?: boolean,
  ): void {
    const idx = this.stepSeCount++;
    const ev = this.seEventPool[idx];
    this.seEvents[idx] = ev;
    ev.kind = kind;
    ev.frame = frame;
    ev.lane = lane;
    ev.grade = grade;
    ev.timingSide = timingSide;
    ev.airDirection = airDirection;
    ev.isBarDownbeat = isBarDownbeat;
    ev.compoundHead = compoundHead;
  }

  private syncSnapshot(): void {
    const s = this.snapshotScratch;
    this.scoreTracker.writeCounts(this.countsScratch);
    s.mode = this.mode;
    s.curFrame = this.curFrame;
    s.curMs = this.curFrame * MS_PER_FRAME;
    s.score = this.scoreTracker.getScore();
    s.ceilingScore = this.scoreTracker.getCeilingScore();
    s.maxScore = MAX_SCORE;
    s.combo = this.scoreTracker.getCombo();
    s.maxCombo = this.scoreTracker.getMaxCombo();
    s.rank = this.scoreTracker.getRank();
    s.lamp = this.scoreTracker.getLamp();
    s.gauge = this.scoreTracker.getGauge();
    s.gaugePoints = this.scoreTracker.getGaugePoints();
    s.rawGaugePoints = this.scoreTracker.getRawGaugePoints();
    s.gaugeStockBoxes = this.scoreTracker.getStockBoxes();
    s.cleared = this.scoreTracker.isCleared();
    s.skillFailed = this.scoreTracker.isSkillFailed();
    s.trackSkipped = this.trackSkipped;
    const skill = this.scoreTracker.getSkill();
    s.startSkillCount = skill ? skill.rules.length + skill.keeps.length + skill.guards.length + skill.deathPenalties.length : 0;
    s.afterSkillCount = this.scoreTracker.getAfterSkillCount();
    // A replay or reset can reach a different pre-bonus gauge with the same entry count.
    s.beforeAfterPoints = s.afterSkillCount ? this.scoreTracker.getBeforeAfterPoints() : 0;
    s.skillRemaining = this.scoreTracker.getSkillRemaining();
    s.skillActionCount = this.scoreTracker.getSkillActionCount();
    s.judgedCount = this.scoreTracker.getJudgedCount();
    s.totalCount = this.scoreTracker.getTotalCount();
    s.holdLoopActive = this.holdLoopActive;
    s.slideLoopActive = this.slideLoopActive;
    s.airHoldLoopActive = this.airHoldLoopActive;
    s.finished =
      this.scoreTracker.isSkillFailed() ||
      this.activeScanStart >= this.chart.judgeTicks.length ||
      s.judgedCount >= s.totalCount;
    if (s.finished && s.totalCount && s.finishFrame === undefined) s.finishFrame = this.curFrame;
  }

  /** Returns a safe cloned snapshot of the current simulation state. */
  getSnapshot(): SimulationSnapshot {
    this.syncSnapshot();
    return {
      ...this.snapshotScratch,
      counts: { ...this.countsScratch },
      holdLoopKeys: this.holdLoopKeys.slice(),
      holdLoopSlides: this.holdLoopSlides.slice(),
      holdLoopLevels: this.holdLoopLevels.slice(),
      airHoldLoopKeys: this.airHoldLoopKeys.slice(),
      airHoldLoopLevels: this.airHoldLoopLevels.slice(),
    };
  }

  /** Exports a deterministic ReplayData recording of the current session. */
  exportReplay(): ReplayData {
    this.syncSnapshot();
    const strokeCoverage: NonNullable<ReplayData['strokeCoverage']> = [];
    for (let tick = 0; tick < this.recordedCoverage.length; tick++) {
      const sample = this.recordedCoverage[tick];
      if (sample >= 0) strokeCoverage.push({ sample, tick });
    }
    strokeCoverage.sort((a, b) => a.sample - b.sample);
    const strokeKeeps: NonNullable<ReplayData['strokeKeeps']> = [];
    for (let p = 0; p < this.recordedKeepLength; p += 3) {
      const data = this.recordedKeeps;
      strokeKeeps.push({ sample: data[p], noteId: data[p + 1], rows: data[p + 2] });
    }
    return {
      version: 1,
      chartId: this.chartId,
      skill: this.scoreTracker.getSkill(),
      gaugeConfig: this.scoreTracker.getGaugeConfig(),
      options: { ...this.options },
      inputs: Array.from({ length: this.recordedLength / RECORD_STRIDE }, (_, i) => {
        const p = i * RECORD_STRIDE;
        const data = this.recordedInputs;
        return {
          frame: data[p],
          touch: {
            lanesMask: data[p + 1], pressMask: data[p + 2],
            groundMask: Number.isNaN(data[p + 5]) ? undefined : data[p + 5],
            ...(Number.isNaN(data[p + 9]) ? {} : { keepGroundMask: data[p + 9] }),
          },
          air: {
            irMask: Number.isNaN(data[p + 3]) ? undefined : data[p + 3],
            height: Number.isNaN(data[p + 4]) ? undefined : data[p + 4],
            ...(Number.isNaN(data[p + 6]) ? {} : { touchStroke: data[p + 6] }),
            ...(Number.isNaN(data[p + 7]) ? {} : { strokeFrom: data[p + 7], strokeUntil: data[p + 8] }),
          },
        };
      }),
      startFrame: this.recordingStart,
      startHeldRows: this.startHeldRows || undefined,
      scrollChanges: this.scrollChanges.length ? this.scrollChanges.map(change => ({ ...change })) : undefined,
      ...(strokeCoverage.length ? { strokeCoverage } : {}),
      ...(this.recordedWide ? { strokeKeeps } : {}),
      expectedScore: this.snapshotScratch.score,
      expectedMaxCombo: this.snapshotScratch.maxCombo,
      expectedCounts: { ...this.countsScratch },
    };
  }

  /** Verifies a ReplayData deterministically against this engine's base chart. */
  verifyReplay(replay: ReplayData): ReplayVerificationResult {
    return verifyReplay(this.baseChart, replay);
  }
}

/**
 * Re-simulates a `ReplayData` deterministically against `chart` and checks exact
 * score, maxCombo, and judge grade counts parity.
 */
export function verifyReplay(
  chart: ChartData,
  replay: ReplayData,
): ReplayVerificationResult {
  const engine = new SimulationEngine(chart, {
    mode: 'replay',
    replay,
    playOptions: replay.options,
  });

  const lastInputFrame =
    replay.inputs.length > 0 ? replay.inputs[replay.inputs.length - 1].frame : 0;
  const endChartFrame = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 45;
  const finalFrame = Math.max(lastInputFrame + 45, endChartFrame);

  // Step directly on exact recorded input timestamps (no synthetic empty frames between
  // consecutive recorded inputs), then step 1.0-frame intervals after the last input to expire late misses.
  let cur = -60;
  const inputs = replay.inputs;

  const tailStart = inputs.length ? lastInputFrame : cur;
  const tailOk = Number.isFinite(finalFrame) && Math.abs(tailStart) < Number.MAX_SAFE_INTEGER / 2 &&
    finalFrame - tailStart <= 10 * 60_000 / MS_PER_FRAME;
  if (tailOk) {
    for (let idx = 0; idx < inputs.length; idx++) {
      cur = inputs[idx].frame;
      engine.step(cur);
    }
    while (cur < finalFrame) {
      cur += 1.0;
      engine.step(cur);
    }
  }

  const snap = engine.getSnapshot();
  const c = snap.counts;
  const exp = replay.expectedCounts;

  const scoreOk = snap.score === replay.expectedScore;
  const comboOk = snap.maxCombo === replay.expectedMaxCombo;
  const countsOk =
    c.jhv === exp.jhv &&
    c.jcr === exp.jcr &&
    c.jus === exp.jus &&
    c.atk === exp.atk &&
    c.mis === exp.mis &&
    (exp.fast === undefined || c.fast === exp.fast) &&
    (exp.late === undefined || c.late === exp.late);

  const valid = tailOk && scoreOk && comboOk && countsOk;
  let mismatchReason: string | undefined;
  if (!valid) {
    const parts: string[] = [];
    if (!tailOk) parts.push('Replay exceeds the verification frame budget');
    if (!scoreOk) parts.push(`score ${snap.score} !== ${replay.expectedScore}`);
    if (!comboOk) parts.push(`maxCombo ${snap.maxCombo} !== ${replay.expectedMaxCombo}`);
    if (!countsOk) parts.push(`counts ${JSON.stringify(c)} !== ${JSON.stringify(exp)}`);
    mismatchReason = parts.join('; ');
  }

  return {
    valid,
    actualScore: snap.score,
    expectedScore: replay.expectedScore,
    actualMaxCombo: snap.maxCombo,
    expectedMaxCombo: replay.expectedMaxCombo,
    actualCounts: c,
    expectedCounts: { ...exp },
    mismatchReason,
  };
}
