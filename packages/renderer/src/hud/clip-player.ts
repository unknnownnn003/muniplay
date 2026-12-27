import type { HudClipAtlas } from './clip-atlas.js';
import type { HudClipData, HudClipNode, HudClipSheet } from '../types.js';
import { createSurface } from './bitmap-font.js';

type Canvas2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const DEG = Math.PI / 180;
const STRIDE = 8;

const enum Track {
  X,
  Y,
  Rotation,
  ScaleX,
  ScaleY,
  Alpha,
  Display,
  Width,
  Crop,
  Mask,
  Height,
  Count,
}
const TRACK_NAMES: readonly string[] = ['x', 'y', 'r', 'sx', 'sy', 'a', 'd', 'w', 'c', 'm', 'h'];

/** Values that the layouts leave to the game. */
export interface HudClipParams {
  difficulty: number;
  track: number;
  norm: number;
  paintRole?: (ctx: Canvas2DContext, role: string, node: HudClipNode) => void;
}

/** Draws the avatar with its origin at the current transform. */
export type HudClipAvatarPainter = (ctx: Canvas2DContext) => void;

interface CompiledNode {
  readonly data: HudClipNode;
  readonly tracks: ReadonlyArray<Float64Array | null>;
  readonly base: Float64Array;
  readonly periods: Float64Array | null;
  readonly glows: ReadonlyArray<{ readonly sprite: number; readonly keys: Float64Array }>;
}

/**
 * Samples a Surfride track of flattened `[frame, value, interpolation, in, out]` keys.
 * Interpolation 0 holds, 1 is linear, 2 is a cubic Hermite with per-frame tangents.
 */
export function sampleClipTrack(keys: Float64Array | number[], frame: number, offset = 0): number {
  const last = keys.length - 5;
  if (frame <= keys[offset]) return keys[offset + 1];
  if (frame >= keys[last]) return keys[last + 1];
  let i = offset;
  while (keys[i + 5] <= frame) i += 5;
  const a = keys[i + 1];
  const mode = keys[i + 2];
  if (mode === 0) return a;
  const b = keys[i + 6];
  const span = keys[i + 5] - keys[i];
  const t = (frame - keys[i]) / span;
  if (mode === 1) return a + (b - a) * t;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a +
    (t3 - 2 * t2 + t) * keys[i + 4] * span +
    (3 * t2 - 2 * t3) * b +
    (t3 - t2) * keys[i + 8] * span
  );
}

/** One baked Surfride animation. Drawing performs no heap allocation. */
export class HudClip {
  readonly length: number;
  private readonly nodes: readonly CompiledNode[];
  /** World matrix `[a, b, c, d, e, f]`, alpha (-1 marks a hidden branch) and rotation per node. */
  private readonly world: Float64Array;
  private readonly values = new Float64Array(Track.Count);

  constructor(
    data: HudClipData,
    private readonly rects: ReadonlyArray<readonly number[]>,
    private readonly image: CanvasImageSource | undefined,
    private readonly scratch: { surface: CanvasImageSource; ctx: Canvas2DContext } | null,
    private readonly atlas?: HudClipAtlas,
  ) {
    this.length = data.length;
    this.nodes = data.nodes.map((n) => {
      const base = new Float64Array(Track.Count);
      base.set([n.x, n.y, n.r ?? 0, n.sx, n.sy, n.a ?? 1, n.d ?? 1, n.w ?? 0, n.c ?? 0, 0, n.h ?? 0]);
      return {
        // Keep a single shape across text, groups, 3D planes and sprites. Reading pivots
        // from heterogeneous JSON objects boxes doubles on the hot draw path in V8.
        data: {
          p: n.p, x: n.x, y: n.y, sx: n.sx, sy: n.sy, basis: n.basis, ns: n.ns ?? 0, localAlpha: n.localAlpha,
          w: n.w ?? 0, h: n.h ?? 0, px: n.px ?? 0, py: n.py ?? 0, s: n.s ?? n.frames,
          frames: n.frames, source: n.source,
          role: n.role, add: n.add ?? 0, flip: n.flip ?? 0, mask: n.mask, maskSprite: n.maskSprite,
        },
        base,
        periods: n.periods ? Float64Array.from(TRACK_NAMES, name => n.periods![name] ?? 0) : null,
        tracks: TRACK_NAMES.map((name) => {
          const keys = n.k?.[name];
          return keys ? Float64Array.from(keys) : null;
        }),
        glows: (n.glow ?? []).map((g) => ({ sprite: g.s, keys: Float64Array.from(g.k) })),
      };
    });
    this.world = new Float64Array(this.nodes.length * STRIDE);
  }

  draw(
    ctx: Canvas2DContext,
    frame: number,
    params: HudClipParams,
    paintAvatar: HudClipAvatarPainter | null = null,
    outerAlpha = 1,
  ): void {
    const { world, values } = this;
    for (let i = 0; i < this.nodes.length; i++) {
      const { data, base, tracks, periods, glows } = this.nodes[i];
      const o = i * STRIDE;
      const p = data.p * STRIDE;
      for (let t = 0; t < Track.Count; t++) {
        const keys = tracks[t];
        const period = periods?.[t];
        let f = frame;
        if (keys && period) {
          const delta = frame - keys[0];
          f = keys[0] + delta - Math.floor(delta / period) * period;
        }
        values[t] = keys ? sampleClipTrack(keys, f) : base[t];
      }
      // DISPLAY hides a subtree. Zero colour alpha still permits a child
      // with independent colour to draw (0xabf604..0xabf634).
      const parentAlpha = p >= 0 ? world[p + 6] : 1;
      if (!values[Track.Display] || parentAlpha < 0) {
        world[o + 6] = -1;
        continue;
      }
      const alpha = Math.max(0, Math.min(1, values[Track.Alpha])) * (data.localAlpha ? 1 : parentAlpha);
      world[o + 6] = alpha;
      const inherited = p >= 0 ? world[p + 7] : 0;
      // 0xabeb49..0xabeb76 negates 2D RZ. Projected planes also use
      // downward-positive canvas axes, so F Rz(a) F = Rz(-a).
      const rotation = -values[Track.Rotation];
      const turn = inherited + rotation;
      world[o + 7] = turn;
      const angle = (data.ns ? turn : rotation) * DEG;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const axis = data.basis;
      const a = (axis ? axis[0] * cos + axis[2] * sin : cos) * values[Track.ScaleX];
      const b = (axis ? axis[1] * cos + axis[3] * sin : sin) * values[Track.ScaleX];
      const c = (axis ? axis[2] * cos - axis[0] * sin : -sin) * values[Track.ScaleY];
      const d = (axis ? axis[3] * cos - axis[1] * sin : cos) * values[Track.ScaleY];
      const x = values[Track.X];
      const y = values[Track.Y];
      if (p < 0) {
        world[o] = a;
        world[o + 1] = b;
        world[o + 2] = c;
        world[o + 3] = d;
        world[o + 4] = x;
        world[o + 5] = y;
      } else {
        const pa = world[p];
        const pb = world[p + 1];
        const pc = world[p + 2];
        const pd = world[p + 3];
        world[o] = data.ns ? a : pa * a + pc * b;
        world[o + 1] = data.ns ? b : pb * a + pd * b;
        world[o + 2] = data.ns ? c : pa * c + pc * d;
        world[o + 3] = data.ns ? d : pb * c + pd * d;
        world[o + 4] = pa * x + pc * y + world[p + 4];
        world[o + 5] = pb * x + pd * y + world[p + 5];
      }

      if (!(alpha > 0.002)) continue;
      const isAvatar = data.role === 'avatar';
      const dynamic = !data.s && !isAvatar && data.role;
      if (isAvatar ? !paintAvatar : !data.s && !(dynamic && params.paintRole)) continue;
      ctx.save();
      ctx.transform(world[o], world[o + 1], world[o + 2], world[o + 3], world[o + 4], world[o + 5]);
      ctx.globalAlpha = outerAlpha * alpha;
      if (isAvatar) {
        paintAvatar!(ctx);
      } else if (dynamic) {
        params.paintRole!(ctx, dynamic, data);
      } else {
        this.drawImage(ctx, data, params, frame);
        for (let g = 0; g < glows.length; g++) {
          const k = sampleClipTrack(glows[g].keys, frame);
          if (k <= 0) continue;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = outerAlpha * alpha * k;
          this.drawMaskedImage(ctx, data, glows[g].sprite, -data.px!, -data.py!, values[Track.Width], values[Track.Height]);
        }
      }
      ctx.restore();
    }
  }

  private spriteImage(id: number): CanvasImageSource {
    const atlas = this.atlas;
    return atlas ? atlas.pages[atlas.pageBySprite[id]] : this.image!;
  }

  private drawImage(
    ctx: Canvas2DContext,
    data: HudClipNode,
    params: HudClipParams,
    frame: number,
  ): void {
    const width = this.values[Track.Width];
    const crop = this.values[Track.Crop];
    const sprites = data.s!;
    let index = data.frames ? Math.floor(frame) : Math.round(crop);
    if (data.role === 'difficulty') index = params.difficulty;
    else if (data.role === 'track') index = params.track - 1;
    else if (data.role === 'norm') index = params.norm;
    const id = sprites[index < 0 ? 0 : index >= sprites.length ? sprites.length - 1 : index];
    const flip = data.flip ?? 0;
    const h = this.values[Track.Height];
    let x = -data.px!;
    const py = data.h ? data.py! * h / data.h : 0;
    let y = -py;
    if (flip) {
      ctx.scale(flip & 1 ? -1 : 1, flip & 2 ? -1 : 1);
      if (flip & 1) x = data.px! - width;
      if (flip & 2) y = py - h;
    }
    if (data.add) ctx.globalCompositeOperation = 'lighter';
    if (data.role === 'norm') {
      // Number casts are left-aligned and keep the digits' own size
      const r = this.rects[id];
      ctx.drawImage(this.spriteImage(id), r[0], r[1], r[2], r[3], x, -r[3] / 2, r[2], r[3]);
      return;
    }
    this.drawMaskedImage(ctx, data, id, x, y, width, h);
  }

  private drawMaskedImage(
    ctx: Canvas2DContext, data: HudClipNode, id: number,
    x: number, y: number, width: number, h: number,
  ): void {
    const r = this.rects[id];
    const image = this.spriteImage(id);
    if (!data.mask || !this.scratch) {
      if (r.length > 5) {
        // Packed results trim transparent edges without changing the cast box.
        const sx = width / r[7];
        const sy = h / r[8];
        ctx.drawImage(image, r[0], r[1], r[2], r[3],
          x + r[5] * sx, y + r[6] * sy, r[2] * sx, r[3] * sy);
      } else {
        ctx.drawImage(image, r[0], r[1], r[2], r[3], x, y, width, h);
      }
      return;
    }
    // Wipe: the mask window slides from its first crop to its second
    const s = this.scratch.ctx;
    const maskBlend = this.values[Track.Mask];
    const m = this.rects[data.maskSprite!];
    const from = data.mask[0];
    const to = data.mask[1];
    const l = from[0] + (to[0] - from[0]) * maskBlend;
    const t = from[1] + (to[1] - from[1]) * maskBlend;
    const w = from[2] + (to[2] - from[2]) * maskBlend - l;
    const mh = from[3] + (to[3] - from[3]) * maskBlend - t;
    // Legacy packs lack padding for negative mask UVs. Keep the sampled
    // rectangle within its own tile, even when an old animation seeks there.
    const left = Math.max(0, Math.min(m[2] - w, l));
    const top = Math.max(0, Math.min(m[3] - mh, t));
    const scratchW = Math.max(r[2], Math.ceil(w));
    const scratchH = Math.max(r[3], Math.ceil(mh));
    s.globalCompositeOperation = 'copy';
    s.drawImage(image, r[0], r[1], r[2], r[3], 0, 0, scratchW, scratchH);
    s.globalCompositeOperation = 'destination-in';
    s.drawImage(this.spriteImage(data.maskSprite!), m[0] + left, m[1] + top, Math.min(m[2], w), Math.min(m[3], mh),
      0, 0, scratchW, scratchH);
    ctx.drawImage(this.scratch.surface, 0, 0, scratchW, scratchH, x, y, width, h);
  }
}

export type HudClipName = 'startIn' | 'startOut' | 'allJustice' | 'fullCombo'
  | 'skipIn' | 'skipOut' | 'deathIn' | 'deathOut'
  | 'skillBack' | 'skillRings' | 'skillFront'
  | 'stockNormal' | 'stockSuccess'
  | 'gameSuccess' | 'gameFailed' | 'resultSuccess' | 'resultFailed';

/** Compiles the clips of a pack, or returns `null` when the pack predates them. */
export function createHudClips(
  sheet: HudClipSheet | undefined,
  image: CanvasImageSource | undefined,
  atlas?: HudClipAtlas,
): Partial<Record<HudClipName, HudClip>> | null {
  if (!sheet || (!image && !atlas)) return null;
  let maskW = 0;
  let maskH = 0;
  const clips = Object.entries(sheet.clips);
  for (const [, clip] of clips) {
    for (const n of clip.nodes) {
      if (!n.mask) continue;
      for (const [left, top, right, bottom] of n.mask) {
        maskW = Math.max(maskW, right - left);
        maskH = Math.max(maskH, bottom - top);
      }
      for (const i of [...(n.s ?? n.frames ?? []), ...(n.glow ?? []).map(g => g.s)]) {
        maskW = Math.max(maskW, sheet.sprites[i][2]);
        maskH = Math.max(maskH, sheet.sprites[i][3]);
      }
    }
  }
  const surface = maskW > 0 ? createSurface(maskW, maskH) : null;
  const ctx = (surface?.getContext('2d') ?? null) as Canvas2DContext | null;
  if (ctx) ctx.imageSmoothingQuality = 'high';
  const scratch = surface && ctx ? { surface: surface as CanvasImageSource, ctx } : null;
  const out: Partial<Record<HudClipName, HudClip>> = {};
  for (const [name, clip] of clips) {
    out[name as HudClipName] = new HudClip(clip, atlas?.rects ?? sheet.sprites, image, scratch, atlas);
  }
  return out;
}
