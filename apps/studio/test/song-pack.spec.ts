import { deflateRawSync, crc32 } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { indexSongPack, packChartKey } from '../src/song-pack/indexer.js';
import { SongPackLibrary, type PackStorage, type StoredPack } from '../src/song-pack/library.js';
import { ZipDeflateUnavailable } from '../src/song-pack/zip.js';

interface Fixture {
  path: string | Buffer;
  data: string;
  deflate?: boolean;
  descriptor?: boolean;
  corrupt?: boolean;
  declaredSize?: number;
}

function makeZip(name: string, files: Fixture[], { zip64 = false, comment = '' } = {}): File {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { path, data, deflate, descriptor, corrupt, declaredSize } of files) {
    const filename = typeof path === 'string' ? Buffer.from(path) : path;
    const input = Buffer.from(data);
    const packed = deflate ? deflateRawSync(input) : Buffer.from(input);
    const size = declaredSize ?? input.length;
    const crc = crc32(input);
    const method = deflate ? 8 : 0;
    const flags = (typeof path === 'string' ? 0x800 : 0) | (descriptor ? 8 : 0);
    if (corrupt) packed[0] ^= 0xff;
    const localExtra = Buffer.alloc(zip64 ? 20 : 0);
    const centralExtra = Buffer.alloc(zip64 ? 28 : 0);
    if (zip64) {
      for (const extra of [localExtra, centralExtra]) {
        extra.writeUInt16LE(1, 0);
        extra.writeUInt16LE(extra.length - 4, 2);
        extra.writeBigUInt64LE(BigInt(size), 4);
        extra.writeBigUInt64LE(BigInt(packed.length), 12);
      }
      centralExtra.writeBigUInt64LE(BigInt(offset), 20);
    }

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(zip64 ? 45 : 20, 4);
    header.writeUInt16LE(flags, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(descriptor ? 0 : crc, 14);
    header.writeUInt32LE(zip64 ? 0xffffffff : descriptor ? 0 : packed.length, 18);
    header.writeUInt32LE(zip64 ? 0xffffffff : descriptor ? 0 : size, 22);
    header.writeUInt16LE(filename.length, 26);
    header.writeUInt16LE(localExtra.length, 28);
    const dd = Buffer.alloc(descriptor ? (zip64 ? 24 : 16) : 0);
    if (descriptor) {
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      if (zip64) {
        dd.writeBigUInt64LE(BigInt(packed.length), 8);
        dd.writeBigUInt64LE(BigInt(size), 16);
      } else {
        dd.writeUInt32LE(packed.length, 8);
        dd.writeUInt32LE(size, 12);
      }
    }
    local.push(header, filename, localExtra, packed, dd);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(zip64 ? 45 : 20, 6);
    record.writeUInt16LE(flags, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(zip64 ? 0xffffffff : packed.length, 20);
    record.writeUInt32LE(zip64 ? 0xffffffff : size, 24);
    record.writeUInt16LE(filename.length, 28);
    record.writeUInt16LE(centralExtra.length, 30);
    record.writeUInt32LE(zip64 ? 0xffffffff : offset, 42);
    central.push(record, filename, centralExtra);
    offset += header.length + filename.length + localExtra.length + packed.length + dd.length;
  }

  const footer = Buffer.alloc(22);
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  footer.writeUInt32LE(0x06054b50, 0);
  footer.writeUInt16LE(zip64 ? 0xffff : files.length, 8);
  footer.writeUInt16LE(zip64 ? 0xffff : files.length, 10);
  footer.writeUInt32LE(zip64 ? 0xffffffff : centralSize, 12);
  footer.writeUInt32LE(zip64 ? 0xffffffff : offset, 16);
  footer.writeUInt16LE(Buffer.byteLength(comment), 20);
  const zip64Footer = Buffer.alloc(56);
  const locator = Buffer.alloc(20);
  if (zip64) {
    zip64Footer.writeUInt32LE(0x06064b50, 0);
    zip64Footer.writeBigUInt64LE(44n, 4);
    zip64Footer.writeBigUInt64LE(BigInt(files.length), 24);
    zip64Footer.writeBigUInt64LE(BigInt(files.length), 32);
    zip64Footer.writeBigUInt64LE(BigInt(centralSize), 40);
    zip64Footer.writeBigUInt64LE(BigInt(offset), 48);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset + centralSize), 8);
    locator.writeUInt32LE(1, 16);
  }
  return new File(
    [...local, ...central, ...(zip64 ? [zip64Footer, locator] : []), footer, Buffer.from(comment)],
    name,
  );
}

const c2s = 'VERSION\t1.00.00\nDIFFICULT\t00\nLEVEL\t12.7\nBPM_DEF\t130\t130\t130\t130\nTAP\t0\t0\t0\t4\n';
const sus = '#TITLE "雨帘电台"\n#ARTIST "Orbit Kite"\n#DIFFICULTY 2\n#PLAYLEVEL 10+\n#00012:11\n';
const ugc = '@TITLE Paper Satellites\n@ARTIST Orbit Kite\n@DIFF 1\n@CONST 8.2\n';

describe('ZIP song packs', () => {
  it.each([undefined, class { constructor() { throw new TypeError('Unknown format'); } }])(
    'imports stored ZIP entries when raw deflate is unavailable (%s)',
    async (decoder) => {
      vi.stubGlobal('DecompressionStream', decoder);
      try {
        const entry = { path: 'Track/0001_03.c2s', data: c2s };
        const stored = await indexSongPack(makeZip('Stored.zip', [entry]));
        expect(stored.songs).toHaveLength(1);
        await expect(indexSongPack(makeZip('Deflated.zip', [{ ...entry, deflate: true }])))
          .rejects.toBeInstanceOf(ZipDeflateUnavailable);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('indexes nested store and deflate files, and reads the selected assets from Blob slices', async () => {
    const file = makeZip('Night.zip', [
      { path: 'Bundle/Disc 1/雨帘/0001_03.c2s', data: c2s },
      { path: 'Bundle/Disc 1/雨帘/exp.sus', data: sus, deflate: true, descriptor: true },
      { path: 'Bundle/Disc 1/雨帘/preview.mp3', data: 'short' },
      { path: 'Bundle/Disc 1/雨帘/song.ogg', data: 'the longest audio', deflate: true },
      { path: 'Bundle/Disc 1/雨帘/cover.webp', data: 'cover' },
    ], { comment: 'a'.repeat(5000) });
    file.arrayBuffer = async () => { throw new Error('Archive must be sliced'); };
    const library = new SongPackLibrary(async () => { throw new Error('No IndexedDB'); });
    const steps: number[] = [];
    const { pack, saved } = await library.import(file, ({ done }) => steps.push(done));
    expect(saved).toBe(false);
    expect(steps).toEqual([0, 1]);
    expect(pack.skipped).toBe(0);
    expect(pack.songs).toHaveLength(1);
    const [song] = pack.songs;
    expect(song).toMatchObject({ title: '雨帘电台', artist: 'Orbit Kite', packName: 'Night' });
    expect(song.difficulties.map(({ id, constant }) => [id, constant])).toEqual([[2, 10.5], [3, 12.7]]);
    const source = library.source(song);
    expect(await source.chart(0)).toEqual({ filename: 'exp.sus', text: sus });
    expect(await (await source.audio())?.text()).toBe('the longest audio');
    expect(await (await source.jacket())?.text()).toBe('cover');
  });

  it('indexes a thousand songs across central directory read windows', async () => {
    const prefix = 'Collections/'.repeat(20);
    const file = makeZip('Bulk.zip', Array.from({ length: 1000 }, (_, index) => ({
      path: `${prefix}Song ${index}/0001_03.c2s`,
      data: c2s,
    })));
    const pack = await indexSongPack(file);
    expect(pack.skipped).toBe(0);
    expect(pack.songs).toHaveLength(1000);
    expect(pack.songs[999].title).toBe('Song 999');
  });

  it('reads ZIP64 offsets, extras, and a 64-bit descriptor with a Shift_JIS name', async () => {
    const path = Buffer.concat([Buffer.from('Songs/'), Buffer.from([0x82, 0xa0]), Buffer.from('/0001_03.c2s')]);
    const file = makeZip('ZIP64.zip', [{ path, data: c2s, deflate: true, descriptor: true }], { zip64: true });
    const pack = await indexSongPack(file);
    expect(pack.skipped).toBe(0);
    expect(pack.songs.map(({ title }) => title)).toEqual(['あ']);
    expect(pack.songs[0].difficulties[0].file).toBe('Songs/あ/0001_03.c2s');
  });

  it('falls back to GBK when an unflagged name is neither UTF-8 nor Shift_JIS', async () => {
    const path = Buffer.concat([Buffer.from([0xb2, 0xe2]), Buffer.from('/0001_03.c2s')]);
    const file = makeZip('Legacy.zip', [{ path, data: c2s }]);
    const { songs, skipped } = await indexSongPack(file);
    expect(skipped).toBe(0);
    expect(songs[0].title).toBe('测');
  });

  it('skips the entire affected song when a relevant entry is corrupt, unsafe, or oversized', async () => {
    const file = makeZip('Mixed.zip', [
      { path: 'CRC/0001_03.c2s', data: c2s, corrupt: true },
      { path: 'CRC/another.sus', data: sus },
      { path: 'Broken deflate/another.sus', data: sus, deflate: true, corrupt: true },
      { path: 'Oversize/huge.ugc', data: ugc, deflate: true, declaredSize: 2 ** 44 },
      { path: 'Output exceeds declaration/chart.ugc', data: ugc.repeat(4000), deflate: true, declaredSize: 4 },
      { path: 'Bad audio/valid.ugc', data: ugc },
      { path: 'Bad audio/tune.ogg', data: 'bad audio', corrupt: true },
      { path: '../Escape/outside.ugc', data: ugc },
      { path: 'Valid/valid.ugc', data: ugc },
    ], { zip64: true });
    const pack = await indexSongPack(file);
    expect(pack.skipped).toBe(6);
    expect(pack.songs.map(({ title }) => title)).toEqual(['Paper Satellites']);
  });

  it('takes manifest overrides and reports a bad manifest row while retaining Music.xml difficulty', async () => {
    const xml = '<MusicData><name><str>XML Title</str></name><artistName><str>XML Artist</str></artistName>' +
      '<fumens><MusicFumenData><enable>true</enable><type><id>4</id></type>' +
      '<file><path>chart.ugc</path></file><level>14</level><levelDecimal>60</levelDecimal>' +
      '</MusicFumenData></fumens></MusicData>';
    const file = makeZip('Manifest.zip', [
      { path: 'songs.json', data: JSON.stringify([
        { charts: ['Cloud/chart.ugc'], title: 'Telescope Courtyard', artist: 'Lantern Fox', audio: 'Shared/alt.mp3', jacket: null },
        { charts: ['../Missing/chart.ugc'] },
      ]) },
      { path: 'Cloud/chart.ugc', data: ugc },
      { path: 'Cloud/Music.xml', data: xml },
      { path: 'Cloud/jacket.png', data: 'ignored' },
      { path: 'Cloud/large.mp3', data: 'largest audio' },
      { path: 'Shared/alt.mp3', data: 'alt' },
      { path: 'Unlisted/chart.ugc', data: ugc },
    ]);
    const pack = await indexSongPack(file);
    expect(pack.skipped).toBe(1);
    expect(pack.songs).toHaveLength(1);
    expect(pack.songs[0]).toMatchObject({
      title: 'Telescope Courtyard', artist: 'Lantern Fox', audioEntry: { path: 'Shared/alt.mp3' },
      difficulties: [{ id: 4, constant: 14.6 }],
    });
    expect(pack.songs[0].jacketEntry).toBeUndefined();
  });

  it('replaces imports by name, keeps chart keys, restores indexed blobs, and deletes packs', async () => {
    const disk = new Map<string, StoredPack>();
    let quotaExceeded = false;
    const storage: PackStorage = {
      list: async () => structuredClone([...disk.values()]),
      put: async (pack) => {
        if (quotaExceeded) throw new DOMException('Quota', 'QuotaExceededError');
        disk.set(pack.id, structuredClone(pack));
      },
      delete: async (id) => { disk.delete(id); },
    };
    const library = new SongPackLibrary(async () => storage);
    const first = makeZip('Dawn.zip', [{ path: 'Cloud/chart.sus', data: sus }]);
    const next = makeZip('dawn.ZIP', [{ path: 'Cloud/chart.sus', data: sus.replace('雨帘电台', 'Lantern Echo') }]);
    const original = await library.import(first);
    const checkReplacement = vi.fn(() => false);
    const cancelled = await library.import(next, undefined, undefined, checkReplacement);
    expect(checkReplacement).toHaveBeenCalledWith(original.pack);
    expect(cancelled.cancelled).toBe(true);
    expect(library.list()).toEqual([original.pack]);
    expect(disk.get(original.pack.id)?.songs[0].title).toBe('雨帘电台');
    const replaced = await library.import(next);
    expect(library.list()).toHaveLength(1);
    expect(replaced.saved).toBe(true);
    expect(packChartKey(replaced.pack.songs[0], 0)).toBe(packChartKey(original.pack.songs[0], 0));

    quotaExceeded = true;
    const temporary = await library.import(first);
    expect(temporary.saved).toBe(false);
    expect(library.list()[0].songs[0].title).toBe('雨帘电台');
    const reopened = new SongPackLibrary(async () => storage);
    await reopened.ready;
    const [pack] = reopened.list();
    expect(pack.songs[0].title).toBe('Lantern Echo');
    expect((await reopened.source(pack.songs[0]).chart(0)).text).toContain('Lantern Echo');
    await library.delete(pack.id);
    expect(library.list()).toHaveLength(0);
    expect(disk.size).toBe(0);
  });
});
