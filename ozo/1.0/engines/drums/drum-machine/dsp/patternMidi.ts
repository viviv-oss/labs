// A tumut chain (or one pattern) as a Standard MIDI File: GM drum notes on channel 10, swing, accents, chance and
// ratchets as they play (chance steps drawn from a fixed seed, so the same chain exports the same file).
import { encodeMidi } from '../../../capture/core/midi';
import { breakMidiEvents } from './breaks';
import { type Hit, type Pattern, type SeqSettings, Sequencer, stepSeconds } from './sequencer';

export function chainHits(patterns: Record<string, Pattern>, chain: readonly string[], settings: SeqSettings, seed = 1): Hit[] {
  const seq = new Sequencer(patterns, [...chain], settings, seed);
  const total = seq.resolved().reduce((a, p) => a + p.length, 0), dur = stepSeconds(settings.bpm), out: Hit[] = [];
  for (let n = 0; n < total; n++) out.push(...seq.hitsAt(n, n * dur));
  return out;
}

export function chainMidi(patterns: Record<string, Pattern>, chain: readonly string[], settings: SeqSettings, name = 'tumut'): Uint8Array {
  return encodeMidi(breakMidiEvents(chainHits(patterns, chain, settings)), { bpm: settings.bpm, name });
}
