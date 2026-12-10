// Works out one additive voice's patch from the knob values, the key and the velocity (pure, tested).
import type { Adsr } from '../engine/adsr';
import { midiToHz } from '../engine/types';
import { PARTIALS } from './processor.js';

export interface AdditivePatch {
  f0: number; count: number; a: number[]; b: number[]; tilt: number; oddEven: number; stretch: number;
  morph: number; morphAmt: number; perPartial: boolean; spread: number; level: number;
  amp: { a: number; d: number; s: number; r: number }; menv: { a: number; d: number; s: number; r: number };
}

const env = (v: Readonly<Record<string, number>>, p: string) => ({ a: v[`${p}.attack`]!, d: v[`${p}.decay`]!, s: v[`${p}.sustain`]!, r: v[`${p}.release`]! });

export function spectrum(v: Readonly<Record<string, number>>, side: 'a' | 'b'): number[] {
  return Array.from({ length: PARTIALS }, (_, i) => v[`${side}.${i + 1}`] ?? 0);
}

export function compilePatch(v: Readonly<Record<string, number>>, note: number, velocity: number): AdditivePatch {
  const vel = Math.min(1, Math.max(0, velocity));
  return {
    f0: midiToHz(note + 12 * v['add.oct']! + v['add.fine']! / 100),
    count: v['add.count']!, a: spectrum(v, 'a'), b: spectrum(v, 'b'),
    tilt: v['add.tilt']!, oddEven: v['add.oddEven']!, stretch: v['add.stretch']!,
    morph: v['add.morph']!, morphAmt: v['add.morphEnv']!, perPartial: v['add.mode'] === 1, spread: v['add.spread']!,
    level: 1 - v['add.vel']! * (1 - vel),
    amp: env(v, 'amp'), menv: env(v, 'menv'),
  };
}

export const ampAdsr = (v: Readonly<Record<string, number>>): Adsr =>
  ({ attack: v['amp.attack']!, decay: v['amp.decay']!, sustain: v['amp.sustain']!, release: v['amp.release']! });
