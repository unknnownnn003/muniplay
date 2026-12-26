import { expect, it } from 'vitest';
import { parseC2s, SimulationEngine } from '@muniplay/core';

function simulation(def: string) {
  return new SimulationEngine(parseC2s([
    'BPM\t0\t0\t120', 'BPM\t0\t96\t240', 'MET\t0\t0\t8\t3',
    def, 'CLK\t1\t96', 'CLK\t0\t96', 'TAP\t3\t0\t0\t4',
  ].join('\n')));
}

it.each([
  ['', [29, 89]],
  ['CLK_DEF\t0', [29, 89]],
  ['CLK_DEF\t192', [1, 29, 89]],
  ['CLK_DEF\t384', [1, 29, 44, 59, 89]],
  ['CLK_DEF\t576', [1, 29, 44, 59, 74, 89]],
] as const)('merges %s and explicit CLK on the tempo map, ignoring MET', (def, expected) => {
  const sim = simulation(def);
  const heard: number[] = [];
  for (let f = 0; f < 120; f++) {
    for (const e of sim.step(f).seEvents) if (e.kind === 'COUNT_IN') heard.push(f);
  }
  expect(heard).toEqual(expected);
  sim.seek(89);
  expect(sim.step(89).seEvents.map(e => e.kind)).toEqual(['COUNT_IN']);
});

it('issues one count per update on a stalled clock', () => {
  const sim = simulation('CLK_DEF\t384');
  expect(sim.step(60).seEvents.map(e => e.kind)).toEqual(['COUNT_IN']);
  expect(sim.step(61).seEvents).toEqual([]);
});
