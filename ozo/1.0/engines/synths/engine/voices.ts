// Voice allocation with stealing, as plain bookkeeping (no audio), so it can be tested on its own.
// Order of preference for a new note: the slot already playing that note (retrigger), a silent slot, the slot
// that was released longest ago, and last the oldest held note.

export interface Allocation {
  slot: number;
  /** True when the slot was still sounding (a retrigger or a steal): the caller should cut it quickly first. */
  steal: boolean;
}

interface Slot { note: number | null; held: boolean; startedAt: number; releasedAt: number; silentAt: number }

export class VoiceAllocator {
  private slots: Slot[];

  constructor(readonly size = 8) {
    if (size < 1) throw new Error('need at least one voice');
    this.slots = Array.from({ length: size }, () => ({ note: null, held: false, startedAt: -Infinity, releasedAt: -Infinity, silentAt: -Infinity }));
  }

  noteOn(note: number, now: number): Allocation {
    const sounding = (s: Slot) => s.held || s.silentAt > now;
    let i = this.slots.findIndex((s) => s.note === note && sounding(s));
    if (i < 0) i = this.slots.findIndex((s) => !sounding(s));
    if (i < 0) i = this.pick((s) => !s.held, (s) => s.releasedAt);
    if (i < 0) i = this.pick(() => true, (s) => s.startedAt);
    const steal = sounding(this.slots[i]!);
    this.slots[i] = { note, held: true, startedAt: now, releasedAt: Infinity, silentAt: Infinity };
    return { slot: i, steal };
  }

  /** Releases the held slot playing `note`; it stays busy for `tail` seconds. Returns the slot or null. */
  noteOff(note: number, now: number, tail: number): number | null {
    const i = this.slots.findIndex((s) => s.note === note && s.held);
    if (i < 0) return null;
    const s = this.slots[i]!;
    s.held = false;
    s.releasedAt = now;
    s.silentAt = now + tail;
    return i;
  }

  /** Slots holding a key down, with their notes. */
  held(): { slot: number; note: number }[] {
    return this.slots.flatMap((s, slot) => (s.held && s.note !== null ? [{ slot, note: s.note }] : []));
  }

  /** How many slots are still making sound at `now`. */
  active(now: number): number {
    return this.slots.filter((s) => s.held || s.silentAt > now).length;
  }

  reset(): void {
    for (const s of this.slots) Object.assign(s, { note: null, held: false, startedAt: -Infinity, releasedAt: -Infinity, silentAt: -Infinity });
  }

  private pick(ok: (s: Slot) => boolean, age: (s: Slot) => number): number {
    let best = -1;
    this.slots.forEach((s, i) => { if (ok(s) && (best < 0 || age(s) < age(this.slots[best]!))) best = i; });
    return best;
  }
}
