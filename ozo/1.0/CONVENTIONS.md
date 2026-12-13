# Ozo 1.0 — module folder conventions

> **Binding — agents working in labs:** Before any labs change, read [`../../CODE_STANDARDS.md`](../../CODE_STANDARDS.md). Follow it for **every new file and folder** (casing, naming, depth, file org). Same weight as the folder rules below. Same on `dev` and `main`.

Binding layout rules for greenfield modules under labs `ozo/1.0`. Documentation only — this file does not move existing trees.

**Labs-wide naming** (lowercase folders, one file casing, README exception): [`../../CODE_STANDARDS.md`](../../CODE_STANDARDS.md).

## Principles (from peer systems)

JUCE, VCV Rack plugins, Bitwig extensions, FMOD, and large component trees (LLVM, Chromium) share the same layout habits:

1. **Consistent category roots** — one predictable place per concern (`modules/`, `controllers/`, `api/core` vs `api/studio`, `lib/Support`).
2. **Depth only for real boundaries** — nest when ownership, dependency, or platform splits demand it; never bury code for theme or product packaging.
3. **Self-containment** — each module lives in exactly one folder (`engines/<type>/<name>` or `<root>/<name>`) that holds all of its sources, resources, internals, tests, and docs. A module must not reach outside that folder for its own assets. The folder must be drag-out complete: movable as a single unit without leaving pieces behind.
4. **Predictable naming** — The folder name is what the module is, in kebab-case: a descriptive standard name. **Product nicknames are not folder names** (`pipip`, `tumut`, `tabat`, `humuh`, `vox`, `vovov`, `rezer`, `dilid`). Use `chip-tracker`, `drum-machine`, `wavetable-synth`, `additive-synth`, `formant-synth`, `fm-vocal`, `fm-synth`, `three-osc`, `physical-synth`, `pad-synth`, `lead-synth`, `tape-delay`, `analog-filter`, `stretch`, `bassline`, `simpler`, `ott`. Category roots still mirror concern (`juce_audio_devices`, `controllers/<vendor>/<device>`, `api/core`). Folder/file **casing** follows labs [`CODE_STANDARDS.md`](../../CODE_STANDARDS.md) (lowercase / kebab-case folders; kebab-case files; `README`/`CONVENTIONS` all-caps OK).
5. **Extensibility** — every module/engine exposes hooks, pipelines, and other interaction points so outside code can extend and compose it without editing the engine’s source. Internals stay sealed; the public contract is those hooks and pipelines.

## Category roots

| Root | Holds |
|---|---|
| `engines/synths` | Synth / tone generators |
| `engines/vocal` | Vocal engines |
| `engines/drums` | Drum / percussion engines |
| `engines/visual` | Visual engines |
| `engines/effects` | Effect engines |
| `midi` | MIDI I/O, mapping, rings |
| `audio` | Audio graph / buffer / device pieces |
| `routing` | Buses, sends, mix topology |
| `sync` | Clock / transport / lock |
| `spectral` | Analysis / spectral processing |
| `streaming` | Encode / stream / broadcast taps |

These roots are the only top-level taxonomy. Do not invent parallel trees.

### Engines vs modules

Some things that look like modules are **engines** — shared building blocks many synths and products depend on, not standalone instruments.

- Engines live under `engines/<type>/` (`synths`, `vocal`, `drums`, `visual`, `effects`) and are **referenced** by modules; never copied into them.
- A module may depend on an engine but must not contain the engine’s source.
- Example: **`formant-synth`** is the shared vocal engine (`engines/vocal/formant-synth`). **`fm-vocal`** references it — never copy engine source into that consumer.
- Counter-example: **`wavetable-synth`** is not a shared-engine case. Its wavetable DSP is self-contained under `engines/synths/wavetable-synth` (others import that synth wholesale; there is no lower shared wavetable engine).

## Rules

1. **Land modules under the matching category root.**  
   New engines go at `engines/<type>/<module>/`. Other concerns go at `<root>/<module>/`.

2. **Depth is OK when it marks a real subsystem boundary.**  
   Inside a module, nest for dependency layers, platforms, or owned subcomponents (same spirit as JUCE module internals, FMOD `core`/`studio`, Bitwig vendor → device). Do not add folders for themes, campaigns, or “organization.”

3. **No arbitrary burial.**  
   Prefer the shallowest path that still reflects ownership. If a folder does not change who owns the code or what depends on what, drop it.

4. **No loose files at a category root.**  
   Roots index module folders only; shared entrypoints live inside a named module.

5. **No cross-nesting one product inside another.**  
   Sibling modules stay siblings so ownership, builds, and deletes stay clear.

6. **Ozo FM is its own product — never a parent of engines.**  
   FM is a separate broadcast / generative shell. Engines live under `engines/<type>/`, not under FM.

7. **Starfield, Ozo, and Ozo FM are edit-frozen — non-negotiable; copies into labs are allowed.**  
   **Blanket:** all of **Starfield**, all of **Ozo**, and all of **Ozo FM** are **read-only products**. Never edit existing code in those trees. **Allowed:** **copying from** them **into labs** (engines, effects, consumers). Synths and effects follow: read product → write only under labs, under a descriptive folder name (principle 4), never a product nickname.  
   **Read any `viviv-io` repo** for research and locate is OK. **Writes only on a labs branch** (plus high-level org / agent markdowns such as this CONVENTIONS file and Project store docs — the sole outside exception).

## Shape

```
engines/
  synths/<module>/[…subsystem depth only when justified…]
  vocal/<module>/
  drums/<module>/
  visual/<module>/
  effects/<module>/
midi/<module>/
audio/<module>/
routing/<module>/
sync/<module>/
spectral/<module>/
streaming/<module>/
```

Ozo FM stays outside this tree as a peer product, not a container for these modules. **Starfield, Ozo, and Ozo FM** remain **edit-frozen** (rule 7); labs may still **copy from** them. Read any viviv-io repo; write only in labs (+ org markdowns).
