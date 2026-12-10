/**
 * Session track roster: engine ↔ source ↔ MIDI ch ↔ clip slots ↔ Audio To / sends.
 * channel→source via TEMP midi-pipe; schema ids follow architecture/pipeline.md.
 *
 * Colors / labels / grouping come from demo-shell/theme (graphite category map).
 */

import { DRUM_MIDI_CH } from '../../midi/pipe/pipe';
import {
  autoTrackLabel,
  categoryForEngine,
  colorForEngine,
  groupByCategory,
  type TrackCategory,
} from '../theme';
import type { BusId, ReturnId } from './graph';
import { randomClipId } from './clips';

export type SynthEngineId =
  | 'drum-machine'
  | 'bassline'
  | 'wavetable-synth'
  | 'additive-synth'
  | 'formant-synth';

export const SESSION_ENGINES: readonly SynthEngineId[] = [
  'drum-machine',
  'bassline',
  'wavetable-synth',
  'additive-synth',
  'formant-synth',
] as const;

export const SCENE_COUNT = 8;
export const SLOT_COUNT = SCENE_COUNT;

/** @deprecated Prefer colorForEngine / categoryColor — kept as alias of active category accents for older callers. */
export { GRAPHITE_CATEGORY_COLORS as TRACK_COLORS } from '../theme';

export interface SessionTrackDef {
  engineId: SynthEngineId;
  sourceId: string;
  /** Ableton-ish strip title (auto from category unless overridden). */
  label: string;
  /** Theme category — drives accent color + grouping. */
  category: TrackCategory;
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
  /** Category accent hex from the active category theme. */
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

function paintTrack(
  partial: Omit<SessionTrackDef, 'category' | 'color' | 'label'> & {
    label?: string;
    index: number;
    nameStem?: string;
  },
): SessionTrackDef {
  const { index, nameStem, label, ...rest } = partial;
  return {
    ...rest,
    category: categoryForEngine(partial.engineId),
    color: colorForEngine(partial.engineId),
    label: label ?? autoTrackLabel(index, partial.engineId, nameStem),
  };
}

export function seedTracks(): SessionTrackDef[] {
  return [
    paintTrack({
      index: 1,
      nameStem: 'Drums',
      engineId: 'drum-machine',
      sourceId: 'source:drum-machine',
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
    }),
    paintTrack({
      index: 2,
      nameStem: 'Bass',
      engineId: 'bassline',
      sourceId: 'source:bassline',
      midiChannel: 0,
      preset: 'acid',
      insert: 'tape-delay',
      audioTo: 'bus:music',
      sendA: 'return:delay',
      sendB: 'return:reverb',
      sendALevel: 0.22,
      sendBLevel: 0,
      slots: ['bass-acid', 'bass-pulse', null, null, null, null, null, null],
    }),
    paintTrack({
      index: 3,
      nameStem: 'Pad',
      engineId: 'wavetable-synth',
      sourceId: 'source:wavetable-synth',
      midiChannel: 1,
      preset: 'Thin Pulse Pad',
      insert: 'analog-filter',
      audioTo: 'bus:music',
      sendA: 'return:delay',
      sendB: 'return:reverb',
      sendALevel: 0.18,
      sendBLevel: 0.1,
      slots: ['pad-pulse', 'pad-wide', null, null, null, null, null, null],
    }),
    paintTrack({
      index: 4,
      nameStem: 'Pad',
      engineId: 'additive-synth',
      sourceId: 'source:additive-synth',
      midiChannel: 2,
      preset: 'Glass Pad',
      insert: 'filter',
      audioTo: 'bus:music',
      sendA: 'return:reverb',
      sendB: 'return:delay',
      sendALevel: 0.2,
      sendBLevel: 0,
      slots: ['glass-hits', 'pluck-arp', null, null, null, null, null, null],
    }),
    paintTrack({
      index: 5,
      nameStem: 'Vox',
      engineId: 'formant-synth',
      sourceId: 'source:formant-synth',
      midiChannel: 3,
      preset: 'choir_pad_aah',
      insert: 'drive-filter',
      audioTo: 'bus:music',
      sendA: 'return:reverb',
      sendB: 'return:delay',
      sendALevel: 0.28,
      sendBLevel: 0.08,
      slots: ['choir-swell', null, null, null, null, null, null, null],
    }),
  ];
}

let melodicCh = 4;

export function makeRandomTrack(): SessionTrackDef {
  const engineId = SESSION_ENGINES[Math.floor(Math.random() * SESSION_ENGINES.length)]!;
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
  return paintTrack({
    index: n,
    engineId,
    sourceId: nextSourceId(engineId),
    midiChannel,
    acceptGmAny: isDrum,
    audioTo: isDrum ? 'bus:drums' : 'bus:music',
    sendA: isDrum ? 'return:reverb' : 'return:delay',
    sendB: isDrum ? 'return:delay' : 'return:reverb',
    sendALevel: 0.2,
    sendBLevel: 0,
    slots: defaultSlots(engineId),
  });
}

export function makeRandomTracks(count: number): SessionTrackDef[] {
  return Array.from({ length: count }, () => makeRandomTrack());
}

/** Group session tracks by theme category (does not reorder the live grid by itself). */
export function groupSessionTracks(tracks: readonly SessionTrackDef[]) {
  return groupByCategory(tracks);
}
