# MIDI — timestamped live event pipe

Status: **accepted** · MIDI is a live routable stream, not a `.mid` file model.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

MIDI in Ozo 1.0 is an **internal pipe of timed events** (Ableton sense). Producers push into a **lock-free ring**; the audio callback pops non-blocking. SMF import/export is an IO adapter only.

```
device / injector / sequencer
        │  try_push (non-blocking)
        ▼
  lock-free ring (timestamped MidiEvent)
        │  try_pop (audio thread)
        ▼
  MIDI inserts → instrument sources → audio graph
```

---

## Event kinds (pipe payload)

| Kind | Role |
|---|---|
| Note on / note off | Voice triggers |
| CC | Continuous control |
| Pitch bend | Continuous pitch |
| Aftertouch (channel / poly) | Pressure |
| Clip trigger | Launch / stop / fire |
| Parameter automation | Graph param changes as events |

Harness `MidiEvent` carries `timestamp_ns`, `channel`, `kind`, and `enqueued_at_ns` for end-to-end latency measurement. See `~/viviv/labs/ozo/1.0/harness/src/midi/mod.rs`.

---

## Lock-free ring

| Property | Rule |
|---|---|
| Structure | SPSC-style ring (harness: `crossbeam` `ArrayQueue`) |
| Push | Non-blocking from MIDI / injector threads; full ring → **drop + count** |
| Pop | Non-blocking inside the audio callback — never wait |
| Capacity | Power-of-two-friendly default (harness: 8192); size for burst + stress |
| Metrics | pushed / popped / dropped; latency from enqueue stamp to callback consume |

Implementation reference (labs harness only): `~/viviv/labs/ozo/1.0/harness/src/midi/ring.rs`.

Agents: say “MIDI pipe / MIDI stream / MIDI insert,” never “MIDI track as a file.”

---

## Routing rules

- MIDI flows through the **same graph vocabulary** as audio (tracks, inserts, sends) where that makes sense.
- **MIDI effects** are insertable **anywhere** on a MIDI-capable chain (before instruments, between MIDI processors, on a bus that carries MIDI).
- File import/export (SMF) is an **IO adapter** into/out of the live pipe — not the model.
- Device backends (Web MIDI vs CoreMIDI) are **ingress adapters** — filters/settings stay at the adapter edge.

### Product gap (read-only reference)

Today’s product hub is device → fanout (`modules/keys/midiHub.ts`): input only, raw bytes, no MIDI graph, no MIDI inserts, no clip/automation as first-class pipe kinds. Greenfield rebuilds the pipe in labs; product stays frozen.

---

## Perf bars (what to measure)

At the **core MIDI pipe** gate and the **MIDI ↔ audio join** gate:

- Event lag (enqueue → callback consume)
- Callback jitter under MIDI load
- Drop count (ring full) — target **zero** under designed stress
- Combined soak with N MIDI channels × M audio sources

Measured baselines (offline harness; not pass/fail yet): Project `docs/ozo-1.0-harness.md`, `docs/ozo-1.0-harness-atlas-stress.md`, `docs/ozo-1.0-harness-nova-stress.md`. Do not invent numbers.

---

## Related

- Pipeline join: [`pipeline.md`](pipeline.md)
- Instrument sinks: [`instruments.md`](instruments.md)
- Gate order: [`performance.md`](performance.md)
