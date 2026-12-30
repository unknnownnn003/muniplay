import { MAX_PACK_BYTES } from './binary.js';

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function invalid(reason: string): never {
  throw new Error(`Invalid raw deflate: ${reason}`);
}

interface Huffman {
  bits: number;
  table: Uint16Array;
}

function huffman(lengths: Uint8Array, kind: 'codes' | 'literals' | 'distances'): Huffman {
  const counts = new Uint16Array(16);
  let bits = 0;
  for (const length of lengths) {
    if (!length) continue;
    counts[length]++;
    bits = Math.max(bits, length);
  }
  if (!bits && kind === 'distances') return { bits: 0, table: new Uint16Array(1) };
  const next = new Uint16Array(bits + 1);
  let remaining = 1;
  for (let size = 1; size <= bits; size++) {
    remaining = remaining * 2 - counts[size];
    if (remaining < 0) invalid('oversubscribed Huffman tree');
    next[size] = (next[size - 1] + counts[size - 1]) << 1;
  }
  if (remaining && (kind === 'codes' || bits !== 1 || counts[1] !== 1)) {
    invalid('incomplete Huffman tree');
  }

  // Deflate transmits the most significant code bit first into the low bits of the buffer.
  const table = new Uint16Array(1 << bits);
  for (let symbol = 0; symbol < lengths.length; symbol++) {
    const size = lengths[symbol];
    if (!size) continue;
    let code = next[size]++;
    let reversed = 0;
    for (let i = 0; i < size; i++, code >>>= 1) reversed = (reversed << 1) | (code & 1);
    const entry = (symbol << 4) | size;
    for (let i = reversed; i < table.length; i += 1 << size) table[i] = entry;
  }
  return { bits, table };
}

const fixedLengths = new Uint8Array(288);
fixedLengths.fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280);
const FIXED_LITERALS = huffman(fixedLengths, 'literals');
const FIXED_DISTANCES = huffman(new Uint8Array(32).fill(5), 'distances');

class Bits {
  private offset = 0;
  private buffer = 0;
  private available = 0;

  constructor(private readonly bytes: Uint8Array) {}

  private fill(count: number): void {
    while (this.available < count && this.offset < this.bytes.length) {
      this.buffer |= this.bytes[this.offset++] << this.available;
      this.available += 8;
    }
  }

  private consume(count: number): void {
    if (count > this.available) invalid('truncated input');
    this.buffer >>>= count;
    this.available -= count;
  }

  read(count: number): number {
    this.fill(count);
    const value = this.buffer & ((1 << count) - 1);
    this.consume(count);
    return value;
  }

  symbol(tree: Huffman): number {
    this.fill(tree.bits);
    const entry = tree.table[this.buffer & (tree.table.length - 1)];
    if (!entry) invalid('invalid Huffman code');
    this.consume(entry & 15);
    return entry >>> 4;
  }

  stored(): Uint8Array {
    // Huffman lookahead can have read whole bytes from this block.
    this.offset -= this.available >>> 3;
    this.buffer = this.available = 0;
    const length = this.read(16);
    if ((length ^ 0xffff) !== this.read(16)) invalid('invalid stored block length');
    const end = this.offset + length;
    if (end > this.bytes.length) invalid('truncated input');
    const bytes = this.bytes.subarray(this.offset, end);
    this.offset = end;
    return bytes;
  }

  finish(): void {
    if (this.offset - (this.available >>> 3) !== this.bytes.length) invalid('trailing data');
  }
}

function dynamicTrees(input: Bits): [Huffman, Huffman] {
  const literals = input.read(5) + 257;
  const distances = input.read(5) + 1;
  const codes = input.read(4) + 4;
  if (literals > 286) invalid('too many literal/length codes');
  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < codes; i++) codeLengths[CODE_ORDER[i]] = input.read(3);
  const codeTree = huffman(codeLengths, 'codes');
  const lengths = new Uint8Array(literals + distances);
  for (let i = 0; i < lengths.length;) {
    const code = input.symbol(codeTree);
    if (code < 16) {
      lengths[i++] = code;
      continue;
    }
    if (code === 16 && !i) invalid('missing previous code length');
    const count = code === 16 ? input.read(2) + 3 : code === 17 ? input.read(3) + 3 : input.read(7) + 11;
    if (i + count > lengths.length) invalid('code length repeat exceeds the tree');
    if (code === 16) lengths.fill(lengths[i - 1], i, i + count);
    i += count;
  }
  if (!lengths[256]) invalid('missing end-of-block code');
  return [huffman(lengths.subarray(0, literals), 'literals'), huffman(lengths.subarray(literals), 'distances')];
}

/** Decodes one RFC 1951 stream, with a 64 MiB output limit. */
export function inflateRaw(bytes: Uint8Array): Uint8Array {
  const input = new Bits(bytes);
  let output = new Uint8Array(Math.min(32_768, bytes.length * 2));
  let size = 0;

  function reserve(end: number): void {
    if (end > MAX_PACK_BYTES) invalid('output exceeds 64 MiB');
    const next = new Uint8Array(Math.min(MAX_PACK_BYTES, Math.max(end, output.length * 2)));
    next.set(output);
    output = next;
  }

  let last: number;
  do {
    last = input.read(1);
    const type = input.read(2);
    if (type === 0) {
      const stored = input.stored();
      if (size + stored.length > output.length) reserve(size + stored.length);
      output.set(stored, size);
      size += stored.length;
      continue;
    }
    if (type === 3) invalid('reserved block type');
    const [literals, distances] = type === 1 ? [FIXED_LITERALS, FIXED_DISTANCES] : dynamicTrees(input);
    for (;;) {
      const symbol = input.symbol(literals);
      if (symbol < 256) {
        if (size === output.length) reserve(size + 1);
        output[size++] = symbol;
        continue;
      }
      if (symbol === 256) break;
      const lengthCode = symbol - 257;
      if (lengthCode >= LENGTH_BASE.length) invalid('reserved length code');
      const length = LENGTH_BASE[lengthCode] + input.read(lengthCode < 8 || lengthCode === 28 ? 0 : (lengthCode >>> 2) - 1);
      const distanceCode = input.symbol(distances);
      if (distanceCode >= DISTANCE_BASE.length) invalid('reserved distance code');
      const distance = DISTANCE_BASE[distanceCode] + input.read(distanceCode < 4 ? 0 : (distanceCode >>> 1) - 1);
      if (distance > size) invalid('distance exceeds output history');
      const end = size + length;
      if (end > output.length) reserve(end);
      if (distance === 1) {
        output.fill(output[size - 1], size, end);
        size = end;
      } else {
        // A match may read bytes it has just written.
        for (; size < end; size++) output[size] = output[size - distance];
      }
    }
  } while (!last);
  input.finish();
  return output.subarray(0, size);
}
