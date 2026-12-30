export const MAX_PACK_BYTES = 64 * 1024 * 1024;

export class PackWriter {
  private bytes = new Uint8Array(1024);
  private view = new DataView(this.bytes.buffer);
  private offset = 0;

  private reserve(count: number): void {
    const end = this.offset + count;
    if (end > MAX_PACK_BYTES) throw new Error('Chart pack exceeds the size limit');
    if (end <= this.bytes.length) return;
    const next = new Uint8Array(Math.min(MAX_PACK_BYTES, Math.max(end, this.bytes.length * 2)));
    next.set(this.bytes);
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  byte(value: number): void {
    this.reserve(1);
    this.bytes[this.offset++] = value;
  }

  uint(value: number): void {
    while (value >= 128) {
      this.byte(value % 128 + 128);
      value = Math.floor(value / 128);
    }
    this.byte(value);
  }

  number(value: number): void {
    if (Number.isSafeInteger(value) && !Object.is(value, -0)) {
      if (value >= 0 && value < 128) {
        this.byte(value);
      } else if (value >= 128 && value < 31_872) {
        const rest = value - 128;
        this.byte(128 + (rest >>> 8));
        this.byte(rest & 255);
      } else {
        this.byte(value < 0 ? 253 : 252);
        this.uint(Math.abs(value));
      }
    } else if (Object.is(Math.fround(value), value)) {
      this.byte(254);
      this.reserve(4);
      this.view.setFloat32(this.offset, value, true);
      this.offset += 4;
    } else {
      this.byte(255);
      this.reserve(8);
      this.view.setFloat64(this.offset, value, true);
      this.offset += 8;
    }
  }

  finish(): Uint8Array {
    const checksum = crc32(this.bytes.subarray(0, this.offset));
    this.reserve(4);
    this.view.setUint32(this.offset, checksum, true);
    return this.bytes.slice(0, this.offset + 4);
  }
}

export class PackReader {
  private readonly view: DataView;
  private readonly end: number;
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {
    if (bytes.length < 9) throw corrupt('truncated header');
    if (bytes.length > MAX_PACK_BYTES) throw corrupt('size limit exceeded');
    this.end = bytes.length - 4;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private require(count: number): void {
    if (count > this.end - this.offset) throw corrupt('truncated data');
  }

  byte(): number {
    this.require(1);
    return this.bytes[this.offset++];
  }

  uint(): number {
    let result = 0;
    let factor = 1;
    for (let i = 0; i < 8; i++) {
      const byte = this.byte();
      result += (byte & 127) * factor;
      if (byte < 128) {
        if (!Number.isSafeInteger(result) || (i > 0 && byte === 0)) break;
        return result;
      }
      factor *= 128;
    }
    throw corrupt('invalid variable-length integer');
  }

  count(): number {
    const count = this.uint();
    this.require(count);
    return count;
  }

  number(): number {
    const code = this.byte();
    if (code < 128) return code;
    if (code < 252) return 128 + ((code - 128) << 8) + this.byte();
    if (code === 252) return this.uint();
    if (code === 253) return -this.uint();
    const size = code === 254 ? 4 : 8;
    this.require(size);
    const value = size === 4
      ? this.view.getFloat32(this.offset, true)
      : this.view.getFloat64(this.offset, true);
    this.offset += size;
    return value;
  }

  checkChecksum(): void {
    if (this.view.getUint32(this.end, true) !== crc32(this.bytes.subarray(0, this.end))) {
      throw corrupt('checksum mismatch');
    }
  }

  finish(): void {
    if (this.offset !== this.end) throw corrupt('unexpected trailing data');
  }
}

export function corrupt(detail: string): Error {
  return new Error(`Corrupt chart pack: ${detail}`);
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}
