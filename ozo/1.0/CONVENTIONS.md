# Ozo 1.0 — module folder conventions

Binding layout rules for greenfield modules under labs `ozo/1.0`. Documentation only — this file does not move existing trees.

## Principles (from peer systems)

JUCE, VCV Rack plugins, Bitwig extensions, FMOD, and large component trees (LLVM, Chromium) share the same layout habits:

1. **Consistent category roots** — one predictable place per concern (`modules/`, `controllers/`, `api/core` vs `api/studio`, `lib/Support`).
2. **Depth only for real boundaries** — nest when ownership, dependency, or platform splits demand it; never bury code for theme or product packaging.
3. **Self-containment** — each module lives in exactly one folder (`engines/<type>/<name>` or `<root>/<name>`) that holds all of its sources, resources, internals, tests, and docs. A module must not reach outside that folder for its own assets. The folder must be drag-out complete: movable as a single unit without leaving pieces behind.
4. **Predictable naming** — Blanket rule for every module/engine: the folder name must be the product’s canonical name as used in code, docs, and UI — never a generic category descriptor. Tabat/`wavetable` is only an example of the violation (Tabat must live as `tabat`, not `wavetable`). Category roots still mirror concern (`juce_audio_devices`, `controllers/<vendor>/<device>`, `api/core`).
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
- Example: **`vox`** is the shared vocal engine (today at `modules/vox`). **Vovov** (Instruments / FM / Generate) references it — never copy engine source into those consumers.
- Counter-example: **Tabat** is not a shared-engine case. Its wavetable DSP is self-contained under `modules/synths/wavetable` (others import Tabat wholesale; there is no lower shared wavetable engine).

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

7. **Three edit-frozen surfaces — non-negotiable; copies into labs are allowed.**  
   These are **read-only sources** (never edit existing code in place):
   1. **Ozo Studio** — product Ozo itself (the studio app / `viviv-io/ozo` tree: synths, effects, dilid, instruments, Generate, bus, …).
   2. **Starfield FM broadcasting layer** — the FM broadcast path **inside Starfield**, including its circular deps with studio/FM air paths.
   3. **Ozo FM** — generative FM product (`modules/ozo-fm` and related FM surfaces).  
   **Allowed:** **copying from** any of the three **into labs** (engines, effects, consumer layers) when that is the real home of the code to port. Synths and effects (e.g. Pipip/Tumut/Tabat/Vovov, delay, rezer / analogfilter, dilid smear/granular via stretch) follow the same rule: read those sources → write only under labs.  
   **Work only on a labs branch.** Sole outside exception: high-level org / agent markdowns (e.g. this CONVENTIONS file and Project store docs).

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

Ozo FM stays outside this tree as a peer product, not a container for these modules. **Ozo Studio, Starfield’s FM broadcasting layer, and Ozo FM** remain **edit-frozen** (rule 7); labs may still **copy from** them.
