# Architecture: labs → live stream bus

**End goal:** live audio in → full mixing & mastering bus → stream + local monitor.

## Three layers in this repo

| Folder | Job | Time scale |
|---|---|---|
| `gpu/` | Score kernels (CPU vs WebGPU). What is *worth* accelerating. | Offline / batch |
| `dsp/` | Design graph + worklet DSP + IO. Prove click-free routing, taps, meters, inserts. | Real-time + headless tests |
| `plans/` | Roadmaps and decisions. Where Parcels-style notes can land. | Human |

Product repos (**ozo**, **starfield**) stay clean: they consume proven APIs, they are not the experiment bench.

## Real-time constraint

The live mix runs on the **audio render thread** (AudioWorklet / WASM):

- Hard deadlines (~2.7–10 ms blocks at 48 kHz)
- No waiting on GPU submit/readback for the monitor path
- Graph changes crossfade on the main thread; never hard-cut automation

**WebGPU** (from `gpu/` findings) belongs in:

1. Offline bounce / stem render / long-take LUFS & true-peak  
2. Visuals (Holo, folof, meters displays)  
3. Batch FX experiments — winners port to WASM worklets for live  

## Target signal path

```
LiveIn / File / Engine
        │
        ▼
   channel input
        │
   [insert chain]          ← wet/dry slots (kerek-shaped)
        │
   mute/solo → pre sends ─► aux (reverb, multitap…)
        │
      fader / pan
        │
   post sends ────────────► groups / master
        │
      taps (pre|post) ─────► capture / stream encode / sidechain
        │
      master: trim → glue → true-peak lim → meters
        │
   monitor device          stream destination (MediaStream / WHIP / …)
```

Stream is a **tap on the master**, not a second mixer.

## Efficiency loop

1. Measure in `gpu/` (bus mix, multitap, true-peak, LUFS, FIR, FX wet/dry, …)  
2. Implement live twins in `dsp/` as pure DSP + worklet  
3. Promote into ozo only after click tests + load budget + clear API  
4. Record decisions in `plans/`  

## MIDI

Event-driven (filter, channel, transpose, voice allocate). Voices feed bus channels; the bus does sample maths. Not a GPU problem.

## Milestones

See [`plans/live-stream-bus.md`](../plans/live-stream-bus.md).
