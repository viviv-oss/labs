# TEMP — MIDI pipe (demo-shell)

**TEMP.** Live event pipe for the labs demo-shell, shaped like Ozo 1.0 architecture (`architecture/midi.md`, `instruments.md`) and the harness ring — **not** product `midiHub` device→fanout.

```
pad / key / Web MIDI ingress
        │  tryPush
        ▼
  MidiRing (timestamped MidiEvent)
        │  pump / audio drain
        ▼
  MIDI inserts → channel→source route → SourceMidiSink
        │
        ▼
  source:drum-machine | source:<engine>  →  audio (existing host)
```

| File | Role |
|---|---|
| `types.ts` | `MidiEvent` / `MidiKind` (note, CC, …) |
| `ring.ts` | Non-blocking ring + drop count |
| `route.ts` | `channel → source` registry |
| `inserts.ts` | MIDI inserts before route |
| `pipe.ts` | Pipe + drain + harness-like GM-any drums |
| `ingress-web.ts` | Web MIDI → ring only |
| `sink-synth.ts` | SynthEngine as `SourceMidiSink` (+ CC learn) |
| `drum-pads.tsx` | TEMP pad UI injecting GM notes |
| `gm.ts` | Re-exports engine GM map (no second map) |

## Rules

1. Ingress / pads **never** call `engine.noteOn` directly — only `pipe.push` / `inject*`.
2. Drum pads inject **GM notes** (Kick=36) on ch10; `acceptGmAny` drum source mirrors harness Tama.
3. Melodic sources listen on their channel; GM kit notes are skipped **only on the drum channel** (so pads/ch10 do not pitch-trigger bass). Low note numbers on melodic channels stay pitched (bassline 36–43).
4. Durable DSP stays in `engines/`; this folder is throwaway polish.

## Tests

```bash
bun test demo-shell/temp/midi-pipe/midi-pipe.test.ts
```
