/** Labs demo-shell only: pull an engine off the speakers when another tab is selected. */
import type { SynthEngine } from '../engines/synths/engine/types';

/** Silence + unhook + close. Safe to call more than once. */
export function disposeSynth(engine: SynthEngine | null | undefined): void {
  if (!engine) return;
  try {
    engine.allOff();
  } catch {
    /* */
  }
  try {
    engine.setVolume(0);
  } catch {
    /* */
  }
  // Master wires analyser → destination; disconnect so a suspended/leaked graph can't keep sounding.
  try {
    engine.analyser?.disconnect();
  } catch {
    /* */
  }
  const ctx = engine.context;
  if (ctx && ctx.state !== 'closed') {
    void ctx.close().catch(() => {});
  }
}
