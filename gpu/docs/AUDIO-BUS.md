# Audio / bus suite — what maps to WebGPU

Built from ozo’s routing core (`modules/bus`), kerek FX (`modules/fx`), balab master
(`modules/master`), and the bus DSP survey. Ties to your interest in **scripts that alter
Web Audio**, **busses**, **multi-tap lines**, and **meters**.

## GPU-worthy (this suite)

| Bench | Product twin | Idea |
|---|---|---|
| **Bus Multi-Send Mix** | N channels/sends → one bus | Sample-domain sum with gains. Graph attach stays Web Audio. |
| **Multitap Delay Sum** | `fx/effects/multitap.ts` | Many fractional taps → L/R — closest to “many taps on one bus line”. |
| **True-Peak FIR** | `balab` TruePeak | 4× oversampled sinc peak — limiter / master family. |
| **LUFS Block Meter** | `bus/meters.ts`, balab MeterDsp | Block mean-square → LUFS after K-weight approx. |
| **FX Rack Wet/Dry** | `fx/rack.ts` insert chain | Scripts/FX that alter audio: process + wet/dry per slot. |

Also relevant from earlier suites: classic **FFT**, **Overlap-save FIR**, **Audio Bands**.

## Not GPU-worthy (stay on Web Audio / main thread)

| Workload | Why |
|---|---|
| Bus graph rewiring / send attach / crossfade | Builds Gain/Delay nodes; native summing |
| Latency compensate | Tiny topo walk |
| Mute/solo / pan / fader laws | Scalars |
| Tap registry (`taps.ts`) | MediaStream bookkeeping |
| MIDI hub / channel filter / transpose | Short message fan-out |
| Keys voice allocate | Spawns Oscillator/Gain nodes |
| Level follower (rAF UI) | Smooths already-computed meters |

## How to read results

- Big wins on **multitap / true-peak / FX wet-dry** → offline or batch DSP and experimental worklet→compute ports are interesting.
- Modest wins on **bus mix / LUFS** → still useful for many-channel offline analysis; live meters are cheap enough on CPU.
- **MIDI channels** will not show up as a GPU speedup — keep them event-driven.

## Parcels

Optimization Parcels under `~/singularity/viviv/personal/parcels` are Mac-local. Paste slugs/bodies to retarget this suite further.
