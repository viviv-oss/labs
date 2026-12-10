/**
 * Gate 5 — MIDI ↔ audio join helpers.
 * Pipe-driven sources feed the durable MixGraph (architecture/instruments.md).
 */
import { MixGraph } from '../../routing/graph/graph';
import type { TrackSpec } from '../../routing/graph/types';
import { CORE_SKELETON } from '../../routing/graph/topology';
import { MidiPipe } from './pipe';
import type { SourceMidiSink } from './route';

export interface JoinedVoice {
  sourceId: string;
  channel: number;
  /** Simple gain envelope driven by note on/off via the pipe. */
  amp: number;
  target: number;
}

/**
 * Build a minimal source→bus→master graph with MIDI-driven tone sources.
 * Producers must use pipe.inject* — never sink.noteOn from outside.
 */
export function createMidiAudioJoin(opts?: {
  sources?: { sourceId: string; channel: number; bus: string }[];
}): { pipe: MidiPipe; graph: MixGraph; voices: JoinedVoice[] } {
  const defs =
    opts?.sources ??
    ([
      { sourceId: 'source:melodic', channel: 0, bus: 'bus:music' },
      { sourceId: 'source:drums', channel: 9, bus: 'bus:drums' },
    ] as const);

  const tracks: TrackSpec[] = [
    ...CORE_SKELETON,
    ...defs.map((d) => ({
      id: d.sourceId,
      type: 'source' as const,
      out: d.bus,
      gain: 1,
    })),
  ];
  const graph = new MixGraph(tracks);
  const pipe = new MidiPipe(2048);
  const voices: JoinedVoice[] = defs.map((d) => ({
    sourceId: d.sourceId,
    channel: d.channel,
    amp: 0,
    target: 0,
  }));

  for (const v of voices) {
    const sink: SourceMidiSink = {
      sourceId: v.sourceId,
      midiChannels: [v.channel],
      acceptGmAny: v.channel === 9,
      noteOn(_note, velocity) {
        v.target = Math.max(v.target, velocity);
      },
      noteOff() {
        v.target = 0;
      },
    };
    pipe.registerSource(sink);
    graph.setSourceRenderer(v.sourceId, (out) => {
      for (let i = 0; i < out.length; i++) {
        v.amp += (v.target - v.amp) * 0.01;
        out[i] = v.amp * 0.4;
      }
    });
  }

  return { pipe, graph, voices };
}
