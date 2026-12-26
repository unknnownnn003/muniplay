import {
  MS_PER_FRAME, SimulationEngine,
  type ChartData, type FrameInputEvent, type JudgeTick, type PlayOptions,
  type ReplayData, type StepResult,
} from '@muniplay/core';

export const VERSION = 1;
export const START = -120;

export interface Action {
  ground: number; // unsigned, bit 2*lane + row
  air: number;    // bits 0..5
}

export interface Policy {
  reset(env: Environment): void;
  act(env: Environment, out: Action): void;
}

export interface Config {
  playOptions?: Partial<PlayOptions>;
  lookaheadMs?: number;
  record?: boolean;
}

export function uint(value: number, max = 0xffffffff): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError('invalid unsigned integer');
  return value;
}

// Same convention as InputHub. Keep player and its DOM dependencies out of Node.
export function lanes(ground: number): number {
  let mask = 0;
  for (let i = 0; i < 16; i++) if ((ground >>> (2 * i)) & 3) mask |= 1 << i;
  return mask;
}

/** All views are borrowed. Copy events before the next step. Treat chart as immutable. */
export class Environment {
  private readonly engine: SimulationEngine;
  readonly chart: ChartData;
  readonly options: Readonly<PlayOptions>;
  readonly subdivisions: number;
  readonly length: number;
  readonly lookaheadMs: number;
  private readonly log?: Uint32Array;
  private readonly airLog?: Uint8Array;
  private readonly input: FrameInputEvent = {
    frame: START, touch: { lanesMask: 0, pressMask: 0 }, air: { irMask: 0 },
  };
  private readonly scratch: Action = { ground: 0, air: 0 };
  private cursor = 0;
  private first = 0;
  private limit = 0;
  private previous: StepResult | null = null;
  private currentSeed = 0;
  private lastGround = 0;

  constructor(chart: ChartData, config: Config = {}) {
    this.engine = new SimulationEngine(chart, {
      mode: 'play', recordReplay: false, playOptions: config.playOptions,
    });
    this.chart = this.engine.getChart();
    this.options = this.engine.getOptions();
    this.lookaheadMs = config.lookaheadMs ?? 1000;
    if (!Number.isFinite(this.lookaheadMs) || this.lookaheadMs < 0) throw new RangeError('lookaheadMs');
    this.subdivisions = this.options.inputRateHz / 60;
    let end = this.chart.finalMsec / MS_PER_FRAME;
    let prev = -Infinity;
    for (const t of this.chart.judgeTicks) {
      if (!Number.isFinite(t.frame) || t.frame < prev) throw new Error('expected chronological ticks');
      prev = t.frame;
      end = Math.max(end, t.frame);
    }
    // Include trailing non-counting ticks and the same expiry margin as verifyReplay.
    this.length = uint((Math.ceil(end) + 45 - START) * this.subdivisions) + 1;
    if (config.record) {
      this.log = new Uint32Array(this.length);
      this.airLog = new Uint8Array(this.length);
    }
    this.window();
  }

  get seed(): number { return this.currentSeed; }
  get index(): number { return this.cursor; }
  get done(): boolean { return this.cursor === this.length; }
  get frame(): number { return START + this.cursor / this.subdivisions; }
  get ground(): number { return this.lastGround; }
  get air(): number { return this.input.air.irMask!; }
  get lastInput(): Readonly<FrameInputEvent> | null { return this.cursor ? this.input : null; }
  get feedback(): StepResult | null { return this.previous; }
  get count(): number { return this.limit - this.first; }

  tick(i: number): Readonly<JudgeTick> {
    if (!Number.isInteger(i) || i < 0 || i >= this.count) throw new RangeError('outside window');
    return this.chart.judgeTicks[this.first + i];
  }

  private window(): void {
    const ticks = this.chart.judgeTicks;
    const frame = this.frame;
    while (this.first < ticks.length && ticks[this.first].frame < frame) this.first++;
    if (this.done) this.first = ticks.length;
    this.limit = Math.max(this.limit, this.first);
    const end = frame + this.lookaheadMs / MS_PER_FRAME;
    while (this.limit < ticks.length && ticks[this.limit].frame <= end) this.limit++;
  }

  reset(seed = this.seed, policy?: Policy): this {
    this.currentSeed = uint(seed);
    this.engine.reset();
    this.first = this.limit = this.cursor = this.lastGround = 0;
    this.input.touch.lanesMask = this.input.touch.pressMask = this.input.air.irMask = 0;
    this.previous = null;
    this.window();
    policy?.reset(this);
    return this;
  }

  step(action: Action): StepResult {
    if (this.done) throw new RangeError('episode complete');
    const g = uint(action.ground);
    const a = uint(action.air, 63);
    const input = this.input;
    input.frame = this.frame;
    const mask = lanes(g);
    input.touch.pressMask = mask & ~input.touch.lanesMask;
    input.touch.lanesMask = mask;
    input.air.irMask = a;
    this.lastGround = g;
    if (this.log) {
      this.log[this.cursor] = g;
      this.airLog![this.cursor] = a;
    }
    this.previous = this.engine.step(input.frame, input);
    this.cursor++;
    this.window();
    return this.previous;
  }

  /** Drive by external song clock. Rendering may skip frames, simulation never does. */
  advance(policy: Policy, through = Infinity, onStep?: (env: Environment) => void): void {
    while (!this.done && this.frame <= through) {
      policy.act(this, this.scratch);
      this.step(this.scratch);
      onStep?.(this);
    }
  }

  /** Cold path. Core replay v1 retains lanes, not the original two rows. */
  exportReplay(): ReplayData {
    if (!this.log || !this.done) throw new Error('requires record and a complete episode');
    const replay = this.engine.exportReplay();
    let prev = 0;
    for (let i = 0; i < this.length; i++) {
      const mask = lanes(this.log[i]);
      replay.inputs.push({
        frame: START + i / this.subdivisions,
        touch: { lanesMask: mask, pressMask: mask & ~prev },
        air: { irMask: this.airLog![i] },
      });
      prev = mask;
    }
    return replay;
  }
}
