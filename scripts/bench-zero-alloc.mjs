/**
 * Zero-Allocation & Steady-State Latency Benchmark on Demo 3 (Hyperion 120, T_JUDGE_ALL = 3000).
 *
 * Usage:
 *   node --expose-gc E:/projects/chuni-player/scripts/bench-zero-alloc.mjs
 *
 * Runs 300 warmup frames + 10,000 steady-state simulation & kinematics frames,
 * measuring p50/p95/p99 latency (< 0.50 ms p99 target) and steady-state heap delta.
 * Exits 0 on pass or 1 on regression.
 */

import { performance } from 'node:perf_hooks';
import {
  MS_PER_FRAME,
  SimulationEngine,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  parseC2s,
  resolveSpeedValue,
} from '../packages/core/dist/index.js';
import { HYPERION_120_C2S } from '../apps/studio/src/demos/hyperion-120-c2s.ts';

const WARMUP_FRAMES = 300;
const MEASURE_FRAMES = 10_000;
const P99_TARGET_MS = 0.5;
const HEAP_DELTA_MAX_BYTES = 1024 * 1024; // 1 MiB ceiling across 10,000 frames

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[idx];
}

const parseStart = performance.now();
const chart = parseC2s(HYPERION_120_C2S);
const parseMs = performance.now() - parseStart;

if (chart.judgeCounts.all !== 3000) {
  console.error(
    `[bench-zero-alloc] FAIL: Expected Hyperion 120 judgeCounts.all === 3000, got ${chart.judgeCounts.all}`,
  );
  process.exit(1);
}

const engine = new SimulationEngine(chart, { mode: 'autoplay' });
const speedValue = resolveSpeedValue(9.0);
const notes = chart.notes;
const noteCount = notes.length;
const totalSongFrames = Math.ceil(chart.finalMsec / MS_PER_FRAME) + 10;

// Pre-allocated latency ring buffer (zero heap allocations during measurement!)
const latenciesMs = new Float64Array(MEASURE_FRAMES);

let frameCursor = 0;
let zChecksum = 0;

function runOneFrame() {
  if (frameCursor >= totalSongFrames) {
    engine.reset();
    frameCursor = 0;
  }
  const curFrame = frameCursor++;
  const curMs = curFrame * MS_PER_FRAME;

  engine.step(curFrame);

  let zSum = 0;
  for (let i = 0; i < noteCount; i++) {
    const n = notes[i];
    const df = getEffectiveDeltaFrame(chart, n.timelineId, curMs, n.msec, false);
    const dcm = getDcmMultiplier(chart, curFrame, df, true, true);
    zSum += calcPosZ(df, speedValue, dcm);
  }
  zChecksum += zSum * 1e-12;
}

// 1. Warmup phase (JIT Tier-Up + IC Stabilization)
for (let i = 0; i < WARMUP_FRAMES; i++) {
  runOneFrame();
}

// Reset & collect baseline GC snapshot
engine.reset();
frameCursor = 0;
const gcAvailable = typeof globalThis.gc === 'function';
if (gcAvailable) {
  globalThis.gc();
  globalThis.gc();
}
const heapBefore = process.memoryUsage().heapUsed;

// 2. Steady-State Measurement Phase (10,000 frames)
const totalStart = performance.now();
for (let i = 0; i < MEASURE_FRAMES; i++) {
  const t0 = performance.now();
  runOneFrame();
  latenciesMs[i] = performance.now() - t0;
}
const totalElapsedMs = performance.now() - totalStart;

const heapAfterRaw = process.memoryUsage().heapUsed;
if (gcAvailable) {
  globalThis.gc();
  globalThis.gc();
}
const heapAfterGc = process.memoryUsage().heapUsed;

// Compute percentiles
latenciesMs.sort();
const p50Ms = percentile(latenciesMs, 0.5);
const p95Ms = percentile(latenciesMs, 0.95);
const p99Ms = percentile(latenciesMs, 0.99);
const maxMs = latenciesMs[MEASURE_FRAMES - 1];
const meanMs = totalElapsedMs / MEASURE_FRAMES;

const retainedDeltaBytes = Math.max(0, heapAfterGc - heapBefore);
const rawDeltaBytes = heapAfterRaw - heapBefore;

const passLatency = p99Ms < P99_TARGET_MS;
const passHeap = retainedDeltaBytes <= HEAP_DELTA_MAX_BYTES;
const passed = passLatency && passHeap;

const report = {
  benchmark: 'muniplay-core-zero-alloc',
  chart: 'Hyperion 120',
  judgeCount: chart.judgeCounts.all,
  noteCount,
  parseMs: Number(parseMs.toFixed(3)),
  warmupFrames: WARMUP_FRAMES,
  measuredFrames: MEASURE_FRAMES,
  gcExposed: gcAvailable,
  latencyMs: {
    mean: Number(meanMs.toFixed(4)),
    p50: Number(p50Ms.toFixed(4)),
    p95: Number(p95Ms.toFixed(4)),
    p99: Number(p99Ms.toFixed(4)),
    max: Number(maxMs.toFixed(4)),
    p99Target: P99_TARGET_MS,
  },
  heapBytes: {
    before: heapBefore,
    afterRaw: heapAfterRaw,
    afterGc: heapAfterGc,
    rawDelta: rawDeltaBytes,
    retainedDelta: retainedDeltaBytes,
    bytesPerFrameRaw: Number((rawDeltaBytes / MEASURE_FRAMES).toFixed(2)),
  },
  checksum: Number(zChecksum.toFixed(6)),
  passed,
};

console.log('\n=== MuniPlay Core Zero-Alloc & Steady-State Frame Benchmark ===');
console.log(
  `Chart: ${report.chart} | Judges: ${report.judgeCount} | Notes: ${report.noteCount} | Parse: ${report.parseMs} ms`,
);
console.log(
  `Frames: ${WARMUP_FRAMES} warmup + ${MEASURE_FRAMES} steady-state | Mean: ${report.latencyMs.mean} ms | p50: ${report.latencyMs.p50} ms | p95: ${report.latencyMs.p95} ms | p99: ${report.latencyMs.p99} ms (target < ${P99_TARGET_MS} ms)`,
);
console.log(
  `Heap: before=${heapBefore} B | afterRaw=${heapAfterRaw} B (rawDelta=${rawDeltaBytes} B, ${report.heapBytes.bytesPerFrameRaw} B/frame) | afterGC=${heapAfterGc} B (retainedDelta=${retainedDeltaBytes} B)`,
);
console.log(`Status: ${passed ? 'PASS' : 'FAIL'}`);
console.log(JSON.stringify(report, null, 2));

process.exit(passed ? 0 : 1);
