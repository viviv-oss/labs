/**
 * Ableton-style clip + scene launcher.
 * All note fire goes through the live MIDI pipe (architecture/midi.md) —
 * never sink.noteOn directly (plan adherence D7).
 *
 * Launch timing goes through the 1-bar quantizer in `sync/launch-quantize`.
 * This class is the gate: one armed launch, replaced by the next request,
 * cancelled by stopAll. Scene, clip, exclusive, song, and MIDI share it.
 */

import type { MidiPipe } from '../../midi/pipe/pipe';
import { oneBarQuantizer, type LaunchQuantizer } from '../../sync/launch-quantize';
import { clipById, type SessionClip } from './clips';
import { SCENE_COUNT, SONG_SCENE_COUNT, type SessionTrackDef } from './tracks';

export interface LaunchState {
  /** sourceId → active scene index (or -1). */
  playing: Record<string, number>;
  bpm: number;
  /** Global transport step while any clip is running. */
  step: number;
  running: boolean;
  /** True while exclusive scene sequencer (▶ song) is advancing. */
  songPlaying: boolean;
  /** Active song scene index, or -1 when not in song mode. */
  songScene: number;
}

export interface PlaySongOpts {
  /** Bars to hold each scene before advancing (16ths × 4). Default 2. */
  barsPerScene?: number;
  /**
   * How many leading scene columns to advance (default SONG_SCENE_COUNT=5).
   * Always sequential 0…n-1 — does not skip empty columns.
   */
  sceneCount?: number;
}

type TrackLookup = () => readonly SessionTrackDef[];

export class SessionLauncher {
  private pipe: MidiPipe;
  private tracks: TrackLookup;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private offTimers: Array<ReturnType<typeof setTimeout> | number> = [];
  private localStep = new Map<string, number>();
  private playing: Record<string, number> = {};
  private bpm = 120;
  private globalStep = 0;
  private clock: ReturnType<typeof setInterval> | null = null;
  private songTimer: ReturnType<typeof setTimeout> | null = null;
  private songPlaying = false;
  private songScene = -1;
  private songScenes: number[] = [];
  private songCursor = 0;
  private songBarsPerScene = 2;
  /** Next launch, held until the transport downbeat. Latest request wins. */
  private armed: (() => void) | null = null;
  private readonly quantizer: LaunchQuantizer = oneBarQuantizer();
  onChange: ((s: LaunchState) => void) | null = null;
  /**
   * Per-source silence (engine.allOff). Prefer this over spraying 128 noteOffs on a
   * shared MIDI channel — that killed sibling strips once ~10+ tracks reused ch 9 / wraps.
   */
  onStopSource: ((sourceId: string) => void) | null = null;
  /**
   * Global stop, after the clock and armed launch are cancelled and before emit.
   * Session uses this to disconnect holders and re-host them silent.
   * Per-track stop keeps `onStopSource` and does not call this.
   */
  onReleaseAll: (() => void) | null = null;

  constructor(pipe: MidiPipe, tracks: TrackLookup) {
    this.pipe = pipe;
    this.tracks = tracks;
  }

  get state(): LaunchState {
    return {
      playing: { ...this.playing },
      bpm: this.bpm,
      step: this.globalStep,
      running: Object.keys(this.playing).length > 0 || this.songPlaying,
      songPlaying: this.songPlaying,
      songScene: this.songScene,
    };
  }

  setBpm(bpm: number): void {
    this.bpm = Math.min(200, Math.max(60, bpm));
    const snap = { ...this.playing };
    this.stopAll();
    for (const [sourceId, scene] of Object.entries(snap)) {
      this.launchClip(sourceId, scene);
    }
    this.emit();
  }

  /** Launch one clip slot on a track (stops prior clip on that track). */
  launchClip(sourceId: string, sceneIndex: number): void {
    if (!this.clipReady(sourceId, sceneIndex)) return;
    this.enqueue(() => this.startClip(sourceId, sceneIndex));
  }

  /** Launch a whole scene row across every track that has a clip in that slot. */
  launchScene(sceneIndex: number): void {
    this.clearSongTimer();
    this.songPlaying = false;
    this.songScene = -1;
    if (sceneIndex < 0 || sceneIndex >= SCENE_COUNT) return;
    this.enqueue(() => {
      for (const t of this.tracks()) {
        if (t.slots[sceneIndex]) this.startClip(t.sourceId, sceneIndex);
      }
    });
  }

  /**
   * Stop everything, then launch only this scene's filled clips.
   * Needed for song scatter: advancing scenes must not leave prior columns running
   * (launchScene alone would stack concurrent play past the ≤15 cap).
   * The stop waits with the start, so a running loop keeps sounding until the bar.
   */
  launchSceneExclusive(sceneIndex: number): void {
    if (sceneIndex < 0 || sceneIndex >= SCENE_COUNT) return;
    this.enqueue(() => this.commitSceneExclusive(sceneIndex));
  }

  /**
   * Play the whole Session “song”: exclusive advance through scenes 0…sceneCount-1
   * in order (default 5). Empty columns still hold for barsPerScene so the song
   * always walks all five. Peak concurrent = max filled column (≤15 when scattered).
   */
  playSong(opts?: PlaySongOpts): void {
    this.clearSongTimer();
    this.songBarsPerScene = Math.max(1, Math.min(16, opts?.barsPerScene ?? 2));
    const n = Math.min(
      SCENE_COUNT,
      Math.max(1, opts?.sceneCount ?? SONG_SCENE_COUNT),
    );
    this.songScenes = Array.from({ length: n }, (_, i) => i);
    this.songPlaying = true;
    this.songCursor = 0;
    this.advanceSongScene();
  }

  /** How many sources are actively playing right now. */
  playingCount(): number {
    return Object.keys(this.playing).length;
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
    const scene = this.playing[sourceId] ?? 0;
    delete this.playing[sourceId];
    const track = this.tracks().find((t) => t.sourceId === sourceId);
    const ch = track?.midiChannel ?? 0;
    // Source-local allOff — never channel-wide noteOff storms (shared ch kills siblings).
    this.onStopSource?.(sourceId);
    this.pipe.injectClipTrigger(ch, scene, false);
    if (Object.keys(this.playing).length === 0) this.clearClock();
    if (emit) this.emit();
  }

  stopAll(): void {
    // Clock and armed launches finish before any holder is touched.
    this.armed = null;
    this.clearSongTimer();
    this.songPlaying = false;
    this.songScene = -1;
    this.songScenes = [];
    this.songCursor = 0;
    this.clearClock();
    this.globalStep = 0;

    if (this.onReleaseAll) {
      for (const id of [...this.timers.keys()]) {
        const timer = this.timers.get(id);
        if (timer) clearInterval(timer);
      }
      this.timers.clear();
      this.localStep.clear();
      for (const t of this.offTimers) clearTimeout(t);
      this.offTimers = [];
      for (const [id, scene] of Object.entries(this.playing)) {
        const track = this.tracks().find((t) => t.sourceId === id);
        this.pipe.injectClipTrigger(track?.midiChannel ?? 0, scene, false);
      }
      this.playing = {};
      // Voices are still in the engines here. allOff would drop those refs first.
      this.onReleaseAll();
    } else {
      for (const id of [...this.timers.keys()]) this.stopTrack(id, false);
      for (const t of this.offTimers) clearTimeout(t);
      this.offTimers = [];
    }
    this.emit();
  }

  /**
   * One sixteenth of the shared transport.
   * The clock calls this. Armed launches fire when the step wraps to 0.
   */
  advanceTransport(): void {
    const tick = this.quantizer.advance(this.globalStep);
    this.globalStep = tick.step;
    if (tick.boundary) this.flushArmed();
    this.emit();
  }

  private advanceSongScene(): void {
    if (!this.songPlaying) return;
    if (this.songCursor >= this.songScenes.length) {
      this.songPlaying = false;
      this.songScene = -1;
      this.stopAll();
      return;
    }
    const scene = this.songScenes[this.songCursor]!;
    this.songCursor += 1;
    // Hold starts when the scene actually fires, measured from that downbeat.
    this.enqueue(() => {
      if (!this.songPlaying) return;
      this.commitSceneExclusive(scene);
      this.armSongHold();
    });
  }

  private armSongHold(): void {
    this.clearSongTimer();
    const stepMs = 60_000 / this.bpm / 4;
    const holdMs = this.songBarsPerScene * 16 * stepMs;
    this.songTimer = setTimeout(() => this.advanceSongScene(), holdMs);
  }

  private clearSongTimer(): void {
    if (this.songTimer) {
      clearTimeout(this.songTimer);
      this.songTimer = null;
    }
  }

  private ensureClock(): void {
    if (this.clock) return;
    this.globalStep = 0;
    const stepMs = 60_000 / this.bpm / 4;
    this.clock = setInterval(() => this.advanceTransport(), stepMs);
  }

  /**
   * Fire now when the clock is stopped or already on the downbeat.
   * Otherwise replace the single armed launch.
   */
  private enqueue(fire: () => void): void {
    const timing = this.quantizer.decide({
      running: this.clock !== null,
      step: this.globalStep,
    });
    if (timing === 'now') {
      this.armed = null;
      fire();
      return;
    }
    this.armed = fire;
  }

  private flushArmed(): void {
    const fire = this.armed;
    if (!fire) return;
    this.armed = null;
    fire();
  }

  private clipReady(sourceId: string, sceneIndex: number): boolean {
    const track = this.tracks().find((t) => t.sourceId === sourceId);
    if (!track) return false;
    const clipId = track.slots[sceneIndex];
    return clipId != null && clipById(clipId) != null;
  }

  /** Start a clip immediately. Caller has already passed the quantizer. */
  private startClip(sourceId: string, sceneIndex: number): void {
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

    // Clip trigger as first-class pipe kind, then note events via ring.
    this.pipe.injectClipTrigger(track.midiChannel, sceneIndex, true);

    const stepMs = 60_000 / this.bpm / 4;
    const timer = setInterval(() => {
      const step = this.localStep.get(sourceId) ?? 0;
      this.fireStep(track.midiChannel, clip, step % clip.steps);
      this.localStep.set(sourceId, step + 1);
    }, stepMs);
    this.timers.set(sourceId, timer);
    this.fireStep(track.midiChannel, clip, 0);
    this.localStep.set(sourceId, 1);
    this.emit();
  }

  private commitSceneExclusive(sceneIndex: number): void {
    for (const id of [...this.timers.keys()]) this.stopTrack(id, false);
    for (const t of this.offTimers) clearTimeout(t);
    this.offTimers = [];
    for (const t of this.tracks()) {
      if (t.slots[sceneIndex]) this.startClip(t.sourceId, sceneIndex);
    }
    this.songScene = sceneIndex;
    this.emit();
  }

  private clearClock(): void {
    if (this.clock) {
      clearInterval(this.clock);
      this.clock = null;
    }
  }

  /** Inject clip step notes into the ring — never call sinks here. */
  private fireStep(channel: number, clip: SessionClip, localStep: number): void {
    const stepMs = 60_000 / this.bpm / 4;
    for (const note of clip.notes) {
      if (note.step !== localStep) continue;
      this.pipe.injectNoteOn(channel, note.note, note.velocity);
      const t = setTimeout(() => {
        this.pipe.injectNoteOff(channel, note.note);
      }, Math.max(30, note.length * stepMs - 10));
      this.offTimers.push(t);
    }
  }

  private emit(): void {
    this.onChange?.(this.state);
  }
}
