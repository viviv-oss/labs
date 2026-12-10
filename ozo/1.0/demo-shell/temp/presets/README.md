# TEMP — exportable presets (demo-shell)

**TEMP / exportable.** Durable JSON snapshots of demo-shell engine params (and Kick / voice slices) so viviv can keep sounds they like and bring them into the **main** engines later. **Not** product Ozo preset format. Safe to delete this folder; do not land polish UI under `engines/`.

```
temp/presets/
  types.ts / capture.ts / storage.ts / presets-panel.tsx
  seeds/          # committed scene seeds (Kick from Kit punch, …)
  saved/          # live Save preset writes (Vite API; gitignored JSON)
```

## UI

On every **synth / drum** panel: **TEMP presets (exportable)**

- **Name** + read-only **Engine** id (registry id, e.g. `drum-machine`)
- **Scope** on drum-machine: Kick (+ mix) or All voices
- **Save preset** → writes JSON under `saved/` when `bun run demo` is up, mirrors to localStorage, and downloads a copy
- **Saved** list → **Load** applies params; **Download JSON** for a file you can keep

Kick seed from TEMP scene **Kit punch** ships as `seeds/kit-punch-kick.json`.

## Schema (`ozo.demo-shell.preset/1`)

| Field | Notes |
|---|---|
| `mark` | always `TEMP/exportable` |
| `engineId` | registry id (`drum-machine`, `bassline`, …) |
| `params` | param id → number |
| `voiceSlice` | optional `{ voice, params }` (Kick-scoped finds) |
| `kitName` / `basePreset` / `insert` / `sceneId` | optional context |

## Import later into main engines

These files are **not** auto-loaded by product Ozo / Starfield / Ozo FM. To port a find:

1. Open the JSON (`seeds/` or a downloaded / `saved/` file).
2. Confirm `engineId` matches the target descriptive engine (e.g. `drum-machine`).
3. For a **Kick slice**: copy `voiceSlice.params` (or `params`) into the drum-machine kit / voice defaults — keys are already `<voice>.<param>` (`kick.punch`, `kick.click`, `kick.decay`, …) plus `mix.model` / `mix.drive` when present.
4. For a **full** capture: merge `params` onto a kit `values` map in `engines/drums/drum-machine/dsp/kits.ts`, or call `setParam` / `loadPreset`-style apply in a host that speaks `SynthEngine`.
5. For synths with built-in presets: start from `basePreset` if set, then overlay `params`; register a new `Preset` `{ name, values }` on that engine when you promote it out of TEMP.
6. Leave `mark: TEMP/exportable` behind — product presets should use the engine’s own preset list, not this schema.

**Freeze:** do not change Starfield, product Ozo, or Ozo FM while promoting; only labs `engines/` + a deliberate product PR later.

## API (local demo)

- `GET /api/demo-presets?engineId=drum-machine`
- `POST /api/demo-presets` body = one preset JSON → `saved/<id>.json`
