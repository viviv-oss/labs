// The additive synth: up to 32 sine partials per voice from two drawn spectra, morphed by an envelope (all partials
// together, or each on its own curve), with odd/even balance, brightness tilt and inharmonic stretch. No partial
// is ever played above Nyquist.
// Why a worklet: 32 OscillatorNodes and gains per voice would mean hundreds of nodes for a chord and no way to
// morph a whole spectrum in one step; one small worklet per voice adds the partials itself (processor.js).
import { releaseTail } from '../engine/adsr';
import { cutNow } from '../engine/chain';
import { PolyEngine, type Voice } from '../engine/poly';
import { ampAdsr, compilePatch } from './patch';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);
/** Headroom per voice: the core's output peaks at 1. */
export const VOICE_PEAK = 0.24;

export class AdditiveSynth extends PolyEngine {
  readonly id = 'additive';
  readonly name = 'humuh';
  readonly params = PARAMS;
  readonly presets = PRESETS;

  constructor(voices = 12) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return ampAdsr(this.values); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
  }

  /** Sets a whole spectrum at once (the demo's drawing), one change per voice instead of 32. */
  setSpectrum(side: 'a' | 'b', values: readonly number[]): void {
    values.forEach((v, i) => { const id = `${side}.${i + 1}`; if (this.params.some((p) => p.id === id)) this.values[id] = Math.min(1, Math.max(0, v)); });
    for (const push of this.voices) push();
  }

  private voices = new Set<() => void>();

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const node = new AudioWorkletNode(ctx, 'additive-voice', {
      numberOfInputs: 0, outputChannelCount: [1], processorOptions: { patch: compilePatch(this.values, note, velocity), start: t },
    });
    const amp = ctx.createGain();
    amp.gain.value = VOICE_PEAK;
    node.connect(amp).connect(dest);
    const gate = node.parameters.get('gate')!;
    const push = () => node.port.postMessage({ type: 'patch', patch: compilePatch(this.values, note, velocity) });
    this.voices.add(push);
    let done = false;
    const finish = (at: number) => {
      if (done) return;
      done = true;
      setTimeout(() => { this.voices.delete(push); node.port.postMessage({ type: 'end' }); node.disconnect(); amp.disconnect(); }, Math.max(0, (at - ctx.currentTime) * 1000) + 30);
    };
    return {
      release: (at) => { gate.setValueAtTime(0, at); finish(at + releaseTail(ampAdsr(this.values))); },
      kill: (at) => { amp.gain.cancelScheduledValues(at); amp.gain.setTargetAtTime(0, at, 0.0015); finish(at + 0.012); },
      disconnect: () => {
        this.voices.delete(push);
        try { node.port.postMessage({ type: 'end' }); } catch { /* */ }
        cutNow([node, amp]);
      },
      update: push,
    };
  }
}
