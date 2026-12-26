import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, type SimulationSnapshot } from '@muniplay/core';
import { ArcadeHudRenderer, INTRO_FRAMES } from '../src/hud/arcade-hud.js';
import { createHudClips, sampleClipTrack } from '../src/hud/clip-player.js';
import type { ArcadeHudFrameState } from '../src/hud/types.js';
import type { GameAssetPack, HudClipNode, HudClipSheet } from '../src/types.js';

const IMAGE = { id: 'clips' } as unknown as CanvasImageSource;
const PARAMS = { difficulty: 0, track: 1, norm: 0 };

function createMockContext() {
  const draws: Array<{ img: unknown; args: number[]; alpha: number; matrix: number[] }> = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  const target: Record<string, unknown> = {
    globalAlpha: 1,
    transform: (...m: number[]) => (matrix = m),
    drawImage: (img: unknown, ...args: number[]) =>
      draws.push({ img, args, alpha: target.globalAlpha as number, matrix }),
    measureText: () => ({ width: 10 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  };
  const ctx = new Proxy(target, {
    get: (t, k) => (k in t ? t[k as string] : () => {}),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, draws };
}

const leaf = (over: Partial<HudClipNode>): HudClipNode => ({
  p: -1, x: 0, y: 0, sx: 1, sy: 1, w: 10, h: 10, px: 5, py: 5, s: [0], ...over,
});

function sheet(nodes: HudClipNode[]): HudClipSheet {
  const clip = { length: 190, nodes };
  return {
    clips: { startIn: clip, startOut: clip, allJustice: clip, fullCombo: clip },
    sprites: [[0, 0, 10, 10], [20, 0, 10, 10]],
  };
}

describe('Surfride clip player', () => {
  it('samples hold, linear and Hermite keys and clamps outside the range', () => {
    const track = (mode: number, out = 0, into = 0) => Float64Array.from([10, 2, mode, 0, out, 20, 6, 0, into, 0]);
    expect(sampleClipTrack(track(1), 0)).toBe(2);
    expect(sampleClipTrack(track(1), 99)).toBe(6);
    expect(sampleClipTrack(track(0), 19)).toBe(2);
    expect(sampleClipTrack(track(1), 15)).toBe(4);
    expect(sampleClipTrack(track(2), 12.5)).toBeCloseTo(2 + 4 * 0.15625, 9);
    // Tangents equal to the slope reproduce the straight line
    expect(sampleClipTrack(track(2, 0.4, 0.4), 13)).toBeCloseTo(3.2, 9);
  });

  it('composes parents, multiplies alpha, skips hidden branches and honours `ns`', () => {
    const group = { p: -1, x: 100, y: 50, sx: 2, sy: 3, a: 0.5 };
    const clips = createHudClips(
      sheet([
        group,
        leaf({ p: 0, x: 10, y: 10, a: 0.5 }),
        leaf({ p: 0, x: 10, y: 10, ns: 1 }),
        { p: -1, x: 0, y: 0, sx: 1, sy: 1, d: 0 },
        leaf({ p: 3 }),
      ]),
      IMAGE,
    )!;
    const { ctx, draws } = createMockContext();
    clips.allJustice!.draw(ctx, 0, PARAMS);
    expect(draws.map((d) => d.matrix)).toEqual([
      [2, 0, 0, 3, 120, 80],
      [1, 0, 0, 1, 120, 80],
    ].map((m) => m.map((v) => expect.closeTo(v, 9))));
    expect(draws.map((d) => d.alpha)).toEqual([0.25, 0.5]);
  });

  it('selects sprites from crop tracks and song parameters', () => {
    const clips = createHudClips(
      sheet([
        leaf({ s: [0, 1], k: { c: [0, 0, 0, 0, 0, 5, 1, 0, 0, 0] } }),
        leaf({ s: [0, 1], role: 'track' }),
      ]),
      IMAGE,
    )!;
    const { ctx, draws } = createMockContext();
    clips.startIn!.draw(ctx, 4, { ...PARAMS, track: 2 });
    clips.startIn!.draw(ctx, 5, { ...PARAMS, track: 9 });
    expect(draws.map((d) => d.args[0])).toEqual([0, 20, 20, 20]);
  });

  it('plays the start sequence only ahead of chart time 0 and the banner after the end', () => {
    const { ctx, draws } = createMockContext();
    const canvas = { width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const pack = {
      hudTextures: { playing_00: { id: 'playing_00' }, clips: IMAGE },
      hudLayout: { clips: sheet([leaf({})]) },
    } as unknown as GameAssetPack;
    const hud = new ArcadeHudRenderer(canvas, { assetPack: pack });
    expect(hud.introLeadMs).toBeCloseTo((INTRO_FRAMES * 1000) / 60, 6);

    const clipDraws = (curFrame: number, over: Partial<SimulationSnapshot> = {}) => {
      draws.length = 0;
      hud.render({
        snapshot: {
          mode: 'autoplay', curFrame, curMs: (curFrame * 1000) / 60, score: 0, ceilingScore: 0, maxScore: 1_010_000,
          combo: 0, maxCombo: 0, rank: 'D', lamp: 'NONE', gauge: 0, cleared: false, trackSkipped: false,
          judgedCount: 0, totalCount: 1, counts: { jhv: 0, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 },
          holdLoopActive: false, slideLoopActive: false, airHoldLoopActive: false, finished: false, ...over,
        },
        curFrame,
        options: DEFAULT_PLAY_OPTIONS,
        song: { musicId: 1, title: '', artist: '', difficultyId: 0, difficultyName: 'BASIC', level: 3 },
        profile: {},
      } as unknown as ArcadeHudFrameState);
      return draws.filter((d) => d.img === IMAGE).length;
    };
    expect(clipDraws(-INTRO_FRAMES)).toBe(1);
    expect(clipDraws(-1)).toBe(1);
    expect(clipDraws(0)).toBe(0);
    const end = { finished: true, cleared: true, lamp: 'AJC' } as const;
    // The award waits two frames after the final judgement (SPEC §6).
    expect(clipDraws(998, end)).toBe(0);
    expect(clipDraws(999, end)).toBe(0);
    expect(clipDraws(1000, end)).toBe(1);
    expect(clipDraws(1180, end)).toBe(1);
    expect(clipDraws(1200, end)).toBe(0);

    hud.setVisible(false);
    expect(hud.introLeadMs).toBe(0);
    hud.dispose();
  });
});
