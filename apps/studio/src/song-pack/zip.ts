const END = 0x06054b50;
const ZIP64_END = 0x06064b50;
const ZIP64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;
const MiB = 1024 * 1024;

export class ZipDeflateUnavailable extends Error {}

export interface ZipEntry {
  readonly path: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly size: number;
  readonly compressed: number;
  readonly offset: number;
  readonly invalid: boolean;
}

function corrupt(): never {
  throw new Error('Invalid ZIP');
}

const u16 = (view: DataView, at: number) => view.getUint16(at, true);
const u32 = (view: DataView, at: number) => view.getUint32(at, true);
function u64(view: DataView, at: number): number {
  const value = Number(view.getBigUint64(at, true));
  return Number.isSafeInteger(value) ? value : corrupt();
}

async function viewAt(blob: Blob, offset: number, size: number): Promise<DataView<ArrayBuffer>> {
  if (offset < 0 || size < 0 || size > blob.size - offset) corrupt();
  return new DataView(await blob.slice(offset, offset + size).arrayBuffer());
}

async function endRecord(blob: Blob) {
  const last = blob.size - 22;
  const footer = await viewAt(blob, last, 22);
  if (u32(footer, 0) === END && u16(footer, 20) === 0) return { tail: footer, end: 0, limit: last };
  const earliest = Math.max(0, last - U16_MAX);
  for (let cursor = last - 1; cursor >= earliest;) {
    const start = Math.max(earliest, cursor - 4095);
    const tail = await viewAt(blob, start, cursor - start + 22);
    for (let end = cursor - start; end >= 0; end--) {
      const limit = start + end;
      if (u32(tail, end) === END && limit + 22 + u16(tail, end + 20) === blob.size) {
        return { tail, end, limit };
      }
    }
    cursor = start - 1;
  }
  return corrupt();
}

async function directory(blob: Blob) {
  const { tail, end, limit: endOffset } = await endRecord(blob);
  if (u16(tail, end + 4) !== 0 || u16(tail, end + 6) !== 0) corrupt();

  let limit = endOffset;
  let count = u16(tail, end + 10);
  let size = u32(tail, end + 12);
  let start = u32(tail, end + 16);
  if (count !== u16(tail, end + 8)) corrupt();
  if (count === U16_MAX || size === U32_MAX || start === U32_MAX) {
    const locator = await viewAt(blob, limit - 20, 20);
    if (u32(locator, 0) !== ZIP64_LOCATOR || u32(locator, 4) !== 0 || u32(locator, 16) !== 1) corrupt();
    const zip64 = u64(locator, 8);
    const record = await viewAt(blob, zip64, 56);
    if (u32(record, 0) !== ZIP64_END || u64(record, 4) < 44 ||
        u64(record, 4) !== limit - 20 - zip64 - 12 ||
        u32(record, 16) !== 0 || u32(record, 20) !== 0) corrupt();
    count = u64(record, 32);
    if (count !== u64(record, 24)) corrupt();
    size = u64(record, 40);
    start = u64(record, 48);
    limit = zip64;
  }
  if (count > 100_000 || size > 32 * MiB || count * 46 > size || size > limit - start) corrupt();
  return { start, size, count };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const shiftJis = new TextDecoder('shift_jis', { fatal: true, ignoreBOM: true });
const gbk = new TextDecoder('gbk', { fatal: true, ignoreBOM: true });
function decodeName(bytes: Uint8Array, flags: number): string {
  try {
    return utf8.decode(bytes);
  } catch {
    if (flags & 0x800) return corrupt();
    try {
      return shiftJis.decode(bytes);
    } catch {
      return gbk.decode(bytes);
    }
  }
}

export function safeZipPath(path: string): boolean {
  return path.length > 0 && path.length <= 4096 &&
    !/[\\:\u0000-\u001f\u007f]/.test(path) &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function zip64Values(extra: DataView, size: number, compressed: number, offset: number, disk: number) {
  if (size !== U32_MAX && compressed !== U32_MAX && offset !== U32_MAX && disk !== U16_MAX) {
    return { size, compressed, offset, disk };
  }
  for (let at = 0; at + 4 <= extra.byteLength;) {
    const end = at + 4 + u16(extra, at + 2);
    if (end > extra.byteLength) corrupt();
    if (u16(extra, at) === 1) {
      const values = new DataView(extra.buffer, extra.byteOffset + at + 4, end - at - 4);
      let pos = 0;
      const next = () => {
        const value = u64(values, pos);
        pos += 8;
        return value;
      };
      if (size === U32_MAX) size = next();
      if (compressed === U32_MAX) compressed = next();
      if (offset === U32_MAX) offset = next();
      if (disk === U16_MAX) disk = u32(values, pos);
      return { size, compressed, offset, disk };
    }
    at = end;
  }
  return corrupt();
}

function checksumTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < table.length; i++) {
    let n = i;
    for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    table[i] = n;
  }
  return table;
}

const crcTable = checksumTable();

export class SongPackZip {
  private constructor(
    private readonly blob: Blob,
    readonly dataEnd: number,
    readonly entries: ReadonlyMap<string, ZipEntry>,
  ) {}

  static async open(blob: Blob): Promise<SongPackZip> {
    const { start, size, count } = await directory(blob);
    const entries = new Map<string, ZipEntry>();
    const end = start + size;
    let cursor = start;
    let chunkStart = start;
    let chunk = new DataView(new ArrayBuffer(0));
    async function windowFor(needed: number) {
      if (needed > end - cursor) corrupt();
      return viewAt(blob, cursor, Math.min(end - cursor, Math.max(256 * 1024, needed)));
    }
    for (let i = 0; i < count; i++) {
      if (cursor - chunkStart + 46 > chunk.byteLength) {
        chunk = await windowFor(46);
        chunkStart = cursor;
      }
      let at = cursor - chunkStart;
      if (u32(chunk, at) !== CENTRAL) corrupt();
      const nameLength = u16(chunk, at + 28);
      const extraLength = u16(chunk, at + 30);
      const needed = 46 + nameLength + extraLength;
      if (at + needed > chunk.byteLength) {
        chunk = await windowFor(needed);
        chunkStart = cursor;
        at = 0;
      }
      cursor += needed + u16(chunk, at + 32);
      if (cursor > end) corrupt();

      const flags = u16(chunk, at + 8);
      let path: string;
      try {
        path = decodeName(new Uint8Array(chunk.buffer, at + 46, nameLength), flags);
      } catch {
        continue;
      }
      if (path.endsWith('/') || path.length > 4096 || !path) continue;

      const mode = (u32(chunk, at + 38) >>> 16) & 0xf000;
      const method = u16(chunk, at + 10);
      const crc = u32(chunk, at + 16);
      let entry: ZipEntry = { path, flags, method, crc, size: 0, compressed: 0, offset: 0, invalid: true };
      try {
        const values = zip64Values(
          new DataView(chunk.buffer, at + 46 + nameLength, extraLength),
          u32(chunk, at + 24), u32(chunk, at + 20), u32(chunk, at + 42), u16(chunk, at + 34),
        );
        const { size, compressed, offset, disk } = values;
        const invalid = !safeZipPath(path) || entries.has(path) || disk !== 0 || (mode !== 0 && mode !== 0x8000) ||
          (flags & ~0x80e) !== 0 || (method !== 0 && method !== 8) ||
          offset > start - 30 || compressed > start - offset - 30 || (method === 0 && size !== compressed);
        entry = { path, flags, method, crc, size, compressed, offset, invalid };
      } catch {
        // Keep the name so a bad entry counts against its song.
      }
      entries.set(path, entry);
    }
    return new SongPackZip(blob, start, entries);
  }

  static fromIndex(blob: Blob, dataEnd: number): SongPackZip {
    return new SongPackZip(blob, dataEnd, new Map());
  }

  async read(entry: ZipEntry, limit: number, type?: string): Promise<Blob>;
  async read(entry: ZipEntry, limit: number, type: undefined, verifyOnly: true): Promise<void>;
  async read(entry: ZipEntry, limit: number, type?: string, verifyOnly = false): Promise<Blob | void> {
    const { path, offset, compressed, size, method, flags } = entry;
    if (entry.invalid || size > limit || compressed > limit + MiB ||
        (method === 8 && size > Math.max(MiB, compressed * 1000))) corrupt();

    const local = await viewAt(this.blob, offset, 30);
    if (u32(local, 0) !== LOCAL || u16(local, 6) !== flags || u16(local, 8) !== method) corrupt();
    const nameLength = u16(local, 26);
    const extraLength = u16(local, 28);
    const start = offset + 30 + nameLength + extraLength;
    if (start > this.dataEnd || compressed > this.dataEnd - start) corrupt();

    const fields = await viewAt(this.blob, offset + 30, nameLength + extraLength);
    if (decodeName(new Uint8Array(fields.buffer, 0, nameLength), flags) !== path) corrupt();
    if (!(flags & 8)) {
      const values = zip64Values(new DataView(fields.buffer, nameLength, extraLength), u32(local, 22), u32(local, 18), 0, 0);
      if (u32(local, 14) !== entry.crc || values.size !== size || values.compressed !== compressed) corrupt();
    } else {
      const at = start + compressed;
      const descriptor = await viewAt(this.blob, at, Math.min(24, this.dataEnd - at));
      if (!descriptorMatches(descriptor, entry, 0) &&
          (descriptor.byteLength < 4 || u32(descriptor, 0) !== 0x08074b50 || !descriptorMatches(descriptor, entry, 4))) corrupt();
    }

    const source = this.blob.slice(start, start + compressed, type);
    const stream = method === 0 ? source.stream() : inflate(source);
    const reader = stream.getReader();
    const parts: BlobPart[] = [];
    let length = 0;
    let crc = U32_MAX;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > size) corrupt();
        for (let i = 0; i < value.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ value[i]) & 255];
        if (!verifyOnly && method === 8) parts.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (length !== size || ((crc ^ U32_MAX) >>> 0) !== entry.crc) corrupt();
    if (!verifyOnly) return method === 0 ? source : new Blob(parts, { type });
  }
}

function descriptorMatches(view: DataView, entry: ZipEntry, at: number): boolean {
  if (view.byteLength < at + 12 || u32(view, at) !== entry.crc) return false;
  return (u32(view, at + 4) === entry.compressed && u32(view, at + 8) === entry.size) ||
    (view.byteLength >= at + 20 &&
      view.getBigUint64(at + 4, true) === BigInt(entry.compressed) &&
      view.getBigUint64(at + 12, true) === BigInt(entry.size));
}

function inflate(source: Blob): ReadableStream<Uint8Array<ArrayBuffer>> {
  let decoder: DecompressionStream;
  try {
    decoder = new DecompressionStream('deflate-raw');
  } catch {
    throw new ZipDeflateUnavailable('This browser does not support deflate-raw');
  }
  let offset = 0;
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      if (offset === source.size) {
        controller.close();
        return;
      }
      const end = Math.min(source.size, offset + 16 * 1024);
      const chunk = await source.slice(offset, end).arrayBuffer();
      offset = end;
      controller.enqueue(new Uint8Array(chunk));
    },
  }).pipeThrough(decoder);
}
