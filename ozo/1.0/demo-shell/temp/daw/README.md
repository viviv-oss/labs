# TEMP — working DAW (demo-shell)

**TEMP.** Multi-source mixer + MIDI clip sequencer so you can **hear all instruments**, move faders/sends, and assemble a full track. Extends `temp/midi-pipe` (channel→source). Not product Ozo / Starfield / Ozo FM.

## Why this exists

The engines tab hosts **one** synth at a time and `soloContext` closes other AudioContexts — so in practice you often only heard the drum-machine. This DAW:

1. Hosts every descriptive SynthEngine into **one shared** `AudioContext` via `hostIn` → channel strip.
2. Routes audio as **source → bus → master** with **sends → return**.
3. Drives MIDI through the existing **MidiPipe** (not a second graph): clips / Web MIDI → ring → channel→source → engines.
4. Uses **strip mute/solo gains** — never closes sibling engines.

## Bussing in this demo vs the 1.0 plan

| Plan (`architecture/pipeline.md`) | This TEMP demo |
|---|---|
| Schema: `source \| bus(+lock) \| return \| master` | Same ids/types in `graph.ts` (`DEMO_GRAPH`) |
| Product `channel` → `source` | Engine strips: `source:drum-machine`, `source:bassline`, … |
| Product `group` → `bus` | `bus:drums` (**lock: true** drum submix), `bus:music` (unlocked) |
| Product `aux` → `return` | `return:reverb` (multi-tap room), `return:delay` (feedback delay) |
| Default path source → optional bus → master | Drums → `bus:drums` → master; melodic → `bus:music` → master |
| Sends → return for shared FX | Per-source post-fader send; `bus:music` also sends → delay |
| MIDI live pipe + channel→source | `temp/midi-pipe` MidiPipe + multi-channel track map |
| Private contexts forbidden on studio path | All engines `hostIn(sharedCtx, strip)` |
| Cue / stream taps | **Not** demoed (documented taps, not a fifth type) |

Intent aliases (drum submix, room reverb aux) resolve to the four types — no new schema ids.

## Hear a full track

```bash
cd labs/ozo/1.0
bun run demo
```

Mode tab **TEMP DAW** → click **play full track** (needs a gesture if the context is suspended).

| Track | MIDI ch | Preset / params | Insert | Clip |
|---|---|---|---|---|
| drums | 10 (ch9) | Kit punch params | drive | kit-groove |
| bass | 1 (ch0) | acid | tape-delay | bass-acid |
| wave | 2 (ch1) | Thin Pulse Pad | analog-filter | pad-pulse |
| add | 3 (ch2) | Glass Pad | — | glass-hits |
| vox | 4 (ch3) | choir_pad_aah | — | choir-swell |

Mixer: level / pan / mute / solo / send per source; bus + return + master levels. Arm/disarm clips per track.

## Files

| File | Role |
|---|---|
| `graph.ts` | Web Audio mix graph (schema types) |
| `tracks.ts` | Engine ↔ source ↔ MIDI channel ↔ preset |
| `patterns.ts` / `sequencer.ts` | Clips → pipe injectors |
| `session.ts` | Boot shared host + pipe + inserts |
| `daw-panel.tsx` | UI |
| `daw.test.ts` | Schema + solo smoke |

## Rules

1. Do not invent a parallel MIDI/audio graph — extend midi-pipe + this mix graph.
2. Durable DSP stays in `engines/` (`hostIn` on drum-machine / formant-synth matches PolyEngine).
3. Freeze Starfield, product Ozo, Ozo FM.
