import type { ChartData, SimulationSnapshot } from '@muniplay/core';
import type { MuniPlayer } from '@muniplay/player';

const PREFIX = 'muniplay.studio.best.v1.';

export function localChartKey(text: string, format: string, difficulty: number): string {
  // FNV-1a over the UTF-8 chart, independent of the name chosen for the local file.
  let id = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    id = BigInt.asUintN(64, (id ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `local.${format}.${difficulty}.${id.toString(16)}`;
}

function validScore(score: number): boolean {
  return Number.isInteger(score) && score >= 0 && score <= 1_010_000;
}

function read(key: string): number {
  try {
    const value = Number(window.localStorage.getItem(PREFIX + key));
    return validScore(value) ? value : 0;
  } catch {
    return 0;
  }
}

/** One record per chart. A practice action disqualifies the whole run, including after resume. */
export class BestScores {
  private key = '';
  private run: 'ready' | 'manual' | 'practice' = 'ready';
  private record = 0;

  constructor(private readonly player: MuniPlayer) {
    player.on('load', () => {
      this.key = '';
      this.record = 0;
      this.run = 'ready';
      player.setBestScore(0);
    });
    player.on('stop', () => { this.run = 'ready'; });
    player.on('seek', () => { this.run = 'practice'; });
    player.on('practice', () => { this.run = 'practice'; });
    player.on('modechange', () => {
      if (player.getState() === 'playing' || player.getState() === 'paused') this.run = 'practice';
    });
    player.on('play', () => {
      const audio = player.getAudioEngine();
      if (player.getMode() !== 'play' || audio.getPlaybackRate() !== 1 || audio.getLoopRange()) {
        this.run = 'practice';
      } else if (this.run === 'ready') {
        this.run = 'manual';
      }
    });
    player.on('ended', ({ snapshot }) => this.finish(snapshot));
  }

  get score(): number {
    return this.record;
  }

  select(chart: ChartData, key: string): void {
    if (chart !== this.player.getChart()) return;
    this.key = key;
    this.record = read(key);
    this.player.setBestScore(this.record);
  }

  private finish(s: SimulationSnapshot): void {
    const manual = this.run === 'manual';
    this.run = 'ready';
    if (!manual || !this.key || s.mode !== 'play' || !s.finished || s.trackSkipped || s.skillFailed ||
        s.totalCount <= 0 || s.judgedCount !== s.totalCount || !validScore(s.score)) return;
    const previous = Math.max(this.record, read(this.key));
    const next = Math.max(previous, s.score);
    if (next === this.record) return;
    this.record = next;
    this.player.setBestScore(next);
    if (next === previous) return;
    try {
      window.localStorage.setItem(PREFIX + this.key, String(this.record));
    } catch {
      // Storage may be blocked. Retain the record until this chart is unloaded.
    }
  }
}
