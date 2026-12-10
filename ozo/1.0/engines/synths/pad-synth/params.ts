import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';

export const WAVES = ['Sine', 'Triangle', 'Saw', 'Square'] as const;
export const WAVE_TYPES: readonly OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];

export const PARAMS: readonly ParamSpec[] = [
  { id: 'osc.wave', label: 'Wave', group: 'Osc', min: 0, max: WAVES.length - 1, step: 1, default: 2, options: WAVES },
  { id: 'osc.detune', label: 'Detune', group: 'Osc', min: 0, max: 30, step: 0.5, default: 8, unit: 'ct' },
  ...filterParams('Filter', 1400).map((p) => (p.id === 'filter.res' ? { ...p, default: 1.2 } : p)),
  ...adsrParams('amp', 'Amp', { attack: 1.4, decay: 1.2, sustain: 0.85, release: 2.4 }),
  ...adsrParams('filt', 'Filter env', { attack: 1.8, decay: 2, sustain: 0.55, release: 2.2 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Warm Air',
    values: {
      'osc.wave': 2, 'osc.detune': 10, 'filter.cutoff': 900, 'filter.res': 0.8, 'filter.env': 0.8,
      'amp.attack': 1.6, 'amp.release': 2.8, 'filt.attack': 2, 'filt.release': 2.5,
    },
  },
  {
    name: 'Glass Drift',
    values: {
      'osc.wave': 1, 'osc.detune': 14, 'filter.cutoff': 2200, 'filter.res': 1.5, 'filter.env': 1.4,
      'amp.attack': 2, 'amp.decay': 2, 'amp.sustain': 0.75, 'amp.release': 3,
      'filt.attack': 2.4, 'filt.sustain': 0.45, 'filt.release': 3,
    },
  },
  {
    name: 'Soft Choir',
    values: {
      'osc.wave': 0, 'osc.detune': 6, 'filter.cutoff': 1600, 'filter.res': 0.5, 'filter.env': 0.4,
      'amp.attack': 1.1, 'amp.release': 2, 'filt.attack': 1.5, 'filt.release': 2,
    },
  },
];
