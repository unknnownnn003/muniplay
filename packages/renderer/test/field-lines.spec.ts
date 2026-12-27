import { expect, it } from 'vitest';
import { FIELD_GEOMETRY } from '../src/webgl2/field-lines.js';

// Recover one point of the projected plane independently of strip ordering.
function sample(x: number, z: number, divisions: number) {
  const { vertices: v, ranges } = FIELD_GEOMETRY;
  const { first, count } = ranges[divisions];
  for (let i = 4 * (first + 6); i < 4 * (first + count); i += 12) {
    const ax = v[i], az = v[i + 1];
    const bx = v[i + 4] - ax, bz = v[i + 5] - az;
    const cx = v[i + 8] - ax, cz = v[i + 9] - az;
    const det = bx * cz - cx * bz;
    const b = ((x - ax) * cz - (z - az) * cx) / det;
    const c = (bx * (z - az) - bz * (x - ax)) / det;
    const a = 1 - b - c;
    if (Math.min(a, b, c) >= -1e-6) {
      return [2, 3].map(j => a * v[i + j] + b * v[i + j + 4] + c * v[i + j + 8]);
    }
  }
  return [];
}

it('submits each native mesh behind the same six deck vertices', () => {
  const { vertices, ranges } = FIELD_GEOMETRY;
  for (const d of [0, 2, 4, 8, 16]) {
    const { first, count } = ranges[d];
    expect(count).toBe(6 + (d === 8 ? 216 : d ? 96 : 0));
    expect(vertices.slice(first * 4, first * 4 + 24)).toEqual(vertices.slice(0, 24));
    expect(sample(0, 1, d)).toEqual([]);
  }
});

it('keeps U seams, including the reversed right edge and the asymmetric 16 strip', () => {
  expect(sample(0.0625, -313.6, 2)[0]).toBeCloseTo(32.5 / 64, 6);
  expect(sample(16.0625, -313.6, 2)[0]).toBeGreaterThan(0.9);
  expect(sample(16.0625, -313.6, 4)[0]).toBeCloseTo(32.5 / 64, 6);
  expect(sample(31.9375, -313.6, 4)[1]).toBeCloseTo(1.5, 6);
  expect(sample(31.9375, -313.6, 4)[0]).toBeCloseTo(32.5 / 64, 6);
  expect(sample(0.03125, -313.6, 16)[0]).toBeCloseTo(32.5 / 64, 6);
  expect(sample(-30, -313.6, 16)[0]).toBeCloseTo(8.009, 5);
});

it('uses the actual 08 diagonals and samples row 42 at screen y=420', () => {
  // 1080p, camera 0. The centre samples texel 7, one pixel to the
  // right is in the triangle from the middle spine to the near edge.
  const z = -208.64885459;
  const [u, v] = sample(0, z, 8);
  expect(u * 16).toBeCloseTo(7.5, 5);
  expect(v * 64 - 0.5).toBeCloseTo(42.303926, 4);
  const offset = 1 / 8.533078215;
  expect(sample(offset, z, 8)[0] * 16).toBeCloseTo(7.5 + (10 - 7.5) * ((1 + z / 315) +
    (offset - 0.32 * (1 + z / 315)) / 0.56), 5);
  expect(sample(-0.4, -472.5, 8)[0] * 16).toBeCloseTo(6.25, 5);
  expect(sample(32.8, 0, 8)).toEqual([]);
});

it('crosses the FieldLine alpha reference on either side of the 08 diagonal', () => {
  const f = 540 / Math.tan(27.5 * Math.PI / 360);
  const t = 54 / 190.5;
  // Native alpha bytes for rows 42/43 and 44/45 of column 7.
  for (const [y, a0, a1, expected] of [[420, 179, 186, 20.85], [460, 192, 198, 29.38]]) {
    const r = (y - 540) / f;
    const z = 44 - 57 * (1 - t * r) / (r + t);
    const x = (44 - z + 57 * t) / (f * Math.sqrt(1 + t * t));
    const [u, v] = sample(x, z, 8);
    const fraction = (64 * v - 0.5) % 1;
    const alpha = (a0 + (a1 - a0) * fraction) * (8.5 - 16 * u);
    expect(alpha).toBeCloseTo(expected, 1);
    expect(alpha >= 25).toBe(y === 460);
  }
});
