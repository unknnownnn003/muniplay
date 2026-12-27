import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_SKILLS, buildSkillRuntime, DEFAULT_PLAY_OPTIONS, type SimulationSnapshot } from '@muniplay/core';
import {
  ArcadeHudRenderer,
  MARQUEE_PAUSE_MS,
  MARQUEE_SPEED_PX_PER_SEC,
  TOTAL_GAUGE_STOCK_BOXES,
  clearBodyAlpha,
  hideBodyAlpha,
  lightHidePixels,
  lightClearPixels,
  computeAvatarBobOffset,
  computeGaugeState,
  computeGaugeVisualStateFromPoints,
  computeMarqueeOffset,
  resolveDifficultyRowY,
  resolveGaugeSpec,
  type ClearGaugeVisualState,
} from '../src/hud/arcade-hud.js';
import type { ArcadeHudFrameState } from '../src/hud/types.js';
import type { GameAssetPack } from '../src/types.js';

interface DrawImageCall {
  img: unknown;
  args: number[];
}

interface MockCanvas2D {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  drawCalls: DrawImageCall[];
  transforms: number[][];
  fillTexts: Array<{ text: string; x: number; y: number }>;
  clearRectCount: number;
  measureTextCount: number;
  createGradientCount: number;
  resetCounts(): void;
}

function createMockCanvas2D(width = 1920, height = 1080, operations?: string[]): MockCanvas2D {
  const drawCalls: DrawImageCall[] = [];
  const transforms: number[][] = [];
  const fillTexts: Array<{ text: string; x: number; y: number }> = [];
  let clearRectCount = 0;
  let measureTextCount = 0;
  let createGradientCount = 0;

  const mockGradient = {
    addColorStop: () => {},
  };

  const methods = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      transforms.push([a, b, c, d, e, f]);
    },
    clearRect() {
      clearRectCount++;
    },
    drawImage(img: unknown, ...args: number[]) {
      drawCalls.push({ img, args });
    },
    fillRect() {},
    strokeRect() {},
    fillText(text: string, x: number, y: number) {
      fillTexts.push({ text, x, y });
    },
    strokeText() {},
    measureText(text: string) {
      measureTextCount++;
      return { width: text.length * 14 };
    },
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    rect() {},
    clip() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    fill() {},
    stroke() {},
    translate() {},
    scale() {},
    rotate() {},
    createLinearGradient() {
      createGradientCount++;
      return mockGradient;
    },
  } as unknown as CanvasRenderingContext2D;
  const ctx = operations ? new Proxy(methods, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        operations.push(String(key));
        return value.apply(target, args);
      };
    },
  }) : methods;

  const canvas = {
    width,
    height,
    getContext: (type: string) => (type === '2d' ? ctx : null),
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    ctx,
    drawCalls,
    transforms,
    fillTexts,
    get clearRectCount() {
      return clearRectCount;
    },
    get measureTextCount() {
      return measureTextCount;
    },
    get createGradientCount() {
      return createGradientCount;
    },
    resetCounts() {
      if (operations) operations.length = 0;
      drawCalls.length = 0;
      transforms.length = 0;
      fillTexts.length = 0;
      clearRectCount = 0;
      measureTextCount = 0;
      createGradientCount = 0;
    },
  };
}

function createMockAssetPack(): { pack: GameAssetPack; tags: Record<string, { id: string }> } {
  const keys = [
    'playing_00',
    'playing_01',
    'frame_mate',
    'frame_verse',
    'frame_sun',
    'common_01',
    'common_rating',
    'title_rank_00',
    'skill_data_00',
    'chara_bust',
    'chara_icon',
    'nameplate',
    'chara_mate_bust',
    'chara_mate_icon',
    'avatar_body',
    'avatar_skin',
    'avatar_face',
    'chara_base',
  ];
  const tags: Record<string, { id: string }> = {};
  const hudTextures: Record<string, CanvasImageSource> = {};
  for (const k of keys) {
    const tag = { id: k };
    tags[k] = tag;
    hudTextures[k] = tag as unknown as CanvasImageSource;
  }

  const pack = {
    hudTextures,
  } as unknown as GameAssetPack;

  return { pack, tags };
}

function createBaseSnapshot(overrides?: Partial<SimulationSnapshot>): SimulationSnapshot {
  return {
    mode: 'autoplay',
    curFrame: 600,
    curMs: 10_000,
    score: 985_420,
    ceilingScore: 1_009_200,
    maxScore: 1_010_000,
    combo: 312,
    maxCombo: 312,
    rank: 'S',
    lamp: 'NONE',
    gauge: 0.15,
    cleared: false,
    trackSkipped: false,
    judgedCount: 312,
    totalCount: 800,
    counts: { jhv: 250, jcr: 40, jus: 18, atk: 3, mis: 1, fast: 12, late: 9 },
    holdLoopActive: false,
    slideLoopActive: false,
    airHoldLoopActive: false,
    finished: false,
    ...overrides,
  };
}

function createBaseFrameState(overrides?: Partial<ArcadeHudFrameState>): ArcadeHudFrameState {
  return {
    curFrame: 600,
    curMs: 10_000,
    options: { ...DEFAULT_PLAY_OPTIONS, speed: 10.25, mirror: false },
    snapshot: createBaseSnapshot(),
    song: {
      musicId: 3078,
      title: '星界のプレアデス',
      artist: "Snail's House",
      difficultyId: 3,
      difficultyName: 'MASTER',
      level: 13,
      levelDecimal: 70,
      trackNumber: 1,
    },
    profile: {
      playerName: 'MUNIPLAY',
      playerLevel: 99,
      rating: 17.25,
      trophyText: 'CHUNITHM MATE',
      trophyRarity: 'rainbow',
      frameTheme: 'mate',
      showCharacterWing: true,
    },
    ...overrides,
  };
}

function createHudCacheFrame(): ArcadeHudFrameState {
  const state = createBaseFrameState();
  state.song.title = 'A long scrollable song title with more than one line of text';
  state.profile!.ticketName = 'A long ticket name';
  state.profile!.avatarTextures = { item: {} as CanvasImageSource, back: {} as CanvasImageSource };
  state.snapshot.skillRemaining = 12;
  return state;
}

function mockOffscreenCanvases() {
  const surfaces = new Map<unknown, { mock: MockCanvas2D; calls: string[] }>();
  vi.stubGlobal('OffscreenCanvas', function (width: number, height: number) {
    const calls: string[] = [];
    const mock = createMockCanvas2D(width, height, calls);
    surfaces.set(mock.canvas, { mock, calls });
    return mock.canvas;
  });
  return surfaces;
}

describe('ArcadeHudRenderer reduced drawing', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the original full-quality Canvas2D call sequence', () => {
    const calls: string[] = [];
    const mock = createMockCanvas2D(1280, 720, calls);
    const { pack } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const state = createHudCacheFrame();
    hud.render(state);
    mock.resetCounts();
    hud.render(state);
    const lines: string[] = [];
    for (let i = 0; i < calls.length; i += 12) lines.push(calls.slice(i, i + 12).join(' '));
    expect(lines.join('\n')).toMatchInlineSnapshot(`
      "setTransform clearRect setTransform drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage fillRect drawImage drawImage drawImage drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage fillRect beginPath arc arc fill fillRect fillRect beginPath
      moveTo lineTo lineTo lineTo closePath fill drawImage drawImage drawImage drawImage save beginPath
      rect clip save translate scale fillText restore save translate scale fillText restore
      restore save translate scale fillText restore drawImage drawImage drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage drawImage drawImage drawImage save translate scale drawImage drawImage
      drawImage restore drawImage save translate scale save translate rotate save drawImage restore
      drawImage drawImage translate drawImage drawImage drawImage drawImage drawImage save translate rotate drawImage
      translate rotate drawImage restore save translate rotate scale drawImage scale translate rotate
      drawImage restore restore restore save translate scale strokeText fillText restore drawImage drawImage
      drawImage drawImage drawImage drawImage drawImage save beginPath rect clip save translate scale
      fillText restore restore drawImage save translate scale fillText restore save beginPath rect
      clip translate save translate scale fillText restore restore drawImage drawImage drawImage drawImage
      drawImage drawImage drawImage drawImage drawImage drawImage drawImage"
    `);
    const baseline = calls.slice();
    mockOffscreenCanvases();
    hud.setReduced(true);
    hud.render(state);
    hud.setReduced(false);
    mock.resetCounts();
    hud.render(state);
    expect(calls).toEqual(baseline);
    hud.dispose();
  });

  it('blits static layers, keeps live digits, and measures calls across the avatar cadence', () => {
    const surfaces = mockOffscreenCanvases();
    const calls: string[] = [];
    const main = createMockCanvas2D(1280, 720, calls);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(main.canvas, { assetPack: pack });
    const state = createHudCacheFrame();
    state.song.title = 'Short';
    const counts = { full: [] as number[], reducedMain: [] as number[], reducedOffscreen: [] as number[] };
    hud.render(state);
    for (let i = 0; i < 4; i++) {
      main.resetCounts();
      state.curFrame++;
      hud.render(state);
      counts.full.push(calls.length);
    }
    hud.setReduced(true);
    hud.render(state);
    const allocated = surfaces.size;
    const avatar = main.drawCalls.find(c => c.args.length === 4 && c.args[0] === -256)!.img;
    for (let i = 0; i < 4; i++) {
      main.resetCounts();
      for (const { mock } of surfaces.values()) mock.resetCounts();
      state.curFrame++;
      state.curMs += 1000 / 60;
      state.snapshot.score++;
      state.snapshot.skillRemaining = 11 - i;
      hud.render(state);
      counts.reducedMain.push(calls.length);
      counts.reducedOffscreen.push([...surfaces.values()].reduce((total, s) => total + s.calls.length, 0));
      expect(main.drawCalls.filter(c => c.img === avatar)).toHaveLength(1);
      const score = main.drawCalls.filter(c => c.img === tags.playing_00 && c.args[1] === 124);
      expect(score.at(-1)?.args[0]).toBe(1186 + 25 * (state.snapshot.score % 10));
      expect(main.drawCalls.filter(c => c.img === tags.skill_data_00 && c.args[1] === 2014)).toHaveLength(i < 2 ? 2 : 1);
      expect(calls).not.toContain('save');
      expect(calls).not.toContain('clip');
      expect([...surfaces.values()].reduce((total, s) => total + s.mock.measureTextCount, main.measureTextCount)).toBe(0);
      expect(surfaces.size).toBe(allocated);
    }
    expect(counts).toMatchInlineSnapshot(`
      {
        "full": [
          201,
          201,
          201,
          201,
        ],
        "reducedMain": [
          46,
          46,
          45,
          45,
        ],
        "reducedOffscreen": [
          0,
          0,
          0,
          52,
        ],
      }
    `);
    // A title that does not fit keeps scrolling over the cached card.
    state.song.title = 'A long scrollable song title with more than one line of text';
    hud.render(state);
    main.resetCounts();
    hud.render(state);
    expect(calls).toContain('clip');
    hud.dispose();
  });

  it('refreshes dependent layers, invalidates on resize or pack replacement, and releases surfaces', () => {
    const surfaces = mockOffscreenCanvases();
    const main = createMockCanvas2D(1280, 720);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(main.canvas, { assetPack: pack });
    hud.setReduced(true);
    const state = createHudCacheFrame();
    state.song.worldsEnd = { tag: '狂', stars: 1 };
    hud.render(state);
    const layerAt = (x: number, width: number) => {
      const call = main.drawCalls.find(c => c.args.length === 4 && c.args[0] === x && c.args[2] === width)!;
      return surfaces.get(call.img)!.mock;
    };
    const header = layerAt(0, 1920);
    const name = layerAt(0, 576);
    const character = layerAt(0, 603);
    const avatar = layerAt(-256, 1024);
    const credits = layerAt(1472, 426);
    const layers = [header, name, character, avatar, credits];
    function refreshes(...expected: MockCanvas2D[]) {
      for (const layer of layers) layer.resetCounts();
      hud.render(state);
      expect(layers.filter(layer => layer.clearRectCount > 0)).toEqual(expected);
    }
    state.song.worldsEnd.stars = 7;
    refreshes(header);
    expect(header.drawCalls.find(c => c.img === tags.playing_00 && c.args[0] === 1590)?.args[2]).toBe(55);
    const jacket = {} as CanvasImageSource;
    state.song.jacketImage = jacket;
    state.options.mirror = true;
    refreshes(header);
    expect(header.drawCalls.some(c => c.img === jacket)).toBe(true);
    expect(header.drawCalls.some(c => c.img === tags.playing_00 && c.args[0] === 1187 && c.args[1] === 58)).toBe(true);
    state.profile!.playerName = 'NEW';
    refreshes(name);
    expect(name.fillTexts.some(c => c.text === 'ＮＥＷ')).toBe(true);
    const bust = {} as CanvasImageSource;
    state.profile!.characterBust = bust;
    refreshes(character);
    expect(character.drawCalls.some(c => c.img === bust)).toBe(true);
    const back = {} as CanvasImageSource;
    state.profile!.avatarTextures!.back = back;
    refreshes(avatar);
    expect(avatar.drawCalls.some(c => c.img === back)).toBe(true);
    state.profile!.credits = 3;
    refreshes(credits);
    expect(credits.fillTexts.some(c => c.text === 'CREDIT(S) : 3')).toBe(true);
    refreshes();

    hud.resize(960, 540);
    refreshes(...layers);
    expect(header.canvas.width).toBe(960);
    expect(character.canvas.height).toBe(152);
    hud.resize(960, 540);
    refreshes();
    const replacement = createMockAssetPack();
    hud.setAssetPack(replacement.pack);
    refreshes(...layers);
    expect(header.drawCalls[0].img).toBe(replacement.tags.playing_00);
    hud.dispose();
    for (const layer of layers) expect([layer.canvas.width, layer.canvas.height]).toEqual([0, 0]);
  });

  it('keeps combo transitions and consecutive MISS restarts between timed avatar refreshes', () => {
    const surfaces = mockOffscreenCanvases();
    const main = createMockCanvas2D(1280, 720);
    const { pack, tags } = createMockAssetPack();
    const zero = [0, 0, 0, 0, 0, 0];
    const pose = {
      length: 420, x: zero, y: zero, roll: zero, knee: [0, 0, 120, 0, 0, 0],
      kneeAngle: zero, crest: zero, foot0: zero, foot1: zero, arm0: zero, arm1: zero, faceX: zero, faceY: zero,
    };
    const hud = new ArcadeHudRenderer(main.canvas, { assetPack: {
      ...pack, hudLayout: { designResolution: { width: 1920, height: 1080 }, textures: {}, avatarMotions: {
        play04: pose,
        play00: { ...pose, faceX: [0, 0, 224, 0, 0, 0] },
        miss: { ...pose, length: 60, faceY: [0, 0, 0, 0, 0, 0, 3, 140, 0, 0, 0, 59, 0, 0, 0, 0] },
      } },
    } });
    hud.setReduced(true);
    const state = createBaseFrameState();
    state.snapshot.combo = 0;
    hud.render(state);
    const avatar = surfaces.get(main.drawCalls.find(c => c.args.length === 4 && c.args[0] === -256)!.img)!.mock;
    function draw(frame: number, combo: number, misses: number) {
      avatar.resetCounts();
      state.curFrame = frame;
      state.snapshot.combo = combo;
      state.snapshot.counts.mis = misses;
      hud.render(state);
      return avatar.drawCalls.find(c => c.img === tags.avatar_face)?.args.slice(0, 2);
    }
    expect(draw(601, 0, 1)).toBeUndefined();
    expect(draw(602, 200, 1)).toEqual([224, 0]);
    expect(draw(603, 0, 2)).toEqual([0, 0]);
    expect(draw(604, 0, 3)).toEqual([0, 0]);
    expect(draw(607, 0, 3)).toBeUndefined();
    expect(draw(608, 0, 3)).toEqual([0, 140]);
    expect(draw(662, 0, 3)).toEqual([0, 140]);
    expect(draw(663, 0, 3)).toEqual([0, 0]);
    expect(draw(664, 0, 3)).toBeUndefined();
    expect(draw(601, 200, 1)).toEqual([224, 0]);
    hud.dispose();
  });

  it('keeps fallback scores live without measuring text again', () => {
    const surfaces = mockOffscreenCanvases();
    const main = createMockCanvas2D(960, 540);
    const hud = new ArcadeHudRenderer(main.canvas, { visible: true });
    hud.setReduced(true);
    const state = createHudCacheFrame();
    hud.render(state);
    main.resetCounts();
    for (const { mock } of surfaces.values()) mock.resetCounts();
    state.snapshot.score = 1_008_123;
    hud.render(state);
    expect(main.fillTexts.filter(call => call.y === 56).slice(-9).map(call => call.text).join('')).toBe('1,008,123');
    expect(main.measureTextCount).toBe(0);
    expect([...surfaces.values()].every(({ calls }) => calls.length === 0)).toBe(true);
    hud.dispose();
  });
});

describe('ArcadeHudRenderer: gauge box math, marquee scroll & difficulty/avatar helpers', () => {
  it('picks the Gauge.xml quota and fills stock boxes, then the main bar, up to it', () => {
    expect(TOTAL_GAUGE_STOCK_BOXES).toBe(12);
    expect(resolveGaugeSpec(2, 9)).toEqual({ norm: 3, max: 9 });
    expect(resolveGaugeSpec(3, 12)).toEqual({ norm: 3, max: 10 });
    expect(resolveGaugeSpec(2, 13)).toEqual({ norm: 2, max: 9 });
    const spec = resolveGaugeSpec(3, 15);
    expect(spec).toEqual({ norm: 2, max: 10 });

    const out: ClearGaugeVisualState = { filledBoxes: -1, cellFrac: -1, isCleared: false };
    const at = (gauge: number, cleared = false) => ({ ...computeGaugeState(gauge, cleared, spec, out) });
    expect(computeGaugeState(0, false, spec, out)).toBe(out);
    expect(at(0).filledBoxes).toBe(0);
    expect(at(0).cellFrac).toBeCloseTo(0, 6);

    const early = at(0.15);
    expect(early.filledBoxes).toBe(1);
    expect(early.cellFrac).toBeCloseTo(0.5, 6);
    expect(early.isCleared).toBe(false);

    const norm = at(0.2);
    expect(norm.filledBoxes).toBe(2);
    expect(norm.cellFrac).toBeCloseTo(0, 6);
    expect(norm.isCleared).toBe(true);

    expect(at(1)).toEqual({ filledBoxes: 10, cellFrac: 1, isCleared: true });
    expect(at(0.05, true).isCleared).toBe(true);
    expect(at(-0.5).filledBoxes).toBe(0);
    expect(at(Number.NaN).cellFrac).toBeCloseTo(0, 6);
    expect(at(2.5)).toEqual({ filledBoxes: 10, cellFrac: 1, isCleared: true });
  });

  it('maps raw gauge points onto the irregular MATE 12-box table (12k/12k/18k×6/24k×2/30k×2)', () => {
    const out: ClearGaugeVisualState = { filledBoxes: -1, cellFrac: -1, isCleared: false };
    const spec = resolveGaugeSpec(3, 15); // norm 2, max 10
    expect(computeGaugeVisualStateFromPoints(0, false, spec, out)).toBe(out);
    expect(out.filledBoxes).toBe(0);
    expect(out.cellFrac).toBeCloseTo(0, 6);

    computeGaugeVisualStateFromPoints(12_000, false, spec, out);
    expect(out.filledBoxes).toBe(1);
    expect(out.cellFrac).toBeCloseTo(0, 6);

    computeGaugeVisualStateFromPoints(15_000, false, spec, out);
    expect(out.filledBoxes).toBe(1);
    expect(out.cellFrac).toBeCloseTo(0.25, 6);

    computeGaugeVisualStateFromPoints(42_000, false, spec, out);
    expect(out.filledBoxes).toBe(3);
    expect(out.cellFrac).toBeCloseTo(0, 6);
    expect(out.isCleared).toBe(true);

    computeGaugeVisualStateFromPoints(105_000, false, spec, out);
    expect(out.filledBoxes).toBe(6);
    expect(out.cellFrac).toBeCloseTo(0.5, 6);

    computeGaugeVisualStateFromPoints(240_000, false, spec, out);
    expect(out.filledBoxes).toBe(10);
    expect(out.cellFrac).toBe(1);
  });

  it('computes smooth marquee scroll offsets with initial pause and seamless wrap', () => {
    // Fits within clip width -> never scrolls
    expect(computeMarqueeOffset(280, 340, 72, 5000)).toBe(0);
    expect(computeMarqueeOffset(340, 340, 72, 5000)).toBe(0);

    // Overflows clip width (500 > 340)
    // Pre-roll & initial hold pause -> offset = 0
    expect(computeMarqueeOffset(500, 340, 72, -1000)).toBe(0);
    expect(computeMarqueeOffset(500, 340, 72, 0)).toBe(0);
    expect(computeMarqueeOffset(500, 340, 72, MARQUEE_PAUSE_MS)).toBe(0);

    // 1 second after pause -> scrolled by MARQUEE_SPEED_PX_PER_SEC
    expect(computeMarqueeOffset(500, 340, 72, MARQUEE_PAUSE_MS + 1000)).toBeCloseTo(
      MARQUEE_SPEED_PX_PER_SEC,
      5,
    );

    // Full cycle wraps back to 0 cleanly
    const loopSpan = 500 + 72;
    const cycleMs = MARQUEE_PAUSE_MS + (loopSpan / MARQUEE_SPEED_PX_PER_SEC) * 1000;
    expect(computeMarqueeOffset(500, 340, 72, cycleMs + 50)).toBe(0);
  });

  it('maps all 7 difficulty rows and computes 120-frame 10px avatar bob', () => {
    expect(resolveDifficultyRowY(0)).toBe(0); // BASIC
    expect(resolveDifficultyRowY(1)).toBe(189); // ADVANCED
    expect(resolveDifficultyRowY(2)).toBe(379); // EXPERT
    expect(resolveDifficultyRowY(3)).toBe(569); // MASTER
    expect(resolveDifficultyRowY(4)).toBe(1139); // ULTIMA
    expect(resolveDifficultyRowY(5)).toBe(759); // WORLD'S END
    expect(resolveDifficultyRowY(6)).toBe(949); // TUTORIAL
    expect(resolveDifficultyRowY(0, 'TUTORIAL')).toBe(949);

    expect(computeAvatarBobOffset(0)).toBeCloseTo(0, 6);
    expect(computeAvatarBobOffset(30)).toBeCloseTo(5, 6);
    expect(computeAvatarBobOffset(60)).toBeCloseTo(10, 6);
    expect(computeAvatarBobOffset(90)).toBeCloseTo(5, 6);
    expect(computeAvatarBobOffset(120)).toBeCloseTo(0, 6);
  });
});

describe('ArcadeHudRenderer: visibility toggle, Surfboard crops, banners & zero-alloc rendering', () => {
  it.each([true, false])('draws the default and sanitized player name on canvas (asset pack: %s)', (usePack) => {
    const mock = createMockCanvas2D();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: usePack ? createMockAssetPack().pack : null, visible: true });
    hud.render(createBaseFrameState({ profile: undefined }));
    expect(mock.fillTexts.map(({ text }) => text)).toContain('ＭＵＮＩＰＬＡＹ');
    expect(mock.fillTexts.map(({ text }) => text)).toContain('NEW COMER');
    mock.resetCounts();
    hud.render(createBaseFrameState({ profile: { playerName: ' A\u0000B\u202e12日本語😀extra ' } }));
    expect(mock.fillTexts.map(({ text }) => text)).toContain('ＡＢ１２日本語😀');
    hud.dispose();
  });

  it('uses only the large trophy crop and the ticket name cast after the icon slot', () => {
    const mock = createMockCanvas2D();
    const rects: number[][] = [];
    mock.ctx.rect = (x, y, w, h) => { rects.push([x, y, w, h]); };
    const { pack } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const trophyImage = {} as CanvasImageSource;
    hud.render(createBaseFrameState({ profile: { trophyImage, ticketName: 'チケット'.repeat(10) } }));
    expect(mock.drawCalls.find(c => c.img === trophyImage)?.args).toEqual([0, 0, 608, 72, 135.2, 38.8, 425.6, 50.4]);
    expect(rects.some(([x, , width]) => x === 226 && width === 214)).toBe(true);
    hud.dispose();
  });

  it('uses the rating dot crop of each row', () => {
    const mock = createMockCanvas2D();
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    for (const [rating, dotY] of [[12, 89], [13.25, 61], [14.5, 33], [15.25, 5], [16, 146], [17, 174]]) {
      mock.resetCounts();
      hud.render(createBaseFrameState({ profile: { rating } }));
      expect(mock.drawCalls.find(c => c.img === tags.common_01 && c.args[0] === 792)?.args[1]).toBe(dotY);
    }
    hud.dispose();
  });

  it('places the speed dot inside the 9.00 readout at the measured pixel', () => {
    const mock = createMockCanvas2D();
    const { pack } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    hud.render(createBaseFrameState({ options: { ...DEFAULT_PLAY_OPTIONS, speed: 9 } }));
    expect(mock.drawCalls.find(c => c.args[0] === 1335)?.args.slice(4)).toEqual([1520, 23, 6, 8]);
    hud.dispose();
  });

  it('masks zero counts including their labels and combines JHV and JCR before drawing', () => {
    const mock = createMockCanvas2D(1920, 1080);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const covers: number[][] = [];
    mock.ctx.fillRect = (x, y, w, h) => {
      if (y === 13 && h === 14) covers.push([x, w]);
    };
    const counts = { jhv: 0, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 };
    const snapshot = createBaseSnapshot({ counts, gaugePoints: 0 });
    const state = createBaseFrameState({ snapshot });
    hud.render(state);
    expect(covers).toEqual([[580, 250], [845, 150], [1017, 150], [1190, 150]]);
    expect(mock.drawCalls.some(c => c.img === tags.playing_00 && c.args[1] === 231)).toBe(false);
    covers.length = 0;
    counts.jhv = 1;
    counts.jcr = 2;
    hud.render(state);
    expect(covers).toEqual([[845, 150], [1017, 150], [1190, 150]]);
    covers.length = 0;
    counts.jhv = counts.jcr = 0;
    counts.mis = 1;
    hud.render(state);
    expect(covers).toEqual([[580, 250], [845, 150], [1017, 150]]);
    hud.dispose();
  });

  it('defaults visible = true when assetPack is set, hides when null unless explicitly enabled, and clears on hide', () => {
    const mock = createMockCanvas2D(1280, 720);
    const { pack } = createMockAssetPack();

    // Without assetPack and without explicit visible option -> hidden by default
    const hud = new ArcadeHudRenderer(mock.canvas);
    hud.resize(1280, 720, 1);
    expect(hud.isVisible()).toBe(false);
    hud.render(createBaseFrameState());
    expect(mock.drawCalls.length).toBe(0);

    // Setting assetPack defaults visible = true
    hud.setAssetPack(pack);
    expect(hud.isVisible()).toBe(true);
    hud.render(createBaseFrameState());
    expect(mock.drawCalls.length).toBeGreaterThan(20);

    // Toggling visible = false clears the canvas and skips rendering
    mock.resetCounts();
    hud.setVisible(false);
    expect(hud.isVisible()).toBe(false);
    expect(mock.clearRectCount).toBe(1);
    hud.render(createBaseFrameState());
    expect(mock.drawCalls.length).toBe(0);

    // Explicit visible = false is preserved when assetPack changes
    hud.setAssetPack(pack);
    expect(hud.isVisible()).toBe(false);

    // Explicit visible = true with assetPack = null renders clean vector fallback HUD
    hud.setAssetPack(null);
    hud.setVisible(true);
    expect(hud.isVisible()).toBe(true);
    mock.resetCounts();
    hud.render(createBaseFrameState());
    expect(mock.fillTexts.some((t) => t.text === 'MASTER')).toBe(true);
    expect(mock.fillTexts.some((t) => t.text === 'CREDIT(S) : 0')).toBe(true);

    hud.dispose();
  });

  it('uses the map quota for the CLEAR flag, locks and banner at identical level and points', () => {
    const mock = createMockCanvas2D(1920, 1080);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    for (const [norm, max] of [[2, 10], [3, 10], [4, 12]]) {
      mock.resetCounts();
      const snapshot = createBaseSnapshot({
        gaugeSpec: { norm, max }, gaugePoints: 24_000, cleared: norm === 2,
      });
      hud.render(createBaseFrameState({ snapshot }));
      const calls = mock.drawCalls.filter(c => c.img === tags.playing_00);
      expect(calls.filter(c => c.args[0] === 1446 && c.args[1] === 179)).toHaveLength(12 - max);
      expect(calls.find(c => c.args[0] === 1377 && c.args[1] === 157)?.args[4]).toBe(724.5 + 37 * (norm - 1));
      expect(calls.filter(c => c.args[0] >= 1682 && c.args[1] === 2)).toHaveLength(norm === 2 ? 5 : 0);
    }
    hud.dispose();
  });

  it('applies exact logical 1920x1080 transform and draws verified pre-clear vs clear+ Surfboard crops', () => {
    const mock = createMockCanvas2D(1920, 1080);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    hud.resize(960, 540, 2); // 960 * 2 / 1920 = 1.0, 540 * 2 / 1080 = 1.0

    // Pre-clear frame (1.5 boxes, MASTER difficultyId=3 -> row yOff=569)
    const preClearState = createBaseFrameState({
      options: { ...DEFAULT_PLAY_OPTIONS, speed: 'SONIC', mirror: true },
      snapshot: createBaseSnapshot({ gauge: 0.15, cleared: false }),
      profile: { skill: 'boost' },
    });
    hud.render(preClearState);

    // Verify logical 1920x1080 setTransform call
    expect(mock.transforms.some((t) => t[0] === 1 && t[3] === 1)).toBe(true);

    // Verify resize with non-1.0 scale: (1280 * 1.5) / 1920 = 1.0, (1280 * 1) / 1920 = 0.666667
    hud.resize(1280, 720, 1);
    mock.resetCounts();
    hud.render(preClearState);
    const logicalT = mock.transforms[mock.transforms.length - 1];
    expect(logicalT[0]).toBeCloseTo(1280 / 1920, 6);
    expect(logicalT[3]).toBeCloseTo(720 / 1080, 6);

    // 1. Verify Left & Right Difficulty Wings for MASTER (yOff=569)
    const leftWing = mock.drawCalls.find(
      (c) =>
        c.img === tags.playing_00 &&
        c.args[0] === 0 &&
        c.args[1] === 569 &&
        c.args[2] === 598 &&
        c.args[4] === 0 &&
        c.args[6] === 586,
    );
    const rightWing = mock.drawCalls.find(
      (c) =>
        c.img === tags.playing_00 &&
        c.args[0] === 598 &&
        c.args[1] === 569 &&
        c.args[2] === 586 &&
        c.args[4] === 1334 &&
        c.args[6] === 586,
    );
    expect(leftWing).toBeDefined();
    expect(rightWing).toBeDefined();

    // 2. Verify pre-clear blue-cyan gauge bar (sy=231, width=272) is drawn BEFORE frame_mate
    const blueGaugeIdx = mock.drawCalls.findIndex(
      (c) => c.img === tags.playing_00 && c.args[1] === 231,
    );
    const frameMateIdx = mock.drawCalls.findIndex((c) => c.img === tags.frame_mate);
    expect(blueGaugeIdx).toBeGreaterThan(-1);
    expect(frameMateIdx).toBeGreaterThan(blueGaugeIdx);
    expect(mock.drawCalls[blueGaugeIdx].args[2]).toBeCloseTo(272, 3);

    // Leading edge glow drawn at 0.5 fill ratio
    expect(
      mock.drawCalls.some((c) => c.img === tags.playing_00 && c.args[0] === 1592 && c.args[1] === 45),
    ).toBe(true);

    // SONIC speed sprite + Mirror ON sprite + Level '+' sprite
    expect(
      mock.drawCalls.some((c) => c.img === tags.playing_00 && c.args[0] === 1263 && c.args[1] === 58),
    ).toBe(true);
    expect(
      mock.drawCalls.some((c) => c.img === tags.playing_00 && c.args[0] === 1187 && c.args[1] === 58),
    ).toBe(true);
    expect(
      mock.drawCalls.some((c) => c.img === tags.playing_00 && c.args[0] === 1486 && c.args[1] === 80),
    ).toBe(true);

    // Character wing sprites (chara_mate_bust, skill_data_00 MAT tag, avatar body parts)
    expect(mock.drawCalls.some((c) => c.img === tags.chara_mate_bust)).toBe(true);
    expect(
      mock.drawCalls.some((c) => c.img === tags.skill_data_00 && c.args[0] === 494 && c.args[1] === 1910),
    ).toBe(true);
    expect(mock.drawCalls.some((c) => c.img === tags.avatar_body)).toBe(true);

    // Now test Clear+ state (4.5 boxes) -> orange-gold gauge (sy=293) + 5 CLEAR letters
    mock.resetCounts();
    hud.render(
      createBaseFrameState({
        snapshot: createBaseSnapshot({ gauge: 0.45, cleared: false }),
        profile: { frameTheme: 'verse', showCharacterWing: false },
      }),
    );

    const goldGaugeIdx = mock.drawCalls.findIndex(
      (c) => c.img === tags.playing_00 && c.args[1] === 293,
    );
    const frameVerseIdx = mock.drawCalls.findIndex((c) => c.img === tags.frame_verse);
    expect(goldGaugeIdx).toBeGreaterThan(-1);
    expect(frameVerseIdx).toBeGreaterThan(goldGaugeIdx);

    // C, L, E, A, R letters drawn from playing_00 y=2
    const clearLetters = mock.drawCalls.filter(
      (c) => c.img === tags.playing_00 && c.args[0] >= 1682 && c.args[1] === 2,
    );
    expect(clearLetters.length).toBe(5);

    // Character wing hidden when showCharacterWing === false
    expect(mock.drawCalls.some((c) => c.img === tags.chara_mate_bust)).toBe(false);
    expect(mock.drawCalls.some((c) => c.img === tags.avatar_body)).toBe(false);

    // A_game_failed starts after the 2s normal end wait. Its final y is 70.
    const failed = createBaseSnapshot({ gauge: 0.1, cleared: false, finished: true, lamp: 'NONE' });
    const drawFailed = (curFrame: number) => {
      mock.resetCounts();
      hud.render(createBaseFrameState({ curFrame, snapshot: failed }));
      return mock.drawCalls.filter(c => c.img === tags.playing_00 && c.args[0] === 1682 && c.args[1] === 74);
    };
    expect(drawFailed(600)).toHaveLength(0);
    expect(drawFailed(722)).toHaveLength(0);
    expect(drawFailed(727)[0].args[5]).toBe(66);
    expect(drawFailed(740)).toHaveLength(2);
    expect(drawFailed(762)[0].args[5]).toBe(70);
    hud.reset();
    failed.skillFailed = true;
    expect(drawFailed(600)).toHaveLength(0);
    expect(drawFailed(605)[0].args[5]).toBe(66);
    hud.reset();
    const success = createBaseSnapshot({ gauge: 1, cleared: true, finished: true, lamp: 'CLEAR' });
    hud.render(createBaseFrameState({ curFrame: 600, snapshot: success }));
    mock.resetCounts();
    hud.render(createBaseFrameState({ curFrame: 727, snapshot: success }));
    expect(mock.drawCalls.filter(c => c.args[0] === 1682 && c.args[1] === 2)).toHaveLength(2);

    // Without baked clips the lamp banner falls back to vector text
    for (const [lamp, text] of [['AJC', 'ALL JUSTICE'], ['FC', 'FULL COMBO']] as const) {
      hud.reset();
      const finished = createBaseSnapshot({ gauge: 1, cleared: true, finished: true, lamp });
      hud.render(createBaseFrameState({ curFrame: 1200, snapshot: finished }));
      mock.resetCounts();
      hud.render(createBaseFrameState({ curFrame: 1260, snapshot: finished }));
      expect(mock.fillTexts.some((t) => t.text === text)).toBe(true);
      mock.resetCounts();
      hud.render(createBaseFrameState({ curFrame: 1400, snapshot: finished }));
      expect(mock.fillTexts.some((t) => t.text === text)).toBe(false);
    }

    hud.dispose();
  });

  it('removes the stand and avatar together at frame 80 of the exit', () => {
    const mock = createMockCanvas2D();
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const snapshot = createBaseSnapshot({ finished: true });
    for (const frame of [0, 70, 79, 80, 200]) {
      mock.resetCounts();
      hud.render(createBaseFrameState({ curFrame: 600 + frame, snapshot }));
      expect(mock.drawCalls.some(c => c.img === tags.avatar_body)).toBe(frame < 80);
      expect(mock.drawCalls.some(c => c.img === tags.playing_01 && c.args[1] === 34)).toBe(frame < 80);
    }
    hud.dispose();
  });

  it('samples A_gauge_up at zero, the scale key and the middle of its position ramp', () => {
    const mock = createMockCanvas2D(1920, 1080);
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const glow = (f: number) => {
      mock.resetCounts();
      hud.render(createBaseFrameState({ snapshot: createBaseSnapshot({ gaugePoints: f * 12 }) }));
      return mock.drawCalls.find(c => c.img === tags.playing_00 && c.args[0] === 1592)?.args;
    };
    expect(glow(0)).toBeUndefined();
    expect(glow(73.5)?.slice(4)).toEqual([687.5, 70, 41.5, 58]);
    expect(glow(147)?.slice(4)).toEqual([686, 70, 83, 58]);
    expect(glow(573.5)?.slice(4)).toEqual([918, 70, 83, 58]);
    hud.dispose();
  });

  it('performs zero per-frame resource/measurement allocations in steady-state render()', () => {
    const mock = createMockCanvas2D(1920, 1080);
    const { pack } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    hud.resize(1920, 1080, 1);

    const state = createBaseFrameState({
      song: {
        musicId: 3030,
        title: 'チュウニペンギンのテーマ～左下より愛をこめて～ (Long Marquee Title)',
        artist: 'cosMo＠暴走P feat. Very Long Artist Credit Line',
        difficultyId: 4,
        difficultyName: 'ULTIMA',
        level: 15,
        levelDecimal: 50,
      },
    });

    // The first frame measures every text field once and jacket gradient
    hud.render(state);
    expect(mock.measureTextCount).toBeGreaterThan(0);
    expect(mock.createGradientCount).toBe(1);

    // Steady-state frames: 0 measureText calls, 0 createLinearGradient calls!
    mock.resetCounts();
    for (let f = 0; f < 240; f++) {
      state.curFrame = 600 + f;
      state.curMs = 10_000 + f * 16.6667;
      state.snapshot.score = 985_000 + f * 10;
      state.snapshot.maxCombo = 300 + f;
      state.snapshot.gauge = ((f % 100) / 100);
      hud.render(state);
    }

    expect(mock.measureTextCount).toBe(0);
    expect(mock.createGradientCount).toBe(0);
    expect(mock.drawCalls.length).toBeGreaterThan(240 * 30);

    // Also verify vector fallback mode does zero steady-state gradient/measureText allocations
    hud.setAssetPack(null);
    hud.setVisible(true);
    hud.render(state); // warmup
    mock.resetCounts();
    for (let f = 0; f < 120; f++) {
      state.curFrame = 900 + f;
      state.curMs = 15_000 + f * 16.6667;
      hud.render(state);
    }
    expect(mock.measureTextCount).toBe(0);
    expect(mock.createGradientCount).toBe(0);

    hud.dispose();
  });
});

it('applies the separate body and inherited letter colours before opacity', () => {
  expect([0, 5, 11, 15, 20, 25].map(clearBodyAlpha)).toEqual([0, 1, 1, 1, 127 / 255, 0]);
  const light = (f: number, letters = false) => {
    const pixels = new Uint8ClampedArray([255, 110, 10, 255, 0, 0, 0, 83]);
    lightClearPixels(pixels, f, letters);
    return [...pixels];
  };
  expect(light(5)).toEqual([255, 195, 10, 255, 85, 85, 0, 83]);
  expect(light(15)).toEqual([255, 255, 10, 255, 255, 255, 0, 83]);
  expect(light(20)[2]).toBe(5);
  expect(light(10, true).slice(4)).toEqual([255, 255, 255, 83]);
  expect(light(18, true).slice(4)).toEqual([255, 169, 0, 83]);
  expect(light(26, true).slice(4)).toEqual([0, 0, 0, 83]);
});

it('uses the limit crops and replaces all digits immediately without changing the icon scale', () => {
  const mock = createMockCanvas2D();
  const { pack, tags } = createMockAssetPack();
  const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
  const positions: number[][] = [];
  mock.ctx.translate = (x, y) => { positions.push([x, y]); };
  mock.ctx.scale = (x, y) => { positions.push([x, y]); };
  const draw = (curFrame: number, skillRemaining?: number) => {
    mock.resetCounts();
    hud.render(createBaseFrameState({ curFrame, snapshot: createBaseSnapshot({ skillRemaining }) }));
    return mock.drawCalls.filter(c => c.img === tags.skill_data_00).map(c => c.args);
  };
  expect(draw(0)).toEqual([[4, 4, 208, 208, -104, -104, 208, 208]]);
  hud.setSkill(buildSkillRuntime(BUILTIN_SKILLS['104007'], 6));
  expect(draw(1, 10)).toEqual([
    [640, 640, 208, 208, -104, -104, 208, 208],
    [494, 1910, 94, 94, 10, -104, 94, 94],
    [30, 2014, 22, 30, -22, 55, 22, 30],
    [4, 2014, 22, 30, 0, 55, 22, 30],
  ]);
  hud.setSkill(buildSkillRuntime({ ...BUILTIN_SKILLS['104005'], skillVersion: 4 }));
  const before = draw(2, 150);
  expect(before[0][0]).toBe(640);
  expect(before[0][1]).toBe(428);
  expect(before[1][0]).toBe(396);
  expect(draw(3, 149).slice(2).map(a => [a[0], a[4]])).toEqual([[30, -33], [108, -11], [238, 11]]);
  expect(positions).toContainEqual([526, 292]);
  expect(positions).toContainEqual([0.54, 0.54]);
  hud.dispose();
});

it('holds the full bar for 25 updates and starts the next bar after 13 movie frames at 120 Hz', () => {
  const mock = createMockCanvas2D();
  const { pack, tags } = createMockAssetPack();
  const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
  const bar = (curFrame: number, gaugePoints: number) => {
    mock.resetCounts();
    hud.render(createBaseFrameState({ curFrame, snapshot: createBaseSnapshot({ gaugePoints }) }));
    return mock.drawCalls.find(c => c.img === tags.playing_00 && c.args[1] === 231)?.args[2];
  };
  bar(0, 0);
  expect(bar(1, 12000)).toBe(544);
  expect(bar(13.5, 18000)).toBe(544);
  expect(bar(14, 18000)).toBeCloseTo(544 * 0.025);
  expect(bar(14, 18000)).toBeCloseTo(544 * 0.025);
  expect(bar(14.5, 18000)).toBeCloseTo(544 * 0.04975);
  hud.dispose();
});

it('tracks gauge points once per frame at 60 Hz and animates both CLEAR crossings', () => {
  const mock = createMockCanvas2D();
  const { pack, tags } = createMockAssetPack();
  const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack, gaugeUpdateHz: 60 });
  const draw = (curFrame: number, gaugePoints: number) => {
    mock.resetCounts();
    const snapshot = createBaseSnapshot({ gaugePoints, gaugeSpec: { norm: 2, max: 10 }, cleared: gaugePoints >= 24000 });
    hud.render(createBaseFrameState({ curFrame, snapshot }));
    return mock.drawCalls.filter(c => c.img === tags.playing_00);
  };
  const bar = (frame: number, points: number) =>
    draw(frame, points).find(c => c.args[1] === 231 || c.args[1] === 293)!.args;
  draw(0, 0);
  expect(bar(1, 6000)[2]).toBeCloseTo(544 * 0.025);
  expect(bar(1, 6000)[2]).toBeCloseTo(544 * 0.025);
  expect(bar(2, 1200)[2]).toBeCloseTo(54.4);
  expect(bar(3, 24000)[2]).toBe(544);
  const atFive = draw(8, 24000);
  expect(atFive.some(c => c.args[0] === 1381)).toBe(false);
  const crops = atFive.map(c => c.args[1]);
  expect(crops.indexOf(293)).toBeGreaterThan(crops.indexOf(231));
  expect(crops.indexOf(293)).toBeLessThan(crops.indexOf(45));
  expect(atFive.find(c => c.args[1] === 293)!.args).toEqual([1190, 293, 544, 58, 689, 70, 544, 58]);
  expect(draw(10, 24000).find(c => c.args[0] === 1381)!.args[6]).toBeCloseTo(64 * 0.5516888518333435);
  expect(bar(13, 24000)[1]).toBe(231);
  expect(bar(14, 24000)[1]).toBe(293);
  expect(draw(18, 24000).filter(c => c.args[1] === 293)).toHaveLength(2);
  expect(draw(28, 24000).filter(c => c.args[1] === 293)).toHaveLength(1);
  expect(bar(28, 24000)[2]).toBe(544);
  expect(bar(29, 23999)[1]).toBe(293);
  expect(draw(34, 23999).filter(c => c.args[0] === 1381)).toHaveLength(2);
  expect(bar(37, 23999)[1]).toBe(231);
  expect(draw(43, 23999).some(c => c.args[0] === 1381)).toBe(false);
  expect(draw(44, 23999).some(c => c.args[0] === 1682 && c.args[1] === 2)).toBe(false);
  expect(bar(1, 6000)[2]).toBeCloseTo(272);
  expect(bar(2, 12000)[2]).toBe(544);
  expect(bar(3, 18000)[2]).toBe(544);
  expect(bar(3, 18000)[2]).toBe(544);
  expect(bar(28, 18000)[2]).toBeCloseTo(544 * 0.025);
  expect(bar(80, 180000)[2]).toBe(544);
  hud.dispose();
});

describe('L_Common_Avatar_00 accessories', () => {
  function render(curFrame: number) {
    const mock = createMockCanvas2D();
    const { pack, tags } = createMockAssetPack();
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
    const front = {} as CanvasImageSource;
    const back = {} as CanvasImageSource;
    const face = {} as CanvasImageSource;
    const item = {} as CanvasImageSource;
    const moves: number[][] = [];
    const rotations: number[] = [];
    mock.ctx.translate = (x, y) => { moves.push([x, y]); };
    mock.ctx.rotate = (angle) => { rotations.push(angle); };
    hud.render(createBaseFrameState({ curFrame, profile: { avatarTextures: { front, back, face, item } } }));
    hud.dispose();
    return { calls: mock.drawCalls, tags, front, back, face, item, moves, rotations };
  }

  it('leaves the zero front cast unbound and still draws the back', () => {
    const { calls, front, back } = render(0);
    expect(calls.some(c => c.img === front)).toBe(false);
    expect(calls.some(c => c.img === back)).toBe(true);
  });

  it('uses current combo quartiles and restarts the one-second miss action', () => {
    const mock = createMockCanvas2D();
    const { pack, tags } = createMockAssetPack();
    const key = (v: number) => [0, 0, v, 0, 0, 0];
    const pose = (x: number, y: number) => ({
      length: 540, faceX: key(x), faceY: key(y), x: key(0), y: key(-182),
      roll: key(0), knee: [60, 0, 125, 2, 0, 0, 30, 120, 2, 0, 0, 60, 125, 1, 0, 0],
      kneeAngle: key(0), crest: key(0), foot0: key(0), foot1: key(0), arm0: key(0), arm1: key(0),
    });
    const avatarMotions = {
      idle: pose(0, 0), play04: pose(0, 0), play00: pose(224, 280), play01: pose(672, 420),
      play02: pose(0, 560), death: pose(672, 280),
      miss: { ...pose(0, 0), length: 60, faceY: [0, 0, 0, 0, 0, 0, 3, 140, 0, 0, 0, 54, 0, 0, 0, 0] },
    };
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: {
      ...pack, hudLayout: { avatarMotions, designResolution: { width: 1920, height: 1080 }, textures: {} },
    } });
    const draw = (curFrame: number, combo: number, mis = 0, skillFailed = false) => {
      mock.resetCounts();
      const snapshot = createBaseSnapshot({ combo, totalCount: 800, skillFailed });
      snapshot.counts.mis = mis;
      hud.render(createBaseFrameState({ curFrame, snapshot }));
      return mock.drawCalls.find(c => c.img === tags.avatar_face)!.args.slice(0, 2);
    };
    expect(draw(0, 199)).toEqual([0, 0]);
    expect(draw(1, 200)).toEqual([224, 280]);
    expect(draw(2, 400)).toEqual([672, 420]);
    expect(draw(3, 600)).toEqual([0, 560]);
    expect(draw(4, 0, 1)).toEqual([0, 0]);
    expect(draw(7, 1, 1)).toEqual([0, 140]);
    expect(draw(8, 0, 2)).toEqual([0, 0]);
    expect(draw(11, 1, 2)).toEqual([0, 140]);
    expect(draw(68, 1, 2)).toEqual([0, 0]);
    expect(draw(69, 0, 3, true)).toEqual([672, 280]);
    hud.dispose();
  });

  it('draws the Playing_01 clips with custom costume casts and falls back to compact hand crops', () => {
    const mock = createMockCanvas2D();
    mock.ctx.transform = () => {};
    const { pack, tags } = createMockAssetPack();
    const key = [0, 0, 0, 0, 0, 0];
    const base = {
      length: 420, x: key, y: key, roll: key, knee: key, kneeAngle: key, foot0: key, foot1: key,
      crest: key, arm0: key, arm1: key, faceX: key, faceY: key,
    };
    const hand = { p: -1, x: 26, y: 0, sx: 1, sy: 1, w: 115, h: 96, px: 68, py: 10 };
    const skin = { ...hand, role: 'skin', source: [84, 408, 168, 512], w: 84, h: 104, px: 28, py: 20 };
    const play04 = { ...base, clip: { length: 420, nodes: [skin, { ...hand, s: [0] }] } };
    const avatarMotions = { play04, miss: { ...base, length: 60 } };
    const hudLayout = {
      avatarMotions, avatarSprites: [[1, 1, 115, 96]], designResolution: { width: 1920, height: 1080 }, textures: {},
    };
    const atlas = {} as CanvasImageSource;
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: {
      ...pack, hudLayout, hudTextures: { ...pack.hudTextures, avatar: atlas },
    } });
    const custom = {} as CanvasImageSource;
    const item = {} as CanvasImageSource;
    const snapshot = createBaseSnapshot({ combo: 0 });
    const state = createBaseFrameState({ curFrame: 0, snapshot, profile: { avatarTextures: { skin: custom, item } } });
    hud.render(state);
    expect(mock.drawCalls.find(c => c.img === custom)?.args).toEqual([84, 408, 84, 104, -28, -20, 84, 104]);
    expect(mock.drawCalls.find(c => c.img === atlas)?.args).toEqual([1, 1, 115, 96, -68, -10, 115, 96]);
    hud.setAssetPack({ ...pack, hudLayout });
    mock.resetCounts();
    hud.render(state);
    const hands = () => mock.drawCalls.filter(c => c.img === tags.avatar_body).slice(-2).map(c => c.args);
    expect(hands()).toEqual([[84, 2, 115, 96, -42, -10, 115, 96], [84, 2, 115, 96, -44, -10, 115, 96]]);
    expect(mock.drawCalls.some(c => c.img === item)).toBe(false);
    mock.resetCounts();
    state.curFrame++;
    snapshot.counts.mis++;
    hud.render(state);
    expect(hands().map(args => args.slice(0, 4))).toEqual([[2, 2, 80, 152], [2, 2, 80, 152]]);
    expect(mock.drawCalls.some(c => c.img === item)).toBe(false);
    hud.dispose();
  });

  it('rotates both Play_00 aura halves inward around their lower pivots', () => {
    const mock = createMockCanvas2D();
    const matrices: number[][] = [];
    const flips: number[][] = [];
    mock.ctx.transform = (a, b, c, d, x, y) => { matrices.push([a, b, c, d, x, y]); };
    mock.ctx.scale = (x, y) => { flips.push([x, y]); };
    const { pack } = createMockAssetPack();
    const key = (v: number) => [0, v, 1, 0, 0];
    const zero = [0, ...key(0)];
    const angle = 2548 * 360 / 65536;
    const parent = { p: -1, x: 0, y: 200, sx: 1, sy: 1, k: { sx: key(0.8), sy: key(0.9) } };
    const half = (side: number) => ({
      p: 0, x: 150 * side, y: 35, sx: 1.2, sy: 1.4, w: 200, h: 512, px: 100, py: 512,
      frames: [0, 1], flip: side > 0 ? 1 : 0,
      k: { x: key(side * 200), r: key(side * angle), sx: key(1), sy: key(1) },
    });
    const play00 = {
      length: 540, x: zero, y: zero, roll: zero, knee: zero, kneeAngle: zero, foot0: zero, foot1: zero,
      crest: zero, arm0: zero, arm1: zero, faceX: zero, faceY: zero,
      clip: { length: 540, nodes: [parent, half(-1), half(1)] },
    };
    const atlas = {} as CanvasImageSource;
    const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: {
      ...pack, hudTextures: { ...pack.hudTextures, avatar: atlas },
      hudLayout: { designResolution: { width: 1920, height: 1080 }, textures: {},
        avatarMotions: { play00 }, avatarSprites: [[1, 1, 64, 256], [67, 1, 64, 256]] },
    } });
    hud.render(createBaseFrameState({ curFrame: 0 }));
    hud.render(createBaseFrameState({ curFrame: 1 }));
    expect(matrices).toHaveLength(4);
    for (let i = 0; i < 4; i++) {
      const [, , c, d, x, y] = matrices[i];
      const side = i % 2 ? 1 : -1;
      expect(x).toBe(side * 160);
      expect(y).toBe(231.5);
      const radians = angle * Math.PI / 180;
      expect(x - 512 * c).toBeCloseTo(side * (160 - 512 * 0.8 * Math.sin(radians)));
      expect(d).toBeCloseTo(0.9 * Math.cos(radians));
    }
    expect(flips.filter(([x]) => x < 0)).toEqual([[-1, 1], [-1, 1]]);
    expect(mock.drawCalls.filter(c => c.img === atlas).map(c => c.args)).toEqual(
      [1, 1, 67, 67].map(x => [x, 1, 64, 256, -100, -512, 200, 512]),
    );
    hud.dispose();
  });

  it('keeps PAT_Face blinking under the separate face cover', () => {
    for (const frame of [60, 70]) {
      const { calls, tags, face } = render(frame);
      const eyes = calls.findIndex(c => c.img === tags.avatar_face);
      const cover = calls.findIndex(c => c.img === face);
      expect(eyes).toBeGreaterThanOrEqual(0);
      expect(calls[eyes].args[0]).toBe(frame === 60 ? 224 : 0);
      expect(cover).toBeGreaterThan(eyes);
      expect(calls[cover].args).toEqual([0, 0, 232, 208, -119, -377, 232, 208]);
    }
  });

  it('attaches each unmirrored item crop to its own hand', () => {
    const { calls, moves, rotations, item } = render(50);
    expect(calls.filter(c => c.img === item).map(c => c.args)).toEqual([
      [0, 0, 200, 544, -100, -381, 200, 544],
      [200, 0, 200, 544, -100, -381, 200, 544],
    ]);
    expect(moves).toContainEqual([-42, 119]);
    expect(moves).toContainEqual([42, 119]);
    expect(rotations).toContain(910 * Math.PI / 32768);
    expect(rotations).toContain(-910 * Math.PI / 32768);
  });

  it('moves the full back sprite behind the feet with Pos_Knee_back', () => {
    for (const frame of [0, 50]) {
      const { calls, tags, back } = render(frame);
      const index = calls.findIndex(c => c.img === back);
      expect(index).toBeLessThan(calls.findIndex(c => c.img === tags.avatar_skin));
      expect(calls[index].args).toEqual([0, 0, 544, 588, -275, frame === 0 ? -398 : -393, 544, 588]);
    }
  });
});

it('retains cast 6 illumination across Stop, then multiplies the hide RGB independently of alpha', () => {
  expect([0, 7, 11, 15].map(hideBodyAlpha)).toEqual([0, 1, 127 / 255, 0]);
  const row = new Uint8ClampedArray([255, 110, 15, 210]);
  lightHidePixels(row, 7, 25);
  expect([...row]).toEqual([255, 255, 7, 210]);
  row.set([255, 110, 15, 210]);
  lightHidePixels(row, 7, 12);
  expect([...row]).toEqual([204, 204, 7, 210]);
  row.set([255, 255, 255, 210]);
  lightHidePixels(row, 0, 0);
  expect([...row]).toEqual([0, 32, 255, 210]);
});

it("replaces the level number of a WORLD'S END song with its tag and starDifType strip", () => {
  const mock = createMockCanvas2D();
  const { pack, tags } = createMockAssetPack();
  const hud = new ArcadeHudRenderer(mock.canvas, { assetPack: pack });
  const card = (stars?: number) => {
    mock.resetCounts();
    const state = createBaseFrameState();
    if (stars !== undefined) state.song = { ...state.song, difficultyId: 5, level: 0, worldsEnd: { tag: '狂', stars } };
    hud.render(state);
    const calls = mock.drawCalls.filter(c => c.img === tags.playing_00);
    return {
      stars: calls.find(c => c.args[0] === 1590 && c.args[1] === 57)?.args,
      digits: calls.filter(c => c.args[1] === 80 && c.args[3] === 42).length,
    };
  };
  expect(card()).toMatchObject({ stars: undefined });
  expect(card().digits).toBeGreaterThan(0);
  expect([1, 3, 5, 7, 9].map(s => card(s).stars?.[2])).toEqual([14, 28, 42, 55, 70]);
  expect(card(5)).toEqual({ stars: [1590, 57, 42, 16, 1765, 44, 42, 16], digits: 0 });
  hud.dispose();
});
