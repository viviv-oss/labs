// Drive: saturation in four flavours. Soft (a smooth rational tanh), Tape (asymmetric soft clip between a pre-emphasis
// and its exact inverse de-emphasis, with a touch of output feedback for a hysteresis feel), Fold (a sine wavefolder)
// and Bitcrush (bit depth plus sample-rate hold, aliased on purpose). Soft, Tape and Fold run oversampled 2x or 4x
// through halfband FIR stages designed here at load time, so the harmonics a shaper makes above Nyquist are filtered
// out instead of folding back into the audio band. Bias makes the curve asymmetric (even harmonics); a DC blocker after
// the shaper removes the offset it leaves. Tone is a first-order tilt after the shaper.
import { DcBlock, type EffectDef, type EffectDsp, type ParamSpec, Smoother, dbToGain, flush } from '../core';

export const DRIVE_MODES = ['Soft', 'Tape', 'Fold', 'Bitcrush'] as const;
export const OVERSAMPLE = ['Off', '2x', '4x'] as const;

export const DRIVE_PARAMS: readonly ParamSpec[] = [
  { id: 'mode', label: 'Mode', group: 'Drive', min: 0, max: DRIVE_MODES.length - 1, step: 1, default: 0, options: DRIVE_MODES },
  { id: 'drive', label: 'Drive', group: 'Drive', min: 0, max: 36, step: 0.1, default: 12, unit: 'dB' },
  { id: 'bias', label: 'Bias', group: 'Drive', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'tone', label: 'Tone', group: 'Drive', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'bits', label: 'Bits', group: 'Crush', min: 1, max: 16, step: 0.1, default: 8 },
  { id: 'crushHz', label: 'Rate', group: 'Crush', min: 200, max: 48000, step: 1, default: 12000, unit: 'Hz', curve: 'log' },
  { id: 'output', label: 'Output', group: 'Output', min: -24, max: 12, step: 0.1, default: 0, unit: 'dB' },
  { id: 'autoGain', label: 'Auto gain', group: 'Output', min: 0, max: 1, step: 1, default: 1, options: ['Off', 'On'] },
  { id: 'oversample', label: 'Oversample', group: 'Output', min: 0, max: OVERSAMPLE.length - 1, step: 1, default: 1, options: OVERSAMPLE },
];

// ---- Halfband FIR (2x up and down) ---------------------------------------------------------------------------------
// A halfband low-pass has every even tap zero except the centre (0.5), so each polyphase branch is short: one branch is
// a pure delay, the other HB_TAPS taps. Designed as a Kaiser-windowed sinc; the odd taps are then normalised so each
// branch passes DC at exactly unity.
const HB_M = 23; // half-length (odd); 24 non-zero side taps
const HB_TAPS = HB_M + 1;

function besselI0(x: number): number {
  let sum = 1, term = 1;
  for (let k = 1; k < 40; k++) { term *= (x / (2 * k)) ** 2; sum += term; if (term < 1e-12 * sum) break; }
  return sum;
}
function halfbandTaps(beta = 7): Float64Array {
  const c = new Float64Array(HB_TAPS); // c[i] = h[2i - M]
  const i0b = besselI0(beta);
  let sum = 0;
  for (let i = 0; i < HB_TAPS; i++) {
    const n = 2 * i - HB_M;
    const w = besselI0(beta * Math.sqrt(Math.max(0, 1 - (n / HB_M) ** 2))) / i0b;
    c[i] = (Math.sin((Math.PI * n) / 2) / (Math.PI * n)) * w;
    sum += c[i]!;
  }
  for (let i = 0; i < HB_TAPS; i++) c[i] = (c[i]! * 0.5) / sum;
  return c;
}
const HB = halfbandTaps();
const HB_DELAY = (HB_M - 1) / 2; // the pure-delay branch, in input samples

/** One 2x stage: `up` turns one sample into two, `down` turns two into one. Keep one instance per direction. */
export class Halfband {
  private h = new Float64Array(32); private hw = 0; // up: input history
  private e = new Float64Array(32); private o = new Float64Array(32); private dw = 0; // down: even and odd inputs
  a = 0; b = 0; // last up() pair, in time order
  up(x: number): void {
    this.h[this.hw] = x;
    let acc = 0;
    for (let i = 0; i < HB_TAPS; i++) acc += HB[i]! * this.h[(this.hw - i) & 31]!;
    this.a = 2 * acc;
    this.b = this.h[(this.hw - HB_DELAY) & 31]!;
    this.hw = (this.hw + 1) & 31;
  }
  down(even: number, odd: number): number {
    this.e[this.dw] = even; this.o[this.dw] = odd;
    let acc = 0.5 * this.o[(this.dw - (HB_M + 1) / 2) & 31]!;
    for (let i = 0; i < HB_TAPS; i++) acc += HB[i]! * this.e[(this.dw - i) & 31]!;
    this.dw = (this.dw + 1) & 31;
    return flush(acc);
  }
  clear(): void { this.h.fill(0); this.e.fill(0); this.o.fill(0); this.hw = 0; this.dw = 0; this.a = 0; this.b = 0; }
}

// ---- Shapers -------------------------------------------------------------------------------------------------------
/** Rational tanh: exact 0 slope and value 1 at |x| = 3, so it joins the hard limit smoothly. */
export const softClip = (x: number): number => (x >= 3 ? 1 : x <= -3 ? -1 : (x * (27 + x * x)) / (27 + 9 * x * x));
const TAPE_NEG = 0.8; // the negative half saturates earlier: asymmetric, even harmonics

/** Ramps the output to zero, applies a choice change (mode, oversampling), and ramps back: no click on a switch. */
export class Duck {
  g = 1; private state = 0; private wait = 0; private pending: (() => void) | null = null; private readonly step: number;
  /** `holdSamples`: silence kept after the switch, so filters cleared by it have filled before the ramp back up. */
  constructor(sr: number, ms = 4, private readonly holdSamples = 64) { this.step = 1 / Math.max(1, (sr * ms) / 1000); }
  request(fn: () => void): void { this.pending = fn; if (this.state !== 1) this.state = 1; }
  next(): number {
    if (this.state === 1) { this.g -= this.step; if (this.g <= 0) { this.g = 0; this.flushPending(); this.state = 2; this.wait = this.holdSamples; } }
    else if (this.state === 2 && this.wait > 0) this.wait--;
    else if (this.state === 2) { this.g += this.step; if (this.g >= 1) { this.g = 1; this.state = 0; } }
    return this.g;
  }
  /** Apply any pending change at once (snap, reset). */
  settle(): void { this.flushPending(); this.g = 1; this.state = 0; }
  private flushPending(): void { const f = this.pending; this.pending = null; f?.(); }
}

/** First-order tilt, symmetric in dB around `pivot`: gain gH above, 1/gH below, exactly 0 dB at the pivot. */
export class Tilt {
  private s = 0; private g = 0; private gh = 1; private gl = 1; private readonly wp: number;
  constructor(sr: number, pivot = 1000) { this.wp = Math.tan((Math.PI * pivot) / sr); this.set(0); }
  /** `db`: the high side's gain (the low side gets the negative). */
  set(db: number): void {
    this.gh = dbToGain(db); this.gl = 1 / this.gh;
    // H(s) = gH*HP + gL*LP with the one-pole corner at gH * pivot (pole gH*w0, zero w0/gH: geometric mean = pivot).
    const w = Math.min(this.wp * this.gh, 50); this.g = w / (1 + w);
  }
  run(x: number): number {
    const v = (x - this.s) * this.g; const lp = v + this.s; this.s = flush(lp + v);
    return this.gh * (x - lp) + this.gl * lp;
  }
  clear(): void { this.s = 0; }
}

// ---- The effect ----------------------------------------------------------------------------------------------------
class Chan {
  up1 = new Halfband(); dn1 = new Halfband(); up2 = new Halfband(); dn2 = new Halfband();
  dc: DcBlock; tilt: Tilt;
  pre = 0; de = 0; // tape emphasis one-pole states
  fb = 0; // tape feedback (last shaper output)
  hold = 0; holdPhase = 1; // bitcrush sample-and-hold
  constructor(sr: number) { this.dc = new DcBlock(sr, 8); this.tilt = new Tilt(sr, 1000); }
  clear(): void {
    this.up1.clear(); this.dn1.clear(); this.up2.clear(); this.dn2.clear(); this.dc.clear(); this.tilt.clear();
    this.pre = 0; this.de = 0; this.fb = 0; this.hold = 0; this.holdPhase = 1;
  }
}

const TAPE_K = 1; // pre-emphasis lifts the highs by up to 1 + K (6 dB)
const TAPE_HZ = 2500;

class DriveDsp implements EffectDsp {
  private mode = 0; private os = 1; private autoGain = 1;
  private driveDb = 12; private outDb = 0;
  private readonly sDrive: Smoother; private readonly sBias: Smoother; private readonly sTone: Smoother;
  private readonly sOut: Smoother; private readonly sStep: Smoother; private readonly sRate: Smoother;
  private readonly duck: Duck;
  private readonly ch: [Chan, Chan];
  private readonly gPre: number; private readonly gDe: number;
  private toneDb = 0; private toneCount = 0;

  constructor(private readonly sr: number) {
    this.sDrive = new Smoother(sr, dbToGain(12)); this.sBias = new Smoother(sr, 0); this.sTone = new Smoother(sr, 0);
    this.sOut = new Smoother(sr, 1); this.sStep = new Smoother(sr, 2 ** (1 - 8)); this.sRate = new Smoother(sr, 12000 / sr);
    this.duck = new Duck(sr);
    this.ch = [new Chan(sr), new Chan(sr)];
    const w = Math.tan((Math.PI * TAPE_HZ) / sr); this.gPre = w / (1 + w);
    const wd = Math.tan((Math.PI * TAPE_HZ) / (1 + TAPE_K) / sr); this.gDe = wd / (1 + wd);
    this.updateOut();
  }

  private updateOut(): void {
    const comp = this.autoGain ? dbToGain(-this.driveDb * (this.mode === 3 ? 0.8 : 0.5)) : 1;
    this.sOut.set(dbToGain(this.outDb) * comp);
  }

  setParam(id: string, v: number): void {
    switch (id) {
      case 'mode': if (v !== this.mode) this.duck.request(() => { this.mode = v; this.updateOut(); this.sOut.setNow(this.sOut.goal); }); break;
      case 'oversample': if (v !== this.os) this.duck.request(() => { this.os = v; this.clearState(); }); break;
      case 'drive': this.driveDb = v; this.sDrive.set(dbToGain(v)); this.updateOut(); break;
      case 'bias': this.sBias.set(v * 0.5); break;
      case 'tone': this.sTone.set(v * 6); break;
      case 'bits': this.sStep.set(2 ** (1 - v)); break;
      case 'crushHz': this.sRate.set(Math.min(1, v / this.sr)); break;
      case 'output': this.outDb = v; this.updateOut(); break;
      case 'autoGain': this.autoGain = v; this.updateOut(); break;
    }
  }

  private shape(u: number, c: Chan): number {
    switch (this.mode) {
      case 0: return softClip(u);
      case 1: {
        const x = u + 0.12 * c.fb; // a little of the last output: the curve lags the input slightly (hysteresis feel)
        const y = x >= 0 ? softClip(x) : TAPE_NEG * softClip(x / TAPE_NEG);
        c.fb = y;
        return y;
      }
      default: return Math.sin(u * (Math.PI / 2)); // Fold: a sine folder, unity slope near zero
    }
  }

  private runChan(x: number, c: Chan, drive: number, bias: number, step: number, rate: number): number {
    if (this.mode === 3) {
      // Bitcrush at the base rate, aliased on purpose: hold a sample for 1/rate, then quantise to `step`.
      c.holdPhase += rate;
      if (c.holdPhase >= 1) { c.holdPhase -= 1; c.hold = x * drive + bias; }
      const u = Math.max(-1, Math.min(1, c.hold));
      return Math.round(u / step) * step;
    }
    let u = x * drive;
    if (this.mode === 1) { // tape pre-emphasis: u + K * highpass(u)
      const v = (u - c.pre) * this.gPre; const lp = v + c.pre; c.pre = flush(lp + v);
      u += TAPE_K * (u - lp);
    }
    u += bias;
    let y: number;
    if (this.os === 0) y = this.shape(u, c);
    else if (this.os === 1) {
      c.up1.up(u);
      const a = this.shape(c.up1.a, c), b = this.shape(c.up1.b, c);
      y = c.dn1.down(a, b);
    } else {
      c.up1.up(u);
      const a = c.up1.a, b = c.up1.b;
      c.up2.up(a); const a1 = this.shape(c.up2.a, c), a2 = this.shape(c.up2.b, c);
      c.up2.up(b); const b1 = this.shape(c.up2.a, c), b2 = this.shape(c.up2.b, c);
      y = c.dn1.down(c.dn2.down(a1, a2), c.dn2.down(b1, b2));
    }
    if (this.mode === 1) { // exact inverse of the pre-emphasis: y - K/(1+K) * highpass at fc/(1+K)
      const v = (y - c.de) * this.gDe; const lp = v + c.de; c.de = flush(lp + v);
      y -= (TAPE_K / (1 + TAPE_K)) * (y - lp);
    }
    return y;
  }

  process(l: Float32Array, r: Float32Array, n: number): void {
    const [cl, cr] = this.ch;
    for (let i = 0; i < n; i++) {
      const drive = this.sDrive.next(), bias = this.sBias.next(), step = this.sStep.next(), rate = this.sRate.next();
      const tone = this.sTone.next();
      if (--this.toneCount <= 0 || tone !== this.toneDb) {
        // Tilt coefficients from the smoothed tone, refreshed every 16 samples while it moves.
        if (this.toneCount <= 0 || Math.abs(tone - this.toneDb) > 0.05) { this.toneDb = tone; cl.tilt.set(tone); cr.tilt.set(tone); this.toneCount = 16; }
      }
      const g = this.sOut.next() * this.duck.next();
      let a = this.runChan(l[i]!, cl, drive, bias, step, rate);
      let b = this.runChan(r[i]!, cr, drive, bias, step, rate);
      a = cl.tilt.run(cl.dc.run(a)); b = cr.tilt.run(cr.dc.run(b));
      l[i] = a * g; r[i] = b * g;
    }
  }

  private clearState(): void { this.ch[0].clear(); this.ch[1].clear(); }
  snap(): void {
    this.duck.settle();
    for (const s of [this.sDrive, this.sBias, this.sTone, this.sOut, this.sStep, this.sRate]) s.setNow(s.goal);
    this.toneDb = this.sTone.value; this.ch[0].tilt.set(this.toneDb); this.ch[1].tilt.set(this.toneDb);
  }
  reset(): void { this.duck.settle(); this.clearState(); }
}

export const DRIVE: EffectDef = {
  type: 'drive', name: 'Drive', line: 'Saturation: soft, tape, wavefold or bitcrush, oversampled, with bias and tone.',
  params: DRIVE_PARAMS, tail: 0, create: (sr) => new DriveDsp(sr),
};
