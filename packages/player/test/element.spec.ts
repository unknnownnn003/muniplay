// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  MUNI_PLAYER_OBSERVED_ATTRIBUTES,
  MuniPlayerElement,
  createMuniPlayer,
  defineMuniPlayer,
} from '../src/index.js';

const SAMPLE_C2S = [
  'VERSION\t1.13.00\t1.13.00',
  'MUSIC\t0',
  'SEQUENCEID\t0',
  'DIFFICULT\t00',
  'LEVEL\t10.0',
  'CREATOR\tTestChart',
  'BPM_DEF\t120.000\t120.000\t120.000\t120.000',
  'MET_DEF\t4\t4',
  'RESOLUTION\t384',
  'CLK_DEF\t384',
  'PROGJUDGE_BPM\t240.000',
  'PROGJUDGE_AER\t0.999',
  'TUTORIAL\t0',
  '',
  'BPM\t0\t0\t120.000',
  'MET\t0\t0\t4\t4',
  '',
  'TAP\t1\t0\t4\t4',
  'CHR\t1\t192\t8\t4\tUP',
  'FLK\t2\t0\t2\t4\tL',
].join('\n');

describe('<muni-player> Custom Element & MuniPlayer SDK', () => {
  it('registers idempotently via defineMuniPlayer and mounts Shadow DOM parts', () => {
    defineMuniPlayer();
    expect(customElements.get('muni-player')).toBe(MuniPlayerElement);
    expect(defineMuniPlayer()).toBe(false); // already registered

    const el = document.createElement('muni-player') as MuniPlayerElement;
    const readySpy = vi.fn();
    el.addEventListener('muni-ready', readySpy);

    document.body.appendChild(el);
    expect(readySpy).toHaveBeenCalledTimes(1);
    expect(el.player).not.toBeNull();

    const sr = el.shadowRoot!;
    expect(sr.querySelector('[part="stage"]')).not.toBeNull();
    expect(sr.querySelector('[part="canvas"]')).not.toBeNull();
    expect(sr.querySelector('[part="touch-deck"]')).not.toBeNull();
    expect(sr.querySelector('[part="controls"]')).not.toBeNull();
    expect(sr.querySelectorAll('.mp-deck-cell').length).toBe(32);
    expect(sr.querySelectorAll('.mp-deck-beam').length).toBe(6);

    el.remove();
    expect(el.player).toBeNull();
  });

  it('observes all required HTML attributes and syncs them into PlayOptions & MuniPlayer', () => {
    defineMuniPlayer();
    expect(MUNI_PLAYER_OBSERVED_ATTRIBUTES).toEqual([
      'src',
      'audio',
      'mode',
      'speed',
      'mirror',
      'offset-a',
      'offset-b',
      'judge-preset',
      'field-wall',
      'field-color',
      'guide-line',
      'note-thickness',
      'judge-pos',
      'field-info',
      'playback-rate',
      'controls',
      'touch-deck',
    ]);

    const el = document.createElement('muni-player') as MuniPlayerElement;
    el.setAttribute('mode', 'autoplay');
    el.setAttribute('speed', '9.5');
    el.setAttribute('mirror', '');
    el.setAttribute('offset-a', '0.4');
    el.setAttribute('offset-b', '-0.3');
    el.setAttribute('judge-preset', 'lv2');
    el.setAttribute('field-wall', '6');
    el.setAttribute('field-color', '-3');
    el.setAttribute('guide-line', '8');
    el.setAttribute('judge-pos', '2');
    el.setAttribute('playback-rate', '0.75');
    el.setAttribute('field-info', 'SCORE');
    el.setAttribute('note-thickness', '1.4');
    document.body.appendChild(el);

    const p = el.player!;
    expect(p.getMode()).toBe('autoplay');
    const opts = p.getPlayOptions();
    expect(opts.speed).toBe(9.5);
    expect(opts.mirror).toBe(true);
    expect(opts.offsetA).toBe(0.4);
    expect(opts.offsetB).toBe(-0.3);
    expect(opts.judgePreset).toBe('lv2');
    expect(opts.fieldWallLevel).toBe(6);
    expect(opts.fieldColorLevel).toBe(-3);
    expect(opts.guideLineDivision).toBe(8);
    expect(opts.judgePosIndex).toBe(2);
    expect(p.getTelemetry().playbackRate).toBe(0.75);

    // Dynamic attribute mutation emits composed muni-optionschange & muni-modechange
    const optSpy = vi.fn();
    const modeSpy = vi.fn();
    document.body.addEventListener('muni-optionschange', optSpy);
    document.body.addEventListener('muni-modechange', modeSpy);

    el.setAttribute('speed', 'SONIC');
    el.setAttribute('mode', 'play');
    expect(p.getPlayOptions().speed).toBe('SONIC');
    expect(p.getMode()).toBe('play');
    expect(optSpy).toHaveBeenCalled();
    expect(modeSpy).toHaveBeenCalled();

    document.body.removeEventListener('muni-optionschange', optSpy);
    document.body.removeEventListener('muni-modechange', modeSpy);
    el.remove();
  });

  it('loads a chart, emits composed muni-* events, tracks judgeHistory & replay, and recovers webglcontextlost', async () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    el.setAttribute('mode', 'autoplay');
    document.body.appendChild(el);

    const loadEvents: CustomEvent[] = [];
    const lostEvents: CustomEvent[] = [];
    const restoredEvents: CustomEvent[] = [];
    el.addEventListener('muni-load', (e) => loadEvents.push(e as CustomEvent));
    el.addEventListener('muni-contextlost', (e) => lostEvents.push(e as CustomEvent));
    el.addEventListener('muni-contextrestored', (e) => restoredEvents.push(e as CustomEvent));

    const chart = await el.load(SAMPLE_C2S);
    expect(chart.notes.length).toBe(3);
    expect(loadEvents.length).toBe(1);
    expect(loadEvents[0].composed).toBe(true);
    expect(loadEvents[0].bubbles).toBe(true);

    // Seek past all 3 notes in autoplay -> perfect 1,010,000 score
    el.seek(5000);
    const snap = el.getSnapshot()!;
    expect(snap.score).toBe(1_010_000);
    expect(snap.maxCombo).toBe(3);

    // Export replay
    const replay = el.exportReplay();
    expect(replay).not.toBeNull();
    expect(replay!.version).toBe(1);

    // Verify webglcontextlost & webglcontextrestored recovery
    const canvas = el.player!.getCanvas();
    const lostEv = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEv);
    expect(lostEv.defaultPrevented).toBe(true);
    expect(lostEvents.length).toBe(1);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(restoredEvents.length).toBe(1);
    expect(el.getTelemetry()!.renderer.backend).toBe('canvas2d');

    el.remove();
  });

  it('createMuniPlayer imperative SDK records judgeHistory entries during autoplay frames', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const player = createMuniPlayer(container, {
      mode: 'autoplay',
      enableKeyboard: false,
      enableCanvasPointer: false,
    });

    await player.load(SAMPLE_C2S);
    const judgeEvents: unknown[] = [];
    player.on('judge', (e) => judgeEvents.push(e));

    // Step via play() + manually driving requestAnimationFrame
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    let queuedCb: FrameRequestCallback | null = null;
    globalThis.requestAnimationFrame = (cb) => {
      queuedCb = cb;
      return 1;
    };
    globalThis.cancelAnimationFrame = () => {
      queuedCb = null;
    };

    try {
      await player.play();
      // Jump clock forward past the first note (~2000ms at 120 BPM bar 1)
      const now0 = performance.now();
      player.getAudioEngine().getClock().startWallClock(1900, now0);
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 250);
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 1500);
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 2500);

      const history = player.getJudgeHistory();
      expect(history.length).toBe(3);
      expect(judgeEvents.length).toBe(3);
      expect(history[0].noteKind).toBe('TAP');
      expect(history[1].noteKind).toBe('EXTAP');
      expect(history[2].noteKind).toBe('FLICK');
      expect(typeof history[0].deltaMs).toBe('number');
      expect(typeof history[0].deltaFrames).toBe('number');

      player.pause();
      let stopSnapshotCount = 0;
      player.on('snapshot', () => {
        stopSnapshotCount++;
      });
      player.stop();
      expect(stopSnapshotCount).toBeGreaterThanOrEqual(1);
      expect(player.getJudgeHistory().length).toBe(0);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      player.destroy();
      container.remove();
    }
  });

  it('defaults registeredRendererFactory to @muniplay/renderer, never deadlocks on pending AudioContext.resume(), and verifies mirrored replays', async () => {
    const { getRegisteredFieldRendererFactory, AudioEngine } = await import('../src/index.js');
    expect(getRegisteredFieldRendererFactory()).not.toBeNull();

    // AudioEngine.unlock() must resolve promptly even when AudioContext.resume() stays pending indefinitely
    const origAC = globalThis.AudioContext;
    class HangingAudioContext {
      state = 'suspended';
      currentTime = 0;
      destination = {};
      createGain() {
        return { gain: { value: 1, setValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} }, connect() { return this; }, disconnect() {} };
      }
      resume() {
        return new Promise<void>(() => {
          // Intentionally never resolves (simulating browser autoplay suspension)
        });
      }
      close() {
        return Promise.resolve();
      }
    }
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = HangingAudioContext;
    try {
      const audio = new AudioEngine();
      const t0 = performance.now();
      await audio.play(0);
      expect(performance.now() - t0).toBeLessThan(400);
      expect(audio.isPlaying()).toBe(true);
      audio.dispose();
    } finally {
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = origAC;
    }

    // MuniPlayer.verifyReplay() must verify mirrored play sessions against baseChart without double-mirroring
    const container = document.createElement('div');
    document.body.appendChild(container);
    const player = createMuniPlayer(container, {
      mode: 'play',
      playOptions: { mirror: true },
      enableKeyboard: false,
      enableCanvasPointer: false,
    });
    await player.load(SAMPLE_C2S);
    const chart = player.getChart()!;
    const tap0 = chart.judgeTicks[0];
    const mask0 = ((1 << tap0.width) - 1) << tap0.lane;
    player.stepFrame(tap0.frame, { frame: tap0.frame, touch: { lanesMask: mask0, pressMask: mask0 }, air: {} }, false);
    const endFrame = Math.ceil(chart.finalMsec / 16.6666667) + 45;
    for (let f = Math.ceil(tap0.frame) + 1; f <= endFrame; f += 2) {
      player.stepFrame(f, { frame: f, touch: { lanesMask: 0, pressMask: 0 }, air: {} }, false);
    }
    const replay = player.exportReplay()!;
    const verification = player.verifyReplay(replay)!;
    expect(verification.valid).toBe(true);
    expect(verification.actualScore).toBe(replay.expectedScore);
    expect(verification.actualCounts.jhv).toBe(1);
    player.destroy();
    container.remove();
  });
});
