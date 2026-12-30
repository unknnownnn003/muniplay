import type {
  AirCrushNode, AirDirection, AirHoldNode, AirSlideNode, BarLine, BpmChange, ChartData,
  ChartFormat, ChartHeader, DcmInterval, ExTapDirection, JudgeCounts, JudgeTick,
  JudgeTickCategory, MeterChange, NoteData, NoteKind, SdhdAirType, SdhdNoteType,
  SlideArea, SlideMode, SlideNode, SoflanInterval, SoflanPrefixTable,
} from '../types.js';
import { PackReader, PackWriter, corrupt } from './binary.js';
import { type Codec, array, choice, flag, list, num, omit, optional, record, text } from './fields.js';

export const CHART_PACK_VERSION = 1;
const MAGIC = [0x4d, 0x43, 0x50, 0x4b]; // MCPK

const airDirection = choice<AirDirection>(['AIR', 'AUR', 'AUL', 'ADW', 'ADL', 'ADR']);
const exDirection = choice<ExTapDirection>(['UP', 'DW', 'CE', 'BS', 'LS', 'RS', 'LC', 'RC']);
const numberList = list(num);

const header = record<ChartHeader>({
  format: choice<ChartFormat>(['c2s', 'sus', 'ugc']),
  version: omit(''),
  musicId: num,
  sequenceId: omit(0),
  difficulty: num,
  level: num,
  creator: omit(''),
  title: omit(undefined),
  artist: omit(undefined),
  waveFile: omit(undefined),
  waveOffsetMs: optional(num),
  jacketFile: omit(undefined),
  bpmDef: array(num, (): ChartHeader['bpmDef'] => [0, 0, 0, 0], 4),
  metDef: array(num, (): ChartHeader['metDef'] => [0, 0], 2),
  resolution: num,
  clkDef: num,
  progJudgeBpm: num,
  progJudgeAer: omit(0.999),
  tutorial: flag,
});

const bpm = record<BpmChange>({ bar: num, tick: num, resTick: num, bpm: num, msec: num });
const meter = record<MeterChange>({ bar: num, tick: num, denom: num, num, barTicks: num });
const soflan = record<SoflanInterval>({
  timelineId: num, startBar: num, startTick: num, lengthTicks: num,
  startMs: num, endMs: num, speedRate: num,
});
const dcm = record<DcmInterval>({
  startBar: num, startTick: num, lengthTicks: num, startMs: num, endMs: num, rate: num,
});
const slideArea = record<SlideArea>({
  bar: num, tick: num, lane: num, width: num, lengthTicks: num, startBeat: num, endBeat: num, patternId: num,
});
const barLine = record<BarLine>({ bar: num, tick: num, msec: num, isMajor: flag, timelineId: num });

const float64List: Codec<Float64Array> = {
  write(writer, values) {
    writer.uint(values.length);
    for (const value of values) writer.number(value);
  },
  read(reader) {
    const values = new Float64Array(reader.count());
    for (let i = 0; i < values.length; i++) values[i] = reader.number();
    return values;
  },
};
const soflanPrefix = record<SoflanPrefixTable>({
  timelineId: num, count: num, startMs: float64List, endMs: float64List, deltaRate: float64List, prefix: float64List,
});
const soflanTimelines: Codec<ChartData['soflanTimelines']> = {
  write(writer, timelines) {
    writer.uint(timelines.size);
    for (const [id, prefix] of timelines) {
      writer.number(id);
      soflanPrefix.write(writer, prefix);
    }
  },
  read(reader) {
    const timelines: ChartData['soflanTimelines'] = new Map();
    const count = reader.count();
    for (let i = 0; i < count; i++) {
      const id = reader.number();
      if (timelines.has(id)) throw corrupt('duplicate soflan timeline');
      timelines.set(id, soflanPrefix.read(reader));
    }
    return timelines;
  },
};

const time = { bar: num, tick: num, resTick: num, msec: num };
const lanes = { lane: num, width: num };
const height = { height: num, height10: num };
const slideNode = record<SlideNode>({
  ...time, ...lanes, isRelay: flag, timelineId: num,
});
const airHoldNode = record<AirHoldNode>({
  ...time, hasAction: flag, timelineId: num,
});
const airSlideNode = record<AirSlideNode>({
  ...time, ...lanes, ...height, isRelay: flag, timelineId: num,
});
const airCrushNode = record<AirCrushNode>({
  ...time, ...lanes, ...height, timelineId: num,
});

const note = record<NoteData>({
  id: num,
  tag: omit(''),
  kind: choice<NoteKind>(['TAP', 'EXTAP', 'HOLD', 'SLIDE', 'FLICK', 'MINE', 'AIR_CRUSH']),
  noteType: choice<SdhdNoteType>([0, 1, 2, 4, 9, 11]),
  ...time,
  endBar: num,
  endTick: num,
  endResTick: num,
  endMsec: num,
  ...lanes,
  endLane: num,
  endWidth: num,
  isEx: flag,
  exDirection: optional(exDirection),
  flickDirection: optional(choice<'L' | 'R'>(['L', 'R'])),
  slideMode: optional(choice<SlideMode>([0, 1])),
  timelineId: num,
  endTimelineId: num,
  disabledKeepMsec: optional(numberList),
  aerDisabledKeepMsec: optional(numberList),
  slideNodes: optional(list(slideNode)),
  airType: choice<SdhdAirType>([0, 3, 5, 8]),
  airDirection: optional(airDirection),
  airColor: optional(text),
  airEndBar: optional(num),
  airEndTick: optional(num),
  airEndResTick: optional(num),
  airEndMsec: optional(num),
  airEndAction: optional(flag),
  airHoldNodes: optional(list(airHoldNode)),
  airSlideNodes: optional(list(airSlideNode)),
  airCrushDensity: optional(num),
  airCrushColor: optional(text),
  airCrushNodes: optional(list(airCrushNode)),
  airCrushTicks: optional(numberList),
});

const judgeTick = record<JudgeTick>({
  id: num,
  noteId: num,
  category: choice<JudgeTickCategory>([
    'TAP', 'EXTAP', 'HOLD_HEAD', 'HOLD_TICK', 'SLIDE_HEAD', 'SLIDE_TICK', 'FLICK', 'MINE',
    'AIR', 'AIR_HOLD_TICK', 'AIR_SLIDE_TICK', 'AIR_ACTION', 'AIR_CRUSH_TICK',
  ]),
  judgeGroup: choice<JudgeTick['judgeGroup']>(['TAP', 'HLD', 'SLD', 'AIR', 'FLK', 'MNE']),
  ...time,
  frame: num,
  ...lanes,
  height: num,
  timelineId: num,
  isEx: flag,
  isEndTick: flag,
  airDirection: optional(airDirection),
  exDirection: optional(exDirection),
  countsInTotal: flag,
  gaugeWeight: num,
});

const chartFields = record<ChartData>({
  header,
  bpmTable: list(bpm),
  bpmTableX87: omit(undefined),
  meters: list(meter),
  soflanIntervals: list(soflan),
  soflanTimelines,
  dcmIntervals: list(dcm),
  slideAreas: list(slideArea),
  clicks: numberList,
  barLines: list(barLine),
  notes: list(note),
  judgeTicks: list(judgeTick),
  judgeCounts: record<JudgeCounts>({ tap: num, hld: num, sld: num, air: num, flk: num, mne: num, all: num }),
  firstMsec: num,
  finalMsec: num,
  firstRes: num,
  finalRes: num,
  firstMsecX87: omit(undefined),
  finalMsecX87: omit(undefined),
  c2sFooter: omit(undefined),
});

export function encodeChartPack(chart: ChartData, meta?: { version?: number }): Uint8Array {
  const version = meta?.version ?? CHART_PACK_VERSION;
  if (version !== CHART_PACK_VERSION) throw new Error(`Unsupported chart pack version: ${version}`);
  const writer = new PackWriter();
  for (const byte of MAGIC) writer.byte(byte);
  writer.byte(version);
  chartFields.write(writer, chart);
  return writer.finish();
}

export function decodeChartPack(bytes: Uint8Array): ChartData {
  const reader = new PackReader(bytes);
  for (const byte of MAGIC) {
    if (reader.byte() !== byte) throw corrupt('invalid magic');
  }
  const version = reader.byte();
  if (version !== CHART_PACK_VERSION) throw new Error(`Unsupported chart pack version: ${version}`);
  reader.checkChecksum();
  const chart = chartFields.read(reader);
  reader.finish();
  return chart;
}
