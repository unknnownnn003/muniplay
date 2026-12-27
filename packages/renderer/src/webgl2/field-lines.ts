// chu_notesfield_line_*_v10.svo, shared by all ten colours.
// Each pair is the U range across one four-unit interval, left to right.
// The seams on either side of a lane can have different U coordinates.
const U2 = [
  0.5, 1.0, 0.038184583, 0.045009673, 0.045009673, 0.051834762, 0.051834762, 0.05865985,
  0.05865985, 0.06548494, 0.06548494, 0.07231003, 0.07231003, 0.07913515, 0.0, 0.5,
  0.5, 1.0, 0.92755234, 0.93401945, 0.93401945, 0.9404865, 0.9404865, 0.94695354,
  0.94695354, 0.9534206, 0.9534206, 0.9598877, 0.9598877, 0.9663547, 1.0, 0.5,
];
const U4 = [
  0.50000006, 1.0, 0.11305821, 0.16833562, 0.16833562, 0.22361302, 0.0, 0.5,
  0.5, 1.0, 0.06978366, 0.12506104, 0.12506104, 0.18033844, 0.0, 0.5,
  0.5, 1.0, 0.8196616, 0.874939, 0.874939, 0.9302165, 0.0, 0.5,
  0.5, 1.0, 0.7763871, 0.8316645, 0.8316645, 0.88694197, 1.0, 0.5,
];
const U16 = [
  8.518, 7.5, -6.4887733, -5.5, -5.5, -4.5, -4.5, -3.4999998,
  -3.4999998, -2.5, -2.5, -1.5, -1.5, -0.5, -0.5, 0.5,
  0.5, 1.5, 1.5, 2.5, 2.5, 3.5, 3.5, 4.5,
  4.5, 5.5, 5.5, 6.5, 6.5, 7.5, 7.5, 8.518,
];

// The centre spine and the diagonals on each side determine the UV slope.
// Interpolating a single width across the trapezoid gives a different profile.
const STRIP8 = [
  4, 6, 7,  6, 4, 5,  4, 2, 5,  2, 4, 1,
  0, 1, 4,  0, 4, 3,  7, 3, 4,  3, 7, 8,
];
// Preserve float32 positions, including the near-zero centre spine.
const X8 = [
  -32.8, -32.56, -32.32, -32.0, -32.0, -32.0, -31.68, -31.44, -31.2,
  -24.8, -24.56, -24.32, -24.0, -24.0, -24.0, -23.68, -23.44, -23.2,
  -16.8, -16.56, -16.32, -16.0, -16.0, -16.0, -15.68, -15.440001, -15.2,
  -8.8, -8.56, -8.32, -8.0, -8.0, -8.0, -7.6800003, -7.44, -7.2,
  -0.8, -0.56, -0.32, 2.9802322e-08, 0.0, -2.9802322e-08, 0.31999993, 0.55999994, 0.8,
  7.2, 7.44, 7.68, 8.0, 8.0, 8.0, 8.32, 8.559999, 8.8,
  15.2, 15.44, 15.68, 16.0, 16.0, 16.0, 16.32, 16.56, 16.8,
  23.2, 23.44, 23.68, 24.0, 24.0, 24.0, 24.32, 24.56, 24.8,
  31.2, 31.44, 31.68, 32.0, 32.0, 32.0, 32.32, 32.56, 32.8,
];
const Z8 = [-630, -315, 0, -630, -315, 0, 0, -315, -630];
const U8 = [5 / 16, 7.5 / 16, 10 / 16];

/** One static VBO. Each range starts with the deck so the last deck pass
 * can submit the guide triangles in order with no additional draw. */
function buildFieldGeometry() {
  const data: number[] = [];
  const ranges: Record<number, { first: number; count: number }> = {};
  for (const division of [0, 2, 4, 8, 16]) {
    const first = data.length / 4;
    // x, z, u, v. The deck is identified by negative V.
    for (const k of [0, 1, 2, 2, 1, 3]) data.push(k & 1 ? 36 : -36, k & 2 ? -600 : 50, 0, -1);
    if (division === 8) {
      for (let i = 0; i < X8.length; i += 9) {
        for (const k of STRIP8) {
          const z = Z8[k];
          data.push(X8[i + k], z, U8[Math.floor(k / 3)], 1 + z / 630);
        }
      }
    } else if (division) {
      const u = division === 2 ? U2 : division === 4 ? U4 : U16;
      for (let lane = 0; lane < 16; lane++) {
        const v = division !== 16 && (lane === 0 || lane === 15) ? 1 : 0;
        for (const k of [0, 2, 1, 3, 1, 2]) {
          data.push((lane + (k & 1)) * 4 - 32, k & 2 ? 0 : -627.2,
            u[2 * lane + (k & 1)], v + (k >> 1));
        }
      }
    }
    ranges[division] = { first, count: data.length / 4 - first };
  }
  return { vertices: new Float32Array(data), ranges };
}

export const FIELD_GEOMETRY = buildFieldGeometry();
