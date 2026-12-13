import { describe, expect, test } from 'bun:test';
import { MidiPipe } from '../../midi/pipe/pipe';
import { FakeContext } from '../../engines/synths/testing/fake-audio';
import {
  loadPerfPlacement,
  savePerfPlacement,
  SessionPerfMonitor,
} from './perf-monitor';

describe('SessionPerfMonitor', () => {
  test('samples track count, MIDI drops, timestamps; export shape stable', () => {
    const fake = new FakeContext();
    const pipe = new MidiPipe(4);
    // Fill ring past capacity so drops increment.
    for (let i = 0; i < 8; i++) {
      pipe.injectNoteOn(0, 60 + (i % 12), 100);
    }
    expect(pipe.stats().dropped).toBeGreaterThan(0);

    const mon = new SessionPerfMonitor(
      fake as unknown as AudioContext,
      pipe,
      () => 15,
      () => null,
      { sampleIntervalMs: 50, maxSamples: 10 },
    );
    // One manual sample via start's first tick path: call start then stop quickly.
    mon.start();
    const latest = mon.latest;
    expect(latest).toBeTruthy();
    expect(latest!.tracks).toBe(15);
    expect(latest!.midiDropped).toBe(pipe.stats().dropped);
    expect(latest!.t).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof latest!.monoMs).toBe('number');
    expect(latest!.masterPeak).toBeNull();
    expect(latest!.limiterReductionDb).toBeNull();
    expect(latest!.bufferSize).toBe(1024);
    expect(latest!.spBufferSize).toBe(1024);
    expect(typeof latest!.bufferMs).toBe('number');

    const exp = mon.exportJson();
    expect(exp.kind).toBe('ozo-1.0-demo-shell-session-perf');
    expect(exp.version).toBe(1);
    expect(exp.samples.length).toBeGreaterThanOrEqual(1);
    expect(exp.samples[0]!.tracks).toBe(15);
    expect(exp.samples[0]!).toHaveProperty('limiterReductionDb');
    expect(exp.samples[0]!).toHaveProperty('bufferSize');
    expect(exp.samples[0]!).toHaveProperty('spBufferSize');
    expect(exp.startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(exp.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    mon.stop();
  });

  test('placement defaults to dock and persists float', () => {
    const store = new Map<string, string>();
    const g = globalThis as { localStorage?: Storage };
    const prev = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    };
    expect(loadPerfPlacement()).toBe('dock');
    savePerfPlacement('float');
    expect(loadPerfPlacement()).toBe('float');
    savePerfPlacement('dock');
    expect(loadPerfPlacement()).toBe('dock');
    g.localStorage = prev;
  });

  test('clearSamples empties the ring', () => {
    const fake = new FakeContext();
    const pipe = new MidiPipe();
    const mon = new SessionPerfMonitor(
      fake as unknown as AudioContext,
      pipe,
      () => 1,
      () => null,
    );
    mon.start();
    expect(mon.samples.length).toBeGreaterThanOrEqual(1);
    mon.clearSamples();
    expect(mon.samples.length).toBe(0);
    mon.stop();
  });
});
