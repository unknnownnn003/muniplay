import { expect, it } from 'vitest';
import { parseC2s, SimulationEngine } from '../src/index.js';

function engine(kinds: string, short = -1) {
  const lines = ['BPM\t0\t0\t120', 'MET\t0\t0\t4\t4'];
  for (let i = 0; i < kinds.length; i++) {
    const at = `1\t${16 * i}\t${2 * i}\t2`;
    const duration = i === short ? 192 : 768;
    switch (kinds[i]) {
      case 'H': lines.push(`HLD\t${at}\t${duration}`); break;
      case 'S': lines.push(`SLD\t${at}\t${duration}\t${2 * i}\t2\tSLD`); break;
      case 'A': lines.push(`TAP\t${at}`, `AHD\t${at}\tTAP\t${duration}\tDEF`); break;
    }
  }
  return new SimulationEngine(parseC2s(lines.join('\n')));
}

const owners = (keys: Int32Array) => Array.from(keys).filter(k => k >= 0);

it.each(['HHHHH', 'SSSSS', 'AAAAA'])('retires the oldest %s cue permanently, including after seek', kinds => {
  const sim = engine(kinds, 4);
  const live = () => {
    const s = sim.getSnapshot();
    return owners(kinds[0] === 'A' ? s.airHoldLoopKeys! : s.holdLoopKeys!);
  };
  for (let f = 0; f <= 139; f++) sim.step(f);
  expect(live()).toEqual([0, 1, 2, 3]);
  sim.step(140);
  expect(live()).toEqual([1, 2, 3, 4]);
  sim.step(210);
  expect(live()).toEqual([1, 2, 3]);
  sim.seek(210);
  expect(live()).toEqual([1, 2, 3]);
  sim.seek(130);
  expect(live()).toEqual([0, 1, 2]);
});

it('tracks six mixed ground owners and recycles the oldest registration', () => {
  const sim = engine('HSHSHSH');
  const six = sim.step(145).snapshot;
  expect(owners(six.holdLoopKeys!)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(Array.from(six.holdLoopSlides!)).toEqual([0, 1, 0, 1, 0, 1]);
  expect(owners(sim.step(150).snapshot.holdLoopKeys!)).toEqual([1, 2, 3, 4, 5, 6]);
});

it('steals within the requested cue even with a different first owner', () => {
  const sim = engine('SHHHHH');
  expect(owners(sim.step(145).snapshot.holdLoopKeys!)).toEqual([0, 2, 3, 4, 5]);
});

it('clears the trailing slot when recycling a channel and limiting a different cue', () => {
  const sim = engine('SSHHHHH');
  expect(owners(sim.step(145).snapshot.holdLoopKeys!)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(Array.from(sim.step(150).snapshot.holdLoopKeys!)).toEqual([1, 3, 4, 5, 6, -1]);
});
