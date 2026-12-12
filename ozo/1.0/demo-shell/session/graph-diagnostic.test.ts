import { expect, test } from 'bun:test';
import { PolyEngine, type Voice } from '../../engines/synths/engine/poly';
import { FakeContext } from '../../engines/synths/testing/fake-audio';
import { markHolder } from './graph-diagnostic';

class TinyEngine extends PolyEngine {
  readonly id = 'tiny';
  readonly name = 'Tiny';
  readonly params = [];
  readonly presets = [];
  constructor() {
    super(3);
    this.init();
  }
  protected ampEnv() {
    return { attack: 0.01, decay: 0.1, sustain: 1, release: 0.2 };
  }
  protected makeVoice(): Voice {
    return { release() {}, kill() {} };
  }
}

test('holder marks active while playing and orphaned after stop', () => {
  expect(
    markHolder({
      present: true,
      transportRunning: true,
      sourcePlaying: true,
      playedThisSource: true,
    }),
  ).toBe('active');
  expect(
    markHolder({
      present: true,
      transportRunning: false,
      sourcePlaying: false,
      playedThisSource: true,
    }),
  ).toBe('orphaned');
  expect(
    markHolder({
      present: false,
      transportRunning: false,
      sourcePlaying: false,
      playedThisSource: true,
    }),
  ).toBe('clear');
  expect(
    markHolder({
      present: true,
      transportRunning: false,
      sourcePlaying: false,
      playedThisSource: false,
    }),
  ).toBe('held');
  expect(
    markHolder({
      present: true,
      transportRunning: false,
      sourcePlaying: false,
      playedThisSource: true,
      idleHost: true,
    }),
  ).toBe('clear');
});

test('PolyEngine holderSnapshot reads live, pans, and master', () => {
  const ctx = new FakeContext();
  const engine = new TinyEngine();
  engine.hostIn(ctx as unknown as AudioContext, ctx.createGain() as unknown as AudioNode);
  engine.start();
  expect(engine.holderSnapshot()).toEqual({
    liveOccupied: 0,
    liveSlots: 3,
    pans: 3,
    master: { input: true, limiter: true, analyser: true },
  });
});
