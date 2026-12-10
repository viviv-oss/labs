# TEMP — MIDI pipe (compat shim)

**Durable core moved to** `ozo/1.0/midi/pipe/` (architecture/midi.md, CONVENTIONS).

This folder keeps thin re-exports plus demo-only UI (`drum-pads.tsx`) and the SynthEngine sink adapter (`sink-synth.ts`) so older demo-shell imports keep compiling. New code should import from `midi/pipe/`.

```bash
bun test ../../midi/pipe/pipe.test.ts
```
