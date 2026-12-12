/**
 * Global session stop: disconnect the five holders, then re-host the same engines silent.
 * Does not remove tracks. `disposeTrack` stays the explicit removal path.
 */
import type { SynthEngine } from '../../engines/synths/engine/types';
import type { SourceMidiSink } from '../../midi/pipe/route';
import type { MidiPipe } from '../../midi/pipe/pipe';
import {
  SessionMixGraph,
  SOURCE_STRIP_BASE_LEVEL,
  type BusId,
  type SendAcceptorId,
} from './graph';

export interface StopSource {
  sourceId: string;
  engine: SynthEngine;
  sink: SourceMidiSink;
}

interface HeldRouting {
  sourceId: string;
  engine: SynthEngine;
  sink: SourceMidiSink;
  audioTo: BusId;
  sendA: SendAcceptorId;
  sendB: SendAcceptorId;
  sendALevel: number;
  sendBLevel: number;
  level: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

function releaseEngine(engine: SynthEngine): void {
  if (typeof engine.releaseGraph === 'function') {
    engine.releaseGraph();
    return;
  }
  try {
    engine.allOff();
  } catch {
    /* */
  }
}

function rehostEngine(engine: SynthEngine, dest: AudioNode): void {
  engine.rehost?.(dest);
}

/**
 * Drop pending MIDI, disconnect every source's holders, then put the same engines
 * back into fresh silent strips and routes. `idleHosts` is the set the graph panel
 * reads as clear.
 */
export function teardownAndRehost(
  graph: SessionMixGraph,
  pipe: MidiPipe,
  sources: readonly StopSource[],
  idleHosts: Set<string>,
): void {
  pipe.dropPending();
  const held: HeldRouting[] = [];
  for (const s of sources) {
    const strip = graph.sources.get(s.sourceId);
    held.push({
      sourceId: s.sourceId,
      engine: s.engine,
      sink: s.sink,
      audioTo: strip?.audioTo ?? 'bus:music',
      sendA: strip?.sendA.target ?? 'return:delay',
      sendB: strip?.sendB.target ?? 'return:reverb',
      sendALevel: strip?.sendA.level ?? 0,
      sendBLevel: strip?.sendB.level ?? 0,
      level: strip?.level ?? SOURCE_STRIP_BASE_LEVEL,
      pan: strip?.panValue ?? 0,
      muted: strip?.muted ?? false,
      solo: strip?.solo ?? false,
    });
    releaseEngine(s.engine);
    if (graph.sources.has(s.sourceId)) graph.removeSource(s.sourceId);
    pipe.unregisterSource(s.sourceId);
  }
  pipe.dropPending();
  idleHosts.clear();
  for (const s of held) {
    const strip = graph.addSource(
      s.sourceId,
      s.audioTo,
      s.sendA,
      s.sendB,
      s.sendALevel,
      s.sendBLevel,
    );
    if (s.muted) graph.setMute(s.sourceId, true);
    if (s.solo) graph.setSolo(s.sourceId, true);
    if (s.pan !== 0) graph.setPan(s.sourceId, s.pan);
    graph.setLevel(s.sourceId, s.level);
    rehostEngine(s.engine, strip.input);
    pipe.registerSource(s.sink);
    idleHosts.add(s.sourceId);
  }
  pipe.dropPending();
  graph.ensureMasterOut();
}
