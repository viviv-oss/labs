/**
 * High-resolution timing helpers for CPU and GPU runs.
 */

export function nowMs() {
  return performance.now();
}

/** Run `fn` `warmup` + `iters` times; return mean of the timed iterations. */
export async function timeAsync(fn, { warmup = 1, iters = 3 } = {}) {
  for (let i = 0; i < warmup; i++) await fn();
  const samples = [];
  for (let i = 0; i < iters; i++) {
    const t0 = nowMs();
    await fn();
    samples.push(nowMs() - t0);
  }
  return summarize(samples);
}

export function timeSync(fn, { warmup = 1, iters = 3 } = {}) {
  for (let i = 0; i < warmup; i++) fn();
  const samples = [];
  for (let i = 0; i < iters; i++) {
    const t0 = nowMs();
    fn();
    samples.push(nowMs() - t0);
  }
  return summarize(samples);
}

/**
 * GPU wall-clock including queue submit + onSubmittedWorkDone.
 * For fair comparison with CPU (end-to-end usable result).
 */
export async function timeGpu(device, buildCommands, { warmup = 1, iters = 3 } = {}) {
  const runOnce = async () => {
    const encoder = device.createCommandEncoder();
    buildCommands(encoder);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  };
  return timeAsync(runOnce, { warmup, iters });
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const median = sorted[Math.floor(sorted.length / 2)];
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  return { mean, median, min, max, samples, ms: mean };
}

export function formatMs(ms) {
  if (ms < 0.01) return `${(ms * 1000).toFixed(2)} µs`;
  if (ms < 1) return `${ms.toFixed(3)} ms`;
  if (ms < 1000) return `${ms.toFixed(2)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatRate(value, unit) {
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)} T${unit}`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)} G${unit}`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)} M${unit}`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)} K${unit}`;
  return `${value.toFixed(2)} ${unit}`;
}

export function speedup(cpuMs, gpuMs) {
  if (!gpuMs || gpuMs <= 0) return 0;
  return cpuMs / gpuMs;
}
