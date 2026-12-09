# 3 · N-body gravitational simulation

One all-pairs integration step for 4,096 bodies in 3D.

## Algorithm

Each body feels Newtonian gravity from every other body (softened `1/r²`), then velocity and position update with a fixed `dt`.

- **CPU** — double loop over pairs.
- **GPU** — one thread per body; inner loop over all others in the WGSL shader.

Work is `O(N²)` force evaluations — a classic GPGPU demo.

## How to run

Scoreboard → *N-Body Gravity* → **Run**.

## Reading the numbers

| Metric | Meaning |
|--------|---------|
| Time | One integration step |
| Throughput | Force-pair evaluations per second |
| Speedup | CPU ÷ GPU |
| Δ | Relative difference of a simple position/velocity proxy checksum |

This benchmark stresses ALU + memory gather patterns more than pure bandwidth.
