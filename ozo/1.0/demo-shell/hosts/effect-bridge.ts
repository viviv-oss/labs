/** Live bridge: dry stereo → EffectDsp.process → destination (ScriptProcessor; demo-only). */
import type { EffectDsp } from '../../engines/effects/core';

export interface EffectBridge {
  ctx: AudioContext;
  dsp: EffectDsp;
  /** Dry source node (oscillator, noise, buffer). */
  source: AudioNode;
  stop(): void;
  setMix(wet: number): void;
}

export function startEffectBridge(ctx: AudioContext, dsp: EffectDsp, source: AudioNode): EffectBridge {
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  dry.gain.value = 0.35;
  wet.gain.value = 0.65;
  source.connect(dry);

  const sp = ctx.createScriptProcessor(256, 2, 2);
  const silent = ctx.createGain();
  silent.gain.value = 0;
  // Keep processor alive in graph
  silent.connect(sp);
  source.connect(sp);

  const tmpL = new Float32Array(256);
  const tmpR = new Float32Array(256);

  sp.onaudioprocess = (ev) => {
    const iL = ev.inputBuffer.getChannelData(0);
    const iR = ev.inputBuffer.getChannelData(1);
    const oL = ev.outputBuffer.getChannelData(0);
    const oR = ev.outputBuffer.getChannelData(1);
    const n = ev.inputBuffer.length;
    tmpL.set(iL.subarray(0, n));
    tmpR.set(iR.subarray(0, n));
    dsp.process(tmpL, tmpR, n);
    for (let i = 0; i < n; i++) {
      oL[i] = tmpL[i]!;
      oR[i] = tmpR[i]!;
    }
  };

  const out = ctx.createGain();
  dry.connect(out);
  sp.connect(wet);
  wet.connect(out);
  out.connect(ctx.destination);

  return {
    ctx,
    dsp,
    source,
    stop() {
      try {
        if ('stop' in source && typeof (source as OscillatorNode).stop === 'function') {
          (source as OscillatorNode).stop();
        }
      } catch { /* */ }
      try { source.disconnect(); } catch { /* */ }
      try { sp.disconnect(); } catch { /* */ }
      try { dry.disconnect(); } catch { /* */ }
      try { wet.disconnect(); } catch { /* */ }
      try { out.disconnect(); } catch { /* */ }
      try { silent.disconnect(); } catch { /* */ }
      sp.onaudioprocess = null;
      dsp.reset();
      if (ctx.state !== 'closed') void ctx.close().catch(() => {});
    },
    setMix(w: number) {
      const x = Math.min(1, Math.max(0, w));
      wet.gain.value = x;
      dry.gain.value = 1 - x * 0.5;
    },
  };
}

/** Simple saw probe for hearing filters/delays. */
export function makeProbe(ctx: AudioContext, hz = 220): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = 'sawtooth';
  o.frequency.value = hz;
  o.start();
  return o;
}
