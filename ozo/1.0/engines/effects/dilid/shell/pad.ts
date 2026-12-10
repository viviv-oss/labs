// dilid's speed/pitch pad mapping, pure (the pop and the tests use it).
/** The pad's axes: across is speed (¼× to 4×, log) or, in Smear, how far it stretches (8× to 1000×); up is pitch ±12. */
export const pad = {
  speedTo: (x: number) => 2 ** (-2 + 4 * x),
  speedFrom: (s: number) => (Math.log2(Math.min(4, Math.max(0.25, s))) + 2) / 4,
  smearTo: (x: number) => 8 * 125 ** x,
  smearFrom: (s: number) => Math.log(Math.min(1000, Math.max(8, s)) / 8) / Math.log(125),
  pitchTo: (y: number) => Math.round((y * 24 - 12) * 10) / 10,
  pitchFrom: (p: number) => (Math.min(12, Math.max(-12, p)) + 12) / 24,
};
