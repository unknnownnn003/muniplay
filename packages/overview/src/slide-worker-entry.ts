import { slideWorkerSession, type SlideWorkerRequest } from './slide-worker.js';

const run = slideWorkerSession();
self.onmessage = (event: MessageEvent<SlideWorkerRequest>) => {
  const reply = run(event.data);
  if (reply) self.postMessage(reply);
};
