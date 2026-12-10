// What the three views draw, worked out from the song: grid text, the song map's heat, the arrangement's clips, and
// where the playhead is in the song for whatever the transport is playing. Pure, so it is tested.
import { type ClipRun, clipRuns, frameStarts } from '../synths/chip/arrange';
import type { Cell } from '../synths/chip/format';
import { REST, type TrackerSong, cellAt, frameRows, hex } from '../synths/chip/song';
import { noteName } from '../synths/chip/format';

/** A cell as the grid's five fields: note, instrument, volume, two effects. */
export function cellFields(c: Cell): string[] {
  const note = c.note === null ? '---' : c.note === 'off' ? '===' : noteName(c.note);
  const fx = (i: number) => (c.fx[i] ? `${c.fx[i]!.cmd}${hex(c.fx[i]!.xy)}` : '...');
  return [note, c.inst === null ? '..' : hex(c.inst), c.vol === null ? '..' : hex(c.vol), fx(0), fx(1)];
}

export const gridCell = (s: TrackerSong, frame: number) => (row: number, ch: number): string[] => cellFields(cellAt(s, frame, ch, row));

/**
 * The song map: one value per song row per channel, 0..1. A note row is its volume; the rows a note holds fade to a
 * floor until the next note or key off; rests are 0.
 */
export function heat(s: TrackerSong): number[][] {
  const out: number[][] = s.channels.map(() => []);
  s.channels.forEach((_, ch) => {
    let held = 0;
    s.order.forEach((frame, f) => {
      const rows = frameRows(s, f);
      for (let r = 0; r < rows; r++) {
        const c = frame[ch] === REST ? null : cellAt(s, f, ch, r);
        if (!c) { out[ch]!.push(0); held = 0; continue; }
        if (typeof c.note === 'number') { held = (c.vol ?? 64) / 64; out[ch]!.push(Math.max(0.25, held)); }
        else if (c.note === 'off') { held = 0; out[ch]!.push(0); }
        else { held = Math.max(0, held * 0.9); out[ch]!.push(held > 0.05 ? Math.max(0.12, held * 0.5) : 0); }
      }
    });
  });
  return out;
}

export interface ArrangeClip {
  id: string; lane: number; start: number; length: number; label: string; repeatEvery?: number;
  notes: { t: number; len: number; pitch: number }[]; run: ClipRun;
}

/** The notes of one channel's pattern, for a clip's mini piano roll: rows from the pattern's top. */
export function patternNotes(s: TrackerSong, ch: number, id: string): { t: number; len: number; pitch: number }[] {
  const rows = s.channels[ch]?.patterns[id] ?? [];
  const out: { t: number; len: number; pitch: number }[] = [];
  let open: { t: number; len: number; pitch: number } | null = null;
  rows.forEach((c, r) => {
    if (c.note !== null) {
      if (open) { open.len = r - open.t; open = null; }
      if (typeof c.note === 'number') { open = { t: r, len: 1, pitch: c.note }; out.push(open); }
    }
  });
  if (open) (open as { len: number; t: number }).len = rows.length - (open as { t: number }).t;
  return out;
}

/** Clips for the arrangement, in song rows: one per run of a pattern in a lane. */
export function arrangeClips(s: TrackerSong): ArrangeClip[] {
  const { starts, total } = frameStarts(s);
  return clipRuns(s).map((run) => {
    const start = starts[run.frame]!;
    const end = run.frame + run.frames < starts.length ? starts[run.frame + run.frames]! : total;
    const len = s.channels[run.ch]!.patterns[run.pattern]!.length;
    const notes: { t: number; len: number; pitch: number }[] = [];
    for (let f = run.frame; f < run.frame + run.frames; f++) for (const n of patternNotes(s, run.ch, run.pattern)) if (n.t < frameRows(s, f)) notes.push({ ...n, t: starts[f]! - start + n.t, len: Math.min(n.len, frameRows(s, f) - n.t) });
    return { id: `${run.ch}:${run.frame}`, lane: run.ch, start, length: end - start, label: run.pattern, ...(run.frames > 1 ? { repeatEvery: len } : {}), notes, run };
  });
}

/** The ruler: a mark every bar (16 rows), labelled with the bar number, and the frame boundaries. */
export function ruler(s: TrackerSong): { at: number; label: string }[] {
  const { total } = frameStarts(s);
  const out: { at: number; label: string }[] = [];
  for (let r = 0; r < total; r += 16) out.push({ at: r, label: String(r / 16 + 1) });
  return out;
}

/** How a playing request's orders map back to the song: order i is frame frames[i], row offset rowOffset. */
export interface PlayMap { frames: number[]; rowOffset: number }

export function playMap(s: TrackerSong, mode: { kind: 'song' | 'cursor' } | { kind: 'pattern'; frame: number } | { kind: 'selection'; frame: number; row0: number } | { kind: 'frames'; from: number; to: number }): PlayMap {
  switch (mode.kind) {
    case 'song': case 'cursor': return { frames: s.order.map((_, i) => i), rowOffset: 0 };
    case 'pattern': return { frames: [mode.frame], rowOffset: 0 };
    case 'selection': return { frames: [mode.frame], rowOffset: mode.row0 };
    case 'frames': return { frames: Array.from({ length: mode.to - mode.from + 1 }, (_, i) => mode.from + i), rowOffset: 0 };
  }
}

/** The song frame and row a playing order and row stand for, and its row in the whole song (the map and arrangement). */
export function songPos(s: TrackerSong, map: PlayMap, order: number, row: number): { frame: number; row: number; songRow: number } {
  const frame = map.frames[order] ?? 0;
  const r = row + map.rowOffset;
  return { frame, row: r, songRow: (frameStarts(s).starts[frame] ?? 0) + r };
}
