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

- +10 / +100 random tracks / clear all strips
- **20 ≤15 song** (native): clear → 20 strips, uneven clips across **5** scenes (some strips empty; fills 14/5/11/2/9 ≤15); **▶ song** exclusive advance **0…4** sequentially
- **Loopback API** (Tauri app only): `http://127.0.0.1:5191` — `GET /status`, `POST /resume|/play|/stop|/build|/advance|/scene/:n`, `GET /events` (SSE). Helper: `demo-shell/scripts/session-api.sh`
- Clip + scene launch (multi)
- Meters on strips / buses / returns / master
- Soft master-bus DynamicsCompressor before destination (many-track headroom)
- Per-strip `1/√N` headroom (REF=4) so +10/+25 strips don't pile into the limiter
- **Buffer control** (128…4096 + ms): manual only. Retargets ScriptProcessor drain/inserts/probe live; `latencyHint` on boot. Chrome cannot set the CoreAudio device buffer (500R8 · 48k · 128 ≈ 9 ms) — preferred 128 clamps SP to 256
- Default buffer 1024 after ~10-track silence dig (256 starved with seed inserts + worklets)
- Scene stop uses per-source `engine.allOff` (no shared-channel 128× noteOff storms)
- Packs browser → `ozo/1.0/midi/clip-library` (+ drop folder)
- Piano roll for selected MIDI clip
- Bottom FX insert chain
- **Perf monitor** (demo-only): dock under the top bar by default (or **float** / drag); buffer/SP/base/out latency ms, MIDI drops, audio load, master peak, limiter reduction; **export** JSON for soaks. Placement persists in localStorage
- **Top-bar master waveform** (demo-only): always-on system state from the master meter

Core instruments include **simpler** as a **source** instrument (sample one-shot/loop). Core effects include **ott** as an **audio insert** on the source chain (3-band up/down) — not a track type. Skip: Favorites, tags, full Ableton browser categories, polish chrome.

## MIDI library

Durable tree: `ozo/1.0/midi/clip-library/keys/<key>/…`  
Generated test arps: `…/generated/arps/` (theory `arpeggio`, no drums).
