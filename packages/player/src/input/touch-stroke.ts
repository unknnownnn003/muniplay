export type TouchJudgementScheme = 'stroke' | 'classic';

export interface TouchJudgementOptions {
  readonly scheme: TouchJudgementScheme;
  readonly coverageMm?: number;
  readonly minTravelMm: number;
  readonly cssPxPerMm?: number;
}

export const DEFAULT_TOUCH_JUDGEMENT: TouchJudgementOptions = Object.freeze({ scheme: 'stroke', minTravelMm: 3 });

export const DEFAULT_TOUCH_STROKE = DEFAULT_TOUCH_JUDGEMENT.scheme === 'stroke';
export type TouchStrokeConfig = boolean | Pick<TouchStrokeOptions, 'cssPxPerMm' | 'coverageMm' | 'minTravelMm'>;

export interface TouchStrokeOptions {
  /** CSS pixels per physical millimetre, measured on the device if available. */
  cssPxPerMm?: number;
  /** Physical millimetres of ground coverage on each side of the touch. */
  coverageMm?: number;
  coverageHeads?: boolean;
  coverageKeep?: boolean;
  coverageSnap?: boolean;
  coverageChord?: boolean;
  minTravelMm?: number;
  directionRatio?: number;
  tailMs?: number;
  onset?: 'recognition' | 'start';
  reversals?: boolean;
  projection?: 'visible' | 'fixed' | 'visible-first' | 'fixed-first' | 'both-on-tie' | 'both-near';
  projectionTieMs?: number;
  legacyProjectionPriority?: boolean;
  recoverKeep?: boolean;
  autoKeep?: boolean;
  groundGuard?: boolean;
  useReleasePosition?: boolean;
  boundTail?: boolean;
}

export function touchStrokeParameters(options: TouchStrokeOptions, screen?: Screen) {
  const width = screen?.width ?? 0;
  const height = screen?.height ?? 0;
  const diagonal = Math.hypot(width, height);
  const phone = Math.min(width, height) <= 600;
  const estimatedScale = diagonal > 0
    ? diagonal / (phone ? 165.1 : 279.4)
    : 5.5;
  const scale = positive(options.cssPxPerMm, estimatedScale);
  const coverageMm = options.coverageMm === 0 ? 0 : positive(options.coverageMm, phone ? 2 : 0.5);
  return {
    coveragePx: Math.min(8, coverageMm) * scale,
    coverageMm: Math.min(8, coverageMm),
    travel: positive(options.minTravelMm, DEFAULT_TOUCH_JUDGEMENT.minTravelMm) * scale,
    windowMs: 90,
    directionRatio: positive(options.directionRatio, 1),
    rearmMs: 45,
    groundTravel: 2.4 * scale,
    autoKeep: options.autoKeep !== false,
    groundGuard: options.groundGuard !== false,
    useReleasePosition: options.useReleasePosition !== false,
    tailMs: options.tailMs === 0 ? 0 : positive(options.tailMs, 33),
    onset: options.onset ?? 'recognition',
    reversals: options.reversals !== false,
    projection: options.projection ?? 'both-near',
    projectionTieMs: options.projectionTieMs === 0 ? 0 : positive(options.projectionTieMs, 3),
    legacyProjectionPriority: options.legacyProjectionPriority === true,
    recoverKeep: options.recoverKeep !== false,
    boundTail: options.boundTail !== false,
    coverageHeads: options.coverageHeads !== false,
    coverageKeep: options.coverageKeep !== false,
    coverageSnap: options.coverageSnap !== false,
    coverageChord: options.coverageChord !== false,
    minStep: 0.25 * scale,
    minSpeed: 0.03 * scale,
    arcSlop: 0.6 * scale,
  };
}

type StrokeParameters = ReturnType<typeof touchStrokeParameters>;

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback;
}

const SAMPLE_COUNT = 64;
const SAMPLE_MASK = SAMPLE_COUNT - 1;

/** Per-contact screen-relative motion history, indexed by acquisition time. */
export class TouchStrokeMotion {
  private readonly samples = new Float64Array(SAMPLE_COUNT * 3);
  private next = 0;
  private count = 0;
  private quietSince = 0;
  private direction = 0;
  private extremeX = 0;
  private extremeY = 0;
  strokeFrom = 0;
  startedMs = 0;
  locked = false;
  groundX = 0;
  groundY = 0;

  start(x: number, y: number, time: number): void {
    this.startedMs = time;
    this.restartMotion(x, y, time);
  }

  private restartMotion(x: number, y: number, time: number): void {
    this.next = this.count = 0;
    this.locked = false;
    this.direction = 0;
    this.groundX = x;
    this.groundY = y;
    this.add(x, y, time);
  }

  move(x: number, y: number, time: number, settings: StrokeParameters): boolean {
    const previous = ((this.next - 1) & SAMPLE_MASK) * 3;
    const samples = this.samples;
    if (time < samples[previous + 2]) return false;
    if (this.locked) {
      const dx = Math.abs(x - this.extremeX);
      if (dx >= settings.groundTravel && dx >= 1.35 * Math.abs(y - this.extremeY)) {
        // The vertical leg has ended. Give the lateral leg to the ground tracker.
        this.restartMotion(this.extremeX, this.extremeY, this.quietSince);
        this.add(x, y, time);
        return false;
      }
    }
    if (this.locked && time - this.quietSince >= settings.rearmMs) {
      this.restartMotion(samples[previous], samples[previous + 1], samples[previous + 2]);
    }
    let moved = false;
    if (this.locked) {
      const advance = (y - this.extremeY) * this.direction;
      const lateral = Math.abs(x - this.extremeX) * settings.directionRatio;
      const speedLimit = settings.minSpeed * (time - this.quietSince) + 1e-7;
      if (advance >= Math.max(settings.minStep, lateral, speedLimit)) {
        moved = true;
      } else if (settings.reversals && -advance >= Math.max(settings.travel, lateral, speedLimit)) {
        this.direction = -this.direction;
        moved = true;
      }
      if (moved) this.strokeFrom = this.quietSince;
    } else {
      for (let i = 1; i <= this.count; i++) {
        const at = ((this.next - i) & SAMPLE_MASK) * 3;
        const age = time - samples[at + 2];
        if (i > 1 && age > settings.windowMs) break;
        const dy = y - samples[at + 1];
        const observedMs = i === 1 ? Math.min(age, 1000 / 60) : age;
        const lastDy = y - samples[previous + 1];
        const curvesVertically = i > 1 && Math.sign(lastDy) === Math.sign(dy) &&
          Math.abs(lastDy) + 1e-7 >= Math.max(settings.minStep, Math.abs(x - samples[previous]) * settings.directionRatio);
        const xTravel = Math.abs(x - samples[at]) - (curvesVertically ? settings.arcSlop : 0);
        if (Math.abs(dy) < Math.max(settings.travel, xTravel * settings.directionRatio,
          observedMs * settings.minSpeed + 1e-7)) continue;
        this.direction = Math.sign(dy);
        this.strokeFrom = settings.onset === 'start' ? Math.max(time - settings.windowMs, samples[at + 2]) : time;
        this.locked = moved = true;
        break;
      }
    }
    if (moved) {
      this.extremeX = x;
      this.extremeY = y;
      this.quietSince = time;
    }
    this.add(x, y, time);
    return moved;
  }

  private add(x: number, y: number, time: number): void {
    const at = this.next * 3;
    this.samples[at] = x;
    this.samples[at + 1] = y;
    this.samples[at + 2] = time;
    this.next = (this.next + 1) & SAMPLE_MASK;
    this.count = Math.min(SAMPLE_COUNT, this.count + 1);
  }
}
