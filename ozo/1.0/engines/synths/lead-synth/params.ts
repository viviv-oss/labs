import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';

export const WAVES = ['Sine', 'Triangle', 'Saw', 'Square'] as const;
export const WAVE_TYPES: readonly OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];

export const PARAMS: readonly ParamSpec[] = [
  { id: 'osc.wave', label: 'Wave', group: 'Osc', min: 0, max: WAVES.length - 1, step: 1, default: 2, options: WAVES },
  { id: 'osc.oct', label: 'Octave', group: 'Osc', min: -1, max: 2, step: 1, default: 0 },
  { id: 'osc.unison', label: 'Unison', group: 'Osc', min: 0, max: 20, step: 0.5, default: 7, unit: 'ct' },
  ...filterParams('Filter', 1800).map((p) => (p.id === 'filter.res' ? { ...p, default: 4 } : p.id === 'filter.env' ? { ...p, default: 2.5 } : p)),
  ...adsrParams('amp', 'Amp', { attack: 0.02, decay: 0.35, sustain: 0.75, release: 0.18 }),
  ...adsrParams('filt', 'Filter env', { attack: 0.04, decay: 0.4, sustain: 0.35, release: 0.2 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Brass Edge',
    values: {
      'osc.wave': 2, 'osc.unison': 9, 'filter.cutoff': 1100, 'filter.res': 3.5, 'filter.env': 3,
      'amp.attack': 0.035, 'amp.sustain': 0.85, 'filt.attack': 0.08, 'filt.decay': 0.45, 'filt.sustain': 0.4,
    },
  },
  {
    name: 'Square Wire',
    values: {
      'osc.wave': 3, 'osc.oct': 1, 'osc.unison': 4, 'filter.cutoff': 2200, 'filter.res': 6, 'filter.env': 2,
      'amp.attack': 0.005, 'amp.decay': 0.25, 'amp.sustain': 0.6, 'amp.release': 0.12,
    },
  },
  {
    name: 'Soft Lead',
    values: {
      'osc.wave': 1, 'osc.unison': 5, 'filter.cutoff': 1600, 'filter.res': 1.5, 'filter.env': 1.2,
      'amp.attack': 0.08, 'amp.release': 0.35, 'filt.attack': 0.12, 'filt.sustain': 0.5,
    },
  },
];
