#!/usr/bin/env node
/**
 * Read-only multi-threaded corpus verifier for CHUNITHM official `.c2s` charts.
 * Strictly READ-ONLY: never creates, modifies, or deletes files in any HDD path.
 * Never logs copyrighted song title lists.
 *
 * Usage:
 *   node scripts/verify-hdd-corpus.mjs --hdd-path "<path1>" [--hdd-path "<path2>"]
 *   MUNIPLAY_HDD_PATH="<path1>;<path2>" node scripts/verify-hdd-corpus.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const coreEntryUrl = pathToFileURL(
  path.resolve(__dirname, '../packages/core/dist/parsers/c2s.js'),
).href;

if (!isMainThread) {
  const { parseC2s } = await import(coreEntryUrl);
  const files = workerData.files;

  let total = 0;
  let crashes = 0;
  let footerPresent = 0;
  let exactJudgeMatches = 0;
  let exactMsecMatches = 0;
  let exactMsecSseMatches = 0;
  let exactMsecX87Matches = 0;
  let exactResMatches = 0;

  const judgeMismatches = [];
  const msecMismatches = [];
  const resMismatches = [];
  const crashList = [];

  for (let i = 0; i < files.length; i++) {
    const filePath = files[i];
    const baseName = path.basename(filePath);
    total++;
    try {
      const text = fs.readFileSync(filePath, 'utf8');
      const chart = parseC2s(text, { computeX87Footer: true });
      const footer = chart.c2sFooter;
      if (!footer) continue;
      footerPresent++;

      const c = chart.judgeCounts;
      const tapOk = footer.tJudgeTap === undefined || c.tap === footer.tJudgeTap;
      const hldOk = footer.tJudgeHld === undefined || c.hld === footer.tJudgeHld;
      const sldOk = footer.tJudgeSld === undefined || c.sld === footer.tJudgeSld;
      const airOk = footer.tJudgeAir === undefined || c.air === footer.tJudgeAir;
      const flkOk = footer.tJudgeFlk === undefined || c.flk === footer.tJudgeFlk;
      const allOk = footer.tJudgeAll === undefined || c.all === footer.tJudgeAll;

      if (tapOk && hldOk && sldOk && airOk && flkOk && allOk) {
        exactJudgeMatches++;
      } else if (judgeMismatches.length < 30) {
        judgeMismatches.push({
          file: baseName,
          got: { tap: c.tap, hld: c.hld, sld: c.sld, air: c.air, flk: c.flk, all: c.all },
          exp: {
            tap: footer.tJudgeTap,
            hld: footer.tJudgeHld,
            sld: footer.tJudgeSld,
            air: footer.tJudgeAir,
            flk: footer.tJudgeFlk,
            all: footer.tJudgeAll,
          },
        });
      }

      const firstResOk = footer.tFirstRes === undefined || chart.firstRes === footer.tFirstRes;
      const finalResOk = footer.tFinalRes === undefined || chart.finalRes === footer.tFinalRes;
      if (firstResOk && finalResOk) {
        exactResMatches++;
      } else if (resMismatches.length < 20) {
        resMismatches.push({
          file: baseName,
          got: { firstRes: chart.firstRes, finalRes: chart.finalRes },
          exp: { firstRes: footer.tFirstRes, finalRes: footer.tFinalRes },
        });
      }

      const firstSseOk = footer.tFirstMsec === undefined || chart.firstMsec === footer.tFirstMsec;
      const finalSseOk = footer.tFinalMsec === undefined || chart.finalMsec === footer.tFinalMsec;
      const firstX87Ok =
        footer.tFirstMsec === undefined || chart.firstMsecX87 === footer.tFirstMsec;
      const finalX87Ok =
        footer.tFinalMsec === undefined || chart.finalMsecX87 === footer.tFinalMsec;

      if (firstSseOk && finalSseOk) exactMsecSseMatches++;
      if (firstX87Ok && finalX87Ok) exactMsecX87Matches++;
      if ((firstSseOk && finalSseOk) || (firstX87Ok && finalX87Ok)) {
        exactMsecMatches++;
      } else if (msecMismatches.length < 20) {
        msecMismatches.push({
          file: baseName,
          gotSse: { first: chart.firstMsec, final: chart.finalMsec },
          gotX87: { first: chart.firstMsecX87, final: chart.finalMsecX87 },
          exp: { first: footer.tFirstMsec, final: footer.tFinalMsec },
        });
      }
    } catch (err) {
      crashes++;
      if (crashList.length < 20) {
        crashList.push({ file: baseName, error: String(err?.message ?? err) });
      }
    }
  }

  parentPort.postMessage({
    total,
    crashes,
    footerPresent,
    exactJudgeMatches,
    exactMsecMatches,
    exactMsecSseMatches,
    exactMsecX87Matches,
    exactResMatches,
    judgeMismatches,
    msecMismatches,
    resMismatches,
    crashList,
  });
  process.exit(0);
}

function collectC2sFiles(rootDir, out) {
  if (!fs.existsSync(rootDir)) return;
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        stack.push(full);
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.c2s')) {
        out.push(full);
      }
    }
  }
}

function parseCliArgs(argv) {
  const roots = [];
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--hdd-path' && i + 1 < argv.length) {
      roots.push(argv[++i]);
    } else if (arg.startsWith('--hdd-path=')) {
      roots.push(arg.slice('--hdd-path='.length));
    }
  }
  if (roots.length === 0 && process.env.MUNIPLAY_HDD_PATH) {
    for (const part of process.env.MUNIPLAY_HDD_PATH.split(';')) {
      const trimmed = part.trim();
      if (trimmed) roots.push(trimmed);
    }
  }
  return roots;
}

async function main() {
  const roots = parseCliArgs(process.argv);
  if (roots.length === 0) {
    console.error(
      'Usage: node scripts/verify-hdd-corpus.mjs --hdd-path "<dir1>" [--hdd-path "<dir2>"]',
    );
    process.exit(1);
  }

  const t0 = performance.now();
  const files = [];
  for (const r of roots) {
    collectC2sFiles(r, files);
  }
  files.sort();

  const numWorkers = Math.max(1, Math.min(os.cpus().length, 16, files.length));
  const chunkSize = Math.ceil(files.length / numWorkers);
  const promises = [];

  for (let w = 0; w < numWorkers; w++) {
    const slice = files.slice(w * chunkSize, (w + 1) * chunkSize);
    if (slice.length === 0) continue;
    promises.push(
      new Promise((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: { files: slice } });
        worker.on('message', resolve);
        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
        });
      }),
    );
  }

  const results = await Promise.all(promises);
  const elapsedMs = performance.now() - t0;

  const agg = {
    total: 0,
    crashes: 0,
    footerPresent: 0,
    exactJudgeMatches: 0,
    exactMsecMatches: 0,
    exactMsecSseMatches: 0,
    exactMsecX87Matches: 0,
    exactResMatches: 0,
    judgeMismatches: [],
    msecMismatches: [],
    resMismatches: [],
    crashList: [],
  };

  for (const r of results) {
    agg.total += r.total;
    agg.crashes += r.crashes;
    agg.footerPresent += r.footerPresent;
    agg.exactJudgeMatches += r.exactJudgeMatches;
    agg.exactMsecMatches += r.exactMsecMatches;
    agg.exactMsecSseMatches += r.exactMsecSseMatches;
    agg.exactMsecX87Matches += r.exactMsecX87Matches;
    agg.exactResMatches += r.exactResMatches;
    agg.judgeMismatches.push(...r.judgeMismatches);
    agg.msecMismatches.push(...r.msecMismatches);
    agg.resMismatches.push(...r.resMismatches);
    agg.crashList.push(...r.crashList);
  }

  console.log(`=== MuniPlay HDD Corpus Verification (${elapsedMs.toFixed(0)} ms, ${numWorkers} workers) ===`);
  console.log(`Total .c2s charts : ${agg.total}`);
  console.log(`Crashes           : ${agg.crashes}`);
  console.log(`Footer present    : ${agg.footerPresent}`);
  console.log(`Exact Judge Match : ${agg.exactJudgeMatches} / ${agg.footerPresent}`);
  console.log(`Exact Res Match   : ${agg.exactResMatches} / ${agg.footerPresent}`);
  console.log(
    `Exact Msec Match  : ${agg.exactMsecMatches} / ${agg.footerPresent} (SSE2: ${agg.exactMsecSseMatches}, x87: ${agg.exactMsecX87Matches})`,
  );

  if (agg.crashList.length > 0) {
    console.log('\n--- Crashes (sample) ---');
    for (const c of agg.crashList.slice(0, 10)) console.log(JSON.stringify(c));
  }
  if (agg.judgeMismatches.length > 0) {
    console.log(`\n--- Judge Mismatches (${agg.footerPresent - agg.exactJudgeMatches} total, showing up to 20) ---`);
    for (const m of agg.judgeMismatches.slice(0, 20)) console.log(JSON.stringify(m));
  }
  if (agg.resMismatches.length > 0) {
    console.log(`\n--- Res Mismatches (${agg.footerPresent - agg.exactResMatches} total, showing up to 20) ---`);
    for (const m of agg.resMismatches.slice(0, 20)) console.log(JSON.stringify(m));
  }
  if (agg.msecMismatches.length > 0) {
    console.log(`\n--- Msec Mismatches (${agg.footerPresent - agg.exactMsecMatches} total, showing up to 20) ---`);
    for (const m of agg.msecMismatches.slice(0, 20)) console.log(JSON.stringify(m));
  }

  if (agg.crashes > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
