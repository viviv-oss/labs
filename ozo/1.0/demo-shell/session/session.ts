/**
 * Durable session runtime: shared AudioContext, mix graph, MIDI pipe, clip launcher.
 * First-class demo-shell mode (not TEMP). Real sends/buses per architecture/pipeline.md.
 */

import type { EffectDef } from '../../engines/effects/core';
import type { SynthEngine } from '../../engines/synths/engine/types';
import { makeEffectInsert, type LiveInsert } from '../hosts/effect-insert';
import { INSERTS, createEffect, createSynth } from '../registry';
import { attachWebMidiIngress } from '../temp/midi-pipe/ingress-web';
import { MidiPipe } from '../temp/midi-pipe/pipe';
import { makeSynthMidiSink, type SynthMidiSink } from '../temp/midi-pipe/sink-synth';
import type { SourceMidiSink } from '../temp/midi-pipe/route';
import { SessionMixGraph, type BusId, type ReturnId } from './graph';
import { SessionLauncher, type LaunchState } from './launcher';
import {
  makeRandomTracks,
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
  resume(): Promise<void>;
  addRandomTracks(count: number): Promise<SessionTrackDef[]>;
  addTrack(engineId: SynthEngineId): Promise<SessionTrackDef>;
  clearAllTracks(): void;
  setAudioTo(sourceId: string, bus: BusId): void;
  setSendTarget(sourceId: string, which: 'A' | 'B', target: ReturnId): void;
  setSendLevel(sourceId: string, which: 'A' | 'B', level: number): void;
  setSlot(sourceId: string, scene: number, clipId: string | null): void;
  setInsert(sourceId: string, insertId: string | null): Promise<void>;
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

async function attachInsert(
  ctx: AudioContext,
  engine: SynthEngine,
  insertId: string | undefined,
): Promise<{ insert: LiveInsert; effectDef: EffectDef; values: Record<string, number> } | null> {
  if (!insertId || !engine.setInsert) return null;
  const choice = INSERTS.find((i) => i.id === insertId);
  if (!choice) return null;
  const def: EffectDef = await createEffect(choice.effectId);
  const live = makeEffectInsert(ctx, def, choice.mode);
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
  const attached = await attachInsert(ctx, engine, def.insert);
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
  try {
    s.insert?.stop();
  } catch {
    /* */
  }
  pipe.unregisterSource(s.def.sourceId);
  graph.removeSource(s.def.sourceId);
}

/** Boot the durable session: skeleton buses + seed sources + launcher. */
export async function createLiveSession(): Promise<LiveSession> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const graph = new SessionMixGraph(ctx);
  const pipe = new MidiPipe();
  pipe.startAudioDrain(ctx);

  const tracks: SessionTrackDef[] = seedTracks();
  const sources: SessionSourceRuntime[] = [];

  for (const def of tracks) {
    sources.push(await bootTrack(ctx, graph, pipe, def));
  }

  const sinkMap = () => {
    const m = new Map<string, SourceMidiSink>();
    for (const s of sources) m.set(s.def.sourceId, s.sink);
    return m;
  };

  const launcher = new SessionLauncher(
    (id) => sinkMap().get(id),
    () => tracks,
  );

  let stopIngress = () => {};
  void attachWebMidiIngress(pipe, {
    forceChannel: null,
    onStatus: () => {},
  }).then((a) => {
    stopIngress = a.stop;
  });

  const session: LiveSession = {
    ctx,
    graph,
    pipe,
    launcher,
    sources,
    tracks,
    async resume() {
      if (ctx.state === 'suspended') await ctx.resume();
    },
    async addRandomTracks(count: number) {
      const defs = makeRandomTracks(count);
      for (const def of defs) {
        tracks.push(def);
        sources.push(await bootTrack(ctx, graph, pipe, def));
      }
      return defs;
    },
    async addTrack(engineId) {
      const def = makeTrack(engineId);
      tracks.push(def);
      sources.push(await bootTrack(ctx, graph, pipe, def));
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
      try {
        s.insert?.stop();
      } catch {
        /* */
      }
      s.insert = null;
      s.effectDef = null;
      s.insertValues = {};
      s.def.insert = insertId ?? undefined;
      if (!insertId) {
        if (s.engine.setInsert) s.engine.setInsert(null);
        return;
      }
      const attached = await attachInsert(ctx, s.engine, insertId);
      if (attached) {
        s.insert = attached.insert;
        s.effectDef = attached.effectDef;
        s.insertValues = attached.values;
      }
    },
    dispose() {
      launcher.stopAll();
      stopIngress();
      pipe.stopDrain();
      for (const s of [...sources]) disposeTrack(pipe, graph, s);
      sources.length = 0;
      tracks.length = 0;
      graph.dispose();
      if (ctx.state !== 'closed') void ctx.close().catch(() => {});
    },
  };

  return session;
}

export type { LaunchState, BusId, ReturnId };
