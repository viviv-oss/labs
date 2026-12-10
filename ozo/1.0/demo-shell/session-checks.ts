/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Predicates for the two root causes: a note while the context is not running, and
 * more than one live graph (solo).
 */

export function contextReadyForNote(state: AudioContextState | undefined): boolean {
  return state === 'running';
}

const live = new Set<AudioContext>();

/** Close every other context so only `ctx` can reach the speakers. */
export function soloContext(ctx: AudioContext): void {
  for (const other of [...live]) {
    if (other !== ctx && other.state !== 'closed') {
      void other.close().catch(() => {});
      live.delete(other);
    }
  }
  live.add(ctx);
}

export function liveContextCount(): number {
  for (const ctx of [...live]) if (ctx.state === 'closed') live.delete(ctx);
  return live.size;
}

export function resetSoloForTests(): void {
  live.clear();
}
