// Harmonic spectra for the additive synth, drawn in code (32 partials; index k-1 is partial k's amplitude 0..1).
import { PARTIALS } from './processor.js';

export type Spectrum = number[];

const make = (f: (k: number) => number): Spectrum => Array.from({ length: PARTIALS }, (_, i) => f(i + 1));

/** Divides by the largest value, so the loudest partial is 1 (all zeros stay zeros). */
export function normalise(a: readonly number[]): Spectrum {
  const m = Math.max(0, ...a);
  return m > 0 ? a.map((x) => x / m) : a.slice();
}

export const sine = (): Spectrum => make((k) => (k === 1 ? 1 : 0));
export const saw = (): Spectrum => make((k) => 1 / k);
export const square = (): Spectrum => make((k) => (k % 2 ? 1 / k : 0));
export const triangle = (): Spectrum => make((k) => (k % 2 ? 1 / (k * k) : 0));

/** Only the listed partials, at the given levels: { partial: level }. */
export const sparse = (levels: Readonly<Record<number, number>>): Spectrum => make((k) => levels[k] ?? 0);

/**
 * A tonewheel-style drawbar registration, nine bars 0..8 in the usual order (16', 5 1/3', 8', 4', 2 2/3', 2',
 * 1 3/5', 1 1/3', 1'). Partial 1 is the 16' bar, so the bars land on partials 1, 3, 2, 4, 6, 8, 10, 12, 16; play it
 * an octave down (Octave -1) so 8' sits on the key. Each bar step is about 3 dB.
 */
export const DRAWBAR_PARTIALS = [1, 3, 2, 4, 6, 8, 10, 12, 16] as const;
export function drawbars(bars: readonly number[]): Spectrum {
  const out = make(() => 0);
  DRAWBAR_PARTIALS.forEach((p, i) => { const b = bars[i] ?? 0; out[p - 1] = b > 0 ? 10 ** ((-3 * (8 - b)) / 20) : 0; });
  return out;
}

/** Vowel-like spectrum for a note near f0: each partial gets the sum of resonance peaks (hz, bandwidth, gain). */
export interface Formant { hz: number; bw: number; gain: number }
export function formant(f0: number, formants: readonly Formant[]): Spectrum {
  return normalise(make((k) => formants.reduce((s, f) => s + f.gain / (1 + ((k * f0 - f.hz) / f.bw) ** 2), 0)));
}

/** Two rough vowel shapes (our own round numbers in the usual ranges for an open "ah" and a rounded "oo"). */
export const AH: readonly Formant[] = [{ hz: 720, bw: 90, gain: 1 }, { hz: 1180, bw: 110, gain: 0.55 }, { hz: 2550, bw: 160, gain: 0.25 }];
export const OO: readonly Formant[] = [{ hz: 320, bw: 70, gain: 1 }, { hz: 820, bw: 90, gain: 0.35 }, { hz: 2300, bw: 160, gain: 0.08 }];
