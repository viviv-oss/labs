// The voice tail both first engines share: a source feeds a low-pass filter (its envelope moves the filter's detune,
// so the sweep is in octaves) and an amp with its own envelope.
import { type Adsr, releaseTail, scheduleAttack, scheduleRelease } from './adsr';
import type { Voice } from './poly';

export interface ChainSettings {
  cutoff: number;
  res: number;
  /** Filter envelope depth in octaves (may be negative). */
  envOct: number;
  amp: Adsr;
  filt: Adsr;
  velocity: number;
}

/** Headroom per voice: a full chord of saws stays under the limiter's knee most of the time. */
const VOICE_PEAK = 0.22;

/**
 * Builds filter -> amp -> dest and returns the input to connect sources to, plus the Voice. `stop(at)` is called
 * when the voice has gone silent (stop oscillators, end worklets). `extra` lets an engine add its own live updates.
 */
export function filterAmpVoice(
  ctx: AudioContext, dest: AudioNode, s: ChainSettings, t: number,
  stop: (at: number) => void, extra?: Voice['update'],
): { input: AudioNode; voice: Voice } {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(s.cutoff, t);
  filter.Q.setValueAtTime(s.res, t);
  const amp = ctx.createGain();
  // Default gain is 1; zero before the node is live (same pattern as physical / chip player).
  amp.gain.value = 0;
  filter.connect(amp).connect(dest);
  const peak = VOICE_PEAK * (0.35 + 0.65 * s.velocity);
  scheduleAttack(amp.gain, s.amp, t, peak);
  let envOct = s.envOct;
  scheduleAttack(filter.detune, s.filt, t, envOct * 1200);
  let done = false;
  const finish = (at: number) => {
    if (done) return;
    done = true;
    stop(at);
    const ms = Math.max(0, (at - ctx.currentTime) * 1000) + 50;
    setTimeout(() => { filter.disconnect(); amp.disconnect(); }, ms);
  };
  const voice: Voice = {
    release(at) {
      scheduleRelease(amp.gain, s.amp, t, at, peak);
      scheduleRelease(filter.detune, s.filt, t, at, envOct * 1200);
      finish(at + releaseTail(s.amp));
    },
    kill(at) {
      amp.gain.cancelScheduledValues(at);
      amp.gain.setTargetAtTime(0, at, 0.0015);
      finish(at + 0.012);
    },
    update(id, value, at) {
      if (id === 'filter.cutoff') filter.frequency.setTargetAtTime(value, at, 0.01);
      else if (id === 'filter.res') filter.Q.setTargetAtTime(value, at, 0.01);
      else if (id === 'filter.env') envOct = value;
      extra?.(id, value, at);
    },
  };
  return { input: filter, voice };
}
