# 8 · Waveform peak buckets (ozo)

Models `ozo/modules/library` `peaks()`: min/max pairs over PCM buckets for waveform drawings.

Same job class as array reduction — often **bandwidth-bound**, so GPU can lose after transfer/dispatch overhead. Use it to explain classic reduction gaps.
