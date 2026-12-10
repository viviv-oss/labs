# Labs code standards

**For one human and AI agents.** Binding for all writes under `~/viviv/labs`. Same on **`dev` and `main`**.

Ozo 1.0 **folder layout** (category roots, engines vs modules, freeze): [`ozo/1.0/CONVENTIONS.md`](ozo/1.0/CONVENTIONS.md). This file owns **casing, naming, depth, and file org**.

---

## Adopted standard (one rule)

| Thing | Standard |
|---|---|
| **Folders** | `lowercase` / `kebab-case` only |
| **Source files** | `kebab-case` only (`.ts`, `.tsx`, `.css`, `.js`, …) |
| **Exports in code** | TypeScript/React usual: `PascalCase` types & components, `camelCase` functions |
| **Canonical docs** | `README.md`, `CODE_STANDARDS.md`, `CONVENTIONS.md` (all-caps names OK) |

**No mix.** Do not use PascalCase or camelCase filenames. Component file `tracker-page.tsx` may export `TrackerPage`.

**Descriptive folder names (binding).** Name the folder for what the code is. Kebab-case. **Do not use product nicknames as folder names** (`pipip`, `tumut`, `tabat`, `humuh`, `vox`, `vovov`, `rezer`, `dilid`). Labs engines: `chip-tracker`, `drum-machine`, `wavetable-synth`, `additive-synth`, `formant-synth`, `fm-vocal`, `fm-synth`, `three-osc`, `physical-synth`, `pad-synth`, `lead-synth`, `tape-delay`, `analog-filter`, `stretch`, `bassline`, `simpler`, `ott`. Same rule in [`ozo/1.0/CONVENTIONS.md`](ozo/1.0/CONVENTIONS.md).

**Ports:** copy product names as-is into file contents; **flag** casing violations; **do not rename** files unless the task says so. New folders still follow the descriptive-name rule above.

---

## Depth & organization

1. **Category roots only** — see CONVENTIONS (`engines/synths`, `engines/effects`, …). No parallel trees.
2. **Nest only for real boundaries** — ownership, platform, or a sealed subsystem. Never for theme, campaign, or “tidy.”
3. **One module = one folder** — drag-out complete; no stray assets outside it.
4. **Shallow by default** — if a folder does not change ownership or dependencies, delete it.
5. **Tests next to code** — `*.test.ts` beside the unit; shared test helpers in a clearly named sibling (`testing/`), not a deep dump.

---

## Agent-readable rules

- Prefer **short binding docs** agents must open (`CODE_STANDARDS.md`, `CONVENTIONS.md`, `AGENTS.md`) over encyclopedias.
- Before creating paths under labs, **read this file**. New files/folders must match the table above.
- Match neighboring labs code for quotes/imports once inside a tree; do not restyle product copies in a port pass.
- Never invent a second casing scheme “just for React” or “just for DSP.”

---

## Quick examples

```
engines/synths/chip-tracker/page/tracker-page.tsx   ✅
engines/synths/chip-tracker/page/TrackerPage.tsx    ❌ (flag if ported; rename only when asked)
engines/effects/stretch/dsp/stretch.ts         ✅
engines/Synths/Tabat/                        ❌ folder casing
```

---

## Ported engines — filename flags (no rename this pass)

Folders under `ozo/1.0/engines/` are lowercase (OK). **21 files** still use PascalCase/camelCase from product copies (e.g. `TrackerPage.tsx`, `BreakBuilder.tsx`, `VoxDemo.tsx`, `voxTimed.processor.ts`). Flag only; rename in a dedicated pass.

## Changelog

- **2026-12-09 ~7:45 PM America/New_York** — Research-backed rewrite: one kebab-case path standard; depth/org; agent rules; peer notes in Project store `docs/ozo-1.0-code-standards-research.md`.
- **2026-12-09 ~8:20 PM America/New_York** — Binding rule: engine folders are descriptive kebab-case, not product nicknames.
