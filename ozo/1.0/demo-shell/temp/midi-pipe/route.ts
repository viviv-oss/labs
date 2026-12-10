/**
 * TEMP — channel → source routing (architecture/instruments.md).
 * MIDI ring → route by channel / target → source.handleMidi.
 * Demo-shell only; shape toward product MIDI later.
 */

/** Sink a routed MIDI event feeds (one hosted instrument source). */
export interface SourceMidiSink {
  /** Schema: source id (e.g. source:drum-machine). */
  readonly sourceId: string;
  /** MIDI channels this source listens on (empty = none; use acceptGmAny for drums). */
  readonly midiChannels: readonly number[];
  /**
   * When true, accept GM drum-map notes on any channel (harness Tama behaviour).
   * Melodic sources should leave this false and skip GM notes when a drum source is present.
   */
  readonly acceptGmAny?: boolean;
  noteOn(note: number, velocity: number): void;
  noteOff(note: number): void;
  /** Optional CC / volume hooks (MIDI insert or source-local). */
  controlChange?(controller: number, value: number): void;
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
