#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { opendir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { CHART_PACK_VERSION, CHART_SEAL_VERSION, deriveChartKey, openChart } from '@muniplay/core';
import {
  KitError, entryLines, getMasterKey, loadManifest, openArchive, processEntries,
  readJobs, reportFailure, sha256, sourceLoader,
} from './chart-kit/kit-io.mjs';
import { compareAutoplay, compareDisplay } from './chart-kit/verify-parity.mjs';

function leakPatterns(key) {
  return [
    key,
    ...[
      'RESOLUTION', 'BPM_DEF', '\tTAP\t', '\nTAP\t', 'PROGJUDGE_BPM', 'T_JUDGE_ALL',
      key.toString('hex'), key.toString('hex').toUpperCase(), key.toString('base64'),
      key.toString('base64').replace(/=+$/, ''), key.toString('base64url'),
      process.env.MUNIPLAY_CHART_MASTER_KEY,
    ].map(value => Buffer.from(value)),
  ];
}

function containsLeak(bytes, patterns) {
  return patterns.some(pattern => bytes.includes(pattern));
}

async function scanDirectory(root, patterns) {
  const overlap = Math.max(...patterns.map(pattern => pattern.length)) - 1;
  const scan = { scannedFiles: 0, sealedFiles: 0, filesWithLeaks: 0, unexpectedEntries: 0 };
  async function walk(dir) {
    for await (const entry of await opendir(dir)) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        scan.scannedFiles++;
        if (entry.name.endsWith('.mck')) scan.sealedFiles++;
        let tail = Buffer.alloc(0);
        let found = /\.c2s$/i.test(entry.name);
        if (!found) {
          for await (const chunk of createReadStream(path)) {
            const bytes = Buffer.concat([tail, chunk]);
            if (containsLeak(bytes, patterns)) {
              found = true;
              break;
            }
            tail = bytes.subarray(-overlap);
          }
        }
        if (found) scan.filesWithLeaks++;
      } else {
        scan.unexpectedEntries++;
      }
    }
  }
  await walk(root);
  return scan;
}

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      entries: { type: 'string' },
      out: { type: 'string' },
      jobs: { type: 'string', default: '2' },
      'overview-module': { type: 'string' },
    },
  });
  const { db, entries, out } = values;
  if (!db || !entries || !out) {
    throw new KitError('Usage: node scripts/verify-chart-kit.mjs --db <sqlite> --entries <jsonl> --out <dir> [--jobs 1-3] [--overview-module <file>]');
  }
  const start = performance.now();
  const jobs = readJobs(values.jobs);
  const masterKey = getMasterKey();
  const patterns = leakPatterns(masterKey);
  const manifest = await loadManifest(out);
  const module = values['overview-module']
    ? pathToFileURL(resolve(values['overview-module']))
    : new URL('./chart-kit/overview.mjs', import.meta.url);
  const { getOverviewMarks } = await import(module.href);
  if (typeof getOverviewMarks !== 'function') throw new KitError('Overview module must export getOverviewMarks(chart)');
  const summary = {
    count: 0, totalBytes: 0, displayBytes: 0, autoplayEvents: 0, differentCharts: 0,
    manifestDifferences: 0, chartDifferences: 0, autoplayDifferences: 0, overviewDifferences: 0,
    sealedLeaks: 0, unreadableCharts: 0,
  };
  const archive = openArchive(db);
  try {
    const loadChart = sourceLoader(archive);
    async function verify(entry) {
      const { path, id, revision } = entry;
      const item = manifest.get(path);
      manifest.delete(path);
      if (!item || item.id !== id || item.revision !== revision || item.formatVersion !== CHART_PACK_VERSION
        || item.sealVersion !== CHART_SEAL_VERSION) {
        return { manifestDifferences: 1 };
      }
      const stats = {};
      try {
        const bytes = await readFile(join(out, path));
        stats.totalBytes = bytes.length;
        stats.sealedLeaks = Number(containsLeak(bytes, patterns));
        if (item.size !== bytes.length || item.sha256 !== sha256(bytes)) stats.manifestDifferences = 1;
        const key = await deriveChartKey(masterKey, id, revision);
        const decoded = await openChart(bytes, key);
        const raw = loadChart(entry);
        const display = compareDisplay(raw, decoded);
        stats.chartDifferences = Number(!display.equal);
        stats.displayBytes = display.bytes;
        const autoplay = compareAutoplay(raw, decoded);
        stats.autoplayDifferences = Number(!autoplay.equal);
        stats.autoplayEvents = autoplay.events;
        const [rawMarks, decodedMarks] = await Promise.all([getOverviewMarks(raw), getOverviewMarks(decoded)]);
        stats.overviewDifferences = Number(!isDeepStrictEqual(rawMarks, decodedMarks));
      } catch {
        stats.unreadableCharts = 1;
      }
      return stats;
    }
    for await (const stats of processEntries(entryLines(entries), jobs, verify)) {
      summary.count++;
      for (const [key, count] of Object.entries(stats)) summary[key] += count;
      if (stats.manifestDifferences || stats.chartDifferences || stats.autoplayDifferences
        || stats.overviewDifferences || stats.sealedLeaks || stats.unreadableCharts) {
        summary.differentCharts++;
      }
    }
  } finally {
    archive.close();
  }

  const scan = await scanDirectory(out, patterns);
  // Left behind by a build that failed, or by an older set of charts.
  const unlistedFiles = scan.sealedFiles - summary.count;
  console.log(JSON.stringify({
    ...summary,
    unlistedManifestEntries: manifest.size,
    unlistedFiles,
    ...scan,
    averageBytes: summary.count ? summary.totalBytes / summary.count : 0,
    seconds: (performance.now() - start) / 1000,
  }));
  if (summary.differentCharts || manifest.size || unlistedFiles || scan.filesWithLeaks || scan.unexpectedEntries) process.exitCode = 1;
}

main().catch(reportFailure);
