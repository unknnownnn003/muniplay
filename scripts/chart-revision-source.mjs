const SUPPORTED = new Set(`
  VERSION MUSIC SEQUENCEID DIFFICULT LEVEL CREATOR BPM_DEF MET_DEF RESOLUTION CLK_DEF PROGJUDGE_BPM
  PROGJUDGE_AER TUTORIAL BPM MET STP SFL SFE SLP SLA DCM CLK TAP CHR FLK MNE HLD HXD SLD SXD SLC SXC
  ALD AIR AUR AUL ADW ADL ADR AHD AHX ASD ASC
`.trim().split(/\s+/));
const FOOTER = /^(?:T_(?:REC|NOTE)_(?:TAP|CHR|FLK|MNE|HLD|SLD|AIR|AHD|ALL)|T_NUM_(?:TAP|CHR|FLK|MNE|HLD|SLD|AIR|AHD|AAC)|T_LEN_(?:HLD|SLD|AHD|ALL)|T_JUDGE_(?:TAP|FLK|HLD|SLD|AIR|ALL)|T_(?:FIRST|FINAL)_(?:RES|MSEC)|T_CHRTYPE_(?:UP|DW|CE|BS|LS|RS|LC|RC)|T_PROG_[0-9][05])$/;
const AIR = new Set(['AIR', 'AUL', 'AUR', 'ADL', 'ADR', 'ADW']);
const AHD = new Set(['AHD', 'AHX']);
const CONFIRMED_AIR = new Set(['1.25', '1.30', '1.35']);
const CONFIRMED_AHD = new Set(['1.30', '1.35']);
const GROUND = new Set(['TAP', 'CHR', 'FLK', 'MNE', 'HLD', 'HXD', 'SLD', 'SXD', 'SLC', 'SXC']);
const META = new Set(['VERSION', 'CREATOR', 'RESOLUTION']);

export function readComparisonSource(text, decodeColor) {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const unsupported = [];
  const legacy = [];
  const targets = new Map();
  const tails = new Map();
  let bpm = false;
  let changed = false;
  for (let i = 0; i < rows.length; i++) {
    const columns = rows[i].split('\t');
    const [tag] = columns;
    if (tag === 'BPM') bpm = true;
    if (!SUPPORTED.has(tag) && !FOOTER.test(tag)) unsupported.push(rows[i]);
    if (tag === 'ALD') {
      if (columns[12] && columns[12] !== 'DEF') unsupported.push(`ALD mode\t${columns.join('\t')}`);
      const decoded = decodeColor(columns[11]?.trim(), true);
      if (columns[11] !== undefined && columns[11] !== decoded) {
        columns[11] = decoded;
        rows[i] = columns.join('\t');
        changed = true;
      }
    }
    if (FOOTER.test(tag) || META.has(tag)) continue;
    if (AIR.has(tag) || AHD.has(tag)) {
      const key = JSON.stringify([...columns.slice(0, 5), ...columns.slice(6)]);
      const values = targets.get(key) ?? [];
      values.push(columns[5]?.trim() ?? '');
      targets.set(key, values);
      columns[5] = '';
    } else if (tag === 'FLK') {
      columns.length = Math.min(columns.length, 5);
    } else if (tag === 'CHR' && columns.length === 5) {
      columns.push('UP');
    } else if ((tag === 'SLD' || tag === 'SLC') && columns.length === 7) {
      columns.push(columns[4]);
    }
    legacy.push(JSON.stringify(columns));
    addTail(tails, columns);
  }
  return { text: changed ? rows.join('\n') : text, unsupported, bpm, legacy, targets, tails };
}

/** Collects, in file order, the records that meet at one end position and range: possible parents and what attaches there. */
function addTail(tails, columns) {
  const [tag, bar, tick, lane, width] = columns;
  const attached = AIR.has(tag) || AHD.has(tag);
  if (!attached && !GROUND.has(tag)) return;
  const start = Number(bar) * 384 + Number(tick);
  // Leaning left or right does not change how an AIR is judged, up or down does.
  const kind = AIR.has(tag) ? tag.startsWith('AD') ? 'down' : 'up' : tag;
  const at = [start, Number(lane), Number(width)];
  const put = (key, parent) => {
    const tail = tails.get(key.join()) ?? { rows: [], attached: false };
    // Only what decides who can take whom: defaults and later columns do not matter here.
    tail.rows.push([kind, ...at, AHD.has(tag) ? Number(columns[6]) : 0, parent].join());
    tail.attached ||= !parent;
    tails.set(key.join(), tail);
  };
  if (attached) put(at, false);
  if (AHD.has(tag)) put([start + Number(columns[6]), at[1], at[2]], true);
  else if (tag.startsWith('H')) put([start + Number(columns[5]), at[1], at[2]], true);
  else if (/^S[LX]/.test(tag)) put([start + Number(columns[5]), Number(columns[6]), Number(columns[7] ?? width)], true);
  else if (!attached) put(at, true);
}

/** Early programs give an AIR to the first free parent in the file, whatever type it names. */
function parentOrderChanged(a, b) {
  for (const [key, { rows, attached }] of a.tails) {
    const other = b.tails.get(key);
    if (!attached || !other?.attached) continue;
    const before = rows.filter(row => other.rows.includes(row));
    const after = other.rows.filter(row => rows.includes(row));
    if (!same(before, after)) return true;
  }
  return false;
}

function same(a, b) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export function compareRevisionSources(a, b, beforeVersions, afterVersions) {
  const evidence = {
    unsupportedRecordsChanged: !same(a.unsupported, b.unsupported),
    missingBpmChanged: !(a.bpm && b.bpm) && a.text !== b.text,
  };
  const versions = [...beforeVersions, ...afterVersions];
  if (!beforeVersions.length || !afterVersions.length || !versions.every(v => v.startsWith('1.'))) {
    return { evidence };
  }

  const rewrites = [];
  for (const [key, values] of a.targets) {
    const after = b.targets.get(key);
    if (!after) continue;
    const [tag] = JSON.parse(key);
    for (let i = 0; i < Math.min(values.length, after.length); i++) {
      if (values[i] !== after[i]) { rewrites.push(tag); break; }
    }
  }
  if (parentOrderChanged(a, b)) return { evidence: { ...evidence, legacyParentUnverified: true }, legacyParent: 'unverified' };
  if (!rewrites.length) return { evidence };
  const confirmed = rewrites.every(tag => {
    const builds = AIR.has(tag) ? CONFIRMED_AIR : tag === 'AHD' ? CONFIRMED_AHD : null;
    return builds && versions.every(v => builds.has(v));
  });
  // Identical effective streams reach the same first eligible tail at every legacy attachment.
  if (confirmed && !evidence.unsupportedRecordsChanged && !evidence.missingBpmChanged && same(a.legacy, b.legacy)) {
    return { evidence, legacyParent: 'same-first-eligible-tail' };
  }
  return { evidence: { ...evidence, legacyParentUnverified: true }, legacyParent: 'unverified' };
}
