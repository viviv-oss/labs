/**
 * TEMP — demo audio graph: source | bus(+lock) | return | master.
 * Mirrors architecture/pipeline.md (channel→source, group→bus, aux→return).
 * Demo-shell only; not product bus.
 */

export type TrackType = 'source' | 'bus' | 'return' | 'master';

export interface GraphNodeSpec {
  id: string;
  type: TrackType;
  /** Only meaningful when type === 'bus'. */
  lock?: boolean;
  label: string;
  /** Default main out target (another node id). Master has null. */
  out: string | null;
}

/** Channel strip + optional post-fader send to a return. */
export interface SourceStrip {
  readonly id: string;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly pan: StereoPannerNode;
  readonly muteSolo: GainNode;
  readonly send: GainNode;
  readonly out: GainNode;
  muted: boolean;
  solo: boolean;
  level: number;
  panValue: number;
  sendLevel: number;
}

export interface BusNode {
  readonly id: string;
  readonly lock: boolean;
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly send: GainNode;
  readonly out: GainNode;
  level: number;
  sendLevel: number;
}

export interface ReturnNode {
  readonly id: string;
  readonly input: GainNode;
  readonly wet: GainNode;
  readonly out: GainNode;
  level: number;
}

export interface MasterNode {
  readonly id: 'master';
  readonly input: GainNode;
  readonly fader: GainNode;
  readonly out: GainNode;
  level: number;
}

/** Fixed TEMP demo topology (product default ids as labels; schema types are 1.0). */
export const DEMO_GRAPH: readonly GraphNodeSpec[] = [
  { id: 'source:drum-machine', type: 'source', label: 'drum-machine', out: 'bus:drums' },
  { id: 'source:bassline', type: 'source', label: 'bassline', out: 'bus:music' },
  { id: 'source:wavetable-synth', type: 'source', label: 'wavetable-synth', out: 'bus:music' },
  { id: 'source:additive-synth', type: 'source', label: 'additive-synth', out: 'bus:music' },
  { id: 'source:formant-synth', type: 'source', label: 'formant-synth', out: 'bus:music' },
  { id: 'bus:drums', type: 'bus', lock: true, label: 'drums (locked)', out: 'master' },
  { id: 'bus:music', type: 'bus', lock: false, label: 'music', out: 'master' },
  { id: 'return:reverb', type: 'return', label: 'room reverb', out: 'master' },
  { id: 'return:delay', type: 'return', label: 'tape delay', out: 'master' },
  { id: 'master', type: 'master', label: 'master', out: null },
] as const;

/** Click-free AudioParam glide (product bus laws: cancel+hold, then linear ramp over RAMP_S). */
const RAMP_S = 0.02;

function ramp(g: AudioParam, v: number, ctx: AudioContext, s = RAMP_S): void {
  const t = ctx.currentTime;
  // Interrupting mid-ramp: cancelAndHoldAtTime keeps the value reached (plain cancel jumps back).
  const h = g as AudioParam & { cancelAndHoldAtTime?(at: number): AudioParam };
  if (typeof h.cancelAndHoldAtTime === 'function') h.cancelAndHoldAtTime(t);
  else {
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
  }
  g.linearRampToValueAtTime(v, t + s);
}

/**
 * Shared-context mixer graph. Engines hostIn() into source strip inputs;
 * strips feed buses / master; post-fader sends feed returns.
 */
export class DemoMixGraph {
  readonly ctx: AudioContext;
  readonly sources = new Map<string, SourceStrip>();
  readonly buses = new Map<string, BusNode>();
  readonly returns = new Map<string, ReturnNode>();
  readonly master: MasterNode;
  private readonly returnFx: { stop(): void }[] = [];

  constructor(ctx: AudioContext) {
    this.ctx = ctx;

    const masterIn = ctx.createGain();
    const masterFader = ctx.createGain();
    masterFader.gain.value = 0.85;
    masterIn.connect(masterFader);
    masterFader.connect(ctx.destination);
    this.master = {
      id: 'master',
      input: masterIn,
      fader: masterFader,
      out: masterFader,
      level: 0.85,
    };

    this.buses.set(
      'bus:drums',
      this.makeBus('bus:drums', true, masterIn),
    );
    this.buses.set(
      'bus:music',
      this.makeBus('bus:music', false, masterIn),
    );

    this.returns.set(
      'return:reverb',
      this.makeReturn('return:reverb', masterIn, 'reverb'),
    );
    this.returns.set(
      'return:delay',
      this.makeReturn('return:delay', masterIn, 'delay'),
    );

    for (const spec of DEMO_GRAPH) {
      if (spec.type !== 'source') continue;
      const busId = spec.out!;
      const bus = this.buses.get(busId);
      if (!bus) throw new Error(`missing bus ${busId}`);
      // Drums send to reverb; melodic sources send to delay (audible demo of both returns).
      const sendTarget =
        spec.id === 'source:drum-machine'
          ? this.returns.get('return:reverb')!.input
          : this.returns.get('return:delay')!.input;
      this.sources.set(
        spec.id,
        this.makeSource(spec.id, bus.input, sendTarget),
      );
    }

    // Bus post send: music → delay return (group/bus send demo).
    const music = this.buses.get('bus:music')!;
    const delayIn = this.returns.get('return:delay')!.input;
    music.send.connect(delayIn);
    music.send.gain.value = 0.15;
    music.sendLevel = 0.15;
  }

  private makeBus(id: string, lock: boolean, masterIn: GainNode): BusNode {
    const input = this.ctx.createGain();
    const fader = this.ctx.createGain();
    const send = this.ctx.createGain();
    const out = this.ctx.createGain();
    fader.gain.value = 0.9;
    send.gain.value = 0;
    input.connect(fader);
    fader.connect(out);
    fader.connect(send);
    out.connect(masterIn);
    return { id, lock, input, fader, send, out, level: 0.9, sendLevel: 0 };
  }

  private makeReturn(
    id: string,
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
      // Lightweight “room”: short multi-tap delays (no impulse fetch).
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
    return { id, input, wet, out, level: 0.7 };
  }

  private makeSource(
    id: string,
    busIn: AudioNode,
    sendTarget: AudioNode,
  ): SourceStrip {
    const input = this.ctx.createGain();
    const muteSolo = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();
    const fader = this.ctx.createGain();
    const send = this.ctx.createGain();
    const out = this.ctx.createGain();
    muteSolo.gain.value = 1;
    fader.gain.value = 0.75;
    send.gain.value = id === 'source:drum-machine' ? 0.25 : 0.2;
    pan.pan.value = 0;

    input.connect(muteSolo);
    muteSolo.connect(pan);
    pan.connect(fader);
    fader.connect(out);
    fader.connect(send);
    out.connect(busIn);
    send.connect(sendTarget);

    return {
      id,
      input,
      fader,
      pan,
      muteSolo,
      send,
      out,
      muted: false,
      solo: false,
      level: 0.75,
      panValue: 0,
      sendLevel: send.gain.value,
    };
  }

  sourceInput(id: string): GainNode {
    const s = this.sources.get(id);
    if (!s) throw new Error(`unknown source ${id}`);
    return s.input;
  }

  setLevel(id: string, level: number): void {
    const v = Math.min(1, Math.max(0, level));
    const src = this.sources.get(id);
    if (src) {
      src.level = v;
      ramp(src.fader.gain, v, this.ctx);
      return;
    }
    const bus = this.buses.get(id);
    if (bus) {
      bus.level = v;
      ramp(bus.fader.gain, v, this.ctx);
      return;
    }
    const ret = this.returns.get(id);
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

  setSend(id: string, level: number): void {
    const v = Math.min(1, Math.max(0, level));
    const src = this.sources.get(id);
    if (src) {
      src.sendLevel = v;
      ramp(src.send.gain, v, this.ctx);
      return;
    }
    const bus = this.buses.get(id);
    if (bus) {
      bus.sendLevel = v;
      ramp(bus.send.gain, v, this.ctx);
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

  /** Any soloed source → others silent; mute still wins. Never closes contexts. */
  applySoloMute(): void {
    const list = [...this.sources.values()];
    const anySolo = list.some((s) => s.solo);
    for (const s of list) {
      const audible = !s.muted && (!anySolo || s.solo);
      ramp(s.muteSolo.gain, audible ? 1 : 0, this.ctx, 0.01);
    }
  }

  dispose(): void {
    for (const fx of this.returnFx) fx.stop();
    this.returnFx.length = 0;
    try {
      this.master.fader.disconnect();
    } catch {
      /* */
    }
  }
}
