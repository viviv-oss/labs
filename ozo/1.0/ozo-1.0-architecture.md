# Ozo 1.0 — architecture rewrite

Status: **draft** · agent-facing taxonomy for routing and tracks.  
Scope: graph model only (MIDI + audio). Not a release name shift — Ozo 1 is unreleased; this is the 1.0 architecture rewrite.

Related lab material: [`../../docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md), [`../../plans/live-stream-bus.md`](../../plans/live-stream-bus.md), [`../../dsp/`](../../dsp/).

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

---

## Non-goals (this doc)

- Full insert DSP catalogue  
- Stream protocol (WHIP / ffmpeg / …) — see live-stream plan  
- Replacing product bus code in-place without a graduate path from `dsp/`
