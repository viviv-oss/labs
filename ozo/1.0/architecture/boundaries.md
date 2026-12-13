# Boundaries — Starfield · Ozo FM · product freeze

Status: **binding** · who consumes, who stays frozen, what is out of scope.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

| System | Role toward Ozo 1.0 |
|---|---|
| **labs `ozo/1.0`** | Greenfield engine home (this architecture + harness) |
| **Product `ozo`** | **Frozen** — no rewrite PRs, no taxonomy shims, no partial landings |
| **Starfield** | **Consumer** of proven APIs / control surfaces — not the experiment bench |
| **Ozo FM** | **Broadcast / generative shell** with its own mix — not the studio bus core |

---

## Product Ozo — frozen

Owner constraints (binding):

1. Do not migrate or modify `~/viviv/ozo` for this rewrite.
2. No in-product flags that rewrite live routing for 1.0.
3. No compatibility shims landed in product.
4. Graduate **nothing** until the **full** core audio + MIDI pipeline passes testing in labs.

Product bus / MIDI / Instruments code may be read as a behaviour reference only. Gap inventory and routing compare live in the Project store.

---

## Starfield — consumer

Starfield is a **control / dashboard / cockpit consumer** (Streams, broadcast command, folof command channel). It must not become the place where the 1.0 engine is invented.

| May | Must not |
|---|---|
| Call published APIs once labs pieces graduate | Host the greenfield audio graph experiments |
| Steer visuals / stations / autopilot via existing channels | Own SharedArrayBuffer layout or MIDI ring internals |
| Stay web-first for day-to-day Streams work | Absorb labs harness or replace product Ozo |

Preference context: Starfield development focus remains web Streams/cockpit; live encode paths move carefully over time. Architecture work for the mixer engine stays in **labs**.

---

## Ozo FM — broadcast shell

Ozo FM (`modules/ozo-fm`) is a **separate generative / station world**: private `AudioContext`, chip/bass/drum/pad/texture/breaks → atmosphere return → balab master → out. It is **not** mounted on the studio `routing()` graph.

| Rule | Detail |
|---|---|
| Core pipe | FM private mix is **N/A** for greenfield gates 0–6 |
| Vocabulary | May later *speak* the same `source\|bus\|return\|master` words at graduate time |
| Broadcast / Nova air | Encoder and station paths stay out of the studio bus by default (tap pattern only as reference) |
| Tier probes | SAB / WASM / isolation checks in FM are useful **signals**, not a reason to merge FM into the studio engine |

Do not port balab / station trees as step 1 of the 1.0 pipe.

---

## Labs vs product graduation

```
labs/ozo/1.0  ──perf gates──► evidence pack ──► consider product Ozo
     ▲                                              │
     │                                              × until full pipe passes
  harness / dsp / gpu
```

Related non-goals: stream protocol redesign, full FX catalogue, viviv-docs edits, gpu-lab as architecture home (locate note: Project `docs/ozo-1.0-architecture-locate.md`).

---

## Agent policy

Ozo 1.0 work is **Grok (viviv), Cursor and Claude** (Claude since 13 Dec 2026). No Copilot or other external agents on `labs/ozo/1.0`. See [`../AGENTS.md`](../AGENTS.md).

---

## Related

- Owner constraints: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)  
- Gap inventory (explicit N/A rows): Project `docs/ozo-1.0-gap-inventory.md`  
- Routing compare (FM vs studio): Project `docs/ozo-1.0-routing-compare.md`
