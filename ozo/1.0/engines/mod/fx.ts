// The adapter that moves kerek's effect-internal LFOs onto cosoc. An effect keeps its own params (rate in Hz, a sync
// option index, a shape option index) and its own smoothing; it swaps its phase accumulator for an EffectLfo and reads
// `next()` once per sample. The filter (fx/effects/filter.ts) is the first one moved; chorus, phaser, bbd and cloud
// still run their own and can move the same way (README: "Moving an effect's LFO").
import { SYNC_DIVISIONS } from '../effects/core';
import { type LfoShape, LfoVoice, divisionBeats } from './lfo';

/** An effect's built-in LFO on cosoc: bipolar, depth 1 (the effect scales it), free or synced, per-sample. */
export class EffectLfo {
  readonly voice: LfoVoice;

  /** `shapes` maps the effect's shape option index to a cosoc shape (e.g. the filter's Sine, Triangle, Square, S&H). */
  constructor(sampleRate: number, private readonly shapes: readonly LfoShape[], seed = 0x9e37) {
    this.voice = new LfoVoice({ shape: shapes[0] ?? 'sine', rate: 1, depth: 1, polarity: 'bipolar', seed }, sampleRate);
  }

  setRate(hz: number): void { this.voice.set({ rate: hz }); }
  /** kerek's sync option: 0 = free, n = SYNC_DIVISIONS[n - 1] (the labels match cosoc's divisions). */
  setSyncIndex(i: number): void {
    const label = i > 0 ? (SYNC_DIVISIONS[Math.round(i) - 1]?.label ?? null) : null;
    this.voice.set({ sync: label !== null && divisionBeats(label) !== null ? label : null });
  }
  setShapeIndex(i: number): void { this.voice.set({ shape: this.shapes[Math.round(i)] ?? this.shapes[0] ?? 'sine' }); }
  setTempo(bpm: number): void { this.voice.setTempo(bpm); }
  /** Cycles per second now (for an effect that scales smoothing by rate). */
  get hz(): number { return this.voice.hz; }
  /** -1..1 now, then one sample on. */
  next(): number { return this.voice.next(); }
  /** Back to the start of a cycle (the effect's reset). */
  reset(): void { this.voice.trigger(); }
}
