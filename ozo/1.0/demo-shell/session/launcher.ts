/**
 * Ableton-style clip + scene launcher.
 * Fires notes into a specific source sink (multi-track / multi-scene at once).
 */

import type { SourceMidiSink } from '../temp/midi-pipe/route';
import { clipById, type SessionClip } from './clips';
import { SCENE_COUNT, type SessionTrackDef } from './tracks';

export interface LaunchState {
  /** sourceId → active scene index (or -1). */
  playing: Record<string, number>;
  bpm: number;
  /** Global transport step while any clip is running. */
  step: number;
  running: boolean;
}

type SinkLookup = (sourceId: string) => SourceMidiSink | undefined;
type TrackLookup = () => readonly SessionTrackDef[];

export class SessionLauncher {
  private sinks: SinkLookup;
  private tracks: TrackLookup;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private offTimers: Array<ReturnType<typeof setTimeout> | number> = [];
  private localStep = new Map<string, number>();
  private playing: Record<string, number> = {};
  private bpm = 120;
  private globalStep = 0;
  private clock: ReturnType<typeof setInterval> | null = null;
  onChange: ((s: LaunchState) => void) | null = null;

  constructor(sinks: SinkLookup, tracks: TrackLookup) {
    this.sinks = sinks;
    this.tracks = tracks;
  }

  get state(): LaunchState {
    return {
      playing: { ...this.playing },
      bpm: this.bpm,
      step: this.globalStep,
      running: Object.keys(this.playing).length > 0,
    };
  }

  setBpm(bpm: number): void {
    this.bpm = Math.min(200, Math.max(60, bpm));
    // Restart active clips at new tempo
    const snap = { ...this.playing };
    this.stopAll();
    for (const [sourceId, scene] of Object.entries(snap)) {
      this.launchClip(sourceId, scene);
    }
    this.emit();
  }

  /** Launch one clip slot on a track (stops prior clip on that track). */
  launchClip(sourceId: string, sceneIndex: number): void {
    const track = this.tracks().find((t) => t.sourceId === sourceId);
    if (!track) return;
    const clipId = track.slots[sceneIndex];
    if (!clipId) return;
    const clip = clipById(clipId);
    if (!clip) return;

    this.stopTrack(sourceId, false);
    this.playing[sourceId] = sceneIndex;
    this.localStep.set(sourceId, 0);
    this.ensureClock();

    const stepMs = (60_000 / this.bpm) / 4;
    const timer = setInterval(() => {
      const step = this.localStep.get(sourceId) ?? 0;
      this.fireStep(sourceId, clip, step % clip.steps);
      this.localStep.set(sourceId, step + 1);
    }, stepMs);
    this.timers.set(sourceId, timer);
    this.fireStep(sourceId, clip, 0);
    this.localStep.set(sourceId, 1);
    this.emit();
  }

  /** Launch a whole scene row across every track that has a clip in that slot. */
  launchScene(sceneIndex: number): void {
    if (sceneIndex < 0 || sceneIndex >= SCENE_COUNT) return;
    for (const t of this.tracks()) {
      if (t.slots[sceneIndex]) this.launchClip(t.sourceId, sceneIndex);
    }
  }

  /** Launch several tracks' current/first filled slot at once. */
  launchTracks(sourceIds: string[]): void {
    for (const id of sourceIds) {
      const t = this.tracks().find((x) => x.sourceId === id);
      if (!t) continue;
      const idx = this.playing[id] ?? t.slots.findIndex((c) => c != null);
      if (idx >= 0) this.launchClip(id, idx);
    }
  }

  stopTrack(sourceId: string, emit = true): void {
    const timer = this.timers.get(sourceId);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(sourceId);
    }
    this.localStep.delete(sourceId);
    delete this.playing[sourceId];
    const sink = this.sinks(sourceId);
    if (sink) {
      for (let n = 0; n < 128; n++) sink.noteOff(n);
    }
    if (Object.keys(this.playing).length === 0) this.clearClock();
    if (emit) this.emit();
  }

  stopAll(): void {
    for (const id of [...this.timers.keys()]) this.stopTrack(id, false);
    for (const t of this.offTimers) clearTimeout(t);
    this.offTimers = [];
    this.clearClock();
    this.globalStep = 0;
    this.emit();
  }

  private ensureClock(): void {
    if (this.clock) return;
    const stepMs = (60_000 / this.bpm) / 4;
    this.clock = setInterval(() => {
      this.globalStep = (this.globalStep + 1) % 16;
      this.emit();
    }, stepMs);
  }

  private clearClock(): void {
    if (this.clock) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }

  private fireStep(sourceId: string, clip: SessionClip, localStep: number): void {
    const sink = this.sinks(sourceId);
    if (!sink) return;
    const stepMs = (60_000 / this.bpm) / 4;
    for (const note of clip.notes) {
      if (note.step !== localStep) continue;
      sink.noteOn(note.note, note.velocity / 127);
      const t = setTimeout(() => {
        sink.noteOff(note.note);
      }, Math.max(30, note.length * stepMs - 10));
      this.offTimers.push(t);
    }
  }

  private emit(): void {
    this.onChange?.(this.state);
  }
}
