const INTEGER = /^[+-]?\d+$/;
const WIDTH = /^[+-]?\d+$/;
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const VERSION = /^\d+\.\d+\.\d+$/;
const EX_DIRECTION = /^(UP|DW|CE|BS|LS|RS|LC|RC)$/;
const FLICK_DIRECTION = /^[LR]$/;
const GROUND_PARENT = /^(TAP|CHR|FLK|MNE|HLD|HXD|SLD|SLC|SXD|SXC)$/;
const HOLD_PARENT = /^(AHD|AHX)$/;
const SLIDE_PARENT = /^(ASD|ASC)$/;
const COLOR = /^[A-Z]{3}$/;
const LADDER_MODE = /^(DEF|AxisY|AxisZ|Trace)$/;
const SLIDE_MODE = /^(SLD|NCL)$/;
const EX_SLIDE_MODE = /^(SLD|NCL|HLD)$/;
const LEGACY_EX_SLIDE_MODE = /^HLD$/;
const TIME = [INTEGER, INTEGER];
const POSITION = [...TIME, INTEGER, WIDTH];
const HOLD = [...POSITION, INTEGER];
const AIR = [...POSITION, GROUND_PARENT];
const AIR_HOLD = [...POSITION, [GROUND_PARENT, HOLD_PARENT], INTEGER];
const AIR_SLIDE = [...POSITION, [GROUND_PARENT, SLIDE_PARENT], DECIMAL, INTEGER, INTEGER, WIDTH, DECIMAL];
const SLIDE = [...HOLD, INTEGER];
const NOTE_GROUPS = ['TAP', 'CHR', 'FLK', 'MNE', 'HLD', 'SLD', 'AIR', 'AHD'];

const HEADER = {
  VERSION: [VERSION, [VERSION]],
  MUSIC: [INTEGER],
  SEQUENCEID: [INTEGER],
  DIFFICULT: [[INTEGER, /^(UNKNOWN|XX)$/]],
  LEVEL: [DECIMAL],
  CREATOR: [[/^[^\0]*$/]],
  BPM_DEF: [DECIMAL, DECIMAL, DECIMAL, DECIMAL],
  MET_DEF: [INTEGER, INTEGER],
  RESOLUTION: [/^384$/],
  CLK_DEF: [INTEGER],
  PROGJUDGE_BPM: [DECIMAL],
  PROGJUDGE_AER: [DECIMAL],
  TUTORIAL: [INTEGER],
};

const COMPOSITION = {
  BPM: [...TIME, DECIMAL],
  MET: [...TIME, INTEGER, INTEGER],
  CLK: TIME,
  STP: [...TIME, INTEGER],
  SFL: [...TIME, INTEGER, DECIMAL],
  SFE: [...TIME, INTEGER, DECIMAL],
  SLP: [...TIME, INTEGER, DECIMAL, INTEGER],
  SLA: [...TIME, INTEGER, INTEGER, INTEGER, INTEGER],
  DCM: [...TIME, INTEGER, DECIMAL],
};

const NOTES = {
  TAP: [POSITION, 'TAP'],
  CHR: [[...POSITION, [EX_DIRECTION]], 'CHR'],
  FLK: [[...POSITION, FLICK_DIRECTION], 'FLK'],
  MNE: [POSITION, 'MNE'],
  HLD: [HOLD, 'HLD'],
  HXD: [[...HOLD, EX_DIRECTION], 'HLD'],
  SLD: [[...SLIDE, [WIDTH], [SLIDE_MODE]], 'SLD'],
  SLC: [[...SLIDE, [WIDTH], [SLIDE_MODE]], 'SLD'],
  SXD: [[...SLIDE, [WIDTH], [EX_SLIDE_MODE], [EX_DIRECTION]], 'SLD'],
  SXC: [[...SLIDE, [WIDTH], [SLIDE_MODE], [EX_DIRECTION]], 'SLD'],
  AIR: [[...AIR, [COLOR]], 'AIR'],
  AUL: [[...AIR, [COLOR]], 'AIR'],
  AUR: [[...AIR, [COLOR]], 'AIR'],
  ADL: [[...AIR, [COLOR]], 'AIR'],
  ADR: [[...AIR, [COLOR]], 'AIR'],
  ADW: [[...AIR, [COLOR]], 'AIR'],
  AHD: [[...AIR_HOLD, [COLOR]], 'AHD'],
  AHX: [[...AIR_HOLD, [COLOR]], 'AHD'],
  ASD: [[...AIR_SLIDE, [COLOR]], 'AHD'],
  ASC: [[...AIR_SLIDE, [COLOR]], 'AHD'],
  ALD: [[...POSITION, INTEGER, DECIMAL, INTEGER, INTEGER, WIDTH, DECIMAL, [COLOR], [LADDER_MODE]]],
};

const FOOTER = /^(?:T_(?:REC|NOTE)_(?:TAP|CHR|FLK|MNE|HLD|SLD|AIR|AHD|ALL)|T_NUM_(?:TAP|CHR|FLK|MNE|HLD|SLD|AIR|AHD|AAC)|T_LEN_(?:HLD|SLD|AHD|ALL)|T_JUDGE_(?:TAP|FLK|HLD|SLD|AIR|ALL)|T_(?:FIRST|FINAL)_(?:RES|MSEC)|T_CHRTYPE_(?:UP|DW|CE|BS|LS|RS|LC|RC)|T_PROG_[0-9][05])$/;

export function inspectRecords(text, splitC2sRecord) {
  const issues = [];
  const records = new Map();
  const footerLines = new Map();
  let editorVersion;
  let recordCount = 0;
  let noteRows = 0;
  let line = 0;

  for (const raw of text.split(/\r?\n/)) {
    line++;
    const fields = splitC2sRecord(raw);
    if (!fields) continue;
    recordCount++;
    const tag = fields[0];
    const note = Object.hasOwn(NOTES, tag) ? NOTES[tag] : undefined;
    const isFooter = FOOTER.test(tag);
    const schema = note?.[0] ?? (Object.hasOwn(HEADER, tag) ? HEADER[tag] : undefined)
      ?? (Object.hasOwn(COMPOSITION, tag) ? COMPOSITION[tag] : undefined)
      ?? (isFooter ? [INTEGER] : undefined);
    if (!schema) {
      issues.push({ code: 'unknown-record', line, tag: /^[A-Za-z0-9_]{1,40}$/.test(tag) ? tag : '<invalid tag>' });
      continue;
    }
    if (note) noteRows++;
    records.set(tag, (records.get(tag) ?? 0) + 1);
    if (isFooter) {
      const firstLine = footerLines.get(tag);
      if (firstLine === undefined) footerLines.set(tag, line);
      else issues.push({ code: 'duplicate-footer', tag, firstLine, line });
    }

    for (let i = 0; i < schema.length; i++) {
      const rule = schema[i];
      const field = fields[i + 1];
      // A single-pattern array marks an optional field.
      const optional = Array.isArray(rule) && rule.length === 1;
      if (field === undefined && optional) continue;
      const patterns = Array.isArray(rule) ? rule : [rule];
      if (field === undefined || !patterns.some(pattern => pattern.test(field)
          && (pattern !== INTEGER && pattern !== WIDTH || Number.isSafeInteger(Number(field)))
          && (pattern !== DECIMAL || Number.isFinite(Number(field))))) {
        issues.push({ code: 'invalid-field', line, tag, field: i + 1 });
      } else if (patterns[0] === WIDTH && (Number(field) < 1 || Number(field) > 16)) {
        issues.push({ code: 'width-out-of-range', line, tag, field: i + 1, value: Number(field) });
      }
    }
    if (fields.length - 1 > schema.length) {
      for (let field = schema.length + 1; field < fields.length; field++) {
        issues.push({ code: 'extra-field', line, tag, field });
      }
    }
    if (tag === 'VERSION') editorVersion = fields[2] ?? fields[1];
    if (tag === 'DIFFICULT' && /^(UNKNOWN|XX)$/.test(fields[1])) {
      issues.push({ code: 'unspecified-difficulty', line, tag, field: 1 });
    }
    if (tag === 'SXD' && LEGACY_EX_SLIDE_MODE.test(fields[8])) {
      issues.push({ code: 'legacy-slide-mode', line, tag, field: 8 });
    }
    if (tag === 'ALD' && LADDER_MODE.test(fields[12]) && fields[12] !== 'DEF') {
      issues.push({ code: 'ladder-mode-unused', line, tag, field: 12, mode: fields[12] });
    }
  }
  return { issues, records, recordCount, noteRows, editorVersion };
}

function countsByGroup() {
  return Object.fromEntries(NOTE_GROUPS.map(group => [group, 0]));
}

export function compareFooter(chart, { records, editorVersion }, versions, resTickToMsec) {
  const raw = chart.c2sFooter.raw;
  const rec = countsByGroup();
  const notes = countsByGroup();
  const lengths = { HLD: 0, SLD: 0, AHD: 0 };
  const x87Lengths = { HLD: 0, SLD: 0, AHD: 0 };
  const x87At = tick => resTickToMsec(chart.bpmTableX87, tick, chart.header.resolution, true);
  const directions = Object.fromEntries(['UP', 'DW', 'CE', 'BS', 'LS', 'RS', 'LC', 'RC'].map(dir => [dir, 0]));
  const [major, minor] = (editorVersion ?? '').split('.').map(Number);
  const countsCurveRows = major > 1 || (major === 1 && minor >= 11);
  for (const [tag, count] of records) {
    const group = Object.hasOwn(NOTES, tag) ? NOTES[tag][1] : undefined;
    if (!group || tag === 'AHX' || tag === 'ASC') continue;
    if (!countsCurveRows && (tag === 'SLC' || tag === 'SXC')) continue;
    rec[group] += count;
  }
  for (const note of chart.notes) {
    const group = NOTES[note.tag][1];
    if (group) notes[group]++;
    if (note.exDirection) directions[note.exDirection]++;
    if (group === 'HLD' || group === 'SLD') {
      lengths[group] += Math.trunc(note.endMsec - note.msec);
      x87Lengths[group] += Math.trunc(x87At(note.endResTick) - x87At(note.resTick));
    }
    if (note.airType === 3) notes.AIR++;
    if (note.airType === 5 || note.airType === 8) {
      notes.AHD++;
      lengths.AHD += Math.trunc(note.airEndMsec - note.endMsec);
      x87Lengths.AHD += Math.trunc(x87At(note.airEndResTick) - x87At(note.endResTick));
    }
  }
  const comparisons = new Map([
    ['T_FIRST_RES', ['timestamp-ticks', chart.firstRes]],
    ['T_FINAL_RES', ['timestamp-ticks', chart.finalRes]],
    ['T_FIRST_MSEC', ['timestamp-ms', chart.firstMsec, chart.firstMsecX87]],
    ['T_FINAL_MSEC', ['timestamp-ms', chart.finalMsec, chart.finalMsecX87]],
  ]);
  for (const group of NOTE_GROUPS) {
    comparisons.set(`T_REC_${group}`, ['record-count', rec[group]]);
    comparisons.set(`T_NOTE_${group}`, ['note-count', notes[group]]);
  }
  for (const [family, reason, counts] of [
    ['REC', 'record-count', rec],
    ['NOTE', 'note-count', notes],
  ]) {
    const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
    comparisons.set(`T_${family}_ALL`, [reason, total]);
  }
  comparisons.set('T_LEN_ALL', ['duration-ms', lengths.HLD + lengths.SLD + lengths.AHD,
    x87Lengths.HLD + x87Lengths.SLD + x87Lengths.AHD]);
  for (const [group, length] of Object.entries(lengths)) {
    comparisons.set(`T_LEN_${group}`, ['duration-ms', length, x87Lengths[group]]);
  }
  for (const group of ['tap', 'hld', 'sld', 'air', 'flk', 'all']) {
    comparisons.set(`T_JUDGE_${group.toUpperCase()}`, ['judge-count', chart.judgeCounts[group]]);
  }
  for (const [dir, count] of Object.entries(directions)) {
    comparisons.set(`T_CHRTYPE_${dir}`, ['ex-direction-count', count]);
  }
  comparisons.set('T_NUM_AIR', ['note-count', notes.AIR + notes.AHD]);

  const earlierFinal = raw.T_FINAL_RES < chart.finalRes && versions.some(({ ver }) => ver === '1.01' || ver === '1.06')
    ? chart.judgeTicks.find(tick => tick.resTick === raw.T_FINAL_RES)
    : undefined;
  const legacyFinalMatches = earlierFinal !== undefined && (raw.T_FINAL_MSEC === Math.trunc(earlierFinal.msec)
    || raw.T_FINAL_MSEC === Math.trunc(x87At(earlierFinal.resTick)));
  const fields = {};
  const mismatches = [];
  const issues = [];
  for (const [tag, expected] of Object.entries(raw)) {
    const known = comparisons.get(tag);
    if (!known) {
      fields[tag] = 'uncompared';
      continue;
    }
    const [code, actual, x87] = known;
    if (actual === expected || (code !== 'duration-ms' && x87 === expected)) {
      fields[tag] = 'matched';
      continue;
    }
    if (code === 'duration-ms' && x87 === expected) {
      fields[tag] = 'alternate';
      issues.push({ code: 'x87-duration-ms', tag, expected, actual, x87 });
      continue;
    }
    if (legacyFinalMatches && (tag === 'T_FINAL_RES' || tag === 'T_FINAL_MSEC')) {
      fields[tag] = 'alternate';
      issues.push({ code: 'legacy-final-timestamp', tag, expected, actual, x87 });
      continue;
    }
    fields[tag] = 'mismatched';
    mismatches.push({ code, tag, expected, actual, x87 });
  }
  return { fields, mismatches, issues };
}
