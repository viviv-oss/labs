// DISTORT: six distortion characters on one oversampled core. Tube (an asymmetric soft curve whose operating point
// slides down on loud peaks, a grid-current-like bias shift), Diode (a hard-kneed clipper, symmetric unless biased),
// Op-amp (a hard rail clip followed by a slew limit, so loud highs turn into triangles), Fuzz (a noise gate in front,
// a very hard asymmetric clip, and an octave-up blend from full-wave rectification), Tape (a soft asymmetric curve
// with a little hysteresis, a head bump at 90 Hz and a high-frequency loss that deepens with drive) and Rectifier
// (half-wave to full-wave blend, then a soft clip).
//
// Every curve runs at 2x or 4x through the halfband stages from drive.ts, so the harmonics it makes above Nyquist are
// filtered out instead of folding back. After the curve: a DC blocker, the tone tilt (drive.ts), the output gain and,
// with auto gain on, a level compensation from the drive plus a final safety limiter: identity below -3.5 dBFS,
// then a soft knee into a ceiling at -0.1 dBFS, so the output never reaches 0 dBFS whatever the settings.
import { DcBlock, type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush, smoothCoef } from '../core';
import { Duck, Halfband, Tilt, softClip } from './drive';

export const DISTORT_CHARACTERS = ['Tube', 'Diode', 'Op-amp', 'Fuzz', 'Tape', 'Rectifier'] as const;
export const DISTORT_OVERSAMPLE = ['2x', '4x'] as const;

export const DISTORT_PARAMS: readonly ParamSpec[] = [
  { id: 'character', label: 'Character', group: 'Distort', min: 0, max: DISTORT_CHARACTERS.length - 1, step: 1, default: 0, options: DISTORT_CHARACTERS },
  { id: 'drive', label: 'Drive', group: 'Distort', min: 0, max: 48, step: 0.1, default: 12, unit: 'dB' },
  { id: 'tone', label: 'Tone', group: 'Distort', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'bias', label: 'Bias', group: 'Distort', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'gate', label: 'Gate', group: 'Fuzz', min: -80, max: -20, step: 0.5, default: -80, unit: 'dB' },
  // Fuzz: blend of the full-wave rectified signal (octave up). Rectifier: half-wave (0) to full-wave (1).
  { id: 'octave', label: 'Octave', group: 'Fuzz', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB' },
  { id: 'autoGain', label: 'Auto gain', group: 'Output', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'On'] },
  { id: 'oversample', label: 'Oversample', group: 'Output', min: 0, max: DISTORT_OVERSAMPLE.length - 1, step: 1, default: 0, options: DISTORT_OVERSAMPLE },
];

/** Named starting points: only the params that differ from the defaults. */
export const DISTORT_PRESETS: readonly { name: string; why: string; values: Readonly<Record<string, number>> }[] = [
  { name: 'Warm Glass', why: 'Warm tube push for a thin pad: low drive, gentle bias.', values: { character: 0, drive: 8, bias: 0.15, tone: -0.15 } },
  { name: 'Hot Valve Lead', why: 'A lead that leans into the tube until it sags on the loudest notes.', values: { character: 0, drive: 26, bias: 0.3, tone: 0.2 } },
  { name: 'Pedal Crunch', why: 'Classic diode crunch for guitars and plucks, symmetric and bright.', values: { character: 1, drive: 20, tone: 0.25 } },
  { name: 'Rail Buzz', why: 'An op-amp slammed into its rails, for buzzy basses that need edges.', values: { character: 2, drive: 30, tone: -0.1 } },
  { name: 'Velcro Gate', why: 'Sputtering gated fuzz that chokes off between notes.', values: { character: 3, drive: 36, gate: -38, tone: -0.2 } },
  { name: 'Octave Up Fuzz', why: 'Fuzz with the octave blended in, for leads that ring an octave higher.', values: { character: 3, drive: 28, octave: 0.8, gate: -60 } },
  { name: 'Cassette Glue', why: 'Soft tape saturation that rounds off a drum bus and dulls the top a little.', values: { character: 4, drive: 10, tone: -0.1 } },
  { name: 'Octave Rectifier', why: 'Full-wave rectified bass, an octave up with a hollow edge.', values: { character: 5, drive: 6, octave: 1 } },
];

// ---- Curves (run at the oversampled rate) --------------------------------------------------------------------------
/** Tube: slope 1 at 0; the positive side flattens at 0.7 (grid current), the negative side runs on to 1.3 (cutoff). */
export const tubeCurve = (x: number): number => (x >= 0 ? 0.7 * softClip(x / 0.7) : 1.3 * softClip(x / 1.3));
/** Diode pair: x / (1 + x^4)^(1/4), a harder knee than tanh, odd and bounded to ±1. */
export const diodeCurve = (x: number): number => { const x2 = x * x; return x / Math.sqrt(Math.sqrt(1 + x2 * x2)); };
/** Fuzz: very hard, slightly asymmetric (the negative side clips a little earlier). */
export const fuzzCurve = (x: number): number => (x >= 0 ? softClip(2 * x) : 0.85 * softClip((2 * x) / 0.85));
/** Tape: soft and a little asymmetric. */
export const tapeCurve = (x: number): number => (x >= 0 ? softClip(x) : 0.85 * softClip(x / 0.85));

/** Final ceiling: identity below KNEE, then a soft knee that never passes CEIL (-0.1 dBFS). */
export const CEIL = dbToGain(-0.1);
const KNEE = dbToGain(-3.5);
export function safetyLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const y = KNEE + (CEIL - KNEE) * softClip((a - KNEE) / (CEIL - KNEE));
  return x < 0 ? -y : y;
}

/** Auto gain in dB for a drive in dB: follows the drive closely to 12 dB, then slowly (a clipped signal stops growing). */
export const autoGainDb = (driveDb: number): number => -(0.8 * Math.min(driveDb, 12) + 0.2 * Math.max(0, driveDb - 12));
const CHAR_TRIM_DB = [0, 0, -1, -3, 0, 3]; // per character, so a switch lands at about the same loudness

class Chan {
  up1 = new Halfband(); dn1 = new Halfband(); up2 = new Halfband(); dn2 = new Halfband();
  dc: DcBlock; tilt: Tilt;
  gc = 0; // tube: grid-current bias shift
  slew = 0; // op-amp: slew-limited output
  fb = 0; // tape: last output (hysteresis feel)
  gateEnv = 0; gateGain = 1; // fuzz gate
  bump = [0, 0, 0, 0]; // tape head bump biquad (x1, x2, y1, y2)
  hf = 0; // tape HF-loss one-pole state
  constructor(sr: number) { this.dc = new DcBlock(sr, 8); this.tilt = new Tilt(sr, 1000); }
  clear(): void {
    this.up1.clear(); this.dn1.clear(); this.up2.clear(); this.dn2.clear(); this.dc.clear(); this.tilt.clear();
    this.gc = 0; this.slew = 0; this.fb = 0; this.gateEnv = 0; this.gateGain = 1; this.bump.fill(0); this.hf = 0;
  }
}

export interface DistortOptions {
  /** Smoothing time for drive, bias, octave and output (ms). Tests use 0 to compare with an unsmoothed twin. */
  ms?: number;
  /** Test hook: force the oversampling factor (1 = none) regardless of the param. */
  forceOs?: 1 | 2 | 4;
}

export class DistortDsp implements EffectDsp {
  private character = 0; private osParam = 0; private autoGain = 1;
  private driveDb = 12; private outDb = 0; private gateDb = -80;
  private readonly sDrive: Smoother; private readonly sBias: Smoother; private readonly sTone: Smoother;
  private readonly sOct: Smoother; private readonly sOut: Smoother; private readonly sLim: Smoother;
  private readonly duck: Duck;
  private readonly ch: [Chan, Chan];
  private toneDb = 0; private toneCount = 0;
  // Per-oversampling-rate constants, set by setRate().
  private os = 2; private gcAtk = 0; private gcRel = 0; private slewMax = 0;
  private readonly gAtk: number; private readonly gRel: number; private readonly gSmooth: number;
  private readonly bumpB: [number, number, number]; private readonly bumpA: [number, number];

  constructor(private readonly sr: number, private readonly opts: DistortOptions = {}) {
    const ms = opts.ms ?? 20;
    this.sDrive = new Smoother(sr, dbToGain(12), ms); this.sBias = new Smoother(sr, 0, ms); this.sTone = new Smoother(sr, 0, ms);
    this.sOct = new Smoother(sr, 0, ms); this.sOut = new Smoother(sr, 1, ms); this.sLim = new Smoother(sr, 1, ms);
    this.duck = new Duck(sr);
    this.ch = [new Chan(sr), new Chan(sr)];
    this.gAtk = smoothCoef(sr, 1); this.gRel = smoothCoef(sr, 60); this.gSmooth = smoothCoef(sr, 3);
    // Head bump: a peaking bell, +3 dB at 90 Hz, Q 0.9 (bilinear, prewarped).
    const w0 = (2 * Math.PI * 90) / sr, A = dbToGain(3 / 2), al = Math.sin(w0) / (2 * 0.9), c = Math.cos(w0);
    const a0 = 1 + al / A;
    this.bumpB = [(1 + al * A) / a0, (-2 * c) / a0, (1 - al * A) / a0];
    this.bumpA = [(-2 * c) / a0, (1 - al / A) / a0];
    this.setRate();
    this.updateOut();
  }

  private setRate(): void {
    this.os = this.opts.forceOs ?? (this.osParam === 0 ? 2 : 4);
    const fs = this.sr * this.os;
    this.gcAtk = smoothCoef(fs, 2); this.gcRel = smoothCoef(fs, 80);
    // Slew limit: a full ±1 swing can follow a sine up to about 7 kHz; faster edges become ramps.
    this.slewMax = (2 * Math.PI * 7000) / fs;
  }

  private updateOut(): void {
    const comp = this.autoGain ? dbToGain(autoGainDb(this.driveDb) + CHAR_TRIM_DB[this.character]!) : 1;
    this.sOut.set(dbToGain(this.outDb) * comp);
  }

  setParam(id: string, v: number): void {
    switch (id) {
      // Choices go through one duck: the output ramps down, every pending choice is applied at once, then back up.
      case 'character': this.next.character = v; this.requestChoices(); break;
      case 'oversample': this.next.osParam = v; this.requestChoices(); break;
      case 'autoGain': this.next.autoGain = v; this.requestChoices(); break;
      case 'drive': this.driveDb = v; this.sDrive.set(dbToGain(v)); this.updateOut(); break;
      case 'bias': this.sBias.set(v * 0.5); break;
      case 'tone': this.sTone.set(v * 8); break;
      case 'gate': this.gateDb = v; break;
      case 'octave': this.sOct.set(v); break;
      case 'output': this.outDb = v; this.updateOut(); break;
    }
  }

  private readonly next = { character: 0, osParam: 0, autoGain: 1 };
  private requestChoices(): void {
    const n = this.next;
    if (n.character === this.character && n.osParam === this.osParam && n.autoGain === this.autoGain) return;
    this.duck.request(() => {
      this.character = n.character; this.osParam = n.osParam; this.autoGain = n.autoGain;
      this.setRate(); this.clearState(); this.updateOut();
      this.sOut.setNow(this.sOut.goal); this.sLim.setNow(this.autoGain);
    });
  }

  /** One oversampled sample through the current character's curve. */
  private shape(u: number, c: Chan, oct: number): number {
    switch (this.character) {
      case 0: { // Tube: positive peaks past 0.4 charge a bias shift that pulls the operating point down.
        const t = u > 0.4 ? 0.35 * (u - 0.4) : 0;
        c.gc += (t - c.gc) * (t > c.gc ? this.gcAtk : this.gcRel);
        if (c.gc > 1.5) c.gc = 1.5;
        c.gc = flush(c.gc);
        return tubeCurve(u - c.gc + 0.08); // a fixed small offset: the triode idles a little off centre
      }
      case 1: return diodeCurve(u);
      case 2: { // Op-amp: rails at ±1 (a short soft knee), then the output can only move slewMax per sample.
        const au = Math.abs(u);
        const railed = au <= 0.9 ? u : (u < 0 ? -1 : 1) * (0.9 + 0.1 * softClip((au - 0.9) / 0.1));
        const d = railed - c.slew;
        c.slew += this.slewMax * softClip(d / this.slewMax); // a soft slew limit: smooth corners, less aliasing
        return c.slew;
      }
      case 3: { // Fuzz: pre-clip, blend in the full-wave rectified copy (octave up), then the hard fuzz curve.
        const v = softClip(u);
        const w = v + (2 * Math.abs(v) - 1 + 0.36 - v) * oct; // |v| recentred so the blend adds less DC
        return fuzzCurve(1.5 * w);
      }
      case 4: { // Tape: a touch of the last output lags the curve (hysteresis feel).
        const y = tapeCurve(u + 0.1 * c.fb);
        c.fb = y;
        return y;
      }
      default: { // Rectifier: half-wave (oct 0) to full-wave (oct 1), then soft.
        const r = 0.5 * (u * (1 - oct) + Math.abs(u) * (1 + oct));
        return softClip(2 * r - 0.3 * oct);
      }
    }
  }

  private runChan(x: number, c: Chan, drive: number, bias: number, oct: number): number {
    if (this.character === 3 && this.gateDb > -79.9) {
      // Gate (fuzz): a fast follower; below the threshold the gain falls as the cube of the level ratio.
      const a = Math.abs(x);
      c.gateEnv = flush(c.gateEnv + (a - c.gateEnv) * (a > c.gateEnv ? this.gAtk : this.gRel));
      const t = dbToGain(this.gateDb), q = c.gateEnv / t;
      const target = q >= 1 ? 1 : q * q * q;
      c.gateGain = flush(c.gateGain + (target - c.gateGain) * this.gSmooth);
      x *= c.gateGain;
    }
    const u = x * drive + bias;
    let y: number;
    if (this.os === 1) y = this.shape(u, c, oct);
    else if (this.os === 2) {
      c.up1.up(u);
      const a = this.shape(c.up1.a, c, oct), b = this.shape(c.up1.b, c, oct);
      y = c.dn1.down(a, b);
    } else {
      c.up1.up(u);
      const a = c.up1.a, b = c.up1.b;
      c.up2.up(a); const a1 = this.shape(c.up2.a, c, oct), a2 = this.shape(c.up2.b, c, oct);
      c.up2.up(b); const b1 = this.shape(c.up2.a, c, oct), b2 = this.shape(c.up2.b, c, oct);
      y = c.dn1.down(c.dn2.down(a1, a2), c.dn2.down(b1, b2));
    }
    if (this.character === 4) {
      // Head bump (biquad), then HF loss: a one-pole whose corner falls from 16 kHz to 5 kHz as drive rises.
      const s = c.bump, b = this.bumpB, aa = this.bumpA;
      const z = b[0] * y + b[1] * s[0]! + b[2] * s[1]! - aa[0] * s[2]! - aa[1] * s[3]!;
      s[1] = s[0]!; s[0] = y; s[3] = s[2]!; s[2] = flush(z);
      y = z;
      const hz = 16000 / (1 + 2.2 * Math.min(1, Math.log10(drive) / 2.4));
      const w = Math.tan((Math.PI * Math.min(hz, this.sr * 0.45)) / this.sr), g = w / (1 + w);
      const v = (y - c.hf) * g; const lp = v + c.hf; c.hf = flush(lp + v);
      y = lp;
    }
    return y;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const [cl, cr] = this.ch;
    for (let i = 0; i < n; i++) {
      const drive = this.sDrive.next(), bias = this.sBias.next(), oct = this.sOct.next(), tone = this.sTone.next();
      if (--this.toneCount <= 0 || Math.abs(tone - this.toneDb) > 0.05) {
        this.toneDb = tone; cl.tilt.set(tone); cr.tilt.set(tone); this.toneCount = 16;
      }
      const g = this.sOut.next(), lim = this.sLim.next(), duck = this.duck.next();
      let a = this.runChan(l[i]!, cl, drive, bias, oct);
      let b = this.runChan(r[i]!, cr, drive, bias, oct);
      a = cl.tilt.run(cl.dc.run(a)) * g; b = cr.tilt.run(cr.dc.run(b)) * g;
      if (lim > 0) { a += (safetyLimit(a) - a) * lim; b += (safetyLimit(b) - b) * lim; }
      l[i] = a * duck; r[i] = b * duck;
    }
  }

  private clearState(): void { this.ch[0].clear(); this.ch[1].clear(); }
  snap(): void {
    this.duck.settle();
    for (const s of [this.sDrive, this.sBias, this.sTone, this.sOct, this.sOut, this.sLim]) s.setNow(s.goal);
    this.toneDb = this.sTone.value; this.ch[0].tilt.set(this.toneDb); this.ch[1].tilt.set(this.toneDb);
  }
  reset(): void { this.duck.settle(); this.clearState(); }
}

export const DISTORT: EffectDef = {
  type: 'distort', name: 'Distort',
  line: 'fuzuf distortion: tube, diode, op-amp, fuzz, tape or rectifier, oversampled, with auto gain under 0 dBFS.',
  params: DISTORT_PARAMS, tail: 0, create: (sr) => new DistortDsp(sr),
};
