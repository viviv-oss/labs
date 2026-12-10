import { describe, expect, test } from 'bun:test';
import { detachLiveInsert, makeEffectInsert } from './effect-insert';
import type { EffectDef, EffectDsp } from '../../engines/effects/core';

class FakeGain {
  connected: unknown[] = [];
  connect(n: unknown) {
    this.connected.push(n);
    return n;
  }
  disconnect() {
    this.connected = [];
  }
}

class FakeContext {
  sampleRate = 48000;
  createGain() {
    return new FakeGain();
  }
  createScriptProcessor() {
    throw new Error('ScriptProcessor must not be created in bypass mode');
  }
}

function fakeDef(): EffectDef {
  const dsp: EffectDsp = {
    setParam() {},
    process() {},
    reset() {},
    snap() {},
  };
  return {
    type: 'test',
    name: 'test',
    line: 'test',
    params: [],
    tail: 0,
    create: () => dsp,
  };
}

describe('makeEffectInsert bypass', () => {
  test('bypass wires input→output without ScriptProcessor', () => {
    const ctx = new FakeContext();
    const live = makeEffectInsert(ctx as unknown as AudioContext, fakeDef(), undefined, {
      bypass: true,
    });
    expect(live.bypass).toBe(true);
    expect((live.input as unknown as FakeGain).connected).toContain(live.output);
  });

  test('detachLiveInsert restores dry path before stop', () => {
    const calls: string[] = [];
    const insert = {
      bypass: true as const,
      demoShellOnly: true as const,
      input: new FakeGain() as unknown as GainNode,
      output: new FakeGain() as unknown as GainNode,
      dsp: fakeDef().create(48000),
      stop() {
        calls.push('stop');
      },
    };
    detachLiveInsert(
      {
        setInsert(v) {
          calls.push(v === null ? 'dry' : 'wet');
        },
      },
      insert,
    );
    expect(calls).toEqual(['dry', 'stop']);
  });
});
