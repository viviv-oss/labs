# TEMP — demo-shell throwaway polish

**TEMP.** Everything under this folder is disposable polish for the labs demo-shell.
It is **not** product Ozo, not a module root, and not part of `engines/`.

| Path | Role |
|---|---|
| `scenes/` | Minimal scenes port (cards → engine + params). Delete freely. |
| `presets/` | TEMP/exportable param snapshots (Kick seeds + live Save). Delete freely. |
| `midi-pipe/` | Live MIDI pipe (ring → channel→source) + drum pad injectors. Delete freely. |
| `daw/` | Multi-source mixer + buses/returns + clip sequencer (hear all engines). Delete freely. |

Keep durable DSP under `../engines/`. Keep the host scaffolding in `demo-shell/` (`hosts/`, `midi/`, `registry.ts`). Put short-lived UI experiments **here**.

See also the demo-shell README (TEMP banner) and labs root README. Import notes: `presets/README.md`. MIDI shape: `midi-pipe/README.md` (architecture/midi.md). DAW bussing vs plan: `daw/README.md`.
