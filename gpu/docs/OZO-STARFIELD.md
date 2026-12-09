# ozo / starfield → gpu-lab map

Survey of where compute lives today, what is already on the GPU, and which
gpu-lab benches stress the same shapes. Informed by full-tree passes over
[ozo](https://github.com/viviv-io/ozo) and [starfield](https://github.com/viviv-io/starfield).

## What already runs on the GPU

| Workload | Where | Path today |
|---|---|---|
| Holo foil / feedback / smear | `ozo/modules/holo` | WebGL2 fragment shaders (iris feedback ping-pong) |
| Dichroic shard **draw** | `ozo/modules/holo` | WebGL2 instanced draw; **simulation** is still WASM/JS |
| Starfield sky / gravity field | `starfield/.../sky/starGl.ts`, Metal `Shaders.metal`, `ozo/modules/sky-classic` | Fullscreen fragment (WebGL2 + Metal stitchable) |
| Folof looks / blur / sacred | `ozo/modules/folof` | WebGL2 multipass fragments |
| Folof chrome **voxel** draw | `ozo/modules/folof/voxel.ts` | WebGL2 per-pixel DDA (already GPU) |
| Timeline nebula / points draw | `starfield/.../timeline/gl.ts` | WebGL1 point/line programs |
| Holo foil cards / QR | maia-ui | CSS / canvas effects, not compute |

There is **no WebGPU / WGSL / Metal compute** in ozo or starfield today.

## CPU (or WASM) hotspots

| Rank | Workload | Where | Shape | gpu-lab bench |
|---|---|---|---|---|
| 1 | Holo shard simulation | `ozo/modules/holo/shards.ts` (+ WASM) | O(N) spring flock, ~500–1800 (stress 4k) | **Holo Shard Flock** |
| 2 | dilid smear (paulstretch) | `ozo/modules/fx/effects/stretch.ts` | Large live FFT round-trips + OLA | classic **FFT** + next: spectral smear |
| 3 | beleb linear-phase EQ | `ozo/modules/eq/{linear,fft}.ts` | Overlap-save 8192 FFT, 4096-tap FIR | **Overlap-save FIR** (bench 12) |
| 4 | Folof voxel march | `ozo/modules/folof/voxel.ts` | Per-pixel DDA 24/40/64 steps | **Voxel DDA** (bench 11) |
| 5 | Audio band + onset | `ozo/modules/audio` `read()` | Spectrum reduce → bands/flux | **Audio Bands + Onset** |
| 6 | Timeline point packing | starfield `timeline/Space.tsx` | CPU project+pack every frame | **Timeline Point Pack** |
| 7 | Library waveform peaks | `ozo/modules/library` `peaks()` | Min/max buckets over PCM | **Waveform Peak Buckets** |
| 8 | Feedback flow field | Holo/iris feedback maths | Noise-displaced gather | **Feedback Flow Warp** |
| 9 | WSOLA NCC align | dilid `StretchReader` | Dot-product search per grain | not yet |
| 10 | Granular / sinc resample | `modules/synths/{granular,wasm-dsp}` | Gather + FIR | not yet |

## Explicit non-goals (for now)

- **Sky gravity sim** (`sky-classic/gravity.ts`): max 4 bodies — stay on CPU; the expensive part is the **fullscreen fragment**, already GPU.
- **Approve inbox / Sites**: DOM only.
- **meld.py smear/meld**: project plugin / Python Staging, not the browser path.
- **Tiled matmul / large GEMM**: no production hotspot in ozo (beleb’s spectral matrix is 2×2).
- **True all-pairs n-body**: product gravity is N≤4; Holo shards are O(N) springs, not O(N²).
- **Native Metal compute**: shell uses stitchable `colorEffect` fragments only.

## Reading your scoreboard against the screenshot gap

Classic run: **Array Summation 0.76×**, matmul/FFT/n-body/blur big wins.

1. **Bandwidth / light-ALU** (reduction, waveform peaks, tiny per-frame audio bands) often lose after transfer/dispatch — same class as library peaks.
2. **Arithmetic-heavy parallel** (FFT, tiled matmul, shard flock, feedback warp, voxel DDA, overlap-save) is where WebGPU earns keep — maps to Holo sim / dilid / beleb / folof.
3. **Already-fragment-shaded** work (Holo feedback, sky gravity field, folof draws) should stay on the render path; compute twins are for portability / A-B, not forced rewrites.
4. Lab **tiled matmul** and **true n-body** are useful stress tests but **do not mirror** current product kernels; prefer shard flock over n-body when ranking product ports.

## Suggested product order

1. **Holo shard sim → compute** if HUD `simMs` stays hot at ~1800 shards.
2. **dilid / beleb FFT paths** — largest live DSP; classic FFT bench is the smoke test, overlap-save FIR is the closer proxy.
3. Folof voxel / Holo feedback — already GPU fragments; only revisit if moving off WebGL.
4. Waveform peaks / analyser bands — stay CPU for interactive; GPU only for huge offline batches.
5. Timeline pack — only if point counts outgrow main-thread rebuilds.
