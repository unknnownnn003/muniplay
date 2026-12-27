import { expect, it, vi } from 'vitest';
import { WebGL2FieldRenderer, type StageSceneMetadata } from '@muniplay/renderer';
import { MuniPlayer } from '../src/player.js';

it('keeps the inherited background camera when WebGL handles are replaced', () => {
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {});
  const canvas = new HTMLCanvasElement();
  const createRenderer = () => {
    const gl = new Proxy({}, { get: (_, key) => /^[A-Z]/.test(String(key)) ? 1 : () => true });
    return new WebGL2FieldRenderer({ canvas }, gl as WebGL2RenderingContext);
  };
  const first = createRenderer();
  const player = new MuniPlayer(canvas, { renderer: first, createRenderer, enableCanvasPointer: false, enableKeyboard: false });
  try {
    const stage = first['stageSceneRenderer'];
    const world = new Float64Array(24);
    world[7] = 8;
    world[11] = 10;
    const camera = { eye: 0, target: 1, fov: 30, near: 0.25, far: 800 };
    stage['computeCamera']({ camera } as StageSceneMetadata, world, 16 / 9);
    const inherited = { camera: { ...camera, inherit: true } } as StageSceneMetadata;
    stage['computeCamera'](inherited, world, 16 / 9);
    const expected = stage.viewProj.slice();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    const restored = (player['renderer'] as WebGL2FieldRenderer)['stageSceneRenderer'];
    expect(restored).not.toBe(stage);
    restored['computeCamera'](inherited, world, 16 / 9);
    expect(restored.viewProj).toEqual(expected);
  } finally {
    player.destroy();
    vi.unstubAllGlobals();
  }
});
