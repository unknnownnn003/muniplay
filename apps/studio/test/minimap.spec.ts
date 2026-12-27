// @vitest-environment jsdom
import { parseC2s } from '@muniplay/core';
import { expect, it, vi } from 'vitest';
import { PRISM_CALIBRATION_DEMO } from '../src/demos/index.js';
import { MinimapScrubber } from '../src/ui/minimap-scrubber.js';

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
