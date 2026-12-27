import {
  MS_PER_FRAME, SCORE_RANK_THRESHOLDS, resolveScoreRank, resultRecord,
  type SimulationSnapshot, type summarizeResultJudgements,
} from '@muniplay/core';
import { loadCanvasAtlas, prepareCanvasImage } from '../assets/asset-pack.js';
import type { GameAssetPack, HudClipSheet } from '../types.js';
import { HudClip, sampleClipTrack } from './clip-player.js';
import type { HudClipAtlas } from './clip-atlas.js';
import { createSurface } from './bitmap-font.js';
import type { ArcadeHudFrameState, ArcadeHudSkill, ArcadeHudSongInfo, IArcadeHudRenderer } from './types.js';

type ResultContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const WIDTH = 1920;
const HEIGHT = 1080;
const SCORE_PALETTE = [0, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 4, 4, 4]; // bb0a90
export const RESULT_BANNER_FRAME = 90;
export const RESULT_SCORE_FRAME = 270;
export const RESULT_SCORE_ROLL_FRAMES = 40; // L_Result_score/A_score_in
export const RESULT_RANK_FRAME = RESULT_SCORE_FRAME + 60; // L_Result_score_Mask/A_score_in, cf4b8e
export const RESULT_AWARDS_FRAME = RESULT_RANK_FRAME + 60; // cf5360: 1000 ms
const COMBO_AWARD_FRAMES = 73;
const CLEAR_AWARD_FRAMES = 63;
const GRADES = ['critical', 'justice', 'attack', 'miss'];
const GRADE_LABELS = ['JUSTICE CRITICAL', 'JUSTICE', 'ATTACK', 'MISS'];
const TIMING = ['fastCritical', 'fastJustice', 'fastAttack', 'lateCritical', 'lateJustice', 'lateAttack'];
const NOTE_LABELS = ['TAP', 'HOLD', 'SLIDE', 'AIR', 'FLICK'];
const CLEAR_LAMPS: Partial<Record<ArcadeHudSkill, string>> = {
  hard: 'clearLamp3', brave: 'clearLamp4', absolute: 'clearLamp5', catastrophy: 'clearLamp7',
};
const SKILL_BANDS: Partial<Record<ArcadeHudSkill, number>> = { hard: 1, brave: 2, absolute: 3, catastrophy: 4 };
const CLEAR_LABELS: Partial<Record<ArcadeHudSkill, string>> = {
  hard: 'HARD', brave: 'BRAVE', absolute: 'ABSOLUTE', catastrophy: 'CATASTROPHY',
};

export interface ResultLabels {
  score: string;
  best: string;
  newRecord: string;
  combo: string;
  skill: string;
  clear: string;
  failed: string;
  notes: string;
}

const DEFAULT_LABELS: ResultLabels = {
  score: 'SCORE', best: 'BEST SCORE', newRecord: 'NEW RECORD', combo: 'MAX COMBO',
  skill: 'SKILL', clear: 'CLEAR', failed: 'FAILED', notes: 'NOTES',
};

export interface ResultScreenData {
  snapshot: SimulationSnapshot;
  song: ArcadeHudSongInfo;
  hud?: { renderer: IArcadeHudRenderer; state: ArcadeHudFrameState };
  character?: CanvasImageSource | null;
  skillLimit?: number;
  skill?: ArcadeHudSkill;
  previousBest?: number;
  recordEligible?: boolean;
  detail: ReturnType<typeof summarizeResultJudgements>;
}

interface ResultSheet extends HudClipSheet {
  scoreDigits: number[][];
  digitAdvance: number;
  commaWidth: number;
  digitHeight: number;
  scoreWidth: number;
  dimmerColor: number[];
  backgroundPlate: number;
  characterMask?: number | null;
  bars?: Record<string, number[]>;
  scoreMask?: number[];
}

function closeImage(image: CanvasImageSource | undefined): void {
  if (image && 'close' in image) image.close();
}

function closeImages(images: CanvasImageSource[]): void {
  for (const image of images) closeImage(image);
  images.length = 0;
}

async function compileResult(sheet: ResultSheet, atlas: HudClipAtlas, names: string[],
  signal: AbortSignal): Promise<Record<string, HudClip>> {
  let w = 0;
  let h = 0;
  for (const name of names) {
    for (const node of sheet.clips[name].nodes) {
      if (node.mask) {
        w = Math.max(w, node.w ?? 0);
        h = Math.max(h, node.h ?? 0);
        for (const box of node.mask) {
          w = Math.max(w, Math.ceil(box[2] - box[0]));
          h = Math.max(h, Math.ceil(box[3] - box[1]));
        }
      }
    }
  }
  const surface = w && h ? createSurface(w, h) : null;
  const ctx = surface?.getContext('2d') as ResultContext | null | undefined;
  const scratch = surface && ctx ? { surface, ctx } : null;
  const clips: Record<string, HudClip> = {};
  for (let i = 0; i < names.length && !signal.aborted; i++) {
    const name = names[i];
    clips[name] = new HudClip(sheet.clips[name], atlas.rects, undefined, scratch, atlas);
    // Rank clips can contain hundreds of casts. Yield between compilation batches,
    // outside the result RAF, so asset preparation does not block the first draw.
    if (i % 4 === 3) await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return clips;
}

/** Right-align the visible CNUM run without counting the last glyph's tracking. */
export function resultScoreStart(text: string, width: number, digitAdvance: number,
  commaWidth: number, digitWidth: number): number {
  let extent = digitWidth;
  for (let i = 0; i + 1 < text.length; i++) {
    extent += text.charCodeAt(i) === 44 ? commaWidth : digitAdvance;
  }
  return width - extent;
}

export function resultAvatarAction(rankIndex: number, interrupted: boolean): string {
  // cef440 maps result context to CommonAvatarObject action indices 0x1c..0x1e/0x24.
  return interrupted ? 'resultInterrupted' : rankIndex >= 12 ? 'resultSSS'
    : rankIndex >= 8 ? 'resultS' : 'resultAAA';
}

const DIM_COLORS = Array.from({ length: 256 }, (_, i) => `rgb(${i},${i},${i})`);
const INTEGER = new Intl.NumberFormat('en-US');
const NORMAL_FONT = '700 24px system-ui';
const TITLE_FONT = '800 36px system-ui';
const LARGE_FONT = '900 130px system-ui';

/** The result pack is fetched on entry and released on exit. Drawing stays on the 2D HUD canvas. */
export class ResultScreen {
  private readonly ctx: CanvasRenderingContext2D;
  private request: AbortController | null = null;
  private images: CanvasImageSource[] = [];
  private loadingImages: CanvasImageSource[] | null = null;
  private sheet: ResultSheet | null = null;
  private clips: Record<string, HudClip> | null = null;
  private labels = DEFAULT_LABELS;
  private data: ResultScreenData | null = null;
  private character: CanvasImageSource | null = null;
  private maskedCharacter: ReturnType<typeof createSurface> = null;
  private details = false;
  private start = 0;
  private frame = 0;
  private raf: number | null = null;
  private lastPaintMs = NaN;
  refreshHz = 0;
  private cueMask = 0;
  private clearFrame = 0;
  private judgesFrame = 0;
  private rank = 'D';
  private rankClip = 'rank_d';
  private avatarAction = 'resultAAA';
  private scoreStart = 0;
  private clearClip = 'clearLamp2';
  private awardClip = '';
  private palette = 0;
  private isNew = false;
  private values: Record<string, string> = {};
  private readonly noteValues: string[] = [];
  private readonly timingFill: Record<string, number> = {};
  private counting: string[] = [];
  private readonly params = { difficulty: 0, track: 1, norm: 0, paintRole: this.paintRole.bind(this) };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onCue: (cue: 'resultScore' | 'resultRank') => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Result screen requires Canvas2D');
    this.ctx = ctx;
  }

  get visible(): boolean { return this.data !== null; }

  show(data: ResultScreenData, pack: GameAssetPack | null, labels?: ResultLabels): void {
    this.hide();
    const jacket = prepareCanvasImage(data.song.jacketImage);
    this.data = jacket === data.song.jacketImage ? data : { ...data, song: { ...data.song, jacketImage: jacket } };
    this.labels = labels ?? DEFAULT_LABELS;
    this.character = prepareCanvasImage(data.character === undefined
      ? pack?.hudTextures.chara_mate_main ?? pack?.hudTextures.chara_main ?? null
      : data.character);
    const s = data.snapshot;
    const rank = resolveScoreRank(s.score);
    this.rank = rank;
    this.rankClip = 'rank_' + rank.toLowerCase().replace('+', '_plus');
    const rankIndex = SCORE_RANK_THRESHOLDS.findIndex(row => row.rank === rank);
    this.palette = SCORE_PALETTE[rankIndex];
    this.avatarAction = resultAvatarAction(rankIndex, !!s.skillFailed || s.trackSkipped);
    this.clearClip = (data.skill ? CLEAR_LAMPS[data.skill] : undefined) ?? 'clearLamp2';
    // HudClip's difficulty selector also selects a PAT crop on the skill card.
    this.params.difficulty = (data.skill ? SKILL_BANDS[data.skill] : undefined) ?? 0;
    this.awardClip = s.lamp === 'FC' || s.lamp === 'AJ' || s.lamp === 'AJC' ? s.lamp.toLowerCase() : '';
    this.clearFrame = RESULT_AWARDS_FRAME + (this.awardClip ? COMBO_AWARD_FRAMES : 0);
    this.judgesFrame = this.clearFrame + (s.cleared ? CLEAR_AWARD_FRAMES : 0);
    const { previousBest, difference, isNew } = resultRecord(s.score, data.previousBest, !!data.recordEligible);
    this.isNew = isNew;
    this.values = {
      best: previousBest === undefined ? '' : INTEGER.format(previousBest),
      difference: difference === undefined ? '' : (difference > 0 ? '+' : '') + INTEGER.format(difference),
      combo: INTEGER.format(s.maxCombo),
      skill: s.skillRemaining === undefined ? '–'
        : data.skillLimit === undefined ? INTEGER.format(s.skillRemaining) : `${s.skillRemaining}/${data.skillLimit}`,
      skillRemaining: s.skillRemaining === undefined || data.skillLimit === undefined ? '' : INTEGER.format(s.skillRemaining),
      skillSlash: s.skillRemaining !== undefined && data.skillLimit !== undefined ? '/' : '',
      skillLimit: s.skillRemaining === undefined ? '–' : data.skillLimit === undefined
        ? INTEGER.format(s.skillRemaining) : INTEGER.format(data.skillLimit),
      critical: INTEGER.format(s.counts.jcr + s.counts.jhv),
      justice: INTEGER.format(s.counts.jus), attack: INTEGER.format(s.counts.atk), miss: INTEGER.format(s.counts.mis),
      fast: INTEGER.format(s.counts.fast), late: INTEGER.format(s.counts.late),
    };
    for (let col = 0; col < GRADES.length; col++) {
      for (let row = 0; row < NOTE_LABELS.length; row++) {
        const i = col * NOTE_LABELS.length + row;
        this.values['note' + i] = this.noteValues[i] = INTEGER.format(data.detail.notes[row][col]);
      }
    }
    for (let i = 0; i < TIMING.length; i++) {
      this.values[TIMING[i]] = INTEGER.format(i < 3 ? data.detail.fast[i] : data.detail.late[i - 3]);
    }
    // cf0810–cf08c3 normalizes seven bar heights to the largest count.
    const { fast, late } = data.detail;
    const bars = [late[2], late[1], late[0], s.counts.jhv, fast[0], fast[1], fast[2]];
    const peak = Math.max(1, ...bars);
    for (let i = 0; i < bars.length; i++) {
      this.timingFill['timingBar' + i] = bars[i] ? Math.max(3, Math.trunc(1000 * bars[i] / peak)) / 1000 : 0;
    }
    this.counting = Array.from({ length: RESULT_SCORE_ROLL_FRAMES + 1 },
      (_, i) => INTEGER.format(Math.floor(s.score * i / RESULT_SCORE_ROLL_FRAMES)));
    this.lastPaintMs = this.start = performance.now();
    this.frame = 0;
    this.cueMask = 0;
    this.draw();
    this.raf = requestAnimationFrame(this.tick);
    const asset = pack?.manifest.result;
    if (asset && pack) {
      const request = this.request = new AbortController();
      setTimeout(() => {
        if (!request.signal.aborted) void this.load(pack.baseUrl, asset, request);
      }, 0);
    }
  }

  hide(): void {
    this.request?.abort();
    this.request = null;
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.refreshHz = 0;
    if (this.data) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.data = null;
    this.character = this.maskedCharacter = null;
    this.details = false;
    this.clips = null;
    this.sheet = null;
    if (this.loadingImages) closeImages(this.loadingImages);
    this.loadingImages = null;
    closeImages(this.images);
  }

  setLabels(labels: ResultLabels): void {
    this.labels = labels;
    this.redraw();
  }

  setDetails(visible: boolean): void {
    this.details = visible;
    if (visible && this.frame < this.judgesFrame) {
      this.start = performance.now() - this.judgesFrame * MS_PER_FRAME;
      this.frame = this.judgesFrame;
      this.cueMask = 3;
    }
    this.redraw();
  }

  redraw(): void {
    if (this.data) this.draw();
  }

  private async load(baseUrl: string, asset: NonNullable<GameAssetPack['manifest']['result']>,
    request: AbortController): Promise<void> {
    const files = asset.pages;
    if (!files?.length) return;
    const root = baseUrl.replace(/\/+$/, '');
    const resolve = (path: string) => (root ? root + '/' : '') + path.replace(/^\/+/, '');
    const images: CanvasImageSource[] = [];
    this.loadingImages = images;
    let keep = false;
    try {
      const response = await fetch(resolve(asset.metadata), { signal: request.signal });
      if (!response.ok) return;
      const sheet = await response.json() as ResultSheet;
      const data = this.data;
      if (request.signal.aborted || !data || !sheet.clips?.background || !sheet.scoreDigits || !sheet.scoreWidth) return;
      const outcome = data.snapshot.cleared ? 'clear' : 'failed';
      const names = ['background', outcome, outcome + 'Effect', 'character', 'avatarPosition',
        'scoreCard', 'score', 'rankCard', this.rankClip, 'combo', 'skill', 'judges', 'details'];
      if (this.values.best) names.push('best');
      if (this.isNew) names.push('record');
      if (data.snapshot.cleared) names.push(this.clearClip);
      if (this.awardClip) names.push(this.awardClip);

      const needed = new Map<number, Set<number>>();
      const need = (id: number) => {
        const page = sheet.sprites[id][4];
        let sprites = needed.get(page);
        if (!sprites) needed.set(page, sprites = new Set());
        sprites.add(id);
      };
      for (const name of names) {
        for (const node of sheet.clips[name].nodes) {
          (node.s ?? node.frames)?.forEach(need);
          node.glow?.forEach(glow => need(glow.s));
          if (node.maskSprite !== undefined) need(node.maskSprite);
        }
      }
      const digits = sheet.scoreDigits[this.palette];
      digits.forEach(need);
      for (const bar of Object.values(sheet.bars ?? {})) need(bar[0]);
      if (sheet.characterMask != null && this.character) need(sheet.characterMask);
      need(sheet.backgroundPlate);
      const rects = sheet.sprites.slice();
      const atlas: HudClipAtlas = { pages: images, rects, pageBySprite: new Uint16Array(rects.length) };
      for (const [page, sprites] of needed) {
        if (request.signal.aborted) return;
        const ids = [...sprites];
        const prepared = await loadCanvasAtlas(resolve(files[page]), ids.map(id => rects[id]), request.signal);
        if (!prepared) return;
        const offset = images.length;
        images.push(...prepared.pages);
        if (request.signal.aborted) return;
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          const source = offset + prepared.pageBySprite[i];
          atlas.pageBySprite[id] = source;
          rects[id] = [...prepared.rects[i].slice(0, 4), source, ...rects[id].slice(5)];
        }
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      sheet.sprites = rects;
      const clips = await compileResult(sheet, atlas, names, request.signal);
      if (request.signal.aborted) return;
      this.maskCharacter(sheet, images);
      this.scoreStart = resultScoreStart(this.counting[RESULT_SCORE_ROLL_FRAMES], sheet.scoreWidth,
        sheet.digitAdvance, sheet.commaWidth, sheet.sprites[digits[0]][2]);
      this.sheet = sheet;
      this.clips = clips;
      this.images = images;
      keep = true;
    } catch {
      // An older or incomplete pack uses the vector result.
    } finally {
      if (this.loadingImages === images) this.loadingImages = null;
      if (!keep) closeImages(images);
    }
  }

  private maskCharacter(sheet: ResultSheet, pages: CanvasImageSource[]): void {
    if (!this.character || sheet.characterMask == null) return;
    const r = sheet.sprites[sheet.characterMask];
    const surface = createSurface(1080, 1080);
    const ctx = surface?.getContext('2d') as ResultContext | null | undefined;
    if (!ctx) return;
    ctx.drawImage(this.character, 0, 0, 1080, 1080);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(pages[r[4]], r[0], r[1], r[2], r[3], 0, 0, 1080, 1080);
    this.maskedCharacter = surface;
  }

  private readonly tick = (now: number): void => {
    this.raf = null;
    if (!this.data) return;
    const frame = Math.max(this.frame, Math.floor((now - this.start) / MS_PER_FRAME));
    if (frame >= RESULT_SCORE_FRAME && !(this.cueMask & 1)) {
      this.cueMask |= 1;
      this.onCue('resultScore');
    }
    if (frame >= RESULT_RANK_FRAME && !(this.cueMask & 2)) {
      this.cueMask |= 2;
      this.onCue('resultRank');
    }
    if (!this.data) return;
    if (frame !== this.frame) {
      this.frame = frame;
      if (now > this.lastPaintMs) this.refreshHz = 1000 / (now - this.lastPaintMs);
      this.lastPaintMs = now;
      this.draw();
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private clip(key: string, frame: number): void {
    const clip = this.clips?.[key];
    if (clip && frame >= 0) {
      clip.draw(this.ctx, Math.min(frame, clip.length), this.params, null, this.ctx.globalAlpha);
    }
  }

  private draw(): void {
    const data = this.data!;
    const { ctx, frame } = this;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#e7f8f8';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.clips) {
      const banner = frame - RESULT_BANNER_FRAME;
      const bg = this.clips.background.length;
      const cleared = data.snapshot.cleared;
      this.clip('background', bg ? frame % bg : 0);
      const effect = cleared ? 'clearEffect' : 'failedEffect';
      if (banner < this.clips[effect].length) this.clip(effect, banner);
      this.clip('character', banner);
      this.clip(cleared ? 'clear' : 'failed', banner);
      this.clip('avatarPosition', frame - RESULT_SCORE_FRAME);
      if (this.details) {
        this.clip('details', 0);
      } else {
        this.clip('scoreCard', frame - RESULT_SCORE_FRAME);
        this.clip('rankCard', frame - RESULT_RANK_FRAME);
        this.clip(this.rankClip, frame - RESULT_RANK_FRAME);
        this.clip('skill', frame - RESULT_SCORE_FRAME);
        this.clip('combo', frame - RESULT_SCORE_FRAME);
        this.clip('judges', frame - this.judgesFrame);
        if (cleared) this.clip(this.clearClip, frame - this.clearFrame);
        if (this.awardClip) this.clip(this.awardClip, frame - RESULT_AWARDS_FRAME);
      }
    } else {
      this.drawFallback();
      const avatarAge = frame - RESULT_SCORE_FRAME;
      const hud = data.hud;
      if (hud?.renderer.renderResultAvatar && avatarAge >= 0) {
        ctx.save();
        // CommonAvatar_Position_00/A_in_Default: center + Avatar_POS + REF_Avatar.
        ctx.translate(234, 904);
        ctx.scale(0.88, 0.88);
        ctx.globalAlpha = Math.min(1, avatarAge / 10);
        hud.renderer.renderResultAvatar(ctx, hud.state, this.avatarAction, avatarAge);
        ctx.restore();
      }
    }
    const hud = data.hud;
    if (hud?.renderer.renderResultHeader) hud.renderer.renderResultHeader(ctx, hud.state);
    else this.drawSong(data.song);
  }

  private drawSong(song: ArcadeHudSongInfo): void {
    this.box(316, 12, 1200, 104, '#fff');
    if (song.jacketImage) this.ctx.drawImage(song.jacketImage, 328, 20, 88, 88);
    this.text(song.title, song.jacketImage ? 432 : 336, 62, 'left', '#14244f', TITLE_FONT, 1038);
    this.text(song.artist, song.jacketImage ? 432 : 336, 95, 'left', '#405078', NORMAL_FONT, 780);
    this.text(song.levelDisplay ?? song.difficultyName ?? '', 1492, 95, 'right', '#5641a0');
  }

  private paintRole(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, role: string): void {
    if (role === 'backBlur') {
      this.paintBackgroundBlur(ctx);
    } else if (role === 'dimmer') {
      const frame = this.frame - RESULT_BANNER_FRAME;
      const level = Math.round(sampleClipTrack(this.sheet!.dimmerColor, frame));
      this.box(-WIDTH / 2, -HEIGHT / 2, WIDTH, HEIGHT, DIM_COLORS[level]);
    } else if (role === 'resultAvatar') {
      const hud = this.data?.hud;
      if (hud) hud.renderer.renderResultAvatar?.(ctx, hud.state, this.avatarAction, this.frame - RESULT_SCORE_FRAME);
    } else if (role === 'character') {
      const art = this.maskedCharacter ?? this.character;
      if (art) ctx.drawImage(art, -540, -540, 1080, 1080);
    } else if (role === 'score') {
      const age = this.frame - RESULT_SCORE_FRAME;
      const mask = this.sheet?.scoreMask;
      if (mask && age < mask[mask.length - 5]) {
        // L_Result_score_Mask reveal. Use its animated right edge in score-link space.
        ctx.save();
        ctx.beginPath();
        ctx.rect(-WIDTH, -HEIGHT, WIDTH + sampleClipTrack(mask, age), 2 * HEIGHT);
        ctx.clip();
        this.clip('score', age);
        ctx.restore();
      } else {
        this.clip('score', age);
      }
      if (this.values.best) this.clip('best', age);
      if (this.isNew) this.clip('record', this.frame - RESULT_RANK_FRAME);
    } else if (role === 'digits') {
      this.paintDigits(ctx);
    } else if (this.sheet?.bars?.[role]) {
      const bar = this.sheet.bars[role];
      const ratio = this.timingFill[role];
      if (ratio > 0) {
        const r = this.sheet.sprites[bar[0]];
        const height = bar[2] * ratio;
        const sourceHeight = r[3] * ratio;
        ctx.drawImage(this.images[r[4]], r[0], r[1] + r[3] - sourceHeight, r[2], sourceHeight,
          -bar[1] / 2, -height, bar[1], height);
      }
    } else {
      const value = this.values[role];
      if (value) {
        const color = role === 'best' || role === 'difference' || role === 'combo' || role === 'skillRemaining' || role === 'skillLimit' || role === 'skillSlash'
          ? '#332273' : '#fff';
        this.text(value, 0, 0, role === 'skillSlash' ? 'center' : 'right', color);
      }
    }
  }

  private get scoreText(): string {
    return this.counting[Math.min(RESULT_SCORE_ROLL_FRAMES, this.frame - RESULT_SCORE_FRAME)];
  }

  private paintDigits(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    const sheet = this.sheet!;
    const digits = sheet.scoreDigits[this.palette] ?? sheet.scoreDigits[0];
    const score = this.counting[RESULT_SCORE_ROLL_FRAMES];
    let x = this.scoreStart;
    for (let i = 0; i < score.length; i++) {
      const code = score.charCodeAt(i) - 48;
      const comma = code < 0;
      const r = sheet.sprites[digits[comma ? 10 : code]];
      ctx.drawImage(this.images[r[4]], r[0], r[1], r[2], r[3], x, sheet.digitHeight - r[3], r[2], r[3]);
      // addd60–ade036 adds tracking after each glyph unless the next
      // character is a comma/dot or this is the last glyph. A comma keeps
      // its own 42 px cell width but takes the normal tracking afterwards.
      x += i + 1 < score.length && score.charCodeAt(i + 1) !== 44
        ? r[2] + sheet.digitAdvance - sheet.sprites[digits[0]][2] : r[2];
    }
  }

  private paintBackgroundBlur(ctx: ResultContext): void {
    const r = this.sheet!.sprites[this.sheet!.backgroundPlate];
    const plate = this.images[r[4]];
    const opacity = ctx.globalAlpha;
    const tap = opacity / 5;
    // DefaultPEDofSmallBlurVS.cg 30–31 and PS.cg 24–37: centre and four
    // diagonal half-texel taps. The composite background plate is opaque.
    for (let i = 0; i < 4; i++) {
      ctx.globalAlpha = tap / (1 - (3 - i) * tap);
      const x = (i & 1) - 0.5;
      const y = (i >> 1) - 0.5;
      ctx.drawImage(plate, r[0], r[1], r[2], r[3], x - WIDTH / 2, y - HEIGHT / 2, WIDTH, HEIGHT);
    }
    ctx.globalAlpha = opacity;
  }

  private box(x: number, y: number, w: number, h: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, w, h);
  }

  private text(text: string, x: number, y: number, align: CanvasTextAlign, color: string,
    font = NORMAL_FONT, width = WIDTH): void {
    const { ctx } = this;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, width);
  }

  private drawFallback(): void {
    const { ctx, labels, frame } = this;
    const s = this.data!.snapshot;
    const ink = '#332273';
    this.box(0, 258, WIDTH, 660, '#c8e8ee');
    if (frame >= RESULT_BANNER_FRAME && frame < RESULT_SCORE_FRAME) {
      this.text(s.cleared ? labels.clear : labels.failed, 960, 540, 'center', ink, LARGE_FONT);
    }
    if (this.character && frame >= RESULT_SCORE_FRAME - 30) ctx.drawImage(this.character, 1151, 177, 918, 918);
    if (frame < RESULT_SCORE_FRAME) return;
    if (!this.details) {
      this.box(316, 263, 620, 240, '#fff');
      this.text(labels.score, 340, 302, 'left', ink, TITLE_FONT);
      this.text(this.scoreText, 340, 415, 'left', ink, LARGE_FONT, 560);
      if (frame >= RESULT_RANK_FRAME) {
        this.text(this.rank, 1168, 415, 'center', ink, LARGE_FONT);
        if (this.values.best) {
          this.text(labels.best, 340, 475, 'left', ink);
          this.text(this.values.best, 742, 475, 'right', ink);
          this.text(this.values.difference, 910, 475, 'right', ink);
        }
        if (this.isNew) this.text(labels.newRecord, 900, 302, 'right', '#7e2455');
      }
      this.text(labels.skill, 327, 530, 'left', ink);
      this.text(this.values.skill, 602, 530, 'right', ink);
      this.text(labels.combo, 632, 530, 'left', ink);
      this.text(this.values.combo, 916, 530, 'right', ink);
      if (frame >= this.clearFrame) {
        const skill = this.data!.skill;
        const clear = (skill ? CLEAR_LABELS[skill] : undefined) ?? labels.clear;
        this.text(s.cleared ? clear : labels.failed, 340, 574, 'left', ink);
      }
      if (this.awardClip && frame >= RESULT_AWARDS_FRAME) {
        this.text(this.awardClip === 'fc' ? 'FULL COMBO' : this.awardClip === 'ajc' ? 'ALL JUSTICE CRITICAL' : 'ALL JUSTICE',
          772, 574, 'center', ink);
      }
    }
    if (frame < this.judgesFrame) return;
    this.box(this.details ? 320 : 612, 609, this.details ? 980 : 316, 250, ink);
    if (this.details) this.drawFallbackDetails();
    else {
      for (let i = 0; i < GRADES.length; i++) {
        this.text(GRADE_LABELS[i], 624, 643 + i * 45, 'left', '#fff', NORMAL_FONT, 230);
        this.text(this.values[GRADES[i]], 910, 643 + i * 45, 'right', '#fff');
      }
    }
    this.text('FAST', 622, 831, 'left', '#fff');
    this.text(this.values.fast, 760, 831, 'right', '#fff');
    this.text('LATE', 774, 831, 'left', '#fff');
    this.text(this.values.late, 920, 831, 'right', '#fff');
  }

  private drawFallbackDetails(): void {
    this.text(this.labels.notes, 342, 633, 'left', '#fff');
    this.text('JC', 552, 633, 'right', '#fff');
    for (let j = 1; j < GRADES.length; j++) {
      this.text(GRADE_LABELS[j], 552 + j * 131, 633, 'right', '#fff');
    }
    for (let i = 0; i < NOTE_LABELS.length; i++) {
      this.text(NOTE_LABELS[i], 342, 662 + i * 32, 'left', '#fff');
      for (let j = 0; j < GRADES.length; j++) {
        this.text(this.noteValues[j * NOTE_LABELS.length + i], 552 + j * 131, 662 + i * 32, 'right', '#fff');
      }
    }
    this.text('JC / JUSTICE / ATTACK', 963, 633, 'left', '#fff');
    for (let i = 0; i < 3; i++) {
      this.text(this.values[TIMING[i]], 1000 + i * 115, 702, 'right', '#fff');
      this.text(this.values[TIMING[i + 3]], 1000 + i * 115, 764, 'right', '#fff');
    }
    this.text('FAST', 1278, 702, 'right', '#fff');
    this.text('LATE', 1278, 764, 'right', '#fff');
  }
}
