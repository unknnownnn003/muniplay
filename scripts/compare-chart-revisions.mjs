#!/usr/bin/env node

import { once } from 'node:events';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { compareRevisionSources, readComparisonSource } from './chart-revision-source.mjs';

/**
 * With --pairs, read {before_sha, after_sha, music_id, difficulty} in input order.
 * Otherwise difficulty is the original filename slot (including legacy WE slot 04).
 * Pair-mode difficulty is passed through as supplied by the index.
 * The fingerprint fields are the canonical notation's total fingerprint.
 */
const { values: args } = parseArgs({ options: {
  db: { type: 'string' }, out: { type: 'string' }, limit: { type: 'string' }, core: { type: 'string' },
  pairs: { type: 'string' },
} });
const limit = args.limit === undefined ? Infinity : Number(args.limit);
if (!args.db || !args.out || args.limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
  throw new Error('Usage: node scripts/compare-chart-revisions.mjs --db archive.sqlite --out revisions.jsonl [--pairs pairs.jsonl] [--limit N] [--core path/to/core/dist/index.js]');
}

const coreUrl = args.core ? pathToFileURL(resolve(args.core)) : new URL('../packages/core/dist/index.js', import.meta.url);
const { classifyChartDiff, decodeChartAirColor, diffCharts, fingerprintChartNotation, normalizeChartNotation, parseC2s } =
  await import(coreUrl.href);

const outputInfo = await stat(args.out).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
for (const input of [args.db, args.pairs].filter(Boolean)) {
  const info = await stat(input);
  if (info.dev === outputInfo?.dev && info.ino === outputInfo.ino) {
    throw new Error('Output resolves to an input file');
  }
}

const db = new DatabaseSync(args.db, { readOnly: true });
const blob = db.prepare('SELECT z FROM blob WHERE sha = ?');
const slots = new Set();
const versionsBySha = new Map();
if (args.pairs) {
  for (const { sha, ver } of db.prepare("SELECT DISTINCT sha, ver FROM file WHERE lower(path) LIKE '%.c2s'").iterate()) {
    const versions = versionsBySha.get(sha) ?? [];
    versions.push(ver);
    versionsBySha.set(sha, versions);
  }
}
const parsedShas = new Set();
const skippedShas = new Set();
const distinctShas = new Set();
const comboMismatchShas = new Set();
const fingerprints = new Map();
let unidentifiedFiles = 0;
let ambiguousPackages = 0;

function numeric(a, b) {
  return a.localeCompare(b, 'en', { numeric: true });
}

function packageOrder(a, b) {
  if (a === b) return 0;
  if (a === 'base' || b === 'base') return a === 'base' ? -1 : 1;
  const date = (s) => s.match(/(?:^|\D)((?:19|20)\d{6})(?:\D|$)/)?.[1];
  const x = date(a);
  const y = date(b);
  return (x && y ? numeric(x, y) : 0) || numeric(a, b);
}

function load(file, difficulty) {
  if (file.alternatives) return { skip: 'ambiguous-package' };
  let text;
  try {
    const data = blob.get(file.sha);
    if (!data) return { skip: 'missing-blob' };
    text = inflateSync(data.z).toString('utf8').replace(/^\uFEFF/, '');
  } catch {
    return { skip: 'invalid-blob' };
  }
  const source = readComparisonSource(text, decodeChartAirColor);
  const unattachedAir = [];
  let chart;
  try {
    chart = parseC2s(source.text, { difficulty, onUnattachedAir: row => unattachedAir.push(row.join('\t')) });
  } catch {
    return { skip: 'parse-error' };
  }
  if (!chart.notes.every(n => Number.isFinite(n.msec) && Number.isFinite(n.endMsec))) {
    return { skip: 'unparsed-notation' };
  }
  const total = chart.c2sFooter?.tJudgeAll;
  return { chart, source, unattachedAir, comboDelta: total === undefined ? null : chart.judgeCounts.all - total };
}

function loadTracked(file, difficulty) {
  distinctShas.add(file.sha);
  const result = load(file, difficulty);
  (result.skip ? skippedShas : parsedShas).add(file.sha);
  if (result.comboDelta) comboMismatchShas.add(file.sha);
  return result;
}

function* archivePairs() {
  const groups = new Map();
  for (const file of db.prepare("SELECT ver, pkg, path, sha FROM file WHERE lower(path) LIKE '%.c2s'").iterate()) {
    const match = /(?:^|[\\/])(\d+)_(\d+)\.c2s$/i.exec(file.path);
    if (!match) { unidentifiedFiles++; continue; }
    const musicId = Number(match[1]);
    const difficulty = Number(match[2]);
    if (!Number.isSafeInteger(musicId) || difficulty > 5) { unidentifiedFiles++; continue; }
    const key = `${musicId}/${difficulty}`;
    const group = groups.get(key) ?? { musicId, difficulty, files: [] };
    group.files.push(file);
    groups.set(key, group);
  }
  for (const [key, { musicId, difficulty, files }] of [...groups].sort(([, a], [, b]) =>
    a.musicId - b.musicId || a.difficulty - b.difficulty)) {
    slots.add(key);
    files.sort((a, b) => numeric(a.ver, b.ver) || packageOrder(a.pkg, b.pkg) || numeric(a.path, b.path));
    let before;
    let previous;
    for (let i = 0; i < files.length;) {
      const first = files[i];
      const hashes = new Set();
      do hashes.add(files[i++].sha);
      while (files[i]?.ver === first.ver && files[i]?.pkg === first.pkg);
      for (const sha of hashes) distinctShas.add(sha);
      const after = hashes.size > 1 ? { ...first, alternatives: [...hashes] } : first;
      if (after.alternatives) ambiguousPackages++;
      if (before?.sha === after.sha && !before.alternatives && !after.alternatives) {
        before = after;
        continue;
      }
      const current = loadTracked(after, difficulty);
      if (before) yield { musicId, difficulty, before, after, previous, current };
      before = after;
      previous = current;
    }
  }
}

async function* requestedPairs(path) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let lineNumber = 0;
  try {
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      let pair;
      try {
        pair = JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON in --pairs line ${lineNumber}`);
      }
      const { before_sha, after_sha, music_id: musicId, difficulty } = pair ?? {};
      const isSha = sha => typeof sha === 'string' && /^[0-9a-f]{64}$/i.test(sha);
      if (!isSha(before_sha) || !isSha(after_sha) || !Number.isSafeInteger(musicId) || musicId < 0 ||
          !Number.isInteger(difficulty) || difficulty < 0 || difficulty > 5) {
        throw new Error(`Invalid chart pairing in --pairs line ${lineNumber}`);
      }
      slots.add(`${musicId}/${difficulty}`);
      const before = { sha: before_sha.toLowerCase() };
      const after = { sha: after_sha.toLowerCase() };
      const previous = loadTracked(before, difficulty);
      const current = before.sha === after.sha ? previous : loadTracked(after, difficulty);
      yield { musicId, difficulty, before, after, previous, current };
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

function totalFingerprint(file, result) {
  if (!result.chart) return null;
  if (!fingerprints.has(file.sha)) {
    fingerprints.set(file.sha, fingerprintChartNotation(normalizeChartNotation(result.chart)).total);
  }
  return fingerprints.get(file.sha);
}

function compare({ musicId, difficulty, before, after, previous, current }) {
  const source = {
    music_id: musicId, difficulty, before_sha: before.sha, after_sha: after.sha,
    before_fingerprint: totalFingerprint(before, previous), after_fingerprint: totalFingerprint(after, current),
    musicId, before, after,
  };
  if (previous.skip || current.skip) {
    const explain = ({ skip, commands }) => skip ? { reason: skip, commands } : null;
    return { ...source, category: 'skipped', impact: 'skipped',
      summary: { counts: {}, reasons: [...new Set([previous.skip, current.skip].filter(Boolean))] },
      beforeIssue: explain(previous), afterIssue: explain(current) };
  }
  const versions = file => file.ver ? [file.ver] : versionsBySha.get(file.sha) ?? [];
  const { evidence, legacyParent } = compareRevisionSources(previous.source, current.source, versions(before), versions(after));
  const unattachedAirRecordsChanged = previous.unattachedAir.length !== current.unattachedAir.length ||
    previous.unattachedAir.some((row, i) => row !== current.unattachedAir[i]);
  const legacyKeepComparison = versions(before).includes('1.06') && versions(after).includes('1.10');
  const equivalent = legacyParent === 'same-first-eligible-tail' && !unattachedAirRecordsChanged;
  const afterChart = equivalent ? previous.chart : current.chart;
  const diff = diffCharts(previous.chart, afterChart);
  const { impact: category, reasons } = classifyChartDiff(previous.chart, afterChart, { ...evidence, diff, unattachedAirRecordsChanged, legacyKeepComparison });
  return { ...source,
    category, impact: category, reasons, summary: { counts: diff.summary, reasons },
    legacyParent, footerComboDelta: [previous.comboDelta, current.comboDelta], diff };
}

const counts = { none: 0, visual: 0, gameplay: 0, skipped: 0 };
const versions = Object.create(null);
let output;
try {
  await mkdir(dirname(args.out), { recursive: true });
  output = createWriteStream(args.out);
  await once(output, 'open');
  let compared = 0;
  for await (const pair of args.pairs ? requestedPairs(args.pairs) : archivePairs()) {
    const row = compare(pair);
    counts[row.category]++;
    if (pair.after.ver) {
      const byVersion = versions[pair.after.ver] ??= { none: 0, visual: 0, gameplay: 0, skipped: 0 };
      byVersion[row.category]++;
    }
    if (!output.write(JSON.stringify(row) + '\n')) await once(output, 'drain');
    if (++compared >= limit) break;
  }
  output.end();
  await once(output, 'finish');
  console.log(JSON.stringify({
    counts, versions, chartSlots: slots.size, distinctShasVisited: distinctShas.size, parsedShas: parsedShas.size,
    skippedShas: skippedShas.size, unidentifiedFiles, ambiguousPackages, comboMismatches: comboMismatchShas.size,
  }));
} finally {
  output?.destroy();
  db.close();
}
