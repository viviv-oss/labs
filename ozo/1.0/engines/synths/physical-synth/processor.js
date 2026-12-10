// The physical modelling voice: one AudioWorklet processor per note. Plain JavaScript with no imports, because a
// worklet module loads on its own; the DSP lives in `PhysVoice`, a plain class that tests run directly (as pipip's
// ChipCore does). Three models share one voice:
//   0 Plucked string: Karplus-Strong extended. A delay loop with a one-pole damping filter, a cascade of allpasses
//     for string stiffness (dispersion), and a first-order Thiran allpass for the fractional part of the delay, so
//     the loop's total phase delay at the fundamental is exactly sampleRate / f (accurate tuning at every pitch).
//     Excited by a noise burst shaped by pluck hardness and a pick-position comb.
//   1 Modal: up to 24 two-pole resonators with ratios per material, strike position and hardness, per-mode damping
//     and inharmonicity. Excited by a mallet impulse, a noise burst, a bow (friction fed back from the bank) or breath.
//   2 Bowed / blown: a continuous exciter on a delay line. Bow: a two-segment waveguide string with a friction curve
//     at the bow point. Breath: a jet delay with a cubic jet curve driving a bore delay.
// Then optional sympathetic strings (a fifth, an octave and a twelfth above), a body resonance (three band-passes),
// a DC blocker and a soft ceiling. The amp envelope lives outside, on a GainNode (engine.ts), like the other engines.

export const MODELS = ['Plucked string', 'Modal', 'Bowed / blown'];
export const EXCITERS = ['Mallet', 'Noise burst', 'Bow', 'Breath'];
export const BOW_KINDS = ['Bow', 'Breath'];
export const MAX_MODES = 24;

// ---------- mode tables ----------
// Ratios to the first mode, and a base amplitude per mode. Drafts from qwen3:8b were checked against the textbook
// values (Fletcher and Rossing) and most are computed from the formulas below rather than typed in.

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** Free-free bar (xylophone blank, tubular chime): (beta_n / beta_1)^2 with beta_n ~ (n + 0.5) pi. */
const freeBar = () => {
  const b = [4.7300, 7.8532, 10.9956, 14.1372];
  const beta = (n) => (n < b.length ? b[n] : (n + 1.5) * Math.PI);
  return range(MAX_MODES, (n) => (beta(n) / b[0]) ** 2);
};
/** Clamped-free bar (a kalimba tine): (beta_n / beta_1)^2 with beta = 1.8751, 4.6941, 7.8548, then (n - 0.5) pi. */
const clampedBar = () => {
  const b = [1.8751, 4.6941, 7.8548, 10.9955];
  const beta = (n) => (n < b.length ? b[n] : (n + 0.5) * Math.PI);
  return range(MAX_MODES, (n) => (beta(n) / b[0]) ** 2);
};
/** Bending modes of a ring or bowl rim (glass, singing bowl): n (n^2 - 1) / sqrt(n^2 + 1), from n = 2. */
const bowl = () => {
  const f = (n) => (n * (n * n - 1)) / Math.sqrt(n * n + 1);
  return range(MAX_MODES, (i) => f(i + 2) / f(2));
};
/** Simply supported rectangular plate, sides 1 and 1.37: (m)^2 + (n / 1.37)^2, sorted, first 24. */
const plate = () => {
  const all = [];
  for (let m = 1; m <= 8; m++) for (let n = 1; n <= 8; n++) all.push(m * m + (n / 1.37) ** 2);
  all.sort((a, b) => a - b);
  return all.slice(0, MAX_MODES).map((x) => x / all[0]);
};
/** A minor-third church-bell series (hum, prime, tierce, quint, nominal, ...), then stretched partials. */
const bell = () => {
  const t = [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011, 4.166, 5.433, 6.796, 8.215];
  return range(MAX_MODES, (i) => (i < t.length ? t[i] : t[t.length - 1] * (1 + 0.16 * (i - t.length + 1))));
};
/** Tuned marimba bar: the first overtone cut to two octaves, the second near three octaves and a third. */
const tunedBar = () => {
  const t = [1, 3.99, 10.07, 17.6, 26.9, 38.1];
  return range(MAX_MODES, (i) => (i < t.length ? t[i] : t[t.length - 1] + 12.4 * (i - t.length + 1)));
};
/** Closed-open tube (an air column, a stopped pipe): odd harmonics, slightly flattened as they rise. */
const tube = () => range(MAX_MODES, (i) => (2 * i + 1) * (1 - 0.004 * i));
/** A steel-pan note: tuned to fundamental, octave and twelfth, with near-harmonic higher partials. */
const pan = () => {
  const t = [1, 2, 3, 4.02, 5.04, 6.1, 7.13];
  return range(MAX_MODES, (i) => (i < t.length ? t[i] : 7.13 + 1.07 * (i - t.length + 1)));
};

/** amp(i): base loudness of each mode before strike position, hardness and velocity. */
export const MATERIALS = [
  { label: 'Bell', ratios: bell(), amp: (i) => (i === 0 ? 0.35 : 1 / (1 + 0.35 * i)), fundamental: 1 },
  { label: 'Bar', ratios: freeBar(), amp: (i) => 1 / (1 + 0.6 * i), fundamental: 0 },
  { label: 'Tuned bar', ratios: tunedBar(), amp: (i) => 1 / (1 + 1.6 * i), fundamental: 0 },
  { label: 'Tine', ratios: clampedBar(), amp: (i) => 1 / (1 + 2.5 * i), fundamental: 0 },
  { label: 'Glass', ratios: bowl(), amp: (i) => 1 / (1 + 0.9 * i), fundamental: 0 },
  { label: 'Plate', ratios: plate(), amp: (i) => 1 / Math.sqrt(1 + i), fundamental: 0 },
  { label: 'Tube', ratios: tube(), amp: (i) => 1 / (1 + i), fundamental: 0 },
  { label: 'Pan', ratios: pan(), amp: (i) => 1 / (1 + 0.9 * i), fundamental: 0 },
];

/**
 * The modes for a note: frequencies (Hz), amplitudes and T60s. `fundamental` says which mode is tuned to the note
 * (the bell's prime, not its hum). Modes at or above 0.45 * sampleRate are dropped. Pure; tests call it.
 */
export function modeTable(sr, freq, p) {
  const mat = MATERIALS[Math.round(p.material)] || MATERIALS[0];
  const count = Math.max(1, Math.min(MAX_MODES, Math.round(p.modes)));
  const base = mat.ratios[mat.fundamental];
  const stretch = 1 + 0.25 * p.inharm;
  const out = [];
  let norm = 0;
  // The tuned mode is always in: a one-mode bell is its prime, not its hum.
  const start = count > mat.fundamental ? 0 : mat.fundamental;
  for (let i = start; i < start + count; i++) {
    const r = mat.ratios[i] / base;
    // Inharmonicity bends every ratio away from (or towards) the tuned mode, which stays put.
    const ratio = r > 0 ? r ** stretch : r;
    const f = freq * ratio;
    const a = mat.amp(i);
    norm += a;
    if (f >= 0.45 * sr || f <= 0) continue;
    // Strike position: a node at some modes, an antinode at others; never fully silent.
    const pos = 0.2 + 0.8 * Math.abs(Math.sin(Math.PI * (i + 1) * p.position));
    // Hardness: a soft mallet is a low-pass on the strike (cut-off 150 Hz .. 19 kHz), velocity opens it further.
    const fc = 150 * 2 ** (7 * p.hardness) * 2 ** (1.2 * (p.velocity - 0.7));
    const hard = 1 / (1 + (f / fc) ** 2);
    // Damping: higher modes die sooner; `damp` is the exponent of (f / f0).
    const t60 = Math.max(0.01, p.decay * Math.max(ratio, 0.05) ** -p.damp);
    out.push({ f, amp: a * pos * hard, t60 });
  }
  for (const m of out) m.amp /= norm || 1;
  return out;
}

// ---------- filter maths (exported for tests) ----------

/** Phase delay in samples of the one-pole low-pass (1 - a) / (1 - a z^-1) at w radians per sample. */
export function onePoleDelay(a, w) { return Math.atan2(a * Math.sin(w), 1 - a * Math.cos(w)) / w; }
/** Magnitude of that low-pass at w. */
export function onePoleGain(a, w) { return (1 - a) / Math.sqrt(1 - 2 * a * Math.cos(w) + a * a); }
/** Phase delay in samples of the first-order allpass (a + z^-1) / (1 + a z^-1) at w. */
export function allpassDelay(a, w) {
  const num = Math.atan2(-Math.sin(w), a + Math.cos(w));
  const den = Math.atan2(-a * Math.sin(w), 1 + a * Math.cos(w));
  return -(num - den) / w;
}
/** Thiran first-order allpass coefficient for a delay d (best for 0.5 <= d < 1.5). */
export const thiran = (d) => (1 - d) / (1 + d);
/** STK's bow table: reflection of the friction curve, `slope` from pressure. */
export function bowTable(x, slope) {
  const s = Math.abs((x + 0.001) * slope) + 0.75;
  return Math.min(1, s ** -4);
}
/** The flute's jet: a cubic, clipped to +-1. */
export function jetTable(x) { return Math.max(-1, Math.min(1, x * (x * x - 1))); }

// ---------- building blocks ----------

const DISP_STAGES = 4;

/** A tuned delay loop: integer delay, one-pole damping, dispersion allpasses, Thiran fractional allpass. */
class StringLoop {
  constructor(sr, minFreq) {
    let n = 1;
    while (n < sr / minFreq + 8) n <<= 1;
    this.sr = sr;
    this.buf = new Float32Array(n);
    this.mask = n - 1;
    this.w = 0;
    this.lp = 0;
    this.dx = new Float32Array(DISP_STAGES);
    this.dy = new Float32Array(DISP_STAGES);
    this.fx = 0; this.fy = 0;
    this.a = 0.5; this.ad = 0; this.c = 0; this.I = 1; this.g = 0.99;
  }

  /** Sets pitch, brightness 0..1, stiffness 0..1, T60 at the fundamental in seconds. */
  tune(freq, brightness, stiffness, t60) {
    const sr = this.sr;
    const N = sr / freq;
    const w = (2 * Math.PI * freq) / sr;
    let a = 0.02 + 0.9 * (1 - brightness) ** 1.5;
    let ad = -0.8 * stiffness;
    let pdLp = onePoleDelay(a, w);
    let pdD = ad === 0 ? DISP_STAGES : DISP_STAGES * allpassDelay(ad, w);
    // At high notes the loop is short: give up stiffness, then darkness, until the filters fit inside it.
    for (let k = 0; k < 60 && pdLp + pdD > N - 1.6; k++) {
      if (ad < -0.01) ad *= 0.8; else a *= 0.8;
      pdLp = onePoleDelay(a, w);
      pdD = DISP_STAGES * allpassDelay(ad, w);
    }
    // Too short to tune (near Nyquist): stay silent rather than run an unstable loop.
    const D = N - pdLp - pdD;
    this.mute = N < 3 || D < 1.5;
    if (this.mute) return;
    const I = Math.max(1, Math.floor(D - 0.5));
    this.a = a; this.ad = ad; this.I = I; this.c = thiran(D - I);
    const T = Math.max(0.02, t60);
    const g = 10 ** (-3 / (T * freq)) / onePoleGain(a, w);
    // The damping filter passes DC at full gain, so g is also the loop's gain at 0 Hz: cap it so DC still dies
    // within 3 x T60 (else a short, dark loop near Nyquist turns into an integrator and drifts).
    this.g = Math.min(0.99995, 10 ** (-1 / (T * freq)), g);
    this.delay = I + pdLp + pdD + allpassDelay(this.c, w);
  }

  tick(x) {
    if (this.mute) return 0;
    const buf = this.buf, m = this.mask;
    const v = buf[(this.w - this.I) & m];
    this.lp = (1 - this.a) * v + this.a * this.lp;
    if (this.lp < 1e-20 && this.lp > -1e-20) this.lp = 0;
    let s = this.lp;
    const ad = this.ad;
    for (let k = 0; k < DISP_STAGES; k++) {
      const y = ad * s + this.dx[k] - ad * this.dy[k];
      this.dx[k] = s; this.dy[k] = y; s = y;
    }
    const y = this.c * s + this.fx - this.c * this.fy;
    this.fx = s; this.fy = y;
    let out = this.g * y + x;
    if (out < 1e-20 && out > -1e-20) out = 0;
    buf[this.w] = out;
    this.w = (this.w + 1) & m;
    return out;
  }
}

/** A plain delay line with a linear-interpolated read (delay >= 1). */
class Delay {
  constructor(n) {
    let s = 1;
    while (s < n + 4) s <<= 1;
    this.buf = new Float32Array(s);
    this.mask = s - 1;
    this.w = 0;
  }
  read(d) {
    const p = this.w - d;
    const i = Math.floor(p), fr = p - i;
    const m = this.mask;
    return this.buf[i & m] * (1 - fr) + this.buf[(i + 1) & m] * fr;
  }
  write(x) { this.buf[this.w] = x; this.w = (this.w + 1) & this.mask; }
}

/** RBJ band-pass (0 dB peak), direct form 1. */
class BandPass {
  constructor() { this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; this.b0 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; }
  set(sr, f, q) {
    const w = (2 * Math.PI * Math.min(f, 0.45 * sr)) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
    this.b0 = al / a0; this.b2 = -al / a0; this.a1 = (-2 * Math.cos(w)) / a0; this.a2 = (1 - al) / a0;
  }
  tick(x) {
    let y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    if (y < 1e-20 && y > -1e-20) y = 0; // flush denormals: decaying tails would otherwise run many times slower
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

const BODY = [{ f: 105, q: 7, g: 1.0 }, { f: 215, q: 5, g: 0.8 }, { f: 470, q: 3.5, g: 0.6 }];
const SYMPATHETIC = [1.5, 2, 3];
const FLUTE_JET = 0.45, FLUTE_BORE = 1.047;
/** Measured tuning error of the jet loop in cents (a cubic in octaves-from-A4 / 2), cancelled by stretching the bore. */
const FLUTE_TRIM = [-15.863, 18.067, 32.078, -11.997];
export function fluteTrim(f) {
  const x = Math.max(-1.5, Math.min(1.2, Math.log2(f / 440) / 2));
  return FLUTE_TRIM[0] + x * (FLUTE_TRIM[1] + x * (FLUTE_TRIM[2] + x * FLUTE_TRIM[3]));
}
const MODAL_BOW = 1;
const BOW_GAIN = 0.42, FLUTE_GAIN = 0.55;

/** A small seeded noise source, so renders are repeatable in tests. */
function makeNoise(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

// ---------- the voice ----------

/**
 * One note. `p` holds the engine's values by param id (see params.ts); `set(id, v)` updates a param live.
 * `release(seconds)` lets a bow or breath fade; `process(out)` fills a Float32Array.
 */
export class PhysVoice {
  constructor(sr, freq, velocity, p, seed = 1) {
    this.sr = sr;
    this.freq = freq;
    this.velocity = velocity;
    this.p = { ...p };
    this.noise = makeNoise(seed * 2654435761);
    this.n = 0;
    // Continuous exciter level: rises over the attack, falls on release.
    this.exc = 0; this.excTarget = 1; this.excCoef = 0;
    this.released = false;
    // DC blocker and the sympathetic strings and body.
    this.dcx = 0; this.dcy = 0; this.dc0x = 0; this.dc0y = 0; this.dcR = 1 - (2 * Math.PI * 18) / sr;
    this.body = BODY.map(() => new BandPass());
    this.symp = SYMPATHETIC.map(() => new StringLoop(sr, freq * 1.4));
    this.model = -1;
    this.configure();
  }

  set(id, v) { this.p[id] = v; this.configure(); }

  release(seconds) {
    this.released = true;
    this.excTarget = 0;
    this.excCoef = Math.exp(-1 / (Math.max(0.01, seconds / 4) * this.sr));
  }

  configure() {
    const p = this.p, sr = this.sr, f = this.freq;
    const model = Math.round(p.model);
    const fresh = model !== this.model;
    this.model = model;
    if (!this.released) this.excCoef = Math.exp(-1 / (Math.max(0.005, p['amp.attack'] / 3) * sr));
    this.body.forEach((b, i) => b.set(sr, BODY[i].f * p['body.size'], BODY[i].q));
    this.symp.forEach((s, i) => s.tune(f * SYMPATHETIC[i], 0.45, 0, 7));
    this.sympOn = p['body.symp'] > 0.001 && f * SYMPATHETIC[0] < 0.4 * sr;
    if (model === 0) this.setupString(fresh);
    else if (model === 1) this.setupModal(fresh);
    else this.setupBlown(fresh);
  }

  // Plucked string ---------------------------------------------------------------------------------
  setupString(fresh) {
    const p = this.p;
    if (fresh) this.loop = new StringLoop(this.sr, this.freq);
    this.loop.tune(this.freq, p['str.bright'], p['str.stiff'], p['str.decay']);
    if (fresh) {
      // The pluck: noise, low-passed by hardness (and velocity), DC removed, then a comb for the pick position.
      const N = Math.max(2, Math.round(this.sr / this.freq));
      const e = new Float32Array(N);
      const hard = Math.min(0.98, p['str.pluck'] * 0.85 + 0.15 * this.velocity);
      const a = 0.97 * (1 - hard) ** 1.2;
      let lp = 0, mean = 0;
      for (let i = 0; i < N; i++) { lp = (1 - a) * this.noise() + a * lp; e[i] = lp; mean += lp; }
      mean /= N;
      for (let i = 0; i < N; i++) e[i] -= mean;
      const P = Math.max(1, Math.round(p['str.pick'] * N));
      const burst = new Float32Array(N);
      let peak = 0;
      for (let i = 0; i < N; i++) { burst[i] = e[i] - (i >= P ? e[i - P] : 0); peak = Math.max(peak, Math.abs(burst[i])); }
      const k = (0.55 * this.velocity) / (peak || 1);
      for (let i = 0; i < N; i++) burst[i] *= k;
      this.burst = burst;
    }
  }

  // Modal ------------------------------------------------------------------------------------------
  setupModal(fresh) {
    const p = this.p, sr = this.sr;
    const modes = modeTable(sr, this.freq, {
      material: p['mod.material'], modes: p['mod.modes'], inharm: p['mod.inharm'], position: p['mod.pos'],
      hardness: p['mod.hard'], decay: p['mod.decay'], damp: p['mod.damp'], velocity: this.velocity,
    });
    const n = modes.length;
    if (fresh || !this.y1 || this.y1.length !== MAX_MODES) {
      this.y1 = new Float64Array(MAX_MODES); this.y2 = new Float64Array(MAX_MODES);
    }
    this.mc = n;
    this.a1 = new Float64Array(n); this.a2 = new Float64Array(n);
    this.bImp = new Float64Array(n); this.bCont = new Float64Array(n);
    let nearest = Infinity;
    this.bowNorm = 1;
    for (let i = 0; i < n; i++) {
      const m = modes[i];
      const w = (2 * Math.PI * m.f) / sr;
      const r = Math.exp(-6.907755 / (m.t60 * sr));
      // A periodic bow drives the mode at the note coherently: scale it so that mode settles near the bow's level.
      if (Math.abs(m.f - this.freq) < nearest) { nearest = Math.abs(m.f - this.freq); this.bowNorm = Math.sqrt(1 - r) / Math.max(0.05, m.amp); }
      this.a1[i] = 2 * r * Math.cos(w);
      this.a2[i] = -r * r;
      // Impulse: each mode rings at amplitude amp. Continuous: unit-variance input gives about amp^2 variance.
      this.bImp[i] = Math.sin(w) * m.amp;
      this.bCont[i] = Math.sin(w) * Math.sqrt(2 * (1 - r * r)) * m.amp;
    }
    this.exciter = Math.round(p['mod.exciter']);
    if (fresh) {
      this.burstLen = Math.round(0.012 * sr);
      this.malletLen = Math.max(1, Math.round(sr / (200 * 2 ** (6 * p['mod.hard']))));
      this.lpEx = 0;
      this.bowPh = 0;
      this.bowLp = 0;
    }
  }

  // Bowed / blown ----------------------------------------------------------------------------------
  setupBlown(fresh) {
    const p = this.p, sr = this.sr, f = this.freq;
    this.kind = Math.round(p['bow.kind']);
    const w = (2 * Math.PI * f) / sr;
    if (this.kind === 0) {
      // Bow: the string loop is split at the bow point into a neck side and a bridge side.
      this.sa = 0.15 + 0.7 * (1 - p['str.bright']);
      const N = sr / f;
      const base = Math.max(2.5, N - onePoleDelay(this.sa, w));
      const beta = Math.min(0.5, Math.max(0.03, p['bow.pos']));
      this.bridgeLen = Math.max(1, base * beta);
      this.neckLen = Math.max(1, base - this.bridgeLen);
      this.sg = Math.min(0.995, 10 ** (-3 / (Math.max(0.05, p['str.decay']) * f)) / onePoleGain(this.sa, w));
      this.slope = 5 - 4 * p['bow.pressure'];
      if (fresh) { this.neck = new Delay(N + 4); this.bridge = new Delay(N + 4); this.slp = 0; }
    } else {
      // Breath: a jet delay feeding a bore. The bore loop's round trip is 1.5 periods (the jet picks the 2nd mode
      // of the 1.5-period loop, which is the note), then tuned by a measured correction (see the pitch tests).
      this.fa = 0.7 - (0.1 * 22050) / sr;
      const N = sr / f;
      const jr = FLUTE_JET;
      const bore = Math.max(2, FLUTE_BORE * N * 2 ** (fluteTrim(f) / 1200) - onePoleDelay(this.fa, w));
      this.boreLen = bore;
      this.jetLen = Math.max(1, bore * jr);
      this.maxP = 0.85 + 0.45 * p['bow.pressure'];
      if (fresh) { this.boreD = new Delay(bore + 4); this.jetD = new Delay(bore + 4); this.flp = 0; this.fdx = 0; this.fdy = 0; }
    }
  }

  process(out) {
    const p = this.p;
    const symp = this.sympOn ? p['body.symp'] : 0;
    const body = p['body.amount'];
    const len = out.length;
    for (let i = 0; i < len; i++) {
      this.exc = this.excTarget + (this.exc - this.excTarget) * this.excCoef;
      let x;
      if (this.model === 0) x = this.tickString();
      else if (this.model === 1) x = this.tickModal();
      else x = this.tickBlown();
      // DC blocker on the model's output first, so the long sympathetic loops never integrate an offset.
      const xb = x - this.dc0x + this.dcR * this.dc0y;
      this.dc0x = x; this.dc0y = xb; x = xb;
      if (symp > 0) {
        let s = 0;
        const drive = x * 0.03 * symp;
        for (let k = 0; k < this.symp.length; k++) s += this.symp[k].tick(drive);
        x += s * symp * 0.6;
      }
      if (body > 0) {
        let b = 0;
        for (let k = 0; k < this.body.length; k++) b += this.body[k].tick(x) * BODY[k].g;
        x = x * (1 - 0.35 * body) + b * body * 1.4;
      }
      // DC blocker again (body and strings), then a soft ceiling that only touches peaks above 0.8.
      const y = x - this.dcx + this.dcR * this.dcy;
      this.dcx = x; this.dcy = y;
      const a = Math.abs(y);
      out[i] = a < 0.8 ? y : Math.sign(y) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
      this.n++;
    }
  }

  tickString() {
    const b = this.burst;
    const x = this.n < b.length ? b[this.n] : 0;
    return this.loop.tick(x) * 0.9;
  }

  tickModal() {
    const n = this.n, ex = this.exciter;
    let input, cont;
    if (ex === 0) {
      // Mallet: a raised-cosine pulse whose width follows hardness.
      const L = this.malletLen;
      input = n < L ? (this.velocity * (1 - Math.cos((2 * Math.PI * (n + 0.5)) / L))) / L : 0;
      cont = false;
    } else if (ex === 1) {
      const L = this.burstLen;
      input = n < L ? this.noise() * this.velocity * (1 - n / L) * Math.sqrt(6 / L) * 8 : 0;
      cont = false;
    } else if (ex === 2) {
      // Bow on the bank: a stick-slip drive at the fundamental (a ramp while the hair grips, a snap back when it
      // slips), plus rosin noise. Pressure sharpens the snap (more upper partials). A friction loop fed back from the
      // bank was tried first and pulled the pitch down by up to a semitone, so the drive keeps the note exact.
      this.bowPh += this.freq / this.sr;
      if (this.bowPh >= 1) this.bowPh -= 1;
      const pr = this.p['bow.pressure'];
      const ramp = 2 * this.bowPh - 1;
      this.bowLp += (ramp - this.bowLp) * (0.05 + 0.6 * pr * pr);
      const jitter = this.noise() * this.p['bow.noise'];
      input = this.exc * (0.35 + 0.65 * this.velocity) * (this.bowLp * (0.6 + 0.6 * pr) + jitter * 0.5) * MODAL_BOW * this.bowNorm;
      cont = true;
    } else {
      // Breath: low-passed noise, brighter with pressure.
      const a = 0.85 - 0.5 * this.p['bow.pressure'];
      this.lpEx = (1 - a) * this.noise() + a * this.lpEx;
      input = this.lpEx * this.exc * (0.5 + 0.5 * this.velocity) * 2.2;
      cont = true;
    }
    const b = cont ? this.bCont : this.bImp;
    let sum = 0;
    const a1 = this.a1, a2 = this.a2, y1 = this.y1, y2 = this.y2;
    for (let i = 0; i < this.mc; i++) {
      let y = a1[i] * y1[i] + a2[i] * y2[i] + b[i] * input;
      if (y < 1e-20 && y > -1e-20) y = 0;
      y2[i] = y1[i]; y1[i] = y;
      sum += y;
    }
    // Mallet impulses are normalised to ring at <= 1; scale to sit with the strings.
    const out = sum * (cont ? 0.9 : 0.85);
    return out;
  }

  tickBlown() {
    if (this.kind === 0) {
      const bridgeOut = this.bridge.read(this.bridgeLen);
      const neckOut = this.neck.read(this.neckLen);
      this.slp = (1 - this.sa) * bridgeOut + this.sa * this.slp;
      const bridgeRefl = -this.slp * this.sg;
      const nutRefl = -neckOut;
      const stringVel = bridgeRefl + nutRefl;
      const bowVel = this.exc * (0.03 + 0.2 * this.velocity) * (1 + this.p['bow.noise'] * 0.15 * this.noise());
      const dv = bowVel - stringVel;
      const nv = dv * bowTable(dv, this.slope);
      this.neck.write(bridgeRefl + nv);
      this.bridge.write(nutRefl + nv);
      return bridgeOut * BOW_GAIN;
    }
    let breath = this.maxP * this.exc * (0.75 + 0.25 * this.velocity);
    breath += breath * this.p['bow.noise'] * 0.35 * this.noise();
    const boreOut = this.boreD.read(this.boreLen);
    this.flp = (1 - this.fa) * boreOut + this.fa * this.flp;
    let temp = this.flp;
    const dc = temp - this.fdx + 0.995 * this.fdy;
    this.fdx = temp; this.fdy = dc; temp = dc;
    this.jetD.write(breath - 0.5 * temp);
    const pd = jetTable(this.jetD.read(this.jetLen)) + 0.5 * temp;
    this.boreD.write(pd);
    return temp * FLUTE_GAIN;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class PhysicalProcessor extends AudioWorkletProcessor {
    constructor(options) {
      super();
      const o = (options && options.processorOptions) || {};
      this.voice = new PhysVoice(sampleRate, o.freq || 440, o.velocity ?? 0.8, o.values || {}, o.seed || 1);
      this.ended = false;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'set') this.voice.set(m.id, m.value);
        else if (m.type === 'release') this.voice.release(m.seconds);
        else if (m.type === 'end') this.ended = true;
      };
    }
    process(_inputs, outputs) {
      if (this.ended) return false;
      const out = outputs[0][0];
      if (!out) return true;
      this.voice.process(out);
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
      return true;
    }
  }
  registerProcessor('physical-voice', PhysicalProcessor);
}
