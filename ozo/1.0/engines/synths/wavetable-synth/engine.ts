// The wavetable synth: one table-scanning oscillator (an AudioWorklet reading mipmapped tables, see processor.js),
// then the shared low-pass and envelopes. The filter envelope can also push the table position (Pos env).
// Why a worklet: table scanning means crossfading between frames continuously. Built-in PeriodicWaves can't morph
// between shapes, and crossfading many of them per voice is heavy; a worklet reads the frames directly, and our own
// mip levels keep each note free of aliasing.
import { scheduleAttack, scheduleRelease } from '../engine/adsr';
import { BendGroup } from '../engine/bend';
import { cutNow, filterAmpVoice } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS } from './params';
import { FRAMES, LEVELS, SIZE, getTable } from './tables';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);

export class WavetableSynth extends PolyEngine {
  readonly id = 'wavetable';
  readonly name = 'Wavetable';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  /** The pitch wheel (see engine/bend.ts). */
  readonly bend = new BendGroup();
  private loader: AudioWorkletNode | null = null;
  private sent = new Set<string>();

  constructor(voices = 12) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  pitchBend(semitones: number): void { this.bend.set(semitones, this.context?.currentTime ?? 0); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
    this.loader = new AudioWorkletNode(ctx, 'wavetable-voice', { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { loader: true } });
    await this.sendTable(this.values['wt.table']!);
  }

  /** Sends a table to the audio thread once (a copy: the page keeps its own for the display). */
  private sendTable(index: number): Promise<void> {
    const table = getTable(index);
    if (!this.loader || this.sent.has(table.id)) return Promise.resolve();
    this.sent.add(table.id);
    const loader = this.loader;
    return new Promise((resolve) => {
      const done = (e: MessageEvent) => { if (e.data?.type === 'stored' && e.data.id === table.id) { loader.port.removeEventListener('message', done); resolve(); } };
      loader.port.addEventListener('message', done);
      loader.port.start();
      const data = table.data.slice();
      loader.port.postMessage({ type: 'table', id: table.id, frames: FRAMES, levels: LEVELS, size: SIZE, data }, [data.buffer]);
    });
  }

  setParam(id: string, value: number): void {
    super.setParam(id, value);
    if (id === 'wt.table') void this.sendTable(this.values[id]!);
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const v = this.values;
    const filt = this.env('filt');
    const node = new AudioWorkletNode(ctx, 'wavetable-voice', {
      numberOfInputs: 0, outputChannelCount: [1], processorOptions: { table: getTable(v['wt.table']!).id },
    });
    const freq = node.parameters.get('frequency')!;
    const pos = node.parameters.get('position')!;
    const hz = (oct: number, fine: number) => midiToHz(note + 12 * oct + fine / 100 + this.bend.semis);
    freq.setValueAtTime(hz(v['wt.oct']!, v['wt.fine']!), t);
    let base = v['wt.position']!, depth = v['wt.posEnv']!;
    scheduleAttack(pos, filt, t, depth, base);
    const unfollow = this.bend.follow((_semis, at) => freq.setTargetAtTime(hz(this.values['wt.oct']!, this.values['wt.fine']!), at, 0.005));
    const { input, voice } = filterAmpVoice(ctx, dest, {
      cutoff: v['filter.cutoff']!, res: v['filter.res']!, envOct: v['filter.env']!, amp: this.env('amp'), filt, velocity,
    }, t, (at) => {
      unfollow();
      setTimeout(() => { node.port.postMessage({ type: 'end' }); node.disconnect(); }, Math.max(0, (at - ctx.currentTime) * 1000) + 20);
    }, (id, value, at) => {
      if (id === 'wt.position') { base = value; pos.cancelScheduledValues(at); pos.setTargetAtTime(base + depth * filt.sustain, at, 0.01); }
      else if (id === 'wt.posEnv') depth = value;
      else if (id === 'wt.oct' || id === 'wt.fine') freq.setTargetAtTime(hz(this.values['wt.oct']!, this.values['wt.fine']!), at, 0.005);
      else if (id === 'wt.table') node.port.postMessage({ type: 'use', id: getTable(value).id });
    });
    node.connect(input);
    const prev = voice.disconnect?.bind(voice);
    voice.disconnect = () => {
      try { node.port.postMessage({ type: 'end' }); } catch { /* */ }
      cutNow([node]);
      prev?.();
    };
    const release = voice.release;
    voice.release = (at) => { scheduleRelease(pos, filt, t, at, depth, base); release(at); };
    return voice;
  }
}
