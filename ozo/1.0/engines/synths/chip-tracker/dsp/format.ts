// The chip song format: a tracker module as plain JSON, so ozo, a numpy renderer and a web page can all play it.
//
// A song names a chip (see chips.ts), a tempo and speed (classic tracker timing: one tick lasts 2.5 / tempo seconds,
// a row lasts `speed` ticks, four rows make a beat), instruments, patterns and an order list. A pattern is a list of
// rows; a row is one cell per channel joined by "|"; a cell is
//
//   note  inst  vol  fx [fx]       e.g.  "C#4 1 30 037"   or  "--- . .. 401"   or  "=== . .. ..."
//
//   note  C-4, C#4 … ("---" nothing new, "===" key off: the instrument's envelope releases)
//   inst  hex instrument number, 1-based ("." keeps the channel's instrument)
//   vol   hex 00..40 channel volume ("..": unchanged; a new note resets it to 40)
//   fx    a letter or digit plus two hex digits; up to two per cell ("..." for none). See EFFECTS.
//
// The songs are original: written for this format, never converted from someone else's module. The format, keys and
// macros follow tracker conventions from FastTracker 2 and FamiTracker, and the chips recall the NES, Game Boy, C64 and
// Amiga sound chips.
import type { Adsr } from '../../engine/adsr';

export type Wave = 'pulse' | 'triangle' | 'tri' | 'saw' | 'noise' | 'wave' | 'sample';
/** Index order of waves on the wire (the tick plan carries the index). */
export const WAVES: readonly Wave[] = ['pulse', 'triangle', 'tri', 'saw', 'noise', 'wave', 'sample'];

export type ChipId = 'nes' | 'c64' | 'gb' | 'amiga';

export interface Instrument {
  name: string;
  wave: Wave;
  /** Pulse width 0..1 (snapped to the chip's duty steps where it has them). Default 0.5. */
  duty?: number;
  /** Pulse width modulation: a sine LFO on the width, from note-on. */
  pwm?: { rate: number; depth: number };
  /** Seconds. Default: instant attack, full sustain, short release. */
  env?: Adsr;
  /** 0..1, default 1. */
  volume?: number;
  /** Noise: 'long' (15-bit LFSR, hiss) or 'short' (93-step loop, metallic). Default long. */
  noise?: 'long' | 'short';
  /** 'wave': 32 steps of 0..15 (a 4-bit wavetable). */
  table?: number[];
  /** 'sample': the name of one of the built-in samples (samples.ts). */
  sample?: string;
  /** Pitch sweep in semitones per tick from note-on (negative falls), for drums and zaps; runs `sweepTicks` ticks. */
  sweep?: number;
  sweepTicks?: number;
  /** C64: ring modulation and hard sync from the previous voice (voice 1 from voice 3). */
  ring?: boolean;
  sync?: boolean;
  /** C64: the low-pass filter, cutoff in Hz and resonance 0..1. */
  filter?: { cutoff: number; res: number };
  /** Famitracker-style sequences stepped once per tick from note-on (see Macro). */
  macros?: Macros;
}

/**
 * A per-tick sequence. `loop`: the step it jumps back to after the last (none: holds the last value). `release`: the
 * step a key off jumps to (steps before it, and their loop, play while the key is held). Values by kind:
 *   volume  0..15, scales the level (15 = full)
 *   arp     semitones added to the note (absolute: each step from the note itself)
 *   pitch   1/16 semitone per tick, accumulated (relative: the bend keeps going)
 *   duty    pulse width in Pxx units, xx/256 (32 = 12.5%, 64 = 25%, 128 = 50%, 192 = 75%)
 */
export interface Macro { values: number[]; loop?: number; release?: number }
export interface Macros { volume?: Macro; arp?: Macro; pitch?: Macro; duty?: Macro }

/** A sample a song brings with it (an imported module's, or one drawn for the song), beside the built-in ones. */
export interface SongSample {
  name: string;
  kind: 'cycle' | 'oneshot';
  /** One-shots: the rate that plays them at their own pitch for C-4. */
  rate: number;
  /** -1..1. */
  data: number[];
}

export interface Song {
  name: string;
  chip: ChipId;
  /** Tracker tempo: a tick is 2.5 / tempo seconds. 125 with speed 6 is 125 BPM. */
  tempo: number;
  /** Ticks per row. */
  speed: number;
  key?: string;
  about?: string;
  instruments: Instrument[];
  patterns: Record<string, string[]>;
  order: string[];
  /** Order index the song loops back to. Default 0. */
  loop?: number;
  /** Groove: ticks per row, cycling row by row (e.g. [6, 5] swings), in place of `speed`. An Fxx speed ends it. */
  groove?: number[];
  /** Samples the song brings (named in instruments' `sample`), after the built-in ones. */
  samples?: SongSample[];
}

export interface Fx { cmd: string; x: number; y: number; xy: number }

export interface Cell {
  /** MIDI note, 'off' for key off, or null. */
  note: number | 'off' | null;
  /** 1-based instrument, or null. */
  inst: number | null;
  /** 0..64, or null. */
  vol: number | null;
  fx: Fx[];
}

/**
 * The effects, chosen to read like a classic tracker's. Pitch units are 1/16 semitone.
 *   0xy  arpeggio: each tick steps root, +x, +y semitones (the fast chord)
 *   1xx  slide up xx/16 semitone per tick        2xx  slide down
 *   3xx  slide to the cell's note at xx/16 semitone per tick (the note does not retrigger)
 *   4xy  vibrato: speed x/64 cycle per tick, depth y/16 semitone (0 reuses the last)
 *   Axy  volume slide: up x or down y per tick (of 64)
 *   Cxx  set volume 00..40
 *   Pxx  pulse width xx/256 (20 = 12.5%, 40 = 25%, 80 = 50%, C0 = 75%)
 *   Wxy  width sweep: up x or down y /256 per tick, bouncing off the ends (manual PWM)
 *   Q0x  retrigger the note every x ticks
 *   Fxx  speed (ticks per row) when xx < 20, else tempo
 *   Zxx  C64 filter cutoff: 60 Hz × 2^(xx/32)
 */
export const EFFECTS = '01234ACPWQFZ';

const PITCH = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as const;

export function parseNote(s: string): number | 'off' | null {
  if (s === '---' || s === '...') return null;
  if (s === '===' || s === '^^^' || s === 'OFF') return 'off';
  const m = /^([A-G])([-#])(\d)$/.exec(s);
  if (!m) throw new Error(`bad note "${s}"`);
  return (Number(m[3]) + 1) * 12 + PITCH[m[1] as keyof typeof PITCH] + (m[2] === '#' ? 1 : 0);
}

export function noteName(n: number): string {
  const names = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
  return `${names[n % 12]}${Math.floor(n / 12) - 1}`;
}

export function parseCell(s: string): Cell {
  const t = s.trim().split(/\s+/).filter(Boolean);
  const cell: Cell = { note: null, inst: null, vol: null, fx: [] };
  if (!t.length) return cell;
  cell.note = parseNote(t[0]!);
  if (t[1] && !/^\.+$/.test(t[1])) cell.inst = parseInt(t[1], 16);
  if (t[2] && !/^\.+$/.test(t[2])) cell.vol = Math.min(64, parseInt(t[2], 16));
  for (const f of t.slice(3)) {
    if (/^\.+$/.test(f)) continue;
    const m = /^([0-9A-Z])([0-9A-F]{2})$/.exec(f.toUpperCase());
    if (!m || !EFFECTS.includes(m[1]!)) throw new Error(`bad effect "${f}"`);
    const xy = parseInt(m[2]!, 16);
    cell.fx.push({ cmd: m[1]!, x: xy >> 4, y: xy & 15, xy });
  }
  return cell;
}

export function parseRow(row: string, channels: number): Cell[] {
  const parts = row.split('|');
  return Array.from({ length: channels }, (_, i) => parseCell(parts[i] ?? ''));
}
