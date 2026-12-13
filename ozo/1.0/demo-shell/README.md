# TEMP — Ozo 1.0 demo shell

**TEMP / throwaway.** Labs-native host to **hear and poke** the descriptive engines. Not a port of product pages/shells. Safe to rewrite or delete the shell UI; keep engines out of polish churn.

```
demo-shell/           # throwaway host scaffolding (this folder)
  hosts/              # per-kind panels (synth / chip / effect / stress)
  midi/ keys/         # demo-only input helpers
  temp/               # TEMP polish experiments (scenes, daw, …) — delete freely
engines/              # durable DSP ports (sibling) — not polish UI
```

Follow `../CONVENTIONS.md` + `../../CODE_STANDARDS.md`. Do **not** land polish UI under `engines/`.

## Host kinds

| Kind | Engines |
|---|---|
| SynthEngine | bassline, wavetable-synth, additive-synth, drum-machine, formant-synth |
| ChipPlayer | chip-tracker |
| EffectDsp | tape-delay, analog-filter, stretch, filter, drive, distort, drive-filter |
| fm-vocal (later) | phrase → `writeVox` → VoxLayer |

## TEMP scenes

Mode tab **TEMP scenes** → cards under `temp/scenes/`. Each card binds one engine (+ optional preset, params, insert). Research notes: `temp/scenes/README.md`.

## TEMP presets (exportable)

On synth / drum panels: **Save preset** captures live params (Kick-scoped on `drum-machine`) to durable JSON under `temp/presets/` (`seeds/` committed, `saved/` from the demo Vite API). Marked TEMP/exportable — not product Ozo. How to import into main engines later: `temp/presets/README.md`.

## TEMP MIDI pipe

Synth hosts feed a live **MIDI pipe** (`temp/midi-pipe/`): ingress / pads → ring → inserts → **channel→source** → engine. Drum pads inject GM notes (Kick=36) toward `source:drum-machine` (architecture/midi.md shape; not product hub fanout). Insert knobs expose the selected effect’s `EffectDef.params` via `setParam`.

## Session (durable)

Mode tab **session** → Ableton-like core skeleton under `session/` (not TEMP): clip grid, meters, Audio To / sends→returns, packs browser, piano roll, FX chain. See `session/README.md`.

## TEMP DAW

Mode tab **TEMP DAW** → shared-context multi-source mixer (`temp/daw/`): every descriptive synth as a **source** strip (level/pan/mute/solo/send), **bus:drums** (locked) + **bus:music**, **return:reverb** / **return:delay**, **master**, plus a multi-track clip sequencer that injects into the same MIDI pipe. Presets + inserts from TEMP scenes/seeds. Bussing vs 1.0 plan: `temp/daw/README.md`.

## Run

```bash
cd labs/ozo/1.0
bun install
bun run demo
```

Open the printed URL (Vite HMR; `../engines` is fs-allowed + watched). Modes: **engines** / **TEMP scenes** / **session** / **TEMP DAW** / **stress**.

- **Engines:** pick one tab. Only that host may reach the speakers — switching tabs (or leaving engines mode) disposes the previous AudioContext (allOff + disconnect + close). Chip/effect panels tear down on unmount.
- **TEMP scenes:** pick a card → jumps to engines and applies the binding.
- **TEMP DAW:** hear all instruments at once; mixers, sends, buses, full MIDI track.
- **MIDI:** Web MIDI on SynthEngine tabs — notes → `noteOn`/`noteOff`; CC learn + sequential fallback (CC7 → volume).
- **Stress:** separate mode. POSTs `/api/harness-stress` → `harness/harness-stress.sh` (local only); does not share the Web Audio graph.

## Hosted copy (labs.viviv.io)

A static build on Cloudflare Pages, project `viviv-labs`. `public/_headers` allows Web MIDI there. Three things need the local dev server and stay empty or off when hosted: the stress panel, MIDI packs from disk, and presets saved to disk (they save in the browser instead).

```bash
cd labs/ozo/1.0 && bun run demo:build
cd "$(mktemp -d)" && bunx wrangler@4.170.0 pages deploy <labs>/ozo/1.0/demo-shell/dist --project-name viviv-labs --branch main
```
