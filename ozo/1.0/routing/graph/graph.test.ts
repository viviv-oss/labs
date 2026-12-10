import { describe, expect, test } from 'bun:test';
import { MixGraph } from './graph';
import { CORE_SKELETON, inputPathAllowed, typesPresent, validateTopology } from './topology';
import type { TrackSpec } from './types';

describe('gate 0 — schema scaffold', () => {
  test('CORE_SKELETON uses only bus|return|master', () => {
    expect(typesPresent(CORE_SKELETON).sort()).toEqual(['bus', 'master', 'return']);
    expect(validateTopology(CORE_SKELETON)).toEqual([]);
  });

  test('source|bus|return|master ids are the only TrackTypes', () => {
    const tracks: TrackSpec[] = [
      ...CORE_SKELETON,
      { id: 'source:a', type: 'source', out: 'bus:music', gain: 1 },
    ];
    expect(typesPresent(tracks).sort()).toEqual(['bus', 'master', 'return', 'source']);
    expect(validateTopology(tracks)).toEqual([]);
  });
});

describe('gate 1 — core audio path source→bus→master', () => {
  test('sine source reaches master through unlocked bus', () => {
    const g = new MixGraph([
      ...CORE_SKELETON,
      { id: 'source:a', type: 'source', out: 'bus:music', gain: 1 },
    ]);
    g.setSourceRenderer('source:a', (out) => {
      out.fill(0.5);
    });
    const master = new Float32Array(32);
    const peak = g.processBlock(master);
    expect(peak).toBeGreaterThan(0.3);
    expect(master[0]).toBeCloseTo(0.5 * 1 * 0.85, 5); // source→bus(gain1)→master(0.85)
  });
});

describe('gate 2 — pre/post sends + open acceptor', () => {
  test('pre and post sends both land on return; open acceptor may target bus', () => {
    const g = new MixGraph([
      ...CORE_SKELETON,
      {
        id: 'source:a',
        type: 'source',
        out: 'bus:music',
        gain: 0.5,
        sends: [
          { target: 'return:reverb', level: 1, pre: true },
          { target: 'return:delay', level: 1, pre: false },
          { target: 'bus:drums', level: 0.25, pre: false }, // open acceptor
        ],
      },
    ]);
    g.setSourceRenderer('source:a', (out) => out.fill(1));
    const master = new Float32Array(8);
    g.processBlock(master);
    const st = g.stats();
    expect(st.preSends).toBeGreaterThanOrEqual(1);
    expect(st.postSends).toBeGreaterThanOrEqual(2);
    expect(master.some((v) => v !== 0)).toBe(true);
  });

  test('validateTopology rejects send cycles on self', () => {
    const bad: TrackSpec[] = [
      { id: 'master', type: 'master', out: null },
      {
        id: 'source:a',
        type: 'source',
        out: 'master',
        sends: [{ target: 'source:a', level: 1 }],
      },
    ];
    expect(validateTopology(bad).some((i) => i.code === 'send-self')).toBe(true);
  });
});

describe('gate 3 — real bus.lock', () => {
  test('locked bus strips free input path; unlocked bus allows it', () => {
    expect(inputPathAllowed(CORE_SKELETON, 'bus:drums')).toBe(false);
    expect(inputPathAllowed(CORE_SKELETON, 'bus:music')).toBe(true);
    expect(inputPathAllowed(CORE_SKELETON, 'return:reverb')).toBe(false);
    expect(inputPathAllowed(CORE_SKELETON, 'master')).toBe(true);
  });

  test('MixGraph.attachExternalInput throws on locked bus', () => {
    const g = new MixGraph(CORE_SKELETON);
    expect(g.canAttachInput('bus:drums')).toBe(false);
    expect(g.canAttachInput('bus:music')).toBe(true);
    expect(() => g.attachExternalInput('bus:drums')).toThrow(/input path stripped/);
    expect(() => g.attachExternalInput('bus:music')).not.toThrow();
  });

  test('locked bus still accepts stem feed via source main out', () => {
    const g = new MixGraph([
      ...CORE_SKELETON,
      { id: 'source:kick', type: 'source', out: 'bus:drums', gain: 1 },
    ]);
    g.setSourceRenderer('source:kick', (out) => out.fill(0.8));
    const master = new Float32Array(16);
    const peak = g.processBlock(master);
    expect(peak).toBeGreaterThan(0.5);
  });
});
