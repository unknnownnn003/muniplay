import { DEFAULT_PLAY_OPTIONS, type ChartData } from '@muniplay/core';
import { loadGameAssetPack, type GameAssetPack } from '@muniplay/renderer';
import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat,
  canEncodeVideo, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, type AudioCodec, type VideoCodec,
} from 'mediabunny';
import type { AudioSourceInput } from './audio/index.js';
import { OfflineTimeline } from './audio/offline-timeline.js';
import { MuniPlayer, readChart, type ChartSourceInput, type MuniPlayerOptions } from './player.js';

/** Player settings that make sense without a page or a live listener. */
export type VideoPlayerOptions = Omit<MuniPlayerOptions,
  'hudCanvas' | 'hudRenderer' | 'assetPack' | 'renderer' | 'timeline' | 'maxDpr' | 'snapCanvasToDevicePixels' | 'fixedFrame' |
  'lazyHudSurface' | 'autoResult' | 'enableKeyboard' | 'keyboardBindings' | 'enableCanvasPointer' | 'canvasTouchSurface' |
  'canvasTouchTestSurface' | 'touchAirOptions' | 'touchStroke' | 'pitchMode' | 'hudSongInfo'>;

export interface VideoExportOptions {
  /** Address, text or parsed chart. */
  chart: ChartSourceInput;
  /** Leave out for note sounds alone. */
  music?: AudioSourceInput | null;
  /** Address of a game asset folder, or a loaded pack that no other player has used. */
  assets?: string | GameAssetPack | null;
  /**
   * Start of the clip in chart time. Leave out to start with the song, including the opening when the arcade HUD
   * is shown.
   */
  startMs?: number;
  /** End of the clip in chart time. Leave out to go on until the song is over. */
  endMs?: number;
  /** Even number of pixels. Default 1920. */
  width?: number;
  /** Even number of pixels. Default 1080. */
  height?: number;
  /** Default 60. */
  fps?: number;
  format?: 'mp4' | 'webm';
  /** Bits per second. Defaults to 0.1 bit per pixel, about 12 Mbit/s for 1080p at 60 fps. */
  videoBitrate?: number;
  /** Settings of the player. Autoplay unless `mode` says otherwise. */
  player?: VideoPlayerOptions;
  /**
   * Called once the chart is loaded, for everything that has a method instead of an option: `setHudSongInfo`,
   * `setJudgeRanges`, `setSkill`, `setMode('replay', replay)` and so on.
   */
  configure?: (player: MuniPlayer) => void | Promise<void>;
  /** From 0 to 1. */
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

export interface VideoExportResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationMs: number;
  readonly videoCodec: VideoCodec;
  readonly audioCodec: AudioCodec;
}

/** Simulation steps per second. Sounds start on a step, so this bounds how late they can be. */
const STEP_HZ = 240;
/** Opening and closing sequences that the chart's own length does not cover. */
const SEQUENCE_MS = 30_000;
/** The player's own tail after the last note. Only used to estimate progress. */
const TAIL_MS = 4_500;
const AUDIO_BITRATE = 192_000;

function checkNumbers(width: number, height: number, fps: number, startMs?: number, endMs?: number): void {
  for (const [name, value] of Object.entries({ width, height })) {
    if (!Number.isInteger(value) || value < 2 || value % 2) throw new RangeError(`${name} must be an even number of pixels.`);
  }
  if (!Number.isFinite(fps) || fps < 1 || fps > 240) throw new RangeError('fps must be between 1 and 240.');
  for (const [name, value] of Object.entries({ startMs, endMs })) {
    if (value !== undefined && !Number.isFinite(value)) throw new RangeError(`${name} must be a number.`);
  }
  if (endMs !== undefined && endMs <= (startMs ?? 0)) throw new RangeError('endMs must be later than startMs.');
}

async function decodeMusic(source: AudioSourceInput, signal?: AbortSignal): Promise<AudioBuffer> {
  if (source instanceof AudioBuffer) return source;
  let data: ArrayBuffer;
  if (typeof source === 'string') {
    const response = await fetch(source, { signal });
    if (!response.ok) throw new Error(`Failed to fetch music from "${source}": ${response.status}`);
    data = await response.arrayBuffer();
  } else {
    data = source instanceof Blob ? await source.arrayBuffer() : source.slice(0);
  }
  return new OfflineTimeline(0).decodeAudioData(data);
}

async function loadAssets(source: string | GameAssetPack | null | undefined): Promise<GameAssetPack | null> {
  if (typeof source !== 'string') return source ?? null;
  const pack = await loadGameAssetPack(source, { streamWebGL: true });
  if (!pack) throw new Error(`Failed to load the game assets from "${source}".`);
  return pack;
}

/** The HUD draws an image, so an address has to be loaded first. */
async function loadJacket(player: MuniPlayer, chart: ChartData, signal?: AbortSignal): Promise<void> {
  const { jacketUrl, jacketImage } = player.getHudSongInfo();
  // The file named in a chart is relative to that chart and may not be published.
  if (jacketImage || !jacketUrl || jacketUrl === chart.header.jacketFile) return;
  const response = await fetch(jacketUrl, { signal });
  if (!response.ok) throw new Error(`Failed to fetch the jacket from "${jacketUrl}": ${response.status}`);
  player.setHudSongInfo({ jacketImage: await createImageBitmap(await response.blob()) });
}

function cut(buffer: AudioBuffer, seconds: number): AudioBuffer {
  const { numberOfChannels, sampleRate } = buffer;
  const length = Math.min(buffer.length, Math.max(1, Math.round(seconds * sampleRate)));
  const result = new AudioBuffer({ length, numberOfChannels, sampleRate });
  for (let channel = 0; channel < numberOfChannels; channel++) {
    result.copyToChannel(buffer.getChannelData(channel).subarray(0, length), channel);
  }
  return result;
}

/**
 * Renders a chart, or a part of it, to a video file. Pictures and sound follow the clock of the file, so a slow
 * device takes longer but drops nothing. Needs a browser with WebCodecs, in a page rather than a worker.
 */
export async function exportVideo(options: VideoExportOptions): Promise<VideoExportResult> {
  const { startMs, endMs, width = 1920, height = 1080, fps = 60, format = 'mp4', signal } = options;
  checkNumbers(width, height, fps, startMs, endMs);
  signal?.throwIfAborted();
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined') {
    throw new Error('This browser cannot encode video. WebCodecs and a secure context (HTTPS or localhost) are required.');
  }

  const bitrate = options.videoBitrate ?? Math.round(width * height * fps * 0.1);
  const mp4 = format === 'mp4';
  const [videoCodec, audioCodec] = await Promise.all([
    getFirstEncodableVideoCodec(mp4 ? ['avc', 'hevc', 'av1', 'vp9'] : ['vp9', 'av1', 'vp8'], { width, height, bitrate }),
    getFirstEncodableAudioCodec(mp4 ? ['aac', 'opus'] : ['opus'], { numberOfChannels: 2, sampleRate: 48_000, bitrate: AUDIO_BITRATE }),
  ]);
  if (!videoCodec || !audioCodec) throw new Error(`This browser cannot encode ${format} at ${width}×${height}.`);

  // Chrome's hardware encoder refuses the pictures of some graphics backends, such as Vulkan on Windows.
  const hardwareAcceleration = await canEncodeVideo(videoCodec, { width, height, bitrate, hardwareAcceleration: 'prefer-software' })
    ? 'prefer-software' : 'no-preference';

  const [chart, music, pack] = await Promise.all([
    readChart(options.chart, options.player?.playOptions?.susAirDownDirMode ?? DEFAULT_PLAY_OPTIONS.susAirDownDirMode),
    options.music ? decodeMusic(options.music, signal) : null,
    loadAssets(options.assets),
  ]);
  signal?.throwIfAborted();

  const rate = Math.max(0.25, Math.min(2, options.player?.playbackRate ?? 1));
  const songEnd = Math.max(chart.finalMsec, (music?.duration ?? 0) * 1000);
  const latestEnd = endMs ?? songEnd + SEQUENCE_MS;
  const timeline = new OfflineTimeline((latestEnd - (startMs ?? -SEQUENCE_MS)) / 1000 / rate);

  const player = new MuniPlayer(document.createElement('canvas'), {
    quality: 'high',
    mode: 'autoplay',
    ...options.player,
    // Zero asks for the song itself, without the opening before it.
    ...(startMs === 0 ? { songIntro: false } : {}),
    hudCanvas: document.createElement('canvas'),
    assetPack: pack,
    autoResult: false,
    enableKeyboard: false,
    enableCanvasPointer: false,
    maxDpr: 1,
    pitchMode: 'varispeed',
    timeline,
  });
  let output: Output<Mp4OutputFormat | WebMOutputFormat, BufferTarget> | undefined;
  try {
    player.resize(width, height, 1);
    const sounds = pack?.manifest?.seManifest;
    if (sounds && !await player.loadSePackManifest(`${pack.baseUrl}/${sounds}`)) {
      throw new Error('Failed to load the sounds of the game assets.');
    }
    await player.load(chart, music, signal);
    await options.configure?.(player);
    if (player.getAudioEngine().getPlaybackRate() !== rate) throw new Error('Set the playback rate in `player`, not in `configure`.');
    await loadJacket(player, chart, signal);
    if (startMs !== undefined) player.seek(startMs);
    await player.play();
    const from = player.getAudioEngine().getMediaMs();
    const frameCount = (until: number) => Math.max(1, Math.round((until - from) / 1000 / rate * fps));
    const frames = frameCount(latestEnd);
    const expected = endMs === undefined ? frameCount(songEnd + TAIL_MS) : frames;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target: new BufferTarget() });
    const pictures = new CanvasSource(canvas, { codec: videoCodec, bitrate, hardwareAcceleration });
    const sound = new AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE });
    output.addVideoTrack(pictures, { frameRate: fps });
    output.addAudioTrack(sound);
    await output.start();

    const steps = Math.ceil(STEP_HZ / fps);
    let frame = 0;
    for (; frame < frames; frame++) {
      signal?.throwIfAborted();
      let playing = true;
      for (let step = frame ? 1 : steps; playing && step <= steps; step++) {
        timeline.currentTime = frame ? (frame - 1 + step / steps) / fps : 0;
        playing = player.stepOffline(step === steps);
      }
      if (!playing) break;
      player.drawTo(ctx, width, height);
      await pictures.add(frame / fps, 1 / fps);
      options.onProgress?.(Math.min(0.99, (frame + 1) / expected));
    }
    pictures.close();
    const seconds = frame / fps;
    await sound.add(cut(await timeline.render(), seconds));
    signal?.throwIfAborted();
    await output.finalize();
    options.onProgress?.(1);
    const blob = new Blob([output.target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' });
    return { blob, width, height, fps, durationMs: seconds * 1000, videoCodec, audioCodec };
  } catch (error) {
    if (output && (output.state === 'started' || output.state === 'pending')) await output.cancel().catch(() => {});
    throw error;
  } finally {
    player.destroy();
  }
}
