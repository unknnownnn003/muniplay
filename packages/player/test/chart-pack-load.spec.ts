// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { decodeChartPack, encodeChartPack, parseC2s } from '@muniplay/core';
import { type MuniPlayerElement, defineMuniPlayer } from '../src/index.js';
import type { IFieldRenderer } from '../src/renderer-bridge.js';

it('loads a decoded display pack through the element, SDK, simulation and renderer', async () => {
  defineMuniPlayer();
  const element = document.createElement('muni-player') as MuniPlayerElement;
  element.setAttribute('mode', 'autoplay');
  const setChart = vi.fn<IFieldRenderer['setChart']>();
  element.renderer = {
    backend: 'canvas2d', resize() {}, setChart, render() {}, dispose() {},
  } as unknown as IFieldRenderer;
  document.body.append(element);
  try {
    const source = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t2\t3');
    const decoded = decodeChartPack(encodeChartPack(source));
    const loaded = await element.load(decoded);
    expect(element.player!.getBaseChart()).toBe(decoded);
    expect(setChart).toHaveBeenCalledWith(loaded);
    expect(element.player!.getSimulationEngine()?.getChart()).toBe(loaded);
    expect(loaded.judgeTicks).toStrictEqual(source.judgeTicks);
    element.player!.stepFrame(124);
    expect(element.player!.getSnapshot()?.score).toBe(1_010_000);
  } finally {
    element.remove();
  }
});
