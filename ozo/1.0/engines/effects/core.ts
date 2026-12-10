// The FX core: what one effect is, and the small DSP pieces every effect shares. Plain TypeScript with no Web Audio,
// so the same code runs in the AudioWorklet (worklet.ts) and in `bun test`, sample for sample.
//
// An effect processes stereo blocks in place. Its params use the synth engines' ParamSpec (engine/types.ts), so the
// same maia-ui controls, `fit` and log curves work for both. Every param reaching the DSP goes through a Smoother, so
// turning a knob never steps the signal (no zipper noise).
import type { ParamSpec } from '../synths/engine/types';

export type { ParamSpec };

/** The running DSP of one effect instance. */
export interface EffectDsp {
  /** Set a param (already fitted to its spec). The effect smooths it internally. */
  setParam(id: string, value: number): void;
  /** Process `n` frames of left/right in place. The arrays may be longer than n. */
  process(l: Float32Array, r: Float32Array, n: number): void;
  /** Clear delay lines and filter state (called when bypass has faded out, so a re-enabled effect starts clean). */
  reset(): void;
  /** Jump every smoothed value to its target (called once after creation, so a freshly loaded slot doesn't glide). */
  snap?(): void;
  /** Optional: tempo in BPM for synced effects (delay, LFOs). */
  setTempo?(bpm: number): void;
}

/** One kind of effect: its schema and a factory. */
export interface EffectDef {
  /** Stable id used in saved JSON, e.g. "delay". Never rename once shipped. */
  readonly type: string;
  /** Shown to people, e.g. "Stereo delay". */
  readonly name: string;
  /** Short line for tooltips and docs. */
  readonly line: string;
  readonly params: readonly ParamSpec[];
  /** Seconds the effect keeps ringing after its input stops (reverb, delay); 0 for none. Used for bypass fades. */
  readonly tail: number;
  create(sampleRate: number): EffectDsp;
}

/**
 * A one-pole parameter smoother. `ms` is the time to reach about 99% of a jump (five time constants), so the
 * default 20 ms is fast enough to feel instant and slow enough to be click-free.
 */
export class Smoother {
  private coef: number;
  private cur: number;
  private target: number;

  constructor(sampleRate: number, value: number, ms = 20) {
    this.cur = value;
    this.target = value;
    this.coef = smoothCoef(sampleRate, ms);
  }

  set(v: number): void { this.target = v; }
  /** Jump with no smoothing (initial values, resets). */
  setNow(v: number): void { this.target = v; this.cur = v; }
  setTime(sampleRate: number, ms: number): void { this.coef = smoothCoef(sampleRate, ms); }
  /** Advance one sample and return the value. */
  next(): number {
    this.cur += (this.target - this.cur) * this.coef;
    if (Math.abs(this.target - this.cur) < 1e-9) this.cur = this.target;
    return this.cur;
  }
  get value(): number { return this.cur; }
  get goal(): number { return this.target; }
  get settled(): boolean { return this.cur === this.target; }
}

/** Per-sample coefficient so a one-pole reaches ~99% of a step in `ms`. */
export function smoothCoef(sampleRate: number, ms: number): number {
  if (ms <= 0) return 1;
  return 1 - Math.exp(-5 / ((ms / 1000) * sampleRate));
}

/**
 * Makes one Smoother per param from a spec list, so an effect writes `const s = smoothers(sr, PARAMS)` and reads
 * `s['delay.time'].next()` per sample (or once per block for params where per-sample is wasteful).
 */
export function smoothers(sampleRate: number, params: readonly ParamSpec[], ms = 20): Record<string, Smoother> {
  return Object.fromEntries(params.map((p) => [p.id, new Smoother(sampleRate, p.default, ms)]));
}

/** Jump every smoother in a record to its target (for EffectDsp.snap). */
export function snapAll(s: Record<string, Smoother>): void { for (const x of Object.values(s)) x.setNow(x.goal); }

/** A circular delay line with fractional (linear or cubic) reads. Length is rounded up to a power of two. */
export class DelayLine {
  readonly buf: Float32Array;
  private mask: number;
  private w = 0;

  constructor(maxSamples: number) {
    let size = 1;
    while (size < maxSamples + 4) size <<= 1;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
  }

  write(x: number): void { this.buf[this.w] = x; this.w = (this.w + 1) & this.mask; }
  /** Integer delay in samples (1 = the sample written last). */
  tap(d: number): number { return this.buf[(this.w - d) & this.mask]!; }
  /** Fractional delay, linear interpolation (cheap; fine for slow modulation). */
  read(d: number): number {
    const i = Math.floor(d); const f = d - i;
    const a = this.buf[(this.w - i) & this.mask]!; const b = this.buf[(this.w - i - 1) & this.mask]!;
    return a + (b - a) * f;
  }
  /** Fractional delay, 4-point Hermite (for chorus and pitch, where linear dulls the highs). */
  readCubic(d: number): number {
    const i = Math.floor(d); const f = d - i;
    const xm1 = this.buf[(this.w - i + 1) & this.mask]!; const x0 = this.buf[(this.w - i) & this.mask]!;
    const x1 = this.buf[(this.w - i - 1) & this.mask]!; const x2 = this.buf[(this.w - i - 2) & this.mask]!;
    const c1 = 0.5 * (x1 - xm1); const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2; const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
    return ((c3 * f + c2) * f + c1) * f + x0;
  }
  clear(): void { this.buf.fill(0); this.w = 0; }
  get size(): number { return this.buf.length; }
}

/** A DC blocker (one-zero one-pole high-pass at about 10 Hz). Put one in every feedback loop and after any shaper. */
export class DcBlock {
  private x1 = 0; private y1 = 0; private readonly r: number;
  constructor(sampleRate: number, hz = 10) { this.r = 1 - (2 * Math.PI * hz) / sampleRate; }
  run(x: number): number { const y = x - this.x1 + this.r * this.y1; this.x1 = x; this.y1 = flush(y); return y; }
  clear(): void { this.x1 = 0; this.y1 = 0; }
}

/** Topology-preserving one-pole (low-pass out; high-pass is x - lp). Stable at any cutoff. */
export class OnePole {
  private s = 0; private g = 0;
  constructor(private readonly sampleRate: number, hz = 1000) { this.setHz(hz); }
  setHz(hz: number): void { const w = Math.tan((Math.PI * Math.min(hz, this.sampleRate * 0.49)) / this.sampleRate); this.g = w / (1 + w); }
  lp(x: number): number { const v = (x - this.s) * this.g; const y = v + this.s; this.s = flush(y + v); return y; }
  hp(x: number): number { return x - this.lp(x); }
  clear(): void { this.s = 0; }
}

/** Zero denormals (they make feedback loops slow on some CPUs). */
export const flush = (x: number): number => (Math.abs(x) < 1e-20 ? 0 : x);

/** A sine LFO with a phase you can offset per channel. `rate` in Hz. */
export class Lfo {
  phase = 0;
  constructor(private readonly sampleRate: number) {}
  /** Advance one sample; returns sin at the phase (+ offset in cycles). */
  next(rate: number, offset = 0): number {
    const v = Math.sin(2 * Math.PI * (this.phase + offset));
    this.phase += rate / this.sampleRate;
    if (this.phase >= 1) this.phase -= 1;
    return v;
  }
}

/** Note values for tempo sync: label and length in beats. Shared by the delay and synced LFOs. */
export const SYNC_DIVISIONS: readonly { label: string; beats: number }[] = [
  { label: '1/32', beats: 0.125 }, { label: '1/16T', beats: 1 / 6 }, { label: '1/16', beats: 0.25 }, { label: '1/16.', beats: 0.375 },
  { label: '1/8T', beats: 1 / 3 }, { label: '1/8', beats: 0.5 }, { label: '1/8.', beats: 0.75 }, { label: '1/4T', beats: 2 / 3 },
  { label: '1/4', beats: 1 }, { label: '1/4.', beats: 1.5 }, { label: '1/2', beats: 2 }, { label: '1 bar', beats: 4 },
];
export const SYNC_LABELS: readonly string[] = SYNC_DIVISIONS.map((d) => d.label);

export const dbToGain = (db: number): number => 10 ** (db / 20);
export const gainToDb = (g: number): number => 20 * Math.log10(Math.max(1e-12, g));
