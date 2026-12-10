/**
 * Scriptable Session controller — single live graph for UI + loopback API.
 * No stress-spray helpers here (those stay UI-only).
 */
import {
  createLiveSession,
  type LiveSession,
} from './session';
import {
  SONG_SCENE_COUNT,
  SONG_TRACK_COUNT,
  MAX_CONCURRENT_PLAYING,
  sceneFillCounts,
  type SessionTrackDef,
} from './tracks';
import type { LaunchState } from './launcher';

export interface SessionStatus {
  ready: boolean;
  ctxState: string | null;
  trackCount: number;
  playingCount: number;
  songPlaying: boolean;
  songScene: number;
  bpm: number;
  step: number;
  running: boolean;
  sceneFills: number[];
  songSceneCount: number;
}

export type SessionStatusListener = (s: SessionStatus) => void;

let live: LiveSession | null = null;
let lastLaunch: LaunchState = {
  playing: {},
  bpm: 120,
  step: 0,
  running: false,
  songPlaying: false,
  songScene: -1,
};
const listeners = new Set<SessionStatusListener>();

function snapshot(): SessionStatus {
  if (!live) {
    return {
      ready: false,
      ctxState: null,
      trackCount: 0,
      playingCount: 0,
      songPlaying: false,
      songScene: -1,
      bpm: lastLaunch.bpm,
      step: 0,
      running: false,
      sceneFills: [],
      songSceneCount: SONG_SCENE_COUNT,
    };
  }
  const launch = live.launcher.state;
  lastLaunch = launch;
  return {
    ready: true,
    ctxState: live.ctx.state,
    trackCount: live.tracks.length,
    playingCount: Object.keys(launch.playing).length,
    songPlaying: launch.songPlaying,
    songScene: launch.songScene,
    bpm: launch.bpm,
    step: launch.step,
    running: launch.running,
    sceneFills: sceneFillCounts(live.tracks, SONG_SCENE_COUNT),
    songSceneCount: SONG_SCENE_COUNT,
  };
}

function emit(): void {
  const s = snapshot();
  for (const fn of listeners) {
    try {
      fn(s);
    } catch {
      /* */
    }
  }
}

/** Bind an already-booted LiveSession (SessionPanel owns create/dispose). */
export function bindSession(session: LiveSession): void {
  live = session;
  const prev = session.launcher.onChange;
  session.launcher.onChange = (st) => {
    lastLaunch = st;
    prev?.(st);
    emit();
  };
  emit();
}

export function unbindSession(session?: LiveSession | null): void {
  if (session && live && session !== live) return;
  live = null;
  emit();
}

export function getSession(): LiveSession | null {
  return live;
}

export function getStatus(): SessionStatus {
  return snapshot();
}

export function onStatus(fn: SessionStatusListener): () => void {
  listeners.add(fn);
  fn(snapshot());
  return () => {
    listeners.delete(fn);
  };
}

export async function resume(): Promise<SessionStatus> {
  if (!live) throw new Error('session not ready');
  await live.resume();
  emit();
  return snapshot();
}

/** Build 20×5 uneven scatter (clears strips). Does not auto-play. */
export async function buildScatter(
  count: number = SONG_TRACK_COUNT,
  maxConcurrent: number = MAX_CONCURRENT_PLAYING,
): Promise<{ tracks: number; status: SessionStatus }> {
  if (!live) throw new Error('session not ready');
  await live.resume();
  const defs = await live.buildScatteredSong(count, maxConcurrent);
  emit();
  return { tracks: defs.length, status: snapshot() };
}

export async function playSong(barsPerScene = 2): Promise<SessionStatus> {
  if (!live) throw new Error('session not ready');
  await live.resume();
  live.launcher.playSong({ barsPerScene, sceneCount: SONG_SCENE_COUNT });
  emit();
  return snapshot();
}

export async function stop(): Promise<SessionStatus> {
  if (!live) throw new Error('session not ready');
  live.launcher.stopAll();
  emit();
  return snapshot();
}

/** Exclusive launch of one scene column (0-based). */
export async function launchScene(index: number): Promise<SessionStatus> {
  if (!live) throw new Error('session not ready');
  if (index < 0 || index >= SONG_SCENE_COUNT) {
    throw new Error(`scene index must be 0…${SONG_SCENE_COUNT - 1}`);
  }
  await live.resume();
  live.launcher.launchSceneExclusive(index);
  emit();
  return snapshot();
}

/** Advance to next song scene (wrap), exclusive. */
export async function advanceScene(): Promise<SessionStatus> {
  if (!live) throw new Error('session not ready');
  const cur = live.launcher.state.songScene;
  const next = cur < 0 ? 0 : (cur + 1) % SONG_SCENE_COUNT;
  return launchScene(next);
}

export type SessionCommand =
  | { op: 'status' }
  | { op: 'resume' }
  | { op: 'stop' }
  | { op: 'play'; barsPerScene?: number }
  | { op: 'build'; count?: number }
  | { op: 'scene'; index: number }
  | { op: 'advance' };

export async function runCommand(
  cmd: SessionCommand,
): Promise<Record<string, unknown>> {
  switch (cmd.op) {
    case 'status':
      return { ok: true, status: getStatus() };
    case 'resume':
      return { ok: true, status: await resume() };
    case 'stop':
      return { ok: true, status: await stop() };
    case 'play':
      return { ok: true, status: await playSong(cmd.barsPerScene ?? 2) };
    case 'build': {
      const r = await buildScatter(cmd.count ?? SONG_TRACK_COUNT);
      return { ok: true, tracks: r.tracks, status: r.status };
    }
    case 'scene':
      return { ok: true, status: await launchScene(cmd.index) };
    case 'advance':
      return { ok: true, status: await advanceScene() };
    default:
      throw new Error('unknown op');
  }
}

export type { SessionTrackDef };
