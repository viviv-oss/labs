# Instrument hosting — many concurrent synth instances

Status: **accepted direction** · N sources, each a hosted instrument, under one graph.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

Ozo 1.0 hosts **many concurrent synth / sampler instances** as `source` tracks. Each instance owns its voice allocation and DSP; the shared graph mixes them. The headless harness stresses this with N MIDI channels × M audio channels × instruments — not one global synth.

```
MIDI ring ──► route by channel / target
                 │
        ┌────────┼────────┐
        ▼        ▼        ▼
     source₀  source₁  sourceₙ   ← Instrument trait / WASM twin
        │        │        │
        └────────┴────────┘
                 ▼
            buses / returns / master
```

---

## Hosting model

| Rule | Detail |
|---|---|
| Schema | Every playable engine mounts as a **`source`** (not a new type) |
| Instance | One instrument object per source track; many sources at once |
| MIDI fan-in | Pipe events target channel / source id; each instrument `handle_midi` then `process` |
| Inserts | Audio inserts sit on the source (or downstream bus); MIDI inserts sit on the MIDI chain **before** the instrument |
| Private contexts | Forbidden on the greenfield studio path — all hosted instances share the engine’s callback / context |
| Stress unit | “Voice” / channel count under load is the perf unit (CPU %, CPU/voice, dropouts) |

Harness direction (labs only; the main checkout may be extending synth ports — do not clobber): `Instrument` trait with `note_on` / `note_off` / `process` / `active_voices`, plus `SourceInstrument` variants (e.g. tama / wavetable). Path: `~/viviv/labs/ozo/1.0/harness/src/instruments/`.

---

## Concurrency expectations

1. **Many instances, one callback** — process all active sources inside the same render block; no per-synth threads on the critical path unless measured and gated.
2. **Voice stealing / polyphony** stays inside each instrument; the graph sees a stereo (or N-ch) buffer out.
3. **Scaling bar** — stress with rising N×M (100 / 500 / 1000 class loads already exercised offline on Atlas and Nova). Cite Project harness docs; do not invent numbers.
4. **Host-in metadata** — product `SourceKind`-style labels (`engine`, `sampler`, …) may remain UI metadata; they are not schema types.

### Product reference (frozen)

Product Instruments mounts hostable engines into bus channels (`inst:<engine>`) behind a migration flag; some engines still keep private contexts. Greenfield requires shared-engine hosting from day one of the instrument gate — recreate behaviour, do not port product modules.

---

## Perf hooks

| Metric | Why |
|---|---|
| CPU % / CPU per voice | Scaling of concurrent instances |
| Active voices | Correlate load with polyphony |
| Dropouts / jitter | Prove N instances still meet the quantum |
| MIDI drops | Prove the ring feeds all instances under burst |

Gate alignment: core audio (single/few sources) → MIDI pipe → **MIDI ↔ audio join** with many instruments → soak. See [`performance.md`](performance.md).

---

## Related

- MIDI pipe: [`midi.md`](midi.md)
- Graph: [`pipeline.md`](pipeline.md)
- Harness stress evidence: Project `docs/ozo-1.0-harness-atlas-stress.md`, `docs/ozo-1.0-harness-nova-stress.md`
