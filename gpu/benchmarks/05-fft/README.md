# 5 · Fast Fourier Transform

Radix-2 Cooley–Tukey FFT on a `2^20` (1,048,576) point complex signal.

## Algorithm

1. Bit-reversal permutation of interleaved `(real, imag)` pairs.
2. `log₂(N)` butterfly stages.

- **CPU** — iterative stages in JavaScript.
- **GPU** — WGSL kernels for bit-reversal and one butterfly stage per dispatch (ping-pong buffers).

## How to run

Scoreboard → *Fast Fourier Transform* → **Run**.  
(CPU at 1M points can take several seconds — that is expected.)

## Reading the numbers

| Metric | Meaning |
|--------|---------|
| Time | Full forward transform |
| Throughput | Butterfly operations per second ≈ `(N/2)·log₂(N) / seconds` |
| Speedup | CPU ÷ GPU |
| Parseval Δ | Relative difference of Σ|X|² power checksums |

FFT is the backbone of audio, OFDM, and many scientific pipelines — a natural GPGPU stress test.
