// The additive synth's controls and presets. Spectra A and B are 32 params each (a.1..a.32, b.1..b.32), drawn on the
// demo's spectrum editor rather than shown as knobs. Presets are original settings made for this engine, each with a
// line on why it is built the way it is.
import { adsrParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import { PARTIALS } from './processor.js';
import { AH, OO, type Spectrum, drawbars, formant, saw, sine, sparse, square } from './spectra';

export const SPECTRUM_IDS = (side: 'a' | 'b') => Array.from({ length: PARTIALS }, (_, i) => `${side}.${i + 1}`);
export const isSpectrumParam = (id: string) => /^[ab]\.\d+$/.test(id);

const spectrumParams = (side: 'a' | 'b', s: Spectrum): ParamSpec[] =>
  s.map((v, i) => ({ id: `${side}.${i + 1}`, label: `${side.toUpperCase()} ${i + 1}`, group: `Spectrum ${side.toUpperCase()}`, min: 0, max: 1, step: 0.001, default: Number(v.toFixed(3)) }));

export const PARAMS: readonly ParamSpec[] = [
  { id: 'add.count', label: 'Partials', group: 'Spectrum', min: 1, max: PARTIALS, step: 1, default: PARTIALS },
  { id: 'add.oddEven', label: 'Odd / even', group: 'Spectrum', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'add.tilt', label: 'Brightness', group: 'Spectrum', min: -12, max: 6, step: 0.1, default: 0, unit: 'dB/oct' },
  { id: 'add.stretch', label: 'Stretch', group: 'Spectrum', min: -0.1, max: 0.5, step: 0.001, default: 0 },
  { id: 'add.oct', label: 'Octave', group: 'Spectrum', min: -2, max: 2, step: 1, default: 0 },
  { id: 'add.fine', label: 'Fine', group: 'Spectrum', min: -50, max: 50, step: 1, default: 0, unit: 'ct' },
  { id: 'add.morph', label: 'Morph A>B', group: 'Morph', min: 0, max: 1, step: 0.001, default: 0 },
  { id: 'add.morphEnv', label: 'Env amount', group: 'Morph', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'add.mode', label: 'Morph mode', group: 'Morph', min: 0, max: 1, step: 1, default: 0, options: ['Whole', 'Per partial'] },
  { id: 'add.spread', label: 'Spread', group: 'Morph', min: -1, max: 1, step: 0.01, default: 0.5 },
  ...adsrParams('menv', 'Morph envelope', { attack: 1, decay: 1, sustain: 1, release: 1 }),
  { id: 'add.vel', label: 'Velocity', group: 'Amp envelope', min: 0, max: 1, step: 0.01, default: 0.5 },
  ...adsrParams('amp', 'Amp envelope', { attack: 0.01, decay: 0.5, sustain: 0.8, release: 0.4 }),
  ...spectrumParams('a', saw()),
  ...spectrumParams('b', square()),
];

/** A preset's spectrum values: every partial of side A or B, rounded to the param step. */
const spec = (side: 'a' | 'b', s: Spectrum): Record<string, number> =>
  Object.fromEntries(s.map((v, i) => [`${side}.${i + 1}`, Math.min(1, Math.max(0, Number(v.toFixed(3))))]));

export interface AdditivePreset extends Preset { why: string }

export const PRESETS: readonly AdditivePreset[] = [
  { name: 'Init', why: 'A saw-shaped spectrum on A and a square-shaped one on B, morph at A: the plain starting point.', values: {} },
  {
    name: 'Drawbar Organ',
    why: 'Our own registration (8 8 6 8 0 4 0 0 3): strong 16\', 5 1/3\' and 8\' with a little 2\' and 1\' on top, an octave down so 8\' is the key. Instant on and off, no morph, like keying a tonewheel.',
    values: {
      ...spec('a', drawbars([8, 8, 6, 8, 0, 4, 0, 0, 3])), ...spec('b', drawbars([8, 8, 6, 8, 0, 4, 0, 0, 3])),
      'add.oct': -1, 'add.vel': 0, 'amp.attack': 0.004, 'amp.decay': 0.1, 'amp.sustain': 1, 'amp.release': 0.03,
    },
  },
  {
    name: 'Glass Pad',
    why: 'Sparse partials (1, 2, 3, 5, 8) slowly trade places with a higher set (4, 6, 9, 12), with a small stretch so they beat: a glassy pad that moves without a filter.',
    values: {
      ...spec('a', sparse({ 1: 1, 2: 0.45, 3: 0.3, 5: 0.18, 8: 0.1 })), ...spec('b', sparse({ 1: 0.8, 4: 0.4, 6: 0.3, 9: 0.22, 12: 0.15 })),
      'add.stretch': 0.004, 'add.tilt': -1.5, 'add.morphEnv': 1, 'menv.attack': 3.5, 'menv.decay': 4, 'menv.sustain': 0.6, 'menv.release': 3,
      'amp.attack': 1.2, 'amp.decay': 2, 'amp.sustain': 0.9, 'amp.release': 2.5, 'add.vel': 0.3,
    },
  },
  {
    name: 'Choir Ah to Oo',
    why: 'A spectrum shaped by "ah" vowel peaks slowly closes to "oo" peaks while the note is held: a choir-ish swell. The vowel stays on the partials, so it is choir-ish, not a real voice.',
    values: {
      ...spec('a', formant(220, AH)), ...spec('b', formant(220, OO)),
      'add.morphEnv': 1, 'menv.attack': 2.5, 'menv.decay': 2, 'menv.sustain': 0.8, 'menv.release': 2,
      'amp.attack': 0.6, 'amp.decay': 1.5, 'amp.sustain': 0.85, 'amp.release': 1.4, 'add.vel': 0.3,
    },
  },
  {
    name: 'Stretched Bell',
    why: 'A stretch of 0.13 pulls every partial off the harmonic series, which is what makes a bar or bell sound struck; Per partial morph lets the high partials die first, the way metal rings out.',
    values: {
      ...spec('a', sparse({ 1: 1, 2: 0.7, 3: 0.55, 4: 0.5, 5: 0.35, 7: 0.3, 9: 0.2, 11: 0.15, 14: 0.1 })), ...spec('b', sine()),
      'add.stretch': 0.13, 'add.morphEnv': -1, 'add.morph': 1, 'add.mode': 1, 'add.spread': -0.8,
      'menv.attack': 0.001, 'menv.decay': 2.5, 'menv.sustain': 0, 'menv.release': 2,
      'amp.attack': 0.002, 'amp.decay': 4, 'amp.sustain': 0, 'amp.release': 3, 'add.vel': 0.6,
    },
  },
  {
    name: 'Hollow Lead',
    why: 'Odd partials only (Odd / even all the way to odd) give the hollow, clarinet-like core; a brighter top that fades in over half a second makes held notes sing.',
    values: {
      ...spec('a', square()), ...spec('b', saw()), 'add.oddEven': 1, 'add.tilt': -2, 'add.count': 24,
      'add.morph': 0, 'add.morphEnv': 0.35, 'menv.attack': 0.5, 'menv.decay': 1, 'menv.sustain': 1, 'menv.release': 0.3,
      'amp.attack': 0.01, 'amp.decay': 0.3, 'amp.sustain': 0.9, 'amp.release': 0.15, 'add.vel': 0.4,
    },
  },
  {
    name: 'Evolving Morph',
    why: 'A full saw spectrum slowly becomes a sparse high shimmer, with each partial on its own curve (Per partial, spread up), so the sound keeps changing for about eight seconds: long, evolving, made to sit behind.',
    values: {
      ...spec('a', saw()), ...spec('b', sparse({ 1: 0.5, 5: 0.6, 7: 0.7, 11: 0.8, 13: 0.6, 17: 0.5, 19: 0.4, 23: 0.3 })),
      'add.mode': 1, 'add.spread': 0.9, 'add.morphEnv': 1, 'menv.attack': 4, 'menv.decay': 4, 'menv.sustain': 0.7, 'menv.release': 4,
      'add.stretch': 0.002, 'amp.attack': 0.8, 'amp.decay': 3, 'amp.sustain': 0.85, 'amp.release': 4, 'add.vel': 0.3,
    },
  },
  {
    name: 'Fuzz Floor',
    why: 'All 32 partials nearly level with a slight stretch: a thick, fuzzy static bed (bright but not harsh, the tilt keeps the top down) for a texture under the beat.',
    values: {
      ...spec('a', Array.from({ length: 32 }, (_, i) => 0.6 + 0.4 * Math.cos(i * 1.7) ** 2)), ...spec('b', saw()),
      'add.stretch': 0.008, 'add.tilt': -4.5, 'add.morphEnv': 0.6, 'menv.attack': 3, 'menv.decay': 3, 'menv.sustain': 0.4, 'menv.release': 2,
      'amp.attack': 0.4, 'amp.decay': 2, 'amp.sustain': 0.8, 'amp.release': 1.5, 'add.vel': 0.2,
    },
  },
  {
    name: 'Round Sub',
    why: 'Just the first three partials, mostly the fundamental, an octave down: a clean sub that stays round on small speakers because partials 2 and 3 carry it.',
    values: {
      ...spec('a', sparse({ 1: 1, 2: 0.32, 3: 0.12 })), ...spec('b', sparse({ 1: 1, 2: 0.15 })),
      'add.oct': -1, 'add.count': 3, 'add.morphEnv': 1, 'menv.attack': 0.001, 'menv.decay': 0.25, 'menv.sustain': 1, 'menv.release': 0.2,
      'amp.attack': 0.004, 'amp.decay': 0.6, 'amp.sustain': 0.9, 'amp.release': 0.12, 'add.vel': 0.3,
    },
  },
];
