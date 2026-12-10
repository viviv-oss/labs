# midi/pipe — durable live MIDI pipe (gates 4–5)

Timestamped event pipe per `architecture/midi.md`. **Not** a `.mid` file model. **Not** product `midiHub`.

```
device / injector / clip launcher
        │  tryPush (non-blocking)
        ▼
  MidiRing (timestamped MidiEvent)
        │  tryPop / pump
        ▼
  MIDI inserts → channel→source → SourceMidiSink → audio MixGraph
```

| File | Role |
|---|---|
| `types.ts` | note/CC + bend/aftertouch + clipTrigger + param |
| `ring.ts` | Non-blocking ring; drop count |
| `inserts.ts` | MIDI inserts before route |
| `route.ts` | `SourceMidiSink` + channel registry |
| `pipe.ts` | Pipe + drain + dispatch |
| `ingress-web.ts` | Web MIDI → ring only |
| `join.ts` | Gate 5 MIDI↔audio join helper |
| `gm-kit.ts` | GM kit note test for drum routing |

## Rules

1. Producers (ingress, pads, **clip launch**) **only** `pipe.push` / `inject*` — never `sink.noteOn` directly.
2. SMF / clip-library files are IO adapters into the pipe.
3. Evidence: `architecture/gate-evidence.md` + `pipe.test.ts`.

```bash
bun test ozo/1.0/midi/pipe/pipe.test.ts
```
