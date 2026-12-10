/**
 * TEMP — multi-track step sequencer → MidiPipe injectors.
 * Clip launcher style: armed clips fire notes into the existing pipe (channel→source).
 */

import type { MidiPipe } from '../midi-pipe/pipe';
import { clipById, type DawClip } from './patterns';
import { DAW_TRACKS } from './tracks';

export interface TrackArm {
  sourceId: string;
  midiChannel: number;
  clipId: string;
  /** When false, track is silent in the sequencer (mixer still live). */
  armed: boolean;
}

export interface SequencerState {
  playing: boolean;
  step: number;
  bpm: number;
  bars: number;
}

export class DawSequencer {
  private pipe: MidiPipe;
  private arms: TrackArm[];
  private timer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private bpm = 120;
  private bars = 1;
  private playing = false;
  onChange: ((s: SequencerState) => void) | null = null;

  constructor(pipe: MidiPipe) {
    this.pipe = pipe;
    this.arms = DAW_TRACKS.map((t) => ({
      sourceId: t.sourceId,
      midiChannel: t.midiChannel,
      clipId: t.clipId,
      armed: true,
    }));
  }

  get state(): SequencerState {
    return { playing: this.playing, step: this.step, bpm: this.bpm, bars: this.bars };
  }

  get trackArms(): readonly TrackArm[] {
    return this.arms;
  }

  setBpm(bpm: number): void {
    this.bpm = Math.min(200, Math.max(60, bpm));
    if (this.playing) {
      this.stop();
      this.play();
    } else {
      this.emit();
    }
  }

  setArmed(sourceId: string, armed: boolean): void {
    const a = this.arms.find((t) => t.sourceId === sourceId);
    if (a) a.armed = armed;
    this.emit();
  }

  setClip(sourceId: string, clipId: string): void {
    const a = this.arms.find((t) => t.sourceId === sourceId);
    if (a && clipById(clipId)) a.clipId = clipId;
    this.emit();
  }

  play(): void {
    if (this.playing) return;
    this.playing = true;
    this.step = 0;
    this.emit();
    const stepMs = (60_000 / this.bpm) / 4; // 16ths
    this.timer = setInterval(() => this.tick(), stepMs);
    this.tick(); // immediate first step
  }

  stop(): void {
    this.playing = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // Note-offs for hanging melodic notes
    for (const arm of this.arms) {
      for (let n = 0; n < 128; n++) {
        this.pipe.injectNoteOff(arm.midiChannel, n);
      }
    }
    this.step = 0;
    this.emit();
  }

  private tick(): void {
    const stepsPerLoop = 16 * this.bars;
    for (const arm of this.arms) {
      if (!arm.armed) continue;
      const clip = clipById(arm.clipId);
      if (!clip) continue;
      this.fireStep(arm, clip, this.step % clip.steps);
    }
    this.step = (this.step + 1) % stepsPerLoop;
    this.emit();
  }

  private fireStep(arm: TrackArm, clip: DawClip, localStep: number): void {
    for (const note of clip.notes) {
      if (note.step === localStep) {
        this.pipe.injectNoteOn(arm.midiChannel, note.note, note.velocity);
        const offAt = note.length;
        // Schedule note-off after length steps (approx via delayed inject).
        const stepMs = (60_000 / this.bpm) / 4;
        window.setTimeout(() => {
          this.pipe.injectNoteOff(arm.midiChannel, note.note);
        }, Math.max(30, offAt * stepMs - 10));
      }
    }
  }

  private emit(): void {
    this.onChange?.(this.state);
  }
}
