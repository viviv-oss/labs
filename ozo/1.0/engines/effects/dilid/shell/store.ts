// dilid's pop store, one per page on globalThis (a hot update keeps it and the sound). Two ways to work:
//   - Live: dilid sits on a mixer node (the master by default) as an insert, so it stretches whatever is playing
//     through the bus. "Hold the last bars" freezes the last bars into its buffer and plays those instead.
//   - Buffer: a held player on its own mixer channel (`pop:dilid`), fed a capture (the capture pop's look-back buffer)
//     or a dropped audio file, decoded in memory only. Nothing is saved or sent.
// Settings are shared by every dilid node (node.ts dilidValues), so the mixer's own dilid inserts follow them too.
import { MASTER, routing, routingStarted } from '../bus';
import { STRETCH_PRESETS } from '../fx/effects/stretch';
import { decodeAudio, takeCapture, type Taken } from '../pops/capture';
import { createDilidNode, dilidMix, dilidValues, setDilid, setDilidMix, setDilidTempo, type DilidNode, type DilidReport } from './node';

export type DilidMode = 'live' | 'buffer';

export interface DilidSnapshot {
  mode: DilidMode;
  attached: boolean;
  /** What it plays, in plain words. */
  source: string;
  /** Why it isn't heard, in plain words (null when fine). */
  problem: string | null;
  values: Record<string, number>;
  mix: number;
  bpm: number;
  report: DilidReport | null;
  busy: boolean;
}

const BUFFER_CHANNEL = 'pop:dilid';
/** A capture comes back normalised to -1 dBFS; dilid plays it about 7 dB lower (nothing loud on open). */
const BUFFER_TRIM = 0.45;

class DilidStore {
  private snap: DilidSnapshot = {
    mode: 'live', attached: false, source: 'nothing yet', problem: null, values: { ...dilidValues }, mix: dilidMix.value, bpm: 120, report: null, busy: false,
  };
  private subs = new Set<() => void>();
  private insert: { node: DilidNode; target: string; slot: string } | null = null;
  private player: { node: DilidNode; remove(): void } | null = null;

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  get = () => this.snap;
  private set(p: Partial<DilidSnapshot>): void { this.snap = { ...this.snap, ...p }; for (const f of this.subs) f(); }
  private node(): DilidNode | null { return this.snap.mode === 'live' ? this.insert?.node ?? null : this.player?.node ?? null; }

  /** Pick how it works; nothing starts until a button (Put on the master, Take the capture buffer). */
  choose(mode: DilidMode): void {
    if (mode === this.snap.mode) return;
    if (mode === 'buffer') this.detachLive(); else this.stopBuffer();
    this.set({ mode, attached: false, problem: null, report: null, source: 'nothing yet' });
  }

  /** Live: sit on the master (or `target`) as an insert. Starts audio, so call from a click. */
  attachLive(target = MASTER): void {
    this.stopBuffer();
    const r = routing();
    void (r.ctx as AudioContext).resume?.();
    if (this.insert && this.insert.target === target && r.inserts(target).some((s) => s.slot === this.insert!.slot)) { this.set({ mode: 'live', attached: true }); return; }
    this.detachLive();
    let slot = '';
    r.update((g) => { slot = g.addInsert(target, 'dilid').id; });
    const node = r.inserts(target).find((s) => s.slot === slot)?.ins as DilidNode | undefined;
    if (!node) { this.set({ mode: 'live', attached: false, problem: 'The mixer could not put dilid there.' }); return; }
    node.onReport = (rep) => this.set({ report: rep });
    node.send({ t: 'tempo', bpm: this.snap.bpm });
    this.insert = { node, target, slot };
    const heard = r.graph.nodes.some((n) => n.kind === 'channel');
    this.set({
      mode: 'live', attached: true, source: target === MASTER ? 'the master bus' : target,
      problem: heard ? null : 'Nothing plays through the mixer yet. Turn on "Route sources through the bus" (Mixer, Routing), or use a capture.',
    });
  }

  detachLive(): void {
    if (this.insert && routingStarted()) {
      const { target, slot } = this.insert;
      try { routing().update((g) => { if (g.has(target)) g.removeInsert(target, slot); }); } catch { /* gone */ }
    }
    this.insert = null;
    if (this.snap.mode === 'live') this.set({ attached: false, report: null });
  }

  /** Buffer: play decoded audio (a capture, a file) as the held source on dilid's own channel. */
  playBuffer(name: string, left: Float32Array, right: Float32Array = left): void {
    this.detachLive();
    const r = routing();
    void (r.ctx as AudioContext).resume?.();
    if (!this.player) {
      const ch = r.channel(BUFFER_CHANNEL, { name: 'dilid', source: 'other' });
      const node = createDilidNode(r.ctx, 'held');
      node.output.connect(ch.input);
      node.onReport = (rep) => this.set({ report: rep });
      node.send({ t: 'tempo', bpm: this.snap.bpm });
      this.player = { node, remove: () => { node.dispose(); ch.remove(); } };
    }
    const trim = (x: Float32Array) => x.map((v) => v * BUFFER_TRIM);
    this.player.node.loadHeld(trim(left), trim(right));
    this.set({ mode: 'buffer', attached: true, source: name, problem: null });
  }

  stopBuffer(): void { this.player?.remove(); this.player = null; if (this.snap.mode === 'buffer') this.set({ attached: false, report: null }); }

  /** Take the capture pop's look-back buffer (the page's newest capture source), decoded in memory. */
  async fromCapture(): Promise<void> { await this.take(() => takeCapture(routing().ctx, 'dilid')); }

  /** A dropped audio file, decoded in memory (never uploaded or saved). */
  async fromFile(file: File): Promise<void> { await this.take(() => decodeAudio(routing().ctx, file.name, file)); }

  private async take(get: () => Promise<Taken>): Promise<void> {
    this.set({ busy: true });
    try {
      const t = await get();
      if (!t.ok) { this.set({ problem: t.problem }); return; }
      this.playBuffer(`${t.name} (${t.seconds.toFixed(1)} s)`, t.channels[0]!, t.channels[1] ?? t.channels[0]!);
    } finally { this.set({ busy: false }); }
  }

  // --- settings
  setParam(id: string, v: number): void { setDilid(id, v); this.set({ values: { ...dilidValues } }); }
  setMix(v: number): void { setDilidMix(v); this.set({ mix: dilidMix.value }); }
  setTempo(bpm: number): void { const b = Math.min(300, Math.max(40, Math.round(bpm))); setDilidTempo(b); this.set({ bpm: b }); }
  preset(name: string): void {
    const p = STRETCH_PRESETS.find((x) => x.name === name);
    if (!p) return;
    for (const [id, v] of Object.entries(p.values)) if (!(this.snap.mode === 'buffer' && (id === 'source' || id === 'capture'))) setDilid(id, v);
    this.set({ values: { ...dilidValues } });
  }
  /** Live mode: freeze the last bars into the buffer and play them (or go back to the live input). */
  hold(on: boolean): void {
    if (on) { setDilid('capture', 0); setDilid('capture', 1); setDilid('source', 1); } else { setDilid('source', 0); setDilid('capture', 0); }
    this.set({ values: { ...dilidValues } });
  }
  playing(): DilidNode | null { return this.node(); }

  /** The pop closing: everything off, the master put back as it was. */
  close(): void { this.detachLive(); this.stopBuffer(); this.set({ attached: false, report: null, problem: null }); }
}

const G = globalThis as unknown as { __ozoDilid?: DilidStore };
export const dilid: DilidStore = (G.__ozoDilid ??= new DilidStore());
