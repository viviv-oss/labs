/** How a still-held graph node reads against transport. Diagnostic only. */
export type HolderMark = 'active' | 'orphaned' | 'clear' | 'held';

/**
 * active: transport is running and this source is playing, and the holder still has the node.
 * orphaned: transport has stopped after this source played, and the holder still has the node.
 * held: the node exists, but this source has not played yet.
 * clear: the holder has nothing.
 */
export function markHolder(opts: {
  present: boolean;
  transportRunning: boolean;
  sourcePlaying: boolean;
  playedThisSource: boolean;
  /** Global stop disconnected this holder and put a silent graph back. */
  idleHost?: boolean;
}): HolderMark {
  if (!opts.present) return 'clear';
  if (opts.transportRunning && opts.sourcePlaying) return 'active';
  if (opts.idleHost && !opts.transportRunning && !opts.sourcePlaying) return 'clear';
  if (!opts.transportRunning && opts.playedThisSource) return 'orphaned';
  return 'held';
}
