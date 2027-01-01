/**
 * Stands in for the live `AudioContext` during a video export. The caller moves `currentTime` by hand, every
 * sound is scheduled at that time, and `render()` mixes them all at the end.
 */
export class OfflineTimeline {
  /** Seconds since the start of the export. */
  currentTime = 0;
  readonly state = 'running';
  readonly destination: AudioNode;
  private readonly ctx: OfflineAudioContext;

  constructor(seconds: number, sampleRate = 48_000) {
    this.ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * sampleRate)), sampleRate);
    this.destination = this.ctx.destination;
  }

  /** The part of `AudioContext` that `AudioEngine` uses outside pitch-preserved playback. */
  get context(): AudioContext {
    return this as unknown as AudioContext;
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  createGain(): GainNode {
    return this.ctx.createGain();
  }

  createBufferSource(): AudioBufferSourceNode {
    return this.ctx.createBufferSource();
  }

  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
    return this.ctx.createBuffer(channels, length, sampleRate);
  }

  decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(data);
  }

  async close(): Promise<void> {}

  render(): Promise<AudioBuffer> {
    return this.ctx.startRendering();
  }
}
