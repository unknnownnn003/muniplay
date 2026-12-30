#!/usr/bin/env node
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { deflateRawSync } from 'node:zlib';
import { CHART_PACK_VERSION, CHART_SEAL_VERSION, deriveChartKey, encodeChartPack, sealChart } from '@muniplay/core';
import {
  KitError, atomicOutput, entryLines, getMasterKey, loadManifest, lockCharts, manifestName, openArchive, processEntries,
  readJobs, reportFailure, sha256, sourceLoader,
} from './chart-kit/kit-io.mjs';

async function main() {
  const { values } = parseArgs({
    options: {
      db: { type: 'string' },
      entries: { type: 'string' },
      out: { type: 'string' },
      jobs: { type: 'string', default: '2' },
    },
  });
  const { db, entries, out } = values;
  if (!db || !entries || !out) {
    throw new KitError('Usage: node scripts/build-chart-kit.mjs --db <sqlite> --entries <jsonl> --out <dir> [--jobs 1-3]');
  }
  const start = performance.now();
  const jobs = readJobs(values.jobs);
  const masterKey = getMasterKey();
  await mkdir(out, { recursive: true });
  const unlock = await lockCharts(out);
  let archive;
  try {
    archive = openArchive(db);
    const loadChart = sourceLoader(archive);
    const summary = { count: 0, written: 0, reused: 0, totalBytes: 0 };
    const previous = await loadManifest(out, { optional: true });
    async function build(entry) {
      const { id, revision, path, lineNumber } = entry;
      try {
        const chart = loadChart(entry);
        const key = await deriveChartKey(masterKey, id, revision);
        const compressed = deflateRawSync(encodeChartPack(chart), { level: 9 });
        const bytes = await sealChart(compressed, key);
        const digest = sha256(bytes);
        if (previous.has(path) && previous.get(path).sha256 !== digest) {
          throw new KitError('published chart changed under the same revision');
        }
        const existing = await readFile(join(out, path)).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        const reused = existing?.equals(bytes) ?? false;
        if (!reused) await atomicOutput(out, path, handle => handle.writeFile(bytes));
        return {
          reused,
          item: {
            id, revision, path, size: bytes.length, sha256: digest, formatVersion: CHART_PACK_VERSION, sealVersion: CHART_SEAL_VERSION,
          },
        };
      } catch (error) {
        const reason = error instanceof KitError ? error.message : 'could not encode or write pack';
        throw new KitError(`Entries line ${lineNumber}: ${reason}`);
      }
    }
    await atomicOutput(out, manifestName, async handle => {
      await handle.writeFile('[\n');
      for await (const { item, reused } of processEntries(entryLines(entries), jobs, build)) {
        await handle.writeFile(`${summary.count ? ',\n' : ''}  ${JSON.stringify(item)}`);
        summary.count++;
        summary.totalBytes += item.size;
        if (reused) summary.reused++;
        else summary.written++;
      }
      await handle.writeFile('\n]\n');
    });
    console.log(JSON.stringify({
      ...summary,
      averageBytes: summary.count ? summary.totalBytes / summary.count : 0,
      seconds: (performance.now() - start) / 1000,
    }));
  } finally {
    archive?.close();
    await unlock();
  }
}

main().catch(reportFailure);
