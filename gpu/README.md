# labs / gpu

Part of the top-level [`labs`](../) repo (architecture labs + plans). Formerly the standalone **gpu-lab** scoreboard.

A minimal sandbox for exploring **GPGPU compute** in the browser. Benchmarks implement the same algorithm on **CPU (JavaScript)** and **GPU (WebGPU + WGSL)**, then print side-by-side timing, throughput, and speedup on a Geekbench-style scoreboard.

Three suites:

- **Classic** — textbook kernels (reduction, matmul, N-body, blur, FFT)
- **ozo / starfield** — Holo shards, audio bands, waveform peaks, feedback warp, timeline, voxel, FIR
- **audio / bus** — multi-send mix, multitap, true-peak, LUFS, FX wet/dry (routing-shaped DSP)

See [`docs/OZO-STARFIELD.md`](docs/OZO-STARFIELD.md) and [`docs/AUDIO-BUS.md`](docs/AUDIO-BUS.md).

## Quick start

```bash
# from labs root
npm run gpu

# or from this folder
npm start
```

Open **http://127.0.0.1:8765**, then **Run ozo / starfield** or **Run all**.

### Requirements

- Chrome/Edge 113+, or Safari 17+ (WebGPU enabled)
- Served from `localhost` or HTTPS
- A GPU visible to the browser (integrated is fine)

## Classic suite

| # | Benchmark | What it measures | Default size |
|---|-----------|------------------|--------------|
| 1 | [Array summation](benchmarks/01-reduction/) | Parallel reduction | 16M floats |
| 2 | [Matrix multiply](benchmarks/02-matmul/) | Naive CPU vs tiled GPU GEMM | 512×512 |
| 3 | [N-body gravity](benchmarks/03-nbody/) | All-pairs force integration | 4,096 bodies |
| 4 | [Image convolution](benchmarks/04-blur/) | Separable box blur | 1024×1024, r=8 |
| 5 | [FFT](benchmarks/05-fft/) | Radix-2 complex transform | 1,048,576 points |

## ozo / starfield suite

| # | Benchmark | Product source | Default size |
|---|-----------|----------------|--------------|
| 6 | [Holo shard flock](benchmarks/06-shards/) | `ozo/modules/holo` WASM/JS sim | 4,096 × 60 steps |
| 7 | [Audio bands + onset](benchmarks/07-audio-bands/) | `ozo/modules/audio` `read()` | 8,192 × 1,024 bins |
| 8 | [Waveform peaks](benchmarks/08-waveform-peaks/) | `ozo/modules/library` `peaks()` | 16M → 2,048 buckets |
| 9 | [Feedback flow warp](benchmarks/09-feedback-warp/) | Holo/iris feedback gather | 1024×1024 |
| 10 | [Timeline point pack](benchmarks/10-point-cloud/) | starfield timeline Space | 262,144 points |
| 11 | [Voxel DDA march](benchmarks/11-voxel-dda/) | `ozo/modules/folof/voxel.ts` | 1024×1024 × 40 |
| 12 | [Overlap-save FIR](benchmarks/12-overlap-fir/) | `ozo/modules/eq` beleb FIR stage | 1M × 256 taps |

## audio / bus suite

| # | Benchmark | Product source | Default size |
|---|-----------|----------------|--------------|
| 13 | [Bus multi-send mix](benchmarks/13-bus-mix/) | `modules/bus` N→1 sum | 64 ch × 262k |
| 14 | [Multitap delay sum](benchmarks/14-multitap/) | `fx/effects/multitap.ts` | 16 taps × 262k |
| 15 | [True-peak FIR](benchmarks/15-true-peak/) | balab TruePeak | 4×16 taps × 192k |
| 16 | [LUFS block meter](benchmarks/16-lufs/) | bus/balab meters | 4096 × 4096 |
| 17 | [FX wet/dry chain](benchmarks/17-fx-wetdry/) | `fx/rack.ts` inserts | 8 slots × 1M |

## What the numbers mean

- **CPU time** — wall-clock for the JavaScript implementation (same math as the shader).
- **GPU time** — wall-clock including command encoding, `queue.submit`, and `onSubmittedWorkDone`.
- **Throughput** — derived work rate for that kernel.
- **Speedup** — `CPU time ÷ GPU time`.

If **reduction** or **waveform peaks** lose on GPU, that is informative: those jobs are often bandwidth-bound once transfer/dispatch cost is counted. Heavy arithmetic (FFT, tiled matmul, shard flock, warp) is where WebGPU usually wins.

## Repo layout

```
gpu-lab/
├── index.html
├── docs/OZO-STARFIELD.md   # product → bench map
├── css/scoreboard.css
├── js/…                    # harness + runners
├── shaders/                # WGSL
└── benchmarks/             # per-example READMEs
```

## Dependencies

None at runtime. `npm start` uses Node’s built-in HTTP server (Node 18+).
