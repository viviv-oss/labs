/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Wraps an EffectDsp as an AudioInsert (engine voices → effect → master limiter).
 *
 * Session load path uses `bypass: true` (dry GainNode pass-through, no ScriptProcessor /
 * AudioWorklet). Stopping an SP insert without restoring the dry Master path leaves a
 * dead insert in-circuit — always call `detachLiveInsert` (setInsert(null) then stop).
 */
import type { AudioInsert, SynthEngine } from '../../engines/synths/engine/types';
import type { EffectDef, EffectDsp } from '../../engines/effects/core';
import { DEMO_SHELL_SP_BUFFER, spBufferForNode } from '../script-processor-buffer';

export interface LiveInsert extends AudioInsert {
  dsp: EffectDsp;
  /** DEMO-SHELL ONLY */
  readonly demoShellOnly: true;
  /** True when input is wired straight to output (no ScriptProcessor). */
  readonly bypass: boolean;
  stop(): void;
}

export interface MakeEffectInsertOpts {
  bufferSize?: number;
  /**
   * Dry pass-through: no ScriptProcessor / no DSP audio. Keeps EffectDsp for param UI only.
   * Prefer for Session under track load (SP inserts choke the main/audio thread).
   */
  bypass?: boolean;
}

function resolveOpts(
  bufferSizeOrOpts: number | MakeEffectInsertOpts | undefined,
): Required<MakeEffectInsertOpts> {
  if (typeof bufferSizeOrOpts === 'number' || bufferSizeOrOpts === undefined) {
    return {
      bufferSize: bufferSizeOrOpts ?? DEMO_SHELL_SP_BUFFER,
      bypass: false,
    };
  }
  return {
    bufferSize: bufferSizeOrOpts.bufferSize ?? DEMO_SHELL_SP_BUFFER,
    bypass: bufferSizeOrOpts.bypass ?? false,
  };
}

/**
 * Restore engine dry path, then tear down the insert nodes.
 * Calling `insert.stop()` alone leaves Master routed through a dead SP → silence
 * while strip/master meters (other taps) can still look alive.
 */
export function detachLiveInsert(
  engine: Pick<SynthEngine, 'setInsert'> | null | undefined,
  insert: LiveInsert | null | undefined,
): void {
  try {
    engine?.setInsert?.(null);
  } catch {
    /* */
  }
  try {
    insert?.stop();
  } catch {
    /* */
  }
}

export function makeEffectInsert(
  ctx: AudioContext,
  def: EffectDef,
  mode?: number,
  bufferSizeOrOpts: number | MakeEffectInsertOpts = DEMO_SHELL_SP_BUFFER,
): LiveInsert {
  const opts = resolveOpts(bufferSizeOrOpts);
  const dsp = def.create(ctx.sampleRate);
  dsp.snap?.();
  if (mode !== undefined) dsp.setParam('mode', mode);
  const input = ctx.createGain();
  const output = ctx.createGain();

  if (opts.bypass) {
    input.connect(output);
    return {
      input,
      output,
      dsp,
      demoShellOnly: true,
      bypass: true,
      stop() {
        try {
          input.disconnect();
        } catch {
          /* */
        }
        try {
          output.disconnect();
        } catch {
          /* */
        }
        dsp.reset();
      },
    };
  }

  const size = spBufferForNode(opts.bufferSize);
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
    bypass: false,
    stop() {
      sp.onaudioprocess = null;
      try {
        input.disconnect();
      } catch {
        /* */
      }
      try {
        sp.disconnect();
      } catch {
        /* */
      }
      dsp.reset();
    },
  };
}
