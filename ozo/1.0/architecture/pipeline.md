# Engine pipeline — source · bus(+lock) · return · master

Status: **accepted** · graph topology for Ozo 1.0 greenfield.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

The engine is a **hybrid Ableton–Logic graph**: open sends (any safe acceptor) plus first-class bus objects for scale. Four track types only. Cue is a **parallel master path**, not a fifth type.

```
source ──► [bus*] ──► master ──► main device
   │           ▲            │
   └── send ───┴──► return ─┘
   │
   └── cue send / cue bus ──► cue device   (parallel path)
```

\* Buses are optional nodes. Open sends may also hit other acceptors (still no cycles).

---

## Track types

| Type | Role | Input path | Notes |
|---|---|---|---|
| **source** | Audio or instrument origin | Yes (live, file, engine, MIDI→audio) | Playable / recordable |
| **bus** | Locked-capable processing / submix | Yes by default | See **lock** below |
| **return** | Shared effect track | Via sends only | Aux / FX return |
| **master** | Final sum | Sum of graph outs | One logical master |

```
TrackType = source | bus | return | master
Bus { lock: boolean }   // only meaningful on type === bus
```

### Bus lock

`lock` is a **property on `bus`**, not its own track type.

| `lock` | Behaviour |
|---|---|
| `false` (default) | Ordinary mix bus: input path and monitoring available |
| `true` | Strips input/monitor UI/path; leaves **gain + sends + fixed insert chain** as a stem / print / drum-submix node |

---

## Hybrid routing rules

| Tradition | Rule we keep |
|---|---|
| **Ableton-style open graph** | Any track that accepts audio can be a send target. No fixed tiny bus pool required. |
| **Logic-style explicit buses** | First-class `bus` objects exist for named submixes, stems, and lockable processing. |

1. Default path: **source → (optional buses) → master**.
2. Sends may target any acceptor: bus, return, another source’s input when allowed, master.
3. Explicit buses are optional scaffolding — use when scale needs naming, locking, or clear submix boundaries.
4. **Return** tracks are shared-effect sinks; sends into returns are the common aux pattern.
5. **Master** is the final sum. Stream / monitor / cue are **documented taps or parallel paths**, not new schema types.

### Pre / post and compensation

- Pre-fader and post-fader sends are first-class on the audio chain.
- Latency compensation (faster paths delayed into a merge) is a gate-quality bar when inserts exist — recreate in labs, do not copy product modules.
- Click-free gain/route changes (ramp + crossfade spirit) are required on the live path.

---

## Cue mode — parallel master path

**Cue is not a track type.** It is a parallel listen path off the same graph so an engineer can hear a selection (solo, PFL, or a dedicated cue send) on a second device while master continues to the main outs / stream.

| Piece | Schema map | Role |
|---|---|---|
| Cue bus | `bus` with a documented **cue / device** role (product today: `bus:cue` as a `group`) | Optional named node that can own a cue device sink |
| Cue sends | Ordinary pre/post sends into that bus (or a documented cue tap) | Route selected sources without rewriting master |
| Cue device | Platform sink on the cue bus / tap | Headphones / alternate CoreAudio / `setSinkId` on web |
| Master | Still the one logical sum for air / main monitor | Cue must not become a second “master” type |

Rules:

1. Cue runs **in parallel** with master — same render quantum, separate sink.
2. Do not invent `cue` as a schema id. Prefer `bus` + role metadata, or a documented tap API.
3. Stream and monitor follow the same pattern (documented tap / bus role). Product defaults today: master → `bus:stream` (post, on), master → `bus:monitor` (post, off); cue has no default send.
4. When locking stems for print, cue may still listen via sends into an unlocked cue bus — lock does not forbid cue routing.

```
                    ┌──► master ──► main / stream tap
sources / buses ────┤
                    └──► cue bus ──► cue device
```

---

## Intent recipes (aliases only)

| Intent | Resolve to |
|---|---|
| Parallel compression | source/bus → send → return (or bus) with compressor → blend to parent/master |
| Drum submix | `bus`, often `lock: true`, fed by drum sources |
| Room reverb aux | `return` + sends |
| Stem / print bus | locked `bus` into `master` |
| Cue mix | parallel path → cue device (above) |

---

## Related

- Product compare (read-only): Project `docs/ozo-1.0-routing-compare.md`
- Gap list: Project `docs/ozo-1.0-gap-inventory.md`
- Harness taxonomy: `~/viviv/labs/ozo/1.0/harness/src/track.rs`
