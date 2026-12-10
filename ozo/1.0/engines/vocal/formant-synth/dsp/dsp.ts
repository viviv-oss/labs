// Small DSP helpers (SPEC.md sections 3, 6, 7): one-pole coefficient, PolyBLEP / PolyBLAMP residuals, the tilt
// coefficient, filter coefficients and a seeded Gaussian random source.

/** One-pole coefficient a = exp(-1 / (ms/1000 * sr)); 0 when ms <= 0 (no smoothing). */
export const coef = (ms: number, sr: number): number => (ms <= 0 ? 0 : Math.exp(-1 / (ms * 1e-3 * sr)));

/** PolyBLEP residual for phase t in [0, 1) with increment dt. */
export function blep(t: number, dt: number): number {
  if (t < dt) { const u = t / dt; return u + u - u * u - 1; }
  if (t > 1 - dt) { const u = (t - 1) / dt; return u * u + u + u + 1; }
  return 0;
}

/** PolyBLAMP residual (the integral of the PolyBLEP residual, in samples). */
export function blamp(t: number, dt: number): number {
  if (t < dt) { const u = t / dt; return (1 - u) ** 3 / 3; }
  if (t > 1 - dt) { const u = (t - 1) / dt; return (u + 1) ** 3 / 3; }
  return 0;
}

/** One-pole low-pass coefficient whose gain at f is -tilt_db (bisection, 60 steps; SPEC 6.5). */
export function tiltCoef(tiltDb: number, sr: number, f = 3000): number {
  if (tiltDb <= 0) return 0;
  const w = (2 * Math.PI * f) / sr;
  const target = 10 ** (-tiltDb / 20);
  let lo = 0, hi = 0.9999;
  for (let i = 0; i < 60; i++) {
    const a = 0.5 * (lo + hi);
    const g = (1 - a) / Math.sqrt(1 - 2 * a * Math.cos(w) + a * a);
    if (g > target) lo = a; else hi = a;
  }
  return 0.5 * (lo + hi);
}

/** Klatt resonator coefficients [A, B', C] (unity gain at DC). F is clamped to 0.45 sr. */
export function klatt(F: number, B: number, sr: number, out: Float64Array, o = 0): void {
  const f = Math.min(F, 0.45 * sr);
  const C = -Math.exp((-2 * Math.PI * B) / sr);
  const Bc = 2 * Math.exp((-Math.PI * B) / sr) * Math.cos((2 * Math.PI * f) / sr);
  out[o] = 1 - Bc - C; out[o + 1] = Bc; out[o + 2] = C;
}

/** RBJ band-pass (0 dB peak) as [b0, a1, a2] for y = b0 (x - x2) + a1 y1 - a2 y2. */
export function rbjBp(fc: number, bw: number, sr: number, out: Float64Array, o = 0): void {
  const f = Math.min(fc, 0.45 * sr);
  const Q = Math.max(f / Math.max(bw, 1), 0.3);
  const w = (2 * Math.PI * f) / sr;
  const al = Math.sin(w) / (2 * Q);
  const a0 = 1 + al;
  out[o] = al / a0; out[o + 1] = (2 * Math.cos(w)) / a0; out[o + 2] = (1 - al) / a0;
}

/**
 * Seeded random source: xoshiro128** for uniforms, Box-Muller for Gaussians. Not numpy's PCG64 (SPEC 11: ports use
 * any good Gaussian source; the noisy golden cases are checked by statistics only).
 */
export class Rng {
  private s = new Uint32Array(4);
  private spare: number | null = null;

  constructor(seed: number) {
    // splitmix32 to fill the state from one seed
    let x = (seed >>> 0) ^ 0x9e3779b9;
    for (let i = 0; i < 4; i++) {
      x = (x + 0x9e3779b9) >>> 0;
      let z = x;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
      this.s[i] = (z ^ (z >>> 16)) >>> 0;
    }
    if (!(this.s[0]! | this.s[1]! | this.s[2]! | this.s[3]!)) this.s[0] = 1;
  }

  private next(): number {
    const s = this.s;
    const r = Math.imul(rotl(Math.imul(s[1] as number, 5), 7), 9) >>> 0;
    const t = ((s[1] as number) << 9) >>> 0;
    s[2] = (s[2] as number) ^ (s[0] as number); s[3] = (s[3] as number) ^ (s[1] as number);
    s[1] = (s[1] as number) ^ (s[2] as number); s[0] = (s[0] as number) ^ (s[3] as number);
    s[2] = (s[2] as number) ^ t; s[3] = rotl(s[3] as number, 11);
    return r;
  }

  /** Uniform in [0, 1). */
  random(): number { return (this.next() + (this.next() >>> 11) / 2097152) / 4294967296; }

  /** Standard normal. */
  normal(): number {
    if (this.spare !== null) { const v = this.spare; this.spare = null; return v; }
    let u = 0;
    while (u <= 1e-300) u = this.random();
    const v = this.random();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }
}

const rotl = (x: number, k: number): number => ((x << k) | (x >>> (32 - k))) >>> 0;
