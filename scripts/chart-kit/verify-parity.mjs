import { isDeepStrictEqual } from 'node:util';
import { MS_PER_FRAME, SimulationEngine } from '@muniplay/core';

function displayFields(chart) {
  const {
    c2sFooter, bpmTableX87, firstMsecX87, finalMsecX87, header, notes, ...rest
  } = chart;
  const {
    version, sequenceId, creator, title, artist, waveFile, jacketFile, progJudgeAer, ...displayHeader
  } = header;
  return {
    ...rest,
    header: displayHeader,
    notes: notes.map(({ tag, ...note }) => note),
  };
}

export function equalDisplayFields(raw, decoded) {
  return isDeepStrictEqual(displayFields(raw), displayFields(decoded));
}

export function compareAutoplay(raw, decoded) {
  const a = new SimulationEngine(raw, { mode: 'autoplay' });
  const b = new SimulationEngine(decoded, { mode: 'autoplay' });
  let start = -120;
  let end = 0;
  for (const chart of [raw, decoded]) {
    end = Math.max(end, chart.finalMsec / MS_PER_FRAME);
    for (const tick of chart.judgeTicks) {
      start = Math.min(start, tick.frame - 120);
      end = Math.max(end, tick.frame);
    }
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start > 3_600 * 60) {
    return { equal: false, events: 0 };
  }

  let equal = true;
  let events = 0;
  let decodedEvents = 0;
  for (let frame = Math.floor(start); frame <= Math.ceil(end) + 120; frame++) {
    const left = a.step(frame).judgeEvents;
    const right = b.step(frame).judgeEvents;
    events += left.length;
    decodedEvents += right.length;
    // The engine reuses its event objects on the next step.
    if (equal && (left.length || right.length)) equal = isDeepStrictEqual(left, right);
  }
  return {
    equal: equal && events === raw.judgeTicks.length && decodedEvents === decoded.judgeTicks.length,
    events,
  };
}
