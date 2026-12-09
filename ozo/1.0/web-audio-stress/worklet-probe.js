// AudioWorkletProcessor probe: records process() callback timing for dropout heuristics.
class StressProbeProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.last = 0;
    this.count = 0;
    this.sumMs = 0;
    this.maxMs = 0;
    this.jitterSumMs = 0;
    this.jitterMaxMs = 0;
    this.dropouts = 0;
    // ~128 frames at 48k ≈ 2.667 ms expected quantum
    this.expectedMs = (128 / sampleRate) * 1000;
    this.port.onmessage = (e) => {
      if (e.data?.type === 'flush') {
        this.port.postMessage({
          type: 'stats',
          callbacks: this.count,
          processMeanMs: this.count ? this.sumMs / this.count : 0,
          processMaxMs: this.maxMs,
          jitterMeanMs: this.count > 1 ? this.jitterSumMs / (this.count - 1) : 0,
          jitterMaxMs: this.jitterMaxMs,
          dropouts: this.dropouts,
          expectedMs: this.expectedMs,
          sampleRate,
        });
      }
    };
  }

  process(_inputs, outputs) {
    const wall0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const t0 = currentTime * 1000; // AudioContext time in ms
    if (this.last > 0) {
      const period = t0 - this.last;
      const jitter = Math.abs(period - this.expectedMs);
      this.jitterSumMs += jitter;
      if (jitter > this.jitterMaxMs) this.jitterMaxMs = jitter;
      if (period > this.expectedMs * 2) this.dropouts += 1;
    }
    this.last = t0;
    this.count += 1;
    const out = outputs[0];
    if (out && out[0]) out[0][0] = 0;
    if (wall0) {
      const cost = performance.now() - wall0;
      this.sumMs += cost;
      if (cost > this.maxMs) this.maxMs = cost;
    }
    return true;
  }
}

registerProcessor('stress-probe', StressProbeProcessor);
