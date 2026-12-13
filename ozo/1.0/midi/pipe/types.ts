/**
 * Durable MIDI pipe payload (architecture/midi.md).
 * Live timestamped events — SMF is an IO adapter only, not the model.
 */

/** Event kinds on the live MIDI pipe (note/CC first; clip/param for join). */
export type MidiKind =
  | { t: 'noteOn'; note: number; velocity: number }
  | { t: 'noteOff'; note: number; velocity: number }
  | { t: 'cc'; controller: number; value: number }
  /** 14-bit wheel position, 0..16383; 8192 is centre. */
  | { t: 'pitchBend'; value: number }
  /** Pressure 0..127. `note` is set for per-key pressure, absent for the whole channel. */
  | { t: 'aftertouch'; value: number; note?: number }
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

/** `value` is the 14-bit wheel position, 0..16383 (8192 = centre). */
export function pitchBend(channel: number, value: number, originMs: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'pitchBend', value: value & 0x3fff },
    enqueuedAtNs: ns,
  };
}

/** Leave `note` out for channel pressure. */
export function aftertouch(channel: number, value: number, originMs: number, note?: number): MidiEvent {
  const ns = nowNs(originMs);
  return {
    timestampNs: ns,
    channel,
    kind: { t: 'aftertouch', value: value & 0x7f, ...(note == null ? {} : { note: note & 0x7f }) },
    enqueuedAtNs: ns,
  };
}

/**
 * Parse one wire message into pipe kinds. Null for kinds the pipe does not carry.
 * A note on with velocity 0 is a note off.
 */
export function parseMidiMessage(data: ArrayLike<number>): { channel: number; kind: MidiKind } | null {
  if (data.length < 2) return null;
  const status = data[0]!;
  const channel = status & 0x0f;
  const a = data[1]! & 0x7f;
  const b = data.length > 2 ? data[2]! & 0x7f : 0;
  switch (status & 0xf0) {
    case 0x80:
      return { channel, kind: { t: 'noteOff', note: a, velocity: b } };
    case 0x90:
      return { channel, kind: { t: b > 0 ? 'noteOn' : 'noteOff', note: a, velocity: b } };
    case 0xa0:
      return { channel, kind: { t: 'aftertouch', value: b, note: a } };
    case 0xb0:
      return { channel, kind: { t: 'cc', controller: a, value: b } };
    case 0xd0:
      return { channel, kind: { t: 'aftertouch', value: a } };
    case 0xe0:
      return { channel, kind: { t: 'pitchBend', value: a | (b << 7) } };
    default:
      return null;
  }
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
