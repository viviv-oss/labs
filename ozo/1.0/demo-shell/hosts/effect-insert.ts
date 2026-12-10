/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Wraps an EffectDsp as an AudioInsert (engine voices → effect → master limiter).
 */
import type { AudioInsert } from '../../engines/synths/engine/types';
import type { EffectDef, EffectDsp } from '../../engines/effects/core';
import { DEMO_SHELL_SP_BUFFER, spBufferForNode } from '../script-processor-buffer';

export interface LiveInsert extends AudioInsert {
  dsp: EffectDsp;
  /** DEMO-SHELL ONLY */
  readonly demoShellOnly: true;
  stop(): void;
}

export function makeEffectInsert(
  ctx: AudioContext,
  def: EffectDef,
  mode?: number,
  bufferSize: number = DEMO_SHELL_SP_BUFFER,
): LiveInsert {
  const dsp = def.create(ctx.sampleRate);
  dsp.snap?.();
  if (mode !== undefined) dsp.setParam('mode', mode);
  const input = ctx.createGain();
  const output = ctx.createGain();
  const size = spBufferForNode(bufferSize);
  const sp = ctx.createScriptProcessor(size, 2, 2);
  const tmpL = new Float32Array(size);
  const tmpR = new Float32Array(size);
  sp.onaudioprocess = (ev) => {
    const n = ev.inputBuffer.length;
    const iL = ev.inputBuffer.getChannelData(0);
    const iR = ev.inputBuffer.getChannelData(1);
    const oL = ev.outputBuffer.getChannelData(0);
    const oR = ev.outputBuffer.getChannelData(1);
    tmpL.set(iL.subarray(0, n));
    tmpR.set(iR.subarray(0, n));
    dsp.process(tmpL, tmpR, n);
    for (let i = 0; i < n; i++) {
      oL[i] = tmpL[i]!;
      oR[i] = tmpR[i]!;
    }
  };
  input.connect(sp);
  sp.connect(output);
  return {
    input,
    output,
    dsp,
    demoShellOnly: true,
    stop() {
      sp.onaudioprocess = null;
      try { input.disconnect(); } catch { /* */ }
      try { sp.disconnect(); } catch { /* */ }
      dsp.reset();
    },
  };
}
