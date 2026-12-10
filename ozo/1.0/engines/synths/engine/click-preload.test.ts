// Root-cause checks (not masks): amp gain is not 1 before the attack; a note does not
// enter the graph while the context is still suspended.
import { describe, expect, test } from 'bun:test';
import { scheduleAttack } from './adsr';
import { filterAmpVoice } from './chain';
import { FakeContext, FakeParam, installFakeAudio, settle } from '../testing/fake-audio';
import { BasslineSynth } from '../bassline/engine';

describe('shared-core click', () => {
  test('scheduleAttack holds base now, not the GainNode default of 1', () => {
    const gain = new FakeParam(1);
    const t0 = 1.005;
    scheduleAttack(gain as unknown as AudioParam, { attack: 0.01, decay: 0.2, sustain: 0.2, release: 0.1 }, t0, 0.2, 0);
    expect(gain.value).toBe(0);
    expect(gain.events.some((e) => e[1] === 1)).toBe(false);
    const hold = gain.events.find((e) => e[0] === 'set' && e[2] === t0);
    expect(hold?.[1]).toBe(0);
  });

  test('filterAmpVoice amp is 0 at connect, before the attack time', () => {
    const ctx = new FakeContext();
    const dest = ctx.createGain();
    filterAmpVoice(ctx as unknown as AudioContext, dest as unknown as AudioNode, {
      cutoff: 400, res: 4, envOct: 2, velocity: 0.8,
      amp: { attack: 0.01, decay: 0.2, sustain: 0.4, release: 0.2 },
      filt: { attack: 0.01, decay: 0.2, sustain: 0, release: 0.05 },
    }, ctx.currentTime + 0.005, () => {});
    const amps = ctx.gains.filter((g) => g !== dest);
    expect(amps.length).toBeGreaterThan(0);
    for (const amp of amps) expect(amp.gain.value).not.toBe(1);
    expect(amps[0]!.gain.value).toBe(0);
  });
});

describe('preload', () => {
  test('noteOn while suspended does not sound until the context is running', async () => {
    const fake = installFakeAudio();
    const synth = new BasslineSynth(2);
    synth.start();
    const ctx = fake.ctx();
    ctx.state = 'suspended';
    await settle();
    synth.noteOn(36, 0.9);
    expect(synth.activeVoices()).toBe(0);
    ctx.state = 'running';
    await ctx.resume();
    await settle();
    expect(ctx.state).toBe('running');
    expect(synth.activeVoices()).toBe(1);
  });
});
