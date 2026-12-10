# TEMP — scenes (demo-shell)

**TEMP.** Throwaway port of Ozo “scenes” ideas into the labs demo-shell. Not product UI.

## What Ozo scenes were (read-only research)

Two product systems matter; this folder is a **minimal hybrid**, not a port of either whole page.

### 1. murum (nature bed) — `#/murum`

- **UI:** Big scene cards first (`NaturePage` `nb-cards`), then XY pad + layer strips.
- **Defs:** `modules/synths/nature/params.ts` `PRESETS` — named snapshots of param ids → numbers.
- **Binds:** One engine. Params like `scene.time`, `scene.near`, `scene.weather`, `scene.warmth`, layer levels (`water.level` …), `water.shore`. First four presets are the featured cards.
- **Apply:** `engine.loadPreset(name)` fills every bound param.

### 2. senes (DAW / Session) — `#/daw`

- **UI:** Session grid — tracks across, scenes down; scene launch column; Arrangement timeline.
- **Defs:** `modules/daw/song.ts` — `DawScene` rows; each **track** binds `instrument` (registry id) + `preset` + optional `params`; `slots[track][scene]` holds clip ids.
- **Binds (Low tide example):** drums→`drums`/`Deep Halftime`, bass→`sub37`/`Tar Floor`, pad→`wavetable`/`Thin Pulse Pad`, arp→`three-osc`/`Rubber Pluck`.
- **Apply:** `launchScene(s)` starts/stops clips on the bar — multi-track clip launch, not a single param dump.

Broadcast “scenes” (look autopilot) and Push2 scene pads are out of scope here.

## What landed here (labs)

Minimal **murum-style cards** that bind **one** descriptive labs engine (plus optional preset, param overrides, synth insert) — enough to poke the nine engines as named looks. No Session grid, no clips, no nature bed.

| Scene | Engine | Preset / params | Insert |
|---|---|---|---|
| Acid floor | `bassline` | preset `acid` | `tape-delay` |
| Thin pad | `wavetable-synth` | preset `Thin Pulse Pad` | — |
| Kit punch | `drum-machine` | kick/snare + model B | — |
| Glass pad | `additive-synth` | preset `Glass Pad` | — |
| Soft choir | `formant-synth` | preset `choir_pad_aah` | — |
| Chip loop | `chip-tracker` | (open host only) | — |
| Filter sweep | `analog-filter` | cutoff/res/drive | — |
| Tape wash | `tape-delay` | time/feedback/wow | — |

`fm-vocal` and `stretch` stay listed on the engines tab; scenes above cover the hearable hosts. Stretch remains available as a synth **insert** choice (`stretch granular` / `stretch smear`) from the acid / pad hosts.

## Files

| File | Role |
|---|---|
| `defs.ts` | Scene defs (data only) |
| `apply.ts` | Apply payload type shared with host panels |
| `scenes-panel.tsx` | Card UI |
| `scenes.test.ts` | Defs only name known registry engines |

Delete this whole `temp/scenes` tree when the experiment is done.
