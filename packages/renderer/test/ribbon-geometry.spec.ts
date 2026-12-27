import { describe, expect, it } from 'vitest';
import { SPACE, parseC2s } from '@muniplay/core';
import {
  NOTE_VERTEX_FLOATS,
  NOTE_Y_MAX,
  NOTE_Z_MAX,
  NOTE_Z_MIN,
  RIBBON_FLAG,
  RIBBON_VERTEX_FLOATS,
  RibbonBatcher,
  buildAirChevronMesh,
  buildAirStemMesh,
  buildNote9SliceMesh,
  calcActiveHoldGlow,
  calcAirHeightTaper,
} from '@muniplay/renderer';

function computeTriangleNormalY(batcher: RibbonBatcher, triIndex: number): number {
  const i0 = batcher.indices[triIndex * 3];
  const i1 = batcher.indices[triIndex * 3 + 1];
  const i2 = batcher.indices[triIndex * 3 + 2];
  const v = batcher.vertices;

  const ax = v[i0 * RIBBON_VERTEX_FLOATS];
  const ay = v[i0 * RIBBON_VERTEX_FLOATS + 1];
  const az = v[i0 * RIBBON_VERTEX_FLOATS + 2];

  const bx = v[i1 * RIBBON_VERTEX_FLOATS];
  const by = v[i1 * RIBBON_VERTEX_FLOATS + 1];
  const bz = v[i1 * RIBBON_VERTEX_FLOATS + 2];

  const cx = v[i2 * RIBBON_VERTEX_FLOATS];
  const cy = v[i2 * RIBBON_VERTEX_FLOATS + 1];
  const cz = v[i2 * RIBBON_VERTEX_FLOATS + 2];

  const e1x = bx - ax;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2z = cz - az;
  // Cross product (e1 x e2).y = e1z * e2x - e1x * e2z
  void ay;
  void by;
  void cy;
  return e1z * e2x - e1x * e2z;
}

describe('ribbon-geometry: Z-clipping, reverse-scroll winding flip, SLC/NCL, taper, zero-GC', () => {
  it('analytically clips segments to Z in [-600, +50] and clips held ribbons at Z_JUDGE (-65)', () => {
    const batcher = new RibbonBatcher(64);

    // Segment extending beyond both Z=-600 and Z=+50
    const emitted = batcher.emitClippedQuad(
      -16, 0, 0, 150, 0.0,
      0, 16, 0, -850, 1.0,
      1, 1, 1, 1,
      RIBBON_FLAG.HOLD,
      1.0,
    );
    expect(emitted).toBe(true);
    expect(batcher.quadCount).toBe(1);

    // Every emitted vertex Z must lie strictly within [-600, +50]
    for (let i = 0; i < batcher.vertexCount; i++) {
      const z = batcher.vertices[i * RIBBON_VERTEX_FLOATS + 2];
      expect(z).toBeGreaterThanOrEqual(SPACE.RIBBON_CLIP_Z_MIN - 1e-4);
      expect(z).toBeLessThanOrEqual(SPACE.RIBBON_CLIP_Z_MAX + 1e-4);
    }

    // Check exact clipped endpoints (t0 = (50-150)/(-1000) = 0.1, t1 = (-600-150)/(-1000) = 0.75)
    expect(batcher.vertices[2]).toBeCloseTo(50.0, 4);
    expect(batcher.vertices[4]).toBeCloseTo(0.1, 4); // v0 interpolated
    expect(batcher.vertices[2 * RIBBON_VERTEX_FLOATS + 2]).toBeCloseTo(-600.0, 4);
    expect(batcher.vertices[2 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(0.75, 4); // v1 interpolated

    // Completely out-of-range segment is rejected
    batcher.reset();
    expect(
      batcher.emitClippedQuad(
        -8, 8, 0, -650, 0,
        -8, 8, 0, -900, 1,
        1, 1, 1, 1,
        RIBBON_FLAG.HOLD,
        1.0,
      ),
    ).toBe(false);
    expect(batcher.quadCount).toBe(0);

    // Actively held segment clips consumed part at Z_JUDGE = -65.0
    batcher.reset();
    batcher.emitClippedQuad(
      -8, 8, 0, 20, 0.0,
      -8, 8, 0, -280, 1.0,
      1, 1, 1, 1,
      RIBBON_FLAG.HOLD,
      calcActiveHoldGlow(0.25),
      SPACE.RIBBON_CLIP_Z_MIN,
      SPACE.Z_JUDGE,
    );
    expect(batcher.quadCount).toBe(1);
    expect(batcher.vertices[2]).toBeCloseTo(SPACE.Z_JUDGE, 4);
    expect(batcher.vertices[10]).toBeCloseTo(1.75, 5); // 1.5 + 0.25 * sin(PI/2)
  });

  it('flips triangle winding when z1 > z0 (negative Soflan reverse scroll) so +Y normal never inverts', () => {
    const batcher = new RibbonBatcher(64);

    // 1. Forward scroll: z0 = -100, z1 = -300 (z1 < z0)
    batcher.emitClippedQuad(
      -8, 8, 0, -100, 0,
      -8, 8, 0, -300, 1,
      0.2, 0.8, 1, 0.9,
      RIBBON_FLAG.SLIDE_WITH_GUIDE,
      1.0,
    );
    expect(computeTriangleNormalY(batcher, 0)).toBeGreaterThan(0);
    expect(computeTriangleNormalY(batcher, 1)).toBeGreaterThan(0);

    // 2. Negative Soflan reverse scroll: z0 = -300, z1 = -100 (z1 > z0)
    batcher.reset();
    batcher.emitClippedQuad(
      -8, 8, 0, -300, 0,
      -8, 8, 0, -100, 1,
      0.2, 0.8, 1, 0.9,
      RIBBON_FLAG.SLIDE_WITH_GUIDE,
      1.0,
    );
    // Both triangles MUST still face +Y upward so back-face culling never hides reversed ribbons!
    expect(computeTriangleNormalY(batcher, 0)).toBeGreaterThan(0);
    expect(computeTriangleNormalY(batcher, 1)).toBeGreaterThan(0);
  });

  it('handles SLC continuous UV + joint suppression and NCL slideMode===1 guide-line flag', () => {
    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        // Chained SLD (relay joint at bar 1 tick 96 -> jointCount = 1, slideMode = 0 -> SLIDE_WITH_GUIDE)
        'SLD\t1\t0\t0\t4\t96\t4\t4\tSLD',
        'SLD\t1\t96\t4\t4\t96\t8\t4\tSLD',
        // Chained SLC (non-relay interior at bar 2 tick 96 -> jointCount = 0, continuous UV)
        'SLC\t2\t0\t0\t4\t96\t4\t4\tSLD',
        'SLC\t2\t96\t4\t4\t96\t8\t4\tSLD',
        // NCL (slideMode = 1 -> SLIDE_NO_GUIDE)
        'SLD\t3\t0\t2\t4\t96\t6\t4\tNCL',
      ].join('\n'),
    );

    const sldNote = chart.notes[0];
    const slcNote = chart.notes[1];
    const nclNote = chart.notes[2];

    const batcher = new RibbonBatcher(128);

    // SLD: emits 2 body quads + 1 interior relay joint quad, with SLIDE_WITH_GUIDE flag
    batcher.emitGroundSlide(chart, sldNote, 0, 0, 1.5, true, true, false, 0);
    expect(batcher.jointCount).toBe(1);
    expect(batcher.vertices[9]).toBe(RIBBON_FLAG.SLIDE_WITH_GUIDE);

    // SLC: emits 2 body quads with ZERO interior joints and continuous UV v: 0 -> 0.5 -> 1.0
    batcher.reset();
    batcher.emitGroundSlide(chart, slcNote, 120, 2000, 1.5, true, true, false, 0);
    expect(batcher.jointCount).toBe(0);
    expect(batcher.quadCount).toBe(2);
    const v0Start = batcher.vertices[0 * RIBBON_VERTEX_FLOATS + 4];
    const v0End = batcher.vertices[2 * RIBBON_VERTEX_FLOATS + 4];
    const v1Start = batcher.vertices[4 * RIBBON_VERTEX_FLOATS + 4];
    const v1End = batcher.vertices[6 * RIBBON_VERTEX_FLOATS + 4];
    expect(v0Start).toBeCloseTo(0.0, 4);
    expect(v0End).toBeCloseTo(0.5, 4);
    expect(v1Start).toBeCloseTo(0.5, 4);
    expect(v1End).toBeCloseTo(1.0, 4);

    // NCL: slideMode === 1 sets RIBBON_FLAG.SLIDE_NO_GUIDE
    batcher.reset();
    expect(nclNote.slideMode).toBe(1);
    batcher.emitGroundSlide(chart, nclNote, 240, 4000, 1.5, true, true, false, 0);
    expect(batcher.quadCount).toBe(1);
    expect(batcher.vertices[9]).toBe(RIBBON_FLAG.SLIDE_NO_GUIDE);
  });

  it('splits the Slide segment being played at the judge line by time, even while scrolling is stopped', () => {
    // 120 BPM: one bar is 2000 ms; scrolling stops for the second half of the bar.
    const chart = parseC2s(
      ['BPM\t0\t0\t120', 'SFL\t0\t192\t96\t0.0', 'SLD\t0\t0\t0\t4\t384\t8\t4\tSLD', 'HLD\t0\t0\t0\t4\t384'].join('\n'),
    );
    const slide = chart.notes.find((n) => n.slideNodes)!;
    const hold = chart.notes.find((n) => n.noteType === 1)!;
    const batcher = new RibbonBatcher(64);
    const vAt = (vertex: number): number => batcher.vertices[vertex * RIBBON_VERTEX_FLOATS + 4];
    const zAt = (vertex: number): number => batcher.vertices[vertex * RIBBON_VERTEX_FLOATS + 2];

    for (const ms of [1100, 1300]) {
      batcher.reset();
      batcher.emitGroundSlide(chart, slide, ms * 0.06, ms, 1.5, true, true, true, 0);
      expect(batcher.quadCount).toBe(1);
      expect(zAt(0)).toBeCloseTo(SPACE.Z_JUDGE, 4);
      expect(vAt(0)).toBeCloseTo(ms / 2000, 4);

      batcher.reset();
      batcher.emitGroundSlide(chart, slide, ms * 0.06, ms, 1.5, true, true, false, 0);
      const last = batcher.quadCount - 1;
      expect(zAt(last * 4)).toBeCloseTo(SPACE.Z_JUDGE, 4);
      expect(vAt(last * 4)).toBeCloseTo(ms / 2000, 4);

      batcher.reset();
      batcher.emitGroundHold(chart, hold, ms * 0.06, ms, 1.5, true, true, true, 0);
      expect(zAt(0)).toBeCloseTo(SPACE.Z_JUDGE, 4);
      expect(vAt(0)).toBeCloseTo(1 - ms / 2000, 4);
    }
  });

  it('verifies Air height taper, Layer 28 drop-shadows, and Air-Crush NON rail suppression', () => {
    expect(calcAirHeightTaper(-5)).toBe(0.75);
    expect(calcAirHeightTaper(0)).toBe(0.75);
    expect(calcAirHeightTaper(15.574 * 0.5)).toBeCloseTo(0.7, 5);
    expect(calcAirHeightTaper(15.574)).toBe(0.65);
    expect(calcAirHeightTaper(25)).toBe(0.65);

    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        'TAP\t1\t0\t2\t4',
        'AHD\t1\t0\t2\t4\tTAP\t96\tDEF',
        'ALD\t1\t96\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tCYN',
        'ALD\t1\t192\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tNON',
      ].join('\n'),
    );

    const ahdNote = chart.notes[0];
    const aldCyan = chart.notes[1];
    const aldNon = chart.notes[2];

    const batcher = new RibbonBatcher(128);
    // AHD emits 1 shadow quad (Layer 28) + 1 tapered 3D AirHold ribbon quad
    batcher.emitAirHold(chart, ahdNote, 60, 1000, 1.5, true, true, false, 0, true, true);
    expect(batcher.quadCount).toBe(2);
    expect(batcher.vertices[9]).toBe(RIBBON_FLAG.AIR_SHADOW);
    expect(batcher.vertices[4 * RIBBON_VERTEX_FLOATS + 9]).toBe(RIBBON_FLAG.AIR_RIBBON);

    // ALD with color CYN emits 2 rail quads
    batcher.reset();
    batcher.emitAirCrushRails(chart, aldCyan, 60, 1000, 1.5, true, true);
    expect(batcher.quadCount).toBe(2);
    expect(batcher.vertices[9]).toBe(RIBBON_FLAG.AIR_CRUSH_RAIL);

    // ALD with color NON (railInvisible) emits ZERO rail quads!
    batcher.reset();
    batcher.emitAirCrushRails(chart, aldNon, 60, 1000, 1.5, true, true);
    expect(batcher.quadCount).toBe(0);
  });

  it('maintains zero steady-state allocations over 1,000 consecutive frames', () => {
    const batcher = new RibbonBatcher(256);
    const initialVertsRef = batcher.vertices;
    const initialIndsRef = batcher.indices;

    for (let frame = 0; frame < 1000; frame++) {
      batcher.reset();
      for (let q = 0; q < 64; q++) {
        batcher.emitClippedQuad(
          -16, 16, 0, -65 - q * 5, 0,
          -16, 16, 0, -70 - q * 5, 1,
          0.2, 0.8, 1.0, 0.85,
          RIBBON_FLAG.SLIDE_WITH_GUIDE,
          1.2,
        );
      }
    }

    expect(batcher.allocCount).toBe(0);
    expect(batcher.vertices).toBe(initialVertsRef);
    expect(batcher.indices).toBe(initialIndsRef);
  });

  it('generates valid 9-slice 3D note, Air chevron, and Air stem procedural meshes', () => {
    const noteMesh = buildNote9SliceMesh();
    expect(noteMesh.vertexCount).toBeGreaterThan(20);
    expect(noteMesh.indexCount % 3).toBe(0);

    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < noteMesh.vertexCount; i++) {
      const y = noteMesh.vertices[i * NOTE_VERTEX_FLOATS + 2];
      const z = noteMesh.vertices[i * NOTE_VERTEX_FLOATS + 3];
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      if (y > maxY) maxY = y;
    }
    expect(minZ).toBeCloseTo(NOTE_Z_MIN, 4);
    expect(maxZ).toBeCloseTo(NOTE_Z_MAX, 4);
    expect(maxY).toBeCloseTo(NOTE_Y_MAX, 4);

    const chevron = buildAirChevronMesh();
    expect(chevron.vertexCount).toBeGreaterThan(12);
    expect(chevron.indexCount % 3).toBe(0);

    const stem = buildAirStemMesh();
    expect(stem.vertexCount).toBe(16);
    expect(stem.indexCount).toBe(24);
  });
});
