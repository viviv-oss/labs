import { describe, expect, test } from 'bun:test';
import { MidiPipe } from '../../midi/pipe/pipe';
import { FakeContext, FakeParam } from '../../engines/synths/testing/fake-audio';
import { BUILTIN_CLIPS, clipById, registerClip } from './clips';
import { SESSION_SKELETON, SessionMixGraph } from './graph';
import { SessionLauncher } from './launcher';
import { midiBytesToClip } from './midi-parse';
import { makeRandomTracks, seedTracks, SCENE_COUNT } from './tracks';

function patchDelay(fake: FakeContext): void {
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
}

describe('session graph schema + real sends/buses', () => {
  test('skeleton uses only bus|return|master', () => {
    const types = new Set(SESSION_SKELETON.map((n) => n.type));
    expect([...types].sort()).toEqual(['bus', 'master', 'return']);
    expect(SESSION_SKELETON.some((n) => n.id === 'bus:drums' && n.lock)).toBe(true);
  });

  test('seed tracks have Audio To + dual aux sends', () => {
    for (const t of seedTracks()) {
      expect(t.slots.length).toBe(SCENE_COUNT);
      expect(t.audioTo.startsWith('bus:')).toBe(true);
      expect(t.sendA.startsWith('return:')).toBe(true);
      expect(t.sendB.startsWith('return:')).toBe(true);
      expect(clipById(t.slots.find((s) => s)!) ).toBeTruthy();
    }
  });

  test('add / clear / Audio To / send retarget', () => {
    const fake = new FakeContext();
    patchDelay(fake);
    const graph = new SessionMixGraph(fake as unknown as AudioContext);
    graph.addSource('source:a', 'bus:music', 'return:delay', 'return:reverb', 0.2, 0.1);
    graph.addSource('source:b', 'bus:drums', 'return:reverb', 'return:delay', 0.25, 0);
    expect(graph.sources.size).toBe(2);

    graph.setAudioTo('source:a', 'bus:drums');
    expect(graph.sources.get('source:a')!.audioTo).toBe('bus:drums');

    graph.setSourceSendTarget('source:a', 'A', 'return:reverb');
    graph.setSourceSendLevel('source:a', 'A', 0.4);
    expect(graph.sources.get('source:a')!.sendA.target).toBe('return:reverb');
    expect(graph.sources.get('source:a')!.sendA.level).toBe(0.4);

    graph.setBusSendTarget('bus:music', 'return:reverb');
    graph.setBusSendLevel('bus:music', 0.33);
    const snap = graph.routingSnapshot();
    expect(snap.returns).toEqual(['return:reverb', 'return:delay']);
    expect(snap.buses.find((b) => b.id === 'bus:music')!.sendTo).toBe('return:reverb');
    expect(snap.buses.find((b) => b.id === 'bus:drums')!.lock).toBe(true);

    graph.clearSources();
    expect(graph.sources.size).toBe(0);
    graph.dispose();
  });

  test('makeRandomTracks(10) unique ids', () => {
    const batch = makeRandomTracks(10);
    expect(batch.length).toBe(10);
    expect(new Set(batch.map((t) => t.sourceId)).size).toBe(10);
  });

  test('launcher multi scene/track goes through MIDI pipe (no sink.noteOn)', () => {
    const tracks = seedTracks().slice(0, 3);
    const pipe = new MidiPipe(2048);
    const hits: string[] = [];
    const clips: number[] = [];
    for (const t of tracks) {
      pipe.registerSource({
        sourceId: t.sourceId,
        midiChannels: [t.midiChannel],
        noteOn(note: number) {
          hits.push(`${t.sourceId}:${note}`);
        },
        noteOff() {},
        clipTrigger(clip) {
          clips.push(clip);
        },
      });
    }
    const launcher = new SessionLauncher(pipe, () => tracks);
    launcher.launchScene(0);
    expect(Object.keys(launcher.state.playing).length).toBeGreaterThan(1);
    expect(pipe.stats().pushed).toBeGreaterThan(0);
    const drained = pipe.pump();
    expect(drained).toBeGreaterThan(0);
    // Clip launches must arrive via ring → clipTrigger (and notes when step has hits).
    expect(clips.length).toBeGreaterThan(0);
    launcher.stopAll();
    pipe.pump();
    expect(launcher.state.running).toBe(false);
  });

  test('pre/post sends + real bus.lock', () => {
    const fake = new FakeContext();
    patchDelay(fake);
    const graph = new SessionMixGraph(fake as unknown as AudioContext);
    graph.addSource('source:a', 'bus:music', 'return:delay', 'return:reverb', 0.2, 0.1);
    const snap = graph.routingSnapshot();
    const src = snap.sources.find((s) => s.id === 'source:a')!;
    expect(src.sendAPre).toBe(false);
    expect(src.sendBPre).toBe(true);
    expect(snap.buses.find((b) => b.id === 'bus:drums')!.lock).toBe(true);
    expect(snap.buses.find((b) => b.id === 'bus:drums')!.canAttachInput).toBe(false);
    expect(snap.buses.find((b) => b.id === 'bus:music')!.canAttachInput).toBe(true);
    expect(() =>
      graph.attachExternalInput('bus:drums', fake.createGain() as unknown as AudioNode),
    ).toThrow(/input path stripped/);
    graph.setSourceSendTarget('source:a', 'A', 'bus:drums'); // open acceptor
    expect(graph.routingSnapshot().sources[0]!.sendA).toBe('bus:drums');
    graph.dispose();
  });

  test('master bus limiter sits before destination', () => {
    const fake = new FakeContext();
    patchDelay(fake);
    const graph = new SessionMixGraph(fake as unknown as AudioContext);
    const { fader, limiter, out } = graph.master;
    expect(out).toBe(limiter);
    expect(limiter.threshold.value).toBe(-6);
    expect(limiter.ratio.value).toBe(16);
    expect(limiter.attack.value).toBe(0.002);
    expect((fader as unknown as { connected: unknown[] }).connected).toContain(limiter);
    expect((limiter as unknown as { connected: unknown[] }).connected).toContain(fake.destination);
    expect((fader as unknown as { connected: unknown[] }).connected).not.toContain(fake.destination);
    graph.dispose();
  });
});

describe('midi parse', () => {
  test('parses minimal SMF', () => {
    const track = Uint8Array.from([
      0x00, 0x90, 0x3c, 0x40, 0x60, 0x80, 0x3c, 0x00, 0x00, 0xff, 0x2f, 0x00,
    ]);
    const header = Uint8Array.from([
      0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x00, 0x60,
      0x4d, 0x54, 0x72, 0x6b, 0x00, 0x00, 0x00, track.length,
    ]);
    const smf = new Uint8Array(header.length + track.length);
    smf.set(header, 0);
    smf.set(track, header.length);
    const clip = midiBytesToClip(smf.buffer, { id: 't', name: 'test' });
    expect(clip).toBeTruthy();
    expect(clip!.notes[0]!.note).toBe(60);
    registerClip(clip!);
    expect(BUILTIN_CLIPS.length).toBeGreaterThan(5);
  });
});
