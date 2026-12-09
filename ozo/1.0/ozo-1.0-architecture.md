# Ozo 1.0 — architecture rewrite

Status: **accepted plan** · agent-facing taxonomy for routing and tracks.  
Scope: graph model only (MIDI + audio). Not a release name shift — Ozo 1 is unreleased; this is the 1.0 architecture rewrite.

Related lab material: [`../../docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md), [`../../plans/live-stream-bus.md`](../../plans/live-stream-bus.md), [`../../dsp/`](../../dsp/), headless harness [`harness/`](harness/).

### Harness (how to run)

```bash
cd ozo/1.0/harness
cargo run --release -- --stress --offline --duration 3 \
  --midi-channels 100 --audio-channels 100
```

Prints callback jitter, dropouts, CPU/voice, MIDI latency. Prefer `--offline` when no output device; drop it to use cpal. Details: [`harness/README.md`](harness/README.md).

---

## Owner constraints (binding)

These rules govern **all** work toward this architecture. Do not reinterpret them as soft guidance.

1. **Do not migrate or modify the current Ozo application.** The product `ozo` repo stays **frozen as-is** for this work. No product PRs, no in-product flags that rewrite live Ozo, no “compatibility shims” landed in product.
2. **Build greenfield in labs / a separate sandbox.** The new architecture is implemented from the ground up in its own environment under `labs/` (and any dedicated sandbox spun from it) — not by rewriting the live product graph.
3. **Accept this 1.0 plan as written.** Source / bus(+lock) / return / master; MIDI as live event pipe; hybrid Ableton–Logic routing; lockable stems; agent vocabulary below. Do not reopen the taxonomy unless the owner asks.
4. **Performance testing is mandatory at every single step** of the core audio and core MIDI flow. Each step is validated before the next begins. No “wire it all then bench later.”
5. **Nothing graduates into Ozo** until the **full** core audio + MIDI pipeline has passed testing. Partial promotion of unfinished pipe pieces into product is forbidden.

Agents: if a task would edit `~/viviv/ozo` (or land product flags) for this rewrite, **stop** and build in labs instead.

---

## 1. MIDI — live event pipe, not a file

MIDI in Ozo 1.0 is a **live routable signal / event stream**, in the Ableton sense: an internal pipe of timed events, not a `.mid` container.

### Event kinds (pipe payload)

| Kind | Role |
|---|---|
| Note on / note off | Voice triggers |
| CC | Continuous control |
| Pitch bend | Continuous pitch |
| Aftertouch (channel / poly) | Pressure |
| Clip trigger | Launch / stop / fire |
| Parameter automation | Graph param changes as events |

### Routing rules

- MIDI flows through the **same graph vocabulary** as audio (tracks, inserts, sends) where that makes sense.
- **MIDI effects** are insertable **anywhere** in a MIDI-capable chain (before instruments, between MIDI processors, on a bus that carries MIDI).
- File import/export (SMF) is an **IO adapter** into/out of the live pipe — not the model.

Agents: say “MIDI pipe / MIDI stream / MIDI insert,” never “MIDI track as a file.”

---

## 2. Hybrid audio routing

Combine two DAW traditions:

| Tradition | Rule we keep |
|---|---|
| **Ableton-style open graph** | Any track can be a **send target**. No fixed, small bus pool required for routing to work. |
| **Logic-style explicit buses** | First-class **bus** track objects exist for structured large-scale management (submixes, stems, lockable processing nodes). |

### Routing rules

1. Default path: source → (optional buses) → master.
2. Sends may target **any** track that accepts audio (bus, return, another source’s input path when allowed, master).
3. Explicit **bus** objects are optional scaffolding — use them when scale needs naming, locking, or clear submix boundaries; the graph does not require a pre-allocated bus count.
4. **Return** tracks are the shared-effect sinks (reverb, delay, …); sends into returns are the common aux pattern, not a separate hidden pool.
5. **Master** is the final sum; stream/monitor taps are post-master (or documented taps), not a second mixer.

```
source ──► [bus*] ──► master
   │           ▲
   └── send ───┴──► return ──► master
```

\* Buses are optional nodes; open sends may also hit other acceptors.

---

## 3. Track types (schema)

Four **first-class** types. No fifth type for “locked bus.”

| Type | Role | Input path | Notes |
|---|---|---|---|
| **source** | Audio or instrument with input | Yes (live, file, engine, MIDI→audio) | Playable / recordable origin |
| **bus** | Locked-capable processing / submix node | Yes by default | See **lock** flag below |
| **return** | Shared effect track | Via sends (no ordinary “instrument input”) | Aux / FX return |
| **master** | Final sum | Sum of graph outs | One logical master |

### Bus lock flag

`lock` is a **property on `bus`**, not its own track type.

When `lock: true` on a bus:

- **Strips** the input path and monitoring UI/path for that bus.
- Leaves **pure gain staging and send routing** (and its insert/processing chain as a fixed processing node).
- Intent: a stable submix / stem processor that is not treated like a free source channel.

When `lock: false` (default): bus behaves as an ordinary mix bus with input path available.

```
TrackType = source | bus | return | master
Bus { lock: boolean }   // only meaningful on type === bus
```

---

## 4. Agent vocabulary

### Schema names (stable)

Use exactly these type ids in tools, JSON, and code:

- `source`
- `bus` (+ `lock`)
- `return`
- `master`

### Intent layer (aliases — do not change schema)

Humans and agents may speak intent phrases; map them onto the four types + flags + routing, **without** inventing new schema types.

| Intent phrase (examples) | Maps to |
|---|---|
| “parallel compression” | source (or bus) → send → return/bus with compressor → blend to parent / master |
| “drum submix” | `bus` (often `lock: true`) fed by drum sources |
| “room reverb aux” | `return` + sends from sources |
| “stem bus” | `bus`, usually locked |
| “print bus / mix bus” | `bus` into `master` |

Rule: **intent names are labels and recipes; schema stays the four types.**

---

## 5. Quick agent checklist

1. Is this MIDI or audio? MIDI = live event pipe with inserts anywhere on the MIDI chain.
2. Need a shared FX? Prefer `return` + sends.
3. Need a named submix / stem? Prefer `bus`; set `lock` if it should not look like a source.
4. Final sum / stream tap? `master` only as the sum; taps are not a fifth type.
5. Fancy English (“parallel compression”)? Resolve to types + sends + inserts; never add a new type id.
6. About to touch product `ozo`? **Don’t** — greenfield in labs; graduate only after full core audio + MIDI pipe passes perf tests.

---

## 6. Build & performance gates (labs only)

Work happens **only** in labs / sandbox. Order is step-gated: each step’s performance tests must pass before the next step starts.

Suggested core-pipe sequence (adjust names in lab code, not the gates):

1. **Core audio path** — source → (optional bus) → master; measure latency, xrun/dropout, CPU per voice/track.
2. **Sends / returns** — open send + return FX path; same perf bars as step 1 under load.
3. **Lockable buses** — locked stem/submix nodes; verify lock semantics without regressing audio timing.
4. **Core MIDI pipe** — live event stream (note/CC first); insert points on the MIDI chain; measure event lag and jitter.
5. **MIDI ↔ audio join** — MIDI-driven sources into the audio graph; full-pipe soak under combined load.
6. **Graduate gate** — only after **full** core audio + MIDI pipeline passes testing may anything be considered for product Ozo. Until then: product stays frozen.

Document pass/fail evidence in labs (bench notes / CI) before advancing.

---

## Non-goals (this doc)

- Full insert DSP catalogue  
- Stream protocol (WHIP / ffmpeg / …) — see live-stream plan  
- Any edit to the current product Ozo app for this rewrite  
- In-product migration flags or taxonomy shims that change live routing  
- Graduating partial pipe pieces into Ozo before the full core audio + MIDI pipeline passes
