import { JUDGE_TIMING_PRESETS, type JudgeTimingPreset, MS_PER_FRAME } from '../constants.js';
import { type SlideSample, sampleSlideLaneWidthInto } from '../kinematics.js';
import { transformChartMirror } from '../mirror.js';
import { type PlayOptions, normalizePlayOptions } from '../options.js';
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
} from '../types.js';
import { LaneArbiter } from './arbiter.js';
import {
  AirInputProcessor,
  type ExpandedFlickBounds,
  type ExpandedSlideBounds,
  type GradeEvaluation,
  computeFlickCentroid,
  evaluateAirKeepGrade,
  evaluateAirWindow,
  evaluateGroundKeepGrade,
  evaluateTapWindow,
  getExpandedFlickBounds,
  getExpandedSlideBounds,
  isRangeTouched,
  selectAirWindow,
  selectTapWindow,
} from './judge.js';
import { ScoreTracker, resolveDefaultGaugeConfig, type GaugeConfig } from './score.js';

const MAX_SCORE = 1_010_000;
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
      return grade === JudgeGrade.GUILTY ? 'MINE_HIT' : null; // avoided ones are silent
    case 'TAP':
    case 'EXTAP':
    case 'HOLD_HEAD':
    case 'SLIDE_HEAD':
      return tick.isEx ? 'EXTAP' : 'TAP';
    case 'FLICK':
      return 'FLICK';
    case 'AIR':
      return note && isAirHoldNote(note) ? 'AIR_HOLD_IN' : 'AIR';
    case 'AIR_ACTION':
      return 'AIR_ACTION';
    case 'AIR_CRUSH_TICK':
      return 'AIR_CRUSH';
    default:
      return null;
  }
}

function isAirHoldNote(n: NoteData): boolean {
  return n.airType === 5 || n.airType === 8;
}

/** Hold / Slide end cue lead in frames; the guide tone follows one frame later. */
const TAIL_SE_OFFSET = -2;
/** Nominal frame of the first count-in; it sounds one frame earlier, like every guide tone. */
const COUNT_IN_FIRST_FRAME = 2;
/** Concurrent Hold / Slide loop voices (`SlideHold1..4` channels). */
const MAX_HOLD_LOOP_VOICES = 4;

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

function buildSeTimeline(chart: ChartData): SeTimeline {
  const tails: Array<{ frame: number; note: number; node: number }> = [];
  for (let i = 0; i < chart.notes.length; i++) {
    const n = chart.notes[i];
    if (n.noteType === 1) {
      tails.push({ frame: n.endMsec / MS_PER_FRAME, note: i, node: -1 });
    } else if (n.noteType === 2) {
      const nodes = n.slideNodes ?? [];
      for (let k = 1; k < nodes.length; k++) {
        if (k === nodes.length - 1 || nodes[k].isRelay) {
          tails.push({ frame: nodes[k].msec / MS_PER_FRAME, note: i, node: k });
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
      case 'AIR_ACTION':
        guides.push({ frame: t.frame, downbeat: t.tick === 0 });
    }
  }
  guides.sort((a, b) => a.frame - b.frame);
  const unique = guides.filter((g, i) => i === 0 || g.frame - guides[i - 1].frame > 0.01);

  const beats = chart.meters[0]?.num ?? 4;
  const denom = chart.meters[0]?.denom ?? 4;
  const beatMs = 240_000 / ((chart.bpmTable[0]?.bpm || 120) * denom);
  return {
    // The first count cannot lead the song: the movies place it just after song start.
    countIn: Float64Array.from({ length: beats }, (_, k) =>
      Math.max(COUNT_IN_FIRST_FRAME, (k * beatMs) / MS_PER_FRAME),
    ),
    guide: Float64Array.from(unique, (g) => g.frame),
    guideDownbeat: Uint8Array.from(unique, (g) => (g.downbeat ? 1 : 0)),
    tailFrame: Float64Array.from(tails, (t) => t.frame),
    tailNote: Int32Array.from(tails, (t) => t.note),
    tailNode: Int32Array.from(tails, (t) => t.node),
  };
}

function firstIndexFrom(frames: Float64Array, frame: number): number {
  let i = 0;
  while (i < frames.length && frames[i] < frame) i++;
  return i;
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

  private readonly scoreTracker: ScoreTracker;
  private skillRuntime: SkillRuntime | null = null;
  private skillGrade = 1;
  private skillCatalog: readonly SkillDefinition[] | Record<string, SkillDefinition> | null = null;
  private readonly gaugeConfig: GaugeConfig;
  private readonly arbiter = new LaneArbiter();
  private readonly airInput: AirInputProcessor;

  // Pre-allocated per-tick state arrays
  private tickState: Uint8Array;
  private flickTapFrame: Float64Array;
  private flickTapGrade: Uint8Array;
  private flickTapSide: Uint8Array;
  private flickCentroids: Float32Array;
  private flickCentroidCount: Uint8Array;

  // Pre-allocated per-note keep state arrays
  /** Frames since the body was last held; infinite until it is held for the first time. */
  private noteKeepMissFrames: Float32Array;
  private noteAirArmed: Uint8Array;
  private noteAirMissFrames: Float32Array;
  private noteAirStepStamp: Uint32Array;
  private keepStepCounter = 0;

  // Active scan cursor for O(active) per-frame work
  private activeScanStart = 0;
  private readonly seTimeline: SeTimeline;
  private readonly holdLoopKeys = new Int32Array(MAX_HOLD_LOOP_VOICES).fill(-1);
  /** Per note: index of the first Hold/Slide with the same start, so a shared voice keeps its key. */
  private readonly loopVoiceKeys: Int32Array;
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
  private recordedInputs: FrameInputEvent[] = [];
  private replayData: ReplayData | null = null;
  private replayCursor = 0;
  private lastReplayLanesMask = 0;
  private lastReplayAirIrMask: number | undefined = undefined;
  private lastReplayAirHeight: number | undefined = undefined;
  private readonly replayInputScratch: FrameInputEvent = {
    frame: 0,
    touch: { lanesMask: 0, pressMask: 0 },
    air: { irMask: undefined, height: undefined },
  };

  // Reusable zero-GC scratch objects & output pools
  private readonly evalScratch: GradeEvaluation = {
    grade: JudgeGrade.GUILTY,
    timingSide: 'NONE',
  };
  private readonly slideSampleScratch: SlideSample = { lane: 0, width: 1 };
  private readonly slideBoundsScratch: ExpandedSlideBounds = { left: 0, right: 0 };
  private readonly flickBoundsScratch: ExpandedFlickBounds = {
    left: 0,
    right: 0,
    moveThreshold: 1,
  };
  private readonly judgeEventPool: JudgeEvent[] = [];
  private readonly seEventPool: SeEvent[] = [];
  private readonly judgeEventSlices: JudgeEvent[][] = [[]];
  private readonly seEventSlices: SeEvent[][] = [[]];
  private stepJudgeCount = 0;
  private stepSeCount = 0;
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
      this.options = normalizePlayOptions(this.replayData.options);
      this.preset = JUDGE_TIMING_PRESETS[this.options.judgePreset];
    }

    this.chart = this.options.mirror ? transformChartMirror(this.baseChart) : this.baseChart;
    this.airInput = new AirInputProcessor(this.options.inputRateHz);

    const tickCount = this.chart.judgeTicks.length;
    const noteCount = this.chart.notes.length;
    const firstWithStart = new Map<number, number>();
    this.loopVoiceKeys = Int32Array.from(this.chart.notes, (n, i) => {
      if (n.noteType !== 1 && n.noteType !== 2) return i;
      if (!firstWithStart.has(n.msec)) firstWithStart.set(n.msec, i);
      return firstWithStart.get(n.msec)!;
    });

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
    this.tickState = new Uint8Array(tickCount);
    this.flickTapFrame = new Float64Array(tickCount);
    this.flickTapGrade = new Uint8Array(tickCount);
    this.flickTapSide = new Uint8Array(tickCount);
    this.flickCentroids = new Float32Array(tickCount * 3);
    this.flickCentroidCount = new Uint8Array(tickCount);

    this.noteKeepMissFrames = new Float32Array(noteCount).fill(Infinity);
    this.noteAirArmed = new Uint8Array(noteCount);
    this.noteAirMissFrames = new Float32Array(noteCount);
    this.noteAirStepStamp = new Uint32Array(noteCount);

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
      trackSkipped: false,
      judgedCount: 0,
      totalCount: totalCounting,
      counts: this.countsScratch,
      holdLoopActive: false,
      slideLoopActive: false,
      airHoldLoopActive: false,
      holdLoopKeys: this.holdLoopKeys,
      finished: totalCounting === 0,
    };

    this.stepResultScratch = {
      snapshot: this.snapshotScratch,
      judgeEvents: this.judgeEventSlices[0],
      seEvents: this.seEventSlices[0],
    };

    this.reset();
  }

  getChart(): ChartData {
    return this.chart;
  }

  getOptions(): PlayOptions {
    return { ...this.options };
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
    this.scoreTracker.setSkill(this.skillRuntime);
  }

  getSkill(): SkillRuntime | null {
    return this.skillRuntime;
  }

  setMode(mode: SimulationMode, replay?: ReplayData): void {
    this.mode = mode;
    if (replay) {
      this.replayData = replay;
      if (mode === 'replay') {
        this.updateOptions(replay.options);
      }
    }
    this.recordReplayEnabled = mode === 'play';
    this.reset();
  }

  updateOptions(partial: Partial<PlayOptions>): void {
    const prevMirror = this.options.mirror;
    this.options = normalizePlayOptions({ ...this.options, ...partial });
    this.preset = JUDGE_TIMING_PRESETS[this.options.judgePreset];
    this.airInput.setInputRate(this.options.inputRateHz);

    if (this.options.mirror !== prevMirror) {
      this.chart = this.options.mirror ? transformChartMirror(this.baseChart) : this.baseChart;
    }
  }

  reset(): void {
    this.tickState.fill(TICK_PENDING);
    this.flickTapFrame.fill(0);
    this.flickTapGrade.fill(0);
    this.flickTapSide.fill(0);
    this.flickCentroids.fill(Number.NaN);
    this.flickCentroidCount.fill(0);

    this.noteKeepMissFrames.fill(Infinity);
    this.noteAirArmed.fill(0);
    this.noteAirMissFrames.fill(0);
    this.noteAirStepStamp.fill(0);
    this.keepStepCounter = 0;

    this.scoreTracker.reset();
    this.arbiter.reset();
    this.airInput.reset();

    this.activeScanStart = 0;
    this.countCursor = 0;
    this.guideCursor = 0;
    this.tailCursor = 0;
    this.curFrame = -120;
    this.lastStepFrame = -120;
    this.prevTouchMask = 0;
    this.trackSkipped = false;
    this.holdLoopActive = false;
    this.slideLoopActive = false;
    this.airHoldLoopActive = false;
    this.holdLoopKeys.fill(-1);
    this.recordedInputs.length = 0;
    this.replayCursor = 0;
    this.lastReplayLanesMask = 0;
    this.lastReplayAirIrMask = undefined;
    this.lastReplayAirHeight = undefined;
    this.stepJudgeCount = 0;
    this.stepSeCount = 0;
    this.stepResultScratch.judgeEvents = this.judgeEventSlices[0];
    this.stepResultScratch.seEvents = this.seEventSlices[0];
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
      const inputs = this.replayData.inputs;
      for (let i = 0; i < inputs.length; i++) {
        if (inputs[i].frame > targetFrame) break;
        this.step(inputs[i].frame);
      }
      if (this.curFrame < targetFrame) {
        this.step(targetFrame);
      }
      return this.getSnapshot();
    }

    if (this.mode === 'autoplay') {
      const ticks = this.chart.judgeTicks;
      const autoOffset = this.preset.OFFSET.AUTOPLAY;
      for (let i = 0; i < ticks.length; i++) {
        const t = ticks[i];
        if (targetFrame >= t.frame + autoOffset) {
          this.tickState[i] = TICK_RESOLVED;
          if (t.countsInTotal) {
            this.scoreTracker.record(
              JudgeGrade.JUSTICE_HEAVEN,
              'NONE',
              t.category,
              t.gaugeWeight,
            );
          }
          this.activeScanStart = i + 1;
        } else {
          break;
        }
      }
      this.curFrame = targetFrame;
      this.lastStepFrame = targetFrame;
      this.seekSeTimeline(targetFrame);
      this.updateActiveLoops(targetFrame, 0xffff, true);
      this.syncSnapshot();
      return this.getSnapshot();
    }

    // Play mode seek: skip prior ticks cleanly
    const ticks = this.chart.judgeTicks;
    for (let i = 0; i < ticks.length; i++) {
      if (ticks[i].frame < targetFrame - 10) {
        this.tickState[i] = TICK_RESOLVED;
        this.activeScanStart = i + 1;
      } else {
        break;
      }
    }
    this.curFrame = targetFrame;
    this.lastStepFrame = targetFrame;
    this.seekSeTimeline(targetFrame);
    this.syncSnapshot();
    return this.getSnapshot();
  }

  /**
   * Advances simulation to `curFrame`. Zero heap allocations on steady-state frames.
   */
  step(curFrame: number, input?: FrameInputEvent): StepResult {
    this.stepJudgeCount = 0;
    this.stepSeCount = 0;

    const dtFrame = Math.max(0, Math.min(8, curFrame - this.lastStepFrame));
    this.curFrame = curFrame;
    this.lastStepFrame = curFrame;

    // 1. Emit count-in and Guide / Answer SE cues at `-1.0` frame (`preset.OFFSET.ANSWER`)
    this.emitGuideCues(curFrame);

    // 2. Dispatch by mode
    if (this.mode === 'autoplay') {
      this.stepAutoplay(curFrame);
    } else if (this.mode === 'replay') {
      const replayInput = this.consumeReplayInput(curFrame);
      this.stepInteractive(curFrame, dtFrame, replayInput);
    } else {
      if (this.recordReplayEnabled && input) {
        const effPressMask =
          input.touch.pressMask || (input.touch.lanesMask & ~this.prevTouchMask);
        this.recordedInputs.push({
          frame: curFrame,
          touch: {
            lanesMask: input.touch.lanesMask,
            pressMask: effPressMask,
          },
          air: {
            irMask: input.air.irMask,
            height: input.air.height,
          },
        });
      }
      this.stepInteractive(curFrame, dtFrame, input);
    }

    if (!this.trackSkipped && this.scoreTracker.isTrackSkipped(this.options.trackSkip)) {
      this.trackSkipped = true;
    }

    this.syncSnapshot();
    this.stepResultScratch.judgeEvents = this.getJudgeEventSlice(this.stepJudgeCount);
    this.stepResultScratch.seEvents = this.getSeEventSlice(this.stepSeCount);
    return this.stepResultScratch;
  }

  private getJudgeEventSlice(count: number): readonly JudgeEvent[] {
    let slice = this.judgeEventSlices[count];
    if (!slice) {
      slice = this.judgeEventPool.slice(0, count);
      this.judgeEventSlices[count] = slice;
    }
    return slice;
  }

  private getSeEventSlice(count: number): readonly SeEvent[] {
    let slice = this.seEventSlices[count];
    if (!slice) {
      slice = this.seEventPool.slice(0, count);
      this.seEventSlices[count] = slice;
    }
    return slice;
  }

  private seekSeTimeline(frame: number): void {
    const tl = this.seTimeline;
    this.countCursor = firstIndexFrom(tl.countIn, frame);
    this.guideCursor = firstIndexFrom(tl.guide, frame);
    this.tailCursor = firstIndexFrom(tl.tailFrame, frame);
  }

  private emitGuideCues(curFrame: number): void {
    const tl = this.seTimeline;
    const dueFrame = curFrame - this.preset.OFFSET.ANSWER;
    while (this.countCursor < tl.countIn.length && tl.countIn[this.countCursor] <= dueFrame) {
      this.countCursor++;
      this.pushSeEvent('COUNT_IN', curFrame, 0);
    }
    while (this.guideCursor < tl.guide.length && tl.guide[this.guideCursor] <= dueFrame) {
      const downbeat = tl.guideDownbeat[this.guideCursor++] === 1;
      this.pushSeEvent('GUIDE', curFrame, 0, undefined, undefined, undefined, downbeat);
    }
  }

  /** Hold / Slide end cues follow the keep grade at the cue; a released note stays silent. */
  private emitTailCues(curFrame: number, autoplay: boolean): void {
    const tl = this.seTimeline;
    const dueFrame = curFrame - TAIL_SE_OFFSET;
    while (this.tailCursor < tl.tailFrame.length && tl.tailFrame[this.tailCursor] <= dueFrame) {
      const i = this.tailCursor++;
      const n = this.chart.notes[tl.tailNote[i]];
      const node = tl.tailNode[i] >= 0 ? n.slideNodes?.[tl.tailNode[i]] : undefined;
      const lane = node?.lane ?? n.lane;
      const grade = autoplay
        ? JudgeGrade.JUSTICE_HEAVEN
        : evaluateGroundKeepGrade(this.noteKeepMissFrames[tl.tailNote[i]], this.preset);
      if (grade !== JudgeGrade.GUILTY) {
        this.pushSeEvent(n.noteType === 1 ? 'HOLD_END' : 'SLIDE_END', curFrame, lane, grade);
      }
    }
  }

  private stepAutoplay(curFrame: number): void {
    const ticks = this.chart.judgeTicks;
    const autoOffset = this.preset.OFFSET.AUTOPLAY; // -0.5
    const n = ticks.length;

    for (let i = this.activeScanStart; i < n; i++) {
      const t = ticks[i];
      if (this.tickState[i] === TICK_RESOLVED) {
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
        continue;
      }
      if (curFrame >= t.frame + autoOffset) {
        if (t.category === 'FLICK') {
          this.pushSeEvent('TAP', curFrame, t.lane, JudgeGrade.JUSTICE_HEAVEN, 'NONE');
        }
        this.resolveTick(i, t, JudgeGrade.JUSTICE_HEAVEN, 'NONE', 0, curFrame);
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
      } else {
        break;
      }
    }

    this.updateActiveLoops(curFrame, 0xffff, true);
  }

  private consumeReplayInput(curFrame: number): FrameInputEvent | undefined {
    if (!this.replayData) return undefined;
    const inputs = this.replayData.inputs;
    if (this.replayCursor >= inputs.length) return undefined;

    // Exact 1-to-1 match when stepping directly on a recorded frame (preserves same-frame sub-events)
    if (Math.abs(inputs[this.replayCursor].frame - curFrame) <= 1e-6) {
      return inputs[this.replayCursor++];
    }

    let matched = false;
    let mergedPress = 0;
    let last: FrameInputEvent | undefined;
    while (this.replayCursor < inputs.length && inputs[this.replayCursor].frame <= curFrame + 1e-6) {
      last = inputs[this.replayCursor++];
      mergedPress |= last.touch.pressMask;
      matched = true;
    }
    if (!matched || !last) return undefined;

    this.replayInputScratch.frame = last.frame;
    this.replayInputScratch.touch.lanesMask = last.touch.lanesMask;
    this.replayInputScratch.touch.pressMask = mergedPress;
    this.replayInputScratch.air.irMask = last.air.irMask;
    this.replayInputScratch.air.height = last.air.height;
    return this.replayInputScratch;
  }

  private stepInteractive(
    curFrame: number,
    dtFrame: number,
    input?: FrameInputEvent,
  ): void {
    const judgeFrame = curFrame + this.options.offsetB;
    let lanesMask: number;
    let pressMask: number;
    let airIrMask: number | undefined;
    let airHeightInput: number | undefined;

    if (this.mode === 'replay') {
      if (input) {
        lanesMask = input.touch.lanesMask;
        pressMask = input.touch.pressMask;
        airIrMask = input.air.irMask;
        airHeightInput = input.air.height;
        this.lastReplayLanesMask = lanesMask;
        this.lastReplayAirIrMask = airIrMask;
        this.lastReplayAirHeight = airHeightInput;
      } else if (this.replayData && this.replayCursor < this.replayData.inputs.length) {
        // Stepping between recorded replay timestamps: hold prior state without fabricating presses
        lanesMask = this.lastReplayLanesMask;
        pressMask = 0;
        airIrMask = this.lastReplayAirIrMask;
        airHeightInput = this.lastReplayAirHeight;
      } else {
        lanesMask = 0;
        pressMask = 0;
        airIrMask = undefined;
        airHeightInput = undefined;
      }
    } else {
      lanesMask = input ? input.touch.lanesMask : 0;
      pressMask = input
        ? input.touch.pressMask || (lanesMask & ~this.prevTouchMask)
        : 0;
      airIrMask = input?.air.irMask;
      airHeightInput = input?.air.height;
    }
    this.prevTouchMask = lanesMask;

    // Push Air IR input sample
    const airHeight = this.airInput.push(airIrMask, airHeightInput);

    const ticks = this.chart.judgeTicks;
    const notes = this.chart.notes;
    const difficulty = this.chart.header.difficulty;
    const preset = this.preset;
    const n = ticks.length;

    // Compute active scan window [activeScanStart, scanEnd) covering all judgeable ticks
    let scanEnd = this.activeScanStart;
    while (scanEnd < n && ticks[scanEnd].frame <= judgeFrame + 36.0) {
      scanEnd++;
    }

    // -----------------------------------------------------------------------
    // A. Rising-edge presses -> per-lane FIFO + CUT/MINIMALIZE/FIX arbiter
    // -----------------------------------------------------------------------
    if (pressMask !== 0) {
      for (let lane = 0; lane < 16; lane++) {
        if ((pressMask & (1 << lane)) === 0) continue;
        const candIdx = this.arbiter.pickCandidateForLane(
          lane,
          judgeFrame,
          ticks,
          this.tickState,
          this.activeScanStart,
          scanEnd,
          difficulty,
          preset,
        );
        if (candIdx < 0) continue;

        const t = ticks[candIdx];
        const delta = judgeFrame - t.frame;

        if (t.category === 'FLICK') {
          // Stage 1: Flick tap lock
          if (evaluateTapWindow(delta, preset.FLICK.TAP, this.evalScratch)) {
            this.tickState[candIdx] = TICK_FLICK_TAPPED;
            this.flickTapFrame[candIdx] = judgeFrame;
            this.flickTapGrade[candIdx] = this.evalScratch.grade;
            this.flickTapSide[candIdx] = encodeTimingSide(this.evalScratch.timingSide);
            const fb = getExpandedFlickBounds(
              preset,
              t.lane,
              t.width,
              this.flickBoundsScratch,
            );
            const c0 = computeFlickCentroid(lanesMask, fb.left, fb.right, Number.NaN);
            this.flickCentroids[candIdx * 3] = c0;
            this.flickCentroidCount[candIdx] = Number.isNaN(c0) ? 0 : 1;
            this.arbiter.recordHit(t.lane, t.width, judgeFrame, t.frame);
            this.pushSeEvent(
              'TAP',
              curFrame,
              t.lane,
              this.evalScratch.grade,
              this.evalScratch.timingSide,
            );
          }
        } else {
          const win = selectTapWindow(preset, difficulty, t.isEx);
          if (evaluateTapWindow(delta, win, this.evalScratch)) {
            this.resolveTick(
              candIdx,
              t,
              this.evalScratch.grade,
              this.evalScratch.timingSide,
              delta,
              curFrame,
            );
            this.arbiter.recordHit(t.lane, t.width, judgeFrame, t.frame);
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // B. Update per-note Hold/Slide & AirHold/AirSlide KeepCheckers
    // -----------------------------------------------------------------------
    const keepOffset = preset.KEEP.OFFSET; // -0.5
    const airKeepOffset = preset.AIRHOLD.OFFSET; // -0.5
    const ahDown = preset.AIRHOLD.HEIGHT_DOWN;
    const ahUp = preset.AIRHOLD.HEIGHT_UP;
    const inAirHoldBand = airHeight >= ahDown && airHeight <= ahUp;
    const hasAirMotionUp = this.airInput.hasTriggeredMotion('UP', preset.AIR.TAPUP);

    // Track continuous keep miss frames for active notes (at most once per noteId per step!)
    this.keepStepCounter = (this.keepStepCounter + 1) >>> 0;
    if (this.keepStepCounter === 0) {
      this.noteAirStepStamp.fill(0);
      this.keepStepCounter = 1;
    }
    const stepStamp = this.keepStepCounter;
    const judgeMs = judgeFrame * MS_PER_FRAME;

    // Held state runs to the end of the body, past its last tick: the end cue depends on it.
    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      if (note.noteType !== 1 && note.noteType !== 2) continue;
      if (judgeFrame < note.msec / MS_PER_FRAME + keepOffset || judgeFrame > note.endMsec / MS_PER_FRAME + 1.0) continue;
      let curLane = note.lane;
      let curWidth = note.width;
      if (note.noteType === 2 && note.slideNodes && note.slideNodes.length > 0) {
        sampleSlideLaneWidthInto(note.slideNodes, judgeMs, this.slideSampleScratch);
        curLane = this.slideSampleScratch.lane;
        curWidth = this.slideSampleScratch.width;
      }
      const bounds = getExpandedSlideBounds(preset, curLane, curWidth, this.slideBoundsScratch);
      if (isRangeTouched(lanesMask, bounds.left, bounds.right)) this.noteKeepMissFrames[i] = 0;
      else this.noteKeepMissFrames[i] += dtFrame;
    }

    for (let i = this.activeScanStart; i < scanEnd; i++) {
      if (this.tickState[i] === TICK_RESOLVED) continue;
      const t = ticks[i];
      const note = notes[t.noteId];
      if (!note) continue;

      if (t.category === 'AIR_HOLD_TICK' || t.category === 'AIR_SLIDE_TICK') {
        if (this.noteAirStepStamp[t.noteId] === stepStamp) continue;
        const startFrame = note.endMsec / MS_PER_FRAME;
        const endFrame = (note.airEndMsec ?? note.endMsec) / MS_PER_FRAME;
        if (judgeFrame >= startFrame + airKeepOffset && judgeFrame <= endFrame + 1.0) {
          this.noteAirStepStamp[t.noteId] = stepStamp;
          // Anti-camping latch: arm when motion occurred or air lift succeeded
          if (this.noteAirArmed[t.noteId] === 0 && hasAirMotionUp && inAirHoldBand) {
            this.noteAirArmed[t.noteId] = 1;
          }
          if (this.noteAirArmed[t.noteId] === 1 && inAirHoldBand) {
            this.noteAirMissFrames[t.noteId] = 0;
          } else {
            this.noteAirMissFrames[t.noteId] += dtFrame;
          }
        }
      }
    }

    // -----------------------------------------------------------------------
    // C. Resolve Flick stage 2, Mines, Keep ticks, Air/AirAction/AirCrush, and late Misses
    // -----------------------------------------------------------------------
    for (let i = this.activeScanStart; i < scanEnd; i++) {
      const state = this.tickState[i];
      if (state === TICK_RESOLVED) {
        if (i === this.activeScanStart) this.activeScanStart = i + 1;
        continue;
      }

      const t = ticks[i];
      const delta = judgeFrame - t.frame;

      // 1. Flick Stage 2 (Slash over 3 centroids + outer edge snap; unslashed -> Attack)
      if (t.category === 'FLICK' && state === TICK_FLICK_TAPPED) {
        const fb = getExpandedFlickBounds(
          preset,
          t.lane,
          t.width,
          this.flickBoundsScratch,
        );
        const base = i * 3;
        const cnt = this.flickCentroidCount[i];
        const prevC = cnt > 0 ? this.flickCentroids[base + Math.min(cnt, 3) - 1] : Number.NaN;
        const curC = computeFlickCentroid(lanesMask, fb.left, fb.right, prevC);

        if (!Number.isNaN(curC)) {
          if (cnt < 3) {
            this.flickCentroids[base + cnt] = curC;
            this.flickCentroidCount[i] = cnt + 1;
          } else {
            this.flickCentroids[base] = this.flickCentroids[base + 1];
            this.flickCentroids[base + 1] = this.flickCentroids[base + 2];
            this.flickCentroids[base + 2] = curC;
          }
        }

        // Check max horizontal displacement across up to 3 stored centroids
        const stored = Math.min(this.flickCentroidCount[i], 3);
        let maxDisp = 0;
        if (stored >= 2) {
          const cFirst = this.flickCentroids[base];
          for (let k = 1; k < stored; k++) {
            const d = Math.abs(this.flickCentroids[base + k] - cFirst);
            if (d > maxDisp) maxDisp = d;
          }
        }

        if (maxDisp >= fb.moveThreshold) {
          // Slash succeeded! Combine tap grade with slash window grade
          const slashDelta = judgeFrame - t.frame;
          evaluateTapWindow(slashDelta, preset.FLICK.SLASH, this.evalScratch);
          const tapGrade = this.flickTapGrade[i] as JudgeGrade;
          const finalGrade =
            tapGrade < this.evalScratch.grade ? tapGrade : this.evalScratch.grade;
          const finalSide =
            finalGrade === JudgeGrade.JUSTICE_HEAVEN
              ? 'NONE'
              : decodeTimingSide(this.flickTapSide[i]);
          this.resolveTick(i, t, finalGrade, finalSide, slashDelta, curFrame);
        } else if (delta > preset.FLICK.SLASH.LATE_MIS) {
          // Unslashed tapped flick -> ATTACK (1), NOT Guilty! Only the slash itself has a cue.
          this.resolveTick(i, t, JudgeGrade.ATTACK, 'LATE', delta, curFrame, true);
        }
        continue;
      }

      // 2. Mine (early JHV resolution at OUT = +1.0; touched during [IN, NG] -> Guilty)
      if (t.category === 'MINE') {
        const mWin = preset.MINE;
        const mDelta = delta - mWin.OFFSET;
        if (mDelta >= mWin.IN && mDelta <= mWin.NG) {
          if (isRangeTouched(lanesMask, t.lane, t.lane + t.width)) {
            this.resolveTick(i, t, JudgeGrade.GUILTY, 'NONE', mDelta, curFrame);
            continue;
          }
        }
        if (mDelta >= mWin.OUT) {
          // Early JHV resolution once safely past OUT!
          this.resolveTick(i, t, JudgeGrade.JUSTICE_HEAVEN, 'NONE', 0, curFrame);
        }
        continue;
      }

      // 3. Ground Hold / Slide Keep Ticks
      if (t.category === 'HOLD_TICK' || t.category === 'SLIDE_TICK') {
        const kDelta = delta - keepOffset;
        if (kDelta >= 0) {
          const bounds = getExpandedSlideBounds(
            preset,
            t.lane,
            t.width,
            this.slideBoundsScratch,
          );
          const touchedNow = isRangeTouched(lanesMask, bounds.left, bounds.right);
          // Mid-move the tick's own span can be touched where the interpolated body is not.
          if (touchedNow) this.noteKeepMissFrames[t.noteId] = 0;
          const miss = this.noteKeepMissFrames[t.noteId];
          const grade = evaluateGroundKeepGrade(miss, preset);
          this.resolveTick(i, t, grade, 'NONE', 0, curFrame);
        }
        continue;
      }

      // 4. AirHold / AirSlide Keep Ticks (with anti-camping armed latch!)
      if (t.category === 'AIR_HOLD_TICK' || t.category === 'AIR_SLIDE_TICK') {
        const akDelta = delta - airKeepOffset;
        if (akDelta >= 0) {
          const armed = this.noteAirArmed[t.noteId] === 1;
          const miss = armed && inAirHoldBand ? 0 : this.noteAirMissFrames[t.noteId];
          const grade = evaluateAirKeepGrade(armed, miss, preset);
          this.resolveTick(i, t, grade, 'NONE', 0, curFrame);
        }
        continue;
      }

      // 5. AIR (6-direction motion)
      if (t.category === 'AIR') {
        const isDown =
          t.airDirection === 'ADW' || t.airDirection === 'ADL' || t.airDirection === 'ADR';
        const airWin = selectAirWindow(preset, this.chart.notes[t.noteId]?.noteType, isDown);
        if (delta >= airWin.FAST_MIS && delta <= airWin.LATE_MIS) {
          const dir = isDown ? 'DOWN' : 'UP';
          if (this.airInput.hasTriggeredMotion(dir, airWin)) {
            evaluateAirWindow(delta, airWin, this.evalScratch);
            // Arm attached AirHold/AirSlide on successful AIR lift!
            if (this.evalScratch.grade !== JudgeGrade.GUILTY) {
              this.noteAirArmed[t.noteId] = 1;
              this.noteAirMissFrames[t.noteId] = 0;
            }
            this.resolveTick(
              i,
              t,
              this.evalScratch.grade,
              this.evalScratch.timingSide,
              delta,
              curFrame,
            );
            continue;
          }
        }
        if (delta > airWin.LATE_MIS) {
          this.resolveTick(i, t, JudgeGrade.GUILTY, 'LATE', delta, curFrame);
        }
        continue;
      }

      // 6. AIR_ACTION & AIR_CRUSH_TICK
      if (t.category === 'AIR_ACTION' || t.category === 'AIR_CRUSH_TICK') {
        const win = preset.AIR.ACTION;
        if (delta >= win.FAST_MIS && delta <= win.LATE_MIS) {
          const triggered =
            t.category === 'AIR_CRUSH_TICK'
              ? inAirHoldBand || this.airInput.hasTriggeredMotion('ANY', win)
              : this.airInput.hasTriggeredMotion('ANY', win);
          if (triggered) {
            evaluateAirWindow(delta, win, this.evalScratch);
            this.resolveTick(
              i,
              t,
              this.evalScratch.grade,
              this.evalScratch.timingSide,
              delta,
              curFrame,
            );
            continue;
          }
        }
        if (delta > win.LATE_MIS) {
          this.resolveTick(i, t, JudgeGrade.GUILTY, 'LATE', delta, curFrame);
        }
        continue;
      }

      // 7. Ground Tap / ExTap / Hold Head / Slide Head / Un-tapped Flick late Miss expiry
      const win =
        t.category === 'FLICK'
          ? preset.FLICK.TAP
          : selectTapWindow(preset, difficulty, t.isEx);
      if (delta > win.LATE_MIS) {
        this.resolveTick(i, t, JudgeGrade.GUILTY, 'LATE', delta, curFrame);
      }
    }

    // Advance activeScanStart past resolved ticks
    while (this.activeScanStart < n && this.tickState[this.activeScanStart] === TICK_RESOLVED) {
      this.activeScanStart++;
    }

    this.updateActiveLoops(curFrame, lanesMask, inAirHoldBand);
  }

  private updateActiveLoops(curFrame: number, lanesMask: number, inAirHoldBand: boolean): void {
    this.emitTailCues(curFrame, this.mode === 'autoplay');

    let holdActive = false;
    let slideActive = false;
    let airHoldActive = false;
    let voices = 0;

    const keys = this.holdLoopKeys;
    keys.fill(-1);
    const notes = this.chart.notes;
    const curMs = curFrame * MS_PER_FRAME;
    const isAuto = this.mode === 'autoplay';

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const isHold = n.noteType === 1;
      if ((isHold || n.noteType === 2) && curMs >= n.msec && curMs <= n.endMsec) {
        if (isAuto || (isHold ? isRangeTouched(lanesMask, n.lane, n.lane + n.width) : lanesMask !== 0)) {
          if (isHold) holdActive = true;
          else slideActive = true;
          // Notes that start together share one loop voice.
          let known = voices === MAX_HOLD_LOOP_VOICES;
          for (let v = 0; v < voices; v++) {
            if (notes[keys[v]].msec === n.msec) known = true;
          }
          if (!known) keys[voices++] = this.loopVoiceKeys[i];
        }
      }
      if (
        isAirHoldNote(n) &&
        n.airEndMsec !== undefined &&
        curMs >= n.endMsec &&
        curMs <= n.airEndMsec
      ) {
        if (isAuto || (this.noteAirArmed[n.id] === 1 && inAirHoldBand)) {
          airHoldActive = true;
        }
      }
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
  ): void {
    this.tickState[tickIdx] = TICK_RESOLVED;

    // JHV unconditionally suppresses FAST/LATE
    const safeSide: JudgeTimingSide =
      grade === JudgeGrade.JUSTICE_HEAVEN ? 'NONE' : timingSide;

    if (tick.countsInTotal) {
      this.scoreTracker.record(grade, safeSide, tick.category, tick.gaugeWeight);
    }

    // Write JudgeEvent into pre-allocated pool (zero array resizing)
    const evIdx = this.stepJudgeCount++;
    let ev = this.judgeEventPool[evIdx];
    if (!ev) {
      ev = {
        tickId: 0,
        noteId: 0,
        category: 'TAP',
        grade: JudgeGrade.GUILTY,
        timingSide: 'NONE',
        deltaFrame: 0,
        frame: 0,
        lane: 0,
        width: 0,
        height: 0,
      };
      this.judgeEventPool.push(ev);
    }
    ev.tickId = tick.id;
    ev.noteId = tick.noteId;
    ev.category = tick.category;
    ev.grade = grade;
    ev.timingSide = safeSide;
    ev.deltaFrame = deltaFrame;
    ev.frame = curFrame;
    ev.lane = tick.lane;
    ev.width = tick.width;
    ev.height = tick.height;

    // Emit Hit SE cue (skip hit SE on non-Mine GUILTY)
    const hitKind =
      !silent && (grade !== JudgeGrade.GUILTY || tick.category === 'MINE')
        ? hitSeKind(tick, this.chart.notes[tick.noteId], grade)
        : null;
    if (hitKind) {
      this.pushSeEvent(
        hitKind,
        curFrame,
        tick.lane,
        grade,
        safeSide,
        tick.airDirection,
        undefined,
      );
    }

    // Emit Error Append SE if configured
    if (shouldEmitErrorAppend(this.options.judgeAppendSe, grade)) {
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

  private pushSeEvent(
    kind: SeEventKind,
    frame: number,
    lane: number,
    grade?: JudgeGrade,
    timingSide?: JudgeTimingSide,
    airDirection?: AirDirection,
    isBarDownbeat?: boolean,
  ): void {
    const idx = this.stepSeCount++;
    let ev = this.seEventPool[idx];
    if (!ev) {
      ev = {
        kind,
        frame,
        lane,
        grade: undefined,
        timingSide: undefined,
        airDirection: undefined,
        isBarDownbeat: undefined,
      };
      this.seEventPool.push(ev);
    }
    ev.kind = kind;
    ev.frame = frame;
    ev.lane = lane;
    ev.grade = grade;
    ev.timingSide = timingSide;
    ev.airDirection = airDirection;
    ev.isBarDownbeat = isBarDownbeat;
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
    s.judgedCount = this.scoreTracker.getJudgedCount();
    s.totalCount = this.scoreTracker.getTotalCount();
    s.holdLoopActive = this.holdLoopActive;
    s.slideLoopActive = this.slideLoopActive;
    s.airHoldLoopActive = this.airHoldLoopActive;
    s.finished =
      this.scoreTracker.isSkillFailed() ||
      this.activeScanStart >= this.chart.judgeTicks.length ||
      s.judgedCount >= s.totalCount;
  }

  /** Returns a safe cloned snapshot of the current simulation state. */
  getSnapshot(): SimulationSnapshot {
    this.syncSnapshot();
    return {
      ...this.snapshotScratch,
      counts: { ...this.countsScratch },
    };
  }

  /** Exports a deterministic ReplayData recording of the current session. */
  exportReplay(): ReplayData {
    this.syncSnapshot();
    return {
      version: 1,
      chartId: this.chartId,
      options: { ...this.options },
      inputs: this.recordedInputs.map((ev) => ({
        frame: ev.frame,
        touch: { lanesMask: ev.touch.lanesMask, pressMask: ev.touch.pressMask },
        air: { irMask: ev.air.irMask, height: ev.air.height },
      })),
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

  for (let idx = 0; idx < inputs.length; idx++) {
    cur = inputs[idx].frame;
    engine.step(cur);
  }

  while (cur < finalFrame) {
    cur += 1.0;
    engine.step(cur);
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
    c.mis === exp.mis;

  const valid = scoreOk && comboOk && countsOk;
  let mismatchReason: string | undefined;
  if (!valid) {
    const parts: string[] = [];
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
