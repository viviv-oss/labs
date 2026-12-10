/**
 * Durable session mix graph: source | bus(+lock) | return | master.
 * Mirrors architecture/pipeline.md:
 *   channel → source ──Audio To──► bus(+lock) ──► master
 *                    └── send (aux) ──► return ──► master
 *   bus ── send ──► return (group→aux)
 * Demo-shell first-class session mode — not product bus, not TEMP.
 */

export type TrackType = 'source' | 'bus' | 'return' | 'master';

export type BusId = 'bus:drums' | 'bus:music';
export type ReturnId = 'return:reverb' | 'return:delay';
/** Open-acceptor send target (pipeline.md) — bus | return | master. */
export type SendAcceptorId = BusId | ReturnId | 'master';

export interface GraphNodeSpec {
  id: string;
  type: TrackType;
  lock?: boolean;
  label: string;
  out: string | null;
}

/** One send leg: pre- or post-fader into any safe acceptor. */
export interface SendLeg {
  readonly gain: GainNode;
  level: number;
  target: SendAcceptorId;
  /** Prefader when true; post when false. */
  pre: boolean;
}

/** Channel strip + dual aux sends + meter + Audio To (bus) routing. */
export interface SourceStrip {
  readonly id: string;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly pan: StereoPannerNode;
  readonly muteSolo: GainNode;
  readonly out: GainNode;
  readonly meter: AnalyserNode;
  /** Primary aux send (A). */
  readonly sendA: SendLeg;
  /** Secondary aux send (B). */
  readonly sendB: SendLeg;
  muted: boolean;
  solo: boolean;
  level: number;
  panValue: number;
  /** Current Audio To target (bus id) — product group → bus. */
  audioTo: BusId;
}

export interface BusNode {
  readonly id: BusId;
  readonly lock: boolean;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly out: GainNode;
  readonly meter: AnalyserNode;
  /** Bus send (open acceptor; often a return). */
  readonly send: SendLeg;
  level: number;
}

export interface ReturnNode {
  readonly id: ReturnId;
  readonly input: GainNode;
  readonly wet: GainNode;
  readonly out: GainNode;
  readonly meter: AnalyserNode;
  level: number;
}

export interface MasterNode {
  readonly id: 'master';
  readonly input: GainNode;
  readonly fader: GainNode;
  /** Soft DynamicsCompressor before destination — many-track headroom. */
  readonly limiter: DynamicsCompressorNode;
  readonly out: DynamicsCompressorNode;
  readonly meter: AnalyserNode;
  level: number;
}

/** Fixed bus / return / master skeleton (sources are dynamic). */
export const SESSION_SKELETON: readonly GraphNodeSpec[] = [
  { id: 'bus:drums', type: 'bus', lock: true, label: 'drums (locked)', out: 'master' },
  { id: 'bus:music', type: 'bus', lock: false, label: 'music', out: 'master' },
  { id: 'return:reverb', type: 'return', label: 'room reverb', out: 'master' },
  { id: 'return:delay', type: 'return', label: 'tape delay', out: 'master' },
  { id: 'master', type: 'master', label: 'master', out: null },
] as const;

export const BUS_IDS: readonly BusId[] = ['bus:drums', 'bus:music'];
export const RETURN_IDS: readonly ReturnId[] = ['return:reverb', 'return:delay'];

function ramp(g: AudioParam, v: number, ctx: AudioContext, t = 0.02): void {
  g.setTargetAtTime(v, ctx.currentTime, t);
}

/** User-facing strip level before N-track headroom (matches historical default). */
export const SOURCE_STRIP_BASE_LEVEL = 0.75;
/**
 * Keep incoherent sum roughly stable as strips are added.
 * REF=4 → no cut until 5th source; at 16 strips ≈ −6 dB per strip vs solo.
 */
export const SOURCE_HEADROOM_REF = 4;

export function sourceHeadroomGain(sourceCount: number): number {
  const n = Math.max(1, sourceCount);
  return Math.min(1, Math.sqrt(SOURCE_HEADROOM_REF / n));
}

function makeMeter(ctx: AudioContext, from: AudioNode): AnalyserNode {
  const meter = ctx.createAnalyser();
  meter.fftSize = 256;
  meter.smoothingTimeConstant = 0.5;
  from.connect(meter);
  return meter;
}

/**
 * Shared-context mixer. Engines hostIn() into source strip inputs.
 * Strips feed buses via Audio To; pre/post sends feed open acceptors (real Web Audio).
 */
export class SessionMixGraph {
  readonly ctx: AudioContext;
  readonly sources = new Map<string, SourceStrip>();
  readonly buses = new Map<BusId, BusNode>();
  readonly returns = new Map<ReturnId, ReturnNode>();
  readonly master: MasterNode;

  /** Gate 3: locked bus / return strip free input/monitor path. */
  canAttachInput(id: string): boolean {
    const bus = this.buses.get(id as BusId);
    if (bus) return !bus.lock;
    if (this.returns.has(id as ReturnId)) return false;
    if (id === 'master') return true;
    return this.sources.has(id);
  }

  /**
   * Free external input into a bus/master. Throws when lock strips the path.
   * Source→bus Audio To (stem feed) uses setAudioTo / addSource — not this.
   */
  attachExternalInput(id: string, node: AudioNode): void {
    if (!this.canAttachInput(id)) {
      throw new Error(`input path stripped: ${id} (lock or return)`);
    }
    const bus = this.buses.get(id as BusId);
    if (bus) {
      node.connect(bus.input);
      return;
    }
    if (id === 'master') {
      node.connect(this.master.input);
      return;
    }
    const src = this.sources.get(id);
    if (src) {
      node.connect(src.input);
      return;
    }
    throw new Error(`unknown attach target ${id}`);
  }

  private acceptorInput(target: SendAcceptorId): AudioNode {
    if (target === 'master') return this.master.input;
    const ret = this.returns.get(target as ReturnId);
    if (ret) return ret.input;
    const bus = this.buses.get(target as BusId);
    if (bus) return bus.input;
    throw new Error(`unknown send acceptor ${target}`);
  }

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    const masterIn = ctx.createGain();
    const masterFader = ctx.createGain();
    masterFader.gain.value = 0.85;
    // Soft safety limiter (same shape as engines Master): fast attack, no hard clips/clicks.
    const masterLimiter = ctx.createDynamicsCompressor();
    masterLimiter.threshold.value = -6;
    masterLimiter.knee.value = 8;
    masterLimiter.ratio.value = 16;
    masterLimiter.attack.value = 0.002;
    masterLimiter.release.value = 0.12;
    masterIn.connect(masterFader);
    masterFader.connect(masterLimiter);
    masterLimiter.connect(ctx.destination);
    const masterMeter = makeMeter(ctx, masterFader);
    this.master = {
      id: 'master',
      input: masterIn,
      fader: masterFader,
      limiter: masterLimiter,
      out: masterLimiter,
      meter: masterMeter,
      level: 0.85,
    };

    this.returns.set('return:reverb', this.makeReturn('return:reverb', masterIn, 'reverb'));
    this.returns.set('return:delay', this.makeReturn('return:delay', masterIn, 'delay'));

    // Buses after returns so send legs can wire into return inputs.
    this.buses.set(
      'bus:drums',
      this.makeBus('bus:drums', true, masterIn, 'return:reverb', 0.2),
    );
    this.buses.set(
      'bus:music',
      this.makeBus('bus:music', false, masterIn, 'return:delay', 0.15),
    );
  }

  private makeBus(
    id: BusId,
    lock: boolean,
    masterIn: GainNode,
    sendTarget: ReturnId,
    sendLevel: number,
  ): BusNode {
    const input = this.ctx.createGain();
    const fader = this.ctx.createGain();
    const out = this.ctx.createGain();
    const sendGain = this.ctx.createGain();
    fader.gain.value = 0.9;
    sendGain.gain.value = sendLevel;
    input.connect(fader);
    fader.connect(out);
    fader.connect(sendGain); // post-fader bus send (default)
    out.connect(masterIn);
    sendGain.connect(this.acceptorInput(sendTarget));
    const meter = makeMeter(this.ctx, out);
    return {
      id,
      lock,
      input,
      fader,
      out,
      meter,
      send: { gain: sendGain, level: sendLevel, target: sendTarget, pre: false },
      level: 0.9,
    };
  }

  private makeReturn(
    id: ReturnId,
    masterIn: GainNode,
    kind: 'reverb' | 'delay',
  ): ReturnNode {
    const input = this.ctx.createGain();
    const wet = this.ctx.createGain();
    const out = this.ctx.createGain();
    wet.gain.value = 0.55;
    out.gain.value = 0.7;

    if (kind === 'delay') {
      const delay = this.ctx.createDelay(1.5);
      delay.delayTime.value = 0.28;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.35;
      input.connect(delay);
      delay.connect(fb);
      fb.connect(delay);
      delay.connect(wet);
    } else {
      const taps = [0.029, 0.053, 0.079, 0.107];
      for (const t of taps) {
        const d = this.ctx.createDelay(0.5);
        d.delayTime.value = t;
        const g = this.ctx.createGain();
        g.gain.value = 0.28;
        input.connect(d);
        d.connect(g);
        g.connect(wet);
      }
      const fbDelay = this.ctx.createDelay(0.5);
      fbDelay.delayTime.value = 0.09;
      const fb = this.ctx.createGain();
      fb.gain.value = 0.25;
      input.connect(fbDelay);
      fbDelay.connect(fb);
      fb.connect(fbDelay);
      fb.connect(wet);
    }

    wet.connect(out);
    out.connect(masterIn);
    const meter = makeMeter(this.ctx, out);
    return { id, input, wet, out, meter, level: 0.7 };
  }

  private makeSendLeg(
    from: AudioNode,
    target: SendAcceptorId,
    level: number,
    pre: boolean,
  ): SendLeg {
    const gain = this.ctx.createGain();
    gain.gain.value = level;
    from.connect(gain);
    gain.connect(this.acceptorInput(target));
    return { gain, level, target, pre };
  }

  /** Add a source strip: Audio To → bus; send A post + send B pre (open acceptor). */
  addSource(
    id: string,
    audioTo: BusId = 'bus:music',
    sendATo: SendAcceptorId = 'return:delay',
    sendBTo: SendAcceptorId = 'return:reverb',
    sendALevel = 0.2,
    sendBLevel = 0,
  ): SourceStrip {
    if (this.sources.has(id)) throw new Error(`source already exists: ${id}`);
    const bus = this.buses.get(audioTo);
    if (!bus) throw new Error(`missing bus ${audioTo}`);

    const input = this.ctx.createGain();
    const muteSolo = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    const fader = this.ctx.createGain();
    const out = this.ctx.createGain();
    muteSolo.gain.value = 1;
    fader.gain.value = SOURCE_STRIP_BASE_LEVEL;
    pan.pan.value = 0;

    input.connect(muteSolo);
    muteSolo.connect(pan);
    pan.connect(fader);
    fader.connect(out);
    out.connect(bus.input);

    // Gate 2: send A = post-fader; send B = pre-fader (from muteSolo, before fader).
    const sendA = this.makeSendLeg(fader, sendATo, sendALevel, false);
    const sendB = this.makeSendLeg(muteSolo, sendBTo, sendBLevel, true);
    const meter = makeMeter(this.ctx, out);

    const strip: SourceStrip = {
      id,
      input,
      fader,
      pan,
      muteSolo,
      out,
      meter,
      sendA,
      sendB,
      muted: false,
      solo: false,
      level: SOURCE_STRIP_BASE_LEVEL,
      panValue: 0,
      audioTo,
    };
    this.sources.set(id, strip);
    this.applySoloMute();
    this.applySourceHeadroom();
    return strip;
  }

  removeSource(id: string): void {
    const s = this.sources.get(id);
    if (!s) return;
    try {
      s.input.disconnect();
      s.muteSolo.disconnect();
      s.pan.disconnect();
      s.fader.disconnect();
      s.sendA.gain.disconnect();
      s.sendB.gain.disconnect();
      s.out.disconnect();
      s.meter.disconnect();
    } catch {
      /* */
    }
    this.sources.delete(id);
    this.applySoloMute();
    this.applySourceHeadroom();
  }

  clearSources(): void {
    for (const id of [...this.sources.keys()]) this.removeSource(id);
  }

  /** Ableton-style Audio To: re-route strip main out to another bus (group→bus). */
  setAudioTo(id: string, audioTo: BusId): void {
    const s = this.sources.get(id);
    const bus = this.buses.get(audioTo);
    if (!s || !bus) return;
    try {
      s.out.disconnect();
    } catch {
      /* */
    }
    s.out.connect(bus.input);
    s.out.connect(s.meter);
    s.audioTo = audioTo;
  }

  /** Retarget a source send (A or B) to any safe acceptor. */
  setSourceSendTarget(id: string, which: 'A' | 'B', target: SendAcceptorId): void {
    const s = this.sources.get(id);
    if (!s) return;
    const leg = which === 'A' ? s.sendA : s.sendB;
    try {
      leg.gain.disconnect();
    } catch {
      /* */
    }
    leg.gain.connect(this.acceptorInput(target));
    leg.target = target;
  }

  setSourceSendLevel(id: string, which: 'A' | 'B', level: number): void {
    const s = this.sources.get(id);
    if (!s) return;
    const v = Math.min(1, Math.max(0, level));
    const leg = which === 'A' ? s.sendA : s.sendB;
    leg.level = v;
    ramp(leg.gain.gain, v, this.ctx);
  }

  /** Bus send target (open acceptor). */
  setBusSendTarget(id: BusId, target: SendAcceptorId): void {
    const bus = this.buses.get(id);
    if (!bus) return;
    try {
      bus.send.gain.disconnect();
    } catch {
      /* */
    }
    bus.send.gain.connect(this.acceptorInput(target));
    bus.send.target = target;
  }

  setBusSendLevel(id: BusId, level: number): void {
    const bus = this.buses.get(id);
    if (!bus) return;
    const v = Math.min(1, Math.max(0, level));
    bus.send.level = v;
    ramp(bus.send.gain.gain, v, this.ctx);
  }

  sourceInput(id: string): GainNode {
    const s = this.sources.get(id);
    if (!s) throw new Error(`unknown source ${id}`);
    return s.input;
  }

  /**
   * Scale every source fader by 1/√N headroom so ~10–25 strips don't pile into
   * the master limiter / clip the bus (perceived as sudden silence under load).
   * Preserves each strip's user `level`; only the audible fader moves.
   */
  applySourceHeadroom(): void {
    const g = sourceHeadroomGain(this.sources.size);
    for (const s of this.sources.values()) {
      ramp(s.fader.gain, s.level * g, this.ctx, 0.03);
    }
  }

  setLevel(id: string, level: number): void {
    const v = Math.min(1, Math.max(0, level));
    const src = this.sources.get(id);
    if (src) {
      src.level = v;
      ramp(src.fader.gain, v * sourceHeadroomGain(this.sources.size), this.ctx);
      return;
    }
    const bus = this.buses.get(id as BusId);
    if (bus) {
      bus.level = v;
      ramp(bus.fader.gain, v, this.ctx);
      return;
    }
    const ret = this.returns.get(id as ReturnId);
    if (ret) {
      ret.level = v;
      ramp(ret.out.gain, v, this.ctx);
      return;
    }
    if (id === 'master') {
      this.master.level = v;
      ramp(this.master.fader.gain, v, this.ctx);
    }
  }

  setPan(id: string, pan: number): void {
    const src = this.sources.get(id);
    if (!src) return;
    const v = Math.min(1, Math.max(-1, pan));
    src.panValue = v;
    ramp(src.pan.pan, v, this.ctx);
  }

  /** @deprecated Prefer setSourceSendLevel / setBusSendLevel. Kept for call-site clarity. */
  setSend(id: string, level: number): void {
    if (this.sources.has(id)) {
      this.setSourceSendLevel(id, 'A', level);
      return;
    }
    if (this.buses.has(id as BusId)) {
      this.setBusSendLevel(id as BusId, level);
    }
  }

  setMute(id: string, muted: boolean): void {
    const src = this.sources.get(id);
    if (!src) return;
    src.muted = muted;
    this.applySoloMute();
  }

  setSolo(id: string, solo: boolean): void {
    const src = this.sources.get(id);
    if (!src) return;
    src.solo = solo;
    this.applySoloMute();
  }

  applySoloMute(): void {
    const list = [...this.sources.values()];
    const anySolo = list.some((s) => s.solo);
    for (const s of list) {
      const audible = !s.muted && (!anySolo || s.solo);
      ramp(s.muteSolo.gain, audible ? 1 : 0, this.ctx, 0.01);
    }
  }

  /** Snapshot of live routing for tests (proves real graph, not stubs). */
  routingSnapshot(): {
    sources: {
      id: string;
      audioTo: BusId;
      sendA: SendAcceptorId;
      sendB: SendAcceptorId;
      sendALevel: number;
      sendBLevel: number;
      sendAPre: boolean;
      sendBPre: boolean;
    }[];
    buses: { id: BusId; lock: boolean; sendTo: SendAcceptorId; sendLevel: number; canAttachInput: boolean }[];
    returns: ReturnId[];
  } {
    return {
      sources: [...this.sources.values()].map((s) => ({
        id: s.id,
        audioTo: s.audioTo,
        sendA: s.sendA.target,
        sendB: s.sendB.target,
        sendALevel: s.sendA.level,
        sendBLevel: s.sendB.level,
        sendAPre: s.sendA.pre,
        sendBPre: s.sendB.pre,
      })),
      buses: [...this.buses.values()].map((b) => ({
        id: b.id,
        lock: b.lock,
        sendTo: b.send.target,
        sendLevel: b.send.level,
        canAttachInput: this.canAttachInput(b.id),
      })),
      returns: [...this.returns.keys()],
    };
  }

  /**
   * Re-assert limiter → destination. Meter taps the fader (pre-limiter); bouncing
   * meters do not prove the audible post-limiter path is still connected after
   * heavy strip rebuilds / disconnect storms (OZO-83).
   */
  ensureMasterOut(): void {
    try {
      this.master.limiter.connect(this.ctx.destination);
    } catch {
      /* already connected */
    }
  }

  dispose(): void {
    this.clearSources();
    try {
      this.master.fader.disconnect();
      this.master.limiter.disconnect();
    } catch {
      /* */
    }
  }
}
