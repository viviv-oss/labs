// Stub of product ozo modules/keys/midiHub.ts patterns — synthetic inject only.
// Product ozo is FROZEN; this file is a labs copy of the listen/accept/fanout shape, not a product import.

/** @typedef {{ id: string, name: string }} MidiInput */

/**
 * Minimal MidiHub: one fanout, optional ring capacity (drop when full),
 * performance.now timestamps for latency (harness analogy).
 */
export class MidiHubStub {
  constructor({ capacity = 8192 } = {}) {
    this.subs = new Set();
    this.capacity = capacity;
    this.ring = [];
    this.dropped = 0;
    this.consumed = 0;
    this.latenciesMs = [];
    this.lastNote = 0;
  }

  /** Subscribe like midiHub().listen(fn). */
  listen(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  /**
   * Inject a MIDI-like event (Uint8Array + channel) as if from Web MIDI.
   * `enqueuedAt` should be performance.now() from the producer side when possible
   * (Worker clock shares the same time origin in Chromium).
   */
  inject(data, input = { id: 'stress', name: 'stress-inject' }, channel = 0, enqueuedAt = performance.now()) {
    if (this.ring.length >= this.capacity) {
      this.dropped += 1;
      return false;
    }
    this.ring.push({ data, input, channel, enqueuedAt });
    return true;
  }

  /** Drain the ring into listeners (called from audio/process tick or RAF). */
  drain(max = Infinity) {
    let n = 0;
    while (n < max && this.ring.length) {
      const ev = this.ring.shift();
      const now = performance.now();
      const lat = now - ev.enqueuedAt;
      this.latenciesMs.push(lat);
      this.consumed += 1;
      if ((ev.data[0] & 0xf0) === 0x90 && (ev.data[2] ?? 0) > 0) this.lastNote = now;
      for (const fn of [...this.subs]) {
        try {
          fn(ev.data, ev.input, { channel: ev.channel, latencyMs: lat, enqueuedAt: ev.enqueuedAt });
        } catch (err) {
          console.error('MIDI listener', err);
        }
      }
      n += 1;
    }
    return n;
  }

  stats() {
    const xs = this.latenciesMs;
    const n = xs.length;
    let sum = 0;
    let min = Infinity;
    let max = 0;
    for (const v of xs) {
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return {
      consumed: this.consumed,
      dropped: this.dropped,
      pending: this.ring.length,
      latencyMeanMs: n ? sum / n : 0,
      latencyMinMs: n ? min : 0,
      latencyMaxMs: n ? max : 0,
      latencyN: n,
    };
  }

  resetStats() {
    this.dropped = 0;
    this.consumed = 0;
    this.latenciesMs = [];
    this.ring.length = 0;
  }
}
