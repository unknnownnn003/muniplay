// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { saveFile } from '../src/ui/save-file.js';

afterEach(() => { delete (window as { MuniPlayHost?: unknown }).MuniPlayHost; });

it('hands the exact bytes to the Android app instead of starting a download', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const host = { saveFile: vi.fn() };
  Object.assign(window, { MuniPlayHost: host });
  await saveFile('谱面.png', new Blob([new Uint8Array([0, 255, 16])], { type: 'image/png' }));
  expect(host.saveFile).toHaveBeenCalledWith('谱面.png', 'image/png', 'AP8Q');
  expect(click).not.toHaveBeenCalled();
  click.mockRestore();
});
