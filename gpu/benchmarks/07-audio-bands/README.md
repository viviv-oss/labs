# 7 · Audio bands + onset (ozo)

Models `ozo/modules/audio` `read()`: band averages, spectral flux, brightness over many frames.

Per-frame work is tiny; the bench batches **8192 × 1024** bins so parallel headroom shows up.
