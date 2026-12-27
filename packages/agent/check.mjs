import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MS_PER_FRAME, detectAndParseChart, serializeReplay, deserializeReplay, verifyReplay, SimulationEngine,
} from '@muniplay/core';
import { Environment, lanes, START } from './dist/headless.js';
import { Human, standard } from './dist/human.js';
import { fixture, source } from './fixture.mjs';

const chart = detectAndParseChart(source);
const zero = { ground: 0, air: 0 };

test('both rows, lane edges and validation', () => {
  for (let bit = 0; bit < 32; bit++) assert.equal(lanes(2 ** bit), 1 << (bit >> 1));
  assert.equal(lanes(0xffffffff), 65535);
  const env = new Environment(chart);
  assert.throws(() => env.reset(-1));
  assert.throws(() => env.step({ ground: 2 ** 32, air: 0 }));
  assert.throws(() => env.step({ ground: 1, air: 64 }));
  assert.throws(() => env.step({ ground: NaN, air: 0 }));
  assert.equal(env.index, 0);
  const first = env.step({ ground: 2 ** 31, air: 33 });
  assert.equal(env.air, 33);
  assert.equal(env.lastInput.touch.pressMask, 32768);
  assert.equal(env.step({ ground: 2 ** 30, air: 0 }), first);
  assert.equal(env.lastInput.touch.pressMask, 0);
  env.reset().step({ ground: 2 ** 30, air: 0 });
  assert.equal(env.lastInput.touch.pressMask, 32768);
  assert.throws(() => env.exportReplay());
});

test('window uses unrounded target frames, is mirrored and resets without stale feedback', () => {
  const env = new Environment(chart, { lookaheadMs: MS_PER_FRAME, playOptions: { mirror: true } });
  assert.equal(env.frame, START);
  assert.throws(() => env.tick(0));
  while (env.frame < 119) env.step(zero);
  assert.equal(env.tick(0).lane, 14);
  assert.equal(env.count, 3);
  assert.throws(() => env.tick(3));
  env.step(zero);
  assert.equal(env.count, 0);
  env.reset(0);
  assert.equal(env.feedback, null);
  assert.equal(env.lastInput, null);
  assert.equal(env.count, 0);
});

for (const hz of [60, 120]) {
  test(hz + 'Hz seeded planning, irregular clock, direct actions and replay parity', () => {
    const { playOptions, actions, expected } = fixture(hz);
    const env = new Environment(chart, { playOptions, record: true });
    const human = new Human();
    const events = [];
    const audit = e => {
      const k = e.index - 1;
      assert.deepEqual(actions[k], { ground: e.ground, air: e.air });
      for (const j of e.feedback.judgeEvents) events.push({ ...j });
      if (k) for (const side of ['left', 'right']) {
        const dx = human.hand(side, k) - human.hand(side, k - 1);
        assert.ok(Math.abs(dx) <= standard.speed / hz + 1e-10);
      }
    };
    env.reset(42, human);
    for (let f = START; !env.done; f += 2.73) env.advance(human, f, audit);
    assert.throws(() => env.step(zero));
    assert.equal(events.length, chart.judgeTicks.length);
    for (const category of ['TAP', 'AIR', 'SLIDE_TICK', 'HOLD_TICK', 'FLICK', 'MINE']) {
      assert.ok(events.some(j => j.category === category), category);
    }
    assert.deepEqual({ events, snapshot: env.feedback.snapshot }, expected);
    const json = serializeReplay(env.exportReplay());
    const replay = deserializeReplay(json);
    const check = verifyReplay(chart, replay);
    assert.ok(check.valid, check.mismatchReason);
    assert.deepEqual(check.actualCounts, replay.expectedCounts);
    const sim = new SimulationEngine(chart, { mode: 'replay', replay });
    const played = [];
    for (const i of replay.inputs) {
      for (const j of sim.step(i.frame).judgeEvents) played.push({ ...j });
    }
    assert.deepEqual(played, events);
    env.reset(0, human).advance(human);
    assert.notEqual(serializeReplay(env.exportReplay()), json);
    env.reset(42, human).advance(human);
    assert.equal(serializeReplay(env.exportReplay()), json);
    env.reset();
    for (const a of actions) env.step(a);
    assert.equal(serializeReplay(env.exportReplay()), json);
  });
}

test('a short horizon prevents early reaction, lapse=1 produces no touches', () => {
  for (const [lookaheadMs, lapse] of [[0, 0], [1000, 1]]) {
    const env = new Environment(chart, { lookaheadMs });
    const h = new Human({ lapse });
    env.reset(0, h).advance(h, Infinity, e => {
      assert.equal(e.ground, 0);
      assert.equal(e.air, 0);
    });
  }
});
