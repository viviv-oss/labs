// FM synth controls and presets. Operators 1–4; op 4 carries feedback.
import { adsrParams } from '../engine/poly';
import type { Adsr } from '../engine/adsr';
import type { ParamSpec, Preset } from '../engine/types';
import { ALGORITHMS } from './processor.js';
import { BASS_PRESETS } from './bass';

export const OPS = [1, 2, 3, 4] as const;

const opParams = (n: number, level: number, ratio: number, env: Adsr): ParamSpec[] => {
  const g = `Op ${n}`;
  return [
    { id: `op${n}.mode`, label: 'Mode', group: g, min: 0, max: 1, step: 1, default: 0, options: ['Ratio', 'Fixed'] },
    { id: `op${n}.ratio`, label: 'Ratio', group: g, min: 0.25, max: 16, step: 0.01, default: ratio },
    { id: `op${n}.fixed`, label: 'Fixed', group: g, min: 1, max: 8000, step: 0.1, default: 440, unit: 'Hz', curve: 'log' },
    { id: `op${n}.detune`, label: 'Detune', group: g, min: -50, max: 50, step: 1, default: 0, unit: 'ct' },
    { id: `op${n}.level`, label: 'Level', group: g, min: 0, max: 1, step: 0.001, default: level },
    { id: `op${n}.vel`, label: 'Velocity', group: g, min: 0, max: 1, step: 0.01, default: 0.5 },
    { id: `op${n}.ks`, label: 'Key scale', group: g, min: 0, max: 1, step: 0.01, default: 0 },
    ...adsrParams(`op${n}`, g, env),
  ];
};

export const PARAMS: readonly ParamSpec[] = [
  { id: 'fm.alg', label: 'Algorithm', group: 'FM', min: 0, max: ALGORITHMS.length - 1, step: 1, default: 0, options: ALGORITHMS.map((a) => a.name) },
  { id: 'fm.fb', label: 'Feedback', group: 'FM', min: 0, max: 1, step: 0.01, default: 0 },
  { id: 'fm.oct', label: 'Octave', group: 'FM', min: -2, max: 2, step: 1, default: 0 },
  { id: 'fm.rate', label: 'Rate scale', group: 'FM', min: 0, max: 1, step: 0.01, default: 0.3 },
  ...opParams(1, 1, 1, { attack: 0.005, decay: 0.8, sustain: 0.7, release: 0.4 }),
  ...opParams(2, 0.35, 1, { attack: 0.005, decay: 0.6, sustain: 0.4, release: 0.4 }),
  ...opParams(3, 0, 1, { attack: 0.005, decay: 0.6, sustain: 0.4, release: 0.4 }),
  ...opParams(4, 0, 1, { attack: 0.005, decay: 0.6, sustain: 0.4, release: 0.4 }),
];

/** One operator's settings in a preset, without the `opN.` prefix. */
type Op = Partial<Record<'mode' | 'ratio' | 'fixed' | 'detune' | 'level' | 'vel' | 'ks' | 'attack' | 'decay' | 'sustain' | 'release', number>>;

const patch = (global: Record<string, number>, ops: Op[]): Record<string, number> => {
  const out: Record<string, number> = { ...global };
  ops.forEach((op, i) => { for (const [k, v] of Object.entries(op)) out[`op${i + 1}.${k}`] = v!; });
  return out;
};

export interface FmPreset extends Preset { why: string }

/** Built-in presets, then the bass presets (./bass.ts, tagged 'bass'). */
export const PRESETS: readonly FmPreset[] = [
  { name: 'Init', why: 'One sine carrier with a little of op 2 on it: the plain starting point.', values: {} },
  {
    name: 'Lantern Bell',
    why: 'A 3.5 ratio modulator is not a whole number, so the sidebands land between harmonics and ring like a bell; a slow, quiet second pair adds the shimmer.',
    values: patch({ 'fm.alg': 4, 'fm.rate': 0.4 }, [
      { ratio: 1, level: 0.9, vel: 0.4, attack: 0.002, decay: 3.5, sustain: 0, release: 2.5 },
      { ratio: 3.5, level: 0.42, vel: 0.7, ks: 0.3, attack: 0.001, decay: 2.2, sustain: 0, release: 2 },
      { ratio: 2, detune: 7, level: 0.5, vel: 0.3, attack: 0.002, decay: 4, sustain: 0, release: 3 },
      { ratio: 5.19, level: 0.18, attack: 0.001, decay: 1.2, sustain: 0, release: 1.5 },
    ]),
  },
  {
    name: 'Tine Keys',
    why: 'Two pairs: a soft 1:1 pair is the warm body, and a 14x modulator with a very short decay on the second carrier is the hammer hitting the tine. Velocity opens both, so soft playing stays round.',
    values: patch({ 'fm.alg': 4, 'fm.rate': 0.5 }, [
      { ratio: 1, level: 0.8, vel: 0.5, attack: 0.002, decay: 2.5, sustain: 0.25, release: 0.5 },
      { ratio: 1, level: 0.22, vel: 0.8, ks: 0.4, attack: 0.002, decay: 1.5, sustain: 0.15, release: 0.4 },
      { ratio: 1, detune: 4, level: 0.55, vel: 0.6, attack: 0.001, decay: 1.2, sustain: 0.1, release: 0.4 },
      { ratio: 14, level: 0.28, vel: 0.9, ks: 0.5, attack: 0.001, decay: 0.09, sustain: 0, release: 0.08 },
    ]),
  },
  {
    name: 'Iron Bass',
    why: 'A full stack with feedback on top gives a saw-like growl; op 2 at ratio 1 with a fast decay is the metallic bite on each note, and key scale keeps low notes from turning to mud.',
    values: patch({ 'fm.alg': 0, 'fm.fb': 0.45, 'fm.oct': -1, 'fm.rate': 0.2 }, [
      { ratio: 1, level: 1, vel: 0.3, attack: 0.002, decay: 1.2, sustain: 0.8, release: 0.12 },
      { ratio: 1, level: 0.5, vel: 0.7, ks: 0.3, attack: 0.001, decay: 0.25, sustain: 0.25, release: 0.12 },
      { ratio: 3, level: 0.2, vel: 0.5, attack: 0.001, decay: 0.18, sustain: 0.05, release: 0.1 },
      { ratio: 1, level: 0.3, attack: 0.001, decay: 0.4, sustain: 0.3, release: 0.1 },
    ]),
  },
  {
    name: 'Brass Stab',
    why: 'The modulator rises a little slower than the carrier, so each stab starts dull and brightens, the way a brass note blooms; feedback on the 1:1 pair adds the rasp.',
    values: patch({ 'fm.alg': 1, 'fm.fb': 0.3, 'fm.rate': 0.3 }, [
      { ratio: 1, level: 0.95, vel: 0.4, attack: 0.02, decay: 0.5, sustain: 0.75, release: 0.18 },
      { ratio: 1, level: 0.55, vel: 0.7, ks: 0.2, attack: 0.07, decay: 0.35, sustain: 0.6, release: 0.2 },
      { ratio: 2, level: 0.12, vel: 0.5, attack: 0.05, decay: 0.3, sustain: 0.3, release: 0.2 },
      { ratio: 1, detune: 3, level: 0.25, attack: 0.08, decay: 0.4, sustain: 0.5, release: 0.2 },
    ]),
  },
  {
    name: 'Glass Pad',
    why: 'Two slow pairs, one at 1:2 and one at 1:3 detuned apart, so the pad glints and beats slowly; long attacks keep it behind the mix.',
    values: patch({ 'fm.alg': 4, 'fm.rate': 0 }, [
      { ratio: 1, detune: -6, level: 0.8, vel: 0.2, attack: 1.4, decay: 3, sustain: 0.8, release: 2.5 },
      { ratio: 2, level: 0.22, vel: 0.3, attack: 2, decay: 3, sustain: 0.6, release: 2.5 },
      { ratio: 1, detune: 6, level: 0.8, vel: 0.2, attack: 1.6, decay: 3, sustain: 0.8, release: 2.8 },
      { ratio: 3, level: 0.16, attack: 2.4, decay: 3, sustain: 0.5, release: 2.8 },
    ]),
  },
  {
    name: 'Ice Pluck',
    why: 'Everything decays fast and nothing sustains: a bright 1:4 attack that closes within a tenth of a second, made for arps and the delay return.',
    values: patch({ 'fm.alg': 2, 'fm.rate': 0.6 }, [
      { ratio: 1, level: 0.9, vel: 0.5, attack: 0.001, decay: 0.45, sustain: 0, release: 0.25 },
      { ratio: 4, level: 0.3, vel: 0.8, ks: 0.4, attack: 0.001, decay: 0.12, sustain: 0, release: 0.1 },
      { ratio: 1, level: 0.25, vel: 0.6, attack: 0.001, decay: 0.2, sustain: 0, release: 0.1 },
      { ratio: 7, level: 0.15, attack: 0.001, decay: 0.08, sustain: 0, release: 0.05 },
    ]),
  },
  {
    name: 'Temple Gong',
    why: 'Ratios 1.41 and 2.76 sit far from any harmonic, so the partials clash like a struck plate; the modulators fade slower than they rise, so the tone keeps moving as it dies.',
    values: patch({ 'fm.alg': 2, 'fm.fb': 0.2, 'fm.oct': -1, 'fm.rate': 0.1 }, [
      { ratio: 1, level: 0.95, vel: 0.4, attack: 0.003, decay: 4, sustain: 0, release: 4 },
      { ratio: 1.41, level: 0.55, vel: 0.6, attack: 0.002, decay: 4, sustain: 0, release: 4 },
      { ratio: 2.76, level: 0.4, vel: 0.5, attack: 0.3, decay: 4, sustain: 0, release: 3 },
      { ratio: 0.5, detune: 9, level: 0.35, attack: 0.5, decay: 4, sustain: 0, release: 4 },
    ]),
  },
  {
    name: 'FM Kick',
    why: 'A fixed 48 Hz carrier gives the same thump on every key; a fixed 180 Hz modulator with a 30 ms decay is the click, then the body drops to a clean sine.',
    values: patch({ 'fm.alg': 0, 'fm.rate': 0 }, [
      { mode: 1, fixed: 48, level: 1, vel: 0.5, attack: 0.001, decay: 0.45, sustain: 0, release: 0.15 },
      { mode: 1, fixed: 180, level: 0.6, vel: 0.6, attack: 0.001, decay: 0.03, sustain: 0, release: 0.03 },
      { level: 0 },
      { level: 0 },
    ]),
  },
  {
    name: 'Tin Snare',
    why: 'Op 4 on full feedback is near noise and roughens all three carriers: a 210 Hz body, a 330 Hz ring and a 2.4 kHz sizzle. Fixed frequencies, so every key hits the same drum.',
    values: patch({ 'fm.alg': 5, 'fm.fb': 1, 'fm.rate': 0 }, [
      { mode: 1, fixed: 210, level: 0.6, vel: 0.5, attack: 0.001, decay: 0.12, sustain: 0, release: 0.08 },
      { mode: 1, fixed: 330, level: 0.4, vel: 0.5, attack: 0.001, decay: 0.08, sustain: 0, release: 0.06 },
      { mode: 1, fixed: 2400, level: 0.55, vel: 0.6, attack: 0.001, decay: 0.16, sustain: 0, release: 0.1 },
      { mode: 1, fixed: 5300, level: 0.9, attack: 0.001, decay: 0.2, sustain: 0, release: 0.12 },
    ]),
  },
  {
    name: 'Laser Zap',
    why: 'Feedback and a fast-falling 8x modulator on a one-shot carrier: the zappy laser sound, bright for a moment, then gone.',
    values: patch({ 'fm.alg': 0, 'fm.fb': 0.6, 'fm.rate': 0.5 }, [
      { ratio: 1, level: 0.9, vel: 0.4, attack: 0.001, decay: 0.35, sustain: 0, release: 0.15 },
      { ratio: 8, level: 0.45, vel: 0.7, attack: 0.001, decay: 0.14, sustain: 0, release: 0.1 },
      { ratio: 0.5, level: 0.4, attack: 0.001, decay: 0.25, sustain: 0, release: 0.1 },
      { ratio: 2, level: 0.5, attack: 0.001, decay: 0.08, sustain: 0, release: 0.05 },
    ]),
  },
  ...BASS_PRESETS,
];
