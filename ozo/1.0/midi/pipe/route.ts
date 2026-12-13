/**
 * Channel → source routing (architecture/instruments.md).
 * MIDI ring → inserts → route by channel / target → source sink.
 */

/** Sink a routed MIDI event feeds (one hosted instrument source). */
export interface SourceMidiSink {
  /** Schema: source id (e.g. source:drum-machine). */
  readonly sourceId: string;
  /** MIDI channels this source listens on (empty = none; use acceptGmAny for drums). */
  readonly midiChannels: readonly number[];
  /**
   * When true, accept GM drum-map notes on any channel (harness Tama behaviour).
   * Melodic sources should leave this false.
   */
  readonly acceptGmAny?: boolean;
  noteOn(note: number, velocity: number): void;
  noteOff(note: number): void;
  /** Optional CC / volume hooks. */
  controlChange?(controller: number, value: number): void;
  /** Optional wheel hook: -1..1, 0 is centre. The sink picks its own range in semitones. */
  pitchBend?(amount: number): void;
  /** Optional pressure hook: 0..1. `note` is set for per-key pressure only. */
  aftertouch?(amount: number, note?: number): void;
  /** Optional clip-trigger hook (pipe kind). */
  clipTrigger?(clip: number, on: boolean): void;
  /** Optional param automation hook (pipe kind). */
  param?(id: number, value: number): void;
}

/** Channel → source registry. */
export class ChannelRoute {
  private readonly byId = new Map<string, SourceMidiSink>();

  register(sink: SourceMidiSink): void {
    this.byId.set(sink.sourceId, sink);
  }

  unregister(sourceId: string): void {
    this.byId.delete(sourceId);
  }

  /** Read-only ids still registered. Does not unregister. */
  sourceIds(): readonly string[] {
    return [...this.byId.keys()];
  }

  get(sourceId: string): SourceMidiSink | undefined {
    return this.byId.get(sourceId);
  }

  all(): readonly SourceMidiSink[] {
    return [...this.byId.values()];
  }

  /** Sources that should see this channel (exact listen list). */
  forChannel(channel: number): SourceMidiSink[] {
    return this.all().filter((s) => s.midiChannels.includes(channel));
  }

  /** Drum-style sources that accept GM on any channel. */
  gmAny(): SourceMidiSink[] {
    return this.all().filter((s) => s.acceptGmAny);
  }
}
