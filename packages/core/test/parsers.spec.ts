import { describe, expect, it } from 'vitest';
import {
  SusDialectError,
  barTickToMsec,
  buildBpmTable,
  calcInterval,
  decodeUgcDigit,
  detectAndParseChart,
  detectChartFormat,
  f32,
  getBpmAtMsec,
  isZeroSpeed,
  parseC2s,
  parseMusicXml,
  parseSus,
  parseUgc,
  setTime,
  timeToTick96,
  timeToTickBar,
  timeToTickRes,
} from '@muniplay/core';

describe('c2s-time exact f32 engine', () => {
  it('normalizes bar/tick and converts round-trip with BPM changes', () => {
    expect(setTime(1, 480)).toEqual({ bar: 2, tick: 96, resTick: 864 });

    const table = buildBpmTable(
      [
        { bar: 0, tick: 0, bpm: 120 },
        { bar: 1, tick: 0, bpm: 240 },
      ],
      120,
    );
    expect(table[0].msec).toBe(0);
    expect(table[1].msec).toBe(2000);
    expect(barTickToMsec(table, 2, 0)).toBe(3000);
    expect(getBpmAtMsec(table, 1999.9)).toBe(120);
    expect(getBpmAtMsec(table, 2000)).toBe(240);

    expect(timeToTickBar(table, 3000)).toBeCloseTo(2.0, 5);
    expect(timeToTickRes(table, 3000)).toBeCloseTo(768, 3);
    expect(timeToTick96(table, 3000)).toBeCloseTo(192, 3);
  });

  it('computes exact SDHD calcInterval with 384 cap and zero-speed check', () => {
    expect(calcInterval(60, 240)).toBe(24);
    expect(calcInterval(119.9, 240)).toBe(24);
    expect(calcInterval(120, 240)).toBe(48);
    expect(calcInterval(170, 240)).toBe(48);
    expect(calcInterval(240, 240)).toBe(96);
    expect(calcInterval(480, 240)).toBe(192);
    expect(calcInterval(960, 240)).toBe(384);
    expect(calcInterval(2018, 240)).toBe(384); // capped at 1 bar (384)

    const intervals = [
      { timelineId: 0, startBar: 1, startTick: 0, lengthTicks: 384, startMs: 2000, endMs: 4000, speedRate: 0 },
    ];
    expect(isZeroSpeed(intervals, 0, 2000)).toBe(false);
    expect(isZeroSpeed(intervals, 0, 2500)).toBe(true);
    expect(isZeroSpeed(intervals, 0, 4000)).toBe(false);
    expect(isZeroSpeed(intervals, 1, 2500)).toBe(false);
  });

  it('matches SSE2 vs x87 float32 rounding distinction', () => {
    const sse = buildBpmTable([{ bar: 0, tick: 0, bpm: 138 }], 138, 384, false);
    const x87 = buildBpmTable([{ bar: 0, tick: 0, bpm: 138 }], 138, 384, true);
    const msSse = Math.trunc(barTickToMsec(sse, 91, 4, 384, false));
    const msX87 = Math.trunc(barTickToMsec(x87, 91, 4, 384, true));
    expect(msSse).toBe(158279);
    expect(msX87).toBe(158278);
    expect(f32(1.5)).toBe(1.5);
  });
});

describe('c2s multi-pass parser & chaining rules', () => {
  it('handles HXD+AIR, MNE+AIR, SLD/SLC chaining, ALD chaining, AHD/AHX, ASD/ASC, SLA, STP, DCM', () => {
    const c2s = [
      'VERSION\t1.11.00\t1.11.00',
      'MUSIC\t999',
      'SEQUENCEID\t0',
      'DIFFICULT\t03',
      'LEVEL\t14.0',
      'CREATOR\tTestAuthor',
      'BPM_DEF\t170.000\t170.000\t170.000\t170.000',
      'MET_DEF\t4\t4',
      'RESOLUTION\t384',
      'CLK_DEF\t384',
      'PROGJUDGE_BPM\t240.000',
      'PROGJUDGE_AER\t0.999',
      'TUTORIAL\t0',
      'BPM\t0\t0\t170.000',
      'MET\t0\t0\t4\t4',
      'STP\t0\t0\t192',
      'SFL\t1\t0\t96\t2.0',
      'SFE\t1\t0\t96\t1.0',
      'SLP\t1\t0\t384\t0.5\t2',
      'SLA\t1\t0\t0\t8\t384\t1',
      'SLA\t1\t0\t0\t8\t384\t2',
      'DCM\t1\t0\t384\t1.5',
      'CLK\t1\t0',
      // HXD shares noteType=1 with HLD -> AIR with parent HLD must attach!
      'HXD\t1\t0\t0\t4\t192\tRC',
      'AIR\t1\t192\t0\t4\tHLD\tDEF',
      // MNE is a valid ground parent for AIR!
      'MNE\t1\t96\t8\t4',
      'AUR\t1\t96\t8\t4\tMNE\tDEF',
      // SLD + SLC chaining
      'SLD\t2\t0\t0\t4\t96\t4\t4\tSLD',
      'SLC\t2\t96\t4\t4\t96\t8\t4\tSLD',
      // ALD chaining (density=48, h=5.0 -> 5.0)
      'ALD\t3\t0\t0\t4\t48\t5.0\t96\t4\t4\t5.0\tCYN',
      'ALD\t3\t96\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tCYN',
      // AHD + AHX chaining
      'TAP\t4\t0\t2\t4',
      'AHD\t4\t0\t2\t4\tTAP\t192\tDEF',
      'AHX\t4\t192\t2\t4\tAHD\t192\tDEF',
      // ASD + ASC chaining
      'CHR\t5\t0\t6\t4\tUP',
      'ASD\t5\t0\t6\t4\tCHR\t5.0\t192\t8\t4\t6.0\tDEF',
      'ASC\t5\t192\t8\t4\tASD\t6.0\t192\t10\t4\t5.0\tDEF',
      'FLK\t6\t0\t12\t4\tL',
    ].join('\n');

    const chart = parseC2s(c2s);
    expect(chart.header.musicId).toBe(999);
    expect(chart.header.difficulty).toBe(3);

    // STP -> SFL 0.0 + SFL + SLP = 3 soflan intervals (SFE is no-op!)
    expect(chart.soflanIntervals).toHaveLength(3);
    expect(chart.soflanIntervals[0].speedRate).toBe(0);
    expect(chart.dcmIntervals).toHaveLength(1);
    expect(chart.clicks).toHaveLength(1);

    // HXD with AIR attached & SLA highest patternId=2 wins!
    const hxd = chart.notes.find((n) => n.tag === 'HXD')!;
    expect(hxd.noteType).toBe(1);
    expect(hxd.isEx).toBe(true);
    expect(hxd.exDirection).toBe('RC');
    expect(hxd.airType).toBe(3);
    expect(hxd.airDirection).toBe('AIR');
    expect(hxd.timelineId).toBe(2); // SLA pattern 2 beats pattern 1!

    // MNE with AUR attached
    const mne = chart.notes.find((n) => n.tag === 'MNE')!;
    expect(mne.noteType).toBe(11);
    expect(mne.airType).toBe(3);
    expect(mne.airDirection).toBe('AUR');
    expect(mne.timelineId).toBe(0); // lane 8..12 outside SLA 0..8

    // Chained SLD+SLC -> single note with 3 nodes
    const sld = chart.notes.find((n) => n.noteType === 2)!;
    expect(sld.slideNodes).toHaveLength(3);
    expect(sld.slideNodes![1].isRelay).toBe(true);
    expect(sld.slideNodes![2].isRelay).toBe(false);

    // Chained ALD -> single note with 3 nodes and 5 ticks (0, 48, 96, 144, 192)
    const ald = chart.notes.find((n) => n.noteType === 9)!;
    expect(ald.airCrushNodes).toHaveLength(3);
    expect(ald.airCrushTicks).toHaveLength(5);

    // AHD + AHX chaining -> airHoldNodes has intermediate action, airEndAction is false
    const ahdParent = chart.notes.find((n) => n.tag === 'TAP')!;
    expect(ahdParent.airType).toBe(5);
    expect(ahdParent.airHoldNodes).toHaveLength(1);
    expect(ahdParent.airEndAction).toBe(false);

    // ASD + ASC chaining -> 3 airSlideNodes, middle isRelay=true, end isRelay=false
    const asdParent = chart.notes.find((n) => n.tag === 'CHR')!;
    expect(asdParent.airType).toBe(8);
    expect(asdParent.airSlideNodes).toHaveLength(3);
    expect(asdParent.airSlideNodes![1].isRelay).toBe(true);
    expect(asdParent.airSlideNodes![2].isRelay).toBe(false);
  });
});

describe('Music.xml parser', () => {
  it('parses metadata, entities, jaketFile, and enabled fumen slots', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<MusicData>
  <dataName>music0123</dataName>
  <disableFlag>false</disableFlag>
  <exType>0</exType>
  <name><id>123</id><str>Rock &amp; Roll &lt;Test&gt;</str></name>
  <sortName>ROCKANDROLL</sortName>
  <artistName><id>5</id><str>Artist &quot;A&quot;</str></artistName>
  <genreNames><list><StringID><id>1</id><str>ORIGINAL</str></StringID></list></genreNames>
  <jaketFile><path>CHU_UI_Jacket_0123.dds</path></jaketFile>
  <enableUltima>true</enableUltima>
  <releaseDate>20260101</releaseDate>
  <releaseTagName><id>17</id><str>v2 2.50.00</str></releaseTagName>
  <cueFileName><id>123</id><str>music0123</str></cueFileName>
  <worldsEndTagName><id>-1</id><str>Invalid</str></worldsEndTagName>
  <starDifType>0</starDifType>
  <stageName><id>1</id><str>CHUNITHM</str></stageName>
  <fumens>
    <MusicFumenData>
      <type><id>0</id><str>Basic</str><data>BASIC</data></type>
      <enable>true</enable>
      <file><path>0123_00.c2s</path></file>
      <level>5</level>
      <levelDecimal>50</levelDecimal>
      <notesDesigner>DesignerA</notesDesigner>
      <defaultBpm>180</defaultBpm>
    </MusicFumenData>
    <MusicFumenData>
      <type><id>5</id><str>WorldsEnd</str><data>WORLDS END</data></type>
      <enable>false</enable>
      <file><path /></file>
      <level>0</level>
      <levelDecimal>0</levelDecimal>
      <notesDesigner />
      <defaultBpm>0</defaultBpm>
    </MusicFumenData>
  </fumens>
</MusicData>`;

    const meta = parseMusicXml(xml);
    expect(meta.musicId).toBe(123);
    expect(meta.title).toBe('Rock & Roll <Test>');
    expect(meta.artist).toBe('Artist "A"');
    expect(meta.jacketFile).toBe('CHU_UI_Jacket_0123.dds');
    expect(meta.enableUltima).toBe(true);
    expect(meta.releaseTagId).toBe(17);
    expect(meta.releaseTagName).toBe('v2 2.50.00');
    expect(meta.fumens).toHaveLength(1);
    expect(meta.fumens[0].level).toBe(5.5);
    expect(meta.fumens[0].typeName).toBe('BASIC');
  });

  it('defaults releaseTagId to -1 and releaseTagName to empty string when releaseTagName is absent', () => {
    const meta = parseMusicXml('<MusicData><dataName>music0001</dataName></MusicData>');
    expect(meta.releaseTagId).toBe(-1);
    expect(meta.releaseTagName).toBe('');
  });
});

describe('.sus parser & PJSekai dialect guard', () => {
  it('rejects PJSekai .sus dialect with SusDialectError', () => {
    const pjsSus = [
      '#TITLE "Test PJSekai"',
      '#REQUEST "ticks_per_beat 480"',
      '#REQUEST "side_lane true"',
      '#BPM01: 150',
      '#00008: 01',
      '#00112: 14',
    ].join('\n');
    expect(() => parseSus(pjsSus)).toThrow(SusDialectError);
  });

  it('parses CHUNITHM .sus with variable measure length, Bezier slide tessellation, TIL, and Air down-dir modes', () => {
    const sus = [
      '#TITLE "Synthetic SUS"',
      '#ARTIST "Synth"',
      '#DESIGNER "Tester"',
      '#DIFFICULTY 3',
      '#PLAYLEVEL 13+',
      '#BPM01: 180',
      '#TIL00: "0\'0:1.0, 2\'0:0.5"',
      '#00008: 01',
      '#00102: 3',
      '#HISPEED 00',
      '#00110: 14002400',
      '#00150: 54006400',
      '#00224a: 14002400',
      '#00330a: 1400',
      '#00338a: 0044',
      '#00430a: 2400',
      '#00440b: 14002400',
    ].join('\n');

    const std = parseSus(sus, { susAirDownDirMode: 'standard' });
    const sea = parseSus(sus, { susAirDownDirMode: 'seaurchin' });

    expect(std.header.title).toBe('Synthetic SUS');
    expect(std.header.level).toBe(13.5);
    expect(std.soflanIntervals.length).toBeGreaterThan(0);

    for (const kind of ['HOLD', 'SLIDE']) {
      expect(std.judgeTicks.find(t => t.category === kind + '_HEAD')?.gaugeWeight).toBe(100);
      expect(std.judgeTicks.find(t => t.category === kind + '_TICK')?.gaugeWeight).toBe(50);
    }

    // Air down-dir mode swaps 5/6 between ADR and ADL
    const stdAirs = std.notes.filter((n) => n.airType === 3).map((n) => n.airDirection);
    const seaAirs = sea.notes.filter((n) => n.airType === 3).map((n) => n.airDirection);
    expect(stdAirs).toEqual(['ADR', 'ADL']);
    expect(seaAirs).toEqual(['ADL', 'ADR']);

    // Bezier slide (type=4 control point) tessellated into > 2 nodes with intermediate isRelay=false
    const slide = std.notes.find((n) => n.noteType === 2)!;
    expect(slide.slideNodes!.length).toBeGreaterThan(2);
    expect(slide.slideNodes!.slice(1, -1).every((n) => !n.isRelay)).toBe(true);
  });
});

describe('.ugc v8 parser & format detection', () => {
  it('decodes PrivateDigit PUA characters and parses UGC v8 commands', () => {
    expect(decodeUgcDigit('\uE000')).toBe(0);
    expect(decodeUgcDigit('\uE010')).toBe(16);
    expect(decodeUgcDigit('\uE0FF')).toBe(255);
    expect(decodeUgcDigit('a')).toBe(10);

    const ugc = [
      '@VER 8',
      '@TITLE Synthetic UGC',
      '@ARTIST Composer',
      '@DESIGN Charter',
      '@TICKS 480',
      '@BPM 0\'0:160',
      '@BEAT 0:4/4',
      '@TIL 1:0\'0:1.0,2\'0:2.0',
      '@USETIL 1',
      '#t 1\'0:0,4',
      '#a 1\'0:0,4,UL',
      '#x 1\'480:4,4,RC',
      '#f 1\'960:8,4,R',
      '#d 1\'1440:12,4',
      '#h 2\'0:0,4,2\'960',
      '#H 2\'960:0,4,3\'960',
      '#T 3\'0:0,4',
      '#s 4\'0,0,4;4\'480,6,4,C;4\'960,12,4',
      '#C 5\'0,0,4,240,5.0,5\'960,8,4,5.0,CYN',
      '#c 1\'0',
    ].join('\n');

    expect(detectChartFormat(ugc)).toBe('ugc');
    const chart = detectAndParseChart(ugc);
    expect(chart.header.format).toBe('ugc');
    expect(chart.header.title).toBe('Synthetic UGC');
    expect(chart.clicks).toHaveLength(1);

    const tapWithAir = chart.notes.find((n) => n.kind === 'TAP')!;
    expect(tapWithAir.airType).toBe(3);
    expect(tapWithAir.airDirection).toBe('AUL');

    const holdWithAirHold = chart.notes.find((n) => n.kind === 'HOLD')!;
    expect(holdWithAirHold.airType).toBe(5);
    expect(holdWithAirHold.airHoldNodes).toHaveLength(1);

    const airCrush = chart.notes.find((n) => n.kind === 'AIR_CRUSH')!;
    expect(airCrush.airCrushTicks!.length).toBeGreaterThan(0);
    expect(chart.judgeCounts.all).toBeGreaterThan(10);
  });

  it('auto-detects .c2s, .sus, and .ugc formats', () => {
    expect(detectChartFormat('VERSION\t1.11.00')).toBe('c2s');
    expect(detectChartFormat('#TITLE "Hello"\n#BPM01: 120')).toBe('sus');
    expect(detectChartFormat('@VER 8\n@TICKS 480')).toBe('ugc');
    expect(detectChartFormat('random text', 'chart.c2s')).toBe('c2s');
    expect(detectChartFormat('random text')).toBe('unknown');
  });
});

describe('AirHold ticks before an Air Action', () => {
  it('drops the first interior tick and keeps the last one', () => {
    const chart = parseC2s(
      [
        'VERSION\t1.13.00\t1.13.00',
        'BPM_DEF\t170.000\t170.000\t170.000\t170.000',
        'RESOLUTION\t384',
        'PROGJUDGE_BPM\t240.000',
        'PROGJUDGE_AER\t0.999',
        'BPM\t0\t0\t170.000',
        'MET\t0\t0\t4\t4',
        'TAP\t1\t0\t4\t8',
        'AHD\t1\t0\t4\t8\tTAP\t384\tDEF',
      ].join('\n'),
    );
    const ticks = chart.judgeTicks.filter((t) => t.category === 'AIR_HOLD_TICK').map((t) => t.resTick - 384);
    // Combo timing in official 2.50 footage of an identical AHD.
    expect(ticks).toEqual([96, 144, 192, 240, 288, 336]);
  });

  it('takes the difficulty of an official file from its name, because its DIFFICULT header is always 00', () => {
    const text = 'VERSION\t1.15.00\t1.15.00\nDIFFICULT\t00\nBPM\t0\t0\t120\nTAP\t1\t0\t0\t4';
    const difficulty = (filename?: string): number =>
      detectAndParseChart(text, { format: 'c2s', filename }).header.difficulty;
    expect(difficulty('3030_03.c2s')).toBe(3);
    expect(difficulty('https://host/charts/3030/3030_04.c2s?v=1')).toBe(4);
    expect(difficulty('custom.c2s')).toBe(0);
    expect(difficulty('custom2026_03.c2s')).toBe(0);
    const named = text.replace('DIFFICULT\t00', 'DIFFICULT\t02');
    expect(detectAndParseChart(named, { format: 'c2s', filename: '3030_03.c2s' }).header.difficulty).toBe(2);
    expect(difficulty()).toBe(0);
  });
});
