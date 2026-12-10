// pipip's tracker state: the song with its undo history, the cursor, selection, edit mode, octave and step, the
// clipboard and the view. One reducer, pure, so every key and click is testable without a browser. The three views
// (grid, map, arrangement) share it, so switching keeps the cursor, selection and playhead.
import { CHIPS } from '../synths/chip/chips';
import { EFFECTS, type Cell } from '../synths/chip/format';
import {
  type Block, type Clip, type History, apply, clearBlock, copyBlock, deleteRow, history, insertRow, interpolate,
  normBlock, pasteBlock, redo, setCell, setNote, transposeBlock, undo,
} from '../synths/chip/edit';
import { type TrackerSong, cellAt, frameRows } from '../synths/chip/song';

/** Fields of a cell, left to right. */
export const FIELDS = ['note', 'inst', 'vol', 'fx1', 'fx2'] as const;
export type Field = (typeof FIELDS)[number];
/** Hex digits each field takes (the note field takes note keys instead). */
export const DIGITS: Record<Field, number> = { note: 0, inst: 2, vol: 2, fx1: 3, fx2: 3 };

export type View = 'grid' | 'map' | 'arrange';

export interface Cursor { frame: number; row: number; ch: number; field: number; digit: number }

export interface TrackerState {
  hist: History<TrackerSong>;
  cursor: Cursor;
  /** Selection anchor and block; null when nothing is selected. */
  anchor: Cursor | null;
  sel: Block | null;
  edit: boolean;
  octave: number;
  step: number;
  /** Instrument written with new notes (1-based). */
  inst: number;
  view: View;
  clip: Clip | null;
  follow: boolean;
  /** Write MIDI velocity into the volume column. */
  velocity: boolean;
}

export const initial = (song: TrackerSong): TrackerState => ({
  hist: history(song), cursor: { frame: 0, row: 0, ch: 0, field: 0, digit: 0 }, anchor: null, sel: null,
  edit: false, octave: 4, step: 1, inst: 1, view: 'grid', clip: null, follow: true, velocity: true,
});

export type Action =
  | { t: 'move'; rows?: number; fields?: number; chans?: number; frames?: number; select?: boolean }
  | { t: 'goto'; frame?: number; row?: number; ch?: number; field?: number; select?: boolean }
  | { t: 'home' } | { t: 'end' }
  | { t: 'select'; sel: Block | null }
  | { t: 'selectAll' }
  | { t: 'note'; note: number | 'off'; vol?: number }
  | { t: 'digit'; d: string }
  | { t: 'clear' }
  | { t: 'deleteRow' } | { t: 'insertRow' }
  | { t: 'copy' } | { t: 'cut' } | { t: 'paste'; mix?: boolean }
  | { t: 'transpose'; semis: number }
  | { t: 'interpolate' }
  | { t: 'undo' } | { t: 'redo' }
  | { t: 'edit'; on?: boolean }
  | { t: 'octave'; by?: number; to?: number }
  | { t: 'step'; by?: number; to?: number }
  | { t: 'inst'; by?: number; to?: number }
  | { t: 'view'; view: View }
  | { t: 'follow'; on: boolean }
  | { t: 'velocity'; on: boolean }
  /** Replace the song through an edit function (song and order edits from panels); recorded for undo. */
  | { t: 'song'; edit: (s: TrackerSong) => TrackerSong }
  /** Load a different song: a fresh history. */
  | { t: 'load'; song: TrackerSong };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const song = (s: TrackerState): TrackerSong => s.hist.present;
const channels = (s: TrackerState): number => song(s).channels.length;

/** Keep the cursor inside the song (after edits that shorten it). */
function fit(s: TrackerState, c: Cursor): Cursor {
  const sg = song(s);
  const frame = clamp(c.frame, 0, sg.order.length - 1);
  return { frame, row: clamp(c.row, 0, frameRows(sg, frame) - 1), ch: clamp(c.ch, 0, sg.channels.length - 1), field: clamp(c.field, 0, FIELDS.length - 1), digit: c.digit };
}

function blockFrom(a: Cursor, b: Cursor): Block {
  return normBlock({ frame: b.frame, ch0: a.ch, ch1: b.ch, row0: a.row, row1: b.row });
}

function moveTo(s: TrackerState, c: Cursor, select = false): TrackerState {
  const cursor = fit(s, c);
  if (!select) return { ...s, cursor, anchor: null, sel: null };
  const anchor = s.anchor && s.anchor.frame === cursor.frame ? s.anchor : { ...s.cursor, frame: cursor.frame };
  return { ...s, cursor, anchor, sel: blockFrom(anchor, cursor) };
}

/** Cursor after writing a value: down by the step (wrapping in the pattern), digit back to the first. */
function advance(s: TrackerState): Cursor {
  const rows = frameRows(song(s), s.cursor.frame);
  return { ...s.cursor, row: s.step ? (s.cursor.row + s.step) % rows : s.cursor.row, digit: 0 };
}

const here = (s: TrackerState) => ({ frame: s.cursor.frame, ch: s.cursor.ch, row: s.cursor.row });
/** The selection, or the cursor's cell as a one-cell block. */
const target = (s: TrackerState): Block => s.sel ?? { frame: s.cursor.frame, ch0: s.cursor.ch, ch1: s.cursor.ch, row0: s.cursor.row, row1: s.cursor.row };

const commit = (s: TrackerState, edit: (sg: TrackerSong) => TrackerSong): TrackerState => {
  const hist = apply(s.hist, edit);
  return hist === s.hist ? s : { ...s, hist, cursor: fit({ ...s, hist }, s.cursor) };
};

/** Write one hex digit into a field's value; returns the new cell (or the same one when the key means nothing). */
export function typeDigit(cell: Cell, field: Field, digit: number, ch: string): Cell {
  const d = parseInt(ch, 16);
  if (field === 'inst') {
    if (Number.isNaN(d)) return cell;
    const v = cell.inst ?? 0;
    const next = digit === 0 ? (d << 4) | (v & 15) : (v & 0xf0) | d;
    return { ...cell, inst: next || null };
  }
  if (field === 'vol') {
    if (Number.isNaN(d)) return cell;
    const v = cell.vol ?? 0;
    return { ...cell, vol: Math.min(64, digit === 0 ? (d << 4) | (v & 15) : (v & 0xf0) | d) };
  }
  if (field === 'fx1' || field === 'fx2') {
    const slot = field === 'fx1' ? 0 : 1;
    const fx = cell.fx.slice();
    if (slot === 1 && !fx[0]) return cell; // effects pack left: fill the first effect before the second
    const cur = fx[slot];
    const C = ch.toUpperCase();
    if (digit === 0) {
      if (C.length !== 1 || !EFFECTS.includes(C)) return cell;
      const xy = cur?.xy ?? 0;
      fx[slot] = { cmd: C, x: xy >> 4, y: xy & 15, xy };
      return { ...cell, fx };
    }
    if (Number.isNaN(d) || !cur) return cell;
    const xy = digit === 1 ? (d << 4) | (cur.xy & 15) : (cur.xy & 0xf0) | d;
    fx[slot] = { cmd: cur.cmd, x: xy >> 4, y: xy & 15, xy };
    return { ...cell, fx };
  }
  return cell;
}

export function reduce(s: TrackerState, a: Action): TrackerState {
  switch (a.t) {
    case 'move': {
      const c = s.cursor;
      let { frame, row, ch, field } = c;
      if (a.frames) { frame = clamp(frame + a.frames, 0, song(s).order.length - 1); row = Math.min(row, frameRows(song(s), frame) - 1); }
      if (a.rows) {
        const n = frameRows(song(s), frame);
        row = a.select ? clamp(row + a.rows, 0, n - 1) : ((row + a.rows) % n + n) % n;
      }
      if (a.chans) ch = clamp(ch + a.chans, 0, channels(s) - 1);
      if (a.fields) {
        field += a.fields;
        while (field < 0 && ch > 0) { ch--; field += FIELDS.length; }
        while (field >= FIELDS.length && ch < channels(s) - 1) { ch++; field -= FIELDS.length; }
        field = clamp(field, 0, FIELDS.length - 1);
      }
      return moveTo(s, { frame, row, ch, field, digit: 0 }, a.select);
    }
    case 'goto': return moveTo(s, { ...s.cursor, ...('frame' in a && a.frame !== undefined ? { frame: a.frame } : {}), ...(a.row !== undefined ? { row: a.row } : {}), ...(a.ch !== undefined ? { ch: a.ch } : {}), ...(a.field !== undefined ? { field: a.field } : {}), digit: 0 }, a.select);
    case 'home': return moveTo(s, { ...s.cursor, row: 0, digit: 0 });
    case 'end': return moveTo(s, { ...s.cursor, row: frameRows(song(s), s.cursor.frame) - 1, digit: 0 });
    case 'select': return { ...s, sel: a.sel ? normBlock(a.sel) : null, anchor: null };
    case 'selectAll': {
      const f = s.cursor.frame, all: Block = { frame: f, ch0: 0, ch1: channels(s) - 1, row0: 0, row1: frameRows(song(s), f) - 1 };
      const column: Block = { ...all, ch0: s.cursor.ch, ch1: s.cursor.ch };
      const same = (x: Block | null, y: Block) => !!x && x.ch0 === y.ch0 && x.ch1 === y.ch1 && x.row0 === y.row0 && x.row1 === y.row1 && x.frame === y.frame;
      return { ...s, anchor: null, sel: same(s.sel, column) ? all : column };
    }
    case 'note': {
      if (!s.edit) return s;
      const at = here(s);
      const next = commit(s, (sg) => {
        let out = setNote(sg, at, a.note, typeof a.note === 'number' ? s.inst : undefined);
        if (a.vol !== undefined && typeof a.note === 'number') out = setCell(out, at, (c) => ({ ...c, vol: clamp(Math.round(a.vol!), 0, 64) }));
        return out;
      });
      return { ...next, cursor: advance(next), sel: null, anchor: null };
    }
    case 'digit': {
      if (!s.edit) return s;
      const field = FIELDS[s.cursor.field]!;
      if (field === 'note') return s;
      const at = here(s);
      const before = cellAt(song(s), at.frame, at.ch, at.row);
      const after = typeDigit(before, field, s.cursor.digit, a.d);
      if (after === before) return s;
      const next = commit(s, (sg) => setCell(sg, at, () => after));
      const last = s.cursor.digit + 1 >= DIGITS[field];
      return { ...next, cursor: last ? advance(next) : { ...next.cursor, digit: s.cursor.digit + 1 } };
    }
    case 'clear': {
      if (!s.edit) return s;
      if (s.sel) return { ...commit(s, (sg) => clearBlock(sg, s.sel!)) };
      const at = here(s);
      const field = FIELDS[s.cursor.field]!;
      const next = commit(s, (sg) => setCell(sg, at, (c) => {
        if (field === 'note') return { ...c, note: null, inst: null };
        if (field === 'inst') return { ...c, inst: null };
        if (field === 'vol') return { ...c, vol: null };
        const fx = c.fx.slice();
        fx.splice(field === 'fx1' ? 0 : 1, 1);
        return { ...c, fx };
      }));
      return { ...next, cursor: advance(next) };
    }
    case 'deleteRow': return s.edit ? eachChannel(s, (sg, ch) => deleteRow(sg, { frame: s.cursor.frame, ch, row: s.cursor.row })) : s;
    case 'insertRow': return s.edit ? eachChannel(s, (sg, ch) => insertRow(sg, { frame: s.cursor.frame, ch, row: s.cursor.row })) : s;
    case 'copy': return { ...s, clip: copyBlock(song(s), target(s)) };
    case 'cut': {
      if (!s.edit) return { ...s, clip: copyBlock(song(s), target(s)) };
      const clip = copyBlock(song(s), target(s));
      return { ...commit(s, (sg) => clearBlock(sg, target(s))), clip };
    }
    case 'paste': {
      if (!s.edit || !s.clip) return s;
      const at = s.sel ? { frame: s.sel.frame, ch: s.sel.ch0, row: s.sel.row0 } : here(s);
      return commit(s, (sg) => pasteBlock(sg, at, s.clip!, a.mix ? 'mix' : 'replace'));
    }
    case 'transpose': return s.edit ? commit(s, (sg) => transposeBlock(sg, target(s), a.semis)) : s;
    case 'interpolate': {
      if (!s.edit || !s.sel) return s;
      const field = FIELDS[s.cursor.field]!;
      if (field === 'vol' || field === 'inst' || field === 'note') return commit(s, (sg) => interpolate(sg, s.sel!, 'vol'));
      const top = cellAt(song(s), s.sel.frame, s.cursor.ch, s.sel.row0).fx[field === 'fx1' ? 0 : 1];
      return top ? commit(s, (sg) => interpolate(sg, s.sel!, top.cmd)) : s;
    }
    case 'undo': { const hist = undo(s.hist); return hist === s.hist ? s : { ...s, hist, cursor: fit({ ...s, hist }, s.cursor), sel: null, anchor: null }; }
    case 'redo': { const hist = redo(s.hist); return hist === s.hist ? s : { ...s, hist, cursor: fit({ ...s, hist }, s.cursor), sel: null, anchor: null }; }
    case 'edit': return { ...s, edit: a.on ?? !s.edit, cursor: { ...s.cursor, digit: 0 } };
    case 'octave': return { ...s, octave: clamp(a.to ?? s.octave + (a.by ?? 0), 0, 8) };
    case 'step': return { ...s, step: clamp(a.to ?? s.step + (a.by ?? 0), 0, 16) };
    case 'inst': return { ...s, inst: clamp(a.to ?? s.inst + (a.by ?? 0), 1, Math.max(1, song(s).instruments.length)) };
    case 'view': return { ...s, view: a.view };
    case 'follow': return { ...s, follow: a.on };
    case 'velocity': return { ...s, velocity: a.on };
    case 'song': return commit(s, a.edit);
    case 'load': return { ...initial(a.song), octave: s.octave, step: s.step, view: s.view, follow: s.follow, velocity: s.velocity, clip: s.clip };
  }
}

/** Row edits act on the selected channels (or the cursor's channel) as one undo step. */
function eachChannel(s: TrackerState, f: (sg: TrackerSong, ch: number) => TrackerSong): TrackerState {
  const b = target(s);
  return commit(s, (sg) => { let out = sg; for (let ch = b.ch0; ch <= b.ch1; ch++) out = f(out, ch); return out; });
}

/** The chip's channel names (for headers and labels). */
export const channelNames = (sg: TrackerSong): string[] => CHIPS[sg.chip].channels.map((c) => c.name);
