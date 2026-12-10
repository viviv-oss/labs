/** Canonical registry — descriptive labs ids, matching engines/<type>/<id>. */
import type { SynthEngine } from '../engines/synths/engine/types';
import type { EffectDef } from '../engines/effects/core';

export type HostKind = 'synth' | 'chip' | 'effect' | 'fm-vocal';

export interface EngineEntry {
  /** Descriptive labs id (matches the engine folder). */
  id: string;
  label: string;
  kind: HostKind;
  blurb: string;
}

export interface InsertChoice {
  id: string;
  label: string;
  effectId: 'tape-delay' | 'analog-filter' | 'stretch';
  /** Stretch mode index: 1 granular, 2 smear. */
  mode?: number;
}

export const ENGINES: readonly EngineEntry[] = [
  { id: 'bassline', label: 'bassline', kind: 'synth', blurb: 'Saw/square resonant bassline (SynthEngine)' },
  { id: 'chip-tracker', label: 'chip-tracker', kind: 'chip', blurb: 'Chip tracker player (Song → ChipPlayer)' },
  { id: 'drum-machine', label: 'drum-machine', kind: 'synth', blurb: 'Drum machine (SynthEngine + pads)' },
  { id: 'wavetable-synth', label: 'wavetable-synth', kind: 'synth', blurb: 'Wavetable (SynthEngine)' },
  { id: 'additive-synth', label: 'additive-synth', kind: 'synth', blurb: 'Additive (SynthEngine)' },
  { id: 'formant-synth', label: 'formant-synth', kind: 'synth', blurb: 'Formant vocal engine (SynthEngine)' },
  { id: 'fm-vocal', label: 'fm-vocal', kind: 'fm-vocal', blurb: 'Phrase layer over formant-synth (phase 2)' },
  { id: 'tape-delay', label: 'tape-delay', kind: 'effect', blurb: 'Stereo tape delay (EffectDsp)' },
  { id: 'analog-filter', label: 'analog-filter', kind: 'effect', blurb: 'Analog filter family (EffectDsp)' },
  { id: 'stretch', label: 'stretch', kind: 'effect', blurb: 'Time stretch (WSOLA / Granular / Smear)' },
] as const;

/** DEMO-SHELL ONLY insert choices (engine → effect → output). */
export const INSERTS: readonly InsertChoice[] = [
  { id: 'tape-delay', label: 'tape-delay', effectId: 'tape-delay' },
  { id: 'analog-filter', label: 'analog-filter', effectId: 'analog-filter' },
  { id: 'stretch-granular', label: 'stretch granular', effectId: 'stretch', mode: 1 },
  { id: 'stretch-smear', label: 'stretch smear', effectId: 'stretch', mode: 2 },
];

export async function createSynth(id: string): Promise<SynthEngine> {
  switch (id) {
    case 'bassline': {
      const { BasslineSynth } = await import('../engines/synths/bassline/engine');
      return new BasslineSynth();
    }
    case 'wavetable-synth': {
      const { WavetableSynth } = await import('../engines/synths/wavetable-synth/engine');
      return new WavetableSynth();
    }
    case 'additive-synth': {
      const { AdditiveSynth } = await import('../engines/synths/additive-synth/engine');
      return new AdditiveSynth();
    }
    case 'drum-machine': {
      const { DrumMachine } = await import('../engines/drums/drum-machine/dsp/engine');
      return new DrumMachine();
    }
    case 'formant-synth': {
      const { VoxEngine } = await import('../engines/vocal/formant-synth/engine');
      return new VoxEngine();
    }
    default:
      throw new Error(`not a SynthEngine: ${id}`);
  }
}

export async function createEffect(id: string): Promise<EffectDef> {
  switch (id) {
    case 'tape-delay': {
      const { DELAY } = await import('../engines/effects/tape-delay/delay');
      return DELAY;
    }
    case 'analog-filter': {
      const { ANALOGFILTER } = await import('../engines/effects/analog-filter/analogfilter');
      return ANALOGFILTER;
    }
    case 'stretch': {
      const { STRETCH } = await import('../engines/effects/stretch/dsp/stretch');
      return STRETCH;
    }
    default:
      throw new Error(`not an EffectDef: ${id}`);
  }
}
