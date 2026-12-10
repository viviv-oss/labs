# Ozo 1.0 demo shell

Minimal labs-native host to **hear and poke** the nine ported engines. Not a port of product pages/shells.

See Project analysis: `docs/ozo-1.0-nine-engines-analysis.md` (store). Follow `../CONVENTIONS.md` + `../../CODE_STANDARDS.md`.

## Host kinds

| Kind | Engines |
|---|---|
| SynthEngine | tabat, humuh, tumut, vox |
| ChipPlayer | pipip |
| EffectDsp | delay, rezer (analogfilter), dilid (stretch) |
| Vovov (later) | phrase → `writeVox` → `VoxLayer` |

## Run

```bash
cd labs/ozo/1.0
bun install
bun run demo
```

Open the printed URL (Vite HMR; `../engines` is fs-allowed + watched). Use **engines** / **stress** modes at the top.

- **Engines:** pick one tab. Only that host may reach the speakers — switching tabs (or leaving engines mode) disposes the previous AudioContext (allOff + disconnect + close). Chip/effect panels tear down on unmount.
- **MIDI:** Web MIDI on SynthEngine tabs — notes → `noteOn`/`noteOff`; CC7 → volume; other CC → `setParam` (index = CC % param count).
- **Stress:** separate mode (not an engine). POSTs `/api/harness-stress` → `harness/harness-stress.sh` (local only); does not share the Web Audio graph.
