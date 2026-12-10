// pipip's keyboard, FastTracker 2 style on a Mac keyboard. keyCommands() turns one key press into what to do, with
// no side effects, so the whole map is tested. Note keys go by physical position (event.code), so they sit in the
// same place on any keyboard layout.
//
//   Z S X D C V G B H N J M , L . ; /     notes from the base octave (the bottom two rows of letters)
//   Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P     notes an octave up (the top rows)
//   A or Caps Lock                          key off
//   [ ]  or F1–F8                           base octave down / up (F1 = octave 1)
//   Option+[ ]                              step down / up (rows the cursor moves after each entry)
//   Space                                   stop if playing, else edit mode on / off
//   Return / Shift+Return / Option+Return   play song / pattern looped / from the cursor
//   Option+Shift+Return                     play the selection looped
//   0–9 A–F (and effect letters)            instrument, volume and effect digits in those fields
//   Backspace or Delete                     clear the field (or the selection)
//   Cmd+Backspace / Shift+Backspace         delete the row (rows below move up) / insert a row
//   arrows, Tab, Shift+Tab                  move; Tab jumps a channel
//   Page Up / Page Down, Home / End         16 rows, top / bottom
//   Option+Up / Option+Down                 previous / next frame in the order list
//   Option+Left / Option+Right              previous / next instrument
//   Shift+arrows, Cmd+A                     select (Cmd+A: the channel, again for the whole frame)
//   Cmd+C, Cmd+X, Cmd+V, Option+Cmd+V       copy, cut, paste, mix-paste
//   Cmd+Up / Cmd+Down (Shift: octave)       transpose the selection or the note under the cursor
//   Cmd+I                                   interpolate the selection (volume, or the effect in that column)
//   Cmd+Z, Shift+Cmd+Z                      undo, redo
//   1 / 2 / 3 with Cmd+Option               grid, map, arrangement view
import type { Action, Field, View } from './state';

export interface KeyLike { key: string; code: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }

export type Transport = 'song' | 'pattern' | 'cursor' | 'selection' | 'stop';
export type Command = { kind: 'act'; action: Action } | { kind: 'transport'; mode: Transport } | { kind: 'preview'; note: number };

const LOWER: Record<string, number> = {
  KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
  Comma: 12, KeyL: 13, Period: 14, Semicolon: 15, Slash: 16,
};
const UPPER: Record<string, number> = {
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21,
  Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};

/** The MIDI note a key plays at a base octave (C-4 is 60 at octave 4), or null. */
export function noteForCode(code: string, octave: number): number | null {
  const off = LOWER[code] ?? UPPER[code];
  if (off === undefined) return null;
  const n = (octave + 1) * 12 + off;
  return n >= 12 && n <= 119 ? n : null;
}

const act = (action: Action): Command => ({ kind: 'act', action });

export interface KeyContext { field: Field; edit: boolean; playing: boolean; octave: number; hasSel: boolean }

/** What a key press means here, or [] when pipip leaves it alone. */
export function keyCommands(e: KeyLike, c: KeyContext): Command[] {
  const cmd = e.metaKey || e.ctrlKey, alt = e.altKey, shift = e.shiftKey;
  const k = e.key;

  // views
  if (cmd && alt && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) return [act({ t: 'view', view: (['grid', 'map', 'arrange'] as View[])[Number(e.code.slice(5)) - 1]! })];
  // undo and clipboard
  if (cmd && e.code === 'KeyZ') return [act({ t: shift ? 'redo' : 'undo' })];
  if (cmd && e.code === 'KeyC') return [act({ t: 'copy' })];
  if (cmd && e.code === 'KeyX') return [act({ t: 'cut' })];
  if (cmd && e.code === 'KeyV') return [act({ t: 'paste', mix: alt })];
  if (cmd && e.code === 'KeyA') return [act({ t: 'selectAll' })];
  if (cmd && e.code === 'KeyI') return [act({ t: 'interpolate' })];
  if (cmd && (k === 'ArrowUp' || k === 'ArrowDown')) return [act({ t: 'transpose', semis: (k === 'ArrowUp' ? 1 : -1) * (shift ? 12 : 1) })];
  if (cmd && k === 'Backspace') return [act({ t: 'deleteRow' })];
  if (cmd) return [];

  // transport and modes
  if (k === 'Enter') {
    if (alt && shift) return [{ kind: 'transport', mode: c.hasSel ? 'selection' : 'pattern' }];
    if (alt) return [{ kind: 'transport', mode: 'cursor' }];
    if (shift) return [{ kind: 'transport', mode: 'pattern' }];
    return [{ kind: 'transport', mode: 'song' }];
  }
  if (k === ' ' || e.code === 'Space') return c.playing ? [{ kind: 'transport', mode: 'stop' }] : [act({ t: 'edit' })];
  if (k === 'Escape') return c.playing ? [{ kind: 'transport', mode: 'stop' }] : [act({ t: 'select', sel: null })];
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
    const by = e.code === 'BracketLeft' ? -1 : 1;
    return [act(alt ? { t: 'step', by } : { t: 'octave', by })];
  }
  const fn = /^F([1-8])$/.exec(k);
  if (fn) return [act({ t: 'octave', to: Number(fn[1]) })];

  // movement
  if (alt && (k === 'ArrowUp' || k === 'ArrowDown')) return [act({ t: 'move', frames: k === 'ArrowUp' ? -1 : 1 })];
  if (alt && (k === 'ArrowLeft' || k === 'ArrowRight')) return [act({ t: 'inst', by: k === 'ArrowLeft' ? -1 : 1 })];
  if (k === 'ArrowUp' || k === 'ArrowDown') return [act({ t: 'move', rows: k === 'ArrowUp' ? -1 : 1, select: shift })];
  if (k === 'ArrowLeft' || k === 'ArrowRight') return [act(shift ? { t: 'move', chans: k === 'ArrowLeft' ? -1 : 1, select: true } : { t: 'move', fields: k === 'ArrowLeft' ? -1 : 1 })];
  if (k === 'Tab') return [act({ t: 'move', chans: shift ? -1 : 1 })];
  if (k === 'PageUp' || k === 'PageDown') return [act({ t: 'move', rows: k === 'PageUp' ? -16 : 16, select: shift })];
  if (k === 'Home') return [act({ t: 'home' })];
  if (k === 'End') return [act({ t: 'end' })];

  // editing
  if (k === 'Backspace' || k === 'Delete') return [act(shift ? { t: 'insertRow' } : { t: 'clear' })];
  if (alt) return [];
  if (c.field === 'note') {
    if (e.code === 'KeyA' || k === 'CapsLock') return [act({ t: 'note', note: 'off' })];
    const n = noteForCode(e.code, c.octave);
    if (n === null) return [];
    return c.edit ? [act({ t: 'note', note: n }), { kind: 'preview', note: n }] : [{ kind: 'preview', note: n }];
  }
  if (k.length === 1 && /[0-9A-Za-z]/.test(k)) return c.edit ? [act({ t: 'digit', d: k })] : [];
  return [];
}

/** Help lines for the page, from the same map. */
export const KEY_HELP: readonly [string, string][] = [
  ['Z S X D C V … / Q 2 W 3 E …', 'notes, base octave / an octave up'],
  ['A or Caps Lock', 'key off'],
  ['[ ]  or  F1–F8', 'octave'],
  ['Option + [ ]', 'step'],
  ['Space', 'edit mode (stops if playing)'],
  ['Return · Shift+Return · Option+Return', 'play song · pattern · from cursor'],
  ['Option+Shift+Return', 'play the selection looped'],
  ['Backspace · Shift+Backspace · Cmd+Backspace', 'clear · insert row · delete row'],
  ['Shift+arrows · Cmd+A', 'select'],
  ['Cmd+C X V · Option+Cmd+V', 'copy cut paste · mix-paste'],
  ['Cmd+↑ ↓ (Shift: octave) · Cmd+I', 'transpose · interpolate'],
  ['Cmd+Z · Shift+Cmd+Z', 'undo · redo'],
  ['Option+↑ ↓ · Option+← →', 'frame · instrument'],
  ['Cmd+Option+1 2 3', 'grid · map · arrangement'],
];
