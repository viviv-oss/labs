// Controls and presets for three-osc. Presets cover pad / lead / bass / pluck for session and DAW use.
import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import { BASS_PRESETS } from './bass';

export const WAVES = ['Sine', 'Triangle', 'Saw', 'Square'] as const;
export const WAVE_TYPES: readonly OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];

const osc = (n: number, wave: number, level: number): ParamSpec[] => {
  const group = `Osc ${n}`;
  return [
    { id: `osc${n}.wave`, label: 'Wave', group, min: 0, max: WAVES.length - 1, step: 1, default: wave, options: WAVES },
    { id: `osc${n}.oct`, label: 'Octave', group, min: -2, max: 2, step: 1, default: 0 },
    { id: `osc${n}.fine`, label: 'Fine', group, min: -50, max: 50, step: 1, default: 0, unit: 'ct' },
    { id: `osc${n}.level`, label: 'Level', group, min: 0, max: 1, step: 0.01, default: level },
  ];
};

export const PARAMS: readonly ParamSpec[] = [
  ...osc(1, 2, 0.8),
  ...osc(2, 2, 0.6),
  ...osc(3, 3, 0),
  ...filterParams('Filter', 2400),
  ...adsrParams('amp', 'Amp envelope', { attack: 0.005, decay: 0.3, sustain: 0.8, release: 0.25 }),
  ...adsrParams('filt', 'Filter envelope', { attack: 0.005, decay: 0.4, sustain: 0.3, release: 0.3 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'Init', values: {} },
  {
    name: 'Round Bass',
    values: {
      'osc1.wave': 2, 'osc1.oct': -1, 'osc2.wave': 3, 'osc2.oct': -1, 'osc2.fine': 6, 'osc2.level': 0.5,
      'osc3.wave': 0, 'osc3.oct': -2, 'osc3.level': 0.7,
      'filter.cutoff': 380, 'filter.res': 5, 'filter.env': 2.5,
      'amp.attack': 0.002, 'amp.decay': 0.5, 'amp.sustain': 0.85, 'amp.release': 0.08,
      'filt.attack': 0.001, 'filt.decay': 0.22, 'filt.sustain': 0.1, 'filt.release': 0.1,
    },
  },
  {
    name: 'Brass Lead',
    values: {
      'osc1.wave': 2, 'osc2.wave': 2, 'osc2.fine': -9, 'osc2.level': 0.7, 'osc3.wave': 3, 'osc3.oct': 1, 'osc3.level': 0.18,
      'filter.cutoff': 900, 'filter.res': 3, 'filter.env': 3,
      'amp.attack': 0.03, 'amp.decay': 0.4, 'amp.sustain': 0.85, 'amp.release': 0.2,
      'filt.attack': 0.08, 'filt.decay': 0.5, 'filt.sustain': 0.45, 'filt.release': 0.25,
    },
  },
  {
    name: 'Slow Glass Pad',
    values: {
      'osc1.wave': 2, 'osc1.fine': -7, 'osc2.wave': 2, 'osc2.fine': 8, 'osc2.level': 0.8, 'osc3.wave': 1, 'osc3.oct': 1, 'osc3.level': 0.35,
      'filter.cutoff': 1200, 'filter.res': 1.5, 'filter.env': 1.2,
      'amp.attack': 1.2, 'amp.decay': 1.5, 'amp.sustain': 0.8, 'amp.release': 2.2,
      'filt.attack': 1.8, 'filt.decay': 2, 'filt.sustain': 0.5, 'filt.release': 2,
    },
  },
  {
    name: 'Rubber Pluck',
    values: {
      'osc1.wave': 3, 'osc2.wave': 2, 'osc2.oct': 1, 'osc2.level': 0.4, 'osc3.wave': 0, 'osc3.oct': -1, 'osc3.level': 0.5,
      'filter.cutoff': 300, 'filter.res': 7, 'filter.env': 4.5,
      'amp.attack': 0.001, 'amp.decay': 0.35, 'amp.sustain': 0, 'amp.release': 0.3,
      'filt.attack': 0.001, 'filt.decay': 0.18, 'filt.sustain': 0, 'filt.release': 0.2,
    },
  },
  ...BASS_PRESETS,
];
