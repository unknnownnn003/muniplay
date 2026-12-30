import { describe, expect, it } from 'vitest';
import { classifyChartDiff, decodeChartAirColor, diffCharts, fingerprintChartNotation, normalizeChartNotation, parseC2s } from '../src/index.js';
import type { ChartData } from '../src/index.js';
// @ts-expect-error plain script
import { compareRevisionSources, readComparisonSource } from '../../../scripts/chart-revision-source.mjs';

const chart = (...rows: string[]) => parseC2s(rows.map(row => row.replaceAll(' ', '\t')).join('\n'));
const head = (t: number, lane: number, width = 3) => `TAP 0 ${t} ${lane} ${width}`;
const fingerprint = (c: ChartData) => fingerprintChartNotation(normalizeChartNotation(c));

describe('chart notation and revisions', () => {
  it('normalizes record order, author and equivalent authored resolution', () => {
    const a = chart('CREATOR Alpha', 'RESOLUTION 384', head(0, 1), head(96, 8), 'BPM 0 0 120');
    const b = chart('RESOLUTION 768', 'CREATOR Beta', head(96, 8), head(0, 1));
    b.header.resolution = 768;
    b.finalRes *= 2;
    for (const note of b.notes) {
      note.tick *= 2;
      note.resTick *= 2;
      note.endTick *= 2;
      note.endResTick *= 2;
    }
    for (const tick of b.judgeTicks) { tick.tick *= 2; tick.resTick *= 2; }
    expect(normalizeChartNotation(a)).toEqual(normalizeChartNotation(b));
    expect(fingerprint(a)).toEqual(fingerprint(b));
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'none', reasons: [] });
  });

  it('keeps field association in the total fingerprint', () => {
    const a = chart(head(0, 1), head(96, 8));
    const b = chart(head(0, 8), head(96, 1));
    expect(fingerprint(a).lane).toBe(fingerprint(b).lane);
    expect(fingerprint(a).time).toBe(fingerprint(b).time);
    expect(fingerprint(a).total).not.toBe(fingerprint(b).total);
  });

  it('recognizes a global shift', () => {
    const a = chart(head(0, 1), head(48, 8), head(96, 4), head(144, 2));
    const b = chart(head(48, 1), head(96, 8), head(144, 4), head(192, 2));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 750, offsetMs: 250, wholeChart: true }]);
    expect(diff.notes).toEqual([]);
    expect(diff.regions[0]).toMatchObject({ startMs: 250, endMs: 250, noteCount: 4, counts: { shift: 1 } });
    expect(classifyChartDiff(a, b, diff).impact).toBe('gameplay');
    expect(JSON.parse(JSON.stringify(diff))).toEqual(diff);
  });

  it('recognizes a repeating 40-Tap chart shifted by one measure with one deletion', () => {
    const taps = Array.from({ length: 40 }, (_, i) => ({ tick: i * 32, lane: i % 12 }));
    const a = chart(...taps.map(n => head(n.tick, n.lane)));
    const b = chart(...taps.filter((_, i) => i !== 18).map(n => head(n.tick + 384, n.lane)));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 6500, offsetMs: 2000, wholeChart: true }]);
    expect(diff.notes).toMatchObject([{ before: { index: 18, startMs: 3000 }, after: null, changes: ['removed'] }]);
    expect(diff.regions).toMatchObject([
      { startMs: 2000, endMs: 2000, noteCount: 40, counts: { shift: 1 } },
      { startMs: 5000, endMs: 5000, noteCount: 1, counts: { removed: 1 } },
    ]);

    const local = chart(...taps.map((n, i) => head(n.tick + (i === 18 ? 6 : 0), n.lane)));
    const edited = diffCharts(a, local);
    expect(edited.shifts).toEqual([]);
    expect(edited.summary).toEqual({ time: 1 });
  });

  it('keeps late edits navigable across full-length control changes and long note tails', () => {
    const a = chart('HLD 0 0 0 2 1152', head(384, 4), head(768, 5), 'SFL 0 0 1152 2');
    const b = chart('HLD 0 0 0 3 1152', head(384, 5), head(768, 6), 'SFL 0 0 1152 3');
    b.bpmTable[0].bpm = 100;
    b.meters.push({ bar: 0, tick: 0, denom: 4, num: 3, barTicks: 288 });
    const diff = diffCharts(a, b);
    expect(diff.bpm).toEqual([{ startMs: 0, endMs: 6000, before: 120, after: 100 }]);
    expect(diff.scroll[0]?.endMs).toBe(6000);
    expect(diff.regions).toMatchObject([
      { startMs: 0, endMs: 6000, noteCount: 1, counts: { width: 1, bpm: 1, meter: 1, scroll: 1 } },
      { startMs: 2000, endMs: 2000, noteCount: 1, counts: { lane: 1 } },
      { startMs: 4000, endMs: 4000, noteCount: 1, counts: { lane: 1 } },
    ]);
  });

  it('keeps a dominant translation when two internal motifs were exchanged', () => {
    const lanes = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 0, 2, 4, 7, 9, 11,
      0, 1, 3, 5, 7, 9, 11, 12, 13, 0, 2, 4, 5, 7, 9, 10, 12, 0, 1, 2];
    const reordered = [...lanes];
    reordered.splice(14, 3, ...lanes.slice(20, 23));
    reordered.splice(20, 3, ...lanes.slice(14, 17));
    const a = chart(...lanes.map((lane, i) => head(i * 12, lane)));
    const b = chart(...reordered.map((lane, i) => head((i + 8) * 12, lane)));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 2437.5, offsetMs: 500, wholeChart: true }]);
    expect(diff.notes.every(note => !note.changes.includes('time'))).toBe(true);
    expect(diff.summary).toEqual({ shift: 1, lane: 4 });
  });

  it('uses the long-note bodies to distinguish repeated heads', () => {
    const holds = (offset: number) => Array.from({ length: 8 }, (_, i) => `HLD 0 ${i * 96 + offset} 2 3 ${10 + i * 3}`);
    const diff = diffCharts(chart(...holds(0)), chart(...holds(96)));
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 3500, offsetMs: 500, wholeChart: true }]);
    expect(diff.notes).toEqual([]);
  });

  it('distinguishes identical-length slides by their paths when voting for offsets', () => {
    const slides = (offset: number) => Array.from({ length: 8 }, (_, i) => `SLD 0 ${i * 96 + offset} 2 3 48 ${i} 3`);
    const diff = diffCharts(chart(...slides(0)), chart(...slides(96)));
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 3500, offsetMs: 500, wholeChart: true }]);
    expect(diff.notes).toEqual([]);
  });

  it('preserves a stationary tail when the rest of the chart shifts', () => {
    const taps = (offset: number) => Array.from({ length: 9 }, (_, i) => head(i * 96 + offset, i));
    const a = chart(...taps(0), head(1920, 12));
    const b = chart(...taps(384), head(1920, 12));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 0, endMs: 4000, offsetMs: 2000, wholeChart: false }]);
    expect(diff.notes).toEqual([]);
    expect(diff.regions).toMatchObject([{ startMs: 2000, endMs: 2000, noteCount: 9, counts: { shift: 1 } }]);
  });

  it('preserves a stationary note inside a moved run when only part of a chord moves', () => {
    const a = chart(head(0, 1), head(48, 2), head(96, 3), head(96, 12), head(144, 4), head(192, 5), head(240, 6));
    const b = chart(head(96, 12), head(384, 1), head(432, 2), head(480, 3), head(528, 4), head(576, 5), head(624, 6));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toHaveLength(1);
    expect(diff.shifts[0].wholeChart).toBe(false);
    expect(diff.notes).toEqual([]);
  });

  it('compares a moved speed interval at its after position even when its rate changes', () => {
    const early = [head(0, 1), head(48, 2), head(96, 3)];
    const a = chart(...early, head(384, 4), head(480, 5), head(576, 6), 'SFL 1 48 192 2');
    const b = chart(...early, head(768, 4), head(864, 5), head(960, 6), 'SFL 2 48 192 3');
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 2000, endMs: 3000, offsetMs: 2000, wholeChart: false }]);
    expect(diff.scroll).toEqual([{ startMs: 4250, endMs: 5250, before: [['soflan', 0, 2]], after: [['soflan', 0, 3]] }]);
    expect(diff.regions).toMatchObject([{ startMs: 4000, endMs: 4250, noteCount: 3, counts: { shift: 1, scroll: 1 } }]);
  });

  it('recognizes a suffix shift and retains a local edit', () => {
    const a = chart(head(0, 1), head(48, 8), head(96, 4), head(144, 2), head(192, 1), head(240, 5));
    const b = chart(head(0, 1, 4), head(48, 8), head(96, 4), head(192, 2), head(240, 1), head(288, 5));
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 750, endMs: 1250, offsetMs: 250, wholeChart: false }]);
    expect(diff.notes).toMatchObject([{ before: { index: 0 }, after: { index: 0 }, changes: ['width'] }]);
    expect(diff.summary).toEqual({ shift: 1, width: 1 });
  });

  it('does not repeat shifted flow instructions and recognizes a repeated suffix around an insertion', () => {
    const a = chart(head(0, 1), head(24, 1), head(48, 1), head(72, 1), head(96, 1), head(120, 1),
      head(144, 1), head(168, 1), 'SFL 0 120 24 2');
    const b = chart(head(0, 1), head(24, 1), head(48, 1), head(60, 5), head(96, 1), head(120, 1),
      head(144, 1), head(168, 1), head(192, 1), 'SFL 0 144 24 2');
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([{ startMs: 375, endMs: 875, offsetMs: 125, wholeChart: false }]);
    expect(diff.scroll).toEqual([]);
    expect(diff.summary).toEqual({ added: 1, shift: 1 });
  });

  it('pairs a local move with a width change and a separate type change', () => {
    const a = chart(head(0, 1), head(96, 8), head(192, 4));
    const b = chart(head(0, 1), head(102, 10, 4), 'CHR 0 192 4 3 UP');
    const diff = diffCharts(a, b);
    expect(diff.shifts).toEqual([]);
    expect(diff.notes).toMatchObject([
      { before: { index: 1, lane: 8, width: 3 }, after: { index: 1, lane: 10, width: 4 }, changes: ['time', 'lane', 'width'] },
      { before: { index: 2 }, after: { index: 2 }, changes: ['type', 'direction'] },
    ]);
    expect(classifyChartDiff(a, b, diff).reasons).toContain('judge-events');
  });

  it('checks continuous contact when slide judgement times are unchanged', () => {
    const a = chart('SLC 0 0 2 4 48 2 4', 'SLD 0 48 2 4 48 2 4');
    const b = chart('SLC 0 0 2 4 48 10 4', 'SLD 0 48 10 4 48 2 4');
    expect(diffCharts(a, b).notes).toMatchObject([{ changes: ['shape'] }]);
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'gameplay', reasons: ['keep-contact'] });
    const c = chart('SLD 0 0 2 4 96 2 4');
    expect(classifyChartDiff(a, c)).toEqual({ impact: 'gameplay', reasons: ['slide-offset-unverified'] });
  });

  it('ignores unread C2S columns, including Flick direction and attached EX direction', () => {
    const a = chart('FLK 0 0 2 3 L', 'SLD 0 48 2 3 48 4 3', 'SXD 0 96 4 3 48 4 3 SLD UP');
    const b = chart('FLK 0 0 2 3 R', 'SLD 0 48 2 3 48 4 3', 'SXD 0 96 4 3 48 4 3 SLD DW');
    expect(fingerprint(a)).toEqual(fingerprint(b));
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'none', reasons: [] });
  });

  it('inherits the starting width for either EX slide command with no tail width', () => {
    for (const tag of ['SXD', 'SXC']) {
      const a = chart(`${tag} 0 0 2 3 96 6`);
      const b = chart(`${tag} 0 0 2 3 96 6 3`);
      expect(a.notes[0].endWidth).toBe(3);
      expect(classifyChartDiff(a, b)).toEqual({ impact: 'none', reasons: [] });
    }
  });

  it('compares decoded height and ALD color rather than source representations', () => {
    const a = chart(head(0, 2), 'ASD 0 0 2 3 TAP 1 192 2 3 2', 'ALD 1 0 2 3 48 2 96 2 3 2 DEF');
    const b = chart(head(0, 2), 'ASD 0 0 2 3 TAP 1.01 192 2 3 2', 'ALD 1 0 2 3 48 2 96 2 3 2 BAD');
    expect(fingerprint(a)).toEqual(fingerprint(b));
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'none', reasons: [] });
  });

  it('compares the air keep schedule when its threshold changes', () => {
    const a = chart('PROGJUDGE_BPM 241', head(0, 2), 'AHX 0 0 2 3 TAP 192');
    const same = chart('PROGJUDGE_BPM 242', head(0, 2), 'AHX 0 0 2 3 TAP 192');
    const changed = chart('PROGJUDGE_BPM 240', head(0, 2), 'AHX 0 0 2 3 TAP 192');
    expect(classifyChartDiff(a, same)).toEqual({ impact: 'none', reasons: [] });
    expect(classifyChartDiff(a, changed).reasons).toContain('keep-checkpoints');
  });

  it('compares cut windows for intersecting heads and preserves unverified same-frame order', () => {
    const bpm = 'BPM 1 0 1000000000000';
    const independent = chart(bpm, 'TAP 1 0 2 1', 'TAP 1 0 8 1');
    const sameFrameDifferentTick = chart(bpm, 'TAP 1 0 2 1', 'TAP 1 1 8 1');
    expect(classifyChartDiff(independent, sameFrameDifferentTick).impact).toBe('none');
    const intersecting = chart(bpm, 'TAP 1 0 2 2', 'TAP 1 0 3 1');
    const cut = chart(bpm, 'TAP 1 0 2 2', 'TAP 1 1 3 1');
    expect(classifyChartDiff(intersecting, cut).reasons).toContain('judge-context');
    const reordered = chart(bpm, 'TAP 1 0 8 1', 'TAP 1 0 2 1');
    expect(classifyChartDiff(independent, reordered)).toEqual({ impact: 'gameplay', reasons: ['same-frame-order-unverified'] });
    const chronological = chart(head(0, 2), head(96, 8));
    const recordSwap = chart(head(96, 8), head(0, 2));
    expect(classifyChartDiff(chronological, recordSwap).impact).toBe('none');
  });

  it('reports unknown source records and an unverified HOLD entry as gameplay', () => {
    const a = chart('HLD 1 0 2 3 96');
    const b = chart('HLD 1 0 2 3 96', 'SFL 0 0 72 -2');
    expect(classifyChartDiff(a, a, { diff: diffCharts(a, a), unsupportedRecordsChanged: true }))
      .toEqual({ impact: 'gameplay', reasons: ['unsupported-records'] });
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'gameplay', reasons: ['scroll-entry-unverified'] });
    const late = chart('HLD 1 0 2 3 96', 'SFL 2 0 72 -2');
    expect(classifyChartDiff(a, late)).toEqual({ impact: 'visual', reasons: ['scroll'] });
  });

  it('treats an AIR motion reversal as gameplay and an Ex effect edit as visual', () => {
    const a = chart('CHR 0 0 1 4 UP', 'AIR 0 0 1 4 CHR');
    const b = chart('CHR 0 0 1 4 DW', 'AUL 0 0 1 4 CHR');
    const c = chart('CHR 0 0 1 4 UP', 'ADW 0 0 1 4 CHR');
    expect(diffCharts(a, b).summary).toEqual({ direction: 1 });
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'visual', reasons: ['note-appearance'] });
    expect(classifyChartDiff(a, c)).toEqual({ impact: 'gameplay', reasons: ['judge-events'] });
  });

  it('reports tempo, meter and flow intervals with their side values', () => {
    const a = chart(head(0, 2), head(192, 4), 'SFL 0 48 48 2', 'SLA 0 96 4 4 48 2', 'SLP 0 96 48 3 2');
    const b = chart(head(0, 2), head(192, 4), 'SFL 0 48 48 3', 'DCM 0 120 48 0.5', 'MET 0 96 4 3');
    const diff = diffCharts(a, b);
    expect(diff.scroll[0]).toEqual({ startMs: 250, endMs: 500, before: [['soflan', 0, 2]], after: [['soflan', 0, 3]] });
    expect(diff.scroll.flatMap(iv => [...iv.before, ...iv.after]).map(x => x[0])).toEqual(expect.arrayContaining(['soflan', 'area', 'dcm']));
    expect(diff.meter).toEqual([{ startMs: 500, endMs: b.finalMsec, before: [4, 4], after: [4, 3] }]);
    expect(classifyChartDiff(a, b, diff).impact).toBe('visual');
    const c = chart(head(0, 2), head(192, 4), 'BPM 0 96 180');
    expect(diffCharts(a, c).bpm).toEqual([{ startMs: 500, endMs: a.finalMsec, before: 120, after: 180 }]);
    expect(fingerprint(a).scroll).not.toBe(fingerprint(b).scroll);
  });

  it('treats any effective BPM value change that reaches a note as gameplay', () => {
    const a = chart('BPM 0 0 120.00000762939453', head(80, 2));
    const b = chart('BPM 0 0 120.00001525878906', head(80, 2));
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'gameplay', reasons: ['bpm-affects-notes'] });
    const same = chart('BPM 0 0 120.0000076293945300', head(80, 2));
    expect(classifyChartDiff(a, same).impact).toBe('none');
    const hold = chart('BPM 0 0 120', 'BPM 0 96 120.00000762939453', 'HLD 0 0 2 3 192');
    const changedTail = chart('BPM 0 0 120', 'BPM 0 96 120.00001525878906', 'HLD 0 0 2 3 192');
    expect(classifyChartDiff(hold, changedTail).reasons).toContain('bpm-affects-notes');
    const afterEnd = chart('BPM 0 0 120.00000762939453', head(80, 2), 'BPM 1 0 144');
    expect(classifyChartDiff(a, afterEnd)).toEqual({ impact: 'visual', reasons: ['beat-grid'] });
  });

  it('accepts original record evidence as options without changing ChartData', () => {
    const a = chart(head(48, 2));
    const input = [
      'TAP 0 48 2 3', 'AIR 0 48 2 3 HLD', 'AHD 0 48 2 3 HLD 96',
      'ASD 0 48 2 3 HLD 1 96 2 3 1', 'ASC 0 48 2 3 HLD 1 96 2 3 1', 'AUL 0 48 2 3 TAP',
    ].join('\n').replaceAll(' ', '\t');
    const dropped: string[] = [];
    const b = parseC2s(input, { onUnattachedAir: row => dropped.push(row[0]) });
    expect(b).toEqual(parseC2s(input));
    expect(dropped).toEqual(['AIR', 'AHD', 'ASD', 'ASC']);
    const same = parseC2s(input.split('\n').slice(0, -1).join('\n'));
    expect(same).toEqual(a);
    expect(classifyChartDiff(a, same, { unattachedAirRecordsChanged: true }))
      .toEqual({ impact: 'gameplay', reasons: ['unattached-air-records'] });
  });

  it('retains the gameplay classification when legacy Keep timing is unverified', () => {
    const a = chart('BPM 0 0 120', 'HLD 0 0 2 3 192');
    const b = chart('BPM 0 0 120', 'BPM 0 240 180', 'TAP 0 288 4 3', 'HLD 0 0 2 3 192');
    expect(classifyChartDiff(a, b, { legacyKeepComparison: true }).reasons)
      .toEqual(expect.arrayContaining(['bpm-affects-notes', 'legacy-keep-unverified']));
    expect(classifyChartDiff(a, a, { legacyKeepComparison: true }).impact).toBe('none');
  });

  it('keeps header classification pending the executable review', () => {
    const a = chart(head(0, 2), 'MUSIC 1', 'CREATOR First');
    const b = chart(head(0, 2), 'MUSIC 2', 'CREATOR Second');
    expect(classifyChartDiff(a, b).impact).toBe('none');
  });

  it('pairs all dense same-time lane and width edits', () => {
    const a = chart(...Array<string>(10_000).fill(head(0, 2, 2)));
    const b = chart(...Array<string>(10_000).fill(head(0, 4, 3)));
    expect(diffCharts(a, b).summary).toEqual({ lane: 10_000, width: 10_000 });
  });

  it('leaves dense CUT context alone when only a disjoint head changes source tick', () => {
    const common = ['BPM 1 0 1000000000000', ...Array<string>(2500).fill('TAP 1 0 2 1')];
    const a = chart(...common, 'TAP 1 0 8 1');
    const b = chart(...common, 'TAP 1 1 8 1');
    expect(classifyChartDiff(a, b)).toEqual({ impact: 'none', reasons: [] });
  });

  it('normalizes timeline IDs allocated from SUS definition order', () => {
    const a = chart(head(48, 2), 'SLP 0 0 96 2 1', 'SLP 0 0 96 3 2');
    const b = chart(head(48, 2), 'SLP 0 0 96 3 1', 'SLP 0 0 96 2 2');
    a.header.format = b.header.format = 'sus';
    a.notes[0].timelineId = a.notes[0].endTimelineId = 1;
    b.notes[0].timelineId = b.notes[0].endTimelineId = 2;
    expect(fingerprint(a)).toEqual(fingerprint(b));
    expect(classifyChartDiff(a, b).impact).toBe('none');
  });

  it('preserves effective DCM precedence and meter phase resets', () => {
    const a = chart(head(0, 2), head(384, 4), 'DCM 0 48 96 1', 'DCM 0 96 96 2');
    const b = chart(head(0, 2), head(384, 4), 'DCM 0 96 96 2', 'DCM 0 48 96 1', 'MET 0 48 4 4');
    expect(diffCharts(a, b).scroll).toEqual([{ startMs: 500, endMs: 750, before: [], after: [['dcm', 2]] }]);
    expect(diffCharts(a, b).meter).toEqual([{ startMs: 250, endMs: 2000, before: [4, 4], after: [4, 4, 250] }]);
    expect(classifyChartDiff(a, b).impact).toBe('visual');
  });

  it('gives an inserted note the seam as its place on the older chart', () => {
    const heads = [0, 1, 2, 3].map((bar) => `TAP ${bar} 0 ${bar} 3`);
    const later = [5, 6, 7].map((bar, i) => `TAP ${bar} 0 ${4 + i} 3`);
    const a = chart(...heads, ...later.map((_, i) => `TAP ${4 + i} 0 ${4 + i} 3`));
    const b = chart(...heads, 'FLK 4 96 12 4 L', ...later);
    const diff = diffCharts(a, b);
    expect(diff.shifts).toMatchObject([{ startMs: 8000, offsetMs: 2000 }]);
    const added = diff.regions.find(({ counts }) => counts.added)!;
    expect(added.notes.map((index) => diff.notes[index].before)).toEqual([null]);
    expect(added.before.startMs).toBe(8000);
  });

  it('does not trust an early chart whose possible AIR parents changed order', () => {
    const rows = ['TAP\t0\t48\t2\t3', 'HLD\t0\t0\t2\t3\t48', 'AIR\t0\t48\t2\t3\tTAP', 'ADW\t0\t48\t2\t3\tHLD'];
    const read = (order: number[]) => readComparisonSource(['BPM\t0\t0\t120', ...order.map((i) => rows[i])].join('\n'), decodeChartAirColor);
    const compare = (order: number[], version: string) => compareRevisionSources(read([0, 2, 1, 3]), read(order), [version], [version]).evidence;
    expect(compare([0, 1, 3, 2], '1.30')).toMatchObject({ legacyParentUnverified: true });
    expect(compare([0, 2, 1, 3], '1.30')).not.toHaveProperty('legacyParentUnverified');
    expect(compare([0, 1, 3, 2], '2.50.00')).not.toHaveProperty('legacyParentUnverified');
    rows[3] += '\tDEF';
    const plain = read([0, 2, 1, 3]);
    rows[3] = rows[3].replace(/\tDEF$/, '');
    expect(compareRevisionSources(plain, read([0, 1, 3, 2]), ['1.30'], ['1.30']).evidence).toMatchObject({ legacyParentUnverified: true });

    rows.splice(0, 4, 'HLD 0 0 2 3 48', 'TAP 0 48 2 3', 'AHD 0 48 2 3 HLD 48', 'AHD 0 48 2 3 TAP 96');
    rows.forEach((row, at) => { rows[at] = row.replaceAll(' ', '\t'); });
    expect(compareRevisionSources(read([0, 1, 2, 3]), read([0, 1, 3, 2]), ['1.30'], ['1.30']).evidence).toMatchObject({ legacyParentUnverified: true });

    rows.splice(0, 4, 'HLD 0 0 2 3 48', 'TAP 0 48 2 3', 'AIR 0 48 2 3 TAP', 'ADW 0 48 2 3 HLD');
    rows.forEach((row, at) => { rows[at] = row.replaceAll(' ', '\t'); });
    const upFirst = read([0, 1, 2, 3]);
    rows[3] = rows[3].replace('ADW', 'ADL');
    expect(compareRevisionSources(upFirst, read([0, 1, 3, 2]), ['1.30'], ['1.30']).evidence).toMatchObject({ legacyParentUnverified: true });
    expect(compareRevisionSources(upFirst, read([0, 1, 2, 3]), ['1.30'], ['1.30']).evidence).not.toHaveProperty('legacyParentUnverified');

    rows.splice(0, 4, 'TAP\t0\t0\t2\t3', 'AHD\t0\t0\t2\t3\tTAP\t96', 'TAP\t0\t96\t2\t3', 'AHD\t0\t96\t2\t3\tTAP\t72');
    expect(compareRevisionSources(read([0, 1, 2, 3]), read([0, 2, 3, 1]), ['1.30'], ['1.30']).evidence).toMatchObject({ legacyParentUnverified: true });
  });

  it('keeps an unrelated rewrite as local additions and removals', () => {
    const a = chart(...Array.from({ length: 80 }, (_, i) => `TAP ${i} 0 2 3`));
    const b = chart(...Array.from({ length: 80 }, (_, i) => `FLK ${i} 192 11 4 R`));
    expect(diffCharts(a, b).summary).toEqual({ removed: 80, added: 80 });
  });

  it('compares a 10,000-note rewrite within the interactive budget', () => {
    const a = chart(...Array.from({ length: 10_000 }, (_, i) => `TAP ${i >>> 4} ${(i % 16) * 24} 2 3`));
    const b = chart(...Array.from({ length: 10_000 }, (_, i) => `FLK ${i >>> 4} ${(i % 16) * 24 + 12} 11 4 R`));
    diffCharts(a, b);
    const start = performance.now();
    const diff = diffCharts(a, b);
    expect(diff.summary).toEqual({ removed: 10_000, added: 10_000 });
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
