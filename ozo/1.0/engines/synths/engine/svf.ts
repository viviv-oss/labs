// Small pure DSP parts shared by worklet engines (texture, vocoder): a state-variable filter, a seedable noise
// source and one-pole smoothing. Plain TypeScript with no Web Audio, so tests run the same code the worklet runs.

/**
 * Topology-preserving state-variable filter (trapezoidal integrators): stable under fast cutoff changes, one input,
 * low-pass, band-pass and high-pass out at once. `bp` here is normalised to unity gain at the centre (k * band).
 */
export class Svf {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 1;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  lp = 0;
  bp = 0;
  hp = 0;

  constructor(private readonly sr: number, hz = 1000, q = 0.707) { this.set(hz, q); }

  /** Cutoff in Hz (held under 0.45 of the sample rate) and Q (0.1 up). */
  set(hz: number, q: number): void {
    const fc = Math.min(Math.max(hz, 5), this.sr * 0.45);
    const g = Math.tan((Math.PI * fc) / this.sr);
    this.k = 1 / Math.max(0.1, q);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }

  /** One sample in; read lp, bp, hp after. Returns lp. */
  tick(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2;
    this.bp = this.k * v1;
    this.hp = x - this.k * v1 - v2;
    return v2;
  }

  reset(): void { this.ic1 = this.ic2 = this.lp = this.bp = this.hp = 0; }
}

/** xorshift32: fast, seedable, the same stream in tests and in the worklet. next() is uniform in [-1, 1). */
export class Rng {
  private s: number;
  constructor(seed = 1) { this.s = (seed >>> 0) || 0x9e3779b9; }
  next(): number {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x;
    return x / 2147483648 - 1;
  }
  /** Uniform in [0, 1). */
  unit(): number { return (this.next() + 1) * 0.5; }
}

/** Per-sample coefficient for a one-pole smoother reaching ~63% in `seconds`. */
export const onePole = (seconds: number, sr: number): number => 1 - Math.exp(-1 / (Math.max(1e-5, seconds) * sr));

/** First-order DC blocker (pole at 0.9995 at 48 kHz: about 4 Hz). */
export class DcBlock {
  private x1 = 0;
  private y1 = 0;
  private readonly r: number;
  constructor(sr: number) { this.r = 1 - (2 * Math.PI * 4) / sr; }
  tick(x: number): number {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
}

/**
 * Peak safety at a ceiling (default -1 dBFS): gain drops at once when a sample would cross, and recovers over
 * `release` seconds. Not a mastering limiter; it keeps a stacked texture or a hot vocoder band from clipping.
 */
export class Ceiling {
  private g = 1;
  private readonly rel: number;
  constructor(sr: number, readonly ceiling = 10 ** (-1 / 20), release = 0.25) { this.rel = onePole(release, sr); }
  /** Gain for a stereo pair; multiply both by it. */
  gain(l: number, r: number): number {
    const p = Math.max(Math.abs(l), Math.abs(r)) * this.g;
    if (p > this.ceiling) this.g = this.ceiling / Math.max(Math.abs(l), Math.abs(r));
    else this.g += (1 - this.g) * this.rel;
    return this.g;
  }
}
