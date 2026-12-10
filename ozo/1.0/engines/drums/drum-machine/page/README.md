# tumut page (`/tumut`)

tumut is ozo's synthesized drum machine (engine id `drums`, code in `modules/synths/drums`). This module is its own page,
built the way pipip's is: native look, maia-ui controls, a route in the shared studio too (`SHARED_PATHS`).

Four views over **one drum model** (`store.ts`: the engine's kit, patterns, chain and tempo, plus the chosen voice and the
cursor), switched in maia-ui's `ContextRail`. the owner picked all four in the design pass `ui-drums` (7 Dec 2026), default Lane Bench.

| View | What it is for |
| --- | --- |
| Lane Bench | Every voice is a lane of steps and its sound. Tail sparkline per lane (decay, tone, drive, tune), the chosen voice's knobs and chance and ratchet rows below. |
| Stage | The kit on a stereo stage. Drag a voice: across is pan, toward you is level; Shift drag tune, Alt drag drive, drag the edge for decay. |
| Hit Anatomy | One voice as its real hit, rendered offline from the voice core (`hitShape.ts`, nothing is played). Eight handles, each a slider with a name and value. |
| Pattern Text | A tracker (16 steps by 13 voices, level, chance, ratchet per cell), the swing and weight ruler, and the pattern as text with Apply. |

## Playing

Pads (click: velocity follows where on the pad; Enter or Space), Play keys (Z to M drums, A to H metals; Escape gives the keys
back to the grid), and MIDI on the General MIDI drum map. Follow makes a played voice the chosen one. Record writes played
hits at the nearest sixteenth while the transport runs, or at the cursor (then moves down) in Pattern Text when stopped.
**Nothing makes a sound until a pad, a key or Play is pressed.**

## Pattern text

```
kick    X......x..x.....
kick?   ----6---------      chance: - always, 1 to 9 = 10 to 90 %
kick*   ------2-------      ratchet: - one hit, 2 to 4
```

`.` off, `g` ghost, `o` soft, `x` hit, `X` accent. Lines starting with `#` are notes. `patternToText` and `textToPattern`
in `model.ts` are the round trip (tested on every kit pattern); a bad line is named, and nothing changes.

## Files

`model.ts` (levels, text, weights; pure) · `store.ts` (the shared model) · `hitShape.ts` (offline hit) · `parts.tsx` (transport, pads,
step rows) · `visuals.tsx` (tail, stage, anatomy, ruler) · `views.tsx` · `TumutPage.tsx` · `tumut.test.ts`.
The engine stays portable: the page owns a `DrumMachine`; the bare demo is still `modules/synths/drums/demo.html`.

## Not in maia-ui yet (candidates, noted in the design pass)

A five-state step pad (StepPads announces on or off only; the page adds a live line that says the step in words and prints
the glyphs), a multi-point stage field, and a velocity pad grid. They live in `visuals.tsx` and `parts.tsx` until promoted.
Not built: dragging a lane head for level (use the knob), saving kits.
