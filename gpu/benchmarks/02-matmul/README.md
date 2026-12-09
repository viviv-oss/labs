# 2 · Matrix multiplication (naive vs tiled)

Compute `C = A × B` for square `512×512` float matrices.

## Algorithm

- **CPU** — ikj-order triple loop (cache-friendlier naive form).
- **GPU naive** — one thread per output element; reads A/B from global memory each `k`.
- **GPU tiled** — 16×16 workgroup tiles staged in `var<workgroup>` shared memory (reported as the GPU score). The row note also shows naive GPU time for comparison.

## How to run

Use the scoreboard **Run** button on *Matrix Multiply*.

## Reading the numbers

| Metric | Meaning |
|--------|---------|
| Time | One full GEMM |
| Throughput | `2 N³` FLOP / seconds |
| Speedup | CPU ÷ tiled GPU |
| Row note | Tiled vs naive GPU milliseconds + checksum delta |

Tiling cuts global-memory traffic; on many GPUs the tiled kernel is clearly faster than naive.
