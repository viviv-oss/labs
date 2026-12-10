/**
 * Durable session runtime: shared AudioContext, mix graph, MIDI pipe, clip launcher.
 * First-class demo-shell mode (not TEMP). Real sends/buses per architecture/pipeline.md.
 */

import type { EffectDef } from '../../engines/effects/core';
import type { SynthEngine } from '../../engines/synths/engine/types';
import {
  detachLiveInsert,
  makeEffectInsert,
  type LiveInsert,
} from '../hosts/effect-insert';
import { INSERTS, createEffect, createSynth } from '../registry';
import { attachWebMidiIngress } from '../../midi/pipe/ingress-web';
import { MidiPipe } from '../../midi/pipe/pipe';
import { makeSynthMidiSink, type SynthMidiSink } from '../temp/midi-pipe/sink-synth';
import {
  DEMO_SHELL_SP_BUFFER,
  audioContextLatencyHint,
  loadSpBuffer,
  normalizeSpBuffer,
  saveSpBuffer,
  spBufferForNode,
  type DemoShellSpBuffer,
} from '../script-processor-buffer';
import { SessionMixGraph, type BusId, type ReturnId, type SendAcceptorId } from './graph';
import { SessionLauncher, type LaunchState } from './launcher';
import { teardownAndRehost } from './stop-teardown';
import {
  MAX_CONCURRENT_PLAYING,
  SONG_SCENE_COUNT,
  SONG_TRACK_COUNT,
  makeRandomTracks,
  makeScatteredSongTracks,
  makeTrack,
  seedTracks,
  type SessionTrackDef,
  type SynthEngineId,
} from './tracks';

type Hostable = SynthEngine & {
  hostIn?(ctx: AudioContext, dest: AudioNode): void;
};

export interface SessionSourceRuntime {
  def: SessionTrackDef;
  engine: SynthEngine;
  insert: LiveInsert | null;
  effectDef: EffectDef | null;
  sink: SynthMidiSink;
  insertValues: Record<string, number>;
}

export interface LiveSession {
  ctx: AudioContext;
  graph: SessionMixGraph;
  pipe: MidiPipe;
  launcher: SessionLauncher;
  sources: SessionSourceRuntime[];
  tracks: SessionTrackDef[];
  /** Preferred Ableton-ish buffer (128…4096). */
  bufferSize: DemoShellSpBuffer;
  /** Effective ScriptProcessor size (128 → 256 in Chrome). */
  spBufferSize: number;
  resume(): Promise<void>;
  addRandomTracks(count: number): Promise<SessionTrackDef[]>;
  /**
   * Add uneven scattered strips (does not clear). Prefer buildScatteredSong
   * for the native 20×5 song.
   */
  addScatteredTracks(
    count?: number,
    maxConcurrent?: number,
  ): Promise<SessionTrackDef[]>;
  /**
   * Clear strips, build native song roster (default 20 tracks × 5 scenes,
   * uneven clips, ≤15/scene), ready for launcher.playSong().
   */
  buildScatteredSong(
    count?: number,
    maxConcurrent?: number,
  ): Promise<SessionTrackDef[]>;
  /** Add one strip for a chosen engine id (instruments browser). */
  addTrack(engineId: SynthEngineId): Promise<SessionTrackDef>;
  clearAllTracks(): void;
  setAudioTo(sourceId: string, bus: BusId): void;
  setSendTarget(sourceId: string, which: 'A' | 'B', target: SendAcceptorId): void;
  setSendLevel(sourceId: string, which: 'A' | 'B', level: number): void;
  setSlot(sourceId: string, scene: number, clipId: string | null): void;
  setInsert(sourceId: string, insertId: string | null): Promise<void>;
  /**
   * Live-retarget ScriptProcessor quanta (drain + inserts). AudioContext latencyHint
   * only applies on the next full Session boot — Chrome can't retune the device buffer
   * like Ableton/CoreAudio.
   */
  setBufferSize(size: number): Promise<void>;
  /** Subscribe to live buffer changes (perf overlay remounts probe). */
  onBufferSizeChange(fn: (size: DemoShellSpBuffer) => void): () => void;
  /**
   * Sources whose holders were disconnected and re-hosted silent by the last global stop.
   * The graph panel reads these as clear.
   */
  idleHosts: ReadonlySet<string>;
  dispose(): void;
}

async function applyTrackSound(engine: SynthEngine, def: SessionTrackDef): Promise<void> {
  await engine.ready;
  if (def.preset) {
    try {
      engine.loadPreset(def.preset);
    } catch {
      /* */
    }
  }
  if (def.params) {
    for (const [id, v] of Object.entries(def.params)) {
      try {
        engine.setParam(id, v);
      } catch {
        /* */
      }
    }
  }
}

/**
 * Session inserts are dry-bypassed (no ScriptProcessor). SP inserts were the next
 * choke after #13 under track load — main-thread onaudioprocess × seed inserts.
 * EffectDsp still loads for param UI; audio is input→output GainNodes only (OZO-83).
 */
async function attachInsert(
  ctx: AudioContext,
  engine: SynthEngine,
  insertId: string | undefined,
  _bufferSize: number,
): Promise<{ insert: LiveInsert; effectDef: EffectDef; values: Record<string, number> } | null> {
  if (!insertId || !engine.setInsert) return null;
  const choice = INSERTS.find((i) => i.id === insertId);
  if (!choice) return null;
  const def: EffectDef = await createEffect(choice.effectId);
  const live = makeEffectInsert(ctx, def, choice.mode, { bypass: true });
  if (choice.mode !== undefined) live.dsp.setParam('mode', choice.mode);
  engine.setInsert(live);
  const values: Record<string, number> = {};
  for (const p of def.params) values[p.id] = p.default;
  if (choice.mode !== undefined) values.mode = choice.mode;
  return { insert: live, effectDef: def, values };
}

async function bootTrack(
  ctx: AudioContext,
  graph: SessionMixGraph,
  pipe: MidiPipe,
  def: SessionTrackDef,
  bufferSize: number,
): Promise<SessionSourceRuntime> {
  graph.addSource(
    def.sourceId,
    def.audioTo,
    def.sendA,
    def.sendB,
    def.sendALevel,
    def.sendBLevel,
  );
  const engine = (await createSynth(def.engineId)) as Hostable;
  const stripIn = graph.sourceInput(def.sourceId);
  if (!engine.hostIn) {
    throw new Error(`${def.engineId}: missing hostIn — cannot join session graph`);
  }
  engine.hostIn(ctx, stripIn);
  engine.start();

  const sink = makeSynthMidiSink(engine, {
    sourceId: def.sourceId,
    midiChannels: [def.midiChannel],
    acceptGmAny: def.acceptGmAny,
  });
  pipe.registerSource(sink);

  await applyTrackSound(engine, def);
  const attached = await attachInsert(ctx, engine, def.insert, bufferSize);
  return {
    def,
    engine,
    insert: attached?.insert ?? null,
    effectDef: attached?.effectDef ?? null,
    sink,
    insertValues: attached?.values ?? {},
  };
}

function disposeTrack(pipe: MidiPipe, graph: SessionMixGraph, s: SessionSourceRuntime): void {
  try {
    s.engine.allOff();
  } catch {
    /* */
  }
  detachLiveInsert(s.engine, s.insert);
  s.insert = null;
  pipe.unregisterSource(s.def.sourceId);
  graph.removeSource(s.def.sourceId);
}

export interface CreateLiveSessionOpts {
  /** Preferred buffer 128/256/512/1024 (Ableton-ish). Default from localStorage / 1024. */
  bufferSize?: number;
}

/** Boot the durable session: skeleton buses + seed sources + launcher. */
export async function createLiveSession(opts?: CreateLiveSessionOpts): Promise<LiveSession> {
  let bufferSize: DemoShellSpBuffer = normalizeSpBuffer(
    opts?.bufferSize ?? (typeof localStorage !== 'undefined' ? loadSpBuffer() : DEMO_SHELL_SP_BUFFER),
  );
  saveSpBuffer(bufferSize);
  let spSize = spBufferForNode(bufferSize);

  // latencyHint as seconds ≈ preferred/sr — Chrome may ignore and pick its own device buffer
  // (unlike Ableton/CoreAudio · 128). Prefer 48 kHz to match Live; fall back if refused.
  let ctx: AudioContext;
  try {
    ctx = new AudioContext({
      latencyHint: audioContextLatencyHint(bufferSize, 48000),
      sampleRate: 48000,
    });
  } catch {
    ctx = new AudioContext({
      latencyHint: audioContextLatencyHint(bufferSize, 48000),
    });
  }
  const graph = new SessionMixGraph(ctx);
  const pipe = new MidiPipe();
  pipe.startAudioDrain(ctx, spSize);

  const tracks: SessionTrackDef[] = seedTracks();
  const sources: SessionSourceRuntime[] = [];

  for (const def of tracks) {
    sources.push(await bootTrack(ctx, graph, pipe, def, bufferSize));
  }

  const launcher = new SessionLauncher(pipe, () => tracks);
  launcher.onStopSource = (sourceId) => {
    const s = sources.find((x) => x.def.sourceId === sourceId);
    try {
      s?.engine.allOff();
    } catch {
      /* */
    }
  };

  const idleHosts = new Set<string>();
  launcher.onReleaseAll = () => {
    teardownAndRehost(
      graph,
      pipe,
      sources.map((s) => ({
        sourceId: s.def.sourceId,
        engine: s.engine,
        sink: s.sink,
      })),
      idleHosts,
    );
  };

  let stopIngress = () => {};
  void attachWebMidiIngress(pipe, {
    forceChannel: null,
    onStatus: () => {},
  }).then((a) => {
    stopIngress = a.stop;
  });

  const bufferListeners = new Set<(size: DemoShellSpBuffer) => void>();

  const applyBufferSize = async (size: number) => {
    const next = normalizeSpBuffer(size);
    if (next === bufferSize) return;
    bufferSize = next;
    spSize = spBufferForNode(next);
    saveSpBuffer(next);
    pipe.startAudioDrain(ctx, spSize);
    // Bypass inserts have no SP quantum — only restore dry path; skip SP retarget.
    for (const s of sources) {
      if (!s.insert || s.insert.bypass) continue;
      detachLiveInsert(s.engine, s.insert);
      const attached = await attachInsert(ctx, s.engine, s.def.insert, next);
      if (attached) {
        s.insert = attached.insert;
        s.effectDef = attached.effectDef;
        s.insertValues = attached.values;
      } else {
        s.insert = null;
        s.effectDef = null;
        s.insertValues = {};
      }
    }
    // Meters tap pre-limiter; audible out is limiter → destination.
    graph.ensureMasterOut();
    for (const fn of bufferListeners) fn(next);
  };

  const session: LiveSession = {
    ctx,
    graph,
    pipe,
    launcher,
    sources,
    tracks,
    get bufferSize() {
      return bufferSize;
    },
    get spBufferSize() {
      return spSize;
    },
    async resume() {
      if (ctx.state === 'suspended') await ctx.resume();
    },
    async addRandomTracks(count: number) {
      const defs = makeRandomTracks(count);
      for (const def of defs) {
        tracks.push(def);
        sources.push(await bootTrack(ctx, graph, pipe, def, bufferSize));
      }
      return defs;
    },
    async addScatteredTracks(
      count = SONG_TRACK_COUNT,
      maxConcurrent = MAX_CONCURRENT_PLAYING,
    ) {
      const defs = makeScatteredSongTracks(count, SONG_SCENE_COUNT, maxConcurrent);
      for (const def of defs) {
        tracks.push(def);
        sources.push(await bootTrack(ctx, graph, pipe, def, bufferSize));
      }
      return defs;
    },
    async buildScatteredSong(
      count = SONG_TRACK_COUNT,
      maxConcurrent = MAX_CONCURRENT_PLAYING,
    ) {
      launcher.stopAll();
      for (const s of [...sources]) disposeTrack(pipe, graph, s);
      sources.length = 0;
      tracks.length = 0;
      const defs = makeScatteredSongTracks(count, SONG_SCENE_COUNT, maxConcurrent);
      for (const def of defs) {
        tracks.push(def);
        sources.push(await bootTrack(ctx, graph, pipe, def, bufferSize));
      }
      graph.ensureMasterOut();
      return defs;
    },
    async addTrack(engineId) {
      const def = makeTrack(engineId);
      tracks.push(def);
      sources.push(await bootTrack(ctx, graph, pipe, def, bufferSize));
      return def;
    },
    clearAllTracks() {
      launcher.stopAll();
      for (const s of [...sources]) disposeTrack(pipe, graph, s);
      sources.length = 0;
      tracks.length = 0;
    },
    setAudioTo(sourceId, bus) {
      graph.setAudioTo(sourceId, bus);
      const t = tracks.find((x) => x.sourceId === sourceId);
      if (t) t.audioTo = bus;
    },
    setSendTarget(sourceId, which, target) {
      graph.setSourceSendTarget(sourceId, which, target);
      const t = tracks.find((x) => x.sourceId === sourceId);
      if (!t) return;
      if (which === 'A') t.sendA = target;
      else t.sendB = target;
    },
    setSendLevel(sourceId, which, level) {
      graph.setSourceSendLevel(sourceId, which, level);
      const t = tracks.find((x) => x.sourceId === sourceId);
      if (!t) return;
      if (which === 'A') t.sendALevel = level;
      else t.sendBLevel = level;
    },
    setSlot(sourceId, scene, clipId) {
      const t = tracks.find((x) => x.sourceId === sourceId);
      if (!t || scene < 0 || scene >= t.slots.length) return;
      t.slots[scene] = clipId;
    },
    async setInsert(sourceId, insertId) {
      const s = sources.find((x) => x.def.sourceId === sourceId);
      if (!s) return;
      detachLiveInsert(s.engine, s.insert);
      s.insert = null;
      s.effectDef = null;
      s.insertValues = {};
      s.def.insert = insertId ?? undefined;
      if (!insertId) return;
      const attached = await attachInsert(ctx, s.engine, insertId, bufferSize);
      if (attached) {
        s.insert = attached.insert;
        s.effectDef = attached.effectDef;
        s.insertValues = attached.values;
      }
    },
    async setBufferSize(size: number) {
      await applyBufferSize(size);
    },
    onBufferSizeChange(fn) {
      bufferListeners.add(fn);
      return () => {
        bufferListeners.delete(fn);
      };
    },
    idleHosts,
    dispose() {
      launcher.stopAll();
      stopIngress();
      pipe.stopDrain();
      for (const s of [...sources]) disposeTrack(pipe, graph, s);
      sources.length = 0;
      tracks.length = 0;
      bufferListeners.clear();
      graph.dispose();
      if (ctx.state !== 'closed') void ctx.close().catch(() => {});
    },
  };

  return session;
}

export type { LaunchState, BusId, ReturnId };
