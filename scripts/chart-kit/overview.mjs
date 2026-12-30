import { OverviewModel } from '../../packages/overview/dist/model.js';

export function getOverviewMarks(chart) {
  const model = new OverviewModel(chart, 4);
  const markIds = new Map(model.marks.map((mark, index) => [mark, index]));
  const summaryIds = new Map();
  const summaries = [];

  // Flatten the back references and keep the note ID shared with ChartData.
  const marks = model.marks.map(({ longJudgements, rung, ...mark }) => {
    if (longJudgements && !summaryIds.has(longJudgements)) {
      const { note, scored, tail, ...summary } = longJudgements;
      summaryIds.set(longJudgements, summaries.length);
      summaries.push({ ...summary, noteId: note.id, scored: scored.map(value => markIds.get(value)), tail: markIds.get(tail) });
    }
    let rungGeometry;
    if (rung) {
      const { mark: anchor, ...geometry } = rung;
      rungGeometry = { ...geometry, mark: markIds.get(anchor) };
    }
    return { ...mark, longJudgements: summaryIds.get(longJudgements), rung: rungGeometry };
  });
  return { marks, summaries };
}
