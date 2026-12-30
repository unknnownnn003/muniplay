import { constants, deflateRawSync, inflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { inflateRaw } from '../src/pack/inflate.js';

function random(seed: number): () => number {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
}

it('matches zlib on stored, fixed and dynamic streams and seeded random data', () => {
  const next = random(0xca7a109);
  const sizes = [0, 1, 2, 257, 258, 259, 32_767, 32_768, 32_769, 65_535, 65_536, 131_073];
  for (let i = 0; i < 80; i++) sizes.push(next() % 32_768);
  const seen = new Set();
  for (const size of sizes) {
    const alphabet = [256, 13, 2][next() % 3];
    const original = Buffer.from(Uint8Array.from({ length: size }, () => next() % alphabet));
    for (const options of [{ level: 0 }, { level: 6, strategy: constants.Z_FIXED }, { level: 9 }, { strategy: constants.Z_HUFFMAN_ONLY }]) {
      const compressed = deflateRawSync(original, options);
      seen.add((compressed[0] >>> 1) & 3);
      expect(Buffer.from(inflateRaw(compressed)).equals(inflateRawSync(compressed))).toBe(true);
    }
  }
  expect(seen).toEqual(new Set([0, 1, 2]));
});

it('keeps history across blocks and decodes a stored block after Huffman lookahead', () => {
  // A fixed block containing one literal and EOB, followed by a stored block.
  const mixed = Uint8Array.of(0x72, 0x04, 0x04, 0x01, 0x00, 0xfe, 0xff, 0x42);
  expect(inflateRaw(mixed)).toEqual(Uint8Array.of(0x41, 0x42));
  const bytes = Buffer.alloc(130_000);
  const next = random(42);
  for (let i = 0; i < 32_768; i++) bytes[i] = next();
  for (let i = 32_768; i < bytes.length; i++) bytes[i] = bytes[i - 32_768];
  expect(Buffer.from(inflateRaw(deflateRawSync(bytes))).equals(bytes)).toBe(true);
});

it('rejects reserved blocks, invalid stored lengths, bad distances, tree errors, truncation and trailing bytes', () => {
  const bad = [
    [0x07], // Reserved block type.
    [0x01, 0x01, 0x00, 0xff, 0xff, 0x41], // Invalid stored length complement.
    [0x03, 0x02, 0x00], // Fixed match without output history.
    [0x05, 0x00, 0x00, 0x00], // Empty dynamic code-length tree.
    [0x05, 0x00, 0x92, 0x00], // Oversubscribed dynamic code-length tree.
  ];
  for (const bytes of bad) {
    expect(() => inflateRaw(Uint8Array.from(bytes))).toThrow(/Invalid raw deflate/);
  }
  for (const level of [0, 1, 9]) {
    const compressed = deflateRawSync(Buffer.from('abcdefg'.repeat(400)), { level });
    for (const length of [0, 1, compressed.length - 1]) {
      expect(() => inflateRaw(compressed.subarray(0, length))).toThrow(/Invalid raw deflate/);
    }
    expect(() => inflateRaw(Buffer.concat([compressed, Buffer.of(0)]))).toThrow(/trailing data/);
  }
});

it('accepts 64 MiB and rejects one extra decompressed byte', () => {
  const limit = 64 * 1024 * 1024;
  const bytes = Buffer.alloc(limit + 1, 0x89);
  const atLimit = inflateRaw(deflateRawSync(bytes.subarray(0, limit), { level: 1 }));
  expect(atLimit.length).toBe(limit);
  expect(atLimit[limit - 1]).toBe(0x89);
  expect(() => inflateRaw(deflateRawSync(bytes, { level: 1 }))).toThrow(/output exceeds 64 MiB/);
});
