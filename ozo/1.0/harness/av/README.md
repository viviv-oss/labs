# ozo harness/av — WebGL + SignalMap stress

Labs-only AV stress path for Ozo 1.0. **Separate** from:

- Rust audio/MIDI harness (`../src`, `cargo run --release -- --stress …`)
- Web Audio stress (`../../web-audio-stress`)

Product `ozo` is read-only. This folder ports **minimal** WebGL kernels of the two heaviest folof looks plus a folof-style `SignalMap` (spectral-band → uniform) and MIDI-CC assign mapping.

## Looks under test

| Kernel | Product refs | Why GPU-heavy |
|---|---|---|
| `sacred-ray` | folof `sacred` / `sacred-kifs-glass` / `sacred-platonic-film` / `sacred-tesseract-chrome` | ≤72 raymarch steps × expensive SDF (KIFS 5 folds) + 4-tap normals |
| `voxel-dda` | folof `voxel` / `voxel-shell` / `voxel-ecto-bloom` | Per-pixel grid DDA up to 64 cells + box hit + Fresnel chrome |

## Run

```bash
cd ~/viviv/labs/ozo/1.0/harness/av
npm i
npm run stress:all          # loads 100 / 500 / 1000 × both looks
# or
node run.mjs --load 100 --look sacred-ray --duration 3
```

Uses Brave/Chrome via `puppeteer-core` (headless). Set `PUPPETEER_EXECUTABLE_PATH` if needed.

## Metrics

- Frame time (CPU-side draw call wall time) mean / p95 / max
- GPU elapsed ms when `EXT_disjoint_timer_query_webgl2` is available
- MIDI-CC apply skew vs `AudioContext.currentTime` (sample timeline)
- **Uniform drift** — stamp a known MIDI CC / spectral-band change at `AudioContext.currentTime`, record when the mapped shader uniform reflects it (min / max / mean in ms and samples @ 48 kHz)
- `%` of CC applies within one audio buffer (256/48000 ≈ 5.33 ms)

Results land in `results/*.json`.
