/**
 * TEMP — live MIDI pipe: injectors → ring → inserts → channel→source → sink.
 * Mirrors architecture/midi.md + instruments.md (harness graph apply_midi).
 * Demo-shell only — shape toward product MIDI; not a product hub fanout.
 */
import { gmVoice } from './gm';
import { runMidiInserts, type MidiInsert } from './inserts';
import { MidiRing, RING_CAPACITY } from './ring';
import { ChannelRoute, type SourceMidiSink } from './route';
import { cc, noteOff, noteOn, type MidiEvent } from './types';

export interface PipeStats {
  pushed: number;
  popped: number;
  dropped: number;
  drained: number;
  lastLagMs: number;
}

export class MidiPipe {
  readonly ring: MidiRing;
  readonly route: ChannelRoute;
  readonly originMs: number;
  /** Global MIDI inserts (before channel route). */
  inserts: MidiInsert[] = [];
  private drained = 0;
  private lastLagMs = 0;
  private drainTimer: ReturnType<typeof setInterval> | null = null;
  private sp: ScriptProcessorNode | null = null;
  private mute: GainNode | null = null;
  private silent: ConstantSourceNode | null = null;

  constructor(capacity = RING_CAPACITY) {
    this.ring = new MidiRing(capacity);
    this.route = new ChannelRoute();
    this.originMs = performance.now();
  }

  registerSource(sink: SourceMidiSink): void {
    this.route.register(sink);
  }

  unregisterSource(sourceId: string): void {
    this.route.unregister(sourceId);
  }

  /** Injector / ingress: non-blocking push into the ring. */
  push(ev: MidiEvent): boolean {
    return this.ring.tryPush(ev);
  }

  injectNoteOn(channel: number, note: number, velocity: number): boolean {
    return this.push(noteOn(channel, note, velocity, this.originMs));
  }

  injectNoteOff(channel: number, note: number): boolean {
    return this.push(noteOff(channel, note, this.originMs));
  }

  injectCc(channel: number, controller: number, value: number): boolean {
    return this.push(cc(channel, controller, value, this.originMs));
  }

  stats(): PipeStats {
    return {
      pushed: this.ring.pushed,
      popped: this.ring.popped,
      dropped: this.ring.dropped,
      drained: this.drained,
      lastLagMs: this.lastLagMs,
    };
  }

  /**
   * Drain the ring into sources (harness: audio callback try_pop).
   * Prefer startAudioDrain(ctx) so pops ride the audio quantum; pump() is for tests.
   */
  pump(nowNs = Math.round((performance.now() - this.originMs) * 1e6)): number {
    let n = 0;
    while (true) {
      const ev = this.ring.tryPop();
      if (!ev) break;
      n++;
      this.drained++;
      this.lastLagMs = Math.max(0, (nowNs - ev.enqueuedAtNs) / 1e6);
      for (const out of runMidiInserts(ev, this.inserts)) {
        this.dispatch(out);
      }
    }
    return n;
  }

  /**
   * Attach a silent ScriptProcessor so try_pop runs on the audio thread-ish quantum
   * (demo approximation of harness audio-callback drain).
   */
  startAudioDrain(ctx: AudioContext): void {
    this.stopDrain();
    const sp = ctx.createScriptProcessor(256, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    sp.onaudioprocess = () => {
      this.pump();
    };
    // Keep the node in the graph so the callback fires (demo stand-in for audio-thread pop).
    const silent = ctx.createConstantSource();
    silent.offset.value = 0;
    silent.connect(sp);
    sp.connect(mute);
    mute.connect(ctx.destination);
    try {
      silent.start();
    } catch {
      /* already started */
    }
    this.sp = sp;
    this.mute = mute;
    this.silent = silent;
    // Fallback ticker if ScriptProcessor is starved (suspended context).
    this.drainTimer = setInterval(() => {
      if (ctx.state === 'running') this.pump();
    }, 16);
  }

  stopDrain(): void {
    if (this.drainTimer) {
      clearInterval(this.drainTimer);
      this.drainTimer = null;
    }
    if (this.silent) {
      try {
        this.silent.stop();
      } catch {
        /* */
      }
      try {
        this.silent.disconnect();
      } catch {
        /* */
      }
      this.silent = null;
    }
    if (this.sp) {
      this.sp.onaudioprocess = null;
      try {
        this.sp.disconnect();
      } catch {
        /* */
      }
      this.sp = null;
    }
    if (this.mute) {
      try {
        this.mute.disconnect();
      } catch {
        /* */
      }
      this.mute = null;
    }
  }

  /** Harness-shaped dispatch: GM-any drums + channel-matched melodic sources. */
  private dispatch(ev: MidiEvent): void {
    const kind = ev.kind;
    const note =
      kind.t === 'noteOn' || kind.t === 'noteOff' ? kind.note : null;
    const isGm = note != null && gmVoice(note) != null;

    if (kind.t === 'noteOn' || kind.t === 'noteOff' || kind.t === 'cc') {
      // Drum sources: accept GM notes on any channel (harness Tama).
      if (isGm) {
        for (const sink of this.route.gmAny()) {
          this.deliver(sink, ev);
        }
      }
      // Channel listeners. Skip GM kit notes only on the drum channel so pads/ch10
      // don't also hit melodic sources — but melodic channels may play low note
      // numbers as pitched notes (bassline 36–43). That was silencing non-drums.
      for (const sink of this.route.forChannel(ev.channel)) {
        if (sink.acceptGmAny) continue; // already delivered above
        if (isGm && note != null && note < 60 && ev.channel === DRUM_MIDI_CH) continue;
        this.deliver(sink, ev);
      }
      return;
    }
  }

  private deliver(sink: SourceMidiSink, ev: MidiEvent): void {
    const k = ev.kind;
    if (k.t === 'noteOn') {
      if (k.velocity > 0) sink.noteOn(k.note, k.velocity / 127);
      else sink.noteOff(k.note);
    } else if (k.t === 'noteOff') {
      sink.noteOff(k.note);
    } else if (k.t === 'cc') {
      sink.controlChange?.(k.controller, k.value);
    }
  }
}

/** Default MIDI channel for melodic demo sources (0-based). */
export const MELODIC_MIDI_CH = 0;
/** GM drum channel convention (0-based ch 9 = MIDI ch 10). */
export const DRUM_MIDI_CH = 9;
