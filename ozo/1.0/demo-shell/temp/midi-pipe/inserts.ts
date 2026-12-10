/**
 * TEMP — MIDI inserts on the pipe (architecture/midi.md).
 * Insertable anywhere on a MIDI-capable chain before the instrument source.
 * Demo-shell only.
 */
import type { MidiEvent } from './types';

/** A MIDI insert may rewrite, fan-out, or drop an event (null = consume). */
export type MidiInsert = (ev: MidiEvent) => MidiEvent | readonly MidiEvent[] | null;

/** Run inserts in order; flatten fan-out; skip dropped. */
export function runMidiInserts(ev: MidiEvent, inserts: readonly MidiInsert[]): MidiEvent[] {
  let batch: MidiEvent[] = [ev];
  for (const insert of inserts) {
    const next: MidiEvent[] = [];
    for (const cur of batch) {
      const out = insert(cur);
      if (out == null) continue;
      if (Array.isArray(out)) next.push(...out);
      else next.push(out as MidiEvent);
    }
    batch = next;
  }
  return batch;
}

/** Identity insert (placeholder slot on the chain). */
export const identityInsert: MidiInsert = (ev) => ev;
