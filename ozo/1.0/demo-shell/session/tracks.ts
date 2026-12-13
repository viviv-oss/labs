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
import type { BusId, SendAcceptorId } from './graph';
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
/** Soft cap for concurrent clip launch (audio soak / song scatter). */
export const MAX_CONCURRENT_PLAYING = 15;
/** Strips in the scattered “whole song” build. */
export const SONG_TRACK_COUNT = 20;
/** Song uses the first N scene columns (exclusive advance 0…N-1). */
export const SONG_SCENE_COUNT = 5;
/**
 * Deterministic uneven fills for song scenes 0…4 (all ≤15, all ≥1).
 * Some strips stay empty; denser early, sparse mid, mixed late.
 */
export const SONG_SCENE_ASSIGNMENTS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], // 14
  [0, 3, 6, 9, 12], // 5
  [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], // 11
  [16, 18], // 2
  [1, 4, 7, 10, 13, 15, 16, 17, 18], // 9
] as const;

/** @deprecated Prefer colorForEngine / categoryColor — graphite category accents, not a rainbow. */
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
  /** Aux send A → return / bus / master. */
  sendA: SendAcceptorId;
  /** Aux send B → return / bus / master. */
  sendB: SendAcceptorId;
  sendALevel: number;
  sendBLevel: number;
  /** Per-scene clip ids (null = empty slot). */
  slots: (string | null)[];
  /** Category accent hex from the active category theme. */
  color: string;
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

/**
 * Monotonic per-strip MIDI route key (not wrapped to 0..15).
 * Pipe channels are "0..15 or extended route key" — wrapping at 16 made scatter
 * strips 17/19 (indices 16/18) alias earlier strips. Clip noteOns then landed on
 * both engines; stopTrack's source-local allOff silenced only the launcher strip,
 * leaving orphan voices on the channel-mate (stuck additives after stop).
 * Seed drums keep acceptGmAny + DRUM_MIDI_CH for hardware GM ingress.
 */
let melodicCh = 4;

export function makeTrack(engineId: SynthEngineId): SessionTrackDef {
  const isDrum = engineId === 'drum-machine';
  // Unique route key per strip — never reuse a channel while another strip still listens.
  const midiChannel = melodicCh;
  melodicCh += 1;
  const n = seq + 1;
  return paintTrack({
    index: n,
    engineId,
    sourceId: nextSourceId(engineId),
    midiChannel,
    acceptGmAny: false,
    audioTo: isDrum ? 'bus:drums' : 'bus:music',
    sendA: isDrum ? 'return:reverb' : 'return:delay',
    sendB: isDrum ? 'return:delay' : 'return:reverb',
    sendALevel: 0.2,
    sendBLevel: 0,
    slots: defaultSlots(engineId),
  });
}

export function makeRandomTrack(): SessionTrackDef {
  const engineId = SESSION_ENGINES[Math.floor(Math.random() * SESSION_ENGINES.length)]!;
  return makeTrack(engineId);
}

export function makeRandomTracks(count: number): SessionTrackDef[] {
  return Array.from({ length: count }, () => makeRandomTrack());
}

/** How many filled clips sit in each scene column. */
export function sceneFillCounts(
  tracks: readonly SessionTrackDef[],
  sceneCount: number = SCENE_COUNT,
): number[] {
  const n = Math.min(sceneCount, SCENE_COUNT);
  const counts = Array.from({ length: n }, () => 0);
  for (const t of tracks) {
    for (let i = 0; i < n; i++) {
      if (t.slots[i]) counts[i]! += 1;
    }
  }
  return counts;
}

/** Peak simultaneous launch if every scene fired exclusive (max filled column). */
export function maxConcurrentFromSlots(
  tracks: readonly SessionTrackDef[],
  sceneCount: number = SCENE_COUNT,
): number {
  const fills = sceneFillCounts(tracks, sceneCount);
  return fills.length ? Math.max(...fills) : 0;
}

function emptySlots(): (string | null)[] {
  return Array.from({ length: SLOT_COUNT }, () => null);
}

/**
 * Build `trackCount` strips (default 20) with clips scattered unevenly across the
 * first `sceneCount` scenes (default 5). Some strips stay empty; no scene exceeds
 * `maxConcurrent` (default 15). Trailing scene columns (5…7) stay empty.
 */
export function makeScatteredSongTracks(
  trackCount: number = SONG_TRACK_COUNT,
  sceneCount: number = SONG_SCENE_COUNT,
  maxConcurrent: number = MAX_CONCURRENT_PLAYING,
): SessionTrackDef[] {
  if (trackCount < 1) throw new Error('trackCount must be ≥ 1');
  if (sceneCount < 1 || sceneCount > SCENE_COUNT) {
    throw new Error(`sceneCount must be 1…${SCENE_COUNT}`);
  }
  if (maxConcurrent < 1) throw new Error('maxConcurrent must be ≥ 1');

  const tracks = Array.from({ length: trackCount }, () => {
    const t = makeRandomTrack();
    t.slots = emptySlots();
    return t;
  });

  const assignments =
    sceneCount === SONG_SCENE_COUNT && trackCount === SONG_TRACK_COUNT
      ? SONG_SCENE_ASSIGNMENTS
      : null;

  if (assignments) {
    for (let scene = 0; scene < sceneCount; scene++) {
      const idxs = assignments[scene]!;
      if (idxs.length > maxConcurrent) {
        throw new Error(`scene ${scene} assignment ${idxs.length} > maxConcurrent ${maxConcurrent}`);
      }
      for (const ti of idxs) {
        if (ti < 0 || ti >= trackCount) continue;
        tracks[ti]!.slots[scene] = randomClipId(tracks[ti]!.engineId);
      }
    }
    return tracks;
  }

  // Generic fallback: uneven-ish fill — denser early scenes, leave ~25% strips empty.
  const emptyBudget = Math.max(1, Math.floor(trackCount * 0.25));
  const active = Array.from({ length: trackCount }, (_, i) => i).slice(0, trackCount - emptyBudget);
  for (let scene = 0; scene < sceneCount; scene++) {
    // Vary density: scene 0 densest, scene 3 sparsest, wrap.
    const density = [0.9, 0.35, 0.7, 0.2, 0.55][scene % 5]!;
    const want = Math.min(
      maxConcurrent,
      Math.max(1, Math.round(active.length * density)),
    );
    const offset = (scene * 3) % active.length;
    for (let k = 0; k < want; k++) {
      const ti = active[(offset + k) % active.length]!;
      tracks[ti]!.slots[scene] = randomClipId(tracks[ti]!.engineId);
    }
  }
  return tracks;
}

/** @deprecated Prefer makeScatteredSongTracks — kept as alias for call sites. */
export function makeScatteredTracks(
  count: number = SONG_TRACK_COUNT,
  maxConcurrent: number = MAX_CONCURRENT_PLAYING,
): SessionTrackDef[] {
  return makeScatteredSongTracks(count, SONG_SCENE_COUNT, maxConcurrent);
}

/** Group session tracks by theme category (does not reorder the live grid by itself). */
export function groupSessionTracks(tracks: readonly SessionTrackDef[]) {
  return groupByCategory(tracks);
}
