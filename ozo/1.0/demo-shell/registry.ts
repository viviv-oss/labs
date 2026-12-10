/** Canonical registry for the nine labs engines — display names, not product folder leftovers. */
import type { SynthEngine } from '../engines/synths/engine/types';
import type { EffectDef } from '../engines/effects/core';

export type HostKind = 'synth' | 'chip' | 'effect' | 'vovov';

export interface EngineEntry {
  /** Canonical product name (CODE_STANDARDS / CONVENTIONS). */
  id: string;
  label: string;
  kind: HostKind;
  blurb: string;
}

export const ENGINES: readonly EngineEntry[] = [
  { id: 'pipip', label: 'pipip', kind: 'chip', blurb: 'Chip tracker player (Song → ChipPlayer)' },
  { id: 'tumut', label: 'tumut', kind: 'synth', blurb: 'Drum machine (SynthEngine + pads)' },
  { id: 'tabat', label: 'tabat', kind: 'synth', blurb: 'Wavetable (SynthEngine)' },
  { id: 'humuh', label: 'humuh', kind: 'synth', blurb: 'Additive (SynthEngine)' },
  { id: 'vox', label: 'vox', kind: 'synth', blurb: 'Shared vocal engine (SynthEngine)' },
  { id: 'vovov', label: 'vovov', kind: 'vovov', blurb: 'Phrase layer over vox (phase 2)' },
  { id: 'delay', label: 'delay', kind: 'effect', blurb: 'Stereo delay (EffectDsp)' },
  { id: 'rezer', label: 'rezer', kind: 'effect', blurb: 'Analog filter family (EffectDsp)' },
  { id: 'dilid', label: 'dilid', kind: 'effect', blurb: 'Time stretch / smear (EffectDsp)' },
] as const;

export async function createSynth(id: string): Promise<SynthEngine> {
  switch (id) {
    case 'tabat': {
      const { WavetableSynth } = await import('../engines/synths/wavetable-synth/engine');
      return new WavetableSynth();
    }
    case 'humuh': {
      const { AdditiveSynth } = await import('../engines/synths/additive-synth/engine');
      return new AdditiveSynth();
    }
    case 'tumut': {
      const { DrumMachine } = await import('../engines/drums/drum-machine/dsp/engine');
      return new DrumMachine();
    }
    case 'vox': {
      const { VoxEngine } = await import('../engines/vocal/formant-synth/engine');
      return new VoxEngine();
    }
    default:
      throw new Error(`not a SynthEngine: ${id}`);
  }
}

export async function createEffect(id: string): Promise<EffectDef> {
  switch (id) {
    case 'delay': {
      const { DELAY } = await import('../engines/effects/tape-delay/delay');
      return DELAY;
    }
    case 'rezer': {
      const { ANALOGFILTER } = await import('../engines/effects/analog-filter/analogfilter');
      return ANALOGFILTER;
    }
    case 'dilid': {
      const { STRETCH } = await import('../engines/effects/stretch/dsp/stretch');
      return STRETCH;
    }
    default:
      throw new Error(`not an EffectDef: ${id}`);
  }
}
