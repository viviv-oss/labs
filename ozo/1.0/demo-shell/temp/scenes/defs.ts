/**
 * TEMP — demo-shell only. Named looks that bind one descriptive engine + params.
 * Inspired by murum scene cards + senes track instrument/preset bindings — not a product port.
 */
import type { SceneApply } from './apply';

export interface DemoScene {
  id: string;
  name: string;
  /** One-line card blurb. */
  line: string;
  /** Registry engine id (ENGINES[].id). */
  engine: string;
  /** Optional SynthEngine preset name, or formant style id. */
  preset?: string;
  /** Param overrides after preset (engine param ids). */
  params?: Readonly<Record<string, number>>;
  /** Synth insert choice id from INSERTS (synth hosts only). */
  insert?: string;
  /** Which Ozo idea this sketches. */
  inspiredBy: 'murum-cards' | 'senes-track';
}

/** Minimal scene set for the polish demo-shell. */
export const SCENES: readonly DemoScene[] = [
  {
    id: 'acid-floor',
    name: 'Acid floor',
    line: 'bassline acid + tape-delay insert',
    engine: 'bassline',
    preset: 'acid',
    insert: 'tape-delay',
    inspiredBy: 'senes-track',
  },
  {
    id: 'thin-pad',
    name: 'Thin pad',
    line: 'wavetable Thin Pulse Pad (senes Low tide pad)',
    engine: 'wavetable-synth',
    preset: 'Thin Pulse Pad',
    inspiredBy: 'senes-track',
  },
  {
    id: 'kit-punch',
    name: 'Kit punch',
    line: 'drum-machine boom model, punchy kick/snare',
    engine: 'drum-machine',
    params: {
      'mix.model': 2, // B · Punch
      'kick.punch': 0.9,
      'kick.click': 0.55,
      'kick.decay': 0.42,
      'snare.snap': 0.75,
      'snare.decay': 0.22,
      'mix.drive': 0.25,
    },
    inspiredBy: 'senes-track',
  },
  {
    id: 'glass-pad',
    name: 'Glass pad',
    line: 'additive Glass Pad spectrum morph',
    engine: 'additive-synth',
    preset: 'Glass Pad',
    inspiredBy: 'murum-cards',
  },
  {
    id: 'soft-choir',
    name: 'Soft choir',
    line: 'formant-synth choir_pad_aah style',
    engine: 'formant-synth',
    preset: 'choir_pad_aah',
    inspiredBy: 'murum-cards',
  },
  {
    id: 'chip-loop',
    name: 'Chip loop',
    line: 'chip-tracker host (built-in tune)',
    engine: 'chip-tracker',
    inspiredBy: 'murum-cards',
  },
  {
    id: 'filter-sweep',
    name: 'Filter sweep',
    line: 'analog-filter resonant ladder',
    engine: 'analog-filter',
    params: {
      model: 0,
      cutoff: 480,
      resonance: 0.72,
      drive: 12,
      mod: 1.2,
      slope: 3,
    },
    inspiredBy: 'murum-cards',
  },
  {
    id: 'tape-wash',
    name: 'Tape wash',
    line: 'tape-delay long feedback + wow',
    engine: 'tape-delay',
    params: {
      time: 520,
      feedback: 0.62,
      damp: 0.45,
      wow: 0.35,
      flutter: 0.2,
      pingpong: 1,
    },
    inspiredBy: 'murum-cards',
  },
];

/** Build a host apply payload from a scene def. */
export function sceneToApply(scene: DemoScene, token: number): SceneApply {
  return {
    token,
    preset: scene.preset,
    params: scene.params,
    insert: scene.insert ?? '',
  };
}
