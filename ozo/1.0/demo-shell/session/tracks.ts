/**
 * Session track roster: engine ↔ source ↔ MIDI ch ↔ clip slots ↔ Audio To / sends.
 * channel→source via TEMP midi-pipe; schema ids follow architecture/pipeline.md.
 */

import { DRUM_MIDI_CH } from '../temp/midi-pipe/pipe';
import type { BusId, ReturnId } from './graph';
import { randomClipId } from './clips';

export type SynthEngineId =
  | 'drum-machine'
  | 'bassline'
  | 'simpler'
  | 'pad-synth'
  | 'lead-synth'
  | 'three-osc'
  | 'fm-synth'
  | 'physical-synth'
  | 'wavetable-synth'
  | 'additive-synth'
  | 'formant-synth';

export const SESSION_ENGINES: readonly SynthEngineId[] = [
  'drum-machine',
  'bassline',
  'simpler',
  'pad-synth',
  'lead-synth',
  'three-osc',
  'fm-synth',
  'physical-synth',
  'wavetable-synth',
  'additive-synth',
  'formant-synth',
] as const;

export const SCENE_COUNT = 8;
export const SLOT_COUNT = SCENE_COUNT;

/** Track header colors (Ableton-ish strip accents). */
export const TRACK_COLORS = [
  '#32c832',
  '#2eb87a',
  '#28a8a0',
  '#2a9ccc',
  '#3a8ad4',
  '#5a78d8',
  '#c8c828',
  '#d49028',
  '#d45a3a',
  '#c84080',
] as const;

export interface SessionTrackDef {
  engineId: SynthEngineId;
  sourceId: string;
  label: string;
  midiChannel: number;
  acceptGmAny?: boolean;
  preset?: string;
  params?: Readonly<Record<string, number>>;
  insert?: string;
  /** Audio To — product group → bus. */
  audioTo: BusId;
  /** Aux send A → return. */
  sendA: ReturnId;
  /** Aux send B → return. */
  sendB: ReturnId;
  sendALevel: number;
  sendBLevel: number;
  /** Per-scene clip ids (null = empty slot). */
  slots: (string | null)[];
  color: string;
}

let seq = 0;

export function nextSourceId(engineId: string): string {
  seq += 1;
  return `source:${engineId}-${seq}`;
}

function defaultSlots(engineId: SynthEngineId): (string | null)[] {
  const slots: (string | null)[] = Array.from({ length: SLOT_COUNT }, () => null);
  slots[0] = randomClipId(engineId);
  if (SLOT_COUNT > 2) slots[1] = randomClipId(engineId);
  if (SLOT_COUNT > 4) slots[2] = randomClipId(engineId);
  return slots;
}

export function seedTracks(): SessionTrackDef[] {
  return [
    {
      engineId: 'drum-machine',
      sourceId: 'source:drum-machine',
      label: '1 Drums',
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
      audioTo: 'bus:drums',
      sendA: 'return:reverb',
      sendB: 'return:delay',
      sendALevel: 0.25,
      sendBLevel: 0.05,
      slots: ['kit-groove', 'kit-four', null, null, null, null, null, null],
      color: TRACK_COLORS[0]!,
    },
    {
      engineId: 'bassline',
      sourceId: 'source:bassline',
      label: '2 Bass',
      midiChannel: 0,
      preset: 'acid',
      insert: 'tape-delay',
      audioTo: 'bus:music',
      sendA: 'return:delay',
      sendB: 'return:reverb',
      sendALevel: 0.22,
      sendBLevel: 0,
      slots: ['bass-acid', 'bass-pulse', null, null, null, null, null, null],
      color: TRACK_COLORS[1]!,
    },
    {
      engineId: 'wavetable-synth',
      sourceId: 'source:wavetable-synth',
      label: '3 Wave',
      midiChannel: 1,
      preset: 'Thin Pulse Pad',
      insert: 'analog-filter',
      audioTo: 'bus:music',
      sendA: 'return:delay',
      sendB: 'return:reverb',
      sendALevel: 0.18,
      sendBLevel: 0.1,
      slots: ['pad-pulse', 'pad-wide', null, null, null, null, null, null],
      color: TRACK_COLORS[2]!,
    },
    {
      engineId: 'additive-synth',
      sourceId: 'source:additive-synth',
      label: '4 Add',
      midiChannel: 2,
      preset: 'Glass Pad',
      insert: 'filter',
      audioTo: 'bus:music',
      sendA: 'return:reverb',
      sendB: 'return:delay',
      sendALevel: 0.2,
      sendBLevel: 0,
      slots: ['glass-hits', 'pluck-arp', null, null, null, null, null, null],
      color: TRACK_COLORS[3]!,
    },
    {
      engineId: 'formant-synth',
      sourceId: 'source:formant-synth',
      label: '5 Vox',
      midiChannel: 3,
      preset: 'choir_pad_aah',
      insert: 'drive-filter',
      audioTo: 'bus:music',
      sendA: 'return:reverb',
      sendB: 'return:delay',
      sendALevel: 0.28,
      sendBLevel: 0.08,
      slots: ['choir-swell', null, null, null, null, null, null, null],
      color: TRACK_COLORS[4]!,
    },
  ];
}

let melodicCh = 4;

export function makeTrack(engineId: SynthEngineId): SessionTrackDef {
  const isDrum = engineId === 'drum-machine';
  let midiChannel: number;
  if (isDrum) {
    midiChannel = DRUM_MIDI_CH;
  } else {
    if (melodicCh === DRUM_MIDI_CH) melodicCh = (melodicCh + 1) % 16;
    midiChannel = melodicCh;
    melodicCh = (melodicCh + 1) % 16;
  }
  const n = seq + 1;
  const short = engineId
    .replace(/-synth$/, '')
    .replace('drum-machine', 'drums');
  return {
    engineId,
    sourceId: nextSourceId(engineId),
    label: `${n} ${short}`,
    midiChannel,
    acceptGmAny: isDrum,
    audioTo: isDrum ? 'bus:drums' : 'bus:music',
    sendA: isDrum ? 'return:reverb' : 'return:delay',
    sendB: isDrum ? 'return:delay' : 'return:reverb',
    sendALevel: 0.2,
    sendBLevel: 0,
    slots: defaultSlots(engineId),
    color: TRACK_COLORS[n % TRACK_COLORS.length]!,
  };
}

export function makeRandomTrack(): SessionTrackDef {
  const engineId = SESSION_ENGINES[Math.floor(Math.random() * SESSION_ENGINES.length)]!;
  return makeTrack(engineId);
}

export function makeRandomTracks(count: number): SessionTrackDef[] {
  return Array.from({ length: count }, () => makeRandomTrack());
}
