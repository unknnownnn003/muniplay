import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { detectAndParseChart, serializeReplay, verifyReplay } from '@muniplay/core';
import { Environment, VERSION, uint } from './dist/headless.js';
import { Human } from './dist/human.js';

const [mode, filename, seedArg = '0', hzArg = '60', output] = process.argv.slice(2);
const hz = Number(hzArg);
if (!filename || ![60, 120].includes(hz) || !['run', 'bench', 'jsonl'].includes(mode)) {
  throw new Error('node cli.mjs run|bench|jsonl chart [uint32Seed] [60|120] [newReplayFile]');
}
const seed = uint(Number(seedArg));
const chart = detectAndParseChart(readFileSync(filename, 'utf8'), { filename });
const config = { playOptions: { inputRateHz: hz } };

function summary(env) {
  const { score, counts, maxCombo, lamp, judgedCount, totalCount } = env.feedback.snapshot;
  if (judgedCount !== totalCount) throw new Error('incomplete judgement');
  return { v: VERSION, seed: env.seed, hz, samples: env.length, score, maxCombo, lamp, counts };
}

function response(env, events) {
  const ticks = [];
  for (let i = 0; i < env.count; i++) ticks.push(env.tick(i));
  const s = env.feedback?.snapshot;
  return {
    v: VERSION, seed: env.seed, hz, index: env.index, length: env.length,
    frame: env.done ? null : env.frame, done: env.done, ticks,
    ground: env.ground, air: env.air, events,
    score: s?.score ?? 0, combo: s?.combo ?? 0, maxCombo: s?.maxCombo ?? 0,
    counts: s?.counts ?? null,
  };
}

async function serve() {
  const env = new Environment(chart, config);
  env.reset(seed);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    let result;
    try {
      const req = JSON.parse(line);
      if (req.v !== VERSION) throw new Error('version');
      const events = [];
      if (req.op === 'reset') {
        env.reset(uint(req.seed));
      } else if (req.op === 'step') {
        const batch = req.actions;
        if (req.index !== env.index || !Array.isArray(batch) || !batch.length ||
            batch.length > Math.min(256, env.length - env.index)) throw new Error('index or batch length');
        // Validate the entire batch before consuming the first sample.
        for (const a of batch) {
          uint(a.ground);
          uint(a.air, 63);
        }
        for (const a of batch) {
          for (const event of env.step(a).judgeEvents) events.push({ ...event });
        }
      } else throw new Error('op');
      result = response(env, events);
    } catch (err) {
      result = { v: VERSION, error: err.message, index: env.index };
    }
    if (!process.stdout.write(JSON.stringify(result) + '\n')) await once(process.stdout, 'drain');
  }
}

if (mode === 'jsonl') {
  await serve();
} else if (mode === 'bench') {
  const env = new Environment(chart, config);
  const human = new Human();
  const idle = { reset() {}, act(_, a) { a.ground = a.air = 0; } };
  for (const policy of [idle, human]) {
    for (let i = 0; i < 3; i++) env.reset(seed, policy).advance(policy);
    const times = [];
    let checksum = 0;
    for (let round = 0; round < 3; round++) {
      const start = performance.now();
      for (let i = 0; i < 5; i++) {
        env.reset((seed + i) >>> 0, policy).advance(policy);
        checksum += env.feedback.snapshot.score;
      }
      times.push(performance.now() - start);
    }
    const median = [...times].sort((a, b) => a - b)[1];
    console.log(JSON.stringify({
      node: process.version, chart: filename.split(/[\\/]/).pop(),
      finalMsec: chart.finalMsec, notes: chart.notes.length, ticks: chart.judgeTicks.length,
      policy: policy === idle ? 'idle' : 'human', timesMsPer5: times,
      songsPerSec: 5000 / median, checksum, ...summary(env),
    }));
  }
} else {
  const env = new Environment(chart, { ...config, record: Boolean(output) });
  const human = new Human();
  env.reset(seed, human).advance(human);
  const result = summary(env);
  if (output) {
    const replay = env.exportReplay();
    const check = verifyReplay(chart, replay);
    if (!check.valid || check.actualCounts.fast !== result.counts.fast ||
        check.actualCounts.late !== result.counts.late) throw new Error('replay mismatch');
    writeFileSync(output, serializeReplay(replay), { flag: 'wx' });
    result.verified = true;
  }
  console.log(JSON.stringify(result));
}
