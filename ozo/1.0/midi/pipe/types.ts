/**
 * Durable MIDI pipe payload (architecture/midi.md).
 * Live timestamped events — SMF is an IO adapter only, not the model.
 */

/** Event kinds on the live MIDI pipe (note/CC first; clip/param for join). */
export type MidiKind =
  | { t: 'noteOn'; note: number; velocity: number }
  | { t: 'noteOff'; note: number; velocity: number }
  | { t: 'cc'; controller: number; value: number }
  | { t: 'pitchBend'; value: number }
  | { t: 'aftertouch'; value: number }
  | { t: 'clipTrigger'; clip: number; on: boolean }
  | { t: 'param'; id: number; value: number };

/** One timestamped MIDI event on the live pipe. */
export interface MidiEvent {
  /** Producer clock (performance.now() ms → ns-ish scale for lag math). */
  timestampNs: number;
  /** MIDI channel 0..15 (or extended route key). */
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

export function clipTrigger(
  channel: number,
  clip: number,
  on: boolean,
  originMs: number,
): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'clipTrigger', clip: clip & 0xffff, on },
    enqueuedAtNs: ns,
  };
}

export function param(channel: number, id: number, value: number, originMs: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'param', id: id & 0xffff, value },
    enqueuedAtNs: ns,
  };
}
