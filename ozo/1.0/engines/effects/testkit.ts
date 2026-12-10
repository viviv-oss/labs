// Shared measurements for effect tests (and the CPU table in the README). Pure TS, no Web Audio.
import { describe, expect, it } from 'bun:test';
import type { EffectDef, EffectDsp } from './core';
import { effectByType } from './effects/index';
import { fit } from '../synths/engine/types';

export const SR = 48000;
export const BLOCK = 128;

/** Deterministic white noise in -amp..amp (xorshift), so tests are repeatable. */
export function noise(n: number, amp = 0.5, seed = 1): Float32Array {
  const out = new Float32Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = ((x >>> 0) / 4294967296 * 2 - 1) * amp; }
  return out;
}
export function sine(n: number, hz: number, amp = 0.5, sr = SR): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / sr);
  return out;
}
export function impulse(n: number, amp = 1): Float32Array { const o = new Float32Array(n); o[0] = amp; return o; }

/** Run a DSP over stereo input in BLOCK-sized blocks (like the worklet). `each(blockIndex)` may change params. */
export function run(dsp: EffectDsp, l: Float32Array, r: Float32Array = l.slice(), each?: (block: number) => void): { l: Float32Array; r: Float32Array } {
  const L = l.slice(), R = r.slice();
  for (let i = 0, b = 0; i < L.length; i += BLOCK, b++) {
    each?.(b);
    const n = Math.min(BLOCK, L.length - i);
    dsp.process(L.subarray(i, i + n), R.subarray(i, i + n), n);
  }
  return { l: L, r: R };
}

/** A DSP with every param at max (or at the given values), snapped. */
export function make(def: EffectDef, values: Record<string, number> = {}, sr = SR): EffectDsp {
  const d = def.create(sr);
  for (const p of def.params) d.setParam(p.id, fit(p, values[p.id] ?? p.default));
  d.snap?.();
  return d;
}
/** Every param at its maximum (choices at their last option) except those given. */
export function maxed(def: EffectDef, except: Record<string, number> = {}): Record<string, number> {
  return Object.fromEntries(def.params.map((p) => [p.id, except[p.id] ?? p.max]));
}

export const peak = (x: Float32Array): number => { let m = 0; for (const v of x) { const a = Math.abs(v); if (a > m) m = a; } return m; };
export const rms = (x: Float32Array): number => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / (x.length || 1)); };
export const mean = (x: Float32Array): number => { let s = 0; for (const v of x) s += v; return s / (x.length || 1); };
export const finite = (x: Float32Array): boolean => x.every(Number.isFinite);

/**
 * Zipper measure: the largest sample-to-sample jump in the output's *second difference* while a param steps, relative
 * to the same with the param held. A stepped (unsmoothed) gain on a sine makes a spike in the second difference at the
 * step; a smoothed one does not. Returns max |d2| over the run.
 */
export function maxSecondDiff(x: Float32Array, from = 2): number {
  let m = 0;
  for (let i = Math.max(2, from); i < x.length; i++) { const d2 = Math.abs(x[i]! - 2 * x[i - 1]! + x[i - 2]!); if (d2 > m) m = d2; }
  return m;
}

/** CPU: percent of one core needed for real time, measured over `seconds` of stereo noise at SR. */
export function cpuPercent(def: EffectDef, values: Record<string, number> = {}, seconds = 2): number {
  const d = make(def, values);
  const L = noise(BLOCK, 0.3, 3), R = noise(BLOCK, 0.3, 4);
  const blocks = Math.ceil((seconds * SR) / BLOCK);
  for (let b = 0; b < 200; b++) d.process(L, R, BLOCK); // warm up the JIT
  const t0 = performance.now();
  for (let b = 0; b < blocks; b++) d.process(L, R, BLOCK);
  const ms = performance.now() - t0;
  return (ms / (seconds * 1000)) * 100;
}

/**
 * The contract every effect meets, as bun tests: sane params, bounded and finite at max settings for 10 s of loud
 * noise, a tail that dies away (unless the effect has a `freeze` param), and no DC. Call from each effect's own test
 * file: `effectContract(MY_EFFECT)`. `registered: false` skips the registry check (before it is added to index.ts).
 */
export function effectContract(def: EffectDef, opts: { registered?: boolean } = {}): void {
describe(def.name, () => {
  it('has sane params', () => {
    if (opts.registered !== false) expect(effectByType(def.type)).toBe(def);
    for (const p of def.params) {
      expect(p.min).toBeLessThanOrEqual(p.default);
      expect(p.default).toBeLessThanOrEqual(p.max);
      if (p.curve === 'log') expect(p.min).toBeGreaterThan(0);
      if (p.options) expect(p.max).toBe(p.options.length - 1);
    }
  });

  it('stays bounded and finite with every param at max for 10 s of loud noise, then decays', () => {
    const d = make(def, maxed(def));
    const n = SR * 10;
    const out = run(d, noise(n, 0.9, 7), noise(n, 0.9, 8));
    expect(finite(out.l) && finite(out.r)).toBe(true);
    expect(Math.max(peak(out.l), peak(out.r))).toBeLessThan(8);
    // Then silence: the tail must die away (no self-oscillation), except effects that freeze on purpose.
    if (!def.params.some((p) => p.id === 'freeze')) {
      const tail = run(d, new Float32Array(SR * (4 + def.tail)));
      expect(peak(tail.l.subarray(tail.l.length - SR / 2))).toBeLessThan(0.05);
    }
  }, 60_000); // generous: other agents' work often loads this machine

  it('adds no DC', () => {
    const d = make(def);
    const out = run(d, sine(SR * 2, 220, 0.5), sine(SR * 2, 220, 0.5));
    expect(Math.abs(mean(out.l.subarray(SR)))).toBeLessThan(0.01);
    expect(Math.abs(mean(out.r.subarray(SR)))).toBeLessThan(0.01);
  });
});
}
