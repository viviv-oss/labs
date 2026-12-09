# 1 · Large array summation (parallel reduction)

Sum 16,777,216 (`2^24`) floating-point values.

## Algorithm

- **CPU** — single loop accumulating into a scalar.
- **GPU** — workgroup reduction (256 threads) writing one partial sum per group, then repeated passes until one value remains.

## How to run

Open the [scoreboard](../../index.html), click **Run** on *Array Summation*, or **Run all**.

## Reading the numbers

| Metric | Meaning |
|--------|---------|
| Time | End-to-end wall clock for the full sum |
| Throughput | Approximate additions per second (`N / seconds`) |
| Speedup | CPU time ÷ GPU time |
| Checksum Δ | Relative difference between CPU and GPU totals |

Reduction is memory-bandwidth bound; large speedups appear when the GPU’s memory subsystem dominates.
