import { adsrParams, filterParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';

/** Every id here is a setParam target. Demo-shell draws one knob (or choice) per spec. */
export const PARAMS: readonly ParamSpec[] = [
  { id: 'osc.wave', label: 'Wave', group: 'Oscillator', min: 0, max: 1, step: 1, default: 0, options: ['Saw', 'Square'] },
  { id: 'osc.tune', label: 'Tune', group: 'Oscillator', min: -100, max: 100, step: 1, default: 0, unit: 'cent' },
  ...filterParams('Filter', 280).map((p) => p.id === 'filter.res' ? { ...p, max: 28, default: 8 } : p),
  { id: 'env.decay', label: 'Decay', group: 'Envelope', min: 0.02, max: 2, step: 0.001, default: 0.28, unit: 's', curve: 'log' },
  { id: 'env.accent', label: 'Accent', group: 'Envelope', min: 0, max: 1, step: 0.01, default: 0.65 },
  ...adsrParams('amp', 'Amp', { attack: 0.002, decay: 0.35, sustain: 0, release: 0.08 }),
];

export const PRESETS: readonly Preset[] = [
  { name: 'acid', values: { 'osc.wave': 0, 'filter.cutoff': 180, 'filter.res': 16, 'filter.env': 4, 'env.decay': 0.22, 'env.accent': 0.8 } },
  { name: 'square', values: { 'osc.wave': 1, 'filter.cutoff': 420, 'filter.res': 6, 'filter.env': 1.5, 'env.accent': 0.3 } },
];
