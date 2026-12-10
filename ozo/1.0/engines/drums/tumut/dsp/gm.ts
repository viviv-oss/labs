// Which pad a note plays: the General MIDI drum map for MIDI in, and two rows of the computer keyboard.
import type { VoiceId } from './processor.js';

/** GM drum notes (channel 10 convention; any channel is accepted) to our voices. Nearby sounds share a voice. */
export const GM_NOTES: Readonly<Record<number, VoiceId>> = {
  35: 'kick', 36: 'kick',
  37: 'rim', 38: 'snare', 40: 'snare', 39: 'clap',
  42: 'chh', 44: 'chh', 46: 'ohh',
  41: 'tomL', 43: 'tomL', 45: 'tomM', 47: 'tomM', 48: 'tomH', 50: 'tomH',
  49: 'crash', 52: 'crash', 55: 'crash', 57: 'crash',
  51: 'ride', 53: 'ride', 59: 'ride',
  56: 'cow',
  54: 'tex', 69: 'tex', 70: 'tex',
};

/** Each voice's own GM note (what the machine would send out, and what tests play). */
export const VOICE_NOTE: Readonly<Record<VoiceId, number>> = {
  kick: 36, snare: 38, clap: 39, rim: 37, chh: 42, ohh: 46, tomL: 41, tomM: 45, tomH: 48, cow: 56, crash: 49, ride: 51, tex: 70,
};

/** Computer keys: the bottom row is the drums, the middle row the metals and texture. */
export const QWERTY: Readonly<Record<string, VoiceId>> = {
  z: 'kick', x: 'snare', c: 'clap', v: 'rim', b: 'tomL', n: 'tomM', m: 'tomH',
  a: 'chh', s: 'ohh', d: 'cow', f: 'crash', g: 'ride', h: 'tex',
};

export const KEY_FOR: Readonly<Record<VoiceId, string>> = Object.fromEntries(Object.entries(QWERTY).map(([k, v]) => [v, k])) as Record<VoiceId, string>;

export const gmVoice = (note: number): VoiceId | null => GM_NOTES[note] ?? null;
