import { afterEach, expect, it, vi } from 'vitest';
import { AudioEngine } from '../src/audio/audio-engine.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('applies Phone_1pass once to Music and SE including live slider updates', async () => {
  const gain = () => ({ value: 1, setTargetAtTime: vi.fn() });
  const gains: ReturnType<typeof gain>[] = [];
  vi.stubGlobal('AudioContext', class {
    currentTime = 12;
    state = 'running';
    createGain() {
      const param = gain();
      gains.push(param);
      return { gain: param, connect() {} };
    }
  });
  const engine = new AudioEngine();
  vi.spyOn(engine.getSeBank(), 'isReady').mockReturnValue(true);
  await engine.unlock();
  expect(gains.map(g => g.value)).toEqual([.425, .425, 1]);
  engine.setBgmVolume(1);
  engine.setMasterSeVolume(.8);
  expect(gains[0].setTargetAtTime).toHaveBeenCalledWith(.5, 12, .01);
  expect(gains[1].setTargetAtTime).toHaveBeenCalledWith(.4, 12, .01);
  expect(gains[2].setTargetAtTime).not.toHaveBeenCalled();
});
