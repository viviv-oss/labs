// ADSR envelopes. The same curve two ways: `adsrLevel` is the maths (tested), and scheduleAttack/scheduleRelease
// write it onto an AudioParam. Attack is a linear ramp; decay and release are exponential approaches with a time
// constant of stage/TAU, so a stage is about 98% done when its time is up.

export interface Adsr {
  /** Seconds. */
  attack: number;
  decay: number;
  /** Level 0..1 held while the key is down. */
  sustain: number;
  release: number;
}

export const TAU = 4;
const MIN_STAGE = 0.001;

/** The envelope's level 0..1 at `t` seconds after note-on, released at `releaseAt` (seconds after note-on) if given. */
export function adsrLevel(env: Adsr, t: number, releaseAt?: number): number {
  const a = Math.max(MIN_STAGE, env.attack);
  const d = Math.max(MIN_STAGE, env.decay);
  const r = Math.max(MIN_STAGE, env.release);
  const held = (x: number): number => {
    if (x <= 0) return 0;
    if (x < a) return x / a;
    return env.sustain + (1 - env.sustain) * Math.exp((-(x - a) * TAU) / d);
  };
  if (releaseAt === undefined || t < releaseAt) return held(t);
  return held(releaseAt) * Math.exp((-(t - releaseAt) * TAU) / r);
}

/** Seconds after release until the envelope is effectively silent (below about -70 dB), so stopping the sources then is inaudible. */
export const releaseTail = (env: Adsr): number => Math.max(MIN_STAGE, env.release) * 2 + 0.05;

/** Note-on: param goes base -> base + depth over the attack, then decays to base + depth * sustain. */
export function scheduleAttack(param: AudioParam, env: Adsr, t0: number, depth: number, base = 0): void {
  const a = Math.max(MIN_STAGE, env.attack);
  // Root cause of the shared-core click: GainNode.gain defaults to 1, and PolyEngine schedules
  // the attack at currentTime+5ms. cancelScheduledValues(0) plus setValueAtTime(base, 0) does not
  // hold that window — a past timestamp is ignored, and cancelling from time 0 can drop a
  // pre-zeroed gain back to the intrinsic default until t0. Assign `base` on the param now
  // (so the lookahead is not 1) and hold it until the ramp. Do not cancel from time 0.
  param.cancelScheduledValues(t0);
  param.value = base;
  param.setValueAtTime(base, t0);
  param.linearRampToValueAtTime(base + depth, t0 + a);
  param.setTargetAtTime(base + depth * env.sustain, t0 + a, Math.max(MIN_STAGE, env.decay) / TAU);
}

/** Note-off at `t` for a note that started at `t0`: falls from wherever the envelope is then back to base. */
export function scheduleRelease(param: AudioParam, env: Adsr, t0: number, t: number, depth: number, base = 0): void {
  // cancelScheduledValues on a ramp that is still running drops the param back to the ramp's start (0) until the
  // next event: an audible click when a slow attack is released early. cancelAndHoldAtTime keeps the value where it
  // is; where it's missing (Firefox), hold the computed level from now so the gap is never at 0.
  const p = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
  if (typeof p.cancelAndHoldAtTime === 'function') {
    p.cancelAndHoldAtTime(t);
  } else {
    const now = Math.max(t0, t - 0.005);
    param.cancelScheduledValues(now);
    param.setValueAtTime(base + depth * adsrLevel(env, now - t0), now);
    param.linearRampToValueAtTime(base + depth * adsrLevel(env, t - t0), t);
  }
  param.setTargetAtTime(base, t, Math.max(MIN_STAGE, env.release) / TAU);
}
