import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, parseC2s, SimulationEngine, summarizeResultJudgements, type SimulationSnapshot } from '@muniplay/core';
import { ArcadeHudRenderer } from '../src/hud/arcade-hud.js';
import { HudClip } from '../src/hud/clip-player.js';
import { ResultScreen, resultAvatarAction, resultScoreStart } from '../src/hud/result-screen.js';
import type { ArcadeHudFrameState } from '../src/hud/types.js';
import type { GameAssetPack, HudClipNode } from '../src/types.js';

function context() {
  const drawImage = vi.fn();
  const clearRect = vi.fn();
  const target = {
    drawImage, clearRect, getImageData: vi.fn(), globalAlpha: 1,
    createLinearGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 16 }),
  };
  const ctx = new Proxy(target, {
    get(obj, key) {
      return key in obj ? Reflect.get(obj, key) : () => {};
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, drawImage, clearRect };
}

const cast: HudClipNode = { p: -1, x: 0, y: 0, sx: 1, sy: 1, w: 20, h: 40, px: 10, py: 20, s: [0] };
const params = { difficulty: 0, track: 1, norm: 0 };

describe('Mate result presentation', () => {
  it.each([['1,010,000', 42], ['518,778', 146], ['1,590', 270]] as const)(
    'aligns the %s number run against the same right edge',
    (text, expected) => {
      // CNUM.64/131/133/135 and 0xade140–0xade210.
      expect(resultScoreStart(text, 576, 62, 42, 78)).toBe(expected);
    },
  );

  it('selects the native CommonAvatar result action families and distinguishes interruptions', () => {
    expect(resultAvatarAction(0, false)).toBe('resultAAA');
    expect(resultAvatarAction(7, false)).toBe('resultAAA');
    expect(resultAvatarAction(8, false)).toBe('resultS');
    expect(resultAvatarAction(11, false)).toBe('resultS');
    expect(resultAvatarAction(12, false)).toBe('resultSSS');
    expect(resultAvatarAction(13, true)).toBe('resultInterrupted');
  });

  it('maps a trimmed sprite back into its cast box on its own atlas page', () => {
    const { ctx, drawImage } = context();
    const pages = [{}, {}] as CanvasImageSource[];
    const rects = [[6, 10, 5, 8, 1, 2, 3, 10, 20]];
    const clip = new HudClip({ length: 0, nodes: [cast] }, rects, undefined, null,
      { pages, rects, pageBySprite: Uint16Array.of(1) });
    clip.draw(ctx, 0, params);
    expect(drawImage).toHaveBeenCalledWith(pages[1], 6, 10, 5, 8, -6, -14, 10, 16);
  });

  it('expands the result belt around its CIMG pivot when the height track changes', () => {
    const { ctx, drawImage } = context();
    const image = {} as CanvasImageSource;
    const clip = new HudClip({ length: 10, nodes: [{ ...cast, k: { h: [0, 40, 1, 0, 0, 10, 150, 1, 0, 0] } }] },
      [[0, 0, 20, 40]], image, null);
    clip.draw(ctx, 10, params);
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 20, 40, -10, -75, 20, 150);
  });

  it('paints the final Surfboard header without clearing the result surface or playing its end clip', () => {
    const { ctx, drawImage, clearRect } = context();
    const texture = {} as CanvasImageSource;
    const effect = {} as CanvasImageSource;
    const pack = {
      hudTextures: { playing_00: texture, clips: effect },
      hudLayout: {
        clips: { clips: { resultFailed: { length: 20, nodes: [cast] } }, sprites: [[0, 0, 20, 40]] },
      },
    } as unknown as GameAssetPack;
    const canvas = { width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const hud = new ArcadeHudRenderer(canvas, { assetPack: pack });
    hud.renderResultHeader(ctx, {
      snapshot: {
        score: 1590, maxCombo: 2, counts: { jhv: 0, jcr: 9, jus: 0, atk: 0, mis: 10 },
        finished: true, skillFailed: true, cleared: false, gaugePoints: 0,
      } as SimulationSnapshot,
      curFrame: 500, curMs: 500 * 1000 / 60,
      song: { title: 'Result test', artist: '', difficultyId: 4, level: 16 },
      options: DEFAULT_PLAY_OPTIONS,
    } satisfies ArcadeHudFrameState);
    expect(clearRect).not.toHaveBeenCalled();
    expect(drawImage).toHaveBeenCalledWith(texture, 1682, 74, 216, 64, 856, 70, 216, 64);
    expect(drawImage.mock.calls.some(call => call[0] === effect)).toBe(false);
  });
});

it('loads and paints an oversized result page without readback or losing trimmed sprite placement', async () => {
  const { ctx, drawImage } = context();
  const canvas = { width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const screen = new ResultScreen(canvas, () => {});
  const source = { width: 3000, height: 3000, close: vi.fn() };
  const chart = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t4\t1');
  const snapshot = new SimulationEngine(chart).getSnapshot();
  const names = ['failed', 'failedEffect', 'character', 'avatarPosition', 'scoreCard', 'score',
    'rankCard', 'rank_d', 'combo', 'skill', 'judges', 'details'];
  const clips = Object.fromEntries(names.map(name => [name, { length: 10, nodes: [] as HudClipNode[] }]));
  clips.background = { length: 10, nodes: [cast] };
  const sheet = {
    clips, sprites: [[2600, 2300, 5, 8, 0, 2, 3, 10, 20]], backgroundPlate: 0,
    scoreDigits: [Array(11).fill(0)], scoreWidth: 80, digitAdvance: 10, commaWidth: 5,
  };
  vi.stubGlobal('fetch', async (path: string) => path.endsWith('.json')
    ? Response.json(sheet) : new Response(new Blob()));
  vi.stubGlobal('createImageBitmap', async (_source: unknown, ...region: number[]) =>
    region.length < 4 ? source : { width: region[2], height: region[3], close: vi.fn() });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage: vi.fn() }; }
  });
  try {
    const pack = {
      baseUrl: '/pack',
      manifest: { result: { pages: ['result.png'], metadata: 'result.json' } },
      hudTextures: {},
    } as unknown as GameAssetPack;
    screen.show({
      snapshot, song: { title: 'Result test', artist: '', difficultyId: 4, level: 16 },
      detail: summarizeResultJudgements(chart.judgeTicks, []),
    }, pack);
    await vi.waitFor(() => {
      screen.redraw();
      expect(drawImage).toHaveBeenCalledWith(expect.any(OffscreenCanvas), 4, 4, 5, 8, -6, -14, 10, 16);
    });
    expect(source.close).toHaveBeenCalledTimes(1);
    expect(ctx.getImageData).not.toHaveBeenCalled();
  } finally {
    screen.hide();
    vi.unstubAllGlobals();
  }
});
