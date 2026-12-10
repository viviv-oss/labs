// The wavetable synth's controls and presets. Presets are original settings made for this engine.
import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import { TABLES } from './tables';
import { BASS_PRESETS } from './bass';

export const PARAMS: readonly ParamSpec[] = [
  { id: 'wt.table', label: 'Table', group: 'Oscillator', min: 0, max: TABLES.length - 1, step: 1, default: 0, options: TABLES.map((t) => t.label) },
  { id: 'wt.position', label: 'Position', group: 'Oscillator', min: 0, max: 1, step: 0.001, default: 0.4 },
  { id: 'wt.posEnv', label: 'Pos env', group: 'Oscillator', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'wt.oct', label: 'Octave', group: 'Oscillator', min: -2, max: 2, step: 1, default: 0 },
  { id: 'wt.fine', label: 'Fine', group: 'Oscillator', min: -50, max: 50, step: 1, default: 0, unit: 'ct' },
  ...filterParams('Filter', 6000),
  ...adsrParams('amp', 'Amp envelope', { attack: 0.005, decay: 0.4, sustain: 0.8, release: 0.3 }),
  ...adsrParams('filt', 'Filter + position envelope', { attack: 0.005, decay: 0.6, sustain: 0.3, release: 0.4 }),
];

/** Built-in presets, then the bass presets (./bass.ts, tagged 'bass'). */
export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Talking Bass',
    values: {
      'wt.table': 1, 'wt.position': 0.1, 'wt.posEnv': 0.6, 'wt.oct': -1, 'filter.cutoff': 1400, 'filter.res': 4, 'filter.env': 1.5,
      'amp.attack': 0.002, 'amp.decay': 0.5, 'amp.sustain': 0.8, 'amp.release': 0.12, 'filt.attack': 0.01, 'filt.decay': 0.45, 'filt.sustain': 0.2, 'filt.release': 0.2,
    },
  },
  {
    name: 'Morph Keys',
    values: {
      'wt.table': 0, 'wt.position': 0.05, 'wt.posEnv': 0.55, 'filter.cutoff': 3500, 'filter.res': 1, 'filter.env': 0.8,
      'amp.attack': 0.003, 'amp.decay': 1.2, 'amp.sustain': 0.35, 'amp.release': 0.5, 'filt.attack': 0.002, 'filt.decay': 0.7, 'filt.sustain': 0.1, 'filt.release': 0.5,
    },
  },
  {
    name: 'Thin Pulse Pad',
    values: {
      'wt.table': 2, 'wt.position': 0.2, 'wt.posEnv': 0.7, 'filter.cutoff': 2600, 'filter.res': 2, 'filter.env': 0.6,
      'amp.attack': 0.9, 'amp.decay': 1.5, 'amp.sustain': 0.85, 'amp.release': 1.8, 'filt.attack': 2.5, 'filt.decay': 2.5, 'filt.sustain': 0.8, 'filt.release': 2,
    },
  },
  ...BASS_PRESETS,
];
