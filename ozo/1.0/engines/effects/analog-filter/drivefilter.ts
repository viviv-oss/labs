// DRIVEFILTER: drive and a resonant filter that interact. Four filter models, all run at 2x through the halfband
// stages from drive.ts:
//   Ladder  - four one-pole stages in a loop with negative feedback. The feedback is solved without a unit delay
//             (the linear loop equation is solved for the fourth stage's output each sample), and the loop input
//             passes a soft saturator, so resonance goes up to self-oscillation and stays bounded. Slope taps the output
//             after stage 1 to 4 (6 to 24 dB/oct, as on the Sub 37); the feedback stays on stage four. Like the hardware,
//             the pass band drops as resonance rises (only half made up). Inside: each stage's input saturates too.
//   SVF     - a trapezoidal state-variable filter; Inside saturates the two integrator states, so drive squashes the
//             resonance. Morph blends low-pass, band-pass and high-pass.
//   Comb    - a feedback comb with the saturator in the loop and a gentle damping low-pass; its loop delay is
//             corrected for the damping filter's phase delay, so it rings at the cutoff frequency (Tuning: Note snaps
//             it to the nearest equal-tempered note, A = 440 Hz).
//   Formant - three parallel band-passes on vowel formant tables (a, e, i, o, u; male voice), morphed continuously;
//             cutoff shifts the whole set (1 kHz = the table as written), resonance narrows the bands.
// Placement Pre drives a soft clip in front of the filter; Inside puts the drive inside the filter's loop or states.
// An envelope follower moves the cutoff in octaves. After the filter: a DC blocker, the output gain, and with auto
// gain on, a drive-based level compensation and the same -0.1 dBFS safety limiter as Distort.
import { DcBlock, DelayLine, type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush, smoothCoef } from '../core';
import { autoGainDb, safetyLimit } from './distort';
import { Duck, Halfband, softClip } from './drive';

export const DF_MODELS = ['Ladder', 'SVF', 'Comb', 'Formant'] as const;
export const DF_PLACEMENTS = ['Pre', 'Inside'] as const;
export const DF_TUNING = ['Free', 'Note'] as const;
/** Ladder only: which stage the output is taken from (as on the Sub 37); the feedback always comes from stage four. */
export const DF_SLOPES = ['6 dB', '12 dB', '18 dB', '24 dB'] as const;

export const DRIVEFILTER_PARAMS: readonly ParamSpec[] = [
  { id: 'model', label: 'Model', group: 'Filter', min: 0, max: DF_MODELS.length - 1, step: 1, default: 0, options: DF_MODELS },
  { id: 'placement', label: 'Drive at', group: 'Drive', min: 0, max: 1, step: 1, default: 1, options: DF_PLACEMENTS },
  { id: 'drive', label: 'Drive', group: 'Drive', min: 0, max: 36, step: 0.1, default: 6, unit: 'dB' },
  { id: 'cutoff', label: 'Cutoff', group: 'Filter', min: 20, max: 20000, step: 1, default: 1000, unit: 'Hz', curve: 'log' },
  { id: 'tuning', label: 'Tuning', group: 'Filter', min: 0, max: 1, step: 1, default: 0, options: DF_TUNING },
  { id: 'resonance', label: 'Resonance', group: 'Filter', min: 0, max: 1, step: 0.01, default: 0.3 },
  // Formant: a-e-i-o-u (0..4). SVF: low-pass (0), band-pass (2), high-pass (4).
  { id: 'morph', label: 'Morph', group: 'Filter', min: 0, max: 4, step: 0.01, default: 0 },
  { id: 'envAmount', label: 'Env amount', group: 'Envelope', min: -4, max: 4, step: 0.01, default: 0, unit: 'oct' },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB' },
  { id: 'autoGain', label: 'Auto gain', group: 'Output', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'On'] },
  // Last, so saved racks and presets keep their meaning: an unset slope is the 24 dB ladder it always was.
  { id: 'slope', label: 'Ladder slope', group: 'Filter', min: 0, max: 3, step: 1, default: 3, options: DF_SLOPES },
];

/** Named starting points: only the params that differ from the defaults. */
export const DRIVEFILTER_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Squelch Ladder', why: 'Acid bass squelch: a driven ladder near self-oscillation that opens with each note.', values: { model: 0, drive: 14, cutoff: 600, resonance: 0.85, envAmount: 2.5 } },
  { name: 'Singing Ladder', why: 'The ladder self-oscillating on a note, for a sine-like whistle under a sound.', values: { model: 0, placement: 0, drive: 0, cutoff: 880, tuning: 1, resonance: 1 } },
  { name: 'Gritty Band', why: 'A driven band-pass that turns a drum loop into a narrow, crunchy mid line.', values: { model: 1, drive: 18, cutoff: 1500, resonance: 0.7, morph: 2 } },
  { name: 'Warm Low Cut', why: 'Gentle SVF low-pass with a little drive, to round off a harsh synth.', values: { model: 1, placement: 0, drive: 4, cutoff: 3500, resonance: 0.2 } },
  { name: 'Metal Pipe', why: 'A tuned comb in Note mode that rings drums at a pitch, with grit in the loop.', values: { model: 2, drive: 9, cutoff: 110, tuning: 1, resonance: 0.9 } },
  { name: 'Talking Fuzz', why: 'A driven formant filter that makes a bass say "ah" to "oh" as morph moves.', values: { model: 3, drive: 15, resonance: 0.6, morph: 3 } },
  { name: 'Ee Lead', why: 'An "ee" vowel on a lead, with the envelope lifting the formants on loud notes.', values: { model: 3, placement: 0, drive: 8, resonance: 0.7, morph: 2, envAmount: 0.7 } },
];

// ---- Vowel formants (adult male voice; F1-F3 in Hz, bandwidths in Hz, levels in dB re F1) ---------------------------
// Drafted with a local model (qwen3:8b) and corrected against commonly published averages for male speakers.
export const VOWELS: readonly { name: string; f: readonly number[]; bw: readonly number[]; db: readonly number[] }[] = [
  { name: 'a', f: [730, 1090, 2440], bw: [100, 120, 160], db: [0, -6, -14] },
  { name: 'e', f: [530, 1840, 2480], bw: [80, 120, 160], db: [0, -10, -16] },
  { name: 'i', f: [270, 2290, 3010], bw: [60, 120, 200], db: [0, -16, -18] },
  { name: 'o', f: [570, 840, 2410], bw: [80, 100, 160], db: [0, -4, -20] },
  { name: 'u', f: [300, 870, 2240], bw: [60, 90, 160], db: [0, -10, -26] },
];

/** Formant set at a morph position 0..4: frequencies glide in log, bandwidths and levels linearly. */
export function formantsAt(morph: number): { f: number[]; bw: number[]; amp: number[] } {
  const m = Math.max(0, Math.min(4, morph)), i = Math.min(3, Math.floor(m)), t = m - i;
  const a = VOWELS[i]!, b = VOWELS[i + 1]!;
  const f = [0, 1, 2].map((k) => a.f[k]! * (b.f[k]! / a.f[k]!) ** t);
  const bw = [0, 1, 2].map((k) => a.bw[k]! + (b.bw[k]! - a.bw[k]!) * t);
  const amp = [0, 1, 2].map((k) => dbToGain(a.db[k]! + (b.db[k]! - a.db[k]!) * t));
  return { f, bw, amp };
}

/** Nearest equal-tempered note (A = 440 Hz). */
export const snapToNote = (hz: number): number => 440 * 2 ** (Math.round(12 * Math.log2(hz / 440)) / 12);

/** Phase delay in samples of the TPT one-pole low-pass with coefficient g = tan(pi fc / fs), at w radians/sample. */
export function onePolePhaseDelay(g: number, w: number): number {
  const den = Math.atan2(-(g - 1) * Math.sin(w), 1 + g + (g - 1) * Math.cos(w));
  return (w / 2 + den) / w;
}

const sat1 = (x: number): number => softClip(x); // bounded to ±1
const sat3 = (x: number): number => 3 * softClip(x / 3); // bounded to ±3, near-linear below 1

class Chan {
  up = new Halfband(); dn = new Halfband();
  s = [0, 0, 0, 0]; // ladder stages
  v1 = 0; v2 = 0; // svf states
  comb: DelayLine; damp = 0;
  f = [0, 0, 0, 0, 0, 0]; // formant svf states, two per band
  dc: DcBlock;
  constructor(sr: number, maxDelay: number) { this.comb = new DelayLine(maxDelay); this.dc = new DcBlock(sr, 8); }
  clear(): void {
    this.up.clear(); this.dn.clear(); this.s.fill(0); this.v1 = 0; this.v2 = 0;
    this.comb.clear(); this.damp = 0; this.f.fill(0); this.dc.clear();
  }
}

export interface DriveFilterOptions {
  /** Smoothing time for drive, cutoff, resonance, morph and output (ms). Tests use 0 for an unsmoothed twin. */
  ms?: number;
  /** Test hook: 1 runs the filter at the base rate with no oversampling. */
  forceOs?: 1 | 2;
}

const LADDER_K = 4.3; // feedback at full resonance: past the linear self-oscillation point (4)

export class DriveFilterDsp implements EffectDsp {
  private model = 0; private placement = 1; private autoGain = 1; private slope = 3;
  private readonly next = { model: 0, placement: 1, autoGain: 1, slope: 3 };
  private tuning = 0; private rawCut = 1000; private driveDb = 6; private outDb = 0;
  private readonly sDrive: Smoother; private readonly sCut: Smoother; private readonly sRes: Smoother;
  private readonly sMorph: Smoother; private readonly sEnvAmt: Smoother; private readonly sMod: Smoother;
  private readonly sOut: Smoother; private readonly sLim: Smoother;
  private readonly duck: Duck;
  private readonly ch: [Chan, Chan];
  private readonly os: number; private readonly fs: number;
  private env = 0; private readonly atk: number; private readonly rel: number;
  // Per-sample coefficients shared by both channels.
  private G = 0; private k = 0; private g = 0; private combD = 2; private combFb = 0; private combIn = 1; private dampG = 0;
  private wLp = 1; private wBp = 0; private wHp = 0;
  private readonly fg = [0, 0, 0]; private readonly fk = [1, 1, 1]; private readonly fa = [1, 0, 0];
  private morphCache = -1; private fCache = formantsAt(0); private combCount = 0; private combTau = 0;

  constructor(private readonly sr: number, opts: DriveFilterOptions = {}) {
    const ms = opts.ms ?? 20;
    this.os = opts.forceOs ?? 2; this.fs = sr * this.os;
    this.sDrive = new Smoother(sr, dbToGain(6), ms); this.sCut = new Smoother(sr, Math.log2(1000), ms);
    this.sRes = new Smoother(sr, 0.3, ms); this.sMorph = new Smoother(sr, 0, ms); this.sEnvAmt = new Smoother(sr, 0, ms);
    this.sMod = new Smoother(sr, 0, 3); this.sOut = new Smoother(sr, 1, ms); this.sLim = new Smoother(sr, 1, ms);
    this.duck = new Duck(sr);
    const maxDelay = Math.ceil(this.fs / 18) + 8;
    this.ch = [new Chan(sr, maxDelay), new Chan(sr, maxDelay)];
    this.atk = smoothCoef(sr, 3); this.rel = smoothCoef(sr, 120);
    this.updateOut();
  }

  private updateOut(): void {
    this.sOut.set(dbToGain(this.outDb) * (this.autoGain ? dbToGain(autoGainDb(this.driveDb)) : 1));
  }
  private updateCut(): void { this.sCut.set(Math.log2(this.tuning ? snapToNote(this.rawCut) : this.rawCut)); }
  private requestChoices(): void {
    const n = this.next;
    if (n.model === this.model && n.placement === this.placement && n.autoGain === this.autoGain && n.slope === this.slope) return;
    this.duck.request(() => {
      this.model = n.model; this.placement = n.placement; this.autoGain = n.autoGain; this.slope = n.slope;
      this.ch[0].clear(); this.ch[1].clear(); this.updateOut();
      this.sOut.setNow(this.sOut.goal); this.sLim.setNow(this.autoGain);
    });
  }

  setParam(id: string, v: number): void {
    switch (id) {
      case 'model': this.next.model = v; this.requestChoices(); break;
      case 'placement': this.next.placement = v; this.requestChoices(); break;
      case 'autoGain': this.next.autoGain = v; this.requestChoices(); break;
      case 'slope': this.next.slope = Math.max(0, Math.min(3, Math.round(v))); this.requestChoices(); break;
      case 'drive': this.driveDb = v; this.sDrive.set(dbToGain(v)); this.updateOut(); break;
      case 'cutoff': this.rawCut = v; this.updateCut(); break;
      case 'tuning': this.tuning = v; this.updateCut(); break;
      case 'resonance': this.sRes.set(v); break;
      case 'morph': this.sMorph.set(v); break;
      case 'envAmount': this.sEnvAmt.set(v); break;
      case 'output': this.outDb = v; this.updateOut(); break;
    }
  }

  /** Coefficients for the current model, from the smoothed cutoff (Hz), resonance and morph. */
  private coefs(hz: number, res: number, morph: number): void {
    const nyq = this.sr * 0.45;
    switch (this.model) {
      case 0: {
        const g = Math.tan((Math.PI * Math.min(hz, nyq)) / this.fs);
        this.G = g / (1 + g); this.k = LADDER_K * res; break;
      }
      case 1: {
        this.g = Math.tan((Math.PI * Math.min(hz, nyq)) / this.fs); this.k = 2 - 1.97 * res;
        const p = morph / 4;
        this.wLp = Math.max(0, 1 - 2 * p); this.wHp = Math.max(0, 2 * p - 1); this.wBp = 1 - this.wLp - this.wHp;
        break;
      }
      case 2: {
        const f = Math.min(hz, nyq);
        // Damping low-pass in the loop, its phase delay at the ring frequency taken off the delay (refreshed every 8).
        if (--this.combCount <= 0) {
          const dh = Math.min(0.42 * this.fs, Math.max(6000, 6 * f));
          const gd = Math.tan((Math.PI * dh) / this.fs);
          this.dampG = gd / (1 + gd);
          this.combTau = onePolePhaseDelay(gd, (2 * Math.PI * f) / this.fs);
          this.combCount = 8;
        }
        this.combD = Math.max(2, this.fs / f - this.combTau);
        this.combFb = 0.985 * res; this.combIn = 1 - 0.7 * this.combFb;
        break;
      }
      default: {
        if (Math.abs(morph - this.morphCache) > 1e-4) { this.fCache = formantsAt(morph); this.morphCache = morph; }
        const shift = Math.max(0.25, Math.min(4, hz / 1000)), bwScale = 2.5 - 2.1 * res;
        for (let b = 0; b < 3; b++) {
          const f = Math.min(nyq, this.fCache.f[b]! * shift);
          this.fg[b] = Math.tan((Math.PI * f) / this.fs);
          this.fk[b] = Math.min(2, (this.fCache.bw[b]! * shift * bwScale) / f); // k = 1/Q = bandwidth / centre
          this.fa[b] = this.fCache.amp[b]!;
        }
      }
    }
  }

  /** One sample at the filter rate. */
  private tick(x: number, c: Chan, d: number): number {
    const inside = this.placement === 1;
    switch (this.model) {
      case 0: { // Ladder
        const G = this.G, b = 1 - G, s = c.s, k = this.k;
        const xin = inside ? x * d : sat1(x * d);
        const S = b * (G * G * G * s[0]! + G * G * s[1]! + G * s[2]! + s[3]!);
        const G4 = G * G * G * G;
        const y4 = (G4 * xin + S) / (1 + k * G4); // the linear loop solved for this sample's output
        let u = inside ? sat1(xin - k * y4) : sat3(xin - k * y4), tap = 0;
        for (let i = 0; i < 4; i++) {
          const inp = inside ? sat1(u) : u;
          const v = G * (inp - s[i]!); const y = v + s[i]!; s[i] = flush(y + v);
          u = y;
          if (i === this.slope) tap = y; // the slope: 6 dB per stage
        }
        return tap * (1 + 0.5 * k); // bass loss with resonance, half made up
      }
      case 1: { // SVF
        const g = this.g, k = this.k;
        const xin = inside ? x * d : sat1(x * d);
        const sat = inside ? sat1 : sat3;
        const hp = (xin - (k + g) * c.v1 - c.v2) / (1 + g * (g + k));
        const a = g * hp; const bp = a + c.v1; c.v1 = flush(sat(bp + a));
        const e = g * bp; const lp = e + c.v2; c.v2 = flush(sat(lp + e));
        return sat3(this.wLp * lp + this.wBp * bp + this.wHp * hp); // driven hard inside, the outputs can overshoot the states
      }
      case 2: { // Comb
        const fbk = c.comb.readCubic(this.combD);
        const vd = (fbk - c.damp) * this.dampG; const damped = vd + c.damp; c.damp = flush(damped + vd);
        const y = inside ? sat1(x * d * this.combIn + this.combFb * damped)
          : sat3(sat1(x * d) * this.combIn + this.combFb * damped);
        c.comb.write(y);
        return y;
      }
      default: { // Formant
        const xin = inside ? x * d : sat1(x * d);
        const sat = inside ? sat1 : sat3;
        const st = c.f;
        let out = 0;
        for (let b = 0; b < 3; b++) {
          const g = this.fg[b]!, k = this.fk[b]!, i1 = 2 * b, i2 = i1 + 1;
          const hp = (xin - (k + g) * st[i1]! - st[i2]!) / (1 + g * (g + k));
          const a = g * hp; const bp = a + st[i1]!; st[i1] = flush(sat(bp + a));
          const e = g * bp; const lp = e + st[i2]!; st[i2] = flush(sat(lp + e));
          out += this.fa[b]! * k * bp; // k * bp: unity gain at the band's centre
        }
        return sat3(out);
      }
    }
  }

  private runChan(x: number, c: Chan, d: number): number {
    if (this.os === 1) return this.tick(x, c, d);
    c.up.up(x);
    const a = this.tick(c.up.a, c, d), b = this.tick(c.up.b, c, d);
    return c.dn.down(a, b);
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const [cl, cr] = this.ch;
    const lo = Math.log2(20), hi = Math.log2(this.sr * 0.45);
    for (let i = 0; i < n; i++) {
      const a0 = l[i]!, b0 = r[i]!;
      const lvl = Math.max(Math.abs(a0), Math.abs(b0));
      this.env = flush(this.env + (lvl - this.env) * (lvl > this.env ? this.atk : this.rel));
      const e01 = this.env > 0.001 ? Math.min(1, 1 + Math.log2(this.env) * (6.0206 / 60)) : 0;
      this.sMod.set(e01 * this.sEnvAmt.next());
      const oct = Math.max(lo, Math.min(hi, this.sCut.next() + this.sMod.next()));
      this.coefs(2 ** oct, this.sRes.next(), this.sMorph.next());
      const d = this.sDrive.next(), g = this.sOut.next(), lim = this.sLim.next(), duck = this.duck.next();
      let a = cl.dc.run(this.runChan(a0, cl, d)) * g, b = cr.dc.run(this.runChan(b0, cr, d)) * g;
      if (lim > 0) { a += (safetyLimit(a) - a) * lim; b += (safetyLimit(b) - b) * lim; }
      l[i] = a * duck; r[i] = b * duck;
    }
  }

  snap(): void {
    this.duck.settle();
    for (const s of [this.sDrive, this.sCut, this.sRes, this.sMorph, this.sEnvAmt, this.sMod, this.sOut, this.sLim]) s.setNow(s.goal);
    this.combCount = 0;
  }
  reset(): void {
    this.duck.settle(); this.ch[0].clear(); this.ch[1].clear();
    this.env = 0; this.sMod.setNow(0); this.combCount = 0;
  }
}

export const DRIVEFILTER: EffectDef = {
  type: 'drivefilter', name: 'Drive filter',
  line: 'fuzuf drive filter: ladder, SVF, comb or vowel formants with drive before or inside the loop, oversampled.',
  params: DRIVEFILTER_PARAMS, tail: 1.5, create: (sr) => new DriveFilterDsp(sr),
};
