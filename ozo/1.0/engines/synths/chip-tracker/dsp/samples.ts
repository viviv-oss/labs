// The Amiga-ish channel's samples, all drawn by code here: short one-cycle loops (played like a wavetable) and a
// few one-shot drums, quantised to 8 bits. Nothing is recorded or taken from a sample pack.

export interface ChipSample {
  name: string;
  kind: 'cycle' | 'oneshot';
  /** Values -1..1 on an 8-bit grid. */
  data: Float32Array;
  /** One-shots: the sample rate that plays them at their own pitch for note C-4 (60). */
  rate: number;
}

export const q8 = (x: number): number => Math.round(Math.max(-1, Math.min(1, x)) * 127) / 127;

/** A small seeded random source (mulberry32), so every build draws the same noise. */
export function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cycle(name: string, harmonics: readonly number[], len = 64): ChipSample {
  const d = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    harmonics.forEach((a, h) => { s += a * Math.sin((2 * Math.PI * (h + 1) * i) / len); });
    d[i] = s;
  }
  const peak = Math.max(...d.map(Math.abs)) || 1;
  return { name, kind: 'cycle', data: d.map((x) => q8(x / peak)), rate: 0 };
}

function oneshot(name: string, seconds: number, rate: number, f: (t: number, r: () => number) => number, seed: number): ChipSample {
  const n = Math.round(seconds * rate), r = rand(seed), d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = q8(f(i / rate, r));
  return { name, kind: 'oneshot', data: d, rate };
}

export const SAMPLES: readonly ChipSample[] = [
  cycle('organ', [1, 0.5, 0.33, 0, 0.2, 0, 0, 0.12]),
  cycle('reed', [1, 0, 0.6, 0, 0.45, 0, 0.3, 0, 0.2, 0, 0.12]),
  cycle('brass', [1, 0.7, 0.5, 0.38, 0.3, 0.24, 0.18, 0.12, 0.08]),
  cycle('glass', [1, 0, 0, 0.4, 0, 0, 0, 0.3]),
  cycle('sub', [1, 0.15]),
  oneshot('kick', 0.3, 16000, (t) => Math.sin(2 * Math.PI * (45 * t + (75 / 28) * (1 - Math.exp(-28 * t)))) * Math.exp(-9 * t) * 1.2, 1),
  oneshot('snare', 0.22, 16000, (t, r) => ((r() * 2 - 1) * 0.8 + 0.5 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-16 * t), 2),
  (() => {
    let last = 0;
    return oneshot('hat', 0.07, 16000, (t, r) => { const n = r() * 2 - 1, hp = n - last; last = n; return hp * 0.6 * Math.exp(-55 * t); }, 3);
  })(),
  oneshot('zap', 0.18, 16000, (t) => Math.sign(Math.sin(2 * Math.PI * (1800 * t - 3600 * t * t))) * 0.7 * Math.exp(-14 * t), 4),
];

export const SAMPLE_NAMES = SAMPLES.map((s) => s.name);
export const sampleIndex = (name: string): number => SAMPLE_NAMES.indexOf(name);

/** A 4-bit wave channel table (32 steps of 0..15) as -1..1. */
export const tableFrom = (steps: readonly number[]): Float32Array => Float32Array.from(steps, (v) => v / 7.5 - 1);
