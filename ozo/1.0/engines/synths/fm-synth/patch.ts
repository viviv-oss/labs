// Works out one FM voice's patch from the knob values, the key and the velocity (pure, tested). The worklet core
// (processor.js) gets only numbers it can use as they are.
//
// - Frequency: Ratio mode is the key's pitch (plus Octave) times the ratio; Fixed mode ignores the key. Detune in cents.
// - Level: the knob, then velocity (Velocity 0: every note the same; 1: a soft note is silent), then key scale
//   (up to 6 dB less per octave above middle C, and up to 6 dB more below it, capped). Carriers stay at or under 1.
// - Rate scale: higher notes run their envelopes faster, as a struck string or bar does (at 1, twice as fast two
//   octaves up), lower notes slower (capped at twice as long).
import type { Adsr } from '../engine/adsr';
import { midiToHz } from '../engine/types';
import { ALGORITHMS, type FmPatch } from './processor.js';

const MIDDLE_C = 60;

export function velocityGain(sens: number, velocity: number): number {
  return 1 - sens * (1 - Math.min(1, Math.max(0, velocity)));
}

export function keyScale(amount: number, note: number): number {
  return Math.min(2, 2 ** ((-amount * (note - MIDDLE_C)) / 12));
}

export function rateScale(amount: number, note: number): number {
  return Math.min(2, Math.max(0.25, 2 ** ((-amount * (note - MIDDLE_C)) / 24)));
}

export function compilePatch(v: Readonly<Record<string, number>>, note: number, velocity: number): FmPatch {
  const alg = ALGORITHMS[v['fm.alg']!] ?? ALGORITHMS[0]!;
  const key = note + 12 * v['fm.oct']!;
  const time = rateScale(v['fm.rate']!, note);
  const ops = [1, 2, 3, 4].map((n, i) => {
    const g = (k: string) => v[`op${n}.${k}`]!;
    const base = g('mode') === 1 ? g('fixed') : midiToHz(key) * g('ratio');
    const hz = base * 2 ** (g('detune') / 1200);
    let level = g('level') * velocityGain(g('vel'), velocity) * keyScale(g('ks'), note);
    if (alg.carriers.includes(i)) level = Math.min(1, level);
    return { hz, level, a: g('attack') * time, d: g('decay') * time, s: g('sustain'), r: g('release') * time };
  });
  return { alg: v['fm.alg']!, fb: v['fm.fb']!, ops };
}

/** The longest carrier release for the current algorithm (before rate scaling, which only shortens high notes'), so
 *  the voice allocator knows how long a released FM voice still sounds. Rate scaling can stretch low notes up to 2x. */
export function carrierEnv(v: Readonly<Record<string, number>>): Adsr {
  const alg = ALGORITHMS[v['fm.alg']!] ?? ALGORITHMS[0]!;
  const release = Math.max(...alg.carriers.map((c) => v[`op${c + 1}.release`]!)) * 2;
  return { attack: 0.001, decay: 0.1, sustain: 1, release };
}
