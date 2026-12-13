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

describe('routing order and loops', () => {
  const master: TrackSpec = { id: 'master', type: 'master', out: null, gain: 1 };
  const peakOf = (tracks: TrackSpec[]) => {
    const g = new MixGraph(tracks);
    g.setSourceRenderer('source:a', (out) => out.fill(0.5));
    return g.processBlock(new Float32Array(16));
  };

  test('bus into an earlier-listed bus is heard', () => {
    expect(
      peakOf([
        master,
        { id: 'bus:sub', type: 'bus', out: 'master' },
        { id: 'bus:late', type: 'bus', out: 'bus:sub' },
        { id: 'source:a', type: 'source', out: 'bus:late' },
      ]),
    ).toBeCloseTo(0.5, 5);
  });

  test('return into a bus is heard, through the bus gain', () => {
    expect(
      peakOf([
        master,
        { id: 'bus:dry', type: 'bus', out: 'master', gain: 0 },
        { id: 'bus:fx', type: 'bus', out: 'master', gain: 0.5 },
        { id: 'return:r', type: 'return', out: 'bus:fx' },
        { id: 'source:a', type: 'source', out: 'bus:dry', sends: [{ target: 'return:r', level: 1 }] },
      ]),
    ).toBeCloseTo(0.25, 5);
  });

  test('a send into another source is heard', () => {
    expect(
      peakOf([
        master,
        { id: 'bus:off', type: 'bus', out: 'master', gain: 0 },
        { id: 'source:b', type: 'source', out: 'master' },
        { id: 'source:a', type: 'source', out: 'bus:off', sends: [{ target: 'source:b', level: 1 }] },
      ]),
    ).toBeCloseTo(0.5, 5);
  });

  test('send loops are rejected, when built and when edited', () => {
    const loop: TrackSpec[] = [
      master,
      { id: 'return:a', type: 'return', out: 'master', sends: [{ target: 'return:b', level: 0.5 }] },
      { id: 'return:b', type: 'return', out: 'master', sends: [{ target: 'return:a', level: 0.5 }] },
    ];
    expect(validateTopology(loop).map((i) => i.code)).toEqual(['send-cycle']);
    expect(() => new MixGraph(loop)).toThrow(/send-cycle/);

    const g = new MixGraph(CORE_SKELETON);
    g.setSends('return:reverb', [{ target: 'return:delay', level: 0.5 }]);
    expect(() => g.setSends('return:delay', [{ target: 'return:reverb', level: 0.5 }])).toThrow(/send-cycle/);
    expect(g.track('return:delay')?.sends).toEqual([]);
  });

  test('sends that meet again downstream are not a loop', () => {
    const tracks: TrackSpec[] = [
      ...CORE_SKELETON,
      {
        id: 'source:a',
        type: 'source',
        out: 'bus:music',
        sends: [
          { target: 'return:reverb', level: 1 },
          { target: 'return:delay', level: 1 },
        ],
      },
    ];
    expect(validateTopology(tracks)).toEqual([]);
  });

  test('order follows main-out edits', () => {
    const g = new MixGraph([
      master,
      { id: 'bus:one', type: 'bus', out: 'master' },
      { id: 'bus:two', type: 'bus', out: 'master' },
      { id: 'source:a', type: 'source', out: 'bus:two' },
    ]);
    g.setSourceRenderer('source:a', (out) => out.fill(0.5));
    g.setMainOut('bus:two', 'bus:one');
    expect(g.processBlock(new Float32Array(16))).toBeCloseTo(0.5, 5);
  });
});
