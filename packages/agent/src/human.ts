import { MS_PER_FRAME, sampleSlideLaneWidthInto } from '@muniplay/core';
import { START, type Action, type Environment, type Policy } from './headless.js';

export interface Profile {
  biasMs: number;
  sigmaMs: number;
  lapse: number;
  fatigue: number;
  reactionMs: number;
  speed: number; // lanes/s
  contactMs: number;
  width: number; // lanes
  peak: number;  // highest IR beam index
  liftMs: number;
  maxLateMs: number;
}

// Illustrative priors only. No human calibration or grade guarantee.
export const standard: Readonly<Profile> = Object.freeze({
  biasMs: 0, sigmaMs: 18, lapse: 0.01, fatigue: 0.25, reactionMs: 180,
  speed: 48, contactMs: 50, width: 1, peak: 3, liftMs: 100, maxLateMs: 80,
});

class Hand {
  free = 0;
  x: number;
  readonly position: Float64Array;
  readonly contact: Uint32Array;
  constructor(home: number, size: number) {
    this.position = new Float64Array(size);
    this.contact = new Uint32Array(size);
    this.x = home;
  }
  reset(home: number): void {
    this.x = home;
    this.free = 0;
    this.contact.fill(0);
  }
  travel(until: number, dest: number, speed: number): void {
    for (let k = this.free; k < until; k++) {
      this.position[k] = this.x;
      this.x += Math.max(-speed, Math.min(speed, dest - this.x));
    }
    this.free = until;
  }
}

function footprint(x: number, width: number): number {
  const start = Math.min(16 - width, Math.max(0, Math.round(x - width / 2)));
  let g = 0;
  for (let i = start; i < start + width; i++) g |= 2 << (2 * i);
  return g >>> 0;
}

/** Offline, privileged chart planner. Two ground contacts and one aggregate AIR signal. */
export class Human implements Policy {
  private state = 0;
  private readonly p: Profile;
  private left!: Hand;
  private right!: Hand;
  private beams = new Uint8Array(0);
  private readonly slide = { lane: 0, width: 1 };

  constructor(profile: Partial<Profile> = {}) {
    const p = this.p = { ...standard, ...profile };
    for (const [k, v] of Object.entries(p)) {
      if (!Object.hasOwn(standard, k) || !Number.isFinite(v) || (k !== 'biasMs' && v < 0)) {
        throw new RangeError(k);
      }
    }
    if (p.lapse > 1 || p.speed <= 0 || p.liftMs <= 0 || p.contactMs <= 0 ||
        !Number.isInteger(p.width) || p.width < 1 || p.width > 16 ||
        !Number.isInteger(p.peak) || p.peak > 5) throw new RangeError('invalid profile');
  }

  // Mulberry32 with all 2^32 seeds, including zero. Avoid transcendental functions.
  private uniform(): number {
    let t = this.state = (this.state + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private noise(): number {
    let z = -6;
    for (let i = 0; i < 12; i++) z += this.uniform();
    return z;
  }

  reset(env: Environment): void {
    this.state = env.seed;
    const size = env.length;
    if (this.beams.length !== size) {
      this.left = new Hand(4, size);
      this.right = new Hand(12, size);
      this.beams = new Uint8Array(size);
    }
    this.left.reset(4);
    this.right.reset(12);
    this.beams.fill(0);
    const p = this.p;
    const dt = MS_PER_FRAME / env.subdivisions;
    const speed = p.speed * dt / 1000;
    const contact = Math.max(1, Math.round(p.contactMs / dt));
    const lift = Math.max(1, Math.round(p.liftMs / dt));
    const origin = -START * env.subdivisions;
    const chart = env.chart;

    for (const t of chart.judgeTicks) {
      const c = t.category;
      if (c === 'MINE' || c === 'SLIDE_TICK' || c === 'HOLD_TICK' ||
          c === 'AIR_HOLD_TICK' || c === 'AIR_SLIDE_TICK') continue;
      const load = 1 + p.fatigue * t.msec / Math.max(1, chart.finalMsec);
      if (this.uniform() < p.lapse * load) continue;
      const target = origin + (t.frame - env.options.offsetB) * env.subdivisions;
      const ready = Math.max(0, Math.ceil(target - env.lookaheadMs / dt)) + Math.ceil(p.reactionMs / dt);
      const wanted = Math.round(target + (p.biasMs + this.noise() * p.sigmaMs * load) / dt);
      const deadline = target + p.maxLateMs / dt;
      const n = chart.notes[t.noteId];
      if (c === 'AIR' || c === 'AIR_ACTION' || c === 'AIR_CRUSH_TICK') {
        const down = t.airDirection?.startsWith('AD') || c === 'AIR_ACTION';
        const start = Math.max(ready, wanted - (down ? lift : 0));
        if (start + (down ? lift : 0) > deadline) continue;
        const sustain = c === 'AIR' && n.airEndMsec !== undefined
          ? Math.max(0, Math.round((n.airEndMsec - t.msec) / dt) - lift) : 0;
        for (let j = 0; j < 2 * lift + sustain && start + j < size; j++) {
          const fraction = Math.min(j + 1, 2 * lift + sustain - j, lift) / lift;
          const bit = 1 << Math.round(p.peak * fraction);
          // An action interrupts a sustained beam. Other overlapping lifts are ORed.
          if (c === 'AIR_ACTION') this.beams[start + j] = bit;
          else this.beams[start + j] |= bit;
        }
        continue;
      }
      const x = t.lane + t.width / 2;
      const l = this.left;
      const r = this.right;
      const lReady = Math.max(ready, l.free) + Math.ceil(Math.abs(x - l.x) / speed);
      const rReady = Math.max(ready, r.free) + Math.ceil(Math.abs(x - r.x) / speed);
      const h = lReady < rReady || (lReady === rReady && x <= 8) ? l : r;
      const start = Math.max(wanted, Math.min(lReady, rReady));
      if (start > deadline || start >= size) continue;
      h.travel(Math.max(ready, h.free), h.x, speed);
      h.travel(start, x, speed);
      const long = c === 'HOLD_HEAD' || c === 'SLIDE_HEAD';
      const stop = Math.min(size, Math.max(start + contact,
        long ? Math.ceil(target + (n.endMsec - t.msec) / dt) + 1 : 0));
      for (let k = start; k < stop; k++) {
        let dest = x;
        if (c === 'SLIDE_HEAD' && n.slideNodes?.length) {
          sampleSlideLaneWidthInto(n.slideNodes, t.msec + (k - target) * dt, this.slide);
          dest = this.slide.lane + this.slide.width / 2;
        } else if (c === 'FLICK') {
          dest = n.flickDirection === 'L' || (!n.flickDirection && x > 8) ? 0 : 16;
        }
        if (k > start) h.x += Math.max(-speed, Math.min(speed, dest - h.x));
        h.position[k] = h.x;
        h.contact[k] = footprint(h.x, p.width);
      }
      h.free = stop;
      if (stop < size) h.travel(stop + 1, h.x, speed); // release sample
    }
    this.left.travel(size, this.left.x, speed);
    this.right.travel(size, this.right.x, speed);
  }

  hand(side: 'left' | 'right', index: number): number {
    return this[side].position[index];
  }

  act(env: Environment, out: Action): void {
    const k = env.index;
    out.ground = (this.left.contact[k] | this.right.contact[k]) >>> 0;
    out.air = this.beams[k];
  }
}
