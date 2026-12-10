// MIDI for a capture: a cheap in-memory log of the last few minutes of messages (raw bytes, each stamped on the
// audio's clock and the page clock), the slice that goes with a stretch of audio or the last take on its own, and a
// Standard MIDI File writer. Plain TypeScript, no DOM, no app imports.

export interface MidiStamp {
  /** Raw message bytes (note on/off, CC, pitch bend, aftertouch...). SysEx and clock are not kept. */
  data: Uint8Array;
  /** Seconds on the audio clock (the AudioContext's currentTime) when the engine was told; null with no context. */
  ctx: number | null;
  /** Page clock, ms (performance.now()). */
  perf: number;
}

/** Messages kept: channel voice messages only (0x80..0xEF). */
export const keepMessage = (d: ArrayLike<number>): boolean => (d[0] ?? 0) >= 0x80 && (d[0] ?? 0) < 0xf0;

export class MidiLog {
  private events: MidiStamp[] = [];
  enabled = true;
  /** Keep this many seconds (default five minutes). */
  constructor(public keepSeconds = 300, private maxEvents = 200_000) {}

  get size(): number { return this.events.length; }
  all(): readonly MidiStamp[] { return this.events; }

  push(data: ArrayLike<number>, ctx: number | null, perf: number): void {
    if (!this.enabled || !keepMessage(data)) return;
    this.events.push({ data: Uint8Array.from(data), ctx, perf });
    const cut = perf - this.keepSeconds * 1000;
    let drop = 0;
    while (drop < this.events.length && this.events[drop]!.perf < cut) drop++;
    if (this.events.length - drop > this.maxEvents) drop = this.events.length - this.maxEvents;
    if (drop) this.events.splice(0, drop);
  }

  /** A note from a computer key or the on-screen piano, as bytes (velocity 0..1). */
  note(on: boolean, note: number, velocity: number, ctx: number | null, perf: number, channel = 0): void {
    const v = Math.max(1, Math.min(127, Math.round(velocity * 127)));
    this.push(on ? [0x90 | channel, note & 0x7f, v] : [0x80 | channel, note & 0x7f, 0x40], ctx, perf);
  }

  clear(): void { this.events = []; }
}

export interface TimedMidi { t: number; data: Uint8Array }

const isOn = (d: Uint8Array) => (d[0]! & 0xf0) === 0x90 && d[2]! > 0;
const isOff = (d: Uint8Array) => (d[0]! & 0xf0) === 0x80 || ((d[0]! & 0xf0) === 0x90 && d[2] === 0);
const isPedal = (d: Uint8Array) => (d[0]! & 0xf0) === 0xb0 && d[1] === 64;

/**
 * Events between `from` and `to` (seconds on the chosen clock), moved so `from` is 0. Notes already held at `from`
 * start at 0 (with their velocity), a pedal already down goes down at 0, and anything still held at `to` is let go
 * at `to`, so the file stands on its own.
 */
export function sliceMidi(events: readonly MidiStamp[], from: number, to: number, clock: 'ctx' | 'perf' = 'ctx'): TimedMidi[] {
  const time = (e: MidiStamp) => (clock === 'ctx' ? e.ctx : e.perf / 1000);
  const held = new Map<string, Uint8Array>(); // channel:note -> its note-on
  const pedal = new Map<number, Uint8Array>();
  const out: TimedMidi[] = [];
  for (const e of events) {
    const t = time(e);
    if (t === null) continue;
    const d = e.data, key = `${d[0]! & 0x0f}:${d[1]}`;
    if (t < from) {
      if (isOn(d)) held.set(key, d); else if (isOff(d)) held.delete(key);
      if (isPedal(d)) { if (d[2]! >= 64) pedal.set(d[0]! & 0x0f, d); else pedal.delete(d[0]! & 0x0f); }
      continue;
    }
    if (t > to) break;
    if (!out.length) { for (const p of pedal.values()) out.push({ t: 0, data: p }); for (const h of held.values()) out.push({ t: 0, data: h }); }
    out.push({ t: t - from, data: d });
    if (isOn(d)) held.set(key, d); else if (isOff(d)) held.delete(key);
    if (isPedal(d)) { if (d[2]! >= 64) pedal.set(d[0]! & 0x0f, d); else pedal.delete(d[0]! & 0x0f); }
  }
  if (!out.length) return [];
  const end = to - from;
  for (const h of held.values()) out.push({ t: end, data: Uint8Array.of(0x80 | (h[0]! & 0x0f), h[1]!, 0x40) });
  for (const p of pedal.values()) out.push({ t: end, data: Uint8Array.of(p[0]!, 64, 0) });
  return out;
}

/** The last take on the page clock: back from the newest event to a gap of `gapSeconds` with nothing held.
 *  Returns [from, to] in seconds (perf clock) with `pad` either side, or null when the log is empty. */
export function lastTake(events: readonly MidiStamp[], gapSeconds = 10, pad = 0.05): [number, number] | null {
  if (!events.length) return null;
  const t = (e: MidiStamp) => e.perf / 1000;
  const to = t(events[events.length - 1]!);
  let from = to;
  const held = new Set<string>();
  // walk backwards: an off makes a note "held" going back in time, its on releases it
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!, d = e.data, key = `${d[0]! & 0x0f}:${d[1]}`;
    if (from - t(e) > gapSeconds && held.size === 0) break;
    from = t(e);
    if (isOff(d)) held.add(key); else if (isOn(d)) held.delete(key);
  }
  return [Math.max(0, from - pad), to + pad];
}

function varLen(n: number): number[] {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}

/**
 * A type-0 Standard MIDI File. Times in seconds map to ticks through `bpm` (default 120) at `ppq` ticks a beat
 * (default 960: about half a millisecond a tick at 120), so a DAW's grid lines up when the tempo is known.
 */
export function encodeMidi(events: readonly TimedMidi[], o: { bpm?: number; ppq?: number; name?: string } = {}): Uint8Array {
  const bpm = o.bpm && o.bpm > 0 ? o.bpm : 120, ppq = o.ppq ?? 960;
  const tick = (s: number) => Math.max(0, Math.round((s * bpm * ppq) / 60));
  const body: number[] = [];
  if (o.name) { const b = [...new TextEncoder().encode(o.name)].slice(0, 120); body.push(0, 0xff, 0x03, ...varLen(b.length), ...b); }
  const us = Math.round(60_000_000 / bpm);
  body.push(0, 0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff);
  const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i);
  let last = 0;
  for (const { e } of sorted) {
    const k = tick(e.t);
    body.push(...varLen(k - last), ...e.data);
    last = k;
  }
  body.push(0, 0xff, 0x2f, 0x00);
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff];
  const len = body.length;
  return Uint8Array.from([...head, 0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff, ...body]);
}

/** Read back a type-0 file's events as seconds (tests, and anyone checking a capture). Tempo from the file. */
export function readMidi(file: Uint8Array): { ppq: number; bpm: number; events: TimedMidi[] } {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const ppq = v.getUint16(12);
  let p = 22;
  const end = 22 + v.getUint32(18);
  let ticks = 0, bpm = 120, status = 0;
  const events: TimedMidi[] = [];
  const vl = () => { let n = 0, b; do { b = file[p++]!; n = (n << 7) | (b & 0x7f); } while (b & 0x80); return n; };
  while (p < end) {
    ticks += vl();
    let s = file[p]!;
    if (s === 0xff) {
      const type = file[p + 1]!; p += 2; const len = vl();
      if (type === 0x51) bpm = 60_000_000 / ((file[p]! << 16) | (file[p + 1]! << 8) | file[p + 2]!);
      p += len; continue;
    }
    if (s & 0x80) { status = s; p++; } else s = status;
    const n = (s & 0xf0) === 0xc0 || (s & 0xf0) === 0xd0 ? 1 : 2;
    events.push({ t: (ticks * 60) / (bpm * ppq), data: Uint8Array.of(s, ...file.subarray(p, p + n)) });
    p += n;
  }
  return { ppq, bpm, events };
}
