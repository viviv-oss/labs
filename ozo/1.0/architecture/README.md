# Ozo 1.0 architecture — how to read this set

Status: **accepted companion set** to [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md).  
Style: viviv-docs-readable Markdown (tables, short sections, lead with the answer). Lives in **labs**, not in viviv-docs.

## Start here

| If you need… | Open |
|---|---|
| Binding owner rules + schema freeze | [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md) |
| Graph topology, lock, cue path | [`pipeline.md`](pipeline.md) |
| MIDI as a live timestamped pipe | [`midi.md`](midi.md) |
| Audio ↔ visual lock-free sync + SignalMap + drift nudger | [`sync-visual.md`](sync-visual.md) |
| Many concurrent instruments | [`instruments.md`](instruments.md) |
| Desktop vs web runtime stack | [`stack.md`](stack.md) |
| What must not be edited / who consumes | [`boundaries.md`](boundaries.md) |
| Gate order + stress + harness↔web head-to-head | [`performance.md`](performance.md) |
| Ordered gate pass/fail ledger (0→5) | [`gate-evidence.md`](gate-evidence.md) |

## Conventions used here

- **Schema ids** stay exactly: `source` · `bus` (+ `lock`) · `return` · `master`.
- **Intent phrases** are recipes, not new types.
- **Evidence** cites measured harness runs; never invent pass bars or stress numbers.
- **Product paths** appear only as read-only references. Product `ozo` stays frozen.
- Absolute Atlas paths for the lab tree: `~/viviv/labs/ozo/1.0/…`

## Related Project-store surveys (context, not canon)

| Doc | Role |
|---|---|
| `docs/ozo-1.0-architecture-locate.md` | Where this work must live (labs, not viviv-docs / gpu-lab) |
| `docs/ozo-1.0-routing-compare.md` | Product bus vs 1.0 proposal |
| `docs/ozo-1.0-gap-inventory.md` | Greenfield recreation list |
| `docs/ozo-1.0-harness.md` | First Atlas harness stress |
| `docs/ozo-1.0-harness-atlas-stress.md` | Atlas 100/500/1000 loads |
| `docs/ozo-1.0-harness-nova-stress.md` | Nova cross-machine stress |
| `docs/ozo-1.0-frozen-vs-harness-stress.md` | Atlas harness vs web-audio-stress head-to-head |
