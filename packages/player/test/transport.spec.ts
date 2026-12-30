import { afterEach, expect, it, vi } from 'vitest';
import { MS_PER_FRAME, SimulationEngine, parseC2s, serializeReplay, verifySerializedReplay } from '@muniplay/core';
import { WebGL2FieldRenderer, type GameAssetPack, type IFieldRenderer } from '@muniplay/renderer';
import { MuniPlayer } from '../src/player.js';

const taps = parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2\nTAP\t2\t0\t0\t2');
let player: MuniPlayer;

afterEach(() => {
  player?.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setup(chart = taps, renderer = {
  backend: 'canvas2d', resize() {}, setChart() {}, render() {}, dispose() {},
} as unknown as IFieldRenderer) {
  vi.stubGlobal('HTMLCanvasElement', class extends EventTarget {});
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  player = new MuniPlayer(new HTMLCanvasElement(), { renderer, enableCanvasPointer: false, enableKeyboard: false });
  await player.load(chart);
  const hub = player.getInputHub();
  hub.setPerfTimeToFrame(t => t);
  return hub;
}

function tick(ms: number) {
  player['state'] = 'playing';
  vi.spyOn(player.getAudioEngine(), 'update').mockReturnValue(ms);
  player['tickFrame'](40);
}

it('drops queued releases and consumed lanes on reload', async () => {
  const hub = await setup();
  hub.setSlotState('keys', 1, 0, undefined, 240);
  hub.drainEvents(240);
  hub.setSlotState('keys', 0, 0, undefined, 241);
  await player.load(taps);
  hub.setSlotState('keys', 4, 0, undefined, 119);
  expect(hub.drainEvents(120)).toHaveLength(1);
  expect(hub.sampleCurrentState(120).touch.lanesMask).toBe(2);
});

it('changes replay presentation without rewriting recorded judgement and hold admission', async () => {
  const chart = parseC2s('BPM\t0\t0\t120\nDCM\t1\t0\t384\t4\nHLD\t1\t0\t4\t1\t192');
  const manual = new SimulationEngine(chart, { mode: 'play', playOptions: { offsetB: 1, applyDcm: false } });
  for (let frame = 0; frame <= 196; frame++) {
    manual.step(frame, { frame, touch: { lanesMask: frame >= 80 ? 16 : 0, pressMask: 0 }, air: {} });
  }
  const replay = manual.exportReplay();
  expect(replay.expectedScore).toBeGreaterThan(0);
  await setup(chart);
  player.setMode('replay', replay);
  player.setPresentationOptions({ speed: 'SONIC', applyDcm: true, tapSeVolume: 2 });
  expect(player.getPlayOptions()).toMatchObject({ offsetB: 1, speed: 'SONIC', applyDcm: true, tapSeVolume: 2 });
  expect(player.exportReplay()?.options).toMatchObject({ offsetB: 1, speed: 6, applyDcm: false });
  player.seek(196 * 1000 / 60);
  expect(player.getSnapshot()?.score).toBe(replay.expectedScore);
});

it('does not score autoplay input after switching to play', async () => {
  const hub = await setup();
  player.setMode('autoplay');
  hub.setSlotState('keys', 1, 0, undefined, 120);
  hub.setSlotState('keys', 0, 0, undefined, 121);
  player.setMode('play');
  tick(2025);
  expect(player.getSnapshot()?.score).toBe(0);
});

it('does not turn a held lane into a new tap on seek', async () => {
  const hub = await setup();
  hub.setSlotState('keys', 1, 0, undefined, 60);
  player.seek(2000);
  tick(2000);
  expect(player.getSnapshot()?.score).toBe(0);
  expect(player.exportReplay()!.inputs[0].touch).toMatchObject({ lanesMask: 1, pressMask: 0 });
});

it('reserves the complete quarter-speed 120 Hz recording before step', async () => {
  await setup(parseC2s('BPM\t0\t0\t120\nTAP\t20\t0\t0\t2'));
  player.setPlaybackRate(0.25);
  const sim = player.getSimulationEngine()!;
  const storage = sim['recordedInputs'];
  const capacity = storage.length;
  const input = { frame: 0, touch: { lanesMask: 0, pressMask: 0 }, air: {} };
  for (let i = 0; i < 2400 * 8; i++) {
    input.frame = i / 8;
    sim.step(input.frame, input);
  }
  expect(storage.length).toBe(capacity);
  expect(player.exportReplay()!.inputs).toHaveLength(19_200);
});

it('reserves dense input on arrival and records every event before the steady poll', async () => {
  const hub = await setup();
  player.setMode('play');
  const storage = player.getSimulationEngine()!['recordedInputs'];
  const initial = storage.length;
  for (let frame = 110; frame < 122; frame++) {
    for (let i = 0; i < 200; i++) hub.setSlotState('keys', i % 2, 0, undefined, frame + i / 200);
    const reserved = storage.length;
    tick((frame + 1) * MS_PER_FRAME);
    expect(storage.length).toBe(reserved);
  }
  expect(storage.length).toBeGreaterThan(initial);
  const replay = player.exportReplay()!;
  expect(replay.inputs).toHaveLength(12 * 201);
  expect(replay.inputs.filter(input => input.touch.pressMask === 1)).toHaveLength(1200);
  expect(replay.inputs[200]).toMatchObject({ frame: 111, touch: { lanesMask: 1, pressMask: 0 } });
});

it('restores a hit tap on a 50 ms rewind', async () => {
  const gl = new Proxy({}, { get: (_, name) => /^[A-Z]/.test(String(name)) ? 1 : () => true });
  const renderer = new WebGL2FieldRenderer({ canvas: {} as HTMLCanvasElement }, gl as WebGL2RenderingContext);
  const part = { role: 'base', verts: new Array(24).fill(0), indices: [0, 1, 2, 2, 1, 3], rect: [0, 0, 1, 1] };
  renderer.setAssetPack({
    notesAtlas: { rects: {}, meshes: { ntt_tap: { 2: [part] } } }, ribbons: { layers: [], byName: {} },
    ribbonImages: [], flipbookOrder: ['tap', 'tap', 'tap'], flipbookImages: [], flipbooks: { sheets: { tap: { sequence: [] } } },
    fxSprites: { sprites: {} }, arcadeGlyphs: { glyphs: {} }, fieldWallImages: {},
    stages: {}, stageImages: { '000012': {} },
  } as unknown as GameAssetPack);
  await setup(parseC2s('BPM\t0\t0\t120\nTAP\t1\t0\t0\t2'), renderer);
  const models = renderer['arcadeNotes']!.groundModels;
  player.seek(1950);
  expect(models.indexCount).toBe(6);
  player.stepFrame(120, { frame: 120, touch: { lanesMask: 1, pressMask: 1 }, air: {} });
  expect(models.indexCount).toBe(0);
  player.seek(1950);
  expect(models.indexCount).toBe(6);
});

it.each(['seek', 'wrap'] as const)('replays a key held across a %s into a Hold without inventing fresh contact', async jump => {
  const chart = parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t4\t1\t192');
  const hub = await setup(chart);
  hub.setSlotState('keys', 0x100, 0, undefined, 100);
  if (jump === 'seek') player.seek(2200);
  else player.getAudioEngine()['onLoopWrap']!(2200);
  for (let f = 132; f <= 196; f++) tick(f * 1000 / 60);
  const replay = player.exportReplay()!;
  expect(replay.expectedScore).toBe(0);
  const result = verifySerializedReplay(chart, serializeReplay(replay));
  expect(result.actualScore).toBe(replay.expectedScore);
  expect(result.valid).toBe(true);
});

it('remembers which row was free just before the first input after seek', async () => {
  const hub = await setup(parseC2s('BPM\t0\t0\t120\nHLD\t1\t0\t4\t1\t192'));
  hub.setSlotState('touch', 0x100, 0, undefined, 100);
  player.seek(2200);
  hub.setSlotState('touch', 0x300, 0, undefined, 132);
  for (let f = 132; f <= 196; f++) tick(f * 1000 / 60);
  const replay = player.exportReplay()!;
  expect(replay.expectedCounts.jhv).toBeGreaterThan(0);
  expect(player.verifyReplay(replay)?.valid).toBe(true);
});

it('gives up or moves a start that still waits for the browser to unlock the audio', async () => {
  await setup();
  const audio = player.getAudioEngine();
  const waiting: Array<() => void> = [];
  const unlock = () => { for (const done of waiting.splice(0)) done(); };
  vi.spyOn(audio, 'unlock').mockImplementation(() => new Promise((done) => { waiting.push(() => done(null)); }));
  const paused = player.play();
  player.pause();
  player.seek(500);
  unlock();
  await paused;
  expect(audio['playing']).toBe(false);
  expect(player.getState()).not.toBe('playing');

  const moved = player.play();
  player.seek(500);
  waiting.shift()!();
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  player.seek(1500);
  waiting.shift()!();
  await vi.waitFor(() => expect(waiting).toHaveLength(1));
  expect(player.getState()).not.toBe('playing');
  unlock();
  await moved;
  expect(audio['playing']).toBe(true);
  expect(player.getState()).toBe('playing');
  expect(audio.getMediaMs()).toBeGreaterThanOrEqual(1500);

  const again = player.play();
  player.seek(100);
  player.pause();
  player.seek(200);
  unlock();
  await again;
  expect(audio['playing']).toBe(false);
  expect(waiting).toHaveLength(0);
});

it('moves a start that still waits for the pitch-preserving music without playing it twice', async () => {
  await setup();
  const audio = player.getAudioEngine();
  vi.stubGlobal('Audio', class {});
  audio.setPitchMode('preserve-pitch');
  vi.spyOn(audio, 'hasBgm').mockReturnValue(true);
  const starts: Array<[number, () => void]> = [];
  vi.spyOn(audio as never as { startMediaElementPlayback(ms: number): Promise<boolean> }, 'startMediaElementPlayback')
    .mockImplementation((ms) => new Promise((done) => { starts.push([ms, () => done(true)]); }));
  const started = player.play();
  await vi.waitFor(() => expect(starts).toHaveLength(1));
  player.seek(1500);
  expect(starts).toHaveLength(1);
  starts[0][1]();
  await vi.waitFor(() => expect(starts).toHaveLength(2));
  expect(starts[1][0]).toBe(1500);
  starts[1][1]();
  await started;
  expect(starts).toHaveLength(2);
  expect(player.getState()).toBe('playing');
  vi.unstubAllGlobals();
});
