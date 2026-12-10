/**
 * TEMP — SPSC-style MIDI ring (architecture/midi.md · harness MidiRing).
 * Non-blocking tryPush / tryPop; full ring → drop + count. Demo-shell only.
 */
import type { MidiEvent } from './types';

export const RING_CAPACITY = 8192;

export class MidiRing {
  private readonly buf: (MidiEvent | undefined)[];
  private head = 0;
  private tail = 0;
  private n = 0;
  private _pushed = 0;
  private _popped = 0;
  private _dropped = 0;

  constructor(capacity = RING_CAPACITY) {
    const cap = Math.max(2, capacity);
    this.buf = new Array(cap);
  }

  get capacity(): number {
    return this.buf.length;
  }

  get length(): number {
    return this.n;
  }

  get pushed(): number {
    return this._pushed;
  }

  get popped(): number {
    return this._popped;
  }

  get dropped(): number {
    return this._dropped;
  }

  /** Non-blocking push. false = ring full (event dropped). */
  tryPush(ev: MidiEvent): boolean {
    if (this.n >= this.buf.length) {
      this._dropped++;
      return false;
    }
    this.buf[this.tail] = ev;
    this.tail = (this.tail + 1) % this.buf.length;
    this.n++;
    this._pushed++;
    return true;
  }

  /** Non-blocking pop (audio / drain thread). */
  tryPop(): MidiEvent | undefined {
    if (this.n === 0) return undefined;
    const ev = this.buf[this.head];
    this.buf[this.head] = undefined;
    this.head = (this.head + 1) % this.buf.length;
    this.n--;
    this._popped++;
    return ev;
  }
}
