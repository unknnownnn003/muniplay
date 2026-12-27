import { describe, expect, it } from 'vitest';
import type { SimulationSnapshot } from '@muniplay/core';
import { AvatarMotion } from '../src/hud/avatar-motion.js';
import { HudClip } from '../src/hud/clip-player.js';

const zero = [0, 0, 0, 0, 0, 0];
const pose = {
  length: 540, x: zero, y: zero, roll: zero, knee: zero, kneeAngle: zero,
  foot0: zero, foot1: zero, arm0: zero, arm1: zero, crest: zero, faceX: zero, faceY: zero,
};
const motions = {
  idle: { ...pose, length: 800 }, play04: { ...pose, length: 420 },
  play00: pose, play01: pose, play02: pose, death: { ...pose, length: 240 },
  miss: { ...pose, length: 60, faceY: [0, 0, 0, 0, 0, 0, 3, 140, 0, 0, 0, 54, 0, 0, 0, 0] },
};

function snapshot(mis: number, combo = 0, skillFailed = false, totalCount = 2356): SimulationSnapshot {
  return { counts: { mis }, combo, totalCount, skillFailed } as SimulationSnapshot;
}

describe('Playing_01 avatar', () => {
  it.each([[-247, 0], [-227, 2]])('waves once from %i, restores the item and folds at Play', (start, entries) => {
    const motion = new AvatarMotion();
    const pack = { ...motions, start: { ...pose, length: 50 } };
    const state = { ...snapshot(0), startSkillCount: entries };
    const at = (frame: number) => {
      motion.update(pack, frame, state);
      return [motion.currentAction, motion.localFrame];
    };
    expect(at(start - 1)).toEqual(['', 0]);
    expect(at(start)).toEqual(['start', 0]);
    expect(at(start + 49)).toEqual(['start', 49]);
    expect(at(start + 50)).toEqual(['idle', 0]);
    expect(at(-4)).toEqual(['idle', -4 - start - 50]);
    expect(at(-3)).toEqual(['play04', 0]);
    expect(at(0)).toEqual(['play04', 3]);
    expect(at(start + 21)).toEqual(['start', 21]);
    motion.update(motions, start + 5, state);
    expect(motion.currentAction).toBe('idle');
  });

  it('selects every frame from the 3030 MASTER no-input MISS sequence', () => {
    const motion = new AvatarMotion();
    const events = [
      141, 143, 152, 154, 158, 160, 169, 175, 177, 186, 192, 194, 202, 208, 211, 219,
      221, 225, 228, 236, 242, 244, 253, 259, 261, 270, 276, 278, 286, 289, 292, 295,
    ];
    // Inclusive intervals for the supplied prefix followed by silence.
    const playing = [
      [132, 140], [201, 201], [203, 207], [212, 218], [220, 220], [229, 235], [237, 241],
      [246, 252], [254, 258], [262, 269], [271, 275], [279, 285], [288, 288], [296, 356],
    ];
    let count = 0;
    for (let frame = 132; frame <= 356; frame++) {
      if (frame === events[count]) count++;
      motion.update(motions, frame, snapshot(count));
      const run = playing.find(([lo, hi]) => lo <= frame && frame <= hi);
      const age = frame - (run ? run[0] : events[count - 1]);
      expect(motion.currentAction, String(frame)).toBe(run ? 'play04' : 'miss');
      expect(motion.localFrame, String(frame)).toBe(age);
      expect(motion.faceY, String(frame)).toBe(!run && age >= 3 && age < 54 ? 140 : 0);
    }
  });

  it('orders a new MISS after a due return and clears pending returns on failure and rewind', () => {
    const motion = new AvatarMotion();
    const step = (f: number, n: number, combo = 0, failed = false) => {
      motion.update(motions, f, snapshot(n, combo, failed));
      return motion.currentAction;
    };
    expect(step(0, 6)).toBe('play04');
    expect(step(1, 7)).toBe('miss');
    expect(step(61, 8)).toBe('miss');
    expect(motion.localFrame).toBe(0);
    expect(step(120, 8, 589)).toBe('miss');
    expect(step(121, 8, 589)).toBe('play04');
    expect(step(122, 8, 589)).toBe('play00');
    expect(step(123, 9)).toBe('miss');
    expect(step(124, 10, 0, true)).toBe('death');
    expect(step(125, 10, 1767)).toBe('play02');
    expect(step(183, 10, 1767)).toBe('play02');
    expect(step(184, 11)).toBe('miss');
    expect(step(100, 5, 1178)).toBe('play01');
    expect(step(244, 5, 1178)).toBe('play01');
  });

  it('wraps Thunder relative to its first key and indexes the baked aura independently', () => {
    const leaf = { p: -1, x: 0, y: 0, sx: 1, sy: 1, w: 1, h: 1, px: 0, py: 0 };
    const clip = new HudClip({ length: 540, nodes: [
      { ...leaf, s: [0, 1], periods: { c: 8 }, k: { c: [3, 0, 0, 0, 0, 8, 1, 0, 0, 0] } },
      { ...leaf, frames: [1, 0] },
    ] }, [[0, 0, 1, 1], [1, 0, 1, 1]], {} as CanvasImageSource, null);
    const xs: number[] = [];
    const ctx = {
      save() {}, restore() {}, transform() {}, globalAlpha: 1,
      drawImage(_: unknown, x: number) { xs.push(x); },
    } as unknown as CanvasRenderingContext2D;
    for (const frame of [0, 3, 10, 11]) clip.draw(ctx, frame, { difficulty: 0, norm: 0, track: 1 });
    expect(xs).toEqual([1, 1, 0, 0, 1, 0, 0, 0]);
  });
});
