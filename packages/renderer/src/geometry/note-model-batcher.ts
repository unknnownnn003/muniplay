import type { NoteAirColor, NoteModelPartData, NotesAtlasMetadata } from '../types.js';

/** x, y, z, u, v, alpha per vertex of a decoded model part. */
const MODEL_VERTEX_FLOATS = 6;
/** x, y, z, u, v, rect (u0, v0, u1, v1), alpha, mode, colour (0xBBGGRR), layer u, v per batched vertex. */
export const NOTE_MODEL_VERTEX_FLOATS = 14;
const WHITE = 0xffffff;

const MODE_ALPHA = 0;
const MODE_ADDITIVE = 1;
const MODE_MULTIPLY = 2;
/** Added to the mode when the texture coordinates repeat inside the atlas rect. */
const MODE_WRAP = 4;
/** Added to the mode when the second texture multiplies the first one. */
const MODE_LAYERED = 8;
/** The material moves the mip level by -1.5 for a sharper picture. */
const MODE_SHARP = 16;
/** The texture has three mip levels; the others have only the full picture. */
const MODE_MIPPED = 32;

/** Only parts with a repeating texture take part in the scroll animation. */
export function isScrollingPart(part: NoteModelPart): boolean {
  return (part.mode & MODE_WRAP) !== 0;
}

export interface NoteModelPart {
  readonly role: string;
  readonly verts: Float32Array;
  readonly indices: Uint16Array;
  readonly rect: readonly [number, number, number, number];
  readonly mode: number;
  /** 0xBBGGRR per vertex, or null for white. */
  readonly tint: Float32Array | null;
  readonly opaque: boolean;
  readonly layerUv: Float32Array | null;
}

export interface NoteModel {
  readonly baseLaneWidth: number;
  readonly parts: readonly NoteModelPart[];
}

/** Draw layers of the Air notes, back to front. Only the opaque parts of the rings hide what comes later. */
export const NOTE_LAYER = { SHADOW: 0, LINE: 1, ARROW: 2, RING_SOLID: 3, RING: 4 } as const;
/** Draw layers of the ground notes, back to front. */
export const GROUND_LAYER = {
  HOLD_END: 0,
  SLIDE_END: 1,
  AIR_TAP_END: 2,
  LONG_HEAD: 3,
  TAP: 4,
  FLICK: 5,
  EXTAP: 6,
  DAMAGE: 7,
} as const;

export interface NoteLayerPlan {
  readonly count: number;
  /** Layers from this one on run near to far, the ones below far to near. */
  readonly nearFirstFrom: number;
}
export const AIR_LAYERS: NoteLayerPlan = { count: 5, nearFirstFrom: NOTE_LAYER.RING_SOLID };
export const GROUND_LAYERS: NoteLayerPlan = { count: 8, nearFirstFrom: 0 };

/** Models of one family, indexed by lane width 1..16. */
export type NoteModelFamily = readonly (NoteModel | null)[];

const SCROLLING_ROLES = new Set(['cha_eff', 'eff', 'effEx', 'ring_wall', 'biri04', 'birief01']);

function packTint(rgb: readonly number[]): Float32Array {
  const out = new Float32Array(rgb.length / 3);
  for (let i = 0; i < out.length; i++) {
    for (let c = 2; c >= 0; c--) out[i] = out[i] * 256 + Math.round(rgb[i * 3 + c] * 255);
  }
  return out;
}

function compilePart(part: NoteModelPartData): NoteModelPart {
  const verts = Float32Array.from(part.verts);
  if (part.opaque) for (let i = 5; i < verts.length; i += MODEL_VERTEX_FLOATS) verts[i] = 1;
  let wrap = SCROLLING_ROLES.has(part.role);
  for (let i = 3; i < verts.length && !wrap; i += MODEL_VERTEX_FLOATS) {
    wrap = verts[i] < 0 || verts[i] > 1 || verts[i + 1] < 0 || verts[i + 1] > 1;
  }
  const blend = part.blend === 'additive' ? MODE_ADDITIVE : part.blend === 'multiply' ? MODE_MULTIPLY : MODE_ALPHA;
  return {
    role: part.role,
    verts,
    indices: Uint16Array.from(part.indices),
    rect: part.rect,
    mode:
      blend +
      (wrap ? MODE_WRAP : 0) +
      (part.layerUv ? MODE_LAYERED : 0) +
      ((part.lodBias ?? 0) < 0 ? MODE_SHARP : 0) +
      ((part.levels ?? 3) > 1 ? MODE_MIPPED : 0),
    tint: part.tint ? packTint(part.tint) : null,
    opaque: part.opaque === true,
    layerUv: part.layerUv ? Float32Array.from(part.layerUv) : null,
  };
}

/**
 * Lanes the model drawn for each lane width was made for (index 1..16). The files of the other widths
 * repeat one of these; the game squeezes the model along X by width / lanes.
 */
const MODEL_LANES = [0, 1, 2, 3, 4, 6, 6, 8, 8, 16, 16, 16, 16, 16, 16, 16, 16] as const;
const SLIDE_END_LANES = [0, 1, 2, 3, 4, 5, 6, 8, 8, 10, 10, 12, 12, 14, 14, 16, 16] as const;

function compileFamily(atlas: NotesAtlasMetadata, family: string): NoteModelFamily {
  const buckets = Object.entries(atlas.meshes?.[family] ?? {})
    .map(([key, parts]) => ({ baseLaneWidth: Number(key), parts: parts.map(compilePart) }))
    .sort((a, b) => a.baseLaneWidth - b.baseLaneWidth);
  const lanes = family === MODEL_FAMILIES.slideEnd ? SLIDE_END_LANES : MODEL_LANES;
  const byWidth: (NoteModel | null)[] = [null];
  for (let width = 1; width <= 16; width++) {
    byWidth.push(buckets.find((b) => b.baseLaneWidth >= lanes[width]) ?? buckets[buckets.length - 1] ?? null);
  }
  return byWidth;
}

export type NoteModelSet = Readonly<Record<NoteModelFamilyName, NoteModelFamily>>;
export type NoteModelFamilyName = keyof typeof MODEL_FAMILIES;

const MODEL_FAMILIES = {
  tap: 'ntt_tap',
  exTap: 'ntt_extap',
  flick: 'ntt_flick',
  damage: 'ntt_dmg',
  hold: 'ntt_hold',
  holdEnd: 'ntt_holdend',
  slide: 'ntt_slide',
  slideEnd: 'ntt_slideend',
  airTapEnd: 'ntt_ahtapend',
  airUp: 'ntt_airup',
  airUpPink: 'ntt_airup_pnk',
  airUpTilt: 'ntt_airuptilt',
  airUpTiltPink: 'ntt_airuptilt_pnk',
  airDown: 'ntt_airdw',
  airDownGreen: 'ntt_airdw_grn',
  airDownTilt: 'ntt_airdwtilt',
  airDownTiltGreen: 'ntt_airdwtilt_grn',
  airHoldLine: 'ntt_ahline',
  airHoldLinePink: 'ntt_ahline_pink',
  airHoldRoof: 'ntt_ahroof',
  airHoldRoofPink: 'ntt_ahroof_pink',
  airHoldRoofLine: 'ntt_ahlinetop',
  airHoldRoofLinePink: 'ntt_ahlinetop_pink',
  airAction: 'ntt_ahact',
  airActionShadow: 'ntt_ahsdw',
  airCrush: 'ntt_airlad',
  airCrushTop: 'ntt_airladtop',
} as const;

/** Atlas area of the second texture; all layered models share one. */
export function findLayerRect(atlas: NotesAtlasMetadata): readonly [number, number, number, number] | null {
  for (const name of [MODEL_FAMILIES.airCrushTop, MODEL_FAMILIES.airCrush]) {
    for (const parts of Object.values(atlas.meshes?.[name] ?? {})) {
      for (const part of parts) if (part.layerRect) return part.layerRect;
    }
  }
  return null;
}

export function compileNoteModels(atlas: NotesAtlasMetadata): NoteModelSet {
  const set = {} as Record<NoteModelFamilyName, NoteModelFamily>;
  for (const name of Object.keys(MODEL_FAMILIES) as NoteModelFamilyName[]) {
    set[name] = compileFamily(atlas, MODEL_FAMILIES[name]);
  }
  return set;
}

/** True when the chart asks for the swapped (up = pink, down = green) Air arrow. */
export function isSwappedAirColor(color: NoteAirColor, isDown: boolean): boolean {
  return color === (isDown ? 'GRN' : 'PNK');
}

const Z_BINS = 1024;
const Z_BIN_ORIGIN = -620;
const Z_BIN_SCALE = Z_BINS / 720;

/** Vertex order of a strip quad: near-left, near-right, far-left, far-right. */
const QUAD_INDICES = Uint16Array.of(0, 1, 2, 2, 1, 3, 0, 2, 1, 2, 3, 1);

interface QuadPart extends NoteModelPart {
  rect: readonly [number, number, number, number];
  mode: number;
}

function createQuadPart(): QuadPart {
  return {
    role: 'quad',
    verts: new Float32Array(4 * MODEL_VERTEX_FLOATS),
    indices: QUAD_INDICES,
    rect: [0, 0, 0, 0],
    // The AirSlide roof, shadow and lines and the AirCrush line have only level zero.
    mode: MODE_ALPHA + MODE_WRAP,
    tint: null,
    opaque: false,
    layerUv: null,
  };
}

/**
 * Collects model parts for one frame and expands them into one premultiplied-alpha triangle
 * list, layer by layer and by distance; at the same distance the higher priority comes last.
 * All storage is allocated up front; parts beyond the capacity are dropped.
 */
export class NoteModelBatcher {
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  vertexCount = 0;
  indexCount = 0;
  /** Position in `indices` where each layer starts, closed by `indexCount`. */
  readonly layerStart: Int32Array;

  private readonly maxItems: number;
  private itemCount = 0;
  private readonly itemParts: (NoteModelPart | null)[];
  /** x, y, z, scale xyz, alpha, u offset, v offset */
  private readonly itemData: Float32Array;
  private readonly next: Int32Array;
  private readonly itemLayer: Uint8Array;
  private readonly quads: QuadPart[];
  private quadCount = 0;
  private readonly itemPriority: Uint8Array;
  private readonly plan: NoteLayerPlan;
  private readonly binHead: Int32Array;
  private readonly binTail: Int32Array;

  constructor(maxItems: number, maxVertices: number, maxQuads = 0, plan: NoteLayerPlan = AIR_LAYERS) {
    this.plan = plan;
    this.layerStart = new Int32Array(plan.count + 1);
    this.binHead = new Int32Array(Z_BINS * plan.count);
    this.binTail = new Int32Array(Z_BINS * plan.count);
    this.itemPriority = new Uint8Array(maxItems);
    this.quads = Array.from({ length: maxQuads }, createQuadPart);
    this.itemLayer = new Uint8Array(maxItems);
    this.maxItems = maxItems;
    this.itemParts = new Array<NoteModelPart | null>(maxItems).fill(null);
    this.itemData = new Float32Array(maxItems * 9);
    this.next = new Int32Array(maxItems);
    this.vertices = new Float32Array(maxVertices * NOTE_MODEL_VERTEX_FLOATS);
    this.indices = new Uint32Array(maxVertices * 3);
  }

  reset(): void {
    this.itemCount = 0;
    this.quadCount = 0;
    this.vertexCount = 0;
    this.indexCount = 0;
    this.layerStart.fill(0);
  }

  push(
    part: NoteModelPart,
    x: number,
    y: number,
    z: number,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
    alpha: number,
    uOffset: number,
    vOffset: number,
    layer: number = NOTE_LAYER.ARROW,
    priority = 0,
  ): void {
    if (this.itemCount >= this.maxItems) return;
    this.itemPriority[this.itemCount] = priority;
    this.itemLayer[this.itemCount] = layer;
    this.itemParts[this.itemCount] = part;
    const d = this.itemData;
    let o = this.itemCount++ * 9;
    d[o++] = x;
    d[o++] = y;
    d[o++] = z;
    d[o++] = scaleX;
    d[o++] = scaleY;
    d[o++] = scaleZ;
    d[o++] = alpha;
    d[o++] = uOffset;
    d[o] = vOffset;
  }

  /** Adds one alpha-blended strip segment; its texture repeats inside `rect`. */
  pushStrip(
    rect: readonly [number, number, number, number],
    xL0: number, xR0: number, y0: number, z0: number, uL0: number, uR0: number,
    xL1: number, xR1: number, y1: number, z1: number, uL1: number, uR1: number,
    v: number,
    alpha: number,
    layer: number,
  ): void {
    if (this.quadCount >= this.quads.length) return;
    const quad = this.quads[this.quadCount++];
    quad.rect = rect;
    const zNear = Math.max(z0, z1);
    const b = quad.verts;
    for (let i = 0; i < 4; i++) {
      const o = i * MODEL_VERTEX_FLOATS;
      const right = (i & 1) === 1;
      const end = i >= 2;
      b[o] = end ? (right ? xR1 : xL1) : right ? xR0 : xL0;
      b[o + 1] = end ? y1 : y0;
      b[o + 2] = (end ? z1 : z0) - zNear;
      b[o + 3] = end ? (right ? uR1 : uL1) : right ? uR0 : uL0;
      b[o + 4] = v;
      b[o + 5] = 1;
    }
    this.push(quad, 0, 0, zNear, 1, 1, 1, alpha, 0, 0, layer);
  }

  build(): void {
    const { count, nearFirstFrom } = this.plan;
    this.binHead.fill(-1);
    for (let i = 0; i < this.itemCount; i++) {
      const layer = this.itemLayer[i];
      const depth = Math.max(0, Math.min(Z_BINS - 1, ((this.itemData[i * 9 + 2] - Z_BIN_ORIGIN) * Z_BIN_SCALE) | 0));
      this.insert(i, layer * Z_BINS + (layer >= nearFirstFrom ? Z_BINS - 1 - depth : depth), layer >= nearFirstFrom);
    }
    for (let bin = 0; bin < Z_BINS * count; bin++) {
      if (bin % Z_BINS === 0) this.layerStart[bin / Z_BINS] = this.indexCount;
      for (let i = this.binHead[bin]; i >= 0; i = this.next[i]) this.expand(i);
    }
    this.layerStart[count] = this.indexCount;
  }

  /** Keeps every bin sorted; items that compare equal stay in the order they were pushed. */
  private insert(item: number, bin: number, nearFirst: boolean): void {
    const tail = this.binTail[bin];
    this.next[item] = -1;
    if (this.binHead[bin] < 0) {
      this.binHead[bin] = item;
      this.binTail[bin] = item;
    } else if (!this.isBefore(item, tail, nearFirst)) {
      this.next[tail] = item;
      this.binTail[bin] = item;
    } else {
      let previous = -1;
      let at = this.binHead[bin];
      while (!this.isBefore(item, at, nearFirst)) {
        previous = at;
        at = this.next[at];
      }
      this.next[item] = at;
      if (previous < 0) this.binHead[bin] = item;
      else this.next[previous] = item;
    }
  }

  private isBefore(a: number, b: number, nearFirst: boolean): boolean {
    const za = this.itemData[a * 9 + 2];
    const zb = this.itemData[b * 9 + 2];
    if (za !== zb) return za > zb === nearFirst;
    return this.itemPriority[a] < this.itemPriority[b];
  }

  private expand(item: number): void {
    const part = this.itemParts[item]!;
    const src = part.verts;
    const count = src.length / MODEL_VERTEX_FLOATS;
    const base = this.vertexCount;
    if (
      (base + count) * NOTE_MODEL_VERTEX_FLOATS > this.vertices.length ||
      this.indexCount + part.indices.length > this.indices.length
    ) {
      return;
    }
    const d = this.itemData;
    const o = item * 9;
    const out = this.vertices;
    const rect = part.rect;
    const tint = part.tint;
    const layerUv = part.layerUv;
    let v = 0;
    let w = base * NOTE_MODEL_VERTEX_FLOATS;
    for (let r = 0; r < src.length; r += MODEL_VERTEX_FLOATS) {
      out[w++] = d[o] + src[r] * d[o + 3];
      out[w++] = d[o + 1] + src[r + 1] * d[o + 4];
      out[w++] = d[o + 2] + src[r + 2] * d[o + 5];
      out[w++] = src[r + 3] + d[o + 7];
      out[w++] = src[r + 4] + d[o + 8];
      out[w++] = rect[0];
      out[w++] = rect[1];
      out[w++] = rect[2];
      out[w++] = rect[3];
      out[w++] = src[r + 5] * d[o + 6];
      out[w++] = part.mode;
      out[w++] = tint ? tint[v] : WHITE;
      out[w++] = layerUv ? layerUv[v * 2] : 0;
      out[w++] = layerUv ? layerUv[v * 2 + 1] : 0;
      v++;
    }
    const idx = part.indices;
    for (let k = 0; k < idx.length; k++) this.indices[this.indexCount++] = base + idx[k];
    this.vertexCount = base + count;
  }
}
