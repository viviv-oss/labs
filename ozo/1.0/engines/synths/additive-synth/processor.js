// The additive engine's AudioWorklet and its sound core. Plain JavaScript with no imports, because a worklet module
// is loaded on its own. One processor per voice: up to 32 sine partials, each with its own amplitude, mixed from two
// spectra (A and B) by a morph position that an envelope can move, either all together (Whole) or with each partial
// on its own curve (Per partial: higher partials lag or lead). Odd/even balance, a brightness tilt and an inharmonic
// stretch shape the result; any partial near or above Nyquist is faded out, so nothing folds back.
//
// Partial amplitudes are worked out once per 128-sample block and ramped linearly across it (no zipper noise);
// the amp and morph envelopes run per sample with the same curve as engine/adsr.ts.

export const TAU = 4;
export const PARTIALS = 32;
export const TABLE_SIZE = 4096;
export const BLOCK = 128;
/** Partials fade out between these fractions of the sample rate: full below 0.40, gone from 0.48 (Nyquist is 0.5). */
export const TAPER_FROM = 0.4;
export const TAPER_TO = 0.48;

const SINE = new Float32Array(TABLE_SIZE + 1);
for (let i = 0; i <= TABLE_SIZE; i++) SINE[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);

/** A per-sample ADSR, the same curve as engine/adsr.ts's adsrLevel. Stage 0 idle, 1 attack, 2 decay, 3 release. */
export class Env {
  constructor(sr) {
    this.sr = sr;
    this.level = 0;
    this.stage = 0;
    this.released = false;
    this.set(0.01, 0.3, 0.7, 0.3);
  }
  set(attack, decay, sustain, release) {
    const sr = this.sr;
    this.attackStep = 1 / (Math.max(0.001, attack) * sr);
    this.decayCoef = Math.exp(-TAU / (Math.max(0.001, decay) * sr));
    this.releaseCoef = Math.exp(-TAU / (Math.max(0.001, release) * sr));
    this.sustain = Math.min(1, Math.max(0, sustain));
  }
  gateOn() { this.stage = 1; this.released = false; }
  gateOff() { if (this.stage !== 0) { this.stage = 3; this.released = true; } }
  next() {
    switch (this.stage) {
      case 1:
        this.level += this.attackStep;
        if (this.level >= 1) { this.level = 1; this.stage = 2; }
        break;
      case 2:
        this.level = this.sustain + (this.level - this.sustain) * this.decayCoef;
        break;
      case 3:
        this.level *= this.releaseCoef;
        if (this.level < 1e-5) { this.level = 0; this.stage = 0; }
        break;
      default:
        break;
    }
    return this.level;
  }
  get done() { return this.stage === 0 && this.released; }
}

/** Frequency of partial k (1-based) over a fundamental f0, stretched: k^(1 + stretch). 0 keeps it harmonic. */
export function partialHz(f0, k, stretch) {
  return f0 * Math.pow(k, 1 + stretch);
}

/** Gain that keeps a partial under Nyquist: 1 below TAPER_FROM·sr, a cosine fade, 0 from TAPER_TO·sr up. */
export function nyquistGain(hz, sr) {
  const r = hz / sr;
  if (r <= TAPER_FROM) return 1;
  if (r >= TAPER_TO) return 0;
  return 0.5 + 0.5 * Math.cos((Math.PI * (r - TAPER_FROM)) / (TAPER_TO - TAPER_FROM));
}

/** The static shaping of partial k (1-based): brightness tilt in dB per octave and odd/even balance (-1 odd only…+1
 *  even weakened; the fundamental is never cut). */
export function shapeGain(k, tiltDb, oddEven) {
  let g = Math.pow(10, (tiltDb * Math.log2(k)) / 20);
  if (k > 1) {
    if (k % 2 === 0) g *= oddEven > 0 ? 1 - oddEven : 1;
    else g *= oddEven < 0 ? 1 + oddEven : 1;
  }
  return g;
}

/** Morph position of partial k (1-based) for envelope level e. Whole: every partial the same. Per partial: the
 *  envelope is bent by a power that grows with k when spread > 0 (high partials lag) and shrinks when spread < 0. */
export function morphAt(k, base, amount, e, perPartial, spread) {
  const ek = perPartial ? Math.pow(e, Math.pow(4, (spread * (k - 1)) / (PARTIALS - 1))) : e;
  return Math.min(1, Math.max(0, base + amount * ek));
}

/**
 * One additive voice. patch: { f0, count, a: number[32], b: number[32], tilt, oddEven, stretch, morph, morphAmt,
 * perPartial, spread, level, amp: {a,d,s,r}, menv: {a,d,s,r} }.
 */
export class AdditiveVoice {
  constructor(sr, patch) {
    this.sr = sr;
    this.phase = new Float64Array(PARTIALS);
    this.inc = new Float64Array(PARTIALS);
    this.shape = new Float64Array(PARTIALS);
    this.amp = new Float64Array(PARTIALS);
    this.step = new Float64Array(PARTIALS);
    this.ampEnv = new Env(sr);
    this.morphEnv = new Env(sr);
    this.left = 0;
    this.gate = true;
    this.first = true;
    this.setPatch(patch);
    this.ampEnv.gateOn();
    this.morphEnv.gateOn();
  }

  setPatch(p) {
    this.p = p;
    this.count = Math.min(PARTIALS, Math.max(1, p.count | 0));
    for (let i = 0; i < PARTIALS; i++) {
      const k = i + 1;
      const hz = partialHz(p.f0, k, p.stretch);
      this.inc[i] = hz / this.sr;
      this.shape[i] = i < this.count ? shapeGain(k, p.tilt, p.oddEven) * nyquistGain(hz, this.sr) : 0;
    }
    this.ampEnv.set(p.amp.a, p.amp.d, p.amp.s, p.amp.r);
    this.morphEnv.set(p.menv.a, p.menv.d, p.menv.s, p.menv.r);
  }

  gateOff() {
    if (!this.gate) return;
    this.gate = false;
    this.ampEnv.gateOff();
    this.morphEnv.gateOff();
  }

  get done() { return !this.gate && this.ampEnv.done; }

  /** Works out every partial's amplitude for the next `n` samples and the per-sample step to reach it. */
  plan(n) {
    const p = this.p, e = this.morphEnv.level;
    let sum = 0;
    const target = this.targets || (this.targets = new Float64Array(PARTIALS));
    for (let i = 0; i < PARTIALS; i++) {
      const s = this.shape[i];
      if (s === 0) { target[i] = 0; continue; }
      const m = morphAt(i + 1, p.morph, p.morphAmt, e, p.perPartial, p.spread);
      const a = Math.max(0, (p.a[i] || 0) + ((p.b[i] || 0) - (p.a[i] || 0)) * m) * s;
      target[i] = a;
      sum += a;
    }
    // Sines that all add up can never pass the sum of their amplitudes, so dividing by it keeps the peak at 1.
    const norm = 1 / Math.max(1, sum);
    for (let i = 0; i < PARTIALS; i++) {
      const t = target[i] * norm;
      if (this.first) this.amp[i] = t;
      this.step[i] = (t - this.amp[i]) / n;
    }
    this.first = false;
    this.left = n;
  }

  render(buf, from = 0, to = buf.length) {
    const { phase, inc, amp, step, ampEnv, morphEnv } = this;
    const level = this.p.level;
    let n = from;
    while (n < to) {
      if (this.left <= 0) this.plan(BLOCK);
      const end = Math.min(to, n + this.left);
      for (; n < end; n++) {
        let y = 0;
        for (let i = 0; i < PARTIALS; i++) {
          const a = amp[i];
          if (a !== 0 || step[i] !== 0) {
            const x = phase[i] * TABLE_SIZE;
            const j = x | 0;
            const s0 = SINE[j];
            y += (s0 + (SINE[j + 1] - s0) * (x - j)) * a;
            amp[i] = a + step[i];
          }
          let ph = phase[i] + inc[i];
          if (ph >= 1) ph -= Math.floor(ph);
          phase[i] = ph;
        }
        morphEnv.next();
        buf[n] = y * ampEnv.next() * level;
        this.left--;
      }
    }
  }
}

if (typeof registerProcessor === 'function') {
  class AdditiveProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'gate', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
    }
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.voice = new AdditiveVoice(sampleRate, o.patch);
      this.startFrame = Math.max(0, Math.round((o.start || 0) * sampleRate));
      this.ended = false;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'patch') this.voice.setPatch(m.patch);
        else if (m.type === 'end') this.ended = true;
      };
    }
    process(_inputs, outputs, params) {
      if (this.ended) return false;
      const out = outputs[0][0];
      if (!out) return true;
      if (params.gate[0] < 0.5) this.voice.gateOff();
      const skip = Math.min(out.length, Math.max(0, this.startFrame - currentFrame));
      if (skip > 0) out.fill(0, 0, skip);
      if (skip < out.length) this.voice.render(out, skip, out.length);
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
      return !this.voice.done;
    }
  }
  registerProcessor('additive-voice', AdditiveProcessor);
}
