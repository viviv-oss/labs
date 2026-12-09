# Plan: live stream mix / master bus

Status: **draft** — optimization Parcels may land later; this plan tracks what we know from ozo + gpu scoreboards.

## Goal

One graph drives:

- low-latency **monitor**
- identical **stream** feed (post-master tap)
- meters that match offline LUFS within tolerance
- inserts you can A/B without clicks

## Evidence so far (gpu/)

| Kernel family | Live implication |
|---|---|
| Feedback warp / voxel / FFT / FIR | Big GPU wins → keep visuals on GPU; port *live* audio winners to WASM worklets |
| Multitap / true-peak / wet-dry / bus mix | Strong candidates for worklet DSP + offline GPU batch |
| Waveform peaks / plain reduction | Often bandwidth-bound — fine on CPU for interactive |
| MIDI / graph rewiring | Stay event/Web Audio — not compute kernels |

## Phases

### 0 — Skeleton *(this repo)*
- [x] Umbrella `labs` with `gpu/`, `dsp/`, `plans/`
- [x] `dsp/` runnable: tiny graph, meter worklet, live-in stub, stream tap stub

### 1 — Insert chain
- [ ] Wet/dry slots, bypass, latency report
- [ ] Click-free swap tests

### 2 — Aux / multitap returns
- [ ] Pre/post sends, feedback-safe rules
- [ ] Multitap return bus (scoreboard twin in `gpu/`)

### 3 — Master chain
- [ ] True-peak limiter + LUFS readouts
- [ ] Match `gpu/` cost models within tolerance

### 4 — Stream out
- [ ] MediaStream from master tap
- [ ] Local encode / WHIP experiment (optional)

### 5 — Graduate
- [ ] Package `dsp/bus` + worklets for ozo to consume
- [ ] Keep measuring regressions in `gpu/`

## Open questions (Parcels can answer)

- Target stream protocol (local ffmpeg vs WHIP vs something else)?
- Hard CPU budget % on the audio thread for “full” bus?
- Which inserts must be live vs offline-only?
- Does live-in mean mic only, or also system/BlackHole-style loopback?

## Non-goals

- Replacing ozo’s product bus in-place during experiments  
- Putting WebGPU on the audio render thread  
- Building the full station UI here  
