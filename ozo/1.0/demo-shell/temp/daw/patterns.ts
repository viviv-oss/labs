/**
 * TEMP — multi-track MIDI clips for the demo DAW sequencer.
 * Events inject into MidiPipe (not engine.noteOn directly).
 */

import { VOICE_NOTE } from '../midi-pipe/gm';

export interface ClipNote {
  /** Step index (0-based) within the clip. */
  step: number;
  note: number;
  velocity: number;
  /** Length in steps (note-off after). */
  length: number;
}

export interface DawClip {
  id: string;
  name: string;
  /** Steps per bar (16 = 16ths). */
  steps: number;
  notes: readonly ClipNote[];
}

const kick = VOICE_NOTE.kick;
const snare = VOICE_NOTE.snare;
const ch = VOICE_NOTE.chh;
const oh = VOICE_NOTE.ohh;

export const CLIPS: readonly DawClip[] = [
  {
    id: 'kit-groove',
    name: 'Kit groove',
    steps: 16,
    notes: [
      { step: 0, note: kick, velocity: 110, length: 1 },
      { step: 4, note: snare, velocity: 100, length: 1 },
      { step: 8, note: kick, velocity: 105, length: 1 },
      { step: 10, note: kick, velocity: 80, length: 1 },
      { step: 12, note: snare, velocity: 108, length: 1 },
      { step: 0, note: ch, velocity: 70, length: 1 },
      { step: 2, note: ch, velocity: 55, length: 1 },
      { step: 4, note: ch, velocity: 70, length: 1 },
      { step: 6, note: ch, velocity: 55, length: 1 },
      { step: 8, note: ch, velocity: 70, length: 1 },
      { step: 10, note: ch, velocity: 55, length: 1 },
      { step: 12, note: oh, velocity: 75, length: 1 },
      { step: 14, note: ch, velocity: 55, length: 1 },
    ],
  },
  {
    id: 'bass-acid',
    name: 'Acid line',
    steps: 16,
    notes: [
      { step: 0, note: 36, velocity: 100, length: 1 },
      { step: 3, note: 36, velocity: 70, length: 1 },
      { step: 4, note: 39, velocity: 95, length: 1 },
      { step: 6, note: 36, velocity: 80, length: 1 },
      { step: 8, note: 41, velocity: 100, length: 2 },
      { step: 11, note: 39, velocity: 75, length: 1 },
      { step: 12, note: 36, velocity: 90, length: 1 },
      { step: 14, note: 43, velocity: 85, length: 1 },
    ],
  },
  {
    id: 'pad-pulse',
    name: 'Pad pulse',
    steps: 16,
    notes: [
      { step: 0, note: 60, velocity: 70, length: 8 },
      { step: 8, note: 67, velocity: 65, length: 8 },
    ],
  },
  {
    id: 'glass-hits',
    name: 'Glass hits',
    steps: 16,
    notes: [
      { step: 2, note: 72, velocity: 80, length: 2 },
      { step: 6, note: 76, velocity: 70, length: 2 },
      { step: 10, note: 79, velocity: 75, length: 2 },
      { step: 14, note: 72, velocity: 65, length: 2 },
    ],
  },
  {
    id: 'choir-swell',
    name: 'Choir swell',
    steps: 16,
    notes: [
      { step: 0, note: 57, velocity: 60, length: 16 },
    ],
  },
] as const;

export function clipById(id: string): DawClip | undefined {
  return CLIPS.find((c) => c.id === id);
}
