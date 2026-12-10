# Ozo 0.4 — universal synth cockpit (design)

Status: **design only** (markdown). No DSP / engine code in this pass.  
Milestone: labs **0.4** on branch `cursor/ozo-ui-design-8872`.  
Project-store twin: Project `docs/ozo-0.4-universal-synth-cockpit.md`.  
Basis: `demo-shell/hosts/synth-panel.tsx` + `engines/synths/engine/types.ts` (`ParamSpec` / `SynthEngine`) + `demo-shell/registry.ts` (`createSynth`).

## Answer first

One **cockpit** hosts every `SynthEngine`. The selected session/arrangement track owns the surface: knobs re-bind from that track’s `engine.params` (`ParamSpec[]`) on track switch. Engines that expose **routing** gain an optional Moog-inspired **patch-bay** section below the flat rack; engines that do not stay a single flat rack. A **mock engine layer** implements the same `SynthEngine` / `createSynth` seam and emits numbers only (no audio) so UI can iterate without DSP. The shell skeleton stays arrangement · session · file browser · instrument browser — cockpit is the instrument device surface inside that shell, not a new app mode.

Repo paths below are under `ozo/1.0/`.

---

## Goals / non-goals

| In | Out |
|---|---|
| One surface for all current SynthEngine ids (bassline, pad/lead/three-osc/fm/physical/wavetable/additive, drum-machine, formant-synth) | Per-engine bespoke React panels |
| Track-selected ParamSpec rack (re-bind on switch) | Changing filter/osc DSP or worklets |
| Conditional patch-bay when engine advertises routing | Always-on modular UI for simple engines |
| Mock engines behind `createSynth` for number-only demos | Real audio in the mock path |
| Same shell skeleton (arrangement / session / browsers) | New top-level shell mode for “cockpit” |
| Chrome / layout / component structure docs | Version bump to 0.4.0 in this doc-only PR (bump with implement PR) |

---

## 1. Flat cockpit (simple engines)

### Behaviour

Today `SynthPanel` already does the hard part: one host, group knobs from `engine.params`, call `setParam` / `getParam`, optional insert + MIDI learn. 0.4 promotes that into a **track-mirrored cockpit**:

1. Shell keeps `selectedTrack` (session already does; arrangement will share the same selection model).
2. Cockpit reads `track → engineId → live SynthEngine instance` (session `sources` / arrangement track strip).
3. Renders **one** `KnobRack` from `engine.params`, grouped by `ParamSpec.group`.
4. On track switch: dispose UI binding only (keep engine alive on the track); rebuild values map from `engine.getParam`; re-arm CC learn map for the new param ids; leave other tracks’ DSP untouched.

```
selectedTrack ──► source.engine ──► params: ParamSpec[]
                         │
                         ▼
              CockpitSurface (flat)
                 · header (name, preset, volume, insert)
                 · play surface (keys / drum pads)
                 · KnobRack by group
```

### Re-bind rules

| Event | UI | Engine |
|---|---|---|
| Track A → Track B (same engine id) | New values map; same control chrome | Instance B |
| Track A → Track B (different engine id) | New groups/labels/option lists | Instance B |
| Engine swap on same track | Full rack rebuild | `createSynth(newId)` at session layer (existing) |
| Param change | `setParam` + local state | Live instance |

No “global last knobs” cache across engines — always read from the selected engine.

### Visual / layout (flat)

Single composition under the shell’s bottom/device region (session already has device chain + insert knobs; cockpit **replaces** the ad-hoc solo `SynthPanel` chrome when a source is selected):

```
┌─ Cockpit chrome ─────────────────────────────────────────────┐
│  [engine name]  preset ▾   insert ▾   vol ───   MIDI status  │
├──────────────────────────────────────────────────────────────┤
│  Play strip (keys or drum pads)                              │
├──────────────┬───────────────┬───────────────────────────────┤
│  Osc / Tone  │  Filter       │  Envelope / Amp               │
│  knobs…      │  knobs…       │  knobs…                       │
└──────────────┴───────────────┴───────────────────────────────┘
```

Groups come from ParamSpec only — bassline’s few groups stay compact; three-osc / FM grow more fieldsets. No cards for decoration; fieldsets are interaction containers.

**Mockup:** [flat-cockpit.svg](mockups/0.4-cockpit/flat-cockpit.svg) — header, play strip, ParamSpec knob groups (demo-shell chrome).

---

## 2. Modular patch-bay (routing-capable engines only)

### When it appears

Only if the engine **advertises routing**. Design seam (optional, additive — no DSP change required until an engine implements it):

```ts
/** Optional future fields on SynthEngine (design contract; not shipping in this doc PR). */
interface SynthRouting {
  /** Named nodes the user may patch (osc, filter, env, lfo, out…). */
  readonly nodes: readonly { id: string; label: string; kind: 'source' | 'processor' | 'sink' }[];
  /** Allowed cable endpoints (Moog-style out → in). */
  readonly jacks: readonly {
    id: string;
    nodeId: string;
    dir: 'in' | 'out';
    label: string;
    /** ParamSpec id driven when this jack is a CV-style control, if any. */
    paramId?: string;
  }[];
  /** Current cables; empty = factory semi-modular normalling. */
  getPatch(): readonly { from: string; to: string }[];
  setPatch(cables: readonly { from: string; to: string }[]): void;
}

// Conceptual: engine.routing?: SynthRouting
```

Engines **without** `routing` never mount the bay — flat rack only (bassline, pad, lead, most of today’s set). Candidates that may grow routing later (three-osc, physical, FM matrix metaphors) stay flat until they expose the object.

### Moog-inspired section (UI only)

Sits **below** the flat rack when present — not a separate page:

```
┌─ Patch bay ──────────────────────────────────────────────────┐
│  [Osc1 out]──┐                                               │
│  [Osc2 out]──┼──► [Filter in] ──► [VCA in] ──► Out           │
│  [LFO out ]──┘         ▲                                     │
│                   [Env out]                                  │
│  cables = editable list; normalling shown as dim defaults    │
└──────────────────────────────────────────────────────────────┘
```

Interaction model:

- Drag jack → jack (out → in only).
- Cable list editable as text for mock/tests.
- Patch changes call `setPatch`; any jack with `paramId` still mirrors through the flat knobs (single source of truth = engine params + patch graph).

Normalling: show factory connections as ghost cables; user cables override. No audio graph surgery in the mock layer — patch state is data.

**Mockup:** [cockpit-patch-bay.svg](mockups/0.4-cockpit/cockpit-patch-bay.svg) — flat rack plus Moog patch-bay (jacks, cables, ghost normals, editable cable list).

---

## 3. Interactive demo / mock layer (numbers, no audio)

### Why

Knob layout, track re-bind, patch-bay affordances, and browser↔cockpit selection should iterate without loading worklets or Speakers. Mock engines speak the same contract so UI code paths stay identical.

### Seam: `ParamSpec` + `createSynth`

```
registry.createSynth(id)
        │
        ├─ id starts with "mock:"  → MockSynthEngine (numbers only)
        └─ else                    → real engine (unchanged)
```

Design rules:

1. **Same interface** — `MockSynthEngine` implements `SynthEngine`: `params`, `presets`, `setParam` / `getParam`, `noteOn` / `noteOff` (record last note + velocity in state; no oscillators), `start()` returns a silent / offline stub or no-ops `AudioContext` acquisition behind a flag, `ready` resolves immediately, `analyser` null, `setInsert` optional no-op.
2. **ParamSpecs copied or authored** — either import real `PARAMS` from `engines/synths/<id>/params.ts` (preferred — UI sees true labels/ranges) or a slim fixture set under `demo-shell/mocks/`.
3. **Number bus** — each `setParam` updates an in-memory map and optionally pushes `{ engineId, paramId, value, t }` to a `MockTelemetry` ring for on-screen readouts / tests.
4. **No DSP changes** — real engines untouched; mock is a host/registry concern.
5. **URL / mode flag** — e.g. `?mock=1` or shell toggle “Mock instruments” so Session/Arrangement can boot N tracks via `createSynth('mock:bassline')` without audio resume prompts.

```
┌─────────────┐     createSynth      ┌──────────────────┐
│ Cockpit UI  │ ───────────────────► │ SynthEngine      │
│ KnobRack    │   set/getParam       │  real | mock     │
│ PatchBay?   │ ◄─────────────────── │ params: ParamSpec│
└─────────────┘   values / telemetry └──────────────────┘
```

Mock ids suggested: `mock:bassline`, `mock:three-osc`, `mock:fm-synth`, `mock:routable` (fixture that sets `routing` for patch-bay demos).

---

## 4. Same skeleton (shell chrome)

Cockpit does **not** invent a fifth primary mode. It lives inside the existing demo-shell skeleton:

| Region | Role in 0.4 | Notes |
|---|---|---|
| **Arrangement view** | Timeline / clips on tracks; selecting a track focuses cockpit | Chip-tracker already has arrangement concepts; session TEMP DAW / future arrangement tab shares selection |
| **Session view** | Clip grid · scenes · strips · meters (durable `session/`) | `selectedTrack` already wired — cockpit binds here first |
| **File browser** | Project / pack / drop files (packs today; widen to files) | Left browser column; feeds clips into session/arrangement |
| **Instrument browser** | Registry list (`ENGINES` kind `synth`) to assign/create sources | Left tab peer to Effects / Packs; choosing an instrument creates or re-hosts the selected strip |

Shell layout (unchanged topology):

```
┌─ Mode tabs: engines | scenes | session | daw | stress ────────┐
│ ┌ Browser ┐  ┌──────── Center (arr/session) ────────┐         │
│ │ Instr.  │  │  clips / scenes / strips / timeline  │         │
│ │ Effects │  │                                      │         │
│ │ Files   │  └──────────────────────────────────────┘         │
│ └─────────┘  ┌─ Cockpit (selected track) ───────────────────┐ │
│              │  flat rack  (+ patch-bay if routing)         │ │
│              └──────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

`engines` mode keeps the current solo `SynthPanel` for single-engine debug; Session/Arrangement are the product-shaped path where universal cockpit matters.

**Mockup:** [daw-shell.svg](mockups/0.4-cockpit/daw-shell.svg) — full shell: instrument/file browsers left, session (or arrangement) center, cockpit bottom.

### Visual mockups (index)

Wireframe / component studies (earlier pass):

| File | Shows |
|---|---|
| [mockups/0.4-cockpit/flat-cockpit.svg](mockups/0.4-cockpit/flat-cockpit.svg) | Simple-engine flat rack |
| [mockups/0.4-cockpit/cockpit-patch-bay.svg](mockups/0.4-cockpit/cockpit-patch-bay.svg) | Flat + routing patch-bay |
| [mockups/0.4-cockpit/daw-shell.svg](mockups/0.4-cockpit/daw-shell.svg) | Shell + cockpit placement |

Chrome tokens for the grounded path match `demo-shell/styles.css` (`--bg` `#12141a`, `--panel` `#1a1e28`, `--accent` `#c4a35a`, `--line` `#2a2e38`, `--fg` / `--muted`).

### Dual-monitor workflow concepts (stacked arrangement + session)

Full-screen dual-monitor product renders (arrangement on monitor A, session + cockpit on monitor B unless a concept invents a different stack). Options **01–05** are forward-looking DAW futures with distinct visual identities and interaction models — not demo-shell chrome reshuffles. Option **06** is the grounded Ozo / demo-shell stack. No Mirage language. SVG + PNG under `mockups/0.4-cockpit/` (Project twin: `media/ozo-0.4-cockpit/`).

| # | Name | Identity / layout philosophy | Interaction model | Files |
|---|---|---|---|---|
| 01 | **Orbital Score** | Radial time — tracks as orbits, playhead as radius arm; session as gravity-well of scene pads; curved cockpit HUD | Rotate rings to scrub; drop clips onto orbits; select orbit → HUD binds | `concept-01-orbital-score.svg` / `.png` |
| 02 | **Ribbon Continuum** | One vertical score ribbon — arrangement and session are altitudes on the same continuum; constellation instrument browser | Scroll/scrub one continuum (no mode wall); params stay woven while the ribbon moves | `concept-02-ribbon-continuum.svg` / `.png` |
| 03 | **Depth Stack (Z-DAW)** | Perspective z-planes — arrangement far, session mid, cockpit near frosted glass; browsers as vertical fins | Scroll-wheel push/pull Z; focus ejects a plane forward | `concept-03-depth-stack.svg` / `.png` |
| 04 | **Pulse Lattice** | Cell-native grid genome — shared track columns across both monitors; neon cable-light = modulation | Paint cells; hold-drag casts cable-light between cells; cockpit follows selected cell | `concept-04-pulse-lattice.svg` / `.png` |
| 05 | **Living Topography** | Wild card (Vimana moldavite green) — arrangement as terrain ridges; session as organism garden; cockpit grows from selection | Sculpt terrain height = energy; organisms bloom when armed; nursery assigns instruments | `concept-05-living-topography.svg` / `.png` |
| 06 | **Grounded Stack** | Real Ozo / demo-shell identity (IBM Plex, dark panels, gold `#c4a35a`) — Ableton-style arrangement above session with file/instrument browsers and universal cockpit | Established demo-shell patterns polished for dual-monitor: select track → cockpit rebinds; browsers + strips as today | `concept-06-grounded-stack.svg` / `.png` |

**How 06 differs from 01–05:** 01–05 invent new spatial metaphors, palettes, and interaction grammar. **06 does not reimagine** — it renders the existing demo-shell / Ozo product language as a polished stacked dual-monitor workflow so the forward concepts have a faithful baseline to compare against.

### Dense DualUp session render (Grounded Stack)

Pixel-dense **working session** of option 06 for an LG DualUp — **two panels stacked, each 2560×2880** (stacked canvas **2560×5760**). Arrangement fills the top panel completely; session + browsers + cockpit fill the bottom panel completely. No letterboxing/cropping.

| File | Notes |
|---|---|
| [mockups/0.4-cockpit/grounded-stack-dualup-2560x5760.png](mockups/0.4-cockpit/grounded-stack-dualup-2560x5760.png) | Primary stacked PNG — fully populated: arrangement clips + automation lanes, session clips across scenes, real file-tree browser, named synth instrument browser, cockpit knobs at realistic values + insert strip + patch bay |
| [mockups/0.4-cockpit/grounded-stack-dualup-top-2560x2880.png](mockups/0.4-cockpit/grounded-stack-dualup-top-2560x2880.png) | Top panel alone — arrangement |
| [mockups/0.4-cockpit/grounded-stack-dualup-bottom-2560x2880.png](mockups/0.4-cockpit/grounded-stack-dualup-bottom-2560x2880.png) | Bottom panel alone — session + cockpit |
| [mockups/0.4-cockpit/grounded-stack-dualup-2560x5760.svg](mockups/0.4-cockpit/grounded-stack-dualup-2560x5760.svg) | Structural SVG twin (same DualUp viewBox); PNG carries pixel detail |

Project twin: `media/ozo-0.4-cockpit/grounded-stack-dualup-2560x5760.{png,svg}` (+ top/bottom panel PNGs). Concept overview remains `concept-06-grounded-stack.*` (compact 1440×1680 study).

---

## Component structure

Proposed React shape (names illustrative; implement later on this branch):

```
demo-shell/
  hosts/
    synth-panel.tsx          ← today’s solo host; thin wrapper or deprecate into CockpitHost
    cockpit/
      CockpitHost.tsx        ← binds selectedTrack → engine; owns values state + re-bind
      CockpitChrome.tsx      ← title, preset, insert, volume, MIDI status
      PlaySurface.tsx        ← MidiSurface | DrumPadInjectors (existing)
      KnobRack.tsx           ← ParamSpec groups → knobs/selects + Learn (lifted from synth-panel)
      PatchBay.tsx           ← mounts iff engine.routing; Moog jack UI
      format-value.ts        ← shared formatValue(spec, v)
  mocks/
    mock-synth.ts            ← MockSynthEngine + telemetry
    fixtures.ts              ← mock:routable ParamSpec + SynthRouting
  registry.ts                ← createSynth branch for mock:* (implement PR)
```

Data flow:

1. `CockpitHost({ engine, engineId, trackId })` — same props spirit as `SynthPanel`.
2. `KnobRack` is pure: `(params, values, onChange, learn…)`.
3. Session panel passes `session.sources.find(selected)?.engine` instead of mounting a second param UI.
4. Mock path: Session `createLiveSession` / track factory calls `createSynth` — no Cockpit special case.

### Mapping from today’s `synth-panel.tsx`

| Today | 0.4 |
|---|---|
| Header + status + volume + MIDI | `CockpitChrome` |
| PerfOverlay | stay optional demo overlay |
| Insert select + InsertParams | chrome + insert strip (unchanged behaviour) |
| MidiSurface / DrumPadInjectors | `PlaySurface` |
| PresetsPanel / preset `<select>` | chrome |
| `knob-rack` fieldsets | `KnobRack` |
| _(none)_ | `PatchBay` when `routing` |
| Inline `formatValue` / groups Map | shared helpers |

MIDI pipe, CC learn, effect insert graph, scenes — **keep as-is**; cockpit redesign is chrome + binding, not pipe rewrite.

---

## ParamSpec contract (unchanged)

From `engines/synths/engine/types.ts` — cockpit consumes only:

- `id`, `label`, `group`, `min`/`max`/`step`/`default`
- `unit?`, `curve?` (`linear` \| `log`), `options?` (choice as index)

Helpers already used: `fit`, `fromUnit`, `toUnit`, `defaults`. Log knobs should move to unit-space sliders in implement PR (today’s panel uses raw min/max on `<input type="range">` — noted polish, not DSP).

---

## Implementation sequence (later; not this doc PR)

1. Extract `KnobRack` + `formatValue` from `synth-panel.tsx` without behaviour change.
2. `CockpitHost` wraps extract; wire Session `selectedTrack`.
3. Add `mocks/` + `createSynth('mock:…')`; shell toggle.
4. Optional `routing` type + `PatchBay` + `mock:routable` fixture.
5. Instrument / file browser tabs aligned with arrangement selection.
6. Version bump **0.4.0** when the surface is demoable (per `BRANCHING.md`).

---

## Boundaries

- **No DSP / worklet / engine math edits** in the 0.4 UI design or mock PRs.
- Product `ozo` / Starfield / live ports untouched.
- ChipPanel / EffectPanel / fm-vocal stub stay separate hosts until explicitly folded.
- Viviv merges to main; agents push the design branch only.

## Related

- Index: [`README.md`](README.md)
- Mockups: [`mockups/0.4-cockpit/`](mockups/0.4-cockpit/) (wireframes + dual-monitor concepts 01–06 + DualUp dense Grounded Stack [`grounded-stack-dualup-2560x5760`](mockups/0.4-cockpit/grounded-stack-dualup-2560x5760.png)) · Project `media/ozo-0.4-cockpit/`
- Session skeleton: [`../demo-shell/session/README.md`](../demo-shell/session/README.md)
- Instruments hosting: [`instruments.md`](instruments.md)
- Registry: [`../demo-shell/registry.ts`](../demo-shell/registry.ts)
- Synth panel today: [`../demo-shell/hosts/synth-panel.tsx`](../demo-shell/hosts/synth-panel.tsx)
)