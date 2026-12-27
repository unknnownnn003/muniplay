import type { RenderQuality } from './renderer-bridge.js';

export type PlayerQuality = 'auto' | RenderQuality;

export function isPlayerQuality(value: unknown): value is PlayerQuality {
  return value === 'auto' || value === 'high' || value === 'medium' || value === 'low' || value === 'minimal';
}

export const QUALITY_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;
const OVER_BUDGET = 0.9;
const HEADROOM = 0.55;
const DOWNGRADE_MS = 600;
const UPGRADE_MS = 4500;
const COOLDOWN_MS = 2000;
const RETRY_UPGRADE_MS = 15000;
const MAX_RETRY_UPGRADE_MS = 240000;
/** A device that never reaches 60 Hz must not pass its own slow pace off as the display's. */
const SLOWEST_PERIOD_MS = 1000 / 60;
/** Restart cadence estimates across long gaps. */
const STALL_MS = 1000;
const SMOOTHING_MS = 150;

export class QualityController {
  private level = QUALITY_LEVELS.length - 1;
  private periodMs = SLOWEST_PERIOD_MS;
  private cadenceSum = 0;
  private cadenceCount = 0;
  private load = 0;
  private overloadMs = 0;
  private headroomMs = 0;
  private nextChangeMs = 0;
  private nextUpgradeMs = 0;
  private retryUpgradeMs = RETRY_UPGRADE_MS;

  constructor(public preference: PlayerQuality) {}

  get active(): RenderQuality {
    return this.preference === 'auto' ? QUALITY_LEVELS[this.level] : this.preference;
  }

  set(preference: PlayerQuality, initial: RenderQuality): void {
    this.level = QUALITY_LEVELS.indexOf(initial);
    this.preference = preference;
    this.clearLoad();
    this.nextChangeMs = this.nextUpgradeMs = 0;
    this.retryUpgradeMs = RETRY_UPGRADE_MS;
  }

  resetCadence(): void {
    this.periodMs = SLOWEST_PERIOD_MS;
    this.cadenceCount = this.cadenceSum = 0;
    this.clearLoad();
  }

  get refreshPeriodMs(): number {
    return this.periodMs;
  }

  sample(nowMs: number, intervalMs: number, cpuMs: number, gpuMs: number | null,
    ceiling = QUALITY_LEVELS.length - 1, floor = 0, divided = false): void {
    if (intervalMs < 1) return;
    if (intervalMs >= STALL_MS) {
      this.resetCadence();
      return;
    }
    // Follow the fastest sustained rAF cadence. An eight-frame window keeps
    // timestamp jitter and the first callback from setting an unrealizable budget.
    this.cadenceSum += intervalMs;
    if (++this.cadenceCount === 8) {
      this.periodMs = Math.min(this.periodMs, this.cadenceSum / this.cadenceCount);
      this.cadenceCount = this.cadenceSum = 0;
    }
    if (this.preference !== 'auto') return;
    const budgetMs = divided ? SLOWEST_PERIOD_MS : this.periodMs;
    const missed = intervalMs > budgetMs * 1.5;
    const work = Math.max(cpuMs, gpuMs ?? 0) / budgetMs;
    this.load += ((missed ? Math.max(1, work) : work) - this.load) * (1 - Math.exp(-intervalMs / SMOOTHING_MS));

    if (nowMs < this.nextChangeMs) return;
    this.overloadMs = this.load > OVER_BUDGET ? this.overloadMs + intervalMs : 0;
    // A lower presentation rate can hide missed deadlines at the next tier.
    const canUpgrade = this.level < ceiling && !(divided && this.active === 'low');
    this.headroomMs = canUpgrade && this.load < HEADROOM ? this.headroomMs + intervalMs : 0;
    if (this.level > floor && this.overloadMs >= DOWNGRADE_MS) {
      this.level--;
      this.nextUpgradeMs = nowMs + this.retryUpgradeMs;
      // Each failed try costs a stutter, so wait longer before the next one.
      this.retryUpgradeMs = Math.min(this.retryUpgradeMs * 2, MAX_RETRY_UPGRADE_MS);
    } else if (canUpgrade && nowMs >= this.nextUpgradeMs && this.headroomMs >= UPGRADE_MS) {
      this.level++;
    } else {
      return;
    }
    this.nextChangeMs = nowMs + COOLDOWN_MS;
    this.clearLoad();
  }

  private clearLoad(): void {
    this.load = this.overloadMs = this.headroomMs = 0;
  }
}

const HUD_COST_SAMPLES = 5;
const HUD_ENTER_MS = 24;
const HUD_RECOVER_MS = 16;

export class HudCadence {
  private readonly costs = new Float64Array(HUD_COST_SAMPLES);
  private readonly sorted = new Float64Array(HUD_COST_SAMPLES);
  private count = 0;
  private cursor = 0;
  intervalMs = 0;

  sample(costMs: number): void {
    this.costs[this.cursor] = costMs;
    this.cursor = (this.cursor + 1) % HUD_COST_SAMPLES;
    this.count = Math.min(HUD_COST_SAMPLES, this.count + 1);
    if (this.count < 3) return;

    for (let i = 0; i < this.count; i++) {
      const cost = this.costs[i];
      let j = i;
      while (j > 0 && this.sorted[j - 1] > cost) {
        this.sorted[j] = this.sorted[j - 1];
        j--;
      }
      this.sorted[j] = cost;
    }
    const median = (this.sorted[(this.count - 1) >> 1] + this.sorted[this.count >> 1]) / 2;
    if (median > (this.intervalMs ? HUD_RECOVER_MS : HUD_ENTER_MS)) {
      this.intervalMs = median * 4;
    } else {
      this.intervalMs = 0;
    }
  }
}

const FRAME_WINDOW = 120;

export class FrameIntervals {
  private readonly intervals = new Float64Array(FRAME_WINDOW);
  private readonly sorted = new Float64Array(FRAME_WINDOW);
  private count = 0;
  private cursor = 0;
  private sum = 0;

  reset(): void {
    this.intervals.fill(0);
    this.count = this.cursor = this.sum = 0;
  }

  add(ms: number): void {
    if (!Number.isFinite(ms) || ms < 1) return;
    if (ms >= STALL_MS) this.reset();
    this.sum += ms - this.intervals[this.cursor];
    this.intervals[this.cursor] = ms;
    this.cursor = (this.cursor + 1) % FRAME_WINDOW;
    if (this.count < FRAME_WINDOW) this.count++;
  }

  get hz(): number {
    return this.count ? this.count * 1000 / this.sum : 0;
  }

  get p95Ms(): number {
    if (!this.count) return 0;
    this.sorted.set(this.intervals);
    this.sorted.sort();
    return this.sorted[FRAME_WINDOW - this.count + Math.ceil(this.count * 0.95) - 1];
  }

  longRatio(periodMs: number): number {
    if (!this.count) return 0;
    let long = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.intervals[i] > periodMs * 1.5) long++;
    }
    return long / this.count;
  }
}
