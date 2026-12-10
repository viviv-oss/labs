# Performance gates + stress methodology

Status: **binding process** · every core step is gated; numbers come only from measured runs.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

Build the core pipe **step by step in labs**. Each step must leave **pass/fail evidence** before the next starts. Stress the headless harness under rising MIDI × audio load. Cite Atlas / Nova results from the Project store — **never invent bars or numbers**.

---

## Gate sequence

Aligns with architecture owner constraints and the gap inventory recreation list. Product Ozo: **zero** edits throughout.

| # | Gate | Deliverable | Measure before advancing |
|---|---|---|---|
| **0** | Scaffold | Schema ids `source \| bus(+lock) \| return \| master` compile / boot | Types correct; no load claim yet |
| **1** | Core audio | `source` → optional unlocked `bus` → `master` | Latency, xrun/dropout, CPU per voice/track |
| **2** | Sends / returns | Pre/post sends; `return` FX path; open-acceptor policy | Same bars under send/return load |
| **3** | Lockable buses | `bus.lock: true` semantics | Correct lock behaviour; **no** timing regress vs 1–2 |
| **4** | Core MIDI pipe | Timestamped live stream; note/CC first; MIDI inserts | Event lag + jitter; ring drops |
| **5** | MIDI ↔ audio join | MIDI-driven sources into the graph; many instruments | Full-pipe soak under **combined** load |
| **6** | Graduate | Evidence pack only | **Full** core audio + MIDI pipeline passed — then discuss product |

**Sequence rule:** audio first (0→1→2→3), then MIDI (4→5), then graduate (6). No skipping. No partial promotion.

---

## Stress-test methodology

### Harness

```bash
cd ~/viviv/labs/ozo/1.0/harness
cargo build --release

cargo run --release -- \
  --stress --offline \
  --midi-channels N --audio-channels M --instruments K \
  --sample-rate 48000 --buffer-size 256 \
  --duration 3 --midi-rate 1000
```

- Prefer `--offline` for repeatable CI / no-device runs (synthetic callback clock).
- Drop `--offline` to exercise **cpal** against a real device.
- Record host identity (machine, CPU, RAM, macOS build), branch, command, and full metric block.

### Metrics to capture every run

| Metric | Meaning |
|---|---|
| Duration / callbacks / frames | Run completeness |
| Dropouts | Period > 2× buffer (jitter definition in harness) |
| Callback mean / max (µs) | Quantum cost |
| Jitter mean / max (µs) | Scheduling stability |
| CPU % · CPU / voice | Scaling |
| MIDI consumed / dropped | Pipe integrity |
| MIDI latency mean / min / max (µs) | Enqueue → consume |

### Load ladder

Exercise the same command shape at rising N×M (and later K instruments). Document **held** vs **failed** honestly. Compare machines only when the command shape matches.

---

## Measured baselines (reference only — not pass bars)

Do not treat these as graduation criteria. They are offline harness baselines recorded **2026-12-09** (America/New_York). Full tables live in the Project store.

### Atlas (M1 Max, 32 GB) — offline

Source: Project `docs/ozo-1.0-harness.md`, `docs/ozo-1.0-harness-atlas-stress.md`.

| Load (MIDI×audio) | CPU % | MIDI drops | Dropouts | Result |
|---|---|---|---|---|
| 100×100 | 16.10 | 0 | 13 | recorded (~18:30) |
| 500×500 | 17.29 | 0 | 0 | held (~18:36) |
| 1000×1000 | 33.40 | 0 | 0 | held |

### Nova (M6, 16 GB) — offline

Source: Project `docs/ozo-1.0-harness-nova-stress.md` (~18:38).

| Load (MIDI×audio) | CPU % | MIDI drops | Dropouts | Result |
|---|---|---|---|---|
| 100×100 | 7.55 | 0 | 0 | held |
| 500×500 | 35.56 | 0 | 0 | held |
| 1000×1000 | 40.51 | 0 | 0 | held |

Both boxes stayed **MIDI drop-free** on these offline runs. CPU shapes differ by host; always label the machine when comparing.

### Atlas head-to-head — harness vs frozen-ozo web stress

Source: Project `docs/ozo-1.0-frozen-vs-harness-stress.md` (2026-12-09 ~6:46 PM America/New_York). Same nominal N×M ladder; **not** interchangeable absolute CPU (harness self-% vs `ps` over Brave tree). Product ozo stayed frozen; web side is labs stubs.

| Load (MIDI×audio) | Harness CPU | Web CPU (`ps`) | MIDI drops (both) | Web dropouts | Notes |
|---|---:|---:|---:|---:|---|
| 100×100 | **16.1%** | **23.7%** | **0** | 2 | Audio clock kept up |
| 500×500 | **17.3%** | **47.9%** | **0** | 2 | Web climbing faster |
| 1000×1000 | **33.4%** | **85.4%** | **0** | **230** | Web clock fell behind |

Reading: MIDI rings held (0 drops both sides). At 1000×1000 the offline harness stayed real-time at ~⅓ CPU; the Web Audio stub graph did **not** — audio advance / wall ≈ 0.41 and ScriptProcessor dropout heuristic spiked. Methodology limits (offline vs live `AudioContext`, Worker MIDI rate clamp, different clocks) are in the Project store doc — cite them; do not invent bars.

---

## Evidence hygiene

1. Write pass/fail notes in labs (bench notes / CI) before advancing a gate.  
   2. Copy durable summaries into the Project store under `docs/ozo-1.0-*.md` when useful.  
   3. If a run fails, stop the sequence — fix, re-measure, then continue.  
   4. Never invent numbers to “fill” a table. If unmeasured, say **unmeasured**.  
   5. Device (cpal) runs are a separate evidence class from `--offline`; do not mix them in one comparison row without labeling.

Ordered ledger (gates 0→5): [`gate-evidence.md`](gate-evidence.md).

---

## Related

- Owner constraints: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)  
- Gap-ordered recreation: Project `docs/ozo-1.0-gap-inventory.md` §3  
- Harness README: `~/viviv/labs/ozo/1.0/harness/README.md`
