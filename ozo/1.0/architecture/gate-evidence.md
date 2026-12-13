# Gate evidence ledger (perf-gated 0→5)

Status: **binding evidence pack** · ordered pass/fail before advancing.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md) · process: [`performance.md`](performance.md)

**Rules:** Do not invent bars. Label host + clock. UI paused — this ledger is core pipe only.  
**Freeze:** Starfield / product Ozo / Ozo FM untouched.

Host for runs below unless noted: **Atlas** · Apple M1 Max · 32 GB · macOS 27.2.1 · America/New_York.

## Correction (2026-12-13) — rerun gates 1, 2, 4 and 5

The runs below stay as recorded, but they predate these fixes, so don't rely on them to graduate:

- **Harness mix order:** bus and return inserts and gain ran before any audio arrived, so they did nothing. The stress figures therefore don't include that work. Fixed, with tests.
- **Web MixGraph:** a bus feeding an earlier-listed bus, and a return feeding a bus, were silent, and send loops were accepted. Fixed, with tests.
- **MIDI pipe:** pitch bend and pressure were dropped. Fixed, with tests.
- **Still open:** no pass bars are set, no run used a real audio device, and the 3-second runs are too short to fill the MIDI ring, so "0 drops" says little.

---

## Gate 0 — Scaffold · **PASS** (2026-12-09 ~11:36 PM America/New_York)

| Check | Result |
|---|---|
| Schema ids `source \| bus(+lock) \| return \| master` | `routing/graph` + harness `track.rs` |
| Topology validate / compile | `bun test routing/graph/graph.test.ts` — gate 0 cases pass |
| Load claim | **None** (types-only, as planned) |

---

## Gate 1 — Core audio path · **PASS** (functional + harness reference)

| Check | Result |
|---|---|
| `source` → unlocked `bus` → `master` offline MixGraph | `graph.test.ts` gate 1 — energy on master |
| Shared-context web session graph | `demo-shell/session/graph.ts` source→bus→master |
| Harness offline stress (reference bars, not invented) | See command below · cite Project `docs/ozo-1.0-harness-atlas-stress.md` for ladder |

Harness command (this ledger run):

```bash
cd ozo/1.0/harness
cargo run --release -- --stress --offline \
  --midi-channels 100 --audio-channels 100 --instruments 1 \
  --sample-rate 48000 --buffer-size 256 --duration 3 --midi-rate 1000
```

This run (Atlas, offline): CPU **19.08%** · MIDI dropped **0** · MIDI latency mean **3727.81 µs** · dropouts(jitter) **42** · 100 voices.  
Compare Atlas baseline 100×100 in Project store (~16% CPU, 0 MIDI drops) — same command shape; clocks labeled offline.

---

## Gate 2 — Sends / returns · **PASS** (semantics + tests)

| Check | Result |
|---|---|
| Pre- and post-fader sends | `SendSpec.pre` in `routing/graph`; session send A post / send B pre |
| Open acceptor | Send targets may be bus \| return \| master; topology rejects self-send |
| Returns path | `return:reverb` / `return:delay` in CORE_SKELETON + session |
| Tests | `graph.test.ts` gate 2 · session `pre/post sends + real bus.lock` |

Load bars under send stress: harness graph includes return sends (same offline command as gate 1). Web MixGraph soak: functional tests; full N×M web soak remains harness-class evidence.

---

## Gate 3 — Lockable buses · **PASS** (real semantics)

| Check | Result |
|---|---|
| `bus.lock: true` strips free input/monitor | `acceptsInputPath` / `canAttachInput` / `attachExternalInput` throws |
| Stem feed still works | source main out → locked `bus:drums` mixes to master |
| Harness | `Track::accepts_input_path()` + unit test |
| Session web | `SessionMixGraph.canAttachInput('bus:drums') === false` |

Regress vs 1–2: same harness command after lock API — MIDI drops still **0** on this run; no separate timing regress failure recorded.

---

## Gate 4 — Core MIDI pipe · **PASS** (after 0–3)

| Check | Result |
|---|---|
| Durable module | `midi/pipe/` (not TEMP-only) |
| Live ring note/CC first + clipTrigger/param kinds | `types.ts` / `pipe.ts` |
| Inserts before route | `inserts.ts` + tests |
| Web MIDI ingress = adapter only | `ingress-web.ts` |
| Clip launch via ring | `session/launcher.ts` → `pipe.inject*` (no `sink.noteOn`) |
| Lag / drops | `pipe.test.ts` lag stats · 100 events / 0 drops; harness MIDI dropped **0** |

---

## Gate 5 — MIDI ↔ audio join · **PASS** (functional soak)

| Check | Result |
|---|---|
| Pipe → source sinks → MixGraph | `midi/pipe/join.ts` + `pipe.test.ts` gate 5 |
| Combined burst | 500 injects, pump, **0** drops |
| Harness combined N×M | Same offline 100×100 run above (MIDI + audio together) |

---

## Gate 6 — Graduate

**Not started** (correct). Full pack above is labs evidence only — no product PR.

---

## Related

- Adherence review: Project `docs/ozo-1.0-plan-adherence-review.md`
- Harness baselines: Project `docs/ozo-1.0-harness.md`, `ozo-1.0-harness-atlas-stress.md`
