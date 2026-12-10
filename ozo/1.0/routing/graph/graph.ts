/**
 * Offline mix graph for gates 0–3 (architecture/pipeline.md · performance.md).
 * source → optional bus(+lock) → master; pre/post sends → any safe acceptor → master.
 * Pure Float32 buffers — no Web Audio, no UI.
 */
import { validateTopology } from './topology';
import { acceptsInputPath, busLocked, type SendSpec, type TrackSpec, type TrackType } from './types';

export interface GraphStats {
  frames: number;
  sourcesRendered: number;
  sendsApplied: number;
  preSends: number;
  postSends: number;
}

export type SourceRenderer = (out: Float32Array, frames: number) => void;

interface NodeRuntime {
  spec: TrackSpec;
  /** Post-fader (gained) mono scratch. */
  buf: Float32Array;
  /** Prefader tap (ungained source render / bus pre-fader). */
  pre: Float32Array;
}

/**
 * Durable routing graph. Register source renderers by track id; processBlock
 * mixes main outs + pre/post sends into master.
 */
export class MixGraph {
  private readonly nodes = new Map<string, NodeRuntime>();
  private readonly renderers = new Map<string, SourceRenderer>();
  private frames = 0;
  private sourcesRendered = 0;
  private sendsApplied = 0;
  private preSends = 0;
  private postSends = 0;

  constructor(tracks: readonly TrackSpec[]) {
    const issues = validateTopology(tracks);
    if (issues.length) {
      throw new Error(`invalid topology: ${issues.map((i) => i.code).join(', ')}`);
    }
    for (const spec of tracks) {
      this.nodes.set(spec.id, {
        spec: { ...spec, sends: [...(spec.sends ?? [])] },
        buf: new Float32Array(0),
        pre: new Float32Array(0),
      });
    }
  }

  track(id: string): TrackSpec | undefined {
    return this.nodes.get(id)?.spec;
  }

  all(): TrackSpec[] {
    return [...this.nodes.values()].map((n) => n.spec);
  }

  byType(type: TrackType): TrackSpec[] {
    return this.all().filter((t) => t.type === type);
  }

  /** Gate 3: locked bus / return must not accept free input-path attach. */
  canAttachInput(id: string): boolean {
    const t = this.nodes.get(id)?.spec;
    if (!t) return false;
    return acceptsInputPath(t);
  }

  /**
   * Reject free external input into locked buses / returns.
   * Stem feeds (source main out → locked bus) use addToMain, not this API.
   */
  attachExternalInput(id: string): void {
    if (!this.canAttachInput(id)) {
      throw new Error(`input path stripped: ${id} (lock or return)`);
    }
  }

  setGain(id: string, gain: number): void {
    const n = this.nodes.get(id);
    if (!n) return;
    n.spec = { ...n.spec, gain: Math.max(0, gain) };
  }

  setMainOut(id: string, out: string | null): void {
    const n = this.nodes.get(id);
    if (!n || n.spec.type === 'master') return;
    const next = { ...n.spec, out };
    const issues = validateTopology(this.all().map((t) => (t.id === id ? next : t)));
    if (issues.length) throw new Error(`setMainOut rejected: ${issues[0]!.code}`);
    n.spec = next;
  }

  setSends(id: string, sends: readonly SendSpec[]): void {
    const n = this.nodes.get(id);
    if (!n) return;
    const next = { ...n.spec, sends: [...sends] };
    const issues = validateTopology(this.all().map((t) => (t.id === id ? next : t)));
    if (issues.length) throw new Error(`setSends rejected: ${issues[0]!.code}`);
    n.spec = next;
  }

  addSource(spec: TrackSpec, render?: SourceRenderer): void {
    if (spec.type !== 'source') throw new Error('addSource requires type source');
    if (this.nodes.has(spec.id)) throw new Error(`duplicate ${spec.id}`);
    const next = [...this.all(), spec];
    const issues = validateTopology(next);
    if (issues.length) throw new Error(`addSource rejected: ${issues[0]!.code}`);
    this.nodes.set(spec.id, {
      spec: { ...spec, sends: [...(spec.sends ?? [])] },
      buf: new Float32Array(0),
      pre: new Float32Array(0),
    });
    if (render) this.renderers.set(spec.id, render);
  }

  setSourceRenderer(id: string, render: SourceRenderer): void {
    if (!this.nodes.has(id)) throw new Error(`unknown source ${id}`);
    this.renderers.set(id, render);
  }

  stats(): GraphStats {
    return {
      frames: this.frames,
      sourcesRendered: this.sourcesRendered,
      sendsApplied: this.sendsApplied,
      preSends: this.preSends,
      postSends: this.postSends,
    };
  }

  /**
   * Mix one block into `masterOut` (mono). Returns peak abs on master.
   */
  processBlock(masterOut: Float32Array): number {
    const frames = masterOut.length;
    this.frames += frames;
    masterOut.fill(0);

    for (const n of this.nodes.values()) {
      if (n.buf.length !== frames) {
        n.buf = new Float32Array(frames);
        n.pre = new Float32Array(frames);
      } else {
        n.buf.fill(0);
        n.pre.fill(0);
      }
    }

    // 1) Sources render → pre (ungained) → buf (gained).
    for (const n of this.nodes.values()) {
      if (n.spec.type !== 'source') continue;
      const r = this.renderers.get(n.spec.id);
      if (!r) continue;
      r(n.pre, frames);
      this.sourcesRendered++;
      const g = n.spec.gain ?? 1;
      for (let i = 0; i < frames; i++) n.buf[i] = n.pre[i]! * g;
    }

    // 2) Apply source sends + main outs into buses / returns / master.
    for (const n of this.nodes.values()) {
      if (n.spec.type !== 'source') continue;
      this.applySends(n, frames);
      this.addMain(n, frames);
    }

    // 3) Buses: gain already in contributions; apply bus gain on accumulated buf,
    //    then sends + main out. Locked buses still mix stem audio; they reject free input only.
    for (const n of this.nodes.values()) {
      if (n.spec.type !== 'bus') continue;
      const g = n.spec.gain ?? 1;
      // Treat accumulated as prefader; copy to pre, apply gain to buf.
      n.pre.set(n.buf);
      if (g !== 1) for (let i = 0; i < frames; i++) n.buf[i]! *= g;
      this.applySends(n, frames);
      this.addMain(n, frames);
    }

    // 4) Returns → master.
    for (const n of this.nodes.values()) {
      if (n.spec.type !== 'return') continue;
      const g = n.spec.gain ?? 1;
      n.pre.set(n.buf);
      if (g !== 1) for (let i = 0; i < frames; i++) n.buf[i]! *= g;
      this.applySends(n, frames);
      this.addMain(n, frames);
    }

    const master = [...this.nodes.values()].find((n) => n.spec.type === 'master');
    if (!master) return 0;
    const mg = master.spec.gain ?? 1;
    let peak = 0;
    for (let i = 0; i < frames; i++) {
      const v = master.buf[i]! * mg;
      masterOut[i] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
    return peak;
  }

  private addMain(n: NodeRuntime, frames: number): void {
    if (n.spec.out == null) return;
    const dest = this.nodes.get(n.spec.out);
    if (!dest) return;
    for (let i = 0; i < frames; i++) dest.buf[i]! += n.buf[i]!;
  }

  private applySends(n: NodeRuntime, frames: number): void {
    for (const s of n.spec.sends ?? []) {
      const dest = this.nodes.get(s.target);
      if (!dest || s.level === 0) continue;
      const tap = s.pre ? n.pre : n.buf;
      const lvl = s.level;
      for (let i = 0; i < frames; i++) dest.buf[i]! += tap[i]! * lvl;
      this.sendsApplied++;
      if (s.pre) this.preSends++;
      else this.postSends++;
    }
  }
}

export { busLocked, acceptsInputPath };
