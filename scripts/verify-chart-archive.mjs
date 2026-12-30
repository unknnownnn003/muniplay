#!/usr/bin/env node
import { closeSync, openSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, workerData, Worker } from 'node:worker_threads';
import { inflateSync } from 'node:zlib';
import { compareFooter, inspectRecords } from './chart-archive-stats.mjs';

const USAGE = 'Usage: node scripts/verify-chart-archive.mjs --db <sqlite> [--jobs <1-3>] [--out <new-json-file>]';
const INPUT_FAILURES = new Set(['unknown-record', 'invalid-field', 'extra-field', 'duplicate-footer']);

function runAutoplay(chart, SimulationEngine, msPerFrame) {
  const engine = new SimulationEngine(chart, { mode: 'autoplay' });
  const start = Math.min(-60, Math.floor(chart.firstMsec / msPerFrame) - 60);
  const lastTick = chart.judgeTicks.at(-1)?.msec ?? 0;
  const end = Math.ceil(Math.max(chart.finalMsec, lastTick, 0) / msPerFrame) + 45;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new Error('Invalid chart frame range');

  let events = 0;
  for (let frame = start; frame <= end; frame++) {
    events += engine.step(frame).judgeEvents.length;
  }
  return { events, scored: engine.getSnapshot().judgedCount };
}

async function startWorker() {
  const { MS_PER_FRAME, parseC2s, SimulationEngine, resTickToMsec } = await import('../packages/core/dist/index.js');
  const { splitC2sRecord } = await import('../packages/core/dist/parsers/c2s-fields.js');
  const db = new DatabaseSync(workerData.db, { readOnly: true });
  const blob = db.prepare('SELECT size, z FROM blob WHERE sha = ?');
  const decoder = new TextDecoder('utf-8', { fatal: true });

  function inspect(source) {
    const result = { ...source, failed: false, issues: [], mismatches: [] };
    let stage = 'blob';
    try {
      const data = blob.get(source.sha);
      if (!data) throw new Error('Missing blob');
      const bytes = inflateSync(data.z);
      if (bytes.length !== data.size) throw new Error('Blob size differs from archive metadata');
      stage = 'encoding';
      const text = decoder.decode(bytes);
      result.encoding = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
        ? 'utf8-bom'
        : bytes.some(byte => byte >= 0x80) ? 'utf8' : 'ascii';

      stage = 'records';
      const scan = inspectRecords(text, splitC2sRecord);
      result.issues = scan.issues;
      result.editorVersion = scan.editorVersion;
      if (scan.recordCount === 0) {
        result.issues.push({ code: 'empty-chart' });
        result.failed = true;
        return result;
      }
      if (scan.issues.some(issue => INPUT_FAILURES.has(issue.code))) {
        result.failed = true;
        return result;
      }

      stage = 'parse';
      const chart = parseC2s(text, { computeX87Footer: true });
      result.parsed = true;
      if (scan.noteRows === 0) result.issues.push({ code: 'no-note-records' });
      else if (chart.notes.length === 0) result.issues.push({ code: 'no-parsed-notes' });
      if (!chart.c2sFooter) result.issues.push({ code: 'no-footer' });
      else {
        stage = 'footer';
        const footer = compareFooter(chart, scan, source.versions, resTickToMsec);
        result.footerFields = footer.fields;
        result.mismatches = footer.mismatches;
        result.issues.push(...footer.issues);
      }

      const total = chart.c2sFooter?.tJudgeAll;
      if (total === undefined) result.issues.push({ code: 'missing-judge-total' });
      if (chart.judgeTicks.length === 0) {
        result.issues.push({ code: 'no-simulatable-notes' });
        result.unverified = true;
        return result;
      }
      stage = 'autoplay';
      const { events, scored } = runAutoplay(chart, SimulationEngine, MS_PER_FRAME);
      result.autoplayJudgeCount = scored;
      if (events !== chart.judgeTicks.length) {
        result.failed = true;
        result.issues.push({ code: 'autoplay-incomplete', expected: chart.judgeTicks.length, actual: events });
        return result;
      }
      result.autoplayed = true;
      if (total === undefined) result.unverified = true;
      else if (scored !== total) {
        result.failed = true;
        result.issues.push({ code: 'autoplay-judge-total', expected: total, actual: scored });
      }
    } catch (error) {
      result.failed = true;
      result.issues.push({ code: `${stage}-error`, message: error.message });
    }
    return result;
  }

  parentPort.on('message', batch => parentPort.postMessage(batch.map(inspect)));
}

function* chartSources(db) {
  const refs = db.prepare(`
    SELECT sha, ver, COUNT(*) AS files
    FROM file
    WHERE lower(path) LIKE '%.c2s'
    GROUP BY sha, ver
    ORDER BY sha, ver
  `).iterate();
  let chart;
  for (const { sha, ver, files } of refs) {
    if (chart?.sha !== sha) {
      if (chart) yield chart;
      chart = { sha, versions: [] };
    }
    chart.versions.push({ ver, files });
  }
  if (chart) yield chart;
}

function counters() {
  return { total: 0, success: 0, failure: 0, unverified: 0, parsed: 0, autoplayed: 0, withWarnings: 0, withFooter: 0 };
}

function count(counters, result, warnings, amount = 1) {
  counters.total += amount;
  counters[result.failed ? 'failure' : result.unverified ? 'unverified' : 'success'] += amount;
  if (result.parsed) counters.parsed += amount;
  if (result.autoplayed) counters.autoplayed += amount;
  if (result.footerFields) counters.withFooter += amount;
  if (warnings) counters.withWarnings += amount;
}

function tallyResult(summary, result) {
  const warnings = !result.failed && !result.unverified && (result.issues.length > 0 || result.mismatches.length > 0);
  count(summary.unique, result, warnings);
  for (const { ver, files } of result.versions) {
    const version = summary.byVersion[ver] ??= { unique: counters(), files: counters() };
    count(version.unique, result, warnings);
    count(version.files, result, warnings, files);
    count(summary.files, result, warnings, files);
  }
  if (result.encoding) summary.encodings[result.encoding] = (summary.encodings[result.encoding] ?? 0) + 1;
  for (const [tag, status] of Object.entries(result.footerFields ?? {})) {
    const field = summary.footerFields[tag] ??= { matched: 0, mismatched: 0, alternate: 0, uncompared: 0 };
    field[status]++;
  }
  const seen = new Set();
  for (const { code } of [...result.issues, ...result.mismatches]) {
    const reason = summary.reasons[code] ??= { charts: 0, occurrences: 0 };
    if (!seen.has(code)) reason.charts++;
    reason.occurrences++;
    seen.add(code);
  }
}

function takeBatch(sources) {
  const batch = [];
  for (let i = 0; i < 16; i++) {
    const next = sources.next();
    if (next.done) break;
    batch.push(next.value);
  }
  return batch;
}

async function runWorker(db, sources, consume) {
  let batch = takeBatch(sources);
  if (batch.length === 0) return;
  const worker = new Worker(new URL(import.meta.url), { workerData: { db } });
  try {
    await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`Archive worker exited with code ${code}`)));
      worker.on('message', results => {
        try {
          for (const result of results) consume(result);
          batch = takeBatch(sources);
          if (batch.length > 0) worker.postMessage(batch);
          else resolve();
        } catch (error) {
          reject(error);
        }
      });
      worker.postMessage(batch);
    });
  } finally {
    await worker.terminate();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      jobs: { type: 'string', default: '2' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  if (!values.db || !/^[1-3]$/.test(values.jobs)) throw new Error(USAGE);

  const db = new DatabaseSync(values.db, { readOnly: true });
  const sources = chartSources(db);
  const summary = {
    unique: counters(),
    files: counters(),
    byVersion: Object.create(null),
    encodings: {},
    reasons: {},
    footerFields: {},
  };
  let fd;
  try {
    fd = values.out ? openSync(values.out, 'wx') : 1;
    writeFileSync(fd, '{"details":[\n');
    let first = true;
    const consume = result => {
      tallyResult(summary, result);
      if (!result.failed && !result.issues.length && !result.mismatches.length) return;
      const { sha, versions, failed, unverified, parsed, autoplayed, autoplayJudgeCount, encoding, editorVersion, issues, mismatches } = result;
      const detail = { sha, versions, failed, unverified, parsed, autoplayed, autoplayJudgeCount, encoding, editorVersion, issues, mismatches };
      writeFileSync(fd, (first ? '' : ',\n') + JSON.stringify(detail));
      first = false;
    };
    const results = await Promise.allSettled(
      Array.from({ length: Number(values.jobs) }, () => runWorker(values.db, sources, consume)),
    );
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    summary.byVersion = Object.fromEntries(Object.entries(summary.byVersion).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(fd, '\n],"summary":' + JSON.stringify(summary, null, 2) + '}\n');
    if (values.out) {
      const { total, success, failure, unverified, withWarnings } = summary.unique;
      console.log(`${total} unique charts, ${success} passed, ${failure} failed, ${unverified} unverified, ${withWarnings} passed with warnings`);
    }
    if (summary.unique.success !== summary.unique.total || !summary.unique.total) process.exitCode = 1;
  } finally {
    sources.return();
    db.close();
    if (fd !== undefined && values.out) closeSync(fd);
  }
}

if (isMainThread) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else {
  await startWorker();
}
