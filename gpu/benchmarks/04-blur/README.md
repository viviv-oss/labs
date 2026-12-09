# 4 · Image convolution / blur filter

Separable box blur on a synthetic `1024×1024` float image, radius 8.

## Algorithm

Two passes (horizontal, then vertical). Each output pixel averages `2·radius+1` neighbors along one axis.

- **CPU** — nested loops with edge clamping.
- **GPU** — 16×16 thread tiles; `axis` uniform selects horizontal vs vertical pass.

## How to run

Scoreboard → *Image Convolution* → **Run**.

## Reading the numbers

| Metric | Meaning |
|--------|---------|
| Time | Both separable passes |
| Throughput | Pixels processed per second |
| Speedup | CPU ÷ GPU |
| Checksum Δ | Sparse sample checksum between CPU and GPU outputs |

Image filters are a good stand-in for stencil / convolution workloads in vision and scientific codes.
