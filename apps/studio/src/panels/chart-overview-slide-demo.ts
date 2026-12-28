import {
  MS_PER_FRAME, buildSlideGuide, sampleSlideGuideMask, type ChartData, type NoteData, type SlideGuide, type SlideGuideOptions,
} from '@muniplay/core';

export interface SlideDemoRequest {
  chart: Pick<ChartData, 'header' | 'judgeTicks'>;
  note: NoteData;
  playOptions: NonNullable<SlideGuideOptions['playOptions']>;
}

export interface SlideDemo {
  guide: SlideGuide;
  firstSample: number;
  keys: Uint16Array;
}

export const SLIDE_DEMO_SAMPLE_MS = MS_PER_FRAME / 2;
export const EMPTY_SLIDE_DEMO: SlideDemo = {
  guide: { status: 'unresolved', possible: false, verified: false, hand: [], steps: [], lanes: [],
    tolerance: null, bodyTolerance: null },
  firstSample: 0,
  keys: new Uint16Array(0),
};

export function prepareSlideDemo({ chart, note, playOptions }: SlideDemoRequest): SlideDemo {
  const guide = buildSlideGuide(chart, note, { playOptions });
  if (guide.status !== 'ready') return { ...EMPTY_SLIDE_DEMO, guide };
  const dt = SLIDE_DEMO_SAMPLE_MS;
  let first = Math.floor(guide.hand[0].ms / dt);
  const last = Math.ceil(guide.hand[guide.hand.length - 1].ms / dt);
  for (const lane of guide.lanes) first = Math.min(first, Math.floor(lane.prepareFromMs / dt));
  const prepare = new Uint16Array(last - first + 1);
  const contact = new Uint16Array(prepare.length);
  const waiting = new Uint16Array(prepare.length);
  for (const lane of guide.lanes) {
    const bit = 1 << lane.lane;
    const prepareEnd = Math.min(last, Math.floor(lane.prepareToMs / dt + 1e-9));
    const contactEnd = Math.min(last, Math.floor(lane.contactToMs / dt + 1e-9));
    const prepareStart = Math.ceil(lane.prepareFromMs / dt - 1e-9);
    const contactStart = Math.ceil(lane.contactFromMs / dt - 1e-9);
    for (let i = prepareStart; i <= prepareEnd; i++) prepare[i - first] |= bit;
    for (let i = prepareStart; i <= prepareEnd && i < contactStart; i++) waiting[i - first] |= bit;
    for (let i = contactStart; i <= contactEnd; i++) contact[i - first] |= bit;
  }

  const keys = new Uint16Array(prepare.length * 3);
  let armed = 0;
  let accepted = 0;
  for (let i = 0; i < prepare.length; i++) {
    const held = sampleSlideGuideMask(guide.hand, (first + i) * dt);
    const canPress = armed & ~held & prepare[i] & contact[i];
    // An empty key arms for the next sample. A valid press can stay held.
    armed = (armed | (accepted & held) | ~held) & prepare[i];
    accepted = armed & held & contact[i];
    keys[3 * i] = held;
    keys[3 * i + 1] = accepted | canPress;
    keys[3 * i + 2] = waiting[i] & ~contact[i];
  }
  return { guide, firstSample: first, keys };
}
