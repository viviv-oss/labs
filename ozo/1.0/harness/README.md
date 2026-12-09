# ozo-harness — Ozo 1.0 headless audio/MIDI harness

Greenfield **labs-only** terminal harness for the Ozo 1.0 core pipe. Product `ozo` stays frozen.

Validates:

- Track types: `source` · `bus` (+ `lock`) · `return` · `master`
- MIDI as a **timestamped live event pipe** (lock-free ring), not a file model
- Insertable FX trait-objects on buses (gain / passthrough / wet-dry stubs)
- Audio callbacks in **Rust + cpal** (offline synthetic clock fallback)
- Stress load: N MIDI channels × M audio channels per instrument
- Metrics: callback jitter, dropouts, CPU per voice, MIDI event latency

## Build

```bash
cd ozo/1.0/harness
cargo build --release
```

## Run

Short offline stress (safe on CI / no audio device):

```bash
cargo run --release -- \
  --stress --offline \
  --midi-channels 100 --audio-channels 100 --instruments 1 \
  --sample-rate 48000 --buffer-size 256 \
  --duration 3 --midi-rate 1000
```

With a real output device (cpal):

```bash
cargo run --release -- --stress --duration 5
```

Config file (CLI overrides file):

```bash
cargo run --release -- --config harness.example.toml --stress --offline --duration 2
```

Dry-run (print graph, no audio):

```bash
cargo run --release -- --stress --dry-run
```

### Tama + wavetable (product DSP MVP)

Tama = product tumut/drums (+ breaks). Wavetable = product tabat. MIDI via the lock-free ring onto `source` tracks.

```bash
# Offline stress: 1 Tama + N wavetable instances
cargo run --release -- \
  --stress --offline --tama --wavetable 20 \
  --duration 3 --sample-rate 48000 --buffer-size 256 --midi-rate 1000

cargo run --release -- \
  --stress --offline --tama --wavetable 30 \
  --duration 3 --sample-rate 48000 --buffer-size 256 --midi-rate 1000
```

### Live watch dashboard (`--dashboard` / `--watch`)

Exact command for Atlas (viviv):

```bash
cd ~/viviv/labs/ozo/1.0/harness
cargo run --release -- \
  --stress --offline --tama --wavetable 20 \
  --duration 30 --dashboard
```

(`--watch` is an alias for `--dashboard`.) Quit with `q`, Esc, or Ctrl-C.

## Metrics printed

- callback mean / max (µs)
- jitter mean / max (µs) + dropout count (period > 2× buffer)
- CPU % attributed to callbacks, and CPU / voice
- MIDI consumed / dropped, latency mean / min / max (µs)

See [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md) for taxonomy and perf gates.
