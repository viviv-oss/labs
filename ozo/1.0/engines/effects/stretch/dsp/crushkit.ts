// Small pieces the crusher effects share (crush, chipcrush, fold, glitch): a seeded random source, a
// retunable state-variable low-pass, a 2x halfband pair for oversampling, and the two's-complement quantiser.
// Plain TypeScript, no allocation per sample.
import { flush } from '../../core';

/** xorshift32 in 0..1. Seeded, so a glitch pattern is the same every time for the same seed. */
export class Rng {
  private s: number;
  constructor(seed = 1) { this.s = (seed >>> 0) || 0x9e3779b9; }
  seed(seed: number): void { this.s = (seed >>> 0) || 0x9e3779b9; }
  next(): number {
    let x = this.s;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
  /** Triangular (TPDF) noise in -1..1: the sum of two uniforms, variance 1/6. */
  tri(): number { return this.next() - this.next(); }
}

/**
 * Topology-preserving state-variable low-pass (two poles). Cheap to retune, stable at any cutoff, so a cutoff that
 * follows a smoothed rate never blows up. Two in series with Q 0.541 and 1.307 make a 4-pole Butterworth.
 */
export class Svf {
  private ic1 = 0; private ic2 = 0;
  private a1 = 1; private a2 = 0; private a3 = 0;
  constructor(private readonly sampleRate: number, hz = 1000, private q = 0.7071) { this.setHz(hz); }
  setHz(hz: number, q = this.q): void {
    this.q = q;
    const g = Math.tan((Math.PI * Math.min(Math.max(hz, 5), this.sampleRate * 0.49)) / this.sampleRate);
    const k = 1 / q;
    this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  lp(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = flush(2 * v1 - this.ic1); this.ic2 = flush(2 * v2 - this.ic2);
    return v2;
  }
  clear(): void { this.ic1 = 0; this.ic2 = 0; }
}

/** Butterworth Qs for a 4-pole low-pass made of two Svf sections. */
export const BUTTER4_Q = [0.5412, 1.3066] as const;

/**
 * A linear-phase halfband FIR (31 taps, windowed sinc, Blackman) for 2x oversampling: `up` turns one sample into two,
 * `down` turns two back into one. Every other tap is zero, so each runs on 16 multiplies plus the centre tap.
 * Response (as fractions of the oversampled rate): flat within 0.1 dB to 0.18 (17 kHz at a 48 kHz base), -6 dB at
 * 0.25, below -75 dB from 0.35 on. Checked in fold.test.ts.
 */
export const HALFBAND_TAPS = 31;
export const HALFBAND: Float64Array = (() => {
  const n = HALFBAND_TAPS, mid = (n - 1) / 2, h = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i - mid;
    const sinc = t === 0 ? 0.5 : Math.sin((Math.PI * t) / 2) / (Math.PI * t);
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)) + 0.08 * Math.cos((4 * Math.PI * i) / (n - 1));
    h[i] = sinc * w; sum += h[i]!;
  }
  for (let i = 0; i < n; i++) h[i]! /= sum; // unity at DC
  for (let i = 0; i < n; i++) if (i !== mid && (i - mid) % 2 === 0) h[i] = 0; // exact halfband zeros
  return h;
})();

/**
 * One channel of 2x up/down sampling with the halfband above, polyphase: the even phase uses the 16 even taps, the
 * odd phase only the centre tap (every other tap is zero). Histories are doubled rings, so reads never wrap.
 * Latency: 15 samples at the base rate.
 */
export class Halfband2x {
  /** Even taps h[0], h[2], ..., h[30] and the centre tap. */
  private static readonly EVEN = Float64Array.from({ length: 16 }, (_, j) => HALFBAND[2 * j]!);
  private static readonly MID = HALFBAND[15]!;
  private readonly ux = new Float64Array(32); private ui = 0;   // base-rate input history (16)
  private readonly db = new Float64Array(32); private bi = 0;   // odd oversampled inputs (16)
  private readonly da = new Float64Array(16); private ai = 0;   // even oversampled inputs (8)

  /** Push one base-rate sample; writes the two oversampled samples into out[0], out[1]. */
  upsample(x: number, out: Float64Array): void {
    this.ui = (this.ui + 15) & 15; // newest first: index ui is x[m], ui+j is x[m-j]
    this.ux[this.ui] = x; this.ux[this.ui + 16] = x;
    const e = Halfband2x.EVEN, h = this.ux, o = this.ui;
    let s = 0;
    for (let j = 0; j < 16; j++) s += e[j]! * h[o + j]!;
    out[0] = flush(2 * s);
    out[1] = flush(2 * Halfband2x.MID * h[o + 7]!);
  }

  /** Push two oversampled samples (even then odd), return one base-rate sample. */
  downsample(a: number, b: number): number {
    this.bi = (this.bi + 15) & 15; this.db[this.bi] = b; this.db[this.bi + 16] = b;
    this.ai = (this.ai + 7) & 7; this.da[this.ai] = a; this.da[this.ai + 8] = a;
    const e = Halfband2x.EVEN, h = this.db, o = this.bi;
    let s = 0;
    for (let j = 0; j < 16; j++) s += e[j]! * h[o + j]!;
    return flush(s + Halfband2x.MID * this.da[this.ai + 7]!);
  }

  clear(): void { this.ux.fill(0); this.db.fill(0); this.da.fill(0); this.ui = 0; this.bi = 0; this.ai = 0; }
}

/**
 * Two's-complement style quantiser over -1..1 with step `step` (2 / 2^bits). Codes run from -ceil(L/2) to
 * ceil(L/2)-1 where L = 2/step, so whole bits give exactly 2^bits levels (one of them zero, so silence stays
 * silent) and fractional bits give a level count that grows with the bits. Round to nearest.
 */
export function quantise(x: number, step: number): number {
  const half = Math.ceil(1 / step - 1e-9);
  let k = Math.round(x / step);
  if (k > half - 1) k = half - 1; else if (k < -half) k = -half;
  return k * step;
}

/** Step size for a (possibly fractional) bit depth. */
export const stepFor = (bits: number): number => 2 / 2 ** bits;
