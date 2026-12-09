# ozo/ — product architecture (labs)

Architecture rewrite notes for Ozo, kept beside the gpu/dsp experiment trees so agents can find taxonomy without opening the product repos.

**Owner constraints:** product `ozo` stays frozen — build the 1.0 graph greenfield here (labs / sandbox). Perf-test every core audio and MIDI step before the next. Graduate nothing into product until the **full** core audio + MIDI pipeline passes.

| Path | What |
|---|---|
| [`1.0/ozo-1.0-architecture.md`](1.0/ozo-1.0-architecture.md) | Accepted 1.0 plan + index: MIDI pipe, hybrid graph, four track types, owner constraints, links into focused pages |
| [`1.0/architecture/`](1.0/architecture/) | Focused architecture pages (pipeline, MIDI, sync-visual, instruments, stack, boundaries, performance) |
| [`1.0/AGENTS.md`](1.0/AGENTS.md) | Agent policy: Grok + Cursor only (Cursor internal workers OK; no Copilot/Claude/external) |
| [`1.0/harness/`](1.0/harness/) | Headless Rust+cpal audio/MIDI stress harness (greenfield; see harness README for run commands) |
| [`1.0/web-audio-stress/`](1.0/web-audio-stress/) | Isolated Brave/Web Audio stress of frozen product mixer+MIDI hub patterns (stubs only; no product writes) |
