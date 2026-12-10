import { describe, expect, test } from 'bun:test';
import { FakeContext, FakeParam } from '../../../engines/synths/testing/fake-audio';
import { DEMO_GRAPH, DemoMixGraph } from './graph';
import { clipById } from './patterns';
import { DAW_TRACKS } from './tracks';

describe('TEMP DAW graph schema', () => {
  test('demo graph uses only source|bus|return|master', () => {
    const types = new Set(DEMO_GRAPH.map((n) => n.type));
    expect([...types].sort()).toEqual(['bus', 'master', 'return', 'source']);
    expect(DEMO_GRAPH.some((n) => n.id === 'bus:drums' && n.lock)).toBe(true);
    expect(DEMO_GRAPH.some((n) => n.type === 'return')).toBe(true);
  });

  test('every DAW track maps to a source node', () => {
    for (const t of DAW_TRACKS) {
      expect(DEMO_GRAPH.some((n) => n.id === t.sourceId && n.type === 'source')).toBe(true);
      expect(clipById(t.clipId)).toBeTruthy();
    }
  });
});

describe('TEMP DAW solo/mute', () => {
  test('solo silences other strips without dropping nodes', () => {
    const fake = new FakeContext();
    // Delay taps used by return:reverb / return:delay
    (fake as unknown as { createDelay: (max?: number) => unknown }).createDelay = () => ({
      delayTime: new FakeParam(0),
      connected: [] as unknown[],
      connect<T>(n: T): T {
        (this as { connected: unknown[] }).connected.push(n);
        return n;
      },
      disconnect() {
        (this as { connected: unknown[] }).connected = [];
      },
    });
    const graph = new DemoMixGraph(fake as unknown as AudioContext);
    const bass = graph.sources.get('source:bassline')!;
    const drums = graph.sources.get('source:drum-machine')!;
    expect(graph.sources.size).toBe(DAW_TRACKS.length);
    graph.setSolo('source:bassline', true);
    expect(bass.solo).toBe(true);
    expect(drums.solo).toBe(false);
    expect(bass.muted).toBe(false);
    graph.setMute('source:bassline', true);
    expect(bass.muted).toBe(true);
    // Solo/mute never removes strips from the graph (the old soloContext bug closed contexts).
    expect(graph.sources.has('source:drum-machine')).toBe(true);
    expect(graph.sources.has('source:wavetable-synth')).toBe(true);
    graph.dispose();
  });
});
