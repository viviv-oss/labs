import { describe, expect, test } from 'bun:test';
import { disposeSynth } from './audio-teardown';
import { contextReadyForNote, liveContextCount, resetSoloForTests, soloContext } from './session-checks';

describe('demo-shell root-cause checks', () => {
  test('a note is allowed only when the context is already running', () => {
    expect(contextReadyForNote(undefined)).toBe(false);
    expect(contextReadyForNote('suspended')).toBe(false);
    expect(contextReadyForNote('running')).toBe(true);
  });

  test('solo keeps a single live context', () => {
    resetSoloForTests();
    const a = { state: 'running', close: () => Promise.resolve() } as AudioContext;
    const b = { state: 'running', close: () => { (b as { state: string }).state = 'closed'; return Promise.resolve(); } } as AudioContext;
    soloContext(a);
    soloContext(b);
    expect(liveContextCount()).toBe(1);
    resetSoloForTests();
  });

  test('dispose closes the context (solo is not a volume mask)', () => {
    let closed = false;
    disposeSynth({
      allOff() {},
      setVolume() {},
      analyser: { disconnect() {} },
      context: { state: 'running', close: () => { closed = true; return Promise.resolve(); } },
    } as never);
    expect(closed).toBe(true);
  });
});
