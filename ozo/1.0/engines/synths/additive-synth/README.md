# humuh, the additive synth (code name additive)

Up to 32 sine partials per voice from two drawn spectra, one AudioWorklet per voice. Demo: `additive/demo.html`
(with `bun run dev`, http://127.0.0.1:5847/modules/synths/additive/demo.html).

## How it works

- `processor.js`: the worklet and its core (`AdditiveVoice`, `Env` and the pure helpers), plain JS with no imports,
  also run by the tests. Once per 128-sample block every partial's amplitude is worked out and ramped linearly across
  the block (no zipper noise): spectrum A mixed toward spectrum B by the morph position, times brightness tilt (dB
  per octave), odd/even balance (the fundamental is never cut) and the Nyquist fade. The sum is divided by the total
  amplitude, so the output never passes 1. Partials read one 4096-point sine table.
- **Band-limited:** partial k sits at f0·k^(1 + stretch); it plays in full below 0.40 of the sample rate, fades on a
  cosine to nothing at 0.48, and stays silent above. Nothing can fold back below Nyquist (tested: a C7 saw has nothing
  off its own harmonics above -60 dB).
- **Morph:** `Morph A>B` sets the base position; the morph envelope adds `Env amount` (-1..1) of itself. In **Whole**
  mode every partial moves together; in **Per partial** mode the envelope is bent by a power that grows with the
  partial number (Spread > 0: high partials lag; < 0: they lead), so a bell's highs can die first.
- **Stretch** (-0.1..0.5) pulls partials off the harmonic series: small values beat, 0.1 and up ring like metal.
- Envelopes: the same curve as `engine/adsr.ts`, per sample; a release starts where the envelope is.
- `spectra.ts`: sine, saw, square, triangle, sparse sets, drawbars (nine bars on partials 1, 3, 2, 4, 6, 8, 10, 12,
  16, played an octave down so 8' is the key) and vowel-like formant spectra, all drawn in code.
- `engine.ts`: `AdditiveSynth extends PolyEngine`, with `setSpectrum(side, values)` for drawing (one patch per voice,
  not 32). The 64 spectrum values are ordinary params (`a.1..a.32`, `b.1..b.32`), so presets carry them.
- `SpectrumEditor.tsx`: maia-ui's `BarDraw` (added to maia-ui for this) for the side being drawn, the other side as a
  ghost; quick shapes (sine, saw, square, triangle).

## Presets (original; each carries its why in `params.ts`)

Init, Drawbar Organ, Glass Pad, Choir Ah to Oo, Stretched Bell, Hollow Lead, Evolving Morph, Fuzz Floor, Round Sub.

## Tests (`additive.test.ts`, `bun test modules/synths/additive`)

Pitch within a cent from A0 to C8; partial placement and stretch; the Nyquist fade, and no aliasing on a C7 saw
(FFT); tilt, odd/even and morph maths; the envelope matches `adsrLevel`; drawbar and vowel spectra; every preset at
five keys and two velocities stays finite, under a peak of 1 and free of DC; 40 random settings at the edges never
NaN or overload; no jump on release; a released voice finishes; params and presets in range; voice stealing, the
gate and spectrum drawing through a fake AudioContext; cost.

**CPU:** about 1.1 to 1.5% of one core per 32-partial voice in Bun (best of five half-second runs on a busy machine).

**Not covered:** nobody has listened yet. The vowel spectra stay on fixed partials, so the vowel moves with pitch
(choir-ish, not a voice).

## Who wrote what

Written by Claude Code (Claude Opus 5.5): the core, spectra, presets, tests and editor, plus maia-ui's BarDraw. A
draft of the spectrum helpers was asked of the local model (Ollama qwen3:8b) first; Ollama was overloaded and the
request had not come back when this was written, so none of its output is used.
