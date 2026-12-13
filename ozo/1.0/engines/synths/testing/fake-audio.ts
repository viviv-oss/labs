// Test helpers for synth engines: a fake AudioContext just deep enough to run a PolyEngine's voice plumbing in Bun
// (no sound; it records what was scheduled), and plain measurements on rendered buffers.

export type ParamEvent = [kind: string, value: number, time: number];

export class FakeParam {
  value: number;
  events: ParamEvent[] = [];
  constructor(v = 0) { this.value = v; }
  setValueAtTime(v: number, t: number) { this.events.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.events.push(['ramp', v, t]); return this; }
  setTargetAtTime(v: number, t: number, _c: number) { this.events.push(['target', v, t]); return this; }
  cancelScheduledValues(t: number) { this.events.push(['cancel', 0, t]); return this; }
  cancelAndHoldAtTime(t: number) { this.events.push(['hold', 0, t]); return this; }
}

class FakeNode {
  connected: unknown[] = [];
  connect<T>(n: T): T { this.connected.push(n); return n; }
  disconnect(dest?: unknown) {
    if (arguments.length === 0) this.connected = [];
    else this.connected = this.connected.filter((n) => n !== dest);
  }
}

export class FakeGain extends FakeNode { gain = new FakeParam(1); }

export class FakeWorkletNode extends FakeNode {
  static created: FakeWorkletNode[] = [];
  messages: any[] = [];
  parameters: Map<string, FakeParam>;
  port = { postMessage: (m: unknown) => { this.messages.push(m); }, addEventListener() {}, removeEventListener() {}, start() {} };
  constructor(readonly ctx: FakeContext, readonly name: string, readonly options: any) {
    super();
    this.parameters = new Map(['gate', 'frequency', 'position'].map((k) => [k, new FakeParam(1)]));
    FakeWorkletNode.created.push(this);
  }
}

export class FakeContext {
  currentTime = 0;
  sampleRate = 48000;
  state = 'running';
  destination = new FakeNode();
  gains: FakeGain[] = [];
  audioWorklet = { addModule: async (_url: string) => {} };
  resume() {
    return Promise.resolve().then(() => { this.state = 'running'; });
  }
  createGain() { const g = new FakeGain(); this.gains.push(g); return g; }
  createBiquadFilter() {
    return Object.assign(new FakeNode(), {
      type: 'lowpass',
      frequency: new FakeParam(350),
      Q: new FakeParam(1),
      detune: new FakeParam(0),
      gain: new FakeParam(0),
    });
  }
  createOscillator() {
    return Object.assign(new FakeNode(), {
      type: 'sawtooth',
      frequency: new FakeParam(440),
      detune: new FakeParam(0),
      start() {},
      stop() {},
    });
  }
  createStereoPanner() {
    return Object.assign(new FakeNode(), { pan: new FakeParam(0) });
  }
  createDynamicsCompressor() {
    return Object.assign(new FakeNode(), { threshold: new FakeParam(), knee: new FakeParam(), ratio: new FakeParam(), attack: new FakeParam(), release: new FakeParam() });
  }
  createAnalyser() { return Object.assign(new FakeNode(), { fftSize: 2048, getFloatTimeDomainData() {} }); }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const chans = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      length,
      sampleRate,
      numberOfChannels: channels,
      duration: length / sampleRate,
      getChannelData: (i: number) => chans[i]!,
    };
  }
  createBufferSource() {
    return Object.assign(new FakeNode(), {
      buffer: null as unknown,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: new FakeParam(1),
      start() {},
      stop() {},
    });
  }
}

/** Installs the fakes on globalThis (AudioContext, AudioWorkletNode) and returns the context engines will get. */
export function installFakeAudio(): { ctx: () => FakeContext; nodes: FakeWorkletNode[] } {
  let last: FakeContext | null = null;
  FakeWorkletNode.created = [];
  const g = globalThis as any;
  g.AudioContext = class { constructor() { last = new FakeContext(); return last; } };
  g.AudioWorkletNode = FakeWorkletNode;
  return { ctx: () => last!, nodes: FakeWorkletNode.created };
}

/** Lets the engine's prepare() promise settle. */
export const settle = () => new Promise((r) => setTimeout(r, 0));

/** Frequency from upward zero crossings with linear interpolation, ignoring the first `skip` samples. */
export function zeroCrossingHz(buf: Float32Array, sr: number, skip = 0): number {
  let first = -1, last = -1, count = 0;
  for (let i = Math.max(1, skip); i < buf.length; i++) {
    const a = buf[i - 1]!, b = buf[i]!;
    if (a < 0 && b >= 0) {
      const t = i - 1 + a / (a - b);
      if (first < 0) first = t; else count++;
      last = t;
    }
  }
  return count > 0 ? (count * sr) / (last - first) : 0;
}

export function stats(buf: Float32Array, from = 0, to = buf.length) {
  let sum = 0, sq = 0, peak = 0, jump = 0, nan = 0;
  for (let i = from; i < to; i++) {
    const x = buf[i]!;
    if (!Number.isFinite(x)) { nan++; continue; }
    sum += x; sq += x * x; peak = Math.max(peak, Math.abs(x));
    if (i > from) jump = Math.max(jump, Math.abs(x - buf[i - 1]!));
  }
  const n = Math.max(1, to - from);
  return { mean: sum / n, rms: Math.sqrt(sq / n), peak, jump, nan };
}
