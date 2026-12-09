# labs

One top-level home for **architecture labs and plans** — experiments that inform ozo / starfield without living inside those product repos.

```
labs/
├── plans/     # written plans, roadmaps, open questions (Parcels can land here later)
├── docs/      # cross-cutting architecture (labs → live stream)
├── ozo/       # Ozo product architecture rewrite (1.0 track + routing model)
│   └── 1.0/harness/  # headless Rust+cpal audio/MIDI stress harness
├── gpu/       # GPGPU scoreboard (WebGPU vs CPU) — was gpu-lab
└── dsp/       # live bus / worklet / stream-path flight simulator
```

## Why one repo

- **gpu** answers: which kernels win on the GPU?
- **dsp** answers: how should a *live* mix/master/stream bus be shaped?
- **plans** answers: what are we building toward, in what order?

Real-time audio stays on the audio thread (worklets / WASM). WebGPU stays for offline/batch/visuals. This repo keeps that split honest in one place.

## Quick start

```bash
cd labs   # this checkout

# GPU scoreboard → http://127.0.0.1:8765
npm run gpu

# DSP lab shell → http://127.0.0.1:8766
npm run dsp

# Pure DSP unit smoke
npm run test:dsp

# Ozo 1.0 headless audio/MIDI harness (Rust + cpal; offline OK)
cd ozo/1.0/harness && cargo run --release -- \
  --stress --offline --duration 3 \
  --midi-channels 100 --audio-channels 100
```

See [`ozo/1.0/harness/README.md`](ozo/1.0/harness/README.md).

### GitHub

Create an empty **`viviv-io/labs`** repo (same as with `gpu-lab`), then from this folder:

```bash
git push -u origin main
```

Remote is already set to `https://github.com/viviv-io/labs.git`.

## Relationship to product

| Tree | Role |
|---|---|
| **labs** (this) | Architecture + measurement. Safe to break. Ozo 1.0 graph is built **greenfield here** — not via product edits. |
| **ozo** | Product music program / station. **Frozen for the 1.0 rewrite**; pull only after the **full** core audio + MIDI pipeline passes labs testing. |
| **starfield** | Command center app. Same rule. |
| **gpu-lab** (standalone) | Earlier scoreboard repo — content lives under `gpu/` here going forward. |

## End goal

Live audio in → mixing / mastering bus → stream out + monitor, efficiently. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`plans/live-stream-bus.md`](plans/live-stream-bus.md), and the Ozo 1.0 rewrite [`ozo/1.0/ozo-1.0-architecture.md`](ozo/1.0/ozo-1.0-architecture.md).
