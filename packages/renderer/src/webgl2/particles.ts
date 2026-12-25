import type { ExTapDirection } from '@muniplay/core';

export const MAX_PARTICLES = 4096;
export const EXTAP_BURST_COUNT = 20;

/**
 * Packed per-instance particle layout (11 floats = 44 bytes):
 * [x, y, z, size, r, g, b, alpha, stretch, dirX, dirY]
 */
export const PARTICLE_INSTANCE_FLOATS = 11;

/**
 * Zero-GC 4,096-slot pre-allocated SoA particle system supporting all 8 ExTap
 * directional burst signatures (`UP`, `DW`, `CE`, `RC`, `LC`, `RS`, `LS`, `BS`)
 * plus standard Tap / Flick / Air hit sparks.
 */
export class ParticlePool {
  public readonly capacity = MAX_PARTICLES;
  public readonly instanceData = new Float32Array(MAX_PARTICLES * PARTICLE_INSTANCE_FLOATS);
  public activeCount = 0;

  private readonly px = new Float32Array(MAX_PARTICLES);
  private readonly py = new Float32Array(MAX_PARTICLES);
  private readonly pz = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly vz = new Float32Array(MAX_PARTICLES);
  private readonly age = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly peakAlpha = new Float32Array(MAX_PARTICLES);
  private readonly cr = new Float32Array(MAX_PARTICLES);
  private readonly cg = new Float32Array(MAX_PARTICLES);
  private readonly cb = new Float32Array(MAX_PARTICLES);
  private readonly gravity = new Float32Array(MAX_PARTICLES);

  private writeCursor = 0;
  private rngState = 0x9e3779b9;

  reset(): void {
    this.life.fill(0);
    this.activeCount = 0;
    this.writeCursor = 0;
  }

  private nextRand(): number {
    // Fast deterministic xorshift32 (zero GC)
    let x = this.rngState | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x;
    return ((x >>> 0) & 0xffffff) / 0x1000000;
  }

  private spawnOne(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    lifeSec: number,
    size: number,
    r: number,
    g: number,
    b: number,
    gravity = -38.0,
    peakAlpha = 0.42,
  ): void {
    const idx = this.writeCursor;
    this.writeCursor = (this.writeCursor + 1) & (MAX_PARTICLES - 1);
    this.px[idx] = x;
    this.py[idx] = y;
    this.pz[idx] = z;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.vz[idx] = vz;
    this.age[idx] = 0;
    this.life[idx] = lifeSec;
    this.size[idx] = size;
    this.peakAlpha[idx] = peakAlpha;
    this.cr[idx] = r;
    this.cg[idx] = g;
    this.cb[idx] = b;
    this.gravity[idx] = gravity;
  }

  /**
   * Emits a standard crisp hit burst for Tap / Flick / Air / Hold ticks.
   */
  emitHitBurst(
    x: number,
    y: number,
    z: number,
    widthWorld: number,
    r: number,
    g: number,
    b: number,
    count = 8,
    peakAlpha = 0.42,
    sizeScale = 1.0,
    lifeScale = 1.0,
  ): number {
    const halfW = widthWorld * 0.45;
    for (let i = 0; i < count; i++) {
      const ang = this.nextRand() * Math.PI * 2.0;
      const spd = 12.0 + this.nextRand() * 22.0;
      const ox = (this.nextRand() * 2.0 - 1.0) * halfW;
      this.spawnOne(
        x + ox,
        y + 0.45,
        z,
        Math.cos(ang) * spd * 0.78,
        13.0 + this.nextRand() * 20.0,
        Math.sin(ang) * spd * 0.4,
        (0.18 + this.nextRand() * 0.1) * lifeScale,
        (0.48 + this.nextRand() * 0.44) * sizeScale,
        r,
        g,
        b,
        -52.0,
        peakAlpha,
      );
    }
    return count;
  }

  /**
   * Emits a directional ExTap burst matching all 8 SDHD ExTap directions:
   * - `UP`: towering golden upward fountain
   * - `DW`: downward ground-skimming radiant shockwave
   * - `CE`: symmetric central starburst
   * - `RC`: sweeping rightward arc
   * - `LC`: sweeping leftward arc
   * - `RS`: fast rightward horizontal slash
   * - `LS`: fast leftward horizontal slash
   * - `BS`: dual opposing bilateral slash burst
   */
  emitExTapBurst(
    x: number,
    y: number,
    z: number,
    widthWorld: number,
    dir: ExTapDirection = 'UP',
  ): number {
    const count = EXTAP_BURST_COUNT;
    const halfW = widthWorld * 0.48;

    for (let i = 0; i < count; i++) {
      const u = this.nextRand();
      const v = this.nextRand();
      const ox = (u * 2.0 - 1.0) * halfW;
      let vx = 0;
      let vy = 0;
      let vz = (v - 0.5) * 12.0;
      let grav = -36.0;

      switch (dir) {
        case 'UP':
          vx = (u - 0.5) * 24.0;
          vy = 30.0 + v * 32.0;
          grav = -46.0;
          break;
        case 'DW':
          vx = (u - 0.5) * 48.0;
          vy = 3.5 + v * 9.0;
          vz = 8.0 + v * 22.0;
          grav = -24.0;
          break;
        case 'CE': {
          const theta = u * Math.PI * 2.0;
          const rad = 20.0 + v * 26.0;
          vx = Math.cos(theta) * rad;
          vy = Math.abs(Math.sin(theta)) * rad + 7.0;
          grav = -30.0;
          break;
        }
        case 'RC':
          vx = 24.0 + u * 40.0;
          vy = 18.0 + v * 28.0;
          grav = -44.0;
          break;
        case 'LC':
          vx = -(24.0 + u * 40.0);
          vy = 18.0 + v * 28.0;
          grav = -44.0;
          break;
        case 'RS':
          vx = 42.0 + u * 46.0;
          vy = 4.0 + v * 12.0;
          grav = -14.0;
          break;
        case 'LS':
          vx = -(42.0 + u * 46.0);
          vy = 4.0 + v * 12.0;
          grav = -14.0;
          break;
        case 'BS': {
          const side = (i & 1) === 0 ? 1.0 : -1.0;
          vx = side * (36.0 + u * 42.0);
          vy = 8.0 + v * 16.0;
          grav = -18.0;
          break;
        }
      }

      // Luminous gold / warm-amber sculptural palette
      const warm = 0.72 + v * 0.28;
      this.spawnOne(
        x + ox,
        y + 0.7,
        z,
        vx,
        vy,
        vz,
        0.24 + v * 0.14,
        0.64 + u * 0.62,
        1.0,
        0.80 * warm + 0.16,
        0.18 + 0.48 * (1.0 - warm),
        grav,
        0.56,
      );
    }
    return count;
  }

  /**
   * Advances simulation by `dtSec` and packs live particles tightly into `instanceData` with zero GC.
   */
  update(dtSec: number): number {
    const dt = dtSec > 0 ? (dtSec > 0.05 ? 0.05 : dtSec) : 0;
    const dst = this.instanceData;
    let live = 0;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const life = this.life[i];
      if (life <= 0) continue;

      const nextAge = this.age[i] + dt;
      if (nextAge >= life) {
        this.life[i] = 0;
        continue;
      }

      this.age[i] = nextAge;
      const vx = this.vx[i];
      const vy = this.vy[i] + this.gravity[i] * dt;
      this.vy[i] = vy;

      const nx = this.px[i] + vx * dt;
      let ny = this.py[i] + vy * dt;
      const nz = this.pz[i] + this.vz[i] * dt;
      if (ny < 0.08) {
        ny = 0.08;
        this.vy[i] = Math.abs(vy) * 0.25;
      }
      this.px[i] = nx;
      this.py[i] = ny;
      this.pz[i] = nz;

      const t = nextAge / life;
      const alpha = this.peakAlpha[i] * (1.0 - t) * (1.0 - t * 0.35);
      const sz = this.size[i] * (1.0 - t * 0.45);
      const spd2D = Math.hypot(vx, vy);
      const invSpd = spd2D > 1e-4 ? 1.0 / spd2D : 0;
      const dirX = spd2D > 1e-4 ? vx * invSpd : 0.0;
      const dirY = spd2D > 1e-4 ? vy * invSpd : 1.0;
      const speedNorm = Math.min(2.35, 1.0 + spd2D * 0.025);

      let off = live * PARTICLE_INSTANCE_FLOATS;
      dst[off++] = nx;
      dst[off++] = ny;
      dst[off++] = nz;
      dst[off++] = sz;
      dst[off++] = this.cr[i];
      dst[off++] = this.cg[i];
      dst[off++] = this.cb[i];
      dst[off++] = alpha;
      dst[off++] = speedNorm;
      dst[off++] = dirX;
      dst[off++] = dirY;
      live++;
    }

    // Smooth density attenuation under dense streams so bursts stay luminous, never whiteout
    if (live > 24) {
      const atten = 1.0 / (1.0 + live / 160.0);
      for (let i = 0; i < live; i++) {
        dst[i * PARTICLE_INSTANCE_FLOATS + 7] *= atten;
      }
    }

    this.activeCount = live;
    return live;
  }
}
