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

export type EffectId =
  | 'tape-delay'
  | 'analog-filter'
  | 'stretch'
  | 'filter'
  | 'drive'
  | 'distort'
  | 'drive-filter'
  | 'ott';

export interface InsertChoice {
  id: string;
  label: string;
  effectId: EffectId;
  /** Stretch mode index: 1 granular, 2 smear. */
  mode?: number;
}

export const ENGINES: readonly EngineEntry[] = [
  { id: 'bassline', label: 'bassline', kind: 'synth', blurb: 'Saw/square resonant bassline (SynthEngine)' },
  { id: 'simpler', label: 'simpler', kind: 'synth', blurb: 'Minimal sample player — one-shot/loop, start/end, gain, filter' },
  { id: 'pad-synth', label: 'pad-synth', kind: 'synth', blurb: 'Dual-osc pad (SynthEngine)' },
  { id: 'lead-synth', label: 'lead-synth', kind: 'synth', blurb: 'Dual-osc lead (SynthEngine)' },
  { id: 'three-osc', label: 'three-osc', kind: 'synth', blurb: 'Classic 3-osc subtractive (SynthEngine)' },
  { id: 'fm-synth', label: 'fm-synth', kind: 'synth', blurb: '4-op FM (SynthEngine)' },
  { id: 'physical-synth', label: 'physical-synth', kind: 'synth', blurb: 'Physical model: string / modal / bow (SynthEngine)' },
  { id: 'chip-tracker', label: 'chip-tracker', kind: 'chip', blurb: 'Chip tracker player (Song → ChipPlayer)' },
  { id: 'drum-machine', label: 'drum-machine', kind: 'synth', blurb: 'Drum machine (SynthEngine + pads)' },
  { id: 'wavetable-synth', label: 'wavetable-synth', kind: 'synth', blurb: 'Wavetable (SynthEngine)' },
  { id: 'additive-synth', label: 'additive-synth', kind: 'synth', blurb: 'Additive (SynthEngine)' },
  { id: 'formant-synth', label: 'formant-synth', kind: 'synth', blurb: 'Formant vocal engine (SynthEngine)' },
  { id: 'fm-vocal', label: 'fm-vocal', kind: 'fm-vocal', blurb: 'Phrase layer over formant-synth (phase 2)' },
  { id: 'tape-delay', label: 'tape-delay', kind: 'effect', blurb: 'Stereo tape delay (EffectDsp)' },
  { id: 'analog-filter', label: 'analog-filter', kind: 'effect', blurb: 'Analog filter family (EffectDsp)' },
  { id: 'stretch', label: 'stretch', kind: 'effect', blurb: 'Time stretch (WSOLA / Granular / Smear)' },
  { id: 'filter', label: 'filter', kind: 'effect', blurb: 'ZDF SVF multi-mode filter (EffectDsp)' },
  { id: 'drive', label: 'drive', kind: 'effect', blurb: 'Saturation: soft / tape / fold / bitcrush' },
  { id: 'distort', label: 'distort', kind: 'effect', blurb: 'Tube / diode / op-amp / fuzz / tape / rectifier' },
  { id: 'drive-filter', label: 'drive-filter', kind: 'effect', blurb: 'Driven ladder / SVF / comb / formant' },
  { id: 'ott', label: 'ott', kind: 'effect', blurb: 'Minimal 3-band up/downward compression (amount/time/output)' },
] as const;

/** DEMO-SHELL ONLY insert choices (engine → effect → output). */
export const INSERTS: readonly InsertChoice[] = [
  { id: 'tape-delay', label: 'tape-delay', effectId: 'tape-delay' },
  { id: 'analog-filter', label: 'analog-filter', effectId: 'analog-filter' },
  { id: 'stretch-granular', label: 'stretch granular', effectId: 'stretch', mode: 1 },
  { id: 'stretch-smear', label: 'stretch smear', effectId: 'stretch', mode: 2 },
  { id: 'filter', label: 'filter (ZDF)', effectId: 'filter' },
  { id: 'drive', label: 'drive', effectId: 'drive' },
  { id: 'distort', label: 'distort', effectId: 'distort' },
  { id: 'drive-filter', label: 'drive-filter', effectId: 'drive-filter' },
  { id: 'ott', label: 'ott', effectId: 'ott' },
];

export async function createSynth(id: string): Promise<SynthEngine> {
  switch (id) {
    case 'bassline': {
      const { BasslineSynth } = await import('../engines/synths/bassline/engine');
      return new BasslineSynth();
    }
    case 'simpler': {
      const { SimplerSynth } = await import('../engines/synths/simpler/engine');
      return new SimplerSynth();
    }
    case 'pad-synth': {
      const { PadSynth } = await import('../engines/synths/pad-synth/engine');
      return new PadSynth();
    }
    case 'lead-synth': {
      const { LeadSynth } = await import('../engines/synths/lead-synth/engine');
      return new LeadSynth();
    }
    case 'three-osc': {
      const { ThreeOscSynth } = await import('../engines/synths/three-osc/engine');
      return new ThreeOscSynth();
    }
    case 'fm-synth': {
      const { FmSynth } = await import('../engines/synths/fm-synth/engine');
      return new FmSynth();
    }
    case 'physical-synth': {
      const { PhysicalSynth } = await import('../engines/synths/physical-synth/engine');
      return new PhysicalSynth();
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
    case 'filter': {
      const { FILTER } = await import('../engines/effects/analog-filter/filter');
      return FILTER;
    }
    case 'drive': {
      const { DRIVE } = await import('../engines/effects/analog-filter/drive');
      return DRIVE;
    }
    case 'distort': {
      const { DISTORT } = await import('../engines/effects/analog-filter/distort');
      return DISTORT;
    }
    case 'drive-filter': {
      const { DRIVEFILTER } = await import('../engines/effects/analog-filter/drivefilter');
      return DRIVEFILTER;
    }
    case 'ott': {
      const { OTT } = await import('../engines/effects/ott/ott');
      return OTT;
    }
    default:
      throw new Error(`not an EffectDef: ${id}`);
  }
}
