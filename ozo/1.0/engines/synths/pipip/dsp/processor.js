// The chip engine's AudioWorklet and its sound core. Plain JavaScript with no imports, because a worklet module is
// loaded on its own. The sequencer (sequencer.ts) runs on the main thread a little ahead of time and posts each
// tick as { type: 'tick', frame, ch: ChanOut[] }; the core switches every channel to its new state at that exact
// frame. the project's numpy renderer renders the same ticks with numpy using the same maths, step for step.
//
// Per channel: a phase accumulator (pulse with polyBLEP edges, a 32-step 4-bit triangle, a smooth triangle, saw,
// a 32-step 4-bit wavetable, 8-bit samples) or the noise LFSR. Levels glide to each tick's value over about 1.5 ms,
// so ticks never click. C64-like ring and sync take the previous voice as the modulator; a Chamberlin state-variable
// low-pass serves the filter. The mix is panned, held at a lower sample rate and quantised to fewer bits if asked.

export const WAVE = { pulse: 0, triangle: 1, tri: 2, saw: 3, noise: 4, wave: 5, sample: 6 };
export const CHANNEL_GAIN = 0.3;
export const GLIDE_SECONDS = 0.0015;

/** The NES-style noise sequences: 15-bit LFSR, feedback from bit 1 (long) or bit 6 (short), output 1 or -1. */
export function lfsrSequence(short) {
  let r = 1;
  const out = [];
  const seen = new Map();
  for (let i = 0; i < 40000; i++) {
    if (seen.has(r)) return Float32Array.from(out.slice(seen.get(r)));
    seen.set(r, i);
    out.push(r & 1 ? -1 : 1);
    const fb = (r & 1) ^ ((r >> (short ? 6 : 1)) & 1);
    r = (r >> 1) | (fb << 14);
  }
  return Float32Array.from(out);
}

/** polyBLEP correction around a step at phase 0, for phase increment dt. */
export function blep(p, dt) {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** The NES-like 32-step triangle: 15 down to 0 and back up, on a 4-bit grid, as -1..1. */
export function tri4(p) {
  const s = Math.floor(p * 32) & 31;
  const v = s < 16 ? 15 - s : s - 16;
  return v / 7.5 - 1;
}

/** Quantise to `bits` (0 = off). */
export function crush(x, bits) {
  if (!bits) return x;
  const q = 2 ** (bits - 1);
  return Math.round(x * q) / q;
}

export class ChipCore {
  constructor(sr, channels) {
    this.sr = sr;
    this.n = channels;
    this.long = lfsrSequence(false);
    this.short = lfsrSequence(true);
    this.samples = [];
    this.tables = [];
    this.pans = new Array(channels).fill(0);
    this.bits = 0;
    this.rate = 0;
    this.gain = 1;
    /** Channels muted right now (true = silent); applied at once, gliding like any level change, so no click. */
    this.mute = [];
    this.frame = 0;
    this.held = [0, 0];
    this.queue = [];
    this.k = 1 - Math.exp(-1 / (sr * GLIDE_SECONDS));
    this.ch = Array.from({ length: channels }, () => ({
      state: null, phase: 0, wrapped: false, v: 0, noiseClock: 0, noiseIdx: 0, pos: 0, low: 0, band: 0, cut: 20000,
    }));
  }

  /** samples: [{ kind: 'cycle' | 'oneshot', data: Float32Array, rate }]; tables: by instrument index, a 32-step wave table (-1..1). */
  setSamples(samples) { this.samples = samples; }
  setTable(id, table) { this.tables[id] = table; }
  setMute(mask) { this.mute = mask || []; }
  setOutput(o) {
    if (o.pans) this.pans = o.pans;
    if (o.bits !== undefined) this.bits = o.bits;
    if (o.rate !== undefined) this.rate = o.rate;
    if (o.gain !== undefined) this.gain = o.gain;
  }
  push(frame, ch) {
    this.queue.push({ frame, ch });
    if (this.queue.length > 1 && this.queue[this.queue.length - 2].frame > frame) this.queue.sort((a, b) => a.frame - b.frame);
  }
  clear() {
    this.queue = [];
    for (const c of this.ch) { c.state = null; c.v = 0; c.low = 0; c.band = 0; }
  }

  apply(states) {
    states.forEach((s, i) => {
      const c = this.ch[i];
      if (!c) return;
      if (s.trig) c.pos = 0;
      c.state = s;
    });
  }

  /** Fill `left` and `right` (Float32Arrays) from the current frame on. */
  process(left, right) {
    const n = left.length, chans = this.ch, sr = this.sr;
    for (let j = 0; j < n; j++) {
      const frame = this.frame + j;
      while (this.queue.length && this.queue[0].frame <= frame) this.apply(this.queue.shift().ch);
      // advance every phase first, so ring and sync read this sample's modulator
      for (const c of chans) {
        const s = c.state;
        if (!s) continue;
        c.phase += s.f / sr;
        c.wrapped = c.phase >= 1;
        if (c.wrapped) c.phase -= Math.floor(c.phase);
      }
      let l = 0, r = 0;
      for (let i = 0; i < chans.length; i++) {
        const c = chans[i], s = c.state;
        if (!s) continue;
        const mod = chans[(i + chans.length - 1) % chans.length];
        if (s.sync && mod.wrapped) c.phase = 0;
        const dt = s.f / sr, p = c.phase;
        let x = 0;
        switch (s.wave) {
          case 0: { // pulse
            const d = s.duty;
            x = (p < d ? 1 : -1) + blep(p, dt) - blep((p - d + 1) % 1, dt);
            break;
          }
          case 1: x = tri4(p); break;
          case 2: x = 1 - 4 * Math.abs(p - 0.5); if (s.ring && mod.phase >= 0.5) x = -x; break;
          case 3: x = 2 * p - 1 - blep(p, dt); break;
          case 4: {
            const seq = s.noise ? this.short : this.long;
            c.noiseClock += s.f / sr;
            const steps = Math.floor(c.noiseClock);
            c.noiseClock -= steps;
            c.noiseIdx = (c.noiseIdx + steps) % seq.length;
            x = seq[c.noiseIdx];
            break;
          }
          case 5: { const t = this.tables[s.sample]; x = t ? t[Math.floor(p * 32) & 31] : 0; break; }
          case 6: {
            const smp = this.samples[s.sample];
            if (!smp) break;
            if (smp.kind === 'cycle') x = smp.data[Math.floor(p * smp.data.length) % smp.data.length];
            else {
              const idx = Math.floor(c.pos);
              x = idx < smp.data.length ? smp.data[idx] : 0;
              c.pos += (smp.rate * (s.f / 261.6255653005986)) / sr;
            }
            break;
          }
        }
        if (s.filt) {
          c.cut += (s.cutoff - c.cut) * 0.002;
          const f1 = 2 * Math.sin((Math.PI * Math.min(c.cut, sr / 6)) / sr);
          const q = 1 - 0.95 * s.res;
          c.low += f1 * c.band;
          const high = x - c.low - q * c.band;
          c.band += f1 * high;
          x = c.low;
        }
        c.v += ((this.mute[i] ? 0 : s.v) - c.v) * this.k;
        x *= c.v * CHANNEL_GAIN;
        const pan = this.pans[i] || 0;
        l += x * Math.min(1, 1 - pan);
        r += x * Math.min(1, 1 + pan);
      }
      if (this.rate > 0) {
        if (frame === 0 || Math.floor((frame * this.rate) / sr) !== Math.floor(((frame - 1) * this.rate) / sr)) { this.held[0] = l; this.held[1] = r; }
        l = this.held[0]; r = this.held[1];
      }
      left[j] = crush(l, this.bits) * this.gain;
      right[j] = crush(r, this.bits) * this.gain;
    }
    this.frame += n;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class ChipProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.core = new ChipCore(sampleRate, o.channels || 4);
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'tick') this.core.push(m.frame, m.ch);
        else if (m.type === 'samples') this.core.setSamples(m.samples);
        else if (m.type === 'table') this.core.setTable(m.id, m.table);
        else if (m.type === 'output') this.core.setOutput(m);
        else if (m.type === 'clear') this.core.clear();
        else if (m.type === 'mute') this.core.setMute(m.mask);
        else if (m.type === 'flush') this.core.queue = [];
      };
    }
    process(_inputs, outputs) {
      const out = outputs[0];
      this.core.frame = currentFrame;
      this.core.process(out[0], out[1] || out[0]);
      return true;
    }
  }
  registerProcessor('chip-core', ChipProcessor);
}
