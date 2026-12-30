import { describe, expect, it } from 'vitest';
import {
  buildSlidePlan, CHART_PACK_VERSION, decodeChartPack, encodeChartPack, MS_PER_FRAME,
  parseC2s, SimulationEngine,
} from '@muniplay/core';

function makeChart() {
  return parseC2s([
    'VERSION\t1.20.00', 'SEQUENCEID\t7', 'CREATOR\tFixture author',
    'CLK_DEF\t384', 'PROGJUDGE_AER\t0.875',
    'BPM\t0\t0\t127.375', 'BPM\t2\t75\t169.125',
    'MET\t0\t0\t4\t4', 'MET\t3\t0\t4\t3',
    'SFL\t1\t0\t96\t0.75\t0', 'DCM\t2\t0\t192\t0.5',
    'TAP\t1\t0\t2\t3', 'HLD\t1\t48\t7\t4\t192',
    'AHD\t1\t240\t7\t4\tHLD\t96\tDEF',
    'CHR\t1\t96\t10\t3\tRS', 'FLK\t2\t0\t11\t2\tR',
    'SLD\t2\t96\t5\t3\t96\t4\t3\tSLD', 'SLD\t2\t192\t4\t3\t96\t6\t3\tSLD',
    'ALD\t3\t0\t0\t4\t48\t5.125\t96\t4\t4\t5.5\tCYN',
    'MNE\t3\t96\t2\t4', 'T_JUDGE_ALL\t41',
  ].join('\n'), { difficulty: 3, computeX87Footer: true });
}

describe('display chart pack', () => {
  it('preserves the display data, typed arrays, and optional field presence exactly', () => {
    const chart = makeChart();
    Object.assign(chart.header, {
      title: 'Temp title', artist: 'Temp artist', jacketFile: 'cover.png',
      waveFile: 'audio.ogg', waveOffsetMs: -1.0000000000000002,
    });
    chart.clicks.push(-0, 0.3333333333333333, -10_000, Number.MAX_SAFE_INTEGER);
    chart.notes[0].airColor = undefined;

    const pack = encodeChartPack(chart, { version: CHART_PACK_VERSION });
    const decoded = decodeChartPack(pack);
    const { c2sFooter, bpmTableX87, firstMsecX87, finalMsecX87, ...rest } = chart;
    const { title, artist, jacketFile, waveFile, ...header } = chart.header;
    expect(c2sFooter?.tJudgeAll).toBe(41);
    expect(bpmTableX87?.length).toBeGreaterThan(0);
    expect(firstMsecX87).toBeDefined();
    expect(finalMsecX87).toBeDefined();
    expect(chart.soflanTimelines.size).toBeGreaterThan(0);
    expect(decoded).toStrictEqual({
      ...rest,
      header: { ...header, version: '', sequenceId: 0, creator: '', progJudgeAer: 0.999 },
      notes: chart.notes.map(note => ({ ...note, tag: '' })),
    });
    expect(encodeChartPack(decoded)).toEqual(pack);
  });

  it('preserves every autoplay judgement and the SLIDE plan', () => {
    const chart = makeChart();
    const decoded = decodeChartPack(encodeChartPack(chart));
    const a = new SimulationEngine(chart, { mode: 'autoplay' });
    const b = new SimulationEngine(decoded, { mode: 'autoplay' });
    let events = 0;
    for (let frame = -120; frame <= Math.ceil(chart.finalMsec / MS_PER_FRAME) + 120; frame++) {
      const raw = a.step(frame).judgeEvents;
      const packed = b.step(frame).judgeEvents;
      if (raw.length || packed.length) expect(packed).toStrictEqual(raw);
      events += raw.length;
    }
    expect(events).toBe(chart.judgeTicks.length);
    expect(events).toBeGreaterThan(chart.notes.length);
    expect(b.getSnapshot()).toStrictEqual(a.getSnapshot());
    const slide = chart.notes.find(note => note.kind === 'SLIDE')!;
    expect(slide.slideNodes).toHaveLength(3);
    const plan = buildSlidePlan(chart, slide.id);
    expect(plan.status).toBe('ready');
    expect(buildSlidePlan(decoded, slide.id)).toStrictEqual(plan);
  });

  it('rejects unrecognized versions, truncation, and a damaged payload', () => {
    const chart = makeChart();
    const pack = encodeChartPack(chart);
    const changed = pack.slice();
    changed[0] ^= 1;
    expect(() => decodeChartPack(changed)).toThrow(/magic/);
    changed.set(pack);
    changed[4] = 42;
    expect(() => decodeChartPack(changed)).toThrow(/unsupported chart pack version: 42/i);
    changed.set(pack);
    changed[18] ^= 1;
    expect(() => decodeChartPack(changed)).toThrow(/checksum/);
    expect(() => decodeChartPack(pack.subarray(0, 8))).toThrow(/truncated/);
    expect(() => decodeChartPack(pack.subarray(0, pack.length - 1))).toThrow(/checksum/);
    expect(() => encodeChartPack(chart, { version: 42 })).toThrow(/unsupported chart pack version: 42/i);
  });
});
