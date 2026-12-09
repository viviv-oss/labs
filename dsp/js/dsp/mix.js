/** Sum N planar channels into one bus with per-channel gains. Pure. */
export function mixToBus(inputs, gains, frames, channels, out = new Float32Array(frames)) {
  out.fill(0);
  for (let c = 0; c < channels; c++) {
    const g = gains[c];
    const base = c * frames;
    for (let i = 0; i < frames; i++) out[i] += inputs[base + i] * g;
  }
  return out;
}

/** Linear wet/dry: out = dry*(1-mix) + wet*mix. */
export function wetDry(dry, wet, mix, out = new Float32Array(dry.length)) {
  const m = Math.min(1, Math.max(0, mix));
  for (let i = 0; i < dry.length; i++) out[i] = dry[i] * (1 - m) + wet[i] * m;
  return out;
}

/** Block RMS and peak. */
export function blockMeter(samples) {
  let ss = 0, peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    ss += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
  }
  return { rms: Math.sqrt(ss / Math.max(1, samples.length)), peak };
}
