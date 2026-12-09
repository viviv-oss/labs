# ozo/ — product architecture (labs)

Architecture rewrite notes for Ozo, kept beside the gpu/dsp experiment trees so agents can find taxonomy without opening the product repos.

**Owner constraints:** product `ozo` stays frozen — build the 1.0 graph greenfield here (labs / sandbox). Perf-test every core audio and MIDI step before the next. Graduate nothing into product until the **full** core audio + MIDI pipeline passes.

| Path | What |
|---|---|
| [`1.0/ozo-1.0-architecture.md`](1.0/ozo-1.0-architecture.md) | Accepted 1.0 plan: MIDI pipe, hybrid graph, four track types, agent vocabulary, owner constraints + perf gates |
| [`1.0/harness/`](1.0/harness/) | Headless Rust+cpal audio/MIDI stress harness (greenfield; see harness README for run commands) |
