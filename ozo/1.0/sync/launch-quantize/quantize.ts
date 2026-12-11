/**
 * Launch-quantization contract (transport).
 *
 * One bar only: 16 sixteenths, downbeat at step 0.
 * SessionLauncher is the gate behind this interface. A later move of the
 * scheduler into this module keeps `LaunchQuantizer` and swaps the body.
 */

/** Sixteenths in one measure. */
export const BAR_SIXTEENTHS = 16;

/** `now` fires on this call. `arm` waits for the next downbeat. */
export type LaunchTiming = 'now' | 'arm';

export interface TransportClock {
  /** True while the shared transport interval is running. */
  readonly running: boolean;
  /** Sixteenth within the bar. 0 is the downbeat. */
  readonly step: number;
}

export interface TransportTick {
  step: number;
  /** True when `step` just landed on the downbeat. */
  boundary: boolean;
}

export interface LaunchQuantizer {
  /** Idle clock, or a clock already on the downbeat, fires now. */
  decide(clock: TransportClock): LaunchTiming;
  /** One sixteenth forward. Wraps at `BAR_SIXTEENTHS`. */
  advance(step: number): TransportTick;
}

/** Fixed 1-bar quantizer. No chooser, no per-clip override. */
export function oneBarQuantizer(): LaunchQuantizer {
  return {
    decide(clock) {
      if (!clock.running || clock.step === 0) return 'now';
      return 'arm';
    },
    advance(step) {
      const next = (step + 1) % BAR_SIXTEENTHS;
      return { step: next, boundary: next === 0 };
    },
  };
}
