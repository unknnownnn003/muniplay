import { describe, expect, it } from 'vitest';
import { parseC2s, SPACE, type ChartData } from '@muniplay/core';
import { calcActiveHoldGlow, holdGlowPhase, noteAnimationFrame } from '../src/geometry/ribbon-batcher.js';
import { NOTE_MODEL_VERTEX_FLOATS } from '../src/geometry/note-model-batcher.js';
import type { GameAssetPack, NoteModelPartData } from '../src/types.js';
import { ArcadeNoteCollector, createArcadeFrame } from '../src/webgl2/arcade-notes.js';

/** Each family gets its own rect.u0, so that its triangles can be found in the batch. */
const FAMILY = {
  ntt_airup: 0.1,
  ntt_airdw: 0.2,
  ntt_ahline: 0.3,
  ntt_ahroof: 0.4,
  ntt_ahact: 0.5,
  ntt_ahsdw: 0.6,
  ntt_tap: 0.11,
  ntt_ahtapend: 0.12,
  ntt_hold: 0.13,
  ntt_slide: 0.14,
  ntt_slideend: 0.15,
  ntt_holdend: 0.16,
};
const RECT = { air_roof: 0.7, air_line: 0.8, air_shadow: 0.85, air_ladder_line: 0.9 };

function createPack(): GameAssetPack {
  const meshes: Record<string, Record<string, NoteModelPartData[]>> = {};
  for (const [family, u0] of Object.entries(FAMILY)) {
    const parts: NoteModelPartData[] = [
      {
        role: 'base',
        blend: 'alpha',
        rect: [u0, 0, 1, 1],
        // The v range beyond 1 makes the texture repeat, hence scroll.
        verts: [-1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, -4, 0, 2, 1],
        indices: [0, 1, 2],
      },
    ];
    meshes[family] = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [String(i + 1).padStart(2, '0'), parts]),
    );
  }
  const rects = Object.fromEntries(Object.entries(RECT).map(([key, u0]) => [key, { u0, v0: 0, u1: 1, v1: 1 }]));
  return { notesAtlas: { meshes, rects } } as unknown as GameAssetPack;
}

function collect(chart: ChartData, ms: number, batch: 'airModels' | 'groundModels' = 'airModels', autoplay = true) {
  const notes = new ArcadeNoteCollector(createPack());
  notes.setChart(chart);
  const f = createArcadeFrame();
  f.visualMs = ms;
  f.visualFrame = f.curFrame = ms * 0.06;
  f.timeSec = ms / 1000;
  f.speedValue = 0.8;
  f.isAutoplay = autoplay;
  notes.collect(chart, f);
  const { vertices, vertexCount } = notes[batch];
  return (u0: number): number[][] => {
    const found: number[][] = [];
    for (let i = 0; i < vertexCount; i++) {
      const v = vertices.subarray(i * NOTE_MODEL_VERTEX_FLOATS, (i + 1) * NOTE_MODEL_VERTEX_FLOATS);
      if (Math.abs(v[5] - u0) < 1e-6) found.push([...v]);
    }
    return found;
  };
}

const Z = 2;
const V = 4;
const ALPHA = 9;
const parse = (...lines: string[]) => parseC2s(['BPM\t0\t0\t120', ...lines].join('\n'));

describe('ArcadeNoteCollector ground notes', () => {
  const ground = (...lines: string[]) => collect(parse(...lines), 1500, 'groundModels');

  it('scales the entire ground model and standalone Air, keeping both long Air arrows unchanged', () => {
    const pack = createPack();
    const parts = pack.notesAtlas.meshes.ntt_tap['04'];
    parts.push({ ...parts[0], role: 'cha_eff' });
    for (const air of ['AIR', 'AHD', 'ASD']) {
      const suffix = air === 'AIR' ? 'DEF' : air === 'AHD' ? '96\tDEF' : '5.0\t96\t4\t4\t5.0\tDEF';
      const chart = parse('TAP\t1\t0\t4\t4', `${air}\t1\t0\t4\t4\tTAP\t${suffix}`);
      const notes = new ArcadeNoteCollector(pack);
      notes.setChart(chart);
      const f = createArcadeFrame();
      f.speedValue = 0.8;
      f.visualMs = 1500;
      f.thickness = 1.3;
      notes.collect(chart, f);
      for (const [batch, rect, depth, count] of [
        [notes.groundModels, FAMILY.ntt_tap, 5.2, 2],
        [notes.airModels, FAMILY.ntt_airup, air === 'AIR' ? 5.2 : 4, 1],
      ] as const) {
        const z = [];
        for (let i = 0; i < batch.vertexCount; i++) {
          const o = i * NOTE_MODEL_VERTEX_FLOATS;
          if (Math.abs(batch.vertices[o + 5] - rect) < 1e-5) z.push(batch.vertices[o + Z]);
        }
        expect(z).toHaveLength(count * 3);
        for (let i = 0; i < z.length; i += 3) {
          expect(z[i] - z[i + 2]).toBeCloseTo(depth, 4);
        }
      }
    }
  });

  it('keeps a Tap red under an Air note and turns the end of a long note green', () => {
    const tap = ground('TAP\t1\t0\t4\t4', 'ASD\t1\t0\t4\t4\tTAP\t5.0\t96\t4\t4\t5.0\tDEF');
    expect(tap(FAMILY.ntt_tap)).toHaveLength(3);
    expect(tap(FAMILY.ntt_ahtapend)).toHaveLength(0);

    const slide = ground('SLD\t1\t0\t4\t4\t48\t4\t4\tSLD', 'AHD\t1\t48\t4\t4\tSLD\t96\tDEF');
    expect(slide(FAMILY.ntt_ahtapend)).toHaveLength(3);
    expect(slide(FAMILY.ntt_slideend)).toHaveLength(0);
  });

  it('marks the nodes inside a Slide with the end model', () => {
    const slide = ground('SLD\t1\t0\t4\t4\t48\t4\t4\tSLD', 'SLD\t1\t48\t4\t4\t48\t8\t4\tSLD');
    expect(slide(FAMILY.ntt_slide)).toHaveLength(3);
    expect(slide(FAMILY.ntt_slideend)).toHaveLength(6);
  });

  it('draws a Tap over the start of a Hold in the same place', () => {
    const chart = parse('TAP\t1\t0\t4\t4', 'HLD\t1\t0\t4\t4\t96');
    const notes = new ArcadeNoteCollector(createPack());
    notes.setChart(chart);
    const f = createArcadeFrame();
    f.speedValue = 0.8;
    f.visualMs = 1500;
    notes.collect(chart, f);
    const { vertices, vertexCount } = notes.groundModels;
    const last = vertices[(vertexCount - 1) * NOTE_MODEL_VERTEX_FLOATS + 5];
    expect(last).toBeCloseTo(FAMILY.ntt_tap, 5);
  });
});

describe('ArcadeNoteCollector Air notes', () => {
  // 120 BPM: one bar lasts 2000 ms, so the hold spans 2000..4000 ms.
  const hold = parse('TAP\t1\t0\t4\t4', 'AHD\t1\t0\t4\t4\tTAP\t384\tDEF');

  it('scales the AirSlide arrow by its quantized head height even on a one-tick Slide', () => {
    const arrow = (height: number) => {
      const chart = parse(
        'BPM\t1\t0\t5280', 'SLD\t1\t0\t-1\t9\t1\t-3\t2\tSLD',
        `ASC\t1\t1\t-3\t2\tSLD\t${height}\t1\t31\t1\t1.0\tDEF`,
      );
      return collect(chart, 1500)(FAMILY.ntt_airup).map((v) => v[1]);
    };
    expect(arrow(1)).toEqual([0, 0, 0]);
    expect(arrow(3.04)).toEqual([0, 0, 0.5]);
    expect(arrow(5)).toEqual([0, 0, 1]);
    expect(arrow(7)).toEqual([0, 0, 1.5]);
  });

  it('keeps a rising AirSlide and its action when the arrow is flat', () => {
    const chart = parse('TAP\t1\t0\t4\t4', 'ASD\t1\t0\t4\t4\tTAP\t1.0\t96\t8\t4\t5.0\tDEF');
    const air = collect(chart, 1500);
    expect(air(FAMILY.ntt_airup).map((v) => v[1])).toEqual([0, 0, 0]);
    expect(air(RECT.air_roof).some((v) => v[1] > 0)).toBe(true);
    expect(air(RECT.air_shadow)).toHaveLength(4);
    expect(air(FAMILY.ntt_ahact)).toHaveLength(3);
    expect(air(FAMILY.ntt_ahsdw)).toHaveLength(3);
    expect(chart.judgeTicks.filter((t) => t.judgeGroup === 'AIR').map((t) => t.category)).toEqual(['AIR', 'AIR_ACTION']);
  });

  it('splits an AirSlide at the judge line by time when its ends scroll at different speeds', () => {
    // The start scrolls 1000 times as fast as the end, which an SLA area puts on timeline 1.
    const slide = parse(
      'SLP\t1\t0\t384\t1000\t0', 'SLP\t1\t0\t384\t1\t1', 'SLA\t1\t380\t0\t2\t10\t1',
      'TAP\t1\t0\t0\t16', 'ASD\t1\t0\t0\t16\tTAP\t5.0\t384\t0\t2\t5.0\tDEF',
    );
    const nodes = slide.notes.find((n) => n.airSlideNodes)!.airSlideNodes!;
    expect(nodes.map((n) => n.timelineId)).toEqual([0, 1]);
    const width = (ms: number, autoplay = true) => {
      const roof = collect(slide, ms, 'airModels', autoplay)(RECT.air_roof).filter(
        (v) => Math.abs(v[Z] - SPACE.Z_JUDGE) < 1e-3,
      );
      expect(roof.length).toBeGreaterThan(0);
      const x = roof.map((v) => v[0]);
      return (Math.max(...x) - Math.min(...x)) / (0.75 * SPACE.LANE_WIDTH);
    };
    expect(width(2100)).toBeCloseTo(15.3, 3);
    expect(width(3000)).toBeCloseTo(9, 3);
    expect(width(3000, false)).toBeCloseTo(9, 3);
    // The passed half stays, held or not, and keeps widening towards its start.
    for (const autoplay of [true, false]) {
      const x = collect(slide, 3000, 'airModels', autoplay)(RECT.air_roof).filter((v) => v[Z] > SPACE.Z_JUDGE + 1).map((v) => v[0]);
      expect((Math.max(...x) - Math.min(...x)) / (0.75 * SPACE.LANE_WIDTH)).toBeCloseTo(16, 3);
    }
  });

  it('keeps the AirHold roof running past the judge line and brightens it while held', () => {
    const before = collect(hold, 1000)(FAMILY.ntt_ahroof);
    expect(before[0][ALPHA]).toBeCloseTo(27 / 255, 5);

    const held = collect(hold, 3000)(FAMILY.ntt_ahroof);
    expect(held[0][ALPHA]).toBeCloseTo(80 / 255, 5);
    expect(held[0][Z]).toBeGreaterThan(SPACE.Z_JUDGE);
    expect(held[2][Z]).toBeLessThan(SPACE.Z_JUDGE);

    expect(collect(hold, 4100)(FAMILY.ntt_ahroof)).toHaveLength(0);
  });

  it('draws the arrow after the upright line of its hold', () => {
    const notes = new ArcadeNoteCollector(createPack());
    notes.setChart(hold);
    const f = createArcadeFrame();
    f.speedValue = 0.8;
    f.isAutoplay = true;
    notes.collect(hold, f);
    const rects = Array.from(
      { length: notes.airModels.vertexCount },
      (_, i) => notes.airModels.vertices[i * NOTE_MODEL_VERTEX_FLOATS + 5],
    );
    const line = rects.findIndex((u) => Math.abs(u - FAMILY.ntt_ahline) < 1e-6);
    const arrow = rects.findIndex((u) => Math.abs(u - FAMILY.ntt_airup) < 1e-6);
    expect(line).toBeGreaterThanOrEqual(0);
    expect(arrow).toBeGreaterThan(line);
  });

  it('samples scrolling UVs on the play clock even when media time advances separately', () => {
    const chart = parse('TAP\t1\t0\t0\t4', 'AIR\t1\t0\t0\t4\tTAP\tDEF');
    const notes = new ArcadeNoteCollector(createPack());
    notes.setChart(chart);
    const frame = createArcadeFrame();
    frame.speedValue = 0.8;
    const sample = (media: number, visual: number) => {
      frame.curFrame = media;
      frame.timeSec = media / 60;
      frame.visualFrame = visual;
      frame.visualMs = visual * 1000 / 60;
      notes.collect(chart, frame);
      expect(notes.airModels.vertexCount).toBeGreaterThan(0);
      return notes.airModels.vertices[V];
    };
    expect(sample(-30, 0)).toBeCloseTo(0, 6);
    expect(sample(14, 12)).toBeCloseTo(0.5, 6);
    expect(sample(14, 16)).toBeCloseTo(16 / 24, 6);
    expect(sample(14, 12.1)).toBeCloseTo(12.09375 / 24, 6);
  });

  it('pulses held joints once per 20 scroll frames and freezes on SFL stops', () => {
    const plain = parse('HLD\t0\t0\t4\t4\t384');
    const stopped = parse('SFL\t0\t0\t384\t0.000000', 'HLD\t0\t0\t4\t4\t384');
    const glow = (chart: ChartData, frame: number) =>
      calcActiveHoldGlow(holdGlowPhase(noteAnimationFrame(chart, frame * 1000 / 60)));
    expect(glow(plain, 5)).toBeCloseTo(1.75, 6);
    expect(glow(plain, 15)).toBeCloseTo(1.25, 6);
    expect(glow(plain, 25)).toBeCloseTo(1.75, 6);
    expect(glow(stopped, 5)).toBeCloseTo(1.5, 6);
    expect(glow(stopped, 15)).toBeCloseTo(1.5, 6);
  });

  it('scrolls arrows on the soflan clock, downward ones at 0.4x', () => {
    const plain = parse('TAP\t1\t0\t0\t4', 'AIR\t1\t0\t0\t4\tTAP\tDEF', 'TAP\t1\t0\t8\t4', 'ADW\t1\t0\t8\t4\tTAP\tDEF');
    const at = collect(plain, 200); // 12 frames
    expect(at(FAMILY.ntt_airup)[0][V]).toBeCloseTo(0.5, 5);
    expect(at(FAMILY.ntt_airdw)[0][V]).toBeCloseTo(0.2, 5);

    const stopped = parse('SFL\t0\t0\t384\t0.000000', 'TAP\t1\t0\t0\t4', 'AIR\t1\t0\t0\t4\tTAP\tDEF');
    expect(collect(stopped, 1000)(FAMILY.ntt_airup)[0][V]).toBeCloseTo(0, 5);
  });

  it('draws AirCrush lines at half width unless the colour is DEF, and none for NON', () => {
    const width = (color: string) => {
      const chart = parse(`ALD\t1\t0\t4\t4\t0\t5.0\t192\t4\t4\t5.0\t${color}`);
      const quad = collect(chart, 1000)(RECT.air_ladder_line);
      if (quad.length) expect(quad[0][10]).toBe(4); // wrap, level zero only
      return quad.length === 0 ? 0 : quad[1][0] - quad[0][0];
    };
    expect(width('DEF')).toBeCloseTo(3.92, 4);
    expect(width('CYN')).toBeCloseTo(1.96, 4);
    expect(width('NON')).toBe(0);
  });
});
