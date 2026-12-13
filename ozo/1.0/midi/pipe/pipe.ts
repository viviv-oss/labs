/**
 * Live MIDI pipe: injectors → ring → inserts → channel→source → sink.
 * architecture/midi.md + instruments.md. Durable labs core — not product hub.
 */
import { isGmKitNote } from './gm-kit';
import { runMidiInserts, type MidiInsert } from './inserts';
import { MidiRing, RING_CAPACITY } from './ring';
import { ChannelRoute, type SourceMidiSink } from './route';
import { aftertouch, cc, clipTrigger, noteOff, noteOn, param, pitchBend, type MidiEvent } from './types';

export interface PipeStats {
  pushed: number;
  popped: number;
  dropped: number;
  drained: number;
  lastLagMs: number;
  /** Running mean lag (ms) over drained events. */
  meanLagMs: number;
  /** Max lag (ms) since construct / resetStats. */
  maxLagMs: number;
}

export class MidiPipe {
  readonly ring: MidiRing;
  readonly route: ChannelRoute;
  readonly originMs: number;
  /** Global MIDI inserts (before channel route). */
  inserts: MidiInsert[] = [];
  private drained = 0;
  private lastLagMs = 0;
  private lagSumMs = 0;
  private maxLagMs = 0;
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

  /** Injector / ingress / clip launcher: non-blocking push into the ring. */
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

  /** `value` is the 14-bit wheel position, 0..16383 (8192 = centre). */
  injectPitchBend(channel: number, value: number): boolean {
    return this.push(pitchBend(channel, value, this.originMs));
  }

  injectAftertouch(channel: number, value: number, note?: number): boolean {
    return this.push(aftertouch(channel, value, this.originMs, note));
  }

  injectClipTrigger(channel: number, clip: number, on: boolean): boolean {
    return this.push(clipTrigger(channel, clip, on, this.originMs));
  }

  injectParam(channel: number, id: number, value: number): boolean {
    return this.push(param(channel, id, value, this.originMs));
  }

  stats(): PipeStats {
    return {
      pushed: this.ring.pushed,
      popped: this.ring.popped,
      dropped: this.ring.dropped,
      drained: this.drained,
      lastLagMs: this.lastLagMs,
      meanLagMs: this.drained ? this.lagSumMs / this.drained : 0,
      maxLagMs: this.maxLagMs,
    };
  }

  resetLagStats(): void {
    this.lagSumMs = 0;
    this.maxLagMs = 0;
    this.lastLagMs = 0;
  }

  /**
   * Drain the ring into sources (harness: audio callback try_pop).
   * Prefer startAudioDrain(ctx) so pops ride the audio quantum; pump() is for tests.
   */
  /** Drop queued events without delivering them. Session stop calls this so a late noteOn cannot sound. */
  dropPending(): number {
    let n = 0;
    while (this.ring.tryPop()) n++;
    return n;
  }

  pump(nowNs = Math.round((performance.now() - this.originMs) * 1e6)): number {
    let n = 0;
    while (true) {
      const ev = this.ring.tryPop();
      if (!ev) break;
      n++;
      this.drained++;
      const lag = Math.max(0, (nowNs - ev.enqueuedAtNs) / 1e6);
      this.lastLagMs = lag;
      this.lagSumMs += lag;
      if (lag > this.maxLagMs) this.maxLagMs = lag;
      for (const out of runMidiInserts(ev, this.inserts)) {
        this.dispatch(out);
      }
    }
    return n;
  }

  /**
   * Attach a silent ScriptProcessor so try_pop runs on the audio quantum
   * (web stand-in for harness audio-callback drain).
   * `bufferSize` defaults to 1024 — 256 was too hot under many-engine Session hosts.
   */
  startAudioDrain(ctx: AudioContext, bufferSize = 1024): void {
    this.stopDrain();
    const size = Math.max(256, bufferSize);
    const sp = ctx.createScriptProcessor(size, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    sp.onaudioprocess = () => {
      this.pump();
    };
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

    if (kind.t === 'clipTrigger' || kind.t === 'param' || kind.t === 'pitchBend' || kind.t === 'aftertouch') {
      for (const sink of this.route.forChannel(ev.channel)) {
        this.deliver(sink, ev);
      }
      return;
    }

    const note = kind.t === 'noteOn' || kind.t === 'noteOff' ? kind.note : null;
    const isGm = note != null && isGmKitNote(note);

    if (kind.t === 'noteOn' || kind.t === 'noteOff' || kind.t === 'cc') {
      if (isGm) {
        for (const sink of this.route.gmAny()) {
          this.deliver(sink, ev);
        }
      }
      for (const sink of this.route.forChannel(ev.channel)) {
        if (sink.acceptGmAny) continue;
        if (isGm && note != null && note < 60 && ev.channel === DRUM_MIDI_CH) continue;
        this.deliver(sink, ev);
      }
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
    } else if (k.t === 'pitchBend') {
      // Each side of centre has its own span, so both ends reach exactly -1 and 1.
      const off = k.value - 8192;
      sink.pitchBend?.(off / (off < 0 ? 8192 : 8191));
    } else if (k.t === 'aftertouch') {
      sink.aftertouch?.(k.value / 127, k.note);
    } else if (k.t === 'clipTrigger') {
      sink.clipTrigger?.(k.clip, k.on);
    } else if (k.t === 'param') {
      sink.param?.(k.id, k.value);
    }
  }
}

/** Default MIDI channel for melodic sources (0-based). */
export const MELODIC_MIDI_CH = 0;
/** GM drum channel convention (0-based ch 9 = MIDI ch 10). */
export const DRUM_MIDI_CH = 9;
