/**
 * Peak / RMS from an AnalyserNode (strip meters).
 */

export interface MeterLevel {
  peak: number;
  rms: number;
}

const scratch = new Float32Array(128);

/** Linear 0..1 peak + rms from time-domain analyser data. */
export function readMeter(analyser: AnalyserNode): MeterLevel {
  const n = Math.min(scratch.length, analyser.fftSize);
  const buf = scratch.subarray(0, n);
  if (typeof analyser.getFloatTimeDomainData === 'function') {
    analyser.getFloatTimeDomainData(buf);
  } else {
    buf.fill(0);
  }
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = Math.abs(buf[i]!);
    if (v > peak) peak = v;
    sum += v * v;
  }
  const rms = buf.length ? Math.sqrt(sum / buf.length) : 0;
  return {
    peak: Math.min(1, peak),
    rms: Math.min(1, rms * 2.2),
  };
}
