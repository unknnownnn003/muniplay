import { detectAndParseChart } from '@muniplay/core';
import { Environment } from './dist/headless.js';
import { Human } from './dist/human.js';

export const source = [
  'VERSION 1.08.00 1.08.00', 'MUSIC 1', 'DIFFICULT 03', 'RESOLUTION 384',
  'BPM_DEF 120 120 120 120', 'MET_DEF 4 4', 'BPM 0 0 120', 'MET 0 0 4',
  'TAP 1 0 0 2', 'AIR 1 0 0 2 TAP', 'TAP 1 0 14 2', 'HLD 1 96 12 4 192',
  'FLK 1 192 3 3 R', 'SLD 2 0 1 3 192 10 3', 'AHD 2 192 10 3 SLD 192',
  'TAP 3 96 0 1', 'TAP 3 108 0 1', 'MNE 3 192 7 1',
].map(line => line.replaceAll(' ', '\t')).join('\n');

export function fixture(hz) {
  const chart = detectAndParseChart(source);
  const playOptions = { inputRateHz: hz, mirror: true, offsetB: 0.3 };
  const env = new Environment(chart, { playOptions });
  const policy = new Human();
  const actions = [];
  const events = [];
  env.reset(42, policy).advance(policy, Infinity, e => {
    actions.push({ ground: e.ground, air: e.air });
    for (const j of e.feedback.judgeEvents) events.push({ ...j });
  });
  return { source, playOptions, actions, expected: { events, snapshot: env.feedback.snapshot } };
}
