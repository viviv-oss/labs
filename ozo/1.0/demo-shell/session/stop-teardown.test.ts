import { describe, expect, test } from 'bun:test';
import { BasslineSynth } from '../../engines/synths/bassline/engine';
import { PadSynth } from '../../engines/synths/pad-synth/engine';
import { AdditiveSynth } from '../../engines/synths/additive-synth/engine';
import { WavetableSynth } from '../../engines/synths/wavetable-synth/engine';
import { DrumMachine } from '../../engines/drums/drum-machine/dsp/engine';
import { PolyEngine, type Voice } from '../../engines/synths/engine/poly';
import {
  FakeContext,
  FakeParam,
  installFakeAudio,
  settle,
} from '../../engines/synths/testing/fake-audio';
import { MidiPipe } from '../../midi/pipe/pipe';
import { markHolder } from './graph-diagnostic';
import { SessionMixGraph } from './graph';
import { SessionLauncher } from './launcher';
import { teardownAndRehost, type StopSource } from './stop-teardown';
import { seedTracks, type SessionTrackDef } from './tracks';

function patchDelay(fake: FakeContext): void {
  (fake as unknown as { createDelay: (max?: number) => unknown }).createDelay = () => ({
    delayTime: new FakeParam(0),
    connected: [] as unknown[],
    connect<T>(n: T): T {
      (this as { connected: unknown[] }).connected.push(n);
      return n;
    },
    disconnect(dest?: unknown) {
      const box = this as { connected: unknown[] };
      if (arguments.length === 0) box.connected = [];
      else box.connected = box.connected.filter((n) => n !== dest);
    },
  });
}

function links(node: unknown): unknown[] {
  return (node as { connected?: unknown[] }).connected ?? [];
}

class TinyEngine extends PolyEngine {
  readonly id = 'tiny';
  readonly name = 'Tiny';
  readonly params = [];
  readonly presets = [];
  readonly cut: AudioNode[] = [];
  constructor() {
    super(2);
    this.init();
  }
  protected ampEnv() {
    return { attack: 0.01, decay: 0.1, sustain: 1, release: 0.05 };
  }
  protected makeVoice(_ctx: AudioContext, dest: AudioNode): Voice {
    const osc = _ctx.createOscillator();
    osc.connect(dest);
    this.cut.push(osc);
    return {
      release() {},
      kill() {},
      disconnect() {
        try { osc.disconnect(); } catch { /* */ }
      },
    };
  }
}

function bootGraph(): { fake: FakeContext; graph: SessionMixGraph; pipe: MidiPipe } {
  const fake = new FakeContext();
  patchDelay(fake);
  return {
    fake,
    graph: new SessionMixGraph(fake as unknown as AudioContext),
    pipe: new MidiPipe(256),
  };
}

describe('global stop teardown', () => {
  test('played source reads clear, keeps its row, and can sound again', async () => {
    const { fake, graph, pipe } = bootGraph();
    const id = 'source:bassline-stop';
    const made: { connected: unknown[] }[] = [];
    const orig = fake.createOscillator.bind(fake);
    fake.createOscillator = () => {
      const osc = orig();
      made.push(osc as unknown as { connected: unknown[] });
      return osc;
    };

    graph.addSource(id, 'bus:music', 'return:delay', 'return:reverb', 0.2, 0.1);
    const engine = new BasslineSynth();
    const strip = graph.sources.get(id)!;
    engine.hostIn(fake as unknown as AudioContext, strip.input);
    engine.start();
    await engine.ready;
    const insertIn = fake.createGain();
    const insertOut = fake.createGain();
    insertIn.connect(insertOut as unknown as AudioNode);
    engine.setInsert({
      input: insertIn as unknown as AudioNode,
      output: insertOut as unknown as AudioNode,
    });

    const sink = {
      sourceId: id,
      midiChannels: [0],
      notes: 0,
      noteOn(note: number, vel: number) {
        this.notes += 1;
        engine.noteOn(note, vel);
      },
      noteOff() {},
    };
    pipe.registerSource(sink);
    engine.noteOn(36, 0.9);
    expect(engine.holderSnapshot().liveOccupied).toBe(1);

    const oldPans = [...engine.voicePanners()];
    const oldMaster = engine.analyser;
    const oldStrip = strip;
    expect(oldPans.length).toBeGreaterThan(0);
    expect(oldMaster).toBeTruthy();

    pipe.injectNoteOn(0, 40, 100);
    const idle = new Set<string>();
    const row: StopSource = { sourceId: id, engine, sink };
    const rows = [row];
    teardownAndRehost(graph, pipe, rows, idle);

    expect(rows).toHaveLength(1);
    expect(rows[0]!.engine).toBe(engine);
    expect(engine.holderSnapshot().liveOccupied).toBe(0);
    expect(engine.holderSnapshot().master).toBeTruthy();
    expect(engine.voicePanners().length).toBe(oldPans.length);
    expect(engine.voicePanners()[0]).not.toBe(oldPans[0]);
    for (const pan of oldPans) expect(links(pan)).toEqual([]);
    expect(links(oldMaster)).toEqual([]);
    for (const osc of made) expect(osc.connected).toEqual([]);
    expect(links(oldStrip.input)).toEqual([]);
    expect(links(oldStrip.out)).toEqual([]);
    expect(graph.sources.get(id)).not.toBe(oldStrip);
    expect(pipe.route.sourceIds()).toContain(id);
    expect(links(insertIn)).toContain(insertOut);
    expect(links(insertOut).length).toBeGreaterThan(0);

    const played = {
      transportRunning: false,
      sourcePlaying: false,
      playedThisSource: true,
      idleHost: idle.has(id),
    };
    const snap = engine.holderSnapshot();
    expect(markHolder({ ...played, present: snap.liveOccupied > 0, idleHost: false })).toBe('clear');
    expect(markHolder({ ...played, present: snap.pans > 0 })).toBe('clear');
    expect(markHolder({ ...played, present: snap.master != null })).toBe('clear');
    expect(markHolder({ ...played, present: graph.sources.has(id) })).toBe('clear');
    expect(markHolder({ ...played, present: pipe.route.sourceIds().includes(id) })).toBe('clear');

    const notes = sink.notes;
    pipe.pump();
    expect(sink.notes).toBe(notes);
    expect(engine.holderSnapshot().liveOccupied).toBe(0);

    engine.noteOn(38, 0.8);
    expect(engine.holderSnapshot().liveOccupied).toBe(1);
    expect(links(engine.voicePanners()[0]).length).toBeGreaterThan(0);

    graph.removeSource(id);
    expect(graph.sources.has(id)).toBe(false);
    graph.dispose();
  });

  test('stopAll cancels an armed launch before holders are released', () => {
    const tracks = seedTracks();
    const pipe = new MidiPipe(8192);
    for (const t of tracks) {
      pipe.registerSource({
        sourceId: t.sourceId,
        midiChannels: [t.midiChannel],
        noteOn() {},
        noteOff() {},
      });
    }
    const launcher = new SessionLauncher(pipe, () => tracks);
    let releasedWhilePlaying = -1;
    launcher.onReleaseAll = () => {
      releasedWhilePlaying = Object.keys(launcher.state.playing).length;
    };
    const drums = tracks[0]!.sourceId;
    try {
      launcher.launchScene(0);
      launcher.advanceTransport();
      launcher.launchClip(drums, 1);
      expect(launcher.state.playing[drums]).toBe(0);
      launcher.stopAll();
      expect(releasedWhilePlaying).toBe(0);
      expect(launcher.state.running).toBe(false);
      for (let i = 0; i < 16; i++) launcher.advanceTransport();
      expect(launcher.state.playing[drums]).toBeUndefined();
      expect(launcher.state.running).toBe(false);
    } finally {
      launcher.onReleaseAll = null;
      launcher.stopAll();
    }
  });

  test('pad oscillators and the other session polys drop their old nodes', async () => {
    installFakeAudio();
    const fake = new FakeContext();
    const dest = fake.createGain();
    const pad = new PadSynth(2);
    const oscs: { connected: unknown[] }[] = [];
    const orig = fake.createOscillator.bind(fake);
    fake.createOscillator = () => {
      const osc = orig();
      oscs.push(osc as unknown as { connected: unknown[] });
      return osc;
    };
    pad.hostIn(fake as unknown as AudioContext, dest as unknown as AudioNode);
    pad.start();
    await pad.ready;
    pad.noteOn(60, 0.8);
    expect(oscs.length).toBeGreaterThan(0);
    const pans = [...pad.voicePanners()];
    pad.releaseGraph();
    expect(pad.holderSnapshot()).toMatchObject({ liveOccupied: 0, pans: 0, master: null });
    for (const osc of oscs) expect(osc.connected).toEqual([]);
    for (const pan of pans) expect(links(pan)).toEqual([]);
    const next = fake.createGain();
    pad.rehost(next as unknown as AudioNode);
    expect(pad.holderSnapshot().liveOccupied).toBe(0);
    expect(pad.holderSnapshot().pans).toBeGreaterThan(0);
    expect(pad.holderSnapshot().master).toBeTruthy();

    for (const Engine of [WavetableSynth, AdditiveSynth, TinyEngine]) {
      const ctx = new FakeContext();
      const engine = new Engine();
      const into = ctx.createGain();
      engine.hostIn(ctx as unknown as AudioContext, into as unknown as AudioNode);
      engine.start();
      const old = [...engine.voicePanners()];
      expect(old.length).toBeGreaterThan(0);
      engine.releaseGraph();
      expect(engine.holderSnapshot().pans).toBe(0);
      expect(engine.holderSnapshot().master).toBeNull();
      for (const pan of old) expect(links(pan)).toEqual([]);
      engine.rehost(ctx.createGain() as unknown as AudioNode);
      expect(engine.holderSnapshot().liveOccupied).toBe(0);
      expect(engine.voicePanners().length).toBe(old.length);
    }
  });

  test('drum worklet disconnects and reconnects silent', async () => {
    const audio = installFakeAudio();
    const fake = new FakeContext();
    const drum = new DrumMachine();
    drum.hostIn(fake as unknown as AudioContext, fake.createGain() as unknown as AudioNode);
    drum.start();
    await settle();
    const node = audio.nodes.at(-1);
    expect(node).toBeTruthy();
    expect(node!.connected.length).toBeGreaterThan(0);
    drum.releaseGraph();
    expect(node!.connected).toEqual([]);
    drum.rehost(fake.createGain() as unknown as AudioNode);
    expect(node!.connected.length).toBeGreaterThan(0);
    expect(node!.messages.some((m) => m?.type === 'clear')).toBe(true);
  });

  test('launcher stop keeps track identity when the session rehosts', () => {
    const { fake, graph, pipe } = bootGraph();
    const track: SessionTrackDef = {
      ...seedTracks()[0]!,
      sourceId: 'source:row-stays',
      midiChannel: 3,
    };
    graph.addSource(track.sourceId, track.audioTo, track.sendA, track.sendB, track.sendALevel, track.sendBLevel);
    const engine = new TinyEngine();
    engine.hostIn(fake as unknown as AudioContext, graph.sourceInput(track.sourceId));
    engine.start();
    const sink = {
      sourceId: track.sourceId,
      midiChannels: [track.midiChannel],
      noteOn() {},
      noteOff() {},
    };
    pipe.registerSource(sink);
    const sources = [{ sourceId: track.sourceId, engine, sink }];
    const idle = new Set<string>();
    const launcher = new SessionLauncher(pipe, () => [track]);
    launcher.onReleaseAll = () => teardownAndRehost(graph, pipe, sources, idle);
    try {
      launcher.launchClip(track.sourceId, track.slots.findIndex((s) => s != null));
      expect(launcher.state.running).toBe(true);
      launcher.stopAll();
      expect(launcher.state.running).toBe(false);
      expect(sources[0]!.engine).toBe(engine);
      expect(graph.sources.has(track.sourceId)).toBe(true);
      expect(idle.has(track.sourceId)).toBe(true);
    } finally {
      launcher.onReleaseAll = null;
      launcher.stopAll();
      graph.dispose();
    }
  });
});
