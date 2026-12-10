// Physical-modelling synth: plucked string, modal bank, or bowed/blown waveguide in a per-voice worklet,
// then a GainNode ADSR shared with other PolyEngine voices.
import { releaseTail, scheduleAttack, scheduleRelease } from '../engine/adsr';
import { PolyEngine, type Voice } from '../engine/poly';
import { midiToHz } from '../engine/types';
import { PARAMS, PRESETS } from './params';

const PROCESSOR_URL = new URL('./processor.js', import.meta.url);

/** Headroom per voice (core peaks ~0.4–0.9 by model). */
export const VOICE_PEAK = 0.3;

export class PhysicalSynth extends PolyEngine {
  readonly id = 'physical-synth';
  readonly name = 'Physical';
  readonly params = PARAMS;
  readonly presets = PRESETS;
  private seed = 1;

  constructor(voices = 10) {
    super(voices);
    this.init();
  }

  protected ampEnv() { return this.env('amp'); }

  protected async prepare(ctx: AudioContext): Promise<void> {
    await ctx.audioWorklet.addModule(PROCESSOR_URL.href);
  }

  protected makeVoice(ctx: AudioContext, dest: AudioNode, note: number, velocity: number, t: number): Voice {
    const node = new AudioWorkletNode(ctx, 'physical-voice', {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: { freq: midiToHz(note), velocity, values: { ...this.values }, seed: this.seed++ },
    });
    const amp = ctx.createGain();
    amp.gain.value = 0;
    node.connect(amp).connect(dest);
    const env = this.env('amp');
    const peak = VOICE_PEAK * (0.45 + 0.55 * velocity);
    scheduleAttack(amp.gain, env, t, peak);
    let done = false;
    const finish = (at: number) => {
      if (done) return;
      done = true;
      const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 30;
      setTimeout(() => {
        node.port.postMessage({ type: 'end' });
        node.disconnect();
        amp.disconnect();
      }, ms);
    };
    return {
      release: (at) => {
        node.port.postMessage({ type: 'release', seconds: env.release });
        scheduleRelease(amp.gain, env, t, at, peak);
        finish(at + releaseTail(env));
      },
      kill: (at) => {
        amp.gain.cancelScheduledValues(at);
        amp.gain.setTargetAtTime(0, at, 0.0015);
        finish(at + 0.012);
      },
      update: (id, value) => {
        if (id.startsWith('amp.')) return;
        node.port.postMessage({ type: 'set', id, value });
      },
    };
  }
}
