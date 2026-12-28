import { EMPTY_SLIDE_DEMO, prepareSlideDemo, type SlideDemoRequest } from './chart-overview-slide-demo.js';

self.onmessage = ({ data }: MessageEvent<SlideDemoRequest>) => {
  let demo;
  try {
    demo = prepareSlideDemo(data);
  } catch {
    demo = EMPTY_SLIDE_DEMO;
  }
  self.postMessage(demo);
};
