// tumut, the drum machine (code name drums): thirteen synthesized voices in one AudioWorklet (processor.js), a step sequencer that runs on
// its own transport or follows an outside clock, and original kits. It meets the shared SynthEngine contract, so
// noteOn plays the GM drum map; `trigger(voice, time, velocity)` is the direct way in for Generate and other hosts.
import { Master } from '../../../synths/engine/master';
import { type AudioInsert, type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../../../synths/engine/types';
import { gmVoice } from './gm';
import { KITS, type Kit } from './kits';
import { PARAMS, VOICE_IDS, voiceValues } from './params';
import type { VoiceId } from './processor.js';
import { type Pattern, Sequencer, type Step, emptyPattern, parsePattern, stepSeconds } from './sequencer';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
/** The transport schedules this far ahead, waking every 25 ms. */
export const LOOKAHEAD = 0.12;

export interface StepEvent { step: number; link: number; pattern: string; n: number }

export class DrumMachine implements SynthEngine {
  readonly id = 'drums';
  readonly name = 'tumut';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly presets: readonly Preset[] = KITS.map((k) => ({ name: k.name, values: k.values }));
  readonly kits: readonly Kit[] = KITS;

  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private volume = 0.7;
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  private pending: { voice: VoiceId; time: number | undefined; vel: number }[] = [];
  private pendingInsert: AudioInsert | null = null;

  /** The sequencer: patterns by name, the chain, bpm, swing, accent. Edit it through the methods below. */
  readonly seq: Sequencer;
  kit: Kit;
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextTime = 0;
  private n = 0;
  /** Bumped on stop, so step callbacks already in flight don't light the grid after it. */
  private gen = 0;
  /** Called as each step starts sounding (own transport or outside clock). */
  onStep: ((e: StepEvent) => void) | null = null;
  /** Called on every hit as it is scheduled (pads, MIDI, sequencer), for pad lights. */
  onHit: ((voice: VoiceId, vel: number, delay: number) => void) | null = null;

  constructor(kit: Kit = KITS[0]!) {
    this.kit = kit;
    this.seq = new Sequencer({}, [], { bpm: kit.bpm, swing: kit.swing, accent: 0.25 });
    this.loadKit(kit.name);
  }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get playing(): boolean { return this.timer !== null; }

  private host: { ctx: AudioContext; dest: AudioNode } | null = null;

  /**
   * Play inside a shared AudioContext into `dest` (channel strip / bus), matching PolyEngine.hostIn.
   * Labs demo DAW / multi-source hosts call this before start().
   */
  hostIn(ctx: AudioContext, dest: AudioNode): void {
    if (this.ctx) throw new Error(`${this.name}: already started; host it before start()`);
    this.host = { ctx, dest };
  }

  start(): AudioContext {
    if (!this.ctx) {
      const ctx = (this.ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' }));
      this.master = new Master(ctx, this.volume, this.host?.dest);
      if (this.pendingInsert) this.master.setInsert(this.pendingInsert);
      void ctx.audioWorklet.addModule(PROCESSOR_URL.href).then(() => {
        this.node = new AudioWorkletNode(ctx, 'drum-core', { numberOfInputs: 0, outputChannelCount: [2] });
        if (this.master) this.node.connect(this.master.input);
        this.sendAll();
        this.resolveReady();
        for (const p of this.pending) this.trigger(p.voice, p.time, p.vel);
        this.pending = [];
      }, (err: unknown) => console.error(`${this.name}: could not start`, err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** A kit pan map from modules/space (drummer or audience view); null keeps each voice's own pan. */
  private panMap: Readonly<Record<string, number>> | null = null;
  setPanMap(map: Readonly<Record<string, number>> | null): void {
    this.panMap = map;
    this.sendAll();
  }
  private voice(v: VoiceId) {
    const p = voiceValues(this.values, v);
    const m = this.panMap?.[v];
    return m === undefined ? p : { ...p, pan: m };
  }

  private sendAll(): void {
    VOICE_IDS.forEach((v, i) => this.node?.port.postMessage({ type: 'params', voice: i, p: this.voice(v) }));
    this.node?.port.postMessage(this.mixMessage());
  }

  private mixMessage() {
    return { type: 'mix', drive: this.values['mix.drive'], crush: this.values['mix.crush'], model: this.values['mix.model'] };
  }

  /** Effects between the voices and the limiter. Kept if called before start(). */
  setInsert(insert: AudioInsert | null): void {
    this.pendingInsert = insert;
    this.master?.setInsert(insert);
  }

  /** Play a voice at AudioContext time `time` (now if left out), velocity 0..1. Works before ready: it waits. */
  trigger(voice: VoiceId | number, time?: number, velocity = 0.8): void {
    const v = typeof voice === 'number' ? VOICE_IDS[voice] : voice;
    if (!v) return;
    const ctx = this.start();
    if (ctx.state !== 'running') {
      void ctx.resume().then(() => { if (this.ctx?.state === 'running') this.trigger(v, time, velocity); });
      return;
    }
    if (!this.node) { this.pending.push({ voice: v, time, vel: velocity }); return; }
    const at = Math.max(ctx.currentTime + 0.003, time ?? 0);
    this.node.port.postMessage({ type: 'hit', frame: Math.round(at * ctx.sampleRate), voice: VOICE_IDS.indexOf(v), vel: clamp(velocity, 0, 1) });
    this.onHit?.(v, velocity, at - ctx.currentTime);
  }

  noteOn(note: number, velocity = 0.8): void {
    const v = gmVoice(note);
    if (v) this.trigger(v, undefined, velocity);
  }
  /** Drums are one-shots: note-off does nothing. */
  noteOff(_note: number): void {}

  /** Stop the transport and fade every sounding voice out over 5 ms. */
  allOff(): void {
    this.stop();
    this.node?.port.postMessage({ type: 'clear' });
  }

  /** Disconnect the drum worklet and master. The worklet node stays so the next host can reconnect it. */
  releaseGraph(): void {
    this.allOff();
    try { this.node?.disconnect(); } catch { /* */ }
    this.master?.release();
    this.master = null;
  }

  /** Silent master into `dest`, same worklet. */
  rehost(dest: AudioNode): void {
    if (!this.ctx) return;
    this.host = { ctx: this.ctx, dest };
    this.master = new Master(this.ctx, this.volume, dest);
    if (this.pendingInsert) this.master.setInsert(this.pendingInsert);
    try { this.node?.connect(this.master.input); } catch { /* */ }
  }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`${this.name}: no param ${id}`);
    this.values[id] = fit(spec, value);
    const [v] = id.split('.') as [string];
    if (v === 'mix') this.node?.port.postMessage(this.mixMessage());
    else this.node?.port.postMessage({ type: 'params', voice: VOICE_IDS.indexOf(v as VoiceId), p: this.voice(v as VoiceId) });
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`${this.name}: no param ${id}`);
    return v;
  }

  /** A preset is a kit's sound only (voices and mix); loadKit also brings its patterns, tempo and swing. */
  loadPreset(name: string): void {
    const kit = KITS.find((k) => k.name === name);
    if (!kit) throw new Error(`${this.name}: no kit ${name}`);
    const next = { ...defaults(PARAMS), ...kit.values };
    for (const spec of PARAMS) this.values[spec.id] = fit(spec, next[spec.id]!);
    this.sendAll();
  }

  loadKit(name: string): void {
    this.loadPreset(name);
    const kit = KITS.find((k) => k.name === name)!;
    this.kit = kit;
    this.seq.patterns = Object.fromEntries(Object.entries(kit.patterns).map(([n, t]) => [n, parsePattern(n, t)]));
    this.seq.chain = [...kit.chain];
    this.seq.settings = { ...this.seq.settings, bpm: kit.bpm, swing: kit.swing };
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }

  // ---- the sequencer ----

  /** Outside clock: play absolute step `n`, its straight-grid start at AudioContext time `time`. */
  clock(n: number, time: number): void {
    for (const h of this.seq.hitsAt(n, time)) this.trigger(h.voice, h.time, h.vel);
    const at = this.seq.locate(n);
    if (this.onStep && this.ctx) {
      const cb = this.onStep, e = { ...at, n }, gen = this.gen;
      setTimeout(() => { if (gen === this.gen) cb(e); }, Math.max(0, (time - this.ctx!.currentTime) * 1000));
    }
  }

  /** Own transport: from the top of the chain. */
  play(): void {
    const ctx = this.start();
    if (this.timer) return;
    this.n = 0;
    this.nextTime = ctx.currentTime + 0.06;
    const pump = () => {
      const c = this.ctx;
      if (!c || !this.node) return;
      while (this.nextTime < c.currentTime + LOOKAHEAD) {
        this.clock(this.n, this.nextTime);
        this.nextTime += stepSeconds(this.seq.settings.bpm);
        this.n++;
      }
    };
    this.timer = setInterval(pump, 25);
    void this.ready.then(pump);
  }

  /** Stop the transport. Sounding hits ring out (and any already sent, at most the 120 ms lookahead). */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.gen++;
  }

  setBpm(bpm: number): void { this.seq.settings = { ...this.seq.settings, bpm: clamp(bpm, 40, 300) }; }
  setSwing(swing: number): void { this.seq.settings = { ...this.seq.settings, swing: clamp(swing, 0.5, 0.75) }; }
  setAccent(a: number): void { this.seq.settings = { ...this.seq.settings, accent: clamp(a, 0, 1) }; }
  setChain(chain: string[]): void { this.seq.chain = chain.filter((c) => this.seq.patterns[c]); }

  pattern(name: string): Pattern {
    return (this.seq.patterns[name] ??= emptyPattern(name, 16));
  }

  /** Change one step (merge). */
  setStep(pattern: string, voice: VoiceId, step: number, s: Partial<Step>): void {
    const lane = this.pattern(pattern).lanes[voice];
    if (step < 0 || step >= lane.length) return;
    lane[step] = { ...lane[step]!, ...s };
  }

  /** 16 or 32 steps: growing repeats the first half, shrinking keeps the start. */
  setLength(pattern: string, length: number): void {
    const p = this.pattern(pattern);
    for (const v of VOICE_IDS) {
      const lane = p.lanes[v];
      p.lanes[v] = Array.from({ length }, (_, i) => ({ ...(lane[i % lane.length] ?? lane[0]!) }));
    }
    p.length = length;
  }

  mute(voice: VoiceId, on: boolean): void { if (on) this.seq.muted.add(voice); else this.seq.muted.delete(voice); }
}
