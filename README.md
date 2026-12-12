# labs

One top-level home for **architecture labs and plans** — experiments that inform ozo / starfield without living inside those product repos.

```
labs/
├── CODE_STANDARDS.md   # binding casing / naming / depth (keep)
├── plans/              # written plans, roadmaps, open questions
├── docs/               # cross-cutting architecture (labs → live stream)
├── ozo/                # Ozo 1.0 rewrite track (engines + throwaway demo host)
│   └── 1.0/
│       ├── engines/      # durable DSP ports (descriptive names)
│       ├── demo-shell/   # TEMP throwaway host scaffolding (not product UI)
│       │   └── temp/     # short-lived polish (e.g. scenes) — delete freely
│       └── harness/      # headless Rust+cpal audio/MIDI stress
├── gpu/                # GPGPU scoreboard (WebGPU vs CPU)
└── dsp/                # live bus / worklet / stream-path flight simulator
```

## Why one repo

- **gpu** answers: which kernels win on the GPU?
- **dsp** answers: how should a *live* mix/master/stream bus be shaped?
- **ozo/1.0** answers: greenfield engine graph + a disposable demo host — polish stays under `demo-shell/temp/`, not under product-shaped engine paths.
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

# Ozo 1.0 demo shell (throwaway host) → Vite ~5190
cd ozo/1.0 && bun install && bun run demo

# Ozo 1.0 headless audio/MIDI harness (Rust + cpal; offline OK)
cd ozo/1.0/harness && cargo run --release -- \
  --stress --offline --duration 3 \
  --midi-channels 100 --audio-channels 100
```

See [`ozo/1.0/harness/README.md`](ozo/1.0/harness/README.md) and [`ozo/1.0/demo-shell/README.md`](ozo/1.0/demo-shell/README.md) (**TEMP**).

### GitHub

Remote: `https://github.com/viviv-io/labs.git`. Polish work ships on feature branches (e.g. `cursor/demo-shell-ui-polish`); do not treat demo-shell polish as `main` product shape.

## Relationship to product

| Tree | Role |
|---|---|
| **labs** (this) | Architecture + measurement + Ozo 1.0 greenfield. Safe to break. |
| **ozo** | Product music program / station. **Frozen** for the 1.0 rewrite. |
| **starfield** | Command center app. Same rule. |
| **gpu-lab** (standalone) | Earlier scoreboard — content lives under `gpu/` here. |

## End goal

Live audio in → mixing / mastering bus → stream out + monitor, efficiently. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`plans/live-stream-bus.md`](plans/live-stream-bus.md), and the Ozo 1.0 rewrite [`ozo/1.0/ozo-1.0-architecture.md`](ozo/1.0/ozo-1.0-architecture.md).

## Licence

Elastic License 2.0. Full text in [LICENSE](LICENSE) (SPDX `Elastic-2.0`).
On 1 January 2035 this software automatically converts to the Apache License 2.0.

Until that date the Elastic License 2.0 terms apply, including that you may not provide this software to third parties as a hosted or managed service that gives users access to a substantial set of its features.
