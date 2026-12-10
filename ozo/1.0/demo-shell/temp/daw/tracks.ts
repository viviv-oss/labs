/**
 * TEMP — DAW track roster: engine id ↔ source id ↔ MIDI channel ↔ presets.
 * Extends midi-pipe channel→source; does not invent a parallel MIDI graph.
 */

import { DRUM_MIDI_CH } from '../midi-pipe/pipe';

export interface DawTrackDef {
  /** Registry / createSynth id. */
  engineId: string;
  /** Schema source id. */
  sourceId: string;
  label: string;
  /** 0-based MIDI channel for this source. */
  midiChannel: number;
  acceptGmAny?: boolean;
  /** Engine built-in preset name, or formant style id. */
  preset?: string;
  /** Param overlays after preset (TEMP scene / seed style). */
  params?: Readonly<Record<string, number>>;
  /** INSERTS choice id on the source insert slot. */
  insert?: string;
  /** Default clip id from patterns.ts. */
  clipId: string;
}

/** Melodic sources get distinct channels so the shared pipe can drive them all. */
export const DAW_TRACKS: readonly DawTrackDef[] = [
  {
    engineId: 'drum-machine',
    sourceId: 'source:drum-machine',
    label: 'drums',
    midiChannel: DRUM_MIDI_CH,
    acceptGmAny: true,
    params: {
      'mix.model': 2,
      'kick.punch': 0.9,
      'kick.click': 0.55,
      'kick.decay': 0.42,
      'snare.snap': 0.75,
      'snare.decay': 0.22,
      'mix.drive': 0.25,
    },
    insert: 'drive',
    clipId: 'kit-groove',
  },
  {
    engineId: 'bassline',
    sourceId: 'source:bassline',
    label: 'bass',
    midiChannel: 0,
    preset: 'acid',
    insert: 'tape-delay',
    clipId: 'bass-acid',
  },
  {
    engineId: 'wavetable-synth',
    sourceId: 'source:wavetable-synth',
    label: 'wave',
    midiChannel: 1,
    preset: 'Thin Pulse Pad',
    insert: 'analog-filter',
    clipId: 'pad-pulse',
  },
  {
    engineId: 'additive-synth',
    sourceId: 'source:additive-synth',
    label: 'add',
    midiChannel: 2,
    preset: 'Glass Pad',
    clipId: 'glass-hits',
  },
  {
    engineId: 'formant-synth',
    sourceId: 'source:formant-synth',
    label: 'vox',
    midiChannel: 3,
    preset: 'choir_pad_aah',
    clipId: 'choir-swell',
  },
] as const;
