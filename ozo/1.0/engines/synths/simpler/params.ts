import type { ParamSpec, Preset } from '../engine/types';

/** Core Ableton Simpler–like controls only (not a full clone). */
export const PARAMS: readonly ParamSpec[] = [
  {
    id: 'sample.mode',
    label: 'Mode',
    group: 'Sample',
    min: 0,
    max: 1,
    step: 1,
    default: 0,
    options: ['One-shot', 'Loop'],
  },
  {
    id: 'sample.start',
    label: 'Start',
    group: 'Sample',
    min: 0,
    max: 1,
    step: 0.001,
    default: 0,
  },
  {
    id: 'sample.end',
    label: 'End',
    group: 'Sample',
    min: 0,
    max: 1,
    step: 0.001,
    default: 1,
  },
  {
    id: 'sample.gain',
    label: 'Gain',
    group: 'Sample',
    min: -24,
    max: 12,
    step: 0.1,
    default: 0,
    unit: 'dB',
  },
  {
    id: 'filter.on',
    label: 'Filter',
    group: 'Filter',
    min: 0,
    max: 1,
    step: 1,
    default: 0,
    options: ['Off', 'On'],
  },
  {
    id: 'filter.cutoff',
    label: 'Cutoff',
    group: 'Filter',
    min: 40,
    max: 18000,
    step: 1,
    default: 4000,
    unit: 'Hz',
    curve: 'log',
  },
  {
    id: 'filter.res',
    label: 'Resonance',
    group: 'Filter',
    min: 0,
    max: 18,
    step: 0.1,
    default: 1,
  },
  {
    id: 'amp.attack',
    label: 'Attack',
    group: 'Amp',
    min: 0.001,
    max: 2,
    step: 0.001,
    default: 0.005,
    unit: 's',
    curve: 'log',
  },
  {
    id: 'amp.release',
    label: 'Release',
    group: 'Amp',
    min: 0.01,
    max: 4,
    step: 0.001,
    default: 0.12,
    unit: 's',
    curve: 'log',
  },
];

export const PRESETS: readonly Preset[] = [
  { name: 'one-shot', values: { 'sample.mode': 0, 'sample.start': 0, 'sample.end': 1, 'filter.on': 0 } },
  { name: 'loop-soft', values: { 'sample.mode': 1, 'sample.start': 0.05, 'sample.end': 0.95, 'filter.on': 1, 'filter.cutoff': 2200 } },
];

/** MIDI note treated as original pitch of the loaded / built-in sample. */
export const ROOT_NOTE = 60;
