// Tracker edits as pure functions: each takes a song and returns a new one (patterns it did not touch are shared),
// so undo is just keeping the old song. History wraps that: push, undo, redo.
import { type Cell, type Fx } from './format';
import { REST, type TrackerSong, cellAt, emptyCell, emptyPattern, frameRows, fx as mkFx, patternId } from './song';

/** One cell: a frame (order line), a channel and a row. */
export interface At { frame: number; ch: number; row: number }
/** A rectangle of cells in one frame: channels ch0..ch1 and rows row0..row1, inclusive. */
export interface Block { frame: number; ch0: number; ch1: number; row0: number; row1: number }
/** Copied cells: one column of rows per channel. */
export type Clip = Cell[][];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Normalise a block so ch0 <= ch1 and row0 <= row1. */
export const normBlock = (b: Block): Block => ({
  frame: b.frame, ch0: Math.min(b.ch0, b.ch1), ch1: Math.max(b.ch0, b.ch1), row0: Math.min(b.row0, b.row1), row1: Math.max(b.row0, b.row1),
});

/** Replace one channel's pattern (the one the frame names) with `f(rows)`; every other pattern is shared. */
function withPattern(s: TrackerSong, frame: number, ch: number, f: (rows: Cell[]) => Cell[]): TrackerSong {
  let id = s.order[frame]?.[ch];
  const chan = s.channels[ch];
  if (id === undefined || !chan) return s;
  let order = s.order;
  if (id === REST) {
    // Writing into a rest makes a new, empty pattern there (the frame's length), so nothing else changes.
    const rows = emptyPattern(frameRows(s, frame));
    const next = f(rows);
    if (next === rows) return s;
    id = nextPatternId(s, ch);
    order = s.order.slice();
    order[frame] = order[frame]!.slice();
    order[frame]![ch] = id;
    const channels = s.channels.slice();
    channels[ch] = { patterns: { ...chan.patterns, [id]: next } };
    return { ...s, channels, order };
  }
  const rows = chan.patterns[id] ?? [];
  const next = f(rows);
  if (next === rows) return s;
  const channels = s.channels.slice();
  channels[ch] = { patterns: { ...chan.patterns, [id]: next } };
  return { ...s, channels };
}

/** The lowest free pattern id in a channel. */
export function nextPatternId(s: TrackerSong, ch: number): string {
  const used = new Set(Object.keys(s.channels[ch]?.patterns ?? {}));
  let n = 0;
  while (used.has(patternId(n))) n++;
  return patternId(n);
}

/** Change one cell. Rows past the pattern's end are added empty. */
export function setCell(s: TrackerSong, at: At, f: (c: Cell) => Cell): TrackerSong {
  return withPattern(s, at.frame, at.ch, (rows) => {
    if (at.row < 0) return rows;
    const out = rows.slice();
    while (out.length <= at.row) out.push(emptyCell());
    out[at.row] = f(out[at.row]!);
    return out;
  });
}

/** Note entry: a MIDI note, 'off' (key off) or null (clear). With `inst`, also sets the instrument (FT2-style). */
export const setNote = (s: TrackerSong, at: At, note: number | 'off' | null, inst?: number): TrackerSong =>
  setCell(s, at, (c) => ({ ...c, note: typeof note === 'number' ? clamp(note, 12, 119) : note, ...(inst !== undefined && typeof note === 'number' ? { inst } : {}), ...(note === null ? { inst: null } : {}) }));

export const setInstrument = (s: TrackerSong, at: At, inst: number | null): TrackerSong =>
  setCell(s, at, (c) => ({ ...c, inst: inst === null ? null : clamp(inst, 1, 255) }));

export const setVolume = (s: TrackerSong, at: At, vol: number | null): TrackerSong =>
  setCell(s, at, (c) => ({ ...c, vol: vol === null ? null : clamp(Math.round(vol), 0, 64) }));

/** Set (or clear, with null) the effect in slot 0 or 1 of a cell. Effects pack left: a lone effect is always slot 0. */
export const setEffect = (s: TrackerSong, at: At, slot: 0 | 1, effect: Fx | null): TrackerSong =>
  setCell(s, at, (c) => {
    const list: (Fx | null)[] = [c.fx[0] ?? null, c.fx[1] ?? null];
    list[slot] = effect;
    return { ...c, fx: list.filter((f): f is Fx => f !== null) };
  });

/** Insert an empty row at `at.row` in one channel's pattern; the rows below move down and the last falls off. */
export const insertRow = (s: TrackerSong, at: At): TrackerSong =>
  withPattern(s, at.frame, at.ch, (rows) => (at.row >= rows.length ? rows : [...rows.slice(0, at.row), emptyCell(), ...rows.slice(at.row, -1)]));

/** Delete the row at `at.row` in one channel's pattern; the rows below move up and an empty row fills the end. */
export const deleteRow = (s: TrackerSong, at: At): TrackerSong =>
  withPattern(s, at.frame, at.ch, (rows) => (at.row >= rows.length ? rows : [...rows.slice(0, at.row), ...rows.slice(at.row + 1), emptyCell()]));

/** Map every cell in a block. */
function mapBlock(s: TrackerSong, block: Block, f: (c: Cell, ch: number, row: number) => Cell): TrackerSong {
  const b = normBlock(block);
  let out = s;
  for (let ch = b.ch0; ch <= b.ch1; ch++) {
    out = withPattern(out, b.frame, ch, (rows) => {
      const next = rows.slice();
      let changed = false;
      for (let r = b.row0; r <= Math.min(b.row1, rows.length - 1); r++) {
        const c = f(rows[r]!, ch, r);
        if (c !== rows[r]) { next[r] = c; changed = true; }
      }
      return changed ? next : rows;
    });
  }
  return out;
}

/** Move every note in a block by `semis` (clamped to C-0..B-8); key offs and empty cells stay. */
export const transposeBlock = (s: TrackerSong, block: Block, semis: number): TrackerSong =>
  mapBlock(s, block, (c) => (typeof c.note === 'number' ? { ...c, note: clamp(c.note + semis, 12, 119) } : c));

/** Copy a block's cells. */
export function copyBlock(s: TrackerSong, block: Block): Clip {
  const b = normBlock(block);
  const clip: Clip = [];
  for (let ch = b.ch0; ch <= b.ch1; ch++) {
    const col: Cell[] = [];
    for (let r = b.row0; r <= b.row1; r++) col.push(structuredClone(cellAt(s, b.frame, ch, r)));
    clip.push(col);
  }
  return clip;
}

/** Clear a block (cut is copyBlock then clearBlock). */
export const clearBlock = (s: TrackerSong, block: Block): TrackerSong => mapBlock(s, block, () => emptyCell());

/**
 * Paste a clip with its top-left at `at`. 'replace' overwrites; 'mix' only fills empty fields (FT2's mix paste).
 * Channels and rows past the frame's end are dropped.
 */
export function pasteBlock(s: TrackerSong, at: At, clip: Clip, mode: 'replace' | 'mix' = 'replace'): TrackerSong {
  if (!clip.length) return s;
  const block: Block = { frame: at.frame, ch0: at.ch, ch1: Math.min(s.channels.length - 1, at.ch + clip.length - 1), row0: at.row, row1: at.row + clip[0]!.length - 1 };
  return mapBlock(s, block, (c, ch, r) => {
    const src = clip[ch - at.ch]?.[r - at.row];
    if (!src) return c;
    if (mode === 'replace') return structuredClone(src);
    return {
      note: c.note ?? src.note, inst: c.inst ?? src.inst, vol: c.vol ?? src.vol,
      fx: c.fx.length ? c.fx : structuredClone(src.fx),
    };
  });
}

/**
 * Interpolate a value down each channel of a block, from its first row's value to its last row's (both must be set):
 * 'vol' the volume column, or an effect letter ('C', 'P', 'Z' …) for that effect's parameter. Rows between are filled.
 */
export function interpolate(s: TrackerSong, block: Block, what: 'vol' | string): TrackerSong {
  const b = normBlock(block);
  if (b.row1 - b.row0 < 2) return s;
  const read = (c: Cell): number | null => (what === 'vol' ? c.vol : c.fx.find((f) => f.cmd === what)?.xy ?? null);
  let out = s;
  for (let ch = b.ch0; ch <= b.ch1; ch++) {
    const a = read(cellAt(s, b.frame, ch, b.row0)), z = read(cellAt(s, b.frame, ch, b.row1));
    if (a === null || z === null) continue;
    for (let r = b.row0 + 1; r < b.row1; r++) {
      const v = Math.round(a + ((z - a) * (r - b.row0)) / (b.row1 - b.row0));
      out = what === 'vol'
        ? setVolume(out, { frame: b.frame, ch, row: r }, v)
        : setCell(out, { frame: b.frame, ch, row: r }, (c) => {
          const i = c.fx.findIndex((f) => f.cmd === what);
          const f = mkFx(what, v);
          if (i >= 0) { const list = c.fx.slice(); list[i] = f; return { ...c, fx: list }; }
          return c.fx.length < 2 ? { ...c, fx: [...c.fx, f] } : c;
        });
    }
  }
  return out;
}

/** Undo history over immutable songs. `limit` caps the steps kept. */
export interface History<T> { past: T[]; present: T; future: T[] }

export const history = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Record an edit's result (no-op edits, which return the same object, are not recorded). */
export function push<T>(h: History<T>, next: T, limit = 500): History<T> {
  if (next === h.present) return h;
  const past = [...h.past, h.present];
  return { past: past.length > limit ? past.slice(past.length - limit) : past, present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  const prev = h.past[h.past.length - 1];
  return prev === undefined ? h : { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  const [next, ...rest] = h.future;
  return next === undefined ? h : { past: [...h.past, h.present], present: next, future: rest };
}

/** Apply an edit and record it: `apply(h, (s) => setNote(s, at, 60, 1))`. */
export const apply = <T>(h: History<T>, edit: (s: T) => T): History<T> => push(h, edit(h.present));
