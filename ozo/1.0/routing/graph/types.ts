/**
 * Ozo 1.0 track schema — architecture/pipeline.md.
 * Only four first-class types. Cue/stream/monitor are taps or bus roles, not types.
 */

/** Schema track type ids — keep exact for tools / JSON. */
export type TrackType = 'source' | 'bus' | 'return' | 'master';

/**
 * One send leg. Pre- and post-fader are first-class (pipeline.md).
 * Target may be any safe acceptor (bus | return | source | master) — no cycles on main path.
 */
export interface SendSpec {
  /** Acceptor track id. */
  target: string;
  /** Linear send level 0..1. */
  level: number;
  /** Prefader when true; default post. */
  pre?: boolean;
}

/** First-class track on the durable routing graph. */
export interface TrackSpec {
  id: string;
  type: TrackType;
  /**
   * Only meaningful when type === 'bus'.
   * lock:true → no free input/monitor path; gain + sends + fixed inserts remain.
   */
  lock?: boolean;
  /** Main-path gain (fader), linear. */
  gain?: number;
  /** Main out target id. Master uses null. */
  out: string | null;
  /** Open sends (Ableton-style acceptor policy). */
  sends?: readonly SendSpec[];
}

export function isTrackType(v: string): v is TrackType {
  return v === 'source' || v === 'bus' || v === 'return' || v === 'master';
}

/** Bus lock is only meaningful on type === bus. */
export function busLocked(t: TrackSpec): boolean {
  return t.type === 'bus' && t.lock === true;
}

/**
 * Locked buses strip free input/monitor path (architecture/pipeline.md).
 * Sources may still feed a locked bus via main out (stem / drum submix).
 * Returns accept audio only via sends.
 */
export function acceptsInputPath(t: TrackSpec): boolean {
  if (t.type === 'return') return false;
  if (t.type === 'master') return true;
  if (t.type === 'source') return true;
  return !busLocked(t);
}
