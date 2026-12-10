// The drum machine's AudioWorklet and its sound core. Plain JavaScript with no imports, because a worklet module is
// loaded on its own. Every voice is synthesized here: no samples. The page posts hits with the exact frame they
// land on ({ type: 'hit', frame, voice, vel }); the core starts the voice at that frame.
//
// Each voice owns three slots. A new hit fades the voice's earlier hits out over 3 ms (a drum voice is one voice,
// as on a hardware machine), so fast ratchets and retriggers never click; a closed hat chokes the open hat over 5 ms.
// Decays are exponential and a voice is dropped below -80 dB. The mix runs through the kit's drive and crush, a DC
// blocker and a soft ceiling that keeps every sample under 1.

export const VOICES = ['kick', 'snare', 'clap', 'rim', 'chh', 'ohh', 'tomL', 'tomM', 'tomH', 'cow', 'crash', 'ride', 'tex'];
export const SLOTS_PER_VOICE = 3;
export const STEAL_SECONDS = 0.003;
export const CHOKE_SECONDS = 0.005;
/** Below this the envelope is silent (-80 dB): the slot is freed. */
export const FLOOR = 1e-4;
/** Soft ceiling: straight below KNEE, then bends toward TOP, so the output never reaches 1. */
export const KNEE = 0.8;
export const TOP = 0.98;
/** The core's output gain (about -10.5 dB): single hits peak near 0.26, so a pattern sits at the other engines'
 *  loudness (about 0.1 to 0.16 RMS at volume 0.7) with headroom for stacked hits and drive. */
export const OUTPUT_GAIN = 0.3;

const TWO_PI = Math.PI * 2;
const LN1000 = Math.log(1000); // decay time = time to -60 dB

// The metallic banks: square oscillators at inharmonic ratios (our own sets), summed and band-passed.
export const HAT_RATIOS = [1, 1.3416, 1.5933, 1.9152, 2.2387, 2.7817];
export const CRASH_RATIOS = [1, 1.2071, 1.4893, 1.7213, 2.0981, 2.5394];
export const RIDE_RATIOS = [1, 1.1789, 1.6243, 1.8836, 2.3312, 2.9054];
/** The clap's bursts, in seconds after the hit. */
export const CLAP_BURSTS = [0, 0.0083, 0.0176, 0.0291];
const TOM_BASE = { tomL: 88, tomM: 128, tomH: 182 };
/** Output trims so each voice peaks near its level at full velocity (measured by the tests). */
export const TRIM = { kick: 0.82, snare: 0.78, clap: 0.78, rim: 0.9, chh: 2.9, ohh: 2.7, tomL: 0.93, tomM: 0.93, tomH: 0.93, cow: 1.13, crash: 2.3, ride: 2.2, tex: 1.4 };


/**
 * The machine models: each is a set of circuit choices for the same thirteen voices (oscillator bases, sweep shapes,
 * metal banks, noise colours) plus a whole-kit character stage (digital bit depth and rate, or a vintage roll-off).
 * All synthesized from scratch; the styles they evoke are described in the README, never in the UI.
 *   kick:  base Hz, sweep depth (x punch), sweep time (s, shortened by tone), shape (0 sine .. 1 rounded-square body), click time
 *   snare: two tone Hz, pitch drop, tone and noise amounts, noise band-pass low and span
 *   hat:   six oscillators (Hz, absolute) or null for HAT_RATIOS x 318; band-pass low and span; high-pass low; noise base and tone span
 *   cym:   crash bank (Hz) or null; clap: burst times; cow: two Hz; trim: output trim per model
 *   char:  { bits, rate, mu } digital stage, { lp } vintage low-pass (Hz), or null
 */
export const MODELS = [
  { id: 'core', name: 'tumut', kick: { f: 47, sweep: 6, tau: 0.05, shape: 0, click: 0.0012 },
    snare: { f0: 178, f1: 318, drop: 0.35, tone: 0.8, noise: 1.4, nLo: 1600, nSpan: 5200 },
    hat: { freqs: null, bp: 7400, bpSpan: 3200, hp: 5600, noise: 0.25, noiseTone: 0.35 },
    cym: null, clap: [0, 0.0083, 0.0176, 0.0291], clapTau: 0.0038, cow: [583, 841], trim: 1, char: null },
  // A, "Boom": a long tuned sine with a slow, shallow pitch fall; two-tone snare; six fixed squares for hats and cymbal.
  { id: 'boom', name: 'Boom', kick: { f: 49, sweep: 1.7, tau: 0.075, shape: 0, click: 0.0008 },
    snare: { f0: 238, f1: 476, drop: 0.12, tone: 1.05, noise: 1.05, nLo: 2600, nSpan: 4800 },
    hat: { freqs: [205.3, 304.4, 369.6, 522.7, 540, 800], bp: 7200, bpSpan: 2600, hp: 6800, noise: 0.04, noiseTone: 0.1 },
    cym: [205.3, 304.4, 369.6, 522.7, 540, 800], clap: [0, 0.0104, 0.0208, 0.0312], clapTau: 0.0042, cow: [540, 800], trim: 1, char: null },
  // B, "Punch": a fast, deep sweep into a rounded body with a hard click; noisy snare; denser, brighter additive metals.
  { id: 'punch', name: 'Punch', kick: { f: 51, sweep: 5.5, tau: 0.016, shape: 0.55, click: 0.0028 },
    snare: { f0: 192, f1: 334, drop: 0.4, tone: 0.75, noise: 1.9, nLo: 3000, nSpan: 5000 },
    hat: { freqs: [432, 579.6, 688.3, 827.4, 967.1, 1201.7], bp: 8400, bpSpan: 3000, hp: 7600, noise: 0.3, noiseTone: 0.3 },
    cym: [512, 603.6, 831.6, 964.4, 1193.6, 1487.6], clap: [0, 0.0075, 0.015, 0.0235], clapTau: 0.0034, cow: [560, 835], trim: 1, char: null },
  // C, "Tin": small and bright: a short high kick, a thin noisy snare, hats high-passed hard.
  { id: 'tin', name: 'Tin', kick: { f: 62, sweep: 2.2, tau: 0.012, shape: 0, click: 0.0006 },
    snare: { f0: 262, f1: 455, drop: 0.2, tone: 0.5, noise: 1.9, nLo: 4200, nSpan: 4000 },
    hat: { freqs: [236.1, 350.1, 425, 601.1, 621, 920], bp: 9400, bpSpan: 2400, hp: 8800, noise: 0.08, noiseTone: 0.12 },
    cym: [236.1, 350.1, 425, 601.1, 621, 920], clap: [0, 0.009, 0.018, 0.027], clapTau: 0.003, cow: [620, 920], trim: 1, char: null },
  // D, "Byte": crisp early-digital: firm kick, tight snare, bright hats, through 8-bit mu-law at a 25 kHz rate.
  { id: 'byte', name: 'Byte', kick: { f: 55, sweep: 3.2, tau: 0.014, shape: 0.3, click: 0.0018 },
    snare: { f0: 205, f1: 345, drop: 0.3, tone: 0.7, noise: 1.6, nLo: 3200, nSpan: 4600 },
    hat: { freqs: null, bp: 8600, bpSpan: 2600, hp: 7800, noise: 0.62, noiseTone: 0.2 },
    cym: null, clap: [0, 0.0068, 0.0141, 0.0222], clapTau: 0.0036, cow: [600, 880], trim: 1, char: { bits: 8, rate: 25000, mu: true } },
  // E, "Parlour": soft vintage pings: no sweep to speak of, resonant snare, noise hats, rolled off at the top.
  { id: 'parlour', name: 'Parlour', kick: { f: 58, sweep: 0.35, tau: 0.02, shape: 0, click: 0.0004 },
    snare: { f0: 252, f1: 410, drop: 0.08, tone: 1.1, noise: 0.7, nLo: 1800, nSpan: 2600 },
    hat: { freqs: null, bp: 6400, bpSpan: 1800, hp: 4800, noise: 0.72, noiseTone: 0.15 },
    cym: null, clap: [0, 0.012, 0.024], clapTau: 0.005, cow: [710, 1065], trim: 1, char: { lp: 7600 } },
  // F, "Rush": the drum-and-bass kit: a deep sub kick, a tight high snappy snare, crisp short hats, a resampled
  // 12-bit, 32 kHz grit over the kit (like breaks bounced through an old sampler).
  { id: 'rush', name: 'Rush', kick: { f: 44, sweep: 4.2, tau: 0.02, shape: 0.15, click: 0.0015 },
    snare: { f0: 218, f1: 392, drop: 0.5, tone: 0.9, noise: 1.7, nLo: 2800, nSpan: 4600 },
    hat: { freqs: [372, 499, 592.7, 712.5, 832.8, 1034.8], bp: 9000, bpSpan: 2400, hp: 7800, noise: 0.42, noiseTone: 0.25 },
    cym: null, clap: [0, 0.0072, 0.0151, 0.024], clapTau: 0.0034, cow: [583, 841], trim: 1, char: { bits: 12, rate: 32000, mu: false } },
];

/** 8-bit-style mu-law round trip: fine near zero, coarse at the top, as early digital drums sounded. */
export function muQuant(x, bits) {
  const mu = 255, q = 2 ** (bits - 1);
  const a = Math.min(1, Math.abs(x));
  const y = Math.round((Math.log1p(mu * a) / Math.log1p(mu)) * q) / q;
  const back = (Math.expm1(y * Math.log1p(mu)) / mu);
  return x < 0 ? -back : back;
}

export const DEFAULT_VOICE = { tune: 0, decay: 0.3, tone: 0.5, level: 0.8, pan: 0, drive: 0, punch: 0.5, click: 0.3, snap: 0.4 };

/** The time-constant multiplier per sample for an exponential decay reaching -60 dB after `seconds`. */
export const decayMul = (seconds, sr) => Math.exp(-LN1000 / (Math.max(0.005, seconds) * sr));

/** polyBLEP correction around a step at phase 0, for phase increment dt. */
export function blep(p, dt) {
  if (p < dt) { const x = p / dt; return x + x - x * x - 1; }
  if (p > 1 - dt) { const x = (p - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

/** Band-limited square from a phase 0..1. */
export function square(p, dt) {
  return (p < 0.5 ? 1 : -1) + blep(p, dt) - blep((p + 0.5) % 1, dt);
}

/** Drive: tanh with make-up, so 0 is clean and the peak stays put as it rises. */
export function drive(x, amount) {
  if (amount <= 0) return x;
  const g = 1 + amount * 7;
  return Math.tanh(x * g) / Math.tanh(g);
}

/** The soft ceiling: linear to KNEE, then a tanh bend that approaches TOP (under 1) and never passes it. */
export function ceiling(x) {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const y = KNEE + (TOP - KNEE) * Math.tanh((a - KNEE) / (TOP - KNEE));
  return x < 0 ? -y : y;
}

/** A topology-preserving state-variable filter (stable at any cutoff). Returns low, band and high in one step. */
export class Svf {
  constructor() { this.ic1 = 0; this.ic2 = 0; this.low = 0; this.band = 0; this.high = 0; this.set(1000, 0.7, 48000); }
  set(fc, q, sr) {
    const g = Math.tan((Math.PI * Math.min(fc, sr * 0.45)) / sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(v0) {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.low = v2; this.band = v1; this.high = v0 - this.k * v1 - v2;
  }
}

function makeSlot(voice) {
  return {
    voice, active: false, t: 0, vel: 0, p: DEFAULT_VOICE, born: 0,
    fade: 1, fadeStep: 0, ramp: 0,
    env: 0, env2: 0, mul: 1, mul2: 1,
    ph: new Float64Array(8), f: new Float64Array(8),
    a: new Svf(), b: new Svf(), c: new Svf(),
    gL: 1, gR: 1, x1: 0, m: null,
  };
}

export class DrumCore {
  constructor(sr, seed = 0x9e3779b9) {
    this.sr = sr;
    this.frame = 0;
    this.queue = [];
    this.rng = seed >>> 0 || 1;
    this.params = VOICES.map(() => ({ ...DEFAULT_VOICE }));
    this.slots = VOICES.map((v) => Array.from({ length: SLOTS_PER_VOICE }, () => makeSlot(v)));
    this.mix = { drive: 0, crush: 0, gain: OUTPUT_GAIN, model: 0 };
    this.charHeld = [0, 0]; this.charPhase = 0; this.lp = [0, 0];
    this.dc = { x1: [0, 0], y1: [0, 0], r: 1 - (TWO_PI * 8) / sr };
    this.held = [0, 0];
    this.holdPhase = 0;
    this.tmp = new Float32Array(128);
    this.hits = 0;
  }

  /** White noise -1..1 (xorshift32, seeded, so renders repeat exactly). */
  noise() {
    let x = this.rng;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.rng = x >>> 0;
    return (this.rng / 4294967296) * 2 - 1;
  }

  setParams(voice, p) { this.params[voice] = { ...this.params[voice], ...p }; }
  setMix(m) { this.mix = { ...this.mix, ...m }; }

  /** A hit on voice index `voice` at `frame`, velocity 0..1. */
  push(frame, voice, vel) {
    this.queue.push({ frame, voice, vel });
    if (this.queue.length > 1 && this.queue[this.queue.length - 2].frame > frame) this.queue.sort((a, b) => a.frame - b.frame);
  }

  /** Fade every sounding slot out over the choke time and drop queued hits. */
  clear() {
    this.queue = [];
    for (const group of this.slots) for (const s of group) if (s.active) this.fadeOut(s, CHOKE_SECONDS);
  }

  fadeOut(s, seconds) {
    const step = 1 / Math.max(1, seconds * this.sr);
    if (s.fadeStep === 0 || step > s.fadeStep) s.fadeStep = step;
  }

  /** How many slots are sounding (for tests and meters). */
  activeCount() { let n = 0; for (const g of this.slots) for (const s of g) if (s.active) n++; return n; }

  start(voice, vel) {
    const group = this.slots[voice];
    // Every earlier hit of this voice fades out; the new one takes a free slot, else the quietest.
    let pick = null;
    for (const s of group) {
      if (s.active) this.fadeOut(s, STEAL_SECONDS);
      else if (!pick) pick = s;
    }
    if (!pick) pick = group.reduce((a, b) => (a.fade * a.env <= b.fade * b.env ? a : b));
    if (VOICES[voice] === 'chh') for (const s of this.slots[VOICES.indexOf('ohh')]) if (s.active) this.fadeOut(s, CHOKE_SECONDS);
    this.hits++;
    this.init(pick, this.params[voice], Math.min(1, Math.max(0, vel)));
  }

  /** The current model's table. */
  get model() { return MODELS[Math.max(0, Math.min(MODELS.length - 1, Math.round(this.mix.model || 0)))]; }

  init(s, p, vel) {
    const sr = this.sr, r = 2 ** (p.tune / 12), tone = p.tone, M = this.model;
    s.m = M;
    s.active = true; s.t = 0; s.vel = vel; s.p = p; s.fade = 1; s.fadeStep = 0; s.ramp = 0; s.x1 = 0;
    s.env = 1; s.env2 = 1; s.mul = decayMul(p.decay, sr); s.mul2 = 1;
    s.ph.fill(0);
    for (const f of [s.a, s.b, s.c]) { f.ic1 = 0; f.ic2 = 0; }
    const pan = Math.min(1, Math.max(-1, p.pan));
    s.gL = Math.min(1, 1 - pan); s.gR = Math.min(1, 1 + pan);
    switch (s.voice) {
      case 'kick':
        s.f[0] = M.kick.f * r;
        s.f[1] = M.kick.tau * (1 - 0.84 * tone); // pitch-sweep time constant: high tone = tighter
        s.a.set(2500 + 6000 * tone, 0.6, sr); // the click's colour
        break;
      case 'snare':
        s.f[0] = M.snare.f0 * r; s.f[1] = M.snare.f1 * r;
        s.mul2 = decayMul(0.35 * p.decay + 0.03, sr);
        s.a.set(M.snare.nLo + M.snare.nSpan * tone, 0.8, sr);
        s.b.set(5200, 0.7, sr);
        break;
      case 'clap':
        s.a.set((850 + 1900 * tone) * r, 1.6, sr);
        s.b.set(420, 0.7, sr);
        break;
      case 'rim':
        s.f[0] = 1720 * r; s.f[1] = 470 * r;
        s.a.set(3000, 0.7, sr);
        break;
      case 'chh': case 'ohh':
        for (let i = 0; i < 6; i++) s.f[i] = r * (M.hat.freqs ? M.hat.freqs[i] : 318 * HAT_RATIOS[i]);
        s.a.set(M.hat.bp + M.hat.bpSpan * tone, 1.3, sr);
        s.b.set(M.hat.hp + 2200 * tone, 0.7, sr);
        s.c.set(9000, 0.7, sr);
        break;
      case 'crash':
        for (let i = 0; i < 6; i++) s.f[i] = r * (M.cym ? M.cym[i] * 1.6 : 405 * CRASH_RATIOS[i]);
        s.a.set(4600 + 4400 * tone, 0.75, sr);
        s.b.set(2800, 0.7, sr);
        s.c.set(7000, 0.7, sr);
        break;
      case 'ride':
        for (let i = 0; i < 6; i++) s.f[i] = 512 * r * RIDE_RATIOS[i];
        s.f[6] = 2420 * r; s.f[7] = 3710 * r;
        s.mul2 = decayMul(0.55 * p.decay, sr);
        s.a.set(6200 + 3000 * tone, 0.8, sr);
        s.b.set(3600, 0.7, sr);
        break;
      case 'cow':
        s.f[0] = M.cow[0] * r; s.f[1] = M.cow[1] * r;
        s.mul2 = decayMul(0.05, sr);
        s.a.set(1350 + 1700 * tone, 2.2, sr);
        break;
      case 'tomL': case 'tomM': case 'tomH':
        s.f[0] = TOM_BASE[s.voice] * r;
        s.a.set(TOM_BASE[s.voice] * r * 7, 1.2, sr);
        break;
      case 'tex':
        s.f[0] = r;
        s.a.set(800 * r, 0.9, sr);
        break;
    }
  }

  /** Render one slot's mono signal for `count` samples into `out` (before fade, pan and level). */
  render(s, out, count) {
    const sr = this.sr, p = s.p, tone = p.tone, vel = s.vel;
    for (let j = 0; j < count; j++) {
      const ts = s.t / sr;
      let x = 0;
      switch (s.voice) {
        case 'kick': {
          const K = s.m.kick;
          const f = s.f[0] * (1 + p.punch * K.sweep * Math.exp(-ts / s.f[1]));
          s.ph[0] += f / sr; if (s.ph[0] >= 1) s.ph[0] -= 1;
          const sn = Math.sin(TWO_PI * s.ph[0]);
          // shape rounds the sine toward a square-ish body (more punch); tanh keeps it smooth and band-limited enough
          const body = K.shape > 0 ? Math.tanh(sn * (1 + 3 * K.shape)) / Math.tanh(1 + 3 * K.shape) : sn;
          // a little second harmonic for brighter tones, fading as the body settles into the sub
          const h2 = Math.sin(2 * TWO_PI * s.ph[0]) * 0.25 * tone * Math.exp(-ts / 0.03);
          s.a.run(this.noise());
          const click = p.click * s.a.band * 2.2 * Math.exp(-ts / K.click);
          x = (body + h2) * s.env + click;
          s.env *= s.mul;
          break;
        }
        case 'snare': {
          const S = s.m.snare;
          const drop = 1 + S.drop * Math.exp(-ts / 0.012);
          s.ph[0] += (s.f[0] * drop) / sr; if (s.ph[0] >= 1) s.ph[0] -= 1;
          s.ph[1] += (s.f[1] * drop) / sr; if (s.ph[1] >= 1) s.ph[1] -= 1;
          const tones = (Math.sin(TWO_PI * s.ph[0]) * 0.6 + Math.sin(TWO_PI * s.ph[1]) * 0.4) * s.env2 * (1 - 0.45 * tone);
          const n = this.noise();
          s.a.run(n); s.b.run(n);
          x = tones * S.tone + s.a.band * S.noise * s.env + p.snap * s.b.high * Math.exp(-ts / 0.007);
          s.env *= s.mul; s.env2 *= s.mul2;
          break;
        }
        case 'clap': {
          let burst = 0;
          const B = s.m.clap;
          for (let i = B.length - 1; i >= 0; i--) {
            if (ts >= B[i]) { burst = Math.exp(-(ts - B[i]) / s.m.clapTau); break; }
          }
          const last = B[B.length - 1];
          let tail = 0;
          if (ts >= last) { tail = 0.55 * s.env * Math.min(1, (ts - last) / 0.002); s.env *= s.mul; }
          s.a.run(this.noise());
          s.b.run(s.a.band);
          x = s.b.high * Math.max(burst, tail) * 1.6;
          break;
        }
        case 'rim': {
          s.ph[0] += s.f[0] / sr; if (s.ph[0] >= 1) s.ph[0] -= 1;
          s.ph[1] += s.f[1] / sr; if (s.ph[1] >= 1) s.ph[1] -= 1;
          const hi = Math.sin(TWO_PI * s.ph[0]);
          const lo = 1 - 4 * Math.abs(s.ph[1] - 0.5);
          s.a.run(this.noise());
          x = (hi * (0.4 + 0.5 * tone) + lo * (0.6 - 0.4 * tone)) * s.env + s.a.high * 0.6 * Math.exp(-ts / 0.0008);
          s.env *= s.mul;
          break;
        }
        case 'chh': case 'ohh': case 'crash': {
          let m = 0;
          for (let i = 0; i < 6; i++) {
            const dt = s.f[i] / sr;
            s.ph[i] += dt; if (s.ph[i] >= 1) s.ph[i] -= 1;
            m += square(s.ph[i], Math.min(0.5, dt));
          }
          const noiseMix = s.voice === 'crash' ? (s.m.cym ? 0.25 : 0.55) + 0.25 * tone : s.m.hat.noise + s.m.hat.noiseTone * tone;
          const src = m * (1 / 6) * (1 - noiseMix) + this.noise() * noiseMix;
          s.a.run(src); s.b.run(s.a.band);
          s.c.run(s.b.high);
          const swell = s.voice === 'crash' ? Math.min(1, ts / 0.0015) : 1;
          x = (s.b.high * 0.75 + s.c.high * 0.35) * s.env * swell;
          s.env *= s.mul;
          break;
        }
        case 'ride': {
          let m = 0;
          for (let i = 0; i < 6; i++) {
            const dt = s.f[i] / sr;
            s.ph[i] += dt; if (s.ph[i] >= 1) s.ph[i] -= 1;
            m += square(s.ph[i], Math.min(0.5, dt));
          }
          s.ph[6] += s.f[6] / sr; if (s.ph[6] >= 1) s.ph[6] -= 1;
          s.ph[7] += s.f[7] / sr; if (s.ph[7] >= 1) s.ph[7] -= 1;
          const ping = (Math.sin(TWO_PI * s.ph[6]) + 0.6 * Math.sin(TWO_PI * s.ph[7])) * (0.15 + 0.35 * tone) * s.env2;
          s.a.run(m * (1 / 6) * 0.7 + this.noise() * 0.3); s.b.run(s.a.band);
          x = s.b.high * 0.9 * s.env + ping * 0.5;
          s.env *= s.mul; s.env2 *= s.mul2;
          break;
        }
        case 'cow': {
          const d0 = s.f[0] / sr, d1 = s.f[1] / sr;
          s.ph[0] += d0; if (s.ph[0] >= 1) s.ph[0] -= 1;
          s.ph[1] += d1; if (s.ph[1] >= 1) s.ph[1] -= 1;
          s.a.run((square(s.ph[0], d0) + square(s.ph[1], d1)) * 0.5);
          x = s.a.band * (0.6 * s.env2 + 0.4 * s.env);
          s.env *= s.mul; s.env2 *= s.mul2;
          break;
        }
        case 'tomL': case 'tomM': case 'tomH': {
          const f = s.f[0] * (1 + 0.55 * Math.exp(-ts / 0.045));
          s.ph[0] += f / sr; if (s.ph[0] >= 1) s.ph[0] -= 1;
          const body = Math.sin(TWO_PI * s.ph[0]) + 0.18 * tone * Math.sin(3 * TWO_PI * s.ph[0]);
          s.a.run(this.noise());
          x = body * s.env + s.a.band * 0.5 * tone * Math.exp(-ts / 0.012);
          s.env *= s.mul;
          break;
        }
        case 'tex': {
          // a swell of filtered noise (sin² over the decay time, so it starts and ends at zero) with crackle
          const D = Math.max(0.02, p.decay);
          const u = ts / D;
          if (u >= 1) { s.env = 0; break; }
          if ((s.t & 31) === 0) s.a.set((300 + 9000 * tone * Math.exp(-2.2 * u)) * s.f[0], 0.9, sr);
          let n = this.noise() * 0.6;
          if (this.noise() > 1 - (2 * (60 + 900 * (1 - tone))) / sr) n += this.noise() > 0 ? 2.5 : -2.5;
          s.a.run(n);
          const w = Math.sin(Math.PI * u);
          s.env = w * w;
          x = s.a.low * s.env;
          break;
        }
      }
      // 0.1 ms onset ramp (no step from silence into noise), then drive and level
      if (s.ramp < 1) { s.ramp = Math.min(1, s.ramp + 1 / (0.0001 * sr)); x *= s.ramp; }
      out[j] = drive(x * vel, p.drive) * TRIM[s.voice] * p.level;
      s.t++;
      if (s.fadeStep > 0) {
        s.fade -= s.fadeStep;
        if (s.fade <= 0) { s.fade = 0; s.active = false; }
      }
      out[j] *= s.fade;
      if (this.finished(s, ts)) s.active = false;
      if (!s.active) { for (let k = j + 1; k < count; k++) out[k] = 0; return j + 1; }
    }
    return count;
  }

  /** Has the slot decayed to silence? (The clap's tail starts after its last burst; tex ends at its decay time.) */
  finished(s, ts) {
    if (s.voice === 'tex') return ts >= Math.max(0.02, s.p.decay);
    if (s.voice === 'clap') return ts > s.m.clap[s.m.clap.length - 1] + 0.002 && s.env < FLOOR;
    if (s.voice === 'snare' || s.voice === 'ride' || s.voice === 'cow') return s.env < FLOOR && s.env2 < FLOOR;
    return ts > 0.005 && s.env < FLOOR;
  }

  /** Fill `left` and `right` (Float32Arrays) from the current frame on. */
  process(left, right) {
    const n = left.length;
    if (this.tmp.length < n) this.tmp = new Float32Array(n);
    left.fill(0); right.fill(0);
    let j0 = 0;
    while (j0 < n) {
      while (this.queue.length && this.queue[0].frame <= this.frame + j0) { const h = this.queue.shift(); this.start(h.voice, h.vel); }
      const next = this.queue.length ? this.queue[0].frame - this.frame : n;
      const j1 = Math.min(n, Math.max(j0 + 1, next));
      const count = j1 - j0;
      const tmp = this.tmp;
      for (const group of this.slots) {
        for (const s of group) {
          if (!s.active) continue;
          const done = this.render(s, tmp, count);
          for (let j = 0; j < done; j++) { left[j0 + j] += tmp[j] * s.gL; right[j0 + j] += tmp[j] * s.gR; }
        }
      }
      j0 = j1;
    }
    this.master(left, right);
    this.frame += n;
  }

  /** The kit's mix drive and crush, a DC blocker, then the soft ceiling. */
  master(left, right) {
    const { drive: dr, crush, gain } = this.mix, dc = this.dc, sr = this.sr;
    const bits = crush > 0 ? 16 - 12 * crush : 0;
    const q = bits ? 2 ** (bits - 1) : 0;
    const holdRate = crush > 0 ? sr * 2 ** (-3.2 * crush) : sr;
    const outs = [left, right];
    const ch = this.model.char;
    const lpA = ch && ch.lp ? 1 - Math.exp((-TWO_PI * ch.lp) / sr) : 0;
    const charStep = ch && ch.rate ? Math.min(1, ch.rate / sr) : 1;
    for (let j = 0; j < left.length; j++) {
      let hold = false, charHold = false;
      if (ch && ch.rate) { this.charPhase += charStep; if (this.charPhase >= 1) this.charPhase -= 1; else charHold = true; }
      if (crush > 0) { this.holdPhase += holdRate / sr; if (this.holdPhase >= 1) this.holdPhase -= Math.floor(this.holdPhase); else hold = true; }
      for (let c = 0; c < 2; c++) {
        const buf = outs[c];
        let x = drive(buf[j], dr);
        if (q) {
          if (hold) x = this.held[c]; else { x = Math.round(x * q) / q; this.held[c] = x; }
        }
        if (ch) {
          if (ch.lp) { this.lp[c] += lpA * (x - this.lp[c]); x = this.lp[c]; }
          else {
            // the model's digital stage works on the gained level, so 8 bits bite where the sound sits
            if (charHold) x = this.charHeld[c];
            else { const g = gain * 2.5; x = (ch.mu ? muQuant(x * g, ch.bits) : Math.round(x * g * 2 ** (ch.bits - 1)) / 2 ** (ch.bits - 1)) / g; this.charHeld[c] = x; }
          }
        }
        const y = x - dc.x1[c] + dc.r * dc.y1[c];
        dc.x1[c] = x; dc.y1[c] = y;
        buf[j] = ceiling(y * gain);
      }
    }
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class DrumProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this.core = new DrumCore(sampleRate, (Math.random() * 4294967296) >>> 0);
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'hit') this.core.push(m.frame, m.voice, m.vel);
        else if (m.type === 'params') this.core.setParams(m.voice, m.p);
        else if (m.type === 'mix') this.core.setMix(m);
        else if (m.type === 'clear') this.core.clear();
      };
    }
    process(_inputs, outputs) {
      const out = outputs[0];
      this.core.frame = currentFrame;
      this.core.process(out[0], out[1] || out[0]);
      return true;
    }
  }
  registerProcessor('drum-core', DrumProcessor);
}
