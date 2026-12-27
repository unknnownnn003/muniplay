import { describe, expect, it } from 'vitest';
import { buildSkillRuntime, BUILTIN_SKILLS, DEFAULT_PLAY_OPTIONS, type SimulationSnapshot } from '@muniplay/core';
import { ArcadeHudRenderer, INTRO_FRAMES } from '../src/hud/arcade-hud.js';
import { createHudClips, HudClip, sampleClipTrack } from '../src/hud/clip-player.js';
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
  it.each([false, true])('keeps the skull wipe inside its mask sheet (padding=%s)', (padded) => {
    const { ctx, draws } = createMockContext();
    const scratch = createMockContext();
    const surface = {} as CanvasImageSource;
    const offset = padded ? 254 : 0;
    const clip = new HudClip({ length: 40, nodes: [leaf({
      w: 512, h: 512,
      mask: [[-254 + offset, 0, 1 + offset, 128], [40 + offset, 106, 216 + offset, 128]],
      maskSprite: 1,
      glow: [{ s: 2, k: [0, 0.5, 1, 0, 0] }],
      k: { m: [20, 0, 1, 0, 0, 40, 1, 1, 0, 0] },
    })] }, [[1, 1, 320, 320], [500, 1, 512 + offset, 128], [400, 1, 320, 320]], IMAGE, { ctx: scratch.ctx, surface });
    clip.draw(ctx, 20, PARAMS);
    clip.draw(ctx, 40, PARAMS);
    expect(scratch.draws.map(d => d.args.slice(0, 4))).toEqual([
      [1, 1, 320, 320], [500, 1, 255, 128],
      [400, 1, 320, 320], [500, 1, 255, 128],
      [1, 1, 320, 320], [540 + offset, 107, 176, 22],
      [400, 1, 320, 320], [540 + offset, 107, 176, 22],
    ]);
    expect(draws.map(d => d.args)).toEqual(Array(4).fill([0, 0, 320, 320, -5, -5, 512, 512]));
  });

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
    expect(hud.introLeadMs).toBeCloseTo(((INTRO_FRAMES + 20) * 1000) / 60, 6);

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
    expect(INTRO_FRAMES).toBe(227);
    expect(clipDraws(-228)).toBe(0);
    expect(clipDraws(-227)).toBe(1);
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

it.each([true, false])('plays mutually exclusive interruptions including their out clips (skip=%s)', skip => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([]);
  for (const key of ['skip', 'death']) {
    const x = key === 'skip' ? 10 : 20;
    clips.clips[key + 'In'] = { length: key === 'skip' ? 180 : 110, nodes: [leaf({ x })] };
    clips.clips[key + 'Out'] = { length: 20, nodes: [leaf({ x: x + 1 })] };
  }
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: { hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips } } as unknown as GameAssetPack,
  });
  const sample = (age: number) => {
    draws.length = 0;
    hud.render({
      snapshot: { finishFrame: 120, finished: true, skillFailed: true, trackSkipped: skip, lamp: 'FC', counts: {} },
      curFrame: 120 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 }, options: DEFAULT_PLAY_OPTIONS,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === IMAGE).map(d => d.matrix[4]);
  };
  expect(sample(179)).toEqual([skip ? 10 : 20]);
  expect(sample(180)).toEqual([skip ? 11 : 21]);
  expect(sample(199)).toEqual([skip ? 11 : 21]);
  expect(sample(200)).toEqual([]);
});

it('switches the READY clip after the authored 68 frames and 500 ms hold', () => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([leaf({ x: 1 })]);
  clips.clips.startOut = { length: 125, nodes: [leaf({ x: 2 })] };
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: { hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips } } as unknown as GameAssetPack,
  });
  for (const curFrame of [-130, -129]) {
    hud.render({ curFrame, snapshot: { counts: {} }, song: { title: '', artist: '', difficultyId: 3, level: 15 },
      options: DEFAULT_PLAY_OPTIONS } as unknown as ArcadeHudFrameState);
  }
  expect(draws.filter(d => d.img === IMAGE).map(d => d.matrix[4])).toEqual([1, 2]);
});

it('projects skill planes, binds selected art, restores the tile and keeps the empty pack silent', () => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([]);
  clips.clips.skillBack = { length: 200, nodes: [leaf({ x: 4 })] };
  clips.clips.skillRings = { length: 190, nodes: [leaf({ x: 5, basis: [1, 0.4, 0, 0.5] })] };
  clips.clips.skillFront = { length: 200, nodes: [
    leaf({ role: 'character', s: undefined }), leaf({ role: 'skillIcon', s: undefined }),
  ] };
  const icon = { id: 'icon' }, art = { id: 'selected-art' };
  const pack = { hudTextures: { playing_00: {}, playing_01: {}, clips: IMAGE, skill_data_00: icon }, hudLayout: { clips } };
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: pack as unknown as GameAssetPack,
  });
  hud.setSkill(buildSkillRuntime(BUILTIN_SKILLS['104003'], 1));
  expect(hud.introLeadMs).toBeCloseTo(487 * 1000 / 60);
  const sample = (age: number) => {
    draws.length = 0;
    hud.render({
      snapshot: { finished: false, startSkillCount: 2, skillRemaining: 10, counts: {} },
      curFrame: -457 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
      profile: { characterArt: art }, options: DEFAULT_PLAY_OPTIONS,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === art).length;
  };
  expect(sample(-1)).toBe(0);
  expect(sample(52)).toBe(1);
  expect(draws.find(d => d.img === IMAGE && d.matrix[4] === 5)?.matrix.slice(0, 4)).toEqual([1, 0.4, 0, 0.5]);
  expect(draws.filter(d => d.img === icon && d.args[1] === 2014).map(d => d.args[0])).toEqual([30, 4]);
  expect(sample(200)).toBe(0);
  expect(sample(215)).toBe(0);
  delete (clips.clips as Record<string, unknown>).skillFront;
  hud.setAssetPack(pack as unknown as GameAssetPack);
  expect(hud.introLeadMs).toBeCloseTo(247 * 1000 / 60);
  expect(sample(52)).toBe(0);
});

it.each([[true, -227], [false, -247]] as const)('enters the card, icon and avatar after setup (skill=%s)', (skill, start) => {
  const { ctx, draws } = createMockContext();
  const moves: number[][] = [];
  ctx.translate = (...position) => { moves.push(position); };
  const clips = sheet([]);
  clips.clips.skillBack = clips.clips.skillFront = { length: 200, nodes: [] };
  const card = {}, icon = {}, avatar = {};
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: { hudTextures: { playing_00: {}, playing_01: card, skill_data_00: icon, clips: IMAGE,
      avatar_body: avatar, avatar_skin: {}, avatar_face: {} }, hudLayout: { clips } } as unknown as GameAssetPack,
  });
  const sample = (age: number) => {
    draws.length = moves.length = 0;
    ctx.globalAlpha = 1;
    hud.render({
      snapshot: { startSkillCount: skill ? 1 : 0, counts: {} },
      curFrame: start + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
      options: DEFAULT_PLAY_OPTIONS,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === card || d.img === icon || d.img === avatar).map(d => d.img);
  };
  for (const age of [-250, -100, -26, -1]) expect(sample(age)).toEqual([]);
  expect(sample(0)).toContain(card);
  expect(moves).toContainEqual([-612, 0]);
  expect(sample(10)).not.toContain(avatar);
  expect(sample(15)).toContain(icon);
  expect(moves).toContainEqual([8, 0]);
  expect(sample(24)).toContain(avatar);
  expect(moves).toContainEqual([41, 0]);
  expect(sample(35)).toContain(avatar);
  expect(moves).toContainEqual([170, 840]);
  expect(sample(-1)).toEqual([]);
});

it('replaces the hand-drawn flash with each result clip at the correct boundary', () => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([]);
  const names = ['gameSuccess', 'gameFailed', 'resultSuccess', 'resultFailed'];
  names.forEach((key, i) => { clips.clips[key] = { length: 65, nodes: [leaf({ x: i })] }; });
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: { hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips } } as unknown as GameAssetPack,
  });
  const sample = (age: number, cleared: boolean, skillFailed = false) => {
    draws.length = 0;
    hud.render({
      snapshot: { finishFrame: 100, finished: true, skillFailed, cleared, gauge: cleared ? 1 : 0, counts: {} },
      curFrame: 100 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
      options: DEFAULT_PLAY_OPTIONS, resultAt: 330,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === IMAGE).map(d => d.matrix[4]);
  };
  expect(sample(121, true)).toEqual([]);
  expect(sample(121, false)).toEqual([]);
  expect(sample(122, true)).toEqual([0]);
  expect(sample(122, false)).toEqual([1]);
  expect(sample(230, true)).toEqual([2]);
  expect(sample(230, false)).toEqual([3]);
  expect(sample(179, false, true)).toEqual([1]);
  expect(sample(180, false, true)).toEqual([3]);
});

it.each([['FC', 205], ['AJ', 207], ['AJC', 207]] as const)(
  'waits for the %s clip through its last active frame', (lamp, length) => {
    const { ctx, draws } = createMockContext();
    const clips = sheet([]);
    clips.clips.fullCombo = { length: 205, nodes: [leaf({ x: 1 })] };
    clips.clips.allJustice = { length: 207, nodes: [leaf({ x: 2 })] };
    clips.clips.gameSuccess = { length: 70, nodes: [leaf({ x: 3 })] };
    const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
      assetPack: { hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips } } as unknown as GameAssetPack,
    });
    const sample = (age: number) => {
      draws.length = 0;
      hud.render({
        snapshot: { finishFrame: 100, finished: true, lamp, cleared: true, counts: {} },
        curFrame: 102 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
        options: DEFAULT_PLAY_OPTIONS,
      } as unknown as ArcadeHudFrameState);
      return draws.filter(d => d.img === IMAGE).map(d => d.matrix[4]);
    };
    expect(sample(length - 1)).toEqual([lamp === 'FC' ? 1 : 2]);
    expect(sample(length)).toEqual([]);
    expect(sample(length + 119)).toEqual([]);
    expect(sample(length + 120)).toEqual([3]);
  },
);

it('keeps the pre-bonus game decision until result entry, including after a seek', () => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([]);
  ['gameSuccess', 'gameFailed', 'resultSuccess', 'resultFailed'].forEach((key, i) => {
    clips.clips[key] = { length: 20, nodes: [leaf({ x: i })] };
  });
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: { hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips } } as unknown as GameAssetPack,
  });
  function sample(age: number, cleared: boolean) {
    draws.length = 0;
    hud.render({
      snapshot: {
        finishFrame: 100, finished: true, counts: {}, afterSkillCount: 1, cleared,
        gaugeSpec: { norm: 4, max: 10 }, beforeAfterPoints: cleared ? 59999 : 60000,
        gaugePoints: cleared ? 60000 : 59999,
      },
      curFrame: 100 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
      options: DEFAULT_PLAY_OPTIONS,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === IMAGE).map(d => d.matrix[4]);
  }
  expect(sample(381, true)).toEqual([1]);
  expect(sample(382, true)).toEqual([2]);
  expect(sample(122, false)).toEqual([0]);
  expect(sample(381, false)).toEqual([0]);
  expect(sample(382, false)).toEqual([3]);
});

it('negates both static and sampled SurfRide RZ before composing a 2D child', () => {
  const clips = createHudClips(sheet([
    { p: -1, x: 0, y: 0, r: 30, sx: 1, sy: 1 },
    leaf({ p: 0, x: 10, k: { r: [0, 0, 1, 0, 0, 20, 120, 1, 0, 0] } }),
  ]), IMAGE)!;
  const { ctx, draws } = createMockContext();
  clips.allJustice!.draw(ctx, 10, PARAMS);
  expect(draws[0].matrix).toEqual([0, -1, 1, 0, Math.sqrt(75), -5].map(v => expect.closeTo(v, 9)));
});

it('can inherit position without inheriting colour, while DISPLAY still hides descendants', () => {
  const group = { p: -1, x: 20, y: 30, sx: 1, sy: 1, a: 0 };
  const clips = createHudClips(sheet([
    group, leaf({ p: 0 }), leaf({ p: 0, localAlpha: 1, a: 0.25 }),
    { ...group, d: 0 }, leaf({ p: 3, localAlpha: 1 }),
  ]), IMAGE)!;
  const { ctx, draws } = createMockContext();
  clips.fullCombo!.draw(ctx, 0, PARAMS);
  expect(draws.map(d => [d.alpha, d.matrix[4], d.matrix[5]])).toEqual([[0.25, 20, 30]]);
});

it('runs an independent award avatar above the dimmer, leaving the play avatar behind it until out', () => {
  const { ctx, draws } = createMockContext();
  const clips = sheet([leaf({ x: 300 }), leaf({ role: 'avatar', s: undefined, a: 0.5 })]);
  const atlas = {} as CanvasImageSource;
  const zero = [0, 0, 0, 0, 0, 0];
  const pose = (x: number) => ({
    x: zero, y: zero, knee: zero, roll: zero, kneeAngle: zero, arm0: zero, arm1: zero,
    foot0: zero, foot1: zero, crest: zero, faceX: zero, faceY: zero, length: 200,
    clip: { length: 200, nodes: [leaf({ k: { x: [0, x, 1, 0, 0, 200, x + 200, 1, 0, 0] } })] },
  });
  const hud = new ArcadeHudRenderer({ width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement, {
    assetPack: {
      hudTextures: { playing_00: {}, clips: IMAGE, avatar: atlas },
      hudLayout: { clips, avatarSprites: clips.sprites,
        avatarMotions: { play02: pose(0), allJustice: pose(400), fullCombo: pose(800) } },
    } as unknown as GameAssetPack,
  });
  const sample = (age: number, lamp: string, showCharacterWing = true) => {
    draws.length = 0;
    ctx.globalAlpha = 1;
    hud.render({
      snapshot: { finishFrame: 100, finished: true, lamp, combo: 1, totalCount: 1, counts: { mis: 0 } },
      curFrame: 100 + age, song: { title: '', artist: '', difficultyId: 0, level: 3 },
      profile: { showCharacterWing }, options: DEFAULT_PLAY_OPTIONS,
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === IMAGE || d.img === atlas).map(d => d.matrix[4]);
  };
  expect(sample(0, 'AJ')).toEqual([0]);
  expect(sample(40, 'AJ')).toEqual([40, 300, 438]);
  expect(draws.find(d => d.img === atlas && d.matrix[4] === 438)?.alpha).toBe(0.5);
  expect(sample(80, 'AJC')).toEqual([300, 478]);
  expect(sample(92, 'FC')).toEqual([300, 890]);
  expect(sample(21, 'FC')).toEqual([0, 300, 819]);
  expect(sample(23, 'AJ', false)).toEqual([300]);
  expect(sample(24, 'NONE')).toEqual([3]);
  expect(sample(80, 'NONE')).toEqual([]);
});

it('draws stock bursts on both sides of the quota and stops at their individual clip ends', () => {
  const { ctx, draws } = createMockContext();
  const canvas = { width: 1920, height: 1080, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const clips = sheet([]);
  clips.clips.stockNormal = { length: 20, nodes: [leaf({})] };
  clips.clips.stockSuccess = { length: 25, nodes: [leaf({ s: [1] })] };
  const pack = {
    hudTextures: { playing_00: {}, clips: IMAGE }, hudLayout: { clips },
  } as unknown as GameAssetPack;
  const hud = new ArcadeHudRenderer(canvas, { assetPack: pack });
  function frame(curFrame: number, gaugePoints: number) {
    draws.length = 0;
    hud.render({
      curFrame, options: DEFAULT_PLAY_OPTIONS, song: { difficultyId: 0, level: 1 },
      snapshot: { counts: {}, gaugePoints, gaugeSpec: { norm: 2, max: 10 }, cleared: gaugePoints >= 24000 },
    } as unknown as ArcadeHudFrameState);
    return draws.filter(d => d.img === IMAGE).map(d => d.args[0]);
  }
  expect(frame(0, 0)).toEqual([]);
  expect(frame(1, 24000)).toEqual([0, 20]);
  expect(frame(21, 24000)).toEqual([20]);
  expect(frame(26, 24000)).toEqual([]);
  expect(frame(27, 23999)).toEqual([]);
  hud.dispose();
});
