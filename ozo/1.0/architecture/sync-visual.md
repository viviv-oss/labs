# Shared sync — audio ↔ visual

Status: **accepted direction** · lock-free param reads + spectral → shader mapping.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

Visuals (folof-class shaders, meters, motion) **never block the audio thread**. Audio publishes analysis and control into a shared region; the visual thread **lock-free reads** and maps signals onto shader params (folof `SignalMap` style).

```
audio callback                    visual / rAF / GPU thread
     │                                    │
     │  write spectrum / params            │
     ▼                                    │
 SharedArrayBuffer + atomics  ───────────►│  lock-free reads
 (or platform twin on desktop)            │
                                          ▼
                                   SignalMap → shader uniforms
```

---

## Shared memory model

| Concern | Rule |
|---|---|
| Producer | Audio (or analysis worker fed by a post-master / named tap) writes the latest frame |
| Consumer | Visual thread reads without taking audio locks |
| Primitive (web) | `SharedArrayBuffer` + `Atomics` under cross-origin isolation |
| Primitive (desktop) | Same layout in shared Rust memory / mapped buffer exposed to the webview — no main-thread mutex on the hot path |
| Failure mode | Tear-safe snapshots or double-buffer indices; never spin-wait on the audio side |

Web constraint: SAB requires cross-origin isolation (`ozo-fm` already probes `SharedArrayBuffer` / `crossOriginIsolated` in product tier detection — reference only). Labs must plan isolation headers when the web surface needs SAB.

Lock-free **param reads** follow the same rule as MIDI: UI / automation writers publish; the audio callback (or visual reader) observes without blocking the other side. Prefer atomics / wait-free slots over mutexes on render quanta.

---

## Spectral analysis → shader parameters

Reuse the **folof SignalMap** model as the architectural style (rebuild in labs; do not import product modules into the greenfield core):

| Piece | Role |
|---|---|
| Analysis feed | FFT / Analyser → 32 log bands, waveform, band energies, centroid, flux/onset |
| `SignalFrame` | One frame of everything a shader can react to (rms, low/mid/high, beat/bar, note/pitch/vel, …) |
| `SignalMap` | Any param ← any signal, with amount, smooth, curve, lo/hi |
| Apply | `base + amount × strength × shaped(signal) × range`, clamped |
| Safety | FlashGuard (≤ ~3 rises/s on hit signals); Reduce Motion / No flashing scale reactions |

Product reference (read-only): `~/viviv/ozo/modules/folof/signals.ts`, `feed.ts`, `runner.ts`, `glsl/common.ts`. Survey: Project `docs/shader-midi-fft-demo-find.md`.

### Mapping pipeline

1. Tap audio (post-master or named bus) into analysis.
2. Publish `SignalFrame` into the shared region each quantum / analysis tick.
3. Visual graph nodes hold `SignalMap[]`; each frame: read signals → smooth → write uniforms (`uRms`, `uCentroid`, `uSpec`, …).
4. MIDI-style assigns (CC-learn shaped) can target the same maps — spectral and MIDI are both **sources** into the map, not separate systems.

---

## What stays off the audio thread

- WebGPU / WebGL submit and readback  
- Shader compile / graph edit  
- Heavy FFT if it cannot meet the block deadline — prefer a dedicated analysis path fed by a tap, or a lighter feature bus  

Live audio deadlines stay ~2.7–10 ms at 48 kHz (see labs `docs/ARCHITECTURE.md`). Visuals ride the shared sync plane; they do not own the mix.

---

## AV sync — drift correction (performant mode)

Audio and visual clocks drift. **Performant mode** does **not** snap the visual clock to audio block boundaries. It uses a **per-frame drift nudger**: each visual frame corrects the visual clock by about **1–2 samples** toward the audio timeline until the two re-converge.

| Rule | Detail |
|---|---|
| Mode | Performant AV sync (default for live visuals) |
| Correction | Nudge visual clock ~1–2 samples/frame toward audio |
| Avoid | Hard snap to block boundaries (visible hitch / stutter) |
| Pattern | Standard game AV sync — continuous soft correction |
| Cost | A few arithmetic ops per frame; **negligible** vs shader frame time |

Hard snaps remain available only if a future “diagnostic / reset” path needs an explicit re-anchor — not the hot path for performant mode.

---

## Related

- Boundaries (Starfield consumes; does not own the engine): [`boundaries.md`](boundaries.md)
- Stack (web SAB vs desktop shared mem): [`stack.md`](stack.md)
- Labs real-time rule: `~/viviv/labs/docs/ARCHITECTURE.md`
