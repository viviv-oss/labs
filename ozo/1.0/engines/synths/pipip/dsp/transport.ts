// What the tracker's transport asks the engine to play: the song, one pattern on a loop, from the cursor, a looped
// selection, or one previewed note. Each returns an engine Song plus where to start, so ChipPlayer and the offline
// renderer play exactly the same thing. Mute and solo fold into one mask.
import { CHIPS } from './chips';
import type { Song } from './format';
import { type Block, normBlock } from './edit';
import { type TrackerSong, cellText, emptyCell, toEngine } from './song';

export interface PlayRequest {
  song: Song;
  start?: { order: number; row: number };
}

export type PlayMode =
  | { kind: 'song' }
  | { kind: 'pattern'; frame: number }
  | { kind: 'cursor'; frame: number; row: number }
  | { kind: 'selection'; block: Block }
  /** Frames from..to (inclusive) on a loop: the arrangement's loop region. */
  | { kind: 'frames'; from: number; to: number };

/** Speed and tempo in force at a frame and row: every Fxx before it applied, in order (so a loop starts right). */
export function timingAt(s: TrackerSong, frame: number, row: number): { tempo: number; speed: number; grooved: boolean } {
  let tempo = s.tempo, speed = s.speed, grooved = !!s.groove?.length;
  const eng = toEngine(s);
  for (let f = 0; f <= frame && f < eng.order.length; f++) {
    const rows = eng.patterns[eng.order[f]!]!;
    const end = f === frame ? Math.min(row, rows.length) : rows.length;
    for (let r = 0; r < end; r++) for (const m of rows[r]!.matchAll(/\bF([0-9A-F]{2})\b/g)) {
      const xy = parseInt(m[1]!, 16);
      if (!xy) continue;
      if (xy < 0x20) { speed = xy; grooved = false; } else tempo = xy;
    }
  }
  return { tempo, speed, grooved };
}

/** Build what to play for a transport mode. */
export function playRequest(s: TrackerSong, mode: PlayMode): PlayRequest {
  const eng = toEngine(s);
  switch (mode.kind) {
    case 'song': return { song: eng };
    case 'cursor': return { song: eng, start: { order: mode.frame, row: mode.row } };
    case 'pattern': {
      const t = timingAt(s, mode.frame, 0);
      const id = eng.order[mode.frame]!;
      return { song: { ...eng, ...withTiming(eng, t), order: [id], loop: 0 } };
    }
    case 'frames': {
      const from = Math.max(0, Math.min(mode.from, eng.order.length - 1)), to = Math.max(from, Math.min(mode.to, eng.order.length - 1));
      const t = timingAt(s, from, 0);
      return { song: { ...eng, ...withTiming(eng, t), order: eng.order.slice(from, to + 1), loop: 0 } };
    }
    case 'selection': {
      const b = normBlock(mode.block);
      const t = timingAt(s, b.frame, b.row0);
      const rows = eng.patterns[eng.order[b.frame]!]!.slice(b.row0, b.row1 + 1);
      return { song: { ...eng, ...withTiming(eng, t), patterns: { ...eng.patterns, SEL: rows }, order: ['SEL'], loop: 0 } };
    }
  }
}

const withTiming = (eng: Song, t: { tempo: number; speed: number; grooved: boolean }): Partial<Song> => {
  const out: Partial<Song> = { tempo: t.tempo, speed: t.speed };
  if (!t.grooved && eng.groove) out.groove = undefined;
  return out;
};

/** The mute mask the engine plays: with any channel soloed, only soloed channels sound; otherwise the muted ones are silent. */
export function muteMask(mute: readonly boolean[], solo: readonly boolean[], channels: number): boolean[] {
  const anySolo = solo.some(Boolean);
  return Array.from({ length: channels }, (_, i) => (anySolo ? !solo[i] : !!mute[i]));
}

/** Toggle solo the way trackers do: solo one channel, or with `exclusive` make it the only one. */
export function toggleSolo(solo: readonly boolean[], ch: number, exclusive = false): boolean[] {
  if (exclusive) return solo.map((_, i) => (i === ch ? !(solo[ch] && solo.filter(Boolean).length === 1) : false));
  return solo.map((v, i) => (i === ch ? !v : v));
}

/**
 * Preview one note on an instrument (note entry, the instrument editor's keyboard): a one-frame song that plays it on
 * the first channel able to play the instrument's wave, holds for `rows` rows and releases.
 */
export function previewRequest(s: TrackerSong, inst: number, note: number, rows = 8): PlayRequest & { channel: number } {
  const chip = CHIPS[s.chip];
  const i = s.instruments[inst - 1];
  if (!i) throw new Error(`no instrument ${inst}`);
  const channel = chip.channels.findIndex((c) => c.waves.includes(i.wave));
  if (channel < 0) throw new Error(`${chip.name} has no channel for ${i.wave}`);
  const n = chip.channels.length;
  const line = (cellAt: (ch: number) => string): string => Array.from({ length: n }, (_, ch) => cellAt(ch)).join('|');
  const empty = cellText(emptyCell());
  const rowsText = Array.from({ length: rows + 4 }, (_, r) => line((ch) => {
    if (ch !== channel) return empty;
    if (r === 0) return cellText({ note, inst, vol: null, fx: [] });
    if (r === rows) return cellText({ note: 'off', inst: null, vol: null, fx: [] });
    return empty;
  }));
  return { channel, song: { name: `${s.name} preview`, chip: s.chip, tempo: s.tempo, speed: s.speed, instruments: s.instruments, patterns: { P: rowsText }, order: ['P'], loop: 0, ...(s.samples ? { samples: s.samples } : {}) } };
}
