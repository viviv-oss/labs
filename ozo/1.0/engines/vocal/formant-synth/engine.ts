// VoxEngine: the vox synth behind the shared SynthEngine interface (modules/synths/engine/types.ts), so a page can
// drive it like the other synths. It sits beside PolyEngine rather than extending it: PolyEngine gives each note its
// own nodes, while vox runs every voice, the chop effects and the limiter inside one AudioWorklet (VoxSynth), so
// the choir copies, stutter, gate and mono legato can see each other. It reuses the core's Master (volume, safety
// limiter, analyser) and the param schema. Presets are the 51 styles.
import { Master } from '../../synths/engine/master';
import { type ParamSpec, type Preset, type SynthEngine, clamp, defaults, fit } from '../../synths/engine/types';
import { STYLES } from './data.gen';
import type { VoxMessage } from './processor';
import { PARAMS, controlValue, isVoiceParam, styleValues, voiceValue } from './params';
import { parseSyllableField } from './vowelSpace';
import type { StyleJson, VoiceParams } from './dsp/types';
import type { SynthControls } from './dsp/synth';
import processorUrl from './processor.ts?worker&url';

export interface VoxLevel { rms: number; peak: number; voices: number }

export class VoxEngine implements SynthEngine {
  readonly id = 'vox';
  readonly name = 'vovov';
  readonly params: readonly ParamSpec[] = PARAMS;
  readonly styles: readonly StyleJson[] = STYLES;
  readonly presets: readonly Preset[] = STYLES.map((s) => ({ name: s.id, values: styleValues(s) }));

  private ctx: AudioContext | null = null;
  private master: Master | null = null;
  private node: AudioWorkletNode | null = null;
  private values: Record<string, number> = defaults(PARAMS);
  private style: StyleJson = STYLES[0]!;
  private syllables: string[] = [];
  private ownSyl = false;
  private pad: number[] | null = null;
  private volume = 0.7;
  private bendSemis = 0;
  private queue: VoxMessage[] = [];
  private resolveReady!: () => void;
  readonly ready: Promise<void> = new Promise((r) => { this.resolveReady = r; });
  /** The worklet's latest level report. */
  level: VoxLevel = { rms: 0, peak: 0, voices: 0 };
  onLevel: ((l: VoxLevel) => void) | null = null;
  onError: ((message: string) => void) | null = null;

  constructor() { this.loadStyle(this.style.id); }

  get analyser(): AnalyserNode | null { return this.master?.analyser ?? null; }
  get context(): AudioContext | null { return this.ctx; }
  get currentStyle(): StyleJson { return this.style; }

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
      const ctx = this.host?.ctx ?? new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = new Master(ctx, this.volume, this.host?.dest);
      void ctx.audioWorklet.addModule(processorUrl).then(() => {
        const node = new AudioWorkletNode(ctx, 'vox-synth', { numberOfInputs: 0, outputChannelCount: [2] });
        node.port.onmessage = (e: MessageEvent) => {
          const m = e.data as { type: string; rms?: number; peak?: number; voices?: number; message?: string };
          if (m.type === 'level') { this.level = { rms: m.rms ?? 0, peak: m.peak ?? 0, voices: m.voices ?? 0 }; this.onLevel?.(this.level); }
          else if (m.type === 'error') { console.error('vox:', m.message); this.onError?.(m.message ?? ''); }
        };
        if (this.master) node.connect(this.master.input);
        this.node = node;
        this.syncAll();
        for (const m of this.queue) node.port.postMessage(m);
        this.queue = [];
        this.resolveReady();
      }, (err: unknown) => console.error('vox: could not start', err));
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private send(m: VoxMessage): void {
    if (this.node) this.node.port.postMessage(m);
    else if (m.type === 'on' || m.type === 'off' || m.type === 'alloff') this.queue.push(m);
  }

  /** Everything the worklet needs to match the page: the style, then every value on top. */
  private syncAll(): void {
    this.send({ type: 'style', style: this.style });
    const voice: Partial<VoiceParams> = {};
    const controls: Partial<SynthControls> = {};
    for (const p of PARAMS) {
      const v = this.values[p.id]!;
      if (isVoiceParam(p.id)) Object.assign(voice, voiceValue(p.id, v)); else Object.assign(controls, controlValue(p.id, v));
    }
    this.send({ type: 'params', values: voice });
    this.send({ type: 'controls', values: controls });
    if (this.bendSemis) this.send({ type: 'bend', semis: this.bendSemis });
    if (this.pad) this.send({ type: 'pad', F: this.pad });
    else this.send({ type: 'syllables', list: this.syllables, own: this.ownSyl });
  }

  noteOn(note: number, velocity = 0.8): void {
    this.start();
    this.send({ type: 'on', key: note, vel: clamp(velocity, 0, 1) });
  }

  noteOff(note: number): void { this.send({ type: 'off', key: note }); }

  allOff(): void { this.queue = []; this.send({ type: 'alloff' }); }

  /** Disconnect the vox worklet and master. The worklet node stays for the silent re-host. */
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
    try { this.node?.connect(this.master.input); } catch { /* */ }
  }

  /** Pitch bend in semitones (a wheel) for every voice. */
  pitchBend(semitones: number): void {
    this.bendSemis = clamp(semitones, -24, 24);
    this.send({ type: 'bend', semis: this.bendSemis });
  }

  setParam(id: string, value: number): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) throw new Error(`vox: no param ${id}`);
    const v = fit(spec, value);
    this.values[id] = v;
    if (isVoiceParam(id)) this.send({ type: 'params', values: voiceValue(id, v) });
    else this.send({ type: 'controls', values: controlValue(id, v) });
  }

  getParam(id: string): number {
    const v = this.values[id];
    if (v === undefined) throw new Error(`vox: no param ${id}`);
    return v;
  }

  /** Loads a style by id (the presets are the styles): its voice settings, tempo, mix and syllables. */
  loadStyle(id: string): void {
    const st = STYLES.find((s) => s.id === id);
    if (!st) throw new Error(`vox: no style ${id}`);
    this.style = st;
    const keep = { mode: this.values['chop.mode']!, len: this.values['chop.length']! };
    this.values = { ...defaults(PARAMS), ...styleValues(st), 'chop.mode': keep.mode, 'chop.length': keep.len };
    this.syllables = st.pattern.syllables?.length ? [...st.pattern.syllables] : ['ah'];
    this.ownSyl = false;
    this.pad = null;
    if (this.node) this.syncAll();
  }

  loadPreset(name: string): void { this.loadStyle(name); }

  /** The syllable field. Returns the error, or null when every syllable is known (and sent). */
  setSyllables(text: string): string | null {
    const { list, error } = parseSyllableField(text);
    if (error) return error;
    this.syllables = list;
    this.ownSyl = true;
    this.pad = null;
    this.send({ type: 'syllables', list, own: true });
    return null;
  }

  get syllableList(): readonly string[] { return this.syllables; }

  /** Sing the vowel pad's point (F1..F5 Hz, male table); sounding notes move to it. */
  setPad(F: number[]): void {
    this.pad = F;
    this.send({ type: 'pad', F });
  }

  setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.master?.setVolume(this.volume);
  }
}
