# Session view (durable)

Ableton Session–style **core** skeleton for Ozo 1.0 demo-shell. Mode tab **session** — under `demo-shell/session/` (**not** `temp/`).

Starfield / Ozo / Ozo FM stay frozen.

## Layout (screenshot target)

| Region | Content |
|---|---|
| Left | Instruments / Effects / Packs (MIDI) browser |
| Center | Clip grid · scene launch · strips (Audio To, Send A/B → returns, meters) |
| Bottom | Piano roll + velocity for selected clip · device chain (“Drop Audio Effects Here” + insert knobs) |

Refs: Project `media/session-view/`.

## Architecture (real graph)

```
channel → source ──Audio To──► bus(+lock) ──► master ──► limiter ──► destination
               └── Send A/B (aux) ──► return ──► master
bus ── send ──► return
```

See `architecture/pipeline.md`. Product channel/group/aux → source/bus/return.

## Essentials

- +10 random tracks / clear all strips
- Clip + scene launch (multi)
- Meters on strips / buses / returns / master
- Soft master-bus DynamicsCompressor before destination (many-track headroom)
- Packs browser → `ozo/1.0/midi/clip-library` (+ drop folder)
- Piano roll for selected MIDI clip
- Bottom FX insert chain
- **Perf overlay** (demo-only): draggable nerd HUD — track count, MIDI ring drops, callback/audio load, master peak; **export** downloads a timestamped JSON sample log for ~16-track soaks

Skip: Favorites, tags, OTT clones, full Ableton browser categories, polish chrome.

## MIDI library

Durable tree: `ozo/1.0/midi/clip-library/keys/<key>/…`  
Generated test arps: `…/generated/arps/` (theory `arpeggio`, no drums).
