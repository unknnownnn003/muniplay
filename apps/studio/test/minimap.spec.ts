// @vitest-environment jsdom
import { parseC2s, resTickToMsec } from '@muniplay/core';
import { expect, it, vi } from 'vitest';
import { PRISM_CALIBRATION_DEMO } from '../src/demos/index.js';
import { MinimapScrubber } from '../src/ui/minimap-scrubber.js';
import { playbackMeasureStarts, stepPlaybackMeasure } from '../src/ui/playback-measures.js';

it('seeks by keyboard and exposes the current position and duration', () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  try {
    const onSeek = vi.fn();
    const scrubber = new MinimapScrubber({ onSeek, onLoopChange() {} });
    scrubber.setLocale('en');
    scrubber.setChart(parseC2s(PRISM_CALIBRATION_DEMO.sources.c2s));
    scrubber.setEnabled(true);
    const slider = scrubber.element.querySelector('input')!;
    expect(slider.type).toBe('range');
    expect(slider.disabled).toBe(false);
    expect(slider.getAttribute('aria-label')).toBe('Playback position');
    scrubber.setProgress(6300);
    expect(slider.valueAsNumber).toBe(6.3);
    expect(slider.getAttribute('aria-valuetext')).toMatch(/^00:06 of /);
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true, cancelable: true }));
    expect(onSeek).toHaveBeenCalledExactlyOnceWith(7300);
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));
    expect(onSeek).toHaveBeenLastCalledWith(scrubber.getDurationMs());
    scrubber.dispose();
  } finally {
    getContext.mockRestore();
  }
});

it('steps across actual measure boundaries through a tempo change and shorter measure', () => {
  const chart = parseC2s([
    'VERSION\t1.0.0\t1.0.0', 'BPM_DEF\t120\t120\t120\t120', 'MET_DEF\t4\t4',
    'RESOLUTION\t384', 'BPM\t0\t0\t120', 'BPM\t0\t192\t240', 'MET\t1\t0\t4\t3',
    'TAP\t0\t0\t0\t1', 'TAP\t3\t0\t0\t1',
  ].join('\n'));
  const timeAt = (tick: number) => resTickToMsec(chart.bpmTable, tick, chart.header.resolution);
  const starts = playbackMeasureStarts(chart);
  expect(starts.slice(0, 3)).toEqual([0, timeAt(384), timeAt(672)]);
  expect(stepPlaybackMeasure(starts, 1100, 1)).toBe(timeAt(384));
  expect(stepPlaybackMeasure(starts, timeAt(384), -1)).toBe(0);
  expect(stepPlaybackMeasure(starts, timeAt(384) + 10, -1)).toBe(timeAt(384));
});

it('reuses timeline bitmaps as playback advances and skips drawing while hidden', () => {
  const blit = vi.fn();
  const fills = vi.fn();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    function (this: HTMLCanvasElement) {
      return {
        canvas: this, drawImage: blit, fillRect: this.className ? vi.fn() : fills,
        fillText: vi.fn(), save: vi.fn(), restore: vi.fn(), scale: vi.fn(), beginPath: vi.fn(),
        moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
      } as unknown as CanvasRenderingContext2D;
    },
  );
  try {
    const scrubber = new MinimapScrubber({ onSeek() {}, onLoopChange() {} });
    scrubber.setChart(parseC2s(PRISM_CALIBRATION_DEMO.sources.c2s));
    expect(fills.mock.calls.length).toBeGreaterThan(10);
    fills.mockClear();
    blit.mockClear();
    scrubber.setProgress(2000);
    scrubber.setProgress(4000);
    expect(fills).not.toHaveBeenCalled();
    expect(blit).toHaveBeenCalledTimes(4);
    expect(blit.mock.calls[3][3]).toBeGreaterThan(blit.mock.calls[1][3]);

    blit.mockClear();
    scrubber.setVisible(false);
    scrubber.setProgress(5000);
    scrubber.setLoopRange(2000, 8000);
    expect(fills).not.toHaveBeenCalled();
    expect(blit).not.toHaveBeenCalled();

    scrubber.setVisible(true);
    scrubber.setProgress(5000);
    expect(fills).toHaveBeenCalled();
    expect(blit).toHaveBeenCalledTimes(2);
    scrubber.dispose();
  } finally {
    getContext.mockRestore();
  }
});
