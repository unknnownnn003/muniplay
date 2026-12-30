import { slideWorkerSession, type SlideWorkerRequest } from './chart-overview-slide-worker.js';

const run = slideWorkerSession();
self.onmessage = (event: MessageEvent<SlideWorkerRequest>) => {
  const reply = run(event.data);
  if (reply) self.postMessage(reply);
};
