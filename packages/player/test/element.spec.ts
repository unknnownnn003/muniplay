// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  MUNI_PLAYER_OBSERVED_ATTRIBUTES,
  MuniPlayerElement,
  MuniPlayer,
  createMuniPlayer,
  defineMuniPlayer,
} from '../src/index.js';
import type { IFieldRenderer, RenderFrameState } from '../src/renderer-bridge.js';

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
  it('uses Stroke by default and honors touch-stroke before connection and at runtime', () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    el.setAttribute('touch-stroke', 'false');
    document.body.append(el);
    try {
      expect(el.player!.getTouchStrokeOptions()).toBe(false);
      el.removeAttribute('touch-stroke');
      expect(el.player!.getTouchStrokeOptions()).toBe(true);
      el.setAttribute('touch-stroke', 'classic');
      expect(el.touchStroke).toBe(false);
      el.setAttribute('touch-stroke', 'stroke');
      expect(el.touchStroke).toBe(true);
    } finally {
      el.remove();
    }
  });

  it('forwards touch stroke settings before connection and while connected', () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    expect(el.touchStroke).toBe(true);
    el.setTouchStrokeOptions({ cssPxPerMm: 4, minTravelMm: 3.5 });
    document.body.appendChild(el);
    try {
      expect(el.player!.getTouchStrokeOptions()).toEqual({ cssPxPerMm: 4, minTravelMm: 3.5 });
      el.touchStroke = false;
      expect(el.player!.getTouchStrokeOptions()).toBe(false);
      el.setTouchStrokeOptions({ coverageMm: 0 });
      expect(el.getTouchStrokeOptions()).toEqual({ coverageMm: 0 });
    } finally {
      el.remove();
    }
  });

  it('forwards the range overlay and refreshes its table only when judgement inputs change', async () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    const setJudgeRanges = vi.fn<NonNullable<IFieldRenderer['setJudgeRanges']>>();
    const render = vi.fn<(state: RenderFrameState) => void>();
    el.renderer = {
      backend: 'canvas2d', setChart() {}, resize() {}, dispose() {}, setJudgeRanges, render,
    } as unknown as IFieldRenderer;
    el.setJudgeRanges({ enabled: true, flick: false });
    document.body.appendChild(el);
    try {
      await el.player!.load(SAMPLE_C2S);
      const initial = setJudgeRanges.mock.lastCall![0]!;
      expect(initial.lane[0]).toBe(4);
      expect(el.getJudgeRanges()).toMatchObject({ enabled: true, flick: false });
      el.setJudgeRanges({ opacity: 0.4 });
      expect(setJudgeRanges.mock.lastCall![0]).toBe(initial);
      el.setPlayOptions({ speed: 8, offsetA: 0.7 });
      expect(setJudgeRanges.mock.lastCall![0]).toBe(initial);
      el.setPlayOptions({ offsetB: 1.2 });
      const shifted = setJudgeRanges.mock.lastCall![0]!;
      expect(shifted.bounds[0]).toBeGreaterThan(initial.bounds[0]);
      el.setPlayOptions({ judgePreset: 'lv3' });
      const tightened = setJudgeRanges.mock.lastCall![0]!;
      expect(tightened.bounds[9] - tightened.bounds[0]).toBeLessThan(shifted.bounds[9] - shifted.bounds[0]);
      el.setPlayOptions({ mirror: true });
      expect(setJudgeRanges.mock.lastCall![0]!.lane[0]).toBe(8);

      el.seek(1950);
      expect(render.mock.lastCall![0].judgeRangeState?.isJudgeRangePending(0)).toBe(true);
      el.player!.stepFrame(124);
      expect(render.mock.lastCall![0].judgeRangeState?.isJudgeRangePending(0)).toBe(false);
      await el.player!.load('BPM\t0\t0\t120\nTAP\t4\t0\t0\t2');
      expect(setJudgeRanges.mock.lastCall![0]!.targetMs[0]).toBe(8000);
      el.setJudgeRanges({ enabled: false });
      expect(setJudgeRanges.mock.lastCall![0]).toBeNull();
      expect(render.mock.lastCall![0].judgeRangeState).toBeUndefined();
    } finally {
      el.remove();
    }
  });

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
    expect(sr.querySelector('[part="hud"]')).not.toBeNull();
    expect(sr.querySelector('.mp-hud-canvas')).not.toBeNull();
    expect(sr.querySelector('[part="touch-deck"]')).not.toBeNull();
    expect(sr.querySelector('[part="controls"]')).not.toBeNull();
    expect(sr.querySelectorAll('.mp-deck-cell').length).toBe(32);
    expect(sr.querySelectorAll('.mp-deck-beam').length).toBe(6);

    el.remove();
    expect(el.player).toBeNull();
  });

  it('forwards diagnostics enabled before connection and while mounted', () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    const setDiagnostics = vi.spyOn(MuniPlayer.prototype, 'setDiagnostics');
    try {
      el.setQuality('minimal');
      el.setDiagnostics(true);
      document.body.appendChild(el);
      expect(el.getTelemetry()?.activeQuality).toBe('minimal');
      expect(setDiagnostics.mock.contexts[0]).toBe(el.player);
      expect(setDiagnostics).toHaveBeenLastCalledWith(true);
      el.setDiagnostics(false);
      expect(setDiagnostics).toHaveBeenLastCalledWith(false);
    } finally {
      el.remove();
      setDiagnostics.mockRestore();
    }
  });

  it('uses a shared BEST target before mount, after load and on removal', async () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    el.setAttribute('field-info', 'border_best');
    el.setBestScore(975000);
    document.body.appendChild(el);
    expect(el.player!.getFieldInfoMode()).toBe('BORDER_BEST');
    expect(el.player!.getPlayOptions().trackSkipBestScore).toBe(975000);
    await el.player!.load(SAMPLE_C2S);
    el.setAttribute('best-score', '1001234');
    expect(el.player!.getSimulationEngine()!.getOptions().trackSkipBestScore).toBe(1001234);
    el.removeAttribute('best-score');
    expect(el.player!.getPlayOptions().trackSkipBestScore).toBe(0);
    el.remove();
  });

  it('observes all required HTML attributes and syncs them into PlayOptions & MuniPlayer', () => {
    defineMuniPlayer();
    expect(MUNI_PLAYER_OBSERVED_ATTRIBUTES).toEqual([
      'src',
      'audio',
      'mode',
      'aspect-mode',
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
      'quality',
      'best-score',
      'playback-rate',
      'controls',
      'touch-deck',
      'touch-stroke',
      'enable-keyboard',
      'enable-canvas-pointer',
      'lazy-hud',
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
    el.setQuality('medium');
    expect(el.getQuality()).toBe('medium');
    document.body.appendChild(el);
    expect(el.player?.getTelemetry().activeQuality).toBe('medium');
    el.setQuality('low');
    expect(el.player?.getQuality()).toBe('low');
    el.removeAttribute('quality');
    expect(el.getQuality()).toBe('high');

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

  it('drops queued presses across a seek while keeping the map gauge and held inputs', async () => {
    const player = createMuniPlayer(document.createElement('div'), { gaugeSetId: 31 });
    await player.load(SAMPLE_C2S);
    const spec = player.getSnapshot()!.gaugeSpec;
    expect(spec).toEqual({ norm: 2, max: 9 });
    player.seek(4000);
    const hub = player.getInputHub();
    hub.setSlotState('test', 1, 0);
    player.seek(1000);
    hub.setSlotState('test', 3, 0);
    expect(hub.drainEvents(61)).toHaveLength(1);
    expect(hub.getGroundMask()).toBe(3);
    expect(player.getSnapshot()!.gaugeSpec).toBe(spec);
    player.stop();
    expect(player.getSnapshot()!.gaugeSpec).toBe(spec);
    player.destroy();
  });

  it('uses one stage observer and responds to DPR changes at constant CSS size', () => {
    defineMuniPlayer();
    const observe = vi.fn();
    const listeners: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { observe = observe; disconnect() {} });
    vi.stubGlobal('matchMedia', () => ({
      addEventListener: (_: string, fn: () => void) => listeners.push(fn),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('devicePixelRatio', 1);
    const el = document.createElement('muni-player') as MuniPlayerElement;
    try {
      const root = el.shadowRoot!;
      const stage = root.querySelector<HTMLElement>('[part="stage"]')!;
      stage.getBoundingClientRect = () => ({ width: 800.5, height: 450.5 } as DOMRect);
      document.body.appendChild(el);
      expect(observe).toHaveBeenCalledTimes(1);
      expect(observe).toHaveBeenCalledWith(stage);
      const field = root.querySelector<HTMLCanvasElement>('[part="canvas"]')!;
      expect(field.style.width).toBe('800px');
      vi.stubGlobal('devicePixelRatio', 2);
      listeners[0]();
      expect(field.style.width).toBe('800.5px');
      const hud = root.querySelector<HTMLCanvasElement>('[part="hud"]')!;
      expect(hud.width).toBe(1601);
    } finally {
      el.remove();
      vi.unstubAllGlobals();
    }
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

  it('localizes Shadow DOM control buttons via setLocale() and locale property while defaulting to English', async () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;
    document.body.appendChild(el);

    const sr = el.shadowRoot!;
    const buttons = sr.querySelectorAll<HTMLButtonElement>('.mp-controls .mp-btn');
    const playPauseBtn = buttons[0];
    const stopBtn = buttons[1];

    // Standalone default is English
    expect(el.locale).toBe('en');
    expect(playPauseBtn.textContent).toBe('Play');
    expect(stopBtn.textContent).toBe('Stop');

    // Switch to zh-CN via setLocale()
    el.setLocale('zh-CN');
    expect(el.locale).toBe('zh-CN');
    expect(el.player!.getLocale()).toBe('zh-CN');
    expect(playPauseBtn.textContent).toBe('播放');
    expect(stopBtn.textContent).toBe('停止');

    // Load & play -> button updates to localized Pause ('暂停')
    await el.load(SAMPLE_C2S);
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    try {
      await el.play();
      expect(playPauseBtn.textContent).toBe('暂停');

      // Switch back to English via locale setter while playing -> updates immediately to 'Pause' / 'Stop'
      el.locale = 'en';
      expect(playPauseBtn.textContent).toBe('Pause');
      expect(stopBtn.textContent).toBe('Stop');

      el.pause();
      expect(playPauseBtn.textContent).toBe('Play');

      el.setLocale('zh-CN');
      expect(playPauseBtn.textContent).toBe('播放');
      expect(stopBtn.textContent).toBe('停止');
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      el.remove();
    }
  });

  it('mounts optical-viewport-locked HUD canvas, auto-toggles on setAssetPack, forwards stage/wall/songInfo, and renders on seek/stepFrame', async () => {
    defineMuniPlayer();
    const el = document.createElement('muni-player') as MuniPlayerElement;

    const setAssetPackSpy = vi.fn();
    const setStageIdSpy = vi.fn();
    const setFieldWallIdSpy = vi.fn();
    const rendererRenderSpy = vi.fn();
    const mockRenderer = {
      backend: 'canvas2d' as const,
      setChart: vi.fn(),
      setAssetPack: setAssetPackSpy,
      setStageId: setStageIdSpy,
      setFieldWallId: setFieldWallIdSpy,
      resize: vi.fn(),
      render: rendererRenderSpy,
      unprojectPointer: () => ({ rawLane: -1, lane: -1, row: 0 as const, airZone: 0 }),
      getTelemetry: () => ({
        backend: 'canvas2d' as const,
        drawCalls: 1,
        activeNotes: 0,
        activeRibbonQuads: 0,
        resourceAllocCount: 0,
      }),
      dispose: vi.fn(),
    };
    el.renderer = mockRenderer;
    document.body.appendChild(el);

    const player = el.player!;
    const hudCanvas = el.shadowRoot!.querySelector<HTMLCanvasElement>('.mp-hud-canvas')!;
    expect(hudCanvas).not.toBeNull();

    // Verify 16:9 optical viewport lock on wide pillarbox container (1920x800 -> width 1422, x = 249)
    player.resize(1920, 800, 1);
    expect(hudCanvas.style.width).toBe('1422px');
    expect(hudCanvas.style.height).toBe('800px');
    expect(hudCanvas.style.left).toBe('249px');
    expect(hudCanvas.style.top).toBe('0px');

    // Verify 16:9 optical viewport lock on tall letterbox container (800x900 -> height 450, y = 225)
    player.resize(800, 900, 1);
    expect(hudCanvas.style.width).toBe('800px');
    expect(hudCanvas.style.height).toBe('450px');
    expect(hudCanvas.style.left).toBe('0px');
    expect(hudCanvas.style.top).toBe('225px');

    player.resize(800, 901, 1);
    expect(hudCanvas.style.top).toBe('225px');
    el.renderer = { ...mockRenderer, backend: 'webgl2' };
    player.resize(800, 901, 1);
    expect(hudCanvas.style.top).toBe('226px');
    player.resize(800.4, 450.4, 0.8);
    expect(hudCanvas.style.width).toBe('800px');
    player.resize(800.4, 450.4, 3);
    expect(hudCanvas.width).toBe(1601);
    expect(parseFloat(hudCanvas.style.width)).toBeCloseTo(800 + 1 / 3);
    el.renderer = mockRenderer;

    // Without asset pack, Arcade HUD starts disabled
    expect(el.isArcadeHudVisible()).toBe(false);
    expect(el.getAssetPack()).toBeNull();

    // Setting a non-null asset pack auto-enables Arcade HUD & forwards to 3D renderer
    const mockPack = { baseUrl: '/game-assets', hudTextures: {} } as unknown as import('../src/index.js').GameAssetPack;
    el.setAssetPack(mockPack);
    expect(el.getAssetPack()).toBe(mockPack);
    expect(el.isArcadeHudVisible()).toBe(true);
    expect(setAssetPackSpy).toHaveBeenCalledWith(mockPack);

    // Explicit user toggle to false must NOT be overridden by subsequent setAssetPack()
    el.setArcadeHudVisible(false);
    expect(el.isArcadeHudVisible()).toBe(false);
    el.setAssetPack(mockPack);
    expect(el.isArcadeHudVisible()).toBe(false);

    // Re-enable HUD and verify stage/wall/profile/song info forwarding
    el.setArcadeHudVisible(true);
    el.setStageId('000011');
    el.setFieldWallId('0003');
    expect(setStageIdSpy).toHaveBeenCalledWith('000011');
    expect(setFieldWallIdSpy).toHaveBeenCalledWith('0003');
    expect(player.getStageId()).toBe('000011');
    expect(player.getFieldWallId()).toBe('0003');

    // Loading a chart auto-populates HUD song info defaults from ChartData.header
    await el.load(SAMPLE_C2S);
    const autoSong = player.getHudSongInfo();
    expect(autoSong.level).toBe(10);
    expect(autoSong.difficultyId).toBe(0);
    expect(autoSong.difficultyName).toBe('BASIC');
    expect(autoSong.artist).toBe('TestChart');

    el.setHudSongInfo({ title: 'Test Arcade Track', artist: 'Muni Composer' });
    el.setHudPlayerProfile({ playerName: 'MUNI', rating: 16.5 });
    expect(player.getHudSongInfo().title).toBe('Test Arcade Track');
    expect(player.getHudPlayerProfile().playerName).toBe('MUNI');

    // Verify hudRenderer.render() is called on seek() and stepFrame()
    const hudRenderer = player.getHudRenderer()!;
    const hudRenderSpy = vi.spyOn(hudRenderer, 'render');
    el.seek(1500);
    expect(hudRenderSpy).toHaveBeenCalledTimes(1);
    expect(hudRenderSpy.mock.calls[0][0].song.title).toBe('Test Arcade Track');

    player.stepFrame(120, undefined, true);
    expect(hudRenderSpy).toHaveBeenCalledTimes(2);
    expect(hudRenderSpy.mock.calls[1][0].curFrame).toBeCloseTo(120, 4);

    el.remove();
  });

  it.each([false, true])('stops on skill failure outside practice loops (loop=%s)', async practice => {
    const player = createMuniPlayer(document.createElement('div'), {
      mode: 'play', enableKeyboard: false, enableCanvasPointer: false,
    });
    let tick: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    try {
      player.setSkill('104003');
      const taps = Array.from({ length: 12 }, (_, i) => 'TAP\t' + (i + 1) + '\t0\t0\t4');
      await player.load(SAMPLE_C2S.slice(0, SAMPLE_C2S.indexOf('TAP\t')) + taps.join('\n'));
      if (practice) player.setLoopRange(0, 23000);
      const audio = player.getAudioEngine();
      const cue = vi.spyOn(audio, 'playCue');
      const ended = vi.fn();
      player.on('ended', ended);
      await player.play();
      const pause = vi.spyOn(audio, 'pause');
      const now = performance.now();
      audio.getClock().startWallClock(20000, now);
      tick!(now + 200);
      expect(player.getSnapshot()).toMatchObject({ skillFailed: true, judgedCount: 10 });
      expect(pause).toHaveBeenCalledTimes(practice ? 0 : 1);
      expect(ended).not.toHaveBeenCalled();
      const frozen = player.getSnapshot().curFrame;
      tick!(now + 3200);
      expect(player.getState()).toBe('playing');
      tick!(now + 3550);
      expect(ended).toHaveBeenCalledTimes(practice ? 0 : 1);
      expect(player.getState()).toBe(practice ? 'playing' : 'ended');
      if (!practice) expect(player.getSnapshot().curFrame).toBe(frozen);
      expect(cue.mock.calls.some(([slot]) => slot === 'resultAllJustice' || slot === 'resultFullCombo')).toBe(false);
    } finally {
      player.destroy();
      vi.unstubAllGlobals();
    }
  });

  it('triggers resultAllJustice fanfare once when snapshot.finished transitions false -> true during playback', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const player = createMuniPlayer(container, {
      mode: 'autoplay',
      enableKeyboard: false,
      enableCanvasPointer: false,
    });
    await player.load(SAMPLE_C2S);

    const playCueSpy = vi.spyOn(player.getAudioEngine(), 'playCue');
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
      const now0 = performance.now();
      player.getAudioEngine().getClock().startWallClock(1900, now0);
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 250);
      expect(playCueSpy).not.toHaveBeenCalledWith('resultAllJustice', expect.anything());

      // Advance past final note -> snapshot.finished transitions false -> true with lamp 'AJC'
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 3000);
      expect(playCueSpy).toHaveBeenCalledWith('resultAllJustice', expect.anything(), 0.05);
      const callCount = playCueSpy.mock.calls.filter((c) => c[0] === 'resultAllJustice').length;
      expect(callCount).toBe(1);

      // Additional frame while still finished must NOT re-trigger fanfare
      if (queuedCb) (queuedCb as FrameRequestCallback)(now0 + 3200);
      const callCountAfter = playCueSpy.mock.calls.filter((c) => c[0] === 'resultAllJustice').length;
      expect(callCountAfter).toBe(1);
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
      player.destroy();
      container.remove();
    }
  });

  it('leads into the song by the HUD start sequence unless `songIntro` is off or a loop is set', async () => {
    const leadFor = async (songIntro: boolean, loop = false) => {
      const container = document.createElement('div');
      const player = createMuniPlayer(container, { songIntro });
      await player.load(SAMPLE_C2S);
      const inner = player as unknown as {
        arcadeHudVisible: boolean;
        hudRenderer: { introLeadMs: number } | null;
        introLeadMs(): number;
      };
      inner.arcadeHudVisible = true;
      inner.hudRenderer = { introLeadMs: 3750 };
      if (loop) player.setLoopRange(0, 1000);
      const lead = inner.introLeadMs();
      inner.hudRenderer = null;
      player.destroy();
      return lead;
    };
    expect(await leadFor(true)).toBe(3750);
    expect(await leadFor(false)).toBe(0);
    expect(await leadFor(true, true)).toBe(0);
  });
});

it('keeps a field-info choice made before connection and follows later attributes', () => {
  defineMuniPlayer();
  const el = document.createElement('muni-player') as MuniPlayerElement;
  el.setFieldInfoMode('BORDER_SS');
  document.body.appendChild(el);
  try {
    expect(el.player!.getFieldInfoMode()).toBe('BORDER_SS');
    el.setAttribute('field-info', 'score_minus');
    expect(el.player!.getFieldInfoMode()).toBe('SCORE_MINUS');
    el.removeAttribute('field-info');
    expect(el.player!.getFieldInfoMode()).toBe('COMBO');
  } finally {
    el.remove();
  }
});

it('advances the field during a skip while holding the terminal snapshot', async () => {
  let tick: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const player = createMuniPlayer(document.createElement('div'), {
    mode: 'play', enableKeyboard: false, enableCanvasPointer: false,
  });
  try {
    player.setPlayOptions({ trackSkip: 'S' });
    await player.load(SAMPLE_C2S);
    const audio = player.getAudioEngine();
    const play = vi.spyOn(audio, 'play');
    const cue = vi.spyOn(audio, 'playCue');
    const frames: number[] = [];
    const renderer = player.getRenderer();
    const render = renderer.render.bind(renderer);
    vi.spyOn(renderer, 'render').mockImplementation((state) => {
      frames.push(state.curFrame);
      render(state);
    });
    const ended = vi.fn();
    player.on('ended', ended);
    await player.play();
    const now = performance.now();
    audio.getClock().startWallClock(2300, now);
    tick!(now + 20);
    expect(player.getSnapshot()).toMatchObject({ trackSkipped: true, skillFailed: true, judgedCount: 1 });
    const finish = player.getSnapshot().finishFrame!;
    expect(frames.at(-1)).toBe(finish);
    tick!(now + 1020);
    expect(frames.at(-1)).toBeCloseTo(finish + 60);
    expect(player.getSnapshot()).toMatchObject({ finishFrame: finish, judgedCount: 1 });
    player.pause();
    await player.play();
    expect(play).toHaveBeenCalledTimes(1);
    tick!(performance.now() + 2100);
    expect(ended).not.toHaveBeenCalled();
    player.seek(0);
    expect(player.getSnapshot()).toMatchObject({ trackSkipped: false, skillFailed: false });
    expect(play).toHaveBeenCalledTimes(2);
    expect(cue.mock.calls.filter(([name]) => name === 'trackSkip')).toHaveLength(1);
    cue.mockClear();
    player.stop();
    await player.play();
    const t = performance.now();
    audio.getClock().startWallClock(2300, t);
    tick!(t);
    tick!(t + 2999);
    expect(cue.mock.calls.filter(([slot]) => slot === 'resultFailed')).toHaveLength(0);
    tick!(t + 3001);
    expect(cue.mock.calls.filter(([slot]) => slot === 'resultFailed')).toHaveLength(0);
    tick!(t + 3333);
    expect(ended).not.toHaveBeenCalled();
    tick!(t + 3334);
    expect(ended).toHaveBeenCalledOnce();
    expect(ended.mock.calls[0][0].snapshot.lamp).toBe('NONE');
    expect(cue.mock.calls.filter(([name]) => name === 'trackSkip')).toHaveLength(1);
    expect(cue.mock.calls.filter(([slot]) => slot === 'resultFailed')).toHaveLength(1);
    expect(cue.mock.calls.some(([name]) => name === 'resultSuccess' || name === 'skillPenalty')).toBe(false);
  } finally {
    player.destroy();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])('applies stage setup only with a scheduled skill window (songIntro=%s)', async songIntro => {
  const hudRenderer = {
    setVisible() {}, setAssetPack() {}, isVisible: () => true, reset() {}, dispose() {}, render() {}, resize() {},
    introLeadMs: 487 * 1000 / 60, hasSkillIntro: true,
  };
  const player = createMuniPlayer(document.createElement('div'), {
    mode: 'play', songIntro, hudRenderer, arcadeHudVisible: true, enableKeyboard: false, enableCanvasPointer: false,
  });
  try {
    player.setSkill('104003');
    await player.load(SAMPLE_C2S);
    const render = vi.spyOn(player.getRenderer(), 'render');
    const hud = vi.spyOn(player.getHudRenderer()!, 'render');
    player.stepFrame(0);
    expect(render.mock.calls[0][0].openingSkillWindow).toBe(songIntro);
    player.setSkill(null);
    player.stepFrame(260);
    expect(render.mock.calls.at(-1)![0].openingSkillWindow).toBe(false);
    expect(hud.mock.calls.at(-1)![0].resultAt).toBeCloseTo(240 + 198);
  } finally {
    player.destroy();
  }
});

it('starts skill groups once per phase and plays success on the result transition', async () => {
  let tick: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const hudRenderer = {
    setVisible() {}, setAssetPack() {}, isVisible: () => true, reset() {}, dispose() {}, render() {}, resize() {},
    introLeadMs: 487 * 1000 / 60, hasSkillIntro: true,
  };
  const player = createMuniPlayer(document.createElement('div'), {
    mode: 'autoplay', hudRenderer, arcadeHudVisible: true, enableKeyboard: false, enableCanvasPointer: false,
  });
  try {
    player.setSkill('100013');
    await player.load(SAMPLE_C2S);
    const audio = player.getAudioEngine();
    const cue = vi.spyOn(audio, 'playCue');
    const count = (name: string) => cue.mock.calls.filter(([slot]) => slot === name).length;
    await player.play();
    const t = performance.now();
    audio.getClock().startWallClock(-hudRenderer.introLeadMs, t);
    tick!(t + 499);
    expect(count('skillIn')).toBe(0);
    tick!(t + 501);
    tick!(t + 600);
    expect(count('skillIn')).toBe(1);
    const finish = t + hudRenderer.introLeadMs + 4500;
    tick!(finish);
    expect(player.getSnapshot()).toMatchObject({ finished: true, cleared: true, afterSkillCount: 3 });
    const at = (age: number) => tick!(finish + age * 1000 / 60);
    at(358.9);
    expect(count('skillAfter')).toBe(0);
    at(359.1);
    at(360);
    expect(count('skillAfter')).toBe(1);
    at(588.9);
    expect(count('resultSuccess')).toBe(0);
    at(589.1);
    at(650);
    expect(count('resultSuccess')).toBe(1);
    expect(player.getState()).toBe('playing');
    at(654.1);
    expect(player.getState()).toBe('ended');
  } finally {
    player.destroy();
    vi.unstubAllGlobals();
  }
});

it('requests the failure cue once on an ordinary uncleared result', async () => {
  let tick: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { tick = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const player = createMuniPlayer(document.createElement('div'), {
    mode: 'play', enableKeyboard: false, enableCanvasPointer: false,
  });
  try {
    await player.load(SAMPLE_C2S);
    const audio = player.getAudioEngine();
    const cue = vi.spyOn(audio, 'playCue');
    await player.play();
    const t = performance.now();
    audio.getClock().startWallClock(4500, t);
    tick!(t);
    expect(player.getSnapshot()).toMatchObject({ finished: true, cleared: false, skillFailed: false });
    expect(cue.mock.calls.some(([slot]) => slot === 'resultFailed')).toBe(false);
    tick!(t + 6000);
    expect(cue.mock.calls.filter(([slot]) => slot === 'resultFailed')).toHaveLength(1);
    expect(cue.mock.calls.some(([slot]) => slot === 'resultSuccess')).toBe(false);
  } finally {
    player.destroy();
    vi.unstubAllGlobals();
  }
});
