# routing/graph — durable mix topology (gates 0–3)

Offline / schema core for Ozo 1.0 audio path. **Not** demo-shell UI.

```
source ──► [bus(+lock)] ──► master
   │              ▲
   └── send (pre|post) ──► return / bus / master (open acceptor, no cycles)
```

| File | Role |
|---|---|
| `types.ts` | `source \| bus(+lock) \| return \| master`, `SendSpec` pre/post |
| `topology.ts` | Validate DAG, lock-on-bus-only, `CORE_SKELETON` |
| `graph.ts` | `MixGraph` Float32 processBlock + real `canAttachInput` lock |

## Rules

1. Schema ids only — never product `channel|group|aux`.
2. `bus.lock: true` strips **free input/monitor** path; stem feeds via source→bus main out remain.
3. Pre- and post-fader sends are first-class; send targets are open acceptors.
4. Evidence: `architecture/gate-evidence.md` + `graph.test.ts`.

```bash
bun test ozo/1.0/routing/graph/graph.test.ts
```
