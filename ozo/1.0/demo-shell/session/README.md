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
channel → source ──Audio To──► bus(+lock) ──► master
               └── Send A/B (aux) ──► return ──► master
bus ── send ──► return
```

See `architecture/pipeline.md`. Product channel/group/aux → source/bus/return.

## Essentials

- +10 random tracks / clear all strips
- Clip + scene launch (multi)
- Meters on strips / buses / returns / master
- Packs browser → `ozo/1.0/midi/clip-library` (+ drop folder)
- Piano roll for selected MIDI clip
- Bottom FX insert chain

Core instruments include **simpler** as a **source** instrument (sample one-shot/loop). Core effects include **ott** as an **audio insert** on the source chain (3-band up/down) — not a track type. Skip: Favorites, tags, full Ableton browser categories, polish chrome.

## MIDI library

Durable tree: `ozo/1.0/midi/clip-library/keys/<key>/…`  
Generated test arps: `…/generated/arps/` (theory `arpeggio`, no drums).
