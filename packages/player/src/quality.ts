import type { RenderQuality } from './renderer-bridge.js';

export type PlayerQuality = 'auto' | RenderQuality;

export function isPlayerQuality(value: unknown): value is PlayerQuality {
  return value === 'auto' || value === 'high' || value === 'medium' || value === 'low';
}

const LEVELS: readonly RenderQuality[] = ['low', 'medium', 'high'];
const OVER_BUDGET = 0.9;
const HEADROOM = 0.55;
const DOWNGRADE_MS = 600;
const UPGRADE_MS = 4500;
const COOLDOWN_MS = 2000;
const RETRY_UPGRADE_MS = 15000;
/** A device that never reaches 60 Hz must not pass its own slow pace off as the display's. */
const SLOWEST_PERIOD_MS = 1000 / 60;
/** Longer gaps are a suspended page, not a slow frame. */
const STALL_MS = 1000;
const SMOOTHING_MS = 150;

export class QualityController {
  private level = 2;
  private periodMs = SLOWEST_PERIOD_MS;
  private cadenceSum = 0;
  private cadenceCount = 0;
  private load = 0;
  private overloadMs = 0;
  private headroomMs = 0;
  private nextChangeMs = 0;
  private nextUpgradeMs = 0;

  constructor(public preference: PlayerQuality) {}

  get active(): RenderQuality {
    return this.preference === 'auto' ? LEVELS[this.level] : this.preference;
  }

  set(preference: PlayerQuality, initial: RenderQuality): void {
    this.level = LEVELS.indexOf(initial);
    this.preference = preference;
    this.resetCadence();
    this.nextChangeMs = this.nextUpgradeMs = 0;
  }

  resetCadence(): void {
    this.periodMs = SLOWEST_PERIOD_MS;
    this.cadenceCount = this.cadenceSum = 0;
    this.clearLoad();
  }

  sample(nowMs: number, intervalMs: number, cpuMs: number, gpuMs: number | null, ceiling = 2): void {
    if (this.preference !== 'auto' || intervalMs < 1) return;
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
    const missed = intervalMs > this.periodMs * 1.5;
    const work = Math.max(cpuMs, gpuMs ?? 0) / this.periodMs;
    this.load += ((missed ? Math.max(1, work) : work) - this.load) * (1 - Math.exp(-intervalMs / SMOOTHING_MS));

    if (nowMs < this.nextChangeMs) return;
    this.overloadMs = this.load > OVER_BUDGET ? this.overloadMs + intervalMs : 0;
    this.headroomMs = this.load < HEADROOM ? this.headroomMs + intervalMs : 0;
    if (this.level > 0 && this.overloadMs >= DOWNGRADE_MS) {
      this.level--;
      this.nextUpgradeMs = nowMs + RETRY_UPGRADE_MS;
    } else if (this.level < ceiling && nowMs >= this.nextUpgradeMs && this.headroomMs >= UPGRADE_MS) {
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
