// Synchronous workloads. Exclude descheduling and other Vitest workers from both samples.
// Older Node releases only have the process-wide CPU clock.
const usage = process.threadCpuUsage ?? process.cpuUsage;

function cpuUs(): number {
  const { user, system } = usage();
  return user + system;
}

// Independent, fixed-size numerical loop. Keep the peak observable. Batch the
// reference so the ~4 ms accounting tick on some Linux hosts is small by comparison.
function reference(): number {
  const input = Float32Array.from({ length: 1 << 20 }, (_, i) => (i % 1024) / 512 - 1);
  const output = new Float32Array(input.length);
  function pass() {
    let peak = 0;
    for (let i = 0; i < input.length; i++) {
      const x = input[i];
      const y = x / (1 + Math.abs(x));
      output[i] = y;
      peak = Math.max(peak, Math.abs(y));
    }
    if (peak !== 0.5 || output[0] !== -0.5) throw new Error('Invalid reference computation');
  }
  for (let i = 0; i < 8; i++) pass();
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const start = cpuUs();
    for (let j = 0; j < 32; j++) pass();
    samples.push((cpuUs() - start) / 32);
  }
  return samples.sort((a, b) => a - b)[1];
}

// The reference pass measured 1.36–1.41 ms of CPU on the calibration host
// (Node 24 x64). Round up to the next half millisecond to keep the old
// budgets conservative. The tests compare ratios, with no elapsed-time gate.
export function workBudget(previousMs: number): number {
  return previousMs / 1.5;
}

let unit: number | undefined;
export function measureWork<T>(run: () => T, attempts = 1, batch = 1) {
  unit ??= reference();
  let value!: T;
  let best = Infinity;
  for (let i = 0; i < attempts; i++) {
    const start = cpuUs();
    for (let j = 0; j < batch; j++) value = run();
    best = Math.min(best, (cpuUs() - start) / batch);
  }
  if (!(unit > 0)) throw new Error('CPU clock unavailable');
  return { value, passes: best / unit };
}
