// The tracker's song model: what the pipip tracker edits, saves and loads. Famitracker-shaped: every channel has its
// own patterns, and each line of the order list (a "frame") names one pattern per channel, so a bass line can repeat
// under a changing lead without copying it. Cells are parsed objects in memory and the same short text as format.ts
// on disk ("C#4 1 30 037"), so a saved song is readable and diffs line by line.
//
// The engine plays `Song` (format.ts); toEngine() flattens a TrackerSong into one, losslessly, and fromEngine() lifts
// any existing song (the bundled tunes) into the model.
import { CHIPS } from './chips';
import { type Cell, type ChipId, type Fx, type Instrument, type Song, type SongSample, noteName, parseCell } from './format';

/** Bump when the saved shape changes; load() upgrades older versions and refuses newer ones. */
export const SCHEMA = 1;

export interface TrackerSong {
  schema: typeof SCHEMA;
  name: string;
  chip: ChipId;
  tempo: number;
  speed: number;
  /** Ticks per row cycling row by row, in place of speed (Famitracker's groove). */
  groove?: number[];
  /** Rows in a new pattern. */
  rows: number;
  key?: string;
  about?: string;
  instruments: Instrument[];
  /** One entry per chip channel: that channel's patterns by id ("00", "01" …). */
  channels: { patterns: Record<string, Cell[]> }[];
  /** Frames: each names one pattern id per channel. */
  order: string[][];
  /** Frame the song loops back to. */
  loop: number;
  samples?: SongSample[];
}

/** On disk: cells as text. */
export interface SavedSong extends Omit<TrackerSong, 'channels'> {
  channels: { patterns: Record<string, string[]> }[];
}

export const emptyCell = (): Cell => ({ note: null, inst: null, vol: null, fx: [] });
export const emptyPattern = (rows: number): Cell[] => Array.from({ length: rows }, emptyCell);
export const isEmpty = (c: Cell): boolean => c.note === null && c.inst === null && c.vol === null && !c.fx.length;
export const hex = (n: number, w = 2): string => n.toString(16).toUpperCase().padStart(w, '0');
/** Pattern ids are two hex digits, in the order they were made. */
export const patternId = (n: number): string => hex(n);

/** A cell as tracker text: note, instrument, volume, effects. */
export function cellText(c: Cell): string {
  const note = c.note === null ? '---' : c.note === 'off' ? '===' : noteName(Math.max(12, Math.min(119, c.note)));
  const inst = c.inst === null ? '.' : c.inst.toString(16).toUpperCase();
  const vol = c.vol === null ? '..' : hex(Math.min(64, c.vol));
  const fx = c.fx.length ? c.fx.map((f) => `${f.cmd}${hex(f.xy)}`).join(' ') : '...';
  return `${note} ${inst} ${vol} ${fx}`;
}

export const fx = (cmd: string, xy: number): Fx => ({ cmd, x: (xy >> 4) & 15, y: xy & 15, xy: xy & 255 });

/** A new, empty song for a chip: one frame of empty patterns and a square-ish instrument per channel's first wave. */
export function newSong(chip: ChipId, name = 'Untitled', rows = 64): TrackerSong {
  const c = CHIPS[chip];
  if (!c) throw new Error(`unknown chip ${chip}`);
  const waves = [...new Set(c.channels.map((ch) => ch.waves[0]!))];
  return {
    schema: SCHEMA, name, chip, tempo: 150, speed: 6, rows,
    instruments: waves.map((wave) => ({ name: wave, wave, ...(wave === 'wave' ? { table: Array.from({ length: 32 }, (_, i) => (i < 16 ? i : 31 - i)) } : {}), ...(wave === 'sample' ? { sample: 'organ' } : {}) })),
    channels: c.channels.map(() => ({ patterns: { '00': emptyPattern(rows) } })),
    order: [c.channels.map(() => '00')],
    loop: 0,
  };
}

/** The pattern id that means "nothing here" (a rest in the arrangement): the channel is silent for that frame. */
export const REST = '';

/** Rows in a frame: its longest pattern (the song's pattern length when every channel rests). */
export function frameRows(s: TrackerSong, frame: number): number {
  const n = Math.max(0, ...(s.order[frame] ?? []).map((id, ch) => (id === REST ? 0 : s.channels[ch]?.patterns[id]?.length ?? 0)));
  return n || s.rows;
}

/** The cell at a frame, channel and row (an empty one past a pattern's end). */
export function cellAt(s: TrackerSong, frame: number, ch: number, row: number): Cell {
  const id = s.order[frame]?.[ch];
  return (id !== undefined && s.channels[ch]?.patterns[id]?.[row]) || emptyCell();
}

/** Flatten to the engine's Song: frame f becomes pattern "F<f>" with the channels' cells joined by "|". */
export function toEngine(s: TrackerSong): Song {
  const n = CHIPS[s.chip].channels.length;
  const patterns: Record<string, string[]> = {};
  const order = s.order.map((frame, f) => {
    const id = `F${hex(f)}`;
    patterns[id] = Array.from({ length: frameRows(s, f) }, (_, r) =>
      Array.from({ length: n }, (_, ch) => cellText(cellAt(s, f, ch, r))).join('|'));
    return id;
  });
  return {
    name: s.name, chip: s.chip, tempo: s.tempo, speed: s.speed, ...(s.groove?.length ? { groove: [...s.groove] } : {}),
    ...(s.key ? { key: s.key } : {}), ...(s.about ? { about: s.about } : {}),
    instruments: s.instruments, patterns, order, loop: s.loop, ...(s.samples?.length ? { samples: s.samples } : {}),
  };
}

/** Lift an engine Song (a bundled tune) into the model: pattern P becomes pattern P in every channel. */
export function fromEngine(song: Song): TrackerSong {
  const n = CHIPS[song.chip].channels.length;
  const channels = Array.from({ length: n }, () => ({ patterns: {} as Record<string, Cell[]> }));
  for (const [id, rows] of Object.entries(song.patterns)) {
    const cells = rows.map((r) => r.split('|'));
    channels.forEach((c, ch) => { c.patterns[id] = cells.map((row) => parseCell(row[ch] ?? '')); });
  }
  const lens = Object.values(song.patterns).map((p) => p.length);
  return {
    schema: SCHEMA, name: song.name, chip: song.chip, tempo: song.tempo, speed: song.speed,
    ...(song.groove?.length ? { groove: [...song.groove] } : {}),
    rows: lens.length ? Math.max(...lens) : 64, ...(song.key ? { key: song.key } : {}), ...(song.about ? { about: song.about } : {}),
    instruments: song.instruments, channels, order: song.order.map((id) => Array.from({ length: n }, () => id)),
    loop: song.loop ?? 0, ...(song.samples?.length ? { samples: song.samples } : {}),
  };
}

/** Save: JSON text with cells as tracker text. */
export function save(s: TrackerSong): string {
  const out: SavedSong = { ...s, channels: s.channels.map((c) => ({ patterns: Object.fromEntries(Object.entries(c.patterns).map(([id, rows]) => [id, rows.map(cellText)])) })) };
  return JSON.stringify(out, null, 1);
}

/** Problems with a loaded song's shape; empty when fine. */
export function check(s: TrackerSong): string[] {
  const out: string[] = [];
  const chip = CHIPS[s.chip];
  if (!chip) return [`unknown chip "${s.chip}"`];
  if (s.channels.length !== chip.channels.length) out.push(`${chip.name} has ${chip.channels.length} channels, the song ${s.channels.length}`);
  if (!s.order.length) out.push('the order list is empty');
  s.order.forEach((frame, f) => frame.forEach((id, ch) => { if (id !== REST && !s.channels[ch]?.patterns[id]) out.push(`frame ${f}: channel ${ch + 1} has no pattern ${id}`); }));
  if (s.loop < 0 || s.loop >= Math.max(1, s.order.length)) out.push(`loop ${s.loop} is outside the order list`);
  if (!(s.tempo >= 32 && s.tempo <= 255)) out.push(`tempo ${s.tempo} is outside 32..255`);
  if (!(s.speed >= 1 && s.speed < 32)) out.push(`speed ${s.speed} is outside 1..31`);
  if (s.groove?.some((g) => !(g >= 1 && g < 32))) out.push('groove steps are 1..31 ticks');
  return out;
}

/**
 * Load a saved song. Accepts the current schema, or an engine Song (no schema: a bundled tune), which is lifted.
 * Throws on a newer schema or a song that does not hold together.
 */
export function load(text: string): TrackerSong {
  const raw = JSON.parse(text) as Partial<SavedSong> & Partial<Song>;
  let s: TrackerSong;
  if (raw.schema === undefined) s = fromEngine(raw as Song);
  else if (raw.schema > SCHEMA) throw new Error(`song schema ${raw.schema} is newer than this tracker (${SCHEMA})`);
  else {
    const saved = raw as SavedSong;
    s = { ...saved, schema: SCHEMA, channels: saved.channels.map((c) => ({ patterns: Object.fromEntries(Object.entries(c.patterns).map(([id, rows]) => [id, rows.map(parseCell)])) })) };
  }
  const problems = check(s);
  if (problems.length) throw new Error(problems.join('; '));
  return s;
}
