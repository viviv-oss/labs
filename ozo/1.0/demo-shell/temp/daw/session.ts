/**
 * TEMP — multi-source DAW session: shared AudioContext, mix graph, MIDI pipe, engines.
 * Fixes the solo-host bug (only drums audible) by hostIn → channel strips → buses → master.
 */

import type { EffectDef } from '../../../engines/effects/core';
import type { SynthEngine } from '../../../engines/synths/engine/types';
import { makeEffectInsert, type LiveInsert } from '../../hosts/effect-insert';
import { INSERTS, createEffect, createSynth } from '../../registry';
import { attachWebMidiIngress } from '../midi-pipe/ingress-web';
import { MidiPipe } from '../midi-pipe/pipe';
import { makeSynthMidiSink } from '../midi-pipe/sink-synth';
import { DemoMixGraph } from './graph';
import { DawSequencer } from './sequencer';
import { DAW_TRACKS, type DawTrackDef } from './tracks';

type Hostable = SynthEngine & {
  hostIn?(ctx: AudioContext, dest: AudioNode): void;
};

export interface DawSourceRuntime {
  def: DawTrackDef;
  engine: SynthEngine;
  insert: LiveInsert | null;
}

export interface DawSession {
  ctx: AudioContext;
  graph: DemoMixGraph;
  pipe: MidiPipe;
  sequencer: DawSequencer;
  sources: DawSourceRuntime[];
  ready: Promise<void>;
  resume(): Promise<void>;
  dispose(): void;
}

async function applyTrackSound(engine: SynthEngine, def: DawTrackDef): Promise<void> {
  await engine.ready;
  if (def.preset) {
    try {
      engine.loadPreset(def.preset);
    } catch {
      /* unknown preset — params may still apply */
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
): Promise<LiveInsert | null> {
  if (!insertId || !engine.setInsert) return null;
  const choice = INSERTS.find((i) => i.id === insertId);
  if (!choice) return null;
  const def: EffectDef = await createEffect(choice.effectId);
  const live = makeEffectInsert(ctx, def, choice.mode);
  if (choice.mode !== undefined) live.dsp.setParam('mode', choice.mode);
  engine.setInsert(live);
  return live;
}

/** Boot the TEMP DAW: one context, all descriptive synth sources, pipe + sequencer. */
export async function createDawSession(): Promise<DawSession> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const graph = new DemoMixGraph(ctx);
  const pipe = new MidiPipe();
  pipe.startAudioDrain(ctx, 1024);

  const sources: DawSourceRuntime[] = [];
  const readyParts: Promise<void>[] = [];

  for (const def of DAW_TRACKS) {
    const engine = (await createSynth(def.engineId)) as Hostable;
    const stripIn = graph.sourceInput(def.sourceId);
    if (!engine.hostIn) {
      throw new Error(`${def.engineId}: missing hostIn — cannot join shared DAW graph`);
    }
    engine.hostIn(ctx, stripIn);
    engine.start();

    const sink = makeSynthMidiSink(engine, {
      sourceId: def.sourceId,
      midiChannels: [def.midiChannel],
      acceptGmAny: def.acceptGmAny,
    });
    pipe.registerSource(sink);

    readyParts.push(
      (async () => {
        await applyTrackSound(engine, def);
        const insert = await attachInsert(ctx, engine, def.insert);
        sources.push({ def, engine, insert });
      })(),
    );
  }

  await Promise.all(readyParts);

  // Keep sources ordered like DAW_TRACKS
  sources.sort(
    (a, b) =>
      DAW_TRACKS.findIndex((t) => t.sourceId === a.def.sourceId) -
      DAW_TRACKS.findIndex((t) => t.sourceId === b.def.sourceId),
  );

  const sequencer = new DawSequencer(pipe);

  let stopIngress = () => {};
  void attachWebMidiIngress(pipe, {
    forceChannel: null, // multi-channel: honour wire channel → route
    onStatus: () => {},
  }).then((a) => {
    stopIngress = a.stop;
  });

  const dispose = () => {
    sequencer.stop();
    stopIngress();
    pipe.stopDrain();
    for (const s of sources) {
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
    }
    graph.dispose();
    if (ctx.state !== 'closed') void ctx.close().catch(() => {});
  };

  return {
    ctx,
    graph,
    pipe,
    sequencer,
    sources,
    ready: Promise.resolve(),
    async resume() {
      if (ctx.state === 'suspended') await ctx.resume();
    },
    dispose,
  };
}
