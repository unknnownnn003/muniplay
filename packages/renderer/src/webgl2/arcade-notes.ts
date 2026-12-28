import {
  MS_PER_FRAME,
  SPACE,
  calcPosXCenter,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  sampleAirSlideStateInto,
  sampleSlideLaneWidthInto,
  type AirSlideNode,
  type AirSlideSample,
  type ChartData,
  type JudgeEvent,
  type NoteData,
  type SlideSample,
} from '@muniplay/core';
import { evalAirLadderColorV, evalDmgSparkU } from '../assets/asset-pack.js';
import { GRADE_GUILTY } from '../geometry/glyph-atlas.js';
import {
  NoteModelBatcher,
  GROUND_LAYER,
  GROUND_LAYERS,
  NOTE_LAYER,
  compileNoteModels,
  isScrollingPart,
  isSwappedAirColor,
  type NoteModelFamily,
  type NoteModelSet,
} from '../geometry/note-model-batcher.js';
import { RibbonBatcher, calcAirHeightTaper, noteAnimationFrame } from '../geometry/ribbon-batcher.js';
import { STANDARD_AIR_WORLD_Y, airHeightToWorldY, airHeightToWorldYBar } from '../math.js';
import type { GameAssetPack } from '../types.js';

/** Chart height value of a plain AirHold. */
const AIR_HOLD_HEIGHT = 5;
/** Bar height the shadow model was built for; other heights stretch it down to the lane. */
const AIR_ACTION_MODEL_Y = airHeightToWorldYBar(AIR_HOLD_HEIGHT);

// Texture scroll cycles per animation frame. The game advances every note motion on the
// scroll clock, so soflan speeds it up, stops it or reverses it.
const AIR_ARROW_CYCLES = 5 / 120;
const AIR_DOWN_ARROW_CYCLES = AIR_ARROW_CYCLES * 0.4;
const AIR_ACTION_CYCLES = 1 / 20;
const EXTAP_AURA_CYCLES = 1 / 50;

const AIR_LINE_HALF_WIDTH = 1.96;
/** AirCrush lines in any colour but DEF are drawn at half width. */
const AIR_CRUSH_THIN_LINE_HALF_WIDTH = 0.98;
const AIR_SLIDE_ROOF_WIDTH = 0.75;
const AIR_SLIDE_ROOF_U_PER_LANE = 1.3;
const AIR_SHADOW_ALPHA = 64 / 255;
const AIR_ROOF_ALPHA = 27 / 255;
const AIR_ROOF_HELD_ALPHA = 80 / 255;
const AIR_ROOF_LOST_ALPHA = 3 / 255;
const AIR_LINE_LOST_ALPHA = 128 / 255;
/** Depth of the AirHold roof model, which is stretched over the whole hold. */
const AIR_ROOF_MODEL_LENGTH = 4;
/** The AirHold centre line goes under the roof that covers it. */
const AIR_ROOF_PRIORITY = 255;
type AtlasRect = readonly [number, number, number, number];
/** Priority of a note one lane wide; it falls by 1 per extra lane, for long notes by 2. */
const SINGLE_NOTE_PRIORITY = 15;
const HOLD_PRIORITY = 30;
const SLIDE_PRIORITY = 31;
const HOLD_END_PRIORITY = 31;
const SLIDE_END_PRIORITY = 30;
const DAMAGE_ARC_FRAMES = 49;
/** Unhit notes keep scrolling until they leave the bottom of the screen. */
export const PASSED_NOTE_Z_MAX = 20;

const HEAD_HIT = 1;
const AIR_HIT = 2;
/** The latest tick of the Air joint was hit. */
const AIR_JOINT_HIT = 4;
const HEAD_JUDGED = 8;
/** Longest late window of a head plus both timing offsets; after a seek no judgement arrives for what lies behind it. */
const HEAD_WINDOW_MS = 10 * MS_PER_FRAME;

export const HeldKind = { HOLD: 0, SLIDE: 1, AIR: 2 } as const;
export const HELD_SPAN_FLOATS = 5;
const MAX_HELD_SPANS = 32;

/** Per-frame view of everything the note look depends on. Reused across frames. */
export interface ArcadeFrame {
  visualFrame: number;
  visualMs: number;
  curFrame: number;
  timeSec: number;
  speedValue: number;
  thickness: number;
  applyOffset: boolean;
  applyDcm: boolean;
  glowPhase: number;
  isAutoplay: boolean;
  groundMask: number;
  airMask: number;
  holdLoopActive: boolean;
  slideLoopActive: boolean;
  airHoldLoopActive: boolean;
}

export function createArcadeFrame(): ArcadeFrame {
  return {
    visualFrame: 0,
    visualMs: 0,
    curFrame: 0,
    timeSec: 0,
    speedValue: 1,
    thickness: 1,
    applyOffset: false,
    applyDcm: false,
    glowPhase: 0,
    isAutoplay: false,
    groundMask: 0,
    airMask: 0,
    holdLoopActive: false,
    slideLoopActive: false,
    airHoldLoopActive: false,
  };
}

function isMaskTouching(groundMask: number, lane: number, width: number): boolean {
  const lo = Math.max(0, Math.floor(lane - 0.5));
  const hi = Math.min(15, Math.ceil(lane + width + 0.5) - 1);
  for (let l = lo; l <= hi; l++) {
    if (((groundMask >>> (l * 2)) & 3) !== 0) return true;
  }
  return false;
}

function isStripVisible(z0: number, z1: number): boolean {
  return Math.min(z0, z1) <= SPACE.RIBBON_CLIP_Z_MAX && Math.max(z0, z1) >= SPACE.RIBBON_CLIP_Z_MIN;
}

/** Turns the chart into the original note models and joint ribbons for the current frame. */
export class ArcadeNoteCollector {
  groundRibbons = new RibbonBatcher(8192);
  readonly groundModels = new NoteModelBatcher(4096, 24576, 0, GROUND_LAYERS);
  readonly airModels = new NoteModelBatcher(8192, 49152, 2048);

  /** Spans held at the judge line this frame: lane, width, air height, HeldKind, start frame. */
  readonly heldSpans = new Float32Array(MAX_HELD_SPANS * HELD_SPAN_FLOATS);
  heldCount = 0;

  private readonly models: NoteModelSet;
  private readonly pack: GameAssetPack;
  private hits = new Uint8Array(0);
  private animFrame = 0;
  private readonly roofRect: AtlasRect | null;
  private readonly roofPinkRect: AtlasRect | null;
  private readonly lineRect: AtlasRect | null;
  private readonly linePinkRect: AtlasRect | null;
  private readonly shadowRect: AtlasRect | null;
  private readonly ladderRect: AtlasRect | null;
  private readonly slideSample: SlideSample = { lane: 0, width: 1 };
  private readonly airSlideSample: AirSlideSample = { lane: 0, width: 1, height: 1 };

  constructor(pack: GameAssetPack) {
    this.pack = pack;
    this.models = compileNoteModels(pack.notesAtlas);
    const rect = (key: string): AtlasRect | null => {
      const r = pack.notesAtlas.rects[key];
      return r ? [r.u0, r.v0, r.u1, r.v1] : null;
    };
    this.roofRect = rect('air_roof');
    this.roofPinkRect = rect('air_roof_pink');
    this.lineRect = rect('air_line');
    this.linePinkRect = rect('air_line_pink');
    this.shadowRect = rect('air_shadow');
    this.ladderRect = rect('air_ladder_line');
  }

  get isAirHeld(): boolean {
    for (let i = 0; i < this.heldCount; i++) {
      if (this.heldSpans[i * HELD_SPAN_FLOATS + 3] === HeldKind.AIR) return true;
    }
    return false;
  }

  setChart(chart: ChartData | null): void {
    this.hits = new Uint8Array(chart ? chart.notes.length : 0);
    if (!chart) return;
    // One quad per hold and at most two per slide segment split at the judge line.
    let quads = 0;
    for (let i = 0; i < chart.notes.length; i++) {
      const note = chart.notes[i];
      if (note.noteType === 1) quads++;
      if (note.noteType === 2 && note.slideNodes) quads += 2 * Math.max(0, note.slideNodes.length - 1);
    }
    if (quads * 6 > this.groundRibbons.indices.length) this.groundRibbons = new RibbonBatcher(quads);
  }

  clearHits(): void {
    this.hits.fill(0);
  }

  /** Remembers which notes were hit so that they disappear at the judge line. */
  markJudge(ev: JudgeEvent): void {
    if (ev.noteId < 0 || ev.noteId >= this.hits.length) return;
    if (ev.category === 'HOLD_HEAD' || ev.category === 'SLIDE_HEAD') this.hits[ev.noteId] |= HEAD_JUDGED;
    if (ev.grade === GRADE_GUILTY) {
      this.hits[ev.noteId] &= ~AIR_JOINT_HIT;
      return;
    }
    switch (ev.category) {
      case 'TAP':
      case 'EXTAP':
      case 'FLICK':
      case 'MINE':
      case 'HOLD_HEAD':
      case 'SLIDE_HEAD':
        this.hits[ev.noteId] |= HEAD_HIT;
        break;
      case 'AIR':
        this.hits[ev.noteId] |= AIR_HIT;
        break;
      case 'AIR_HOLD_TICK':
      case 'AIR_SLIDE_TICK':
      case 'AIR_ACTION':
        this.hits[ev.noteId] |= AIR_JOINT_HIT;
        break;
      default:
        break;
    }
  }

  collect(chart: ChartData, f: ArcadeFrame, animationFrame = noteAnimationFrame(chart, f.visualMs)): number {
    this.groundRibbons.reset();
    this.groundModels.reset();
    this.airModels.reset();
    this.heldCount = 0;
    this.animFrame = animationFrame;

    let visible = 0;
    const notes = chart.notes;
    // Slide ribbons lie over hold ribbons.
    for (let i = 0; i < notes.length; i++) {
      if (notes[i].noteType === 1) visible += this.groundNote(chart, notes[i], i, f);
    }
    for (let i = 0; i < notes.length; i++) {
      if (notes[i].noteType === 1) continue;
      visible += notes[i].noteType === 9 ? this.airCrush(chart, notes[i], f) : this.groundNote(chart, notes[i], i, f);
    }
    this.groundModels.build();
    this.airModels.build();
    return visible;
  }

  /** Scroll changes stop acting on a node once its time has passed, for every note the parser makes and for bar lines (exe 0xDD942A). */
  private posZ(chart: ChartData, timelineId: number, msec: number, f: ArcadeFrame): number {
    const df = getEffectiveDeltaFrame(chart, timelineId, f.visualMs, msec);
    return calcPosZ(df, f.speedValue, getDcmMultiplier(chart, f.visualFrame, df, f.applyOffset, f.applyDcm));
  }

  /** A note is drawn until it is hit; autoplay hits everything exactly on time. */
  private isDrawable(z: number, msec: number, hit: boolean, f: ArcadeFrame): boolean {
    if (hit || z < SPACE.VISIBILITY_Z_MIN || z > PASSED_NOTE_Z_MAX) return false;
    return !f.isAutoplay || f.visualMs < msec;
  }

  private addHeld(lane: number, width: number, height: number, kind: number, startMs: number): void {
    if (this.heldCount >= MAX_HELD_SPANS) return;
    const o = this.heldCount++ * HELD_SPAN_FLOATS;
    this.heldSpans[o] = lane;
    this.heldSpans[o + 1] = width;
    this.heldSpans[o + 2] = height;
    this.heldSpans[o + 3] = kind;
    this.heldSpans[o + 4] = startMs / MS_PER_FRAME;
  }

  /** Of notes that overlap at the same distance in one layer, the narrower one is drawn on top. */
  private groundModel(
    family: NoteModelFamily, layer: number, topPriority: number, lane: number, width: number, z: number, f: ArcadeFrame,
  ): void {
    const model = family[Math.max(1, Math.min(16, Math.round(width)))];
    if (!model) return;
    const x = calcPosXCenter(lane, width);
    const sx = width / model.baseLaneWidth;
    const step = topPriority > SINGLE_NOTE_PRIORITY ? 2 : 1;
    const priority = Math.max(0, topPriority - step * (Math.round(width) - 1));
    for (let p = 0; p < model.parts.length; p++) {
      const part = model.parts[p];
      let u = 0;
      let v = 0;
      if (part.role === 'cha_eff') v = this.scroll(EXTAP_AURA_CYCLES);
      else if (part.role === 'biri04') u = (f.curFrame / DAMAGE_ARC_FRAMES) % 1;
      else if (part.role === 'birief01') u = evalDmgSparkU(f.curFrame, this.pack);
      this.groundModels.push(part, x, 0, z, sx, 1, f.thickness, 1, u, v, layer, priority);
    }
  }

  private exTapModel(note: NoteData, z: number, f: ArcadeFrame): void {
    this.groundModel(this.models.exTap, GROUND_LAYER.EXTAP, SINGLE_NOTE_PRIORITY, note.lane, note.width, z, f);
  }

  private scroll(cyclesPerFrame: number): number {
    const phase = (this.animFrame * cyclesPerFrame) % 1;
    return phase < 0 ? phase + 1 : phase;
  }

  private airModel(
    family: NoteModelFamily,
    lane: number,
    width: number,
    y: number,
    z: number,
    mirror: number,
    scaleY: number,
    cyclesPerFrame: number,
    layer: number,
    scaleZ = 1,
  ): void {
    const model = family[Math.max(1, Math.min(16, Math.round(width)))];
    if (!model) return;
    const x = calcPosXCenter(lane, width);
    const sx = (width / model.baseLaneWidth) * mirror;
    const scroll = this.scroll(cyclesPerFrame);
    for (let p = 0; p < model.parts.length; p++) {
      const part = model.parts[p];
      this.airModels.push(
        part, x, y, z, sx, scaleY, scaleZ, 1, 0, isScrollingPart(part) ? scroll : 0,
        layer === NOTE_LAYER.RING && part.opaque ? NOTE_LAYER.RING_SOLID : layer,
      );
    }
  }

  private airActionBar(lane: number, width: number, height: number, z: number): void {
    const y = airHeightToWorldYBar(height);
    this.airModel(
      this.models.airActionShadow, lane, width, y, z, 1, y / AIR_ACTION_MODEL_Y, AIR_ACTION_CYCLES, NOTE_LAYER.SHADOW,
    );
    this.airModel(this.models.airAction, lane, width, y, z, 1, 1, AIR_ACTION_CYCLES, NOTE_LAYER.RING);
  }

  /** One segment of the centre line that joins AirSlide or AirCrush nodes. */
  private airLine(
    rect: AtlasRect | null, half: number, v: number, alpha: number,
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
  ): void {
    if (!rect || !isStripVisible(z0, z1)) return;
    this.airModels.pushStrip(
      rect,
      x0 - half, x0 + half, y0, z0, 0, 1,
      x1 - half, x1 + half, y1, z1, 0, 1,
      v, alpha, NOTE_LAYER.LINE,
    );
  }

  private airCrush(chart: ChartData, note: NoteData, f: ArcadeFrame): number {
    const nodes = note.airCrushNodes;
    if (!nodes || nodes.length < 2) return 0;
    const zStart = this.posZ(chart, note.timelineId, note.msec, f);
    const zEnd = this.posZ(chart, note.endTimelineId, note.endMsec, f);
    if (Math.min(zStart, zEnd) > SPACE.RIBBON_CLIP_Z_MAX || Math.max(zStart, zEnd) < SPACE.RIBBON_CLIP_Z_MIN) return 0;

    const colorV = evalAirLadderColorV(this.pack, note.airCrushColor);
    if (colorV >= 0) {
      const wide = !note.airCrushColor || note.airCrushColor === 'DEF';
      const half = wide ? AIR_LINE_HALF_WIDTH : AIR_CRUSH_THIN_LINE_HALF_WIDTH;
      let x0 = 0;
      let y0 = 0;
      let z0 = 0;
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const x = calcPosXCenter(node.lane, node.width);
        const y = airHeightToWorldY(node.height);
        const z = this.posZ(chart, node.timelineId, node.msec, f);
        if (i > 0) {
          const prev = nodes[i - 1];
          if (prev.msec < f.visualMs && node.msec > f.visualMs) {
            const t = (f.visualMs - prev.msec) / (node.msec - prev.msec);
            const xs = x0 + (x - x0) * t;
            const ys = y0 + (y - y0) * t;
            this.airLine(this.ladderRect, half, colorV, 1, x0, y0, z0, xs, ys, SPACE.Z_JUDGE);
            x0 = xs;
            y0 = ys;
            z0 = SPACE.Z_JUDGE;
          }
          this.airLine(this.ladderRect, half, colorV, 1, x0, y0, z0, x, y, z);
        }
        x0 = x;
        y0 = y;
        z0 = z;
      }
    }

    const ticks = note.airCrushTicks;
    if (!ticks) return 0;
    let visible = 0;
    let seg = 0;
    for (let k = 0; k < ticks.length; k++) {
      const tick = ticks[k];
      while (seg < nodes.length - 2 && tick > nodes[seg + 1].resTick) seg++;
      const a = nodes[seg];
      const b = nodes[seg + 1];
      const t = Math.max(0, Math.min(1, (tick - a.resTick) / Math.max(1, b.resTick - a.resTick)));
      const msec = a.msec + (b.msec - a.msec) * t;
      const z = this.posZ(chart, a.timelineId, msec, f);
      if (!this.isDrawable(z, msec, false, f)) continue;
      this.airModel(
        k === 0 ? this.models.airCrushTop : this.models.airCrush,
        a.lane + (b.lane - a.lane) * t,
        a.width + (b.width - a.width) * t,
        airHeightToWorldYBar(a.height + (b.height - a.height) * t),
        z, 1, 1, AIR_ACTION_CYCLES, NOTE_LAYER.RING,
      );
      visible++;
    }
    return visible;
  }

  private groundNote(chart: ChartData, note: NoteData, index: number, f: ArcadeFrame): number {
    let visible = 0;
    const zHead = this.posZ(chart, note.timelineId, note.msec, f);
    const zTail = note.endMsec !== note.msec ? this.posZ(chart, note.endTimelineId, note.endMsec, f) : zHead;
    const hit = this.hits[index];
    // A long note being played always reaches the judge line, wherever reversed scrolling puts its ends.
    const playing = f.visualMs >= note.msec && f.visualMs < note.endMsec;

    if (
      playing ||
      (Math.min(zHead, zTail) <= SPACE.RIBBON_CLIP_Z_MAX && Math.max(zHead, zTail) >= SPACE.RIBBON_CLIP_Z_MIN)
    ) {
      const m = this.models;
      const headDrawable = this.isDrawable(zHead, note.msec, (hit & HEAD_HIT) !== 0, f);
      switch (note.noteType) {
        case 0:
          if (headDrawable) {
            if (note.isEx) this.exTapModel(note, zHead, f);
            else this.groundModel(m.tap, GROUND_LAYER.TAP, SINGLE_NOTE_PRIORITY, note.lane, note.width, zHead, f);
            visible++;
          }
          break;
        case 4:
          if (headDrawable) {
            this.groundModel(m.flick, GROUND_LAYER.FLICK, SINGLE_NOTE_PRIORITY, note.lane, note.width, zHead, f);
            visible++;
          }
          break;
        case 11:
          if (headDrawable) {
            this.groundModel(m.damage, GROUND_LAYER.DAMAGE, SINGLE_NOTE_PRIORITY, note.lane, note.width, zHead, f);
            visible++;
          }
          break;
        case 1:
        case 2:
          visible += this.longNote(chart, note, hit, headDrawable, zHead, zTail, f);
          break;
        default:
          break;
      }
    }

    if (note.airType !== 0) visible += this.attachedAir(chart, note, zTail, hit, f);
    return visible;
  }

  private longNote(
    chart: ChartData,
    note: NoteData,
    hit: number,
    headDrawable: boolean,
    zHead: number,
    zTail: number,
    f: ArcadeFrame,
  ): number {
    const m = this.models;
    const isHold = note.noteType === 1;
    const started = f.visualMs >= note.msec;
    const inProgress = started && f.visualMs <= note.endMsec;
    let visible = 0;

    let lane = note.lane;
    let width = note.width;
    if (inProgress && !isHold && note.slideNodes && note.slideNodes.length > 0) {
      sampleSlideLaneWidthInto(note.slideNodes, f.visualMs, this.slideSample);
      lane = this.slideSample.lane;
      width = this.slideSample.width;
    }
    const held =
      inProgress &&
      (f.isAutoplay ||
        (f.groundMask !== 0
          ? isMaskTouching(f.groundMask, lane, width)
          : isHold ? f.holdLoopActive : f.slideLoopActive));
    if (held) this.addHeld(lane, width, 0, isHold ? HeldKind.HOLD : HeldKind.SLIDE, note.msec);

    // Only a held body is consumed at the judge line; any other scrolls on, dimmed once its head is judged.
    const clip = held || (f.isAutoplay && started);
    const headJudged = (hit & HEAD_JUDGED) !== 0 || f.visualMs > note.msec + HEAD_WINDOW_MS;
    const dropped = started && !clip && headJudged;
    if (isHold) {
      this.groundRibbons.emitGroundHold(
        chart, note, f.visualFrame, f.visualMs, f.speedValue, f.applyOffset, f.applyDcm, held, f.glowPhase, clip,
        SPACE.RIBBON_CLIP_Z_MIN, dropped,
      );
    } else {
      this.groundRibbons.emitGroundSlide(
        chart, note, f.visualFrame, f.visualMs, f.speedValue, f.applyOffset, f.applyDcm, held, f.glowPhase, clip,
        SPACE.RIBBON_CLIP_Z_MIN, false, dropped,
      );
    }

    if (headDrawable) {
      if (note.isEx) this.exTapModel(note, zHead, f);
      else if (isHold) this.groundModel(m.hold, GROUND_LAYER.LONG_HEAD, HOLD_PRIORITY, note.lane, note.width, zHead, f);
      else this.groundModel(m.slide, GROUND_LAYER.LONG_HEAD, SLIDE_PRIORITY, note.lane, note.width, zHead, f);
      visible++;
    }

    if (!isHold && note.slideNodes) {
      const nodes = note.slideNodes;
      for (let j = 1; j < nodes.length - 1; j++) {
        const node = nodes[j];
        if (!node.isRelay || (held && node.msec < f.visualMs)) continue;
        const z = this.posZ(chart, node.timelineId, node.msec, f);
        if (this.isDrawable(z, node.msec, false, f)) {
          this.groundModel(m.slideEnd, GROUND_LAYER.SLIDE_END, SLIDE_END_PRIORITY, node.lane, node.width, z, f);
        }
      }
    }

    if (this.isDrawable(zTail, note.endMsec, false, f)) {
      const { endLane, endWidth } = note;
      if (note.airType !== 0) {
        this.groundModel(m.airTapEnd, GROUND_LAYER.AIR_TAP_END, SLIDE_END_PRIORITY, endLane, endWidth, zTail, f);
      } else if (isHold) {
        this.groundModel(m.holdEnd, GROUND_LAYER.HOLD_END, HOLD_END_PRIORITY, endLane, endWidth, zTail, f);
      } else {
        this.groundModel(m.slideEnd, GROUND_LAYER.SLIDE_END, SLIDE_END_PRIORITY, endLane, endWidth, zTail, f);
      }
    }
    return visible;
  }

  private attachedAir(chart: ChartData, note: NoteData, z: number, hit: number, f: ArcadeFrame): number {
    // The arrow comes last: it blends over the upright line of its own hold.
    this.airJoints(chart, note, z, hit, f);
    if (!this.isDrawable(z, note.endMsec, (hit & AIR_HIT) !== 0, f)) return 0;
    this.airArrow(note, z, f.thickness);
    return 1;
  }

  private airArrow(note: NoteData, z: number, thickness: number): void {
    const m = this.models;
    const direction = note.airDirection;
    const isDown = direction === 'ADW' || direction === 'ADL' || direction === 'ADR';
    const isTilted = direction !== undefined && direction !== 'AIR' && direction !== 'ADW';
    const swapped = isSwappedAirColor(note.airColor, isDown);
    const family = isDown
      ? isTilted
        ? swapped ? m.airDownTiltGreen : m.airDownTilt
        : swapped ? m.airDownGreen : m.airDown
      : isTilted
        ? swapped ? m.airUpTiltPink : m.airUpTilt
        : swapped ? m.airUpPink : m.airUp;
    const mirror = direction === 'AUL' || direction === 'ADR' ? -1 : 1;
    const cycles = isDown ? AIR_DOWN_ARROW_CYCLES : AIR_ARROW_CYCLES;
    // AirSlide scales the arrow from ground level (1) to the head height (exe 0xC4C86C).
    const head = note.airType === 8 ? note.airSlideNodes?.[0] : undefined;
    const scaleY = head ? (head.height10 / 10 - 1) / (AIR_HOLD_HEIGHT - 1) : 1;
    // AirNote loads the shared scale. AirHold and AirSlide set Z to 1
    // independently (0xc42c33, 0xc4876d and 0xc4c8e9).
    const scaleZ = note.airType === 5 || note.airType === 8 ? 1 : thickness;
    this.airModel(family, note.endLane, note.endWidth, 0, z, mirror, scaleY, cycles, NOTE_LAYER.ARROW, scaleZ);
  }

  private airJoints(chart: ChartData, note: NoteData, z: number, hit: number, f: ArcadeFrame): void {
    const airEnd = note.airEndMsec;
    if (airEnd === undefined || (note.airType !== 5 && note.airType !== 8)) return;
    const started = f.visualMs >= note.endMsec;
    const ended = f.visualMs > airEnd;
    const held = started && !ended && (f.isAutoplay || f.airMask !== 0 || f.airHoldLoopActive);
    // Finished joints vanish; a lost one scrolls off the screen, dimmed.
    if (ended && (f.isAutoplay || (hit & AIR_JOINT_HIT) !== 0)) return;
    const lost = started && !held;
    const roofAlpha = held ? AIR_ROOF_HELD_ALPHA : lost ? AIR_ROOF_LOST_ALPHA : AIR_ROOF_ALPHA;
    const lineAlpha = lost ? AIR_LINE_LOST_ALPHA : 1;

    if (note.airType === 5) {
      if (held) this.addHeld(note.endLane, note.endWidth, STANDARD_AIR_WORLD_Y, HeldKind.AIR, note.endMsec);
      const zEnd = this.posZ(chart, note.endTimelineId, airEnd, f);
      let zNear = Math.max(z, zEnd);
      let zFar = Math.min(z, zEnd);
      const nodes = note.airHoldNodes;
      if (nodes) {
        for (let j = 0; j < nodes.length; j++) {
          if (!nodes[j].hasAction) continue;
          const zNode = this.posZ(chart, nodes[j].timelineId, nodes[j].msec, f);
          zNear = Math.max(zNear, zNode);
          zFar = Math.min(zFar, zNode);
          if (this.isDrawable(zNode, nodes[j].msec, false, f)) {
            this.airActionBar(note.endLane, note.endWidth, AIR_HOLD_HEIGHT, zNode);
          }
        }
      }
      if (note.airEndAction && this.isDrawable(zEnd, airEnd, false, f)) {
        this.airActionBar(note.endLane, note.endWidth, AIR_HOLD_HEIGHT, zEnd);
      }
      this.airHoldJoint(note, z, zNear, zFar, roofAlpha, lineAlpha);
      return;
    }

    const nodes = note.airSlideNodes;
    if (!nodes || nodes.length < 2) return;
    if (held) {
      const s = this.airSlideSample;
      sampleAirSlideStateInto(nodes, f.visualMs, s);
      this.addHeld(s.lane, s.width, airHeightToWorldYBar(s.height), HeldKind.AIR, note.endMsec);
    }
    this.airSlideJoints(chart, note, nodes, roofAlpha, lineAlpha, f);
    for (let j = 1; j < nodes.length; j++) {
      const node = nodes[j];
      if (!node.isRelay) continue;
      const zNode = this.posZ(chart, node.timelineId, node.msec, f);
      if (this.isDrawable(zNode, node.msec, false, f)) this.airActionBar(node.lane, node.width, node.height, zNode);
    }
  }

  /** Upright line at the hold start, plus the roof and its centre line stretched over the hold. */
  private airHoldJoint(
    note: NoteData, zStart: number, zNear: number, zFar: number, roofAlpha: number, lineAlpha: number,
  ): void {
    if (!isStripVisible(zNear, zFar)) return;
    const m = this.models;
    const pink = note.airColor === 'PNK';
    const width = Math.max(1, Math.min(16, Math.round(note.endWidth)));
    const x = calcPosXCenter(note.endLane, note.endWidth);
    const upright = (pink ? m.airHoldLinePink : m.airHoldLine)[1];
    if (upright) this.airModels.push(upright.parts[0], x, 0, zStart, 1, 1, 1, lineAlpha, 0, 0, NOTE_LAYER.LINE);
    const scaleZ = (zNear - zFar) / AIR_ROOF_MODEL_LENGTH;
    const roof = (pink ? m.airHoldRoofPink : m.airHoldRoof)[width];
    if (roof) {
      const scaleX = note.endWidth / roof.baseLaneWidth;
      this.airModels.push(roof.parts[0], x, 0, zNear, scaleX, 1, scaleZ, roofAlpha, 0, 0, NOTE_LAYER.RING, AIR_ROOF_PRIORITY);
    }
    const line = (pink ? m.airHoldRoofLinePink : m.airHoldRoofLine)[1];
    if (line) {
      this.airModels.push(line.parts[0], x, 0, zNear, 1, 1, scaleZ, lineAlpha, 0, 0, NOTE_LAYER.RING);
    }
  }

  /**
   * The segment being played is split at the judge line, its shape there following time (exe 0xC27DAE).
   * Held or not, both halves are drawn.
   */
  private airSlideJoints(
    chart: ChartData, note: NoteData, nodes: readonly AirSlideNode[],
    roofAlpha: number, lineAlpha: number, f: ArcadeFrame,
  ): void {
    const pink = note.airColor === 'PNK';
    const roofRect = pink ? this.roofPinkRect : this.roofRect;
    const lineRect = pink ? this.linePinkRect : this.lineRect;
    const laneOrigin = nodes[0].lane + nodes[0].width * 0.5;
    let x0 = 0;
    let y0 = 0;
    let z0 = 0;
    let lane0 = 0;
    let width0 = 0;
    const first = nodes[0];
    const firstX = calcPosXCenter(first.lane, first.width);
    const firstZ = this.posZ(chart, first.timelineId, first.msec, f);
    this.airLine(
      lineRect, AIR_LINE_HALF_WIDTH, 0.5, lineAlpha,
      firstX, 0, firstZ, firstX, airHeightToWorldY(first.height), firstZ,
    );
    // The split is one more point, right after the last node already passed.
    let split = -1;
    if (f.visualMs > first.msec && f.visualMs < nodes[nodes.length - 1].msec) {
      split = 1;
      while (nodes[split].msec <= f.visualMs) split++;
      sampleAirSlideStateInto(nodes, f.visualMs, this.airSlideSample);
    }
    const count = nodes.length + (split > 0 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      const node = nodes[split > 0 && i >= split ? i - 1 : i];
      const { lane, width, height } = i === split ? this.airSlideSample : node;
      const x = calcPosXCenter(lane, width);
      const y = airHeightToWorldY(height);
      const z = i === split ? SPACE.Z_JUDGE : this.posZ(chart, node.timelineId, node.msec, f);
      if (i > 0 && isStripVisible(z0, z)) {
        const half0 = width0 * SPACE.LANE_WIDTH * 0.5;
        const half = width * SPACE.LANE_WIDTH * 0.5;
        if (this.shadowRect) {
          const s0 = half0 * calcAirHeightTaper(y0);
          const s1 = half * calcAirHeightTaper(y);
          this.airModels.pushStrip(
            this.shadowRect, x0 - s0, x0 + s0, 0, z0, 0, 1, x - s1, x + s1, 0, z, 0, 1,
            0.5, AIR_SHADOW_ALPHA, NOTE_LAYER.SHADOW,
          );
        }
        if (roofRect) {
          const r0 = half0 * AIR_SLIDE_ROOF_WIDTH;
          const r1 = half * AIR_SLIDE_ROOF_WIDTH;
          const u0 = 0.5 + (lane0 - laneOrigin) * AIR_SLIDE_ROOF_U_PER_LANE;
          const u1 = 0.5 + (lane - laneOrigin) * AIR_SLIDE_ROOF_U_PER_LANE;
          this.airModels.pushStrip(
            roofRect,
            x0 - r0, x0 + r0, y0, z0, u0, u0 + width0 * AIR_SLIDE_ROOF_U_PER_LANE,
            x - r1, x + r1, y, z, u1, u1 + width * AIR_SLIDE_ROOF_U_PER_LANE,
            0.5, roofAlpha, NOTE_LAYER.LINE,
          );
        }
        this.airLine(lineRect, AIR_LINE_HALF_WIDTH, 0.5, lineAlpha, x0, y0, z0, x, y, z);
      }
      x0 = x;
      y0 = y;
      z0 = z;
      lane0 = lane;
      width0 = width;
    }
  }
}
