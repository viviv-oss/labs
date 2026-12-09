import { MASTER, createGraph, addChannel, send, dbToGain, listNodes } from "./graph.js";

/**
 * Minimal Web Audio realisation of the graph.
 * Not click-free yet — Phase 0 skeleton for the lab UI.
 */
export class LabRouter {
  constructor(ctx = new AudioContext()) {
    this.ctx = ctx;
    this.graph = createGraph();
    this.rt = new Map();
    this._ensure(MASTER, "master");
    this.masterGain = this.rt.get(MASTER).fader;
    this.masterGain.connect(ctx.destination);
  }

  channel(id, name) {
    addChannel(this.graph, id, name ?? id);
    const node = this._ensure(id, "channel");
    // default: channel → master
    this.graph.nodes[id].out = MASTER;
    this._wire();
    return { id, input: node.input };
  }

  sendTo(from, to, db = -6) {
    send(this.graph, from, to, { db });
    this._wire();
  }

  /** Post-fader tap as MediaStream (stream-out hook). */
  tapStream(id = MASTER) {
    const n = this.rt.get(id);
    if (!n) return null;
    const dest = this.ctx.createMediaStreamDestination();
    n.post.connect(dest);
    return dest.stream;
  }

  _ensure(id, kind) {
    let n = this.rt.get(id);
    if (n) return n;
    const c = this.ctx;
    const input = c.createGain();
    const fader = c.createGain();
    const post = c.createGain();
    input.connect(fader);
    fader.connect(post);
    n = { id, kind, input, fader, post, sends: new Map() };
    this.rt.set(id, n);
    return n;
  }

  _wire() {
    // reconnect outs + sends simply (lab only)
    for (const spec of listNodes(this.graph)) {
      if (spec.id === MASTER) continue;
      this._ensure(spec.id, spec.kind);
    }
    for (const spec of listNodes(this.graph)) {
      const rt = this.rt.get(spec.id);
      if (!rt || spec.id === MASTER) continue;
      rt.post.disconnect();
      const outId = spec.out || MASTER;
      const dest = this.rt.get(outId);
      if (dest) rt.post.connect(dest.input);
      for (const s of spec.sends || []) {
        if (!s.on) continue;
        const bus = this._ensure(s.to, "bus");
        const g = this.ctx.createGain();
        g.gain.value = dbToGain(s.db);
        rt.post.connect(g);
        g.connect(bus.input);
      }
    }
  }
}
