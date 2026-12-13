import { describe, expect, it } from 'bun:test';
import { FakeContext } from '../testing/fake-audio';
import { SimplerSynth, makeBuiltinSample } from './engine';
import { PARAMS, ROOT_NOTE } from './params';

describe('simpler', () => {
  it('exposes core Ableton-like params', () => {
    const ids = PARAMS.map((p) => p.id);
    expect(ids).toContain('sample.mode');
    expect(ids).toContain('sample.start');
    expect(ids).toContain('sample.end');
    expect(ids).toContain('sample.gain');
    expect(ids).toContain('filter.on');
    expect(ids).toContain('filter.cutoff');
  });

  it('builds a builtin buffer and accepts loadSample', () => {
    const ctx = new FakeContext(48000) as unknown as BaseAudioContext;
    const buf = makeBuiltinSample(ctx, 0.1);
    expect(buf.length).toBeGreaterThan(100);
    expect(buf.numberOfChannels).toBe(1);

    const eng = new SimplerSynth(2);
    eng.loadSample(buf as AudioBuffer, 'test-hit');
    expect(eng.loadedSampleName).toBe('test-hit');
    expect(eng.getParam('sample.mode')).toBe(0);
    eng.setParam('sample.mode', 1);
    expect(eng.getParam('sample.mode')).toBe(1);
    eng.loadPreset('loop-soft');
    expect(eng.getParam('sample.mode')).toBe(1);
    expect(eng.id).toBe('simpler');
    expect(ROOT_NOTE).toBe(60);
  });
});
