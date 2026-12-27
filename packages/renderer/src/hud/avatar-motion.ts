import type { SimulationSnapshot } from '@muniplay/core';
import type { HudLayoutMetadata } from '../types.js';
import { AVATAR_PLAY_FRAME, playingHudStartFrame } from './flow.js';
import { sampleClipTrack } from './clip-player.js';

type Motions = NonNullable<HudLayoutMetadata['avatarMotions']>;
type Pose = Motions[string];

function sample(keys: number[], frame: number): number {
  const period = keys[0];
  return sampleClipTrack(keys, period ? frame % period : frame, 1);
}

/** Single-player Playing_01. The avatar uses current combo, not MAX COMBO. */
export class AvatarMotion {
  private action = '';
  private start = 0;
  private last = -Infinity;
  private misses = 0;
  private readonly returnFrames = new Array<number>(256);
  private returnHead = 0;
  private returnEnd = 0;
  get currentAction(): string { return this.action; }
  get startFrame(): number { return this.start; }
  localFrame = 0;
  x = 0;
  y = 0;
  roll = 0;
  knee = 120;
  kneeAngle = 0;
  foot0 = 0;
  foot1 = 0;
  arm0 = 0;
  arm1 = 0;
  crest = 0;
  faceX = 0;
  faceY = 0;

  reset(): void {
    this.last = -Infinity;
    this.action = '';
    this.misses = 0;
    this.returnHead = this.returnEnd = 0;
    this.localFrame = 0;
  }

  update(motions: Motions, frame: number, snapshot: SimulationSnapshot,
    start = playingHudStartFrame(!!snapshot.startSkillCount),
  ): void {
    if (frame < this.last) this.reset();
    const first = this.last === -Infinity;
    this.last = frame;
    const misses = snapshot.counts.mis;
    // 0xd0b792..0xd0b893 chooses using the previous slot. The queue at
    // 0xc5df37..0xc5e013 then drains all due entries in insertion order.
    // Each MISS owns a delayed Play_04, even when another MISS restarts it.
    if (snapshot.skillFailed) {
      this.returnHead = this.returnEnd = 0;
      this.select('death', frame);
    } else if (frame < AVATAR_PLAY_FRAME && motions.idle) {
      // d084fb queues slot 18 once. c5e01b..62 restores slot 0 on completion.
      // Absolute origins also work for a seek into either clip or an old pack.
      if (frame < start) {
        this.action = '';
        this.localFrame = 0;
        this.misses = misses;
        return;
      }
      const idle = start + (motions.start?.length ?? 0);
      this.action = frame < idle ? 'start' : 'idle';
      this.start = frame < idle ? start : idle;
    } else {
      const miss = !first && misses !== this.misses;
      let requested = '';
      if (!miss && this.action !== 'miss' && snapshot.totalCount) {
        const ratio = Math.floor(snapshot.combo * 100 / snapshot.totalCount);
        requested = ratio < 25 ? 'play04' : ratio < 50 ? 'play00' : ratio < 75 ? 'play01' : 'play02';
        if (this.action === requested) requested = '';
      }
      while (this.returnHead < this.returnEnd && this.returnFrames[this.returnHead] <= frame) {
        this.select('play04', this.returnFrames[this.returnHead++]);
      }
      if (this.returnHead === this.returnEnd) this.returnHead = this.returnEnd = 0;
      if (miss) {
        this.action = 'miss';
        this.start = frame;
        // Reuse the queue backing store even across separated bursts of misses.
        if (this.returnEnd === this.returnFrames.length && this.returnHead > 0) {
          this.returnFrames.copyWithin(0, this.returnHead, this.returnEnd);
          this.returnEnd -= this.returnHead;
          this.returnHead = 0;
        }
        this.returnFrames[this.returnEnd++] = frame + motions.miss.length;
      } else if (requested) {
        const fromIntro = this.action === 'start' || this.action === 'idle' || (first && frame < 0);
        this.select(requested, fromIntro && requested === 'play04' && !misses && !snapshot.combo
          ? AVATAR_PLAY_FRAME : frame);
      } else if (!this.action) {
        this.select('idle', frame);
      }
    }
    this.misses = misses;
    const pose: Pose = motions[this.action];
    const t = (frame - this.start) % pose.length;
    this.localFrame = t;
    this.x = sample(pose.x, t);
    this.y = sample(pose.y, t);
    // Match the 2D clip rotation convention for compact packs.
    this.roll = -sample(pose.roll, t);
    this.knee = sample(pose.knee, t);
    this.kneeAngle = -sample(pose.kneeAngle, t);
    this.foot0 = -sample(pose.foot0, t);
    this.foot1 = -sample(pose.foot1, t);
    this.arm0 = -sample(pose.arm0, t);
    this.arm1 = -sample(pose.arm1, t);
    this.crest = -sample(pose.crest, t);
    this.faceX = sample(pose.faceX, t);
    this.faceY = sample(pose.faceY, t);
  }

  private select(action: string, frame: number): void {
    if (this.action === action) return;
    this.action = action;
    this.start = frame;
  }
}
