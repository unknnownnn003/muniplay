import type { ChartData, NoteData } from '@muniplay/core';

export function replayChartFingerprint(chart: ChartData): string {
  return fingerprint(chart, false);
}

export function matchesReplayChart(chart: ChartData, recorded: string): boolean {
  return recorded === replayChartFingerprint(chart) ||
    (chart.notes.some(n => n.aerDisabledKeepMsec) && recorded === fingerprint(chart, true));
}

function keepTimes(note: NoteData, beforeAer: boolean): readonly number[] | undefined {
  const aer = note.aerDisabledKeepMsec;
  if (!beforeAer || !aer) return note.disabledKeepMsec;
  if (aer === note.disabledKeepMsec) return undefined;
  const tutorial: number[] = [];
  let index = 0;
  for (const ms of note.disabledKeepMsec ?? []) {
    if (ms === aer[index]) index++;
    else tutorial.push(ms);
  }
  return tutorial.length ? tutorial : undefined;
}

function fingerprint(chart: ChartData, beforeAer: boolean): string {
  // Hash the parsed judgement inputs, independent of titles, file names and display levels.
  const { header, judgeTicks, notes, bpmTable, soflanIntervals, dcmIntervals } = chart;
  const data = JSON.stringify([
    header.difficulty, header.resolution, header.progJudgeBpm, chart.finalMsec,
    bpmTable.map(({ resTick, msec, bpm }) => [resTick, msec, bpm]),
    soflanIntervals.map(s => [s.timelineId, s.startMs, s.endMs, s.speedRate]),
    dcmIntervals.map(d => [d.startMs, d.endMs, d.rate]),
    judgeTicks.map(t => [t.noteId, t.category, t.judgeGroup, t.msec, t.frame, t.resTick,
      t.lane, t.width, t.height, t.isEx, t.isEndTick, t.airDirection, t.exDirection,
      t.countsInTotal, t.gaugeWeight]),
    notes.map(n => [n.noteType, n.kind, n.msec, n.endMsec, n.endResTick,
      n.lane, n.width, n.endLane, n.endWidth, n.isEx, n.slideMode, n.timelineId, n.endTimelineId,
      n.airType, n.airDirection, n.airEndMsec, n.airEndResTick, n.airEndAction,
      keepTimes(n, beforeAer),
      n.slideNodes?.map(s => [s.msec, s.resTick, s.lane, s.width, s.isRelay, s.timelineId]),
      n.airHoldNodes?.map(s => [s.resTick, s.hasAction]),
      n.airSlideNodes?.map(s => [s.resTick, s.msec, s.lane, s.width, s.height10, s.isRelay]),
      n.airCrushNodes?.map(s => [s.resTick, s.msec, s.lane, s.width, s.height10])]),
  ]);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    const c = data.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return ['v1', (a >>> 0).toString(16), (b >>> 0).toString(16)].join('.');
}
