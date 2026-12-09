# Ozo 1.0 — architecture rewrite

Status: **accepted plan** · agent-facing taxonomy + architectural index.  
Scope: greenfield engine design (MIDI + audio + visual sync). Not a release name shift — Ozo 1 is unreleased; this is the **1.0 architecture rewrite**.

Related: [`../../docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md) · [`../../plans/live-stream-bus.md`](../../plans/live-stream-bus.md) · [`../../dsp/`](../../dsp/) · headless harness [`harness/`](harness/) · agent policy [`AGENTS.md`](AGENTS.md) (Grok + Cursor only).

Focused pages live under [`architecture/`](architecture/):

| Page | Covers |
|---|---|
| [`architecture/README.md`](architecture/README.md) | How to read this set |
| [`architecture/pipeline.md`](architecture/pipeline.md) | source \| bus(+lock) \| return \| master · cue parallel path |
| [`architecture/midi.md`](architecture/midi.md) | Timestamped live MIDI pipe · lock-free ring |
| [`architecture/sync-visual.md`](architecture/sync-visual.md) | SAB sync · SignalMap · performant drift nudger (~1–2 samples/frame) |
| [`architecture/instruments.md`](architecture/instruments.md) | Many concurrent synth instances |
| [`architecture/stack.md`](architecture/stack.md) | Rust/Tauri 2 · Web Audio/WASM · cpal bit depth |
| [`architecture/boundaries.md`](architecture/boundaries.md) | Starfield · Ozo FM · product freeze |
| [`architecture/performance.md`](architecture/performance.md) | Perf-gate sequence · stress methodology · Atlas harness↔web head-to-head |

### Harness (how to run)

```bash
cd ozo/1.0/harness
cargo run --release -- --stress --offline --duration 3 \
  --midi-channels 100 --audio-channels 100
```

Prints callback jitter, dropouts, CPU/voice, MIDI latency. Prefer `--offline` when no output device; drop it to use cpal. Details: [`harness/README.md`](harness/README.md). Stress evidence (do not invent bars): Project store `docs/ozo-1.0-harness*.md`, plus Atlas harness↔web head-to-head in `docs/ozo-1.0-frozen-vs-harness-stress.md` (tables in [`architecture/performance.md`](architecture/performance.md)).

---

## Owner constraints (binding)

These rules govern **all** work toward this architecture. Do not reinterpret them as soft guidance.

1. **Do not migrate or modify the current Ozo application.** The product `ozo` repo stays **frozen as-is** for this work. No product PRs, no in-product flags that rewrite live Ozo, no “compatibility shims” landed in product.
2. **Build greenfield in labs / a separate sandbox.** The new architecture is implemented from the ground up under `labs/` (and any dedicated sandbox spun from it) — not by rewriting the live product graph.
3. **Accept this 1.0 plan as written.** Source / bus(+lock) / return / master; MIDI as live event pipe; hybrid Ableton–Logic routing; lockable stems; agent vocabulary below. Do not reopen the taxonomy unless the owner asks.
4. **Performance testing is mandatory at every single step** of the core audio and core MIDI flow. Each step is validated before the next begins. No “wire it all then bench later.”
5. **Nothing graduates into Ozo** until the **full** core audio + MIDI pipeline has passed testing. Partial promotion of unfinished pipe pieces into product is forbidden.

Agents: if a task would edit `~/viviv/ozo` (or land product flags) for this rewrite, **stop** and build in labs instead.

---

## Schema snapshot (stable)

Four **first-class** track types. No fifth type for “locked bus,” cue, stream, or monitor.

| Type | Role |
|---|---|
| **source** | Audio or instrument with input (live, file, engine, MIDI→audio) |
| **bus** | Submix / processing node; **`lock` is a property**, not a type |
| **return** | Shared-effect sink (reverb, delay, …) via sends |
| **master** | Final sum; documented taps are not a fifth type |

```
TrackType = source | bus | return | master
Bus { lock: boolean }   // only meaningful on type === bus
```

When `lock: true` on a bus: strip input/monitor path; leave gain staging, sends, and a fixed insert chain (stem / print / drum-submix recipes).

Intent phrases (“parallel compression”, “drum submix”, “room reverb aux”) map onto these four types + routing — **never** invent new schema ids. Full routing rules: [`architecture/pipeline.md`](architecture/pipeline.md).

---

## System sketch

```
MIDI devices / injectors ──► lock-free ring ──► audio callback
                                                    │
sources (N instruments) ──► [bus*] ──► master ──────┼──► device out
   │                          ▲                     │
   └── send ───┬──► return ───┘                     ├──► stream / monitor taps
               └──► cue bus (parallel master path) ─┘
                                                    │
                         SharedArrayBuffer / atomics ┼──► visual thread
                         spectral SignalMap          └──► shaders (folof-style)
```

Stack: **Rust core** via **Tauri 2** on desktop; **Web Audio + WASM** on web; **cpal** for native I/O at device bit depth. Details: [`architecture/stack.md`](architecture/stack.md).

---

## Agent vocabulary

### Schema names (stable)

Use exactly these type ids in tools, JSON, and code:

- `source`
- `bus` (+ `lock`)
- `return`
- `master`

### Intent layer (aliases — do not change schema)

| Intent phrase (examples) | Maps to |
|---|---|
| “parallel compression” | source (or bus) → send → return/bus with compressor → blend to parent / master |
| “drum submix” | `bus` (often `lock: true`) fed by drum sources |
| “room reverb aux” | `return` + sends from sources |
| “stem bus” / “print bus” | `bus`, usually locked, into `master` |
| “cue mix” | parallel path off the same graph → cue device (not a fifth track type) |

---

## Quick agent checklist

1. Is this MIDI or audio? MIDI = live event pipe with inserts anywhere on the MIDI chain.
2. Need a shared FX? Prefer `return` + sends.
3. Need a named submix / stem? Prefer `bus`; set `lock` if it should not look like a source.
4. Final sum / stream / cue? `master` as the sum; taps and cue are documented parallel paths — not new types.
5. Fancy English? Resolve to types + sends + inserts; never add a new type id.
6. About to touch product `ozo`? **Don’t** — greenfield in labs; graduate only after full core audio + MIDI pipe passes perf tests.
7. Starfield / FM? Consumers or separate shells — see [`architecture/boundaries.md`](architecture/boundaries.md).

---

## Perf gates (labs only) — order

Work happens **only** in labs / sandbox. Each step’s performance tests must pass before the next starts. Full sequence and stress methodology: [`architecture/performance.md`](architecture/performance.md).

1. Core audio path — source → (optional bus) → master  
2. Sends / returns under load  
3. Lockable buses (no timing regress)  
4. Core MIDI pipe (lag / jitter)  
5. MIDI ↔ audio join + full-pipe soak  
6. Graduate gate — only after **full** core audio + MIDI pipeline passes  

---

## Non-goals (this architecture set)

- Full insert DSP catalogue  
- Stream protocol (WHIP / ffmpeg / …) — see live-stream plan  
- Any edit to the current product Ozo app for this rewrite  
- In-product migration flags or taxonomy shims that change live routing  
- Graduating partial pipe pieces into Ozo before the full core audio + MIDI pipeline passes  
- Replacing Ozo FM’s private mix or Starfield’s product surfaces in this greenfield pass  
