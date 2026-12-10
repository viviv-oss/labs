/**
 * TEMP — mirror of labs harness MIDI pipe payload (architecture/midi.md).
 * Live timestamped events; SMF is not the model. Demo-shell only.
 */

/** Event kinds on the live MIDI pipe (note/CC first; richer kinds reserved). */
export type MidiKind =
  | { t: 'noteOn'; note: number; velocity: number }
  | { t: 'noteOff'; note: number; velocity: number }
  | { t: 'cc'; controller: number; value: number }
  | { t: 'pitchBend'; value: number }
  | { t: 'aftertouch'; value: number };

/** One timestamped MIDI event on the live pipe. */
export interface MidiEvent {
  /** Producer clock (performance.now() ms → ns-ish scale for lag math). */
  timestampNs: number;
  /** MIDI channel 0..15 (or extended route key in demos). */
  channel: number;
  kind: MidiKind;
  /** When the producer enqueued (same clock as timestampNs). */
  enqueuedAtNs: number;
}

export function nowNs(originMs: number): number {
  return Math.round((performance.now() - originMs) * 1e6);
}

export function noteOn(channel: number, note: number, velocity: number, originMs: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'noteOn', note: note & 0x7f, velocity: velocity & 0x7f },
    enqueuedAtNs: ns,
  };
}

export function noteOff(channel: number, note: number, originMs: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'noteOff', note: note & 0x7f, velocity: 0 },
    enqueuedAtNs: ns,
  };
}

export function cc(channel: number, controller: number, value: number, originMs: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'cc', controller: controller & 0x7f, value: value & 0x7f },
    enqueuedAtNs: ns,
  };
}
