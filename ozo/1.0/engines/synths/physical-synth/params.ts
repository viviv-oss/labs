// Physical-synth controls and presets (each preset carries a short why).
import { adsrParams } from '../engine/poly';
import type { ParamSpec, Preset } from '../engine/types';
import { BOW_KINDS, EXCITERS, MATERIALS, MAX_MODES, MODELS } from './processor.js';

export const PARAMS: readonly ParamSpec[] = [
  { id: 'model', label: 'Model', group: 'Model', min: 0, max: MODELS.length - 1, step: 1, default: 0, options: MODELS },
  { id: 'str.bright', label: 'Brightness', group: 'String / bore', min: 0, max: 1, step: 0.01, default: 0.6 },
  { id: 'str.decay', label: 'Decay', group: 'String / bore', min: 0.1, max: 20, step: 0.01, default: 3, unit: 's', curve: 'log' },
  { id: 'str.pick', label: 'Pick position', group: 'String / bore', min: 0.02, max: 0.5, step: 0.01, default: 0.18 },
  { id: 'str.pluck', label: 'Pluck hardness', group: 'String / bore', min: 0, max: 1, step: 0.01, default: 0.7 },
  { id: 'str.stiff', label: 'Stiffness', group: 'String / bore', min: 0, max: 1, step: 0.01, default: 0.1 },
  { id: 'mod.material', label: 'Material', group: 'Modal', min: 0, max: MATERIALS.length - 1, step: 1, default: 1, options: MATERIALS.map((m) => m.label) },
  { id: 'mod.exciter', label: 'Exciter', group: 'Modal', min: 0, max: EXCITERS.length - 1, step: 1, default: 0, options: EXCITERS },
  { id: 'mod.modes', label: 'Modes', group: 'Modal', min: 1, max: MAX_MODES, step: 1, default: 16 },
  { id: 'mod.decay', label: 'Decay', group: 'Modal', min: 0.05, max: 20, step: 0.01, default: 2.5, unit: 's', curve: 'log' },
  { id: 'mod.damp', label: 'Damping', group: 'Modal', min: 0, max: 2, step: 0.01, default: 0.6 },
  { id: 'mod.inharm', label: 'Inharmonicity', group: 'Modal', min: -1, max: 1, step: 0.01, default: 0 },
  { id: 'mod.pos', label: 'Strike position', group: 'Modal', min: 0.02, max: 0.5, step: 0.01, default: 0.22 },
  { id: 'mod.hard', label: 'Hardness', group: 'Modal', min: 0, max: 1, step: 0.01, default: 0.6 },
  { id: 'bow.kind', label: 'Exciter', group: 'Bow / breath', min: 0, max: BOW_KINDS.length - 1, step: 1, default: 0, options: BOW_KINDS },
  { id: 'bow.pressure', label: 'Pressure', group: 'Bow / breath', min: 0, max: 1, step: 0.01, default: 0.5 },
  { id: 'bow.pos', label: 'Position', group: 'Bow / breath', min: 0.03, max: 0.5, step: 0.01, default: 0.13 },
  { id: 'bow.noise', label: 'Noise', group: 'Bow / breath', min: 0, max: 1, step: 0.01, default: 0.2 },
  { id: 'body.amount', label: 'Body', group: 'Body', min: 0, max: 1, step: 0.01, default: 0.3 },
  { id: 'body.size', label: 'Body size', group: 'Body', min: 0.5, max: 2, step: 0.01, default: 1 },
  { id: 'body.symp', label: 'Sympathetic', group: 'Body', min: 0, max: 1, step: 0.01, default: 0 },
  ...adsrParams('amp', 'Amp envelope', { attack: 0.001, decay: 4, sustain: 1, release: 0.25 }),
];

export interface PhysicalPreset extends Preset { why: string }

export const PRESETS: readonly PhysicalPreset[] = [
  { name: 'Init', why: 'A plain plucked string with every control at its default.', values: {} },
  {
    name: 'Nylon Pluck', why: 'A soft, dark pluck into a warm body: the round thumb-on-nylon attack.',
    values: { 'str.bright': 0.38, 'str.decay': 3.5, 'str.pick': 0.22, 'str.pluck': 0.42, 'str.stiff': 0.04, 'body.amount': 0.55, 'body.size': 1, 'amp.release': 0.35 },
  },
  {
    name: 'Harp', why: 'Plucked near the middle (hollow, few even partials), long ring, a little sympathetic shimmer.',
    values: { 'str.bright': 0.55, 'str.decay': 6, 'str.pick': 0.42, 'str.pluck': 0.55, 'str.stiff': 0.02, 'body.amount': 0.3, 'body.size': 1.5, 'body.symp': 0.25, 'amp.release': 1.4 },
  },
  {
    name: 'Koto-ish', why: 'A hard pluck right by the bridge on a stiff, bright string: nasal and twangy, short decay.',
    values: { 'str.bright': 0.82, 'str.decay': 2.2, 'str.pick': 0.07, 'str.pluck': 0.92, 'str.stiff': 0.35, 'body.amount': 0.25, 'body.size': 0.8, 'amp.release': 0.5 },
  },
  {
    name: 'Kalimba', why: 'Clamped tine modes (1 : 6.3 : 17.6) with fast-dying overtones, in a small box body.',
    values: { model: 1, 'mod.material': 3, 'mod.modes': 5, 'mod.decay': 1.8, 'mod.damp': 1.2, 'mod.hard': 0.55, 'mod.pos': 0.15, 'body.amount': 0.4, 'body.size': 1.7, 'amp.release': 0.6 },
  },
  {
    name: 'Tubular Bell', why: 'Free-free bar modes struck hard near the end, long decay: the chime with its clangy stretched partials.',
    values: { model: 1, 'mod.material': 1, 'mod.modes': 12, 'mod.decay': 9, 'mod.damp': 0.4, 'mod.hard': 0.78, 'mod.pos': 0.08, 'body.amount': 0, 'amp.release': 3 },
  },
  {
    name: 'Glass Bowl', why: 'Rim modes of a bowl, rubbed by the friction bow: the singing-bowl swell that never quite settles.',
    values: { model: 1, 'mod.material': 4, 'mod.exciter': 2, 'mod.modes': 6, 'mod.decay': 12, 'mod.damp': 0.3, 'bow.pressure': 0.55, 'bow.noise': 0.15, 'body.amount': 0, 'amp.attack': 0.6, 'amp.release': 4 },
  },
  {
    name: 'Marimba', why: 'A tuned bar (1 : 4 : 10) with a soft yarn mallet in the middle and a short, woody decay.',
    values: { model: 1, 'mod.material': 2, 'mod.modes': 4, 'mod.decay': 1.1, 'mod.damp': 1.4, 'mod.hard': 0.35, 'mod.pos': 0.3, 'body.amount': 0.5, 'body.size': 0.7, 'amp.release': 0.4 },
  },
  {
    name: 'Steel Drum', why: 'Pan modes tuned to octave and twelfth, a rubber-tipped stick and a slightly stretched top.',
    values: { model: 1, 'mod.material': 7, 'mod.modes': 8, 'mod.decay': 1.7, 'mod.damp': 0.9, 'mod.hard': 0.5, 'mod.inharm': 0.08, 'mod.pos': 0.2, 'body.amount': 0.1, 'amp.release': 0.5 },
  },
  {
    name: 'Bowed Drone', why: 'A slow bow close to the bridge, big dark body and sympathetic strings for a cello-ish drone.',
    values: { model: 2, 'bow.kind': 0, 'bow.pressure': 0.55, 'bow.pos': 0.11, 'bow.noise': 0.25, 'str.bright': 0.5, 'str.decay': 8, 'body.amount': 0.6, 'body.size': 0.6, 'body.symp': 0.5, 'amp.attack': 0.8, 'amp.release': 2.5 },
  },
  {
    name: 'Breathy Flute', why: 'A jet into a bore with plenty of breath noise and a quick swell: the airy flute edge.',
    values: { model: 2, 'bow.kind': 1, 'bow.pressure': 0.6, 'bow.noise': 0.45, 'str.bright': 0.6, 'body.amount': 0, 'amp.attack': 0.12, 'amp.release': 0.35 },
  },
  {
    name: 'Struck Metal', why: 'All 24 dense plate modes, stretched and hit hard: a sheet of metal or a brake drum.',
    values: { model: 1, 'mod.material': 5, 'mod.modes': 24, 'mod.decay': 4, 'mod.damp': 0.5, 'mod.inharm': 0.4, 'mod.hard': 0.92, 'mod.pos': 0.27, 'body.amount': 0, 'amp.release': 1.2 },
  },
  {
    name: 'Sympathetic Pad', why: 'A light bow with full sympathetic strings (fifth, octave, twelfth): the drone halo becomes the pad.',
    values: { model: 2, 'bow.kind': 0, 'bow.pressure': 0.35, 'bow.pos': 0.2, 'bow.noise': 0.3, 'str.bright': 0.45, 'str.decay': 10, 'body.amount': 0.4, 'body.size': 1.2, 'body.symp': 0.95, 'amp.attack': 1.5, 'amp.release': 4 },
  },
];
