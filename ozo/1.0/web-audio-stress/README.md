# web-audio-stress (labs / Atlas)

Isolated stress page for **frozen** product ozo Web Audio mixer + MIDI hub patterns.

- **Does not modify** `~/viviv/ozo` (stubs under `stubs/`).
- Lives beside — not inside — `harness/` and `architecture/` so those tracks stay untouched.
- Analogous loads to the Rust harness: 100×100, 500×500, 1000×1000 MIDI×audio channels, ~1000 evt/s, 3s.

## Run (Brave on Atlas)

```bash
cd ~/viviv/labs/ozo/1.0/web-audio-stress
npm install
npm run stress:all
```

Manual UI: `npm run serve` then open `http://127.0.0.1:47821/`.

## What it measures

| Signal | Source |
|---|---|
| Wall / MIDI latency | `performance.now` enqueue→drain |
| AudioContext latency | `baseLatency` / `outputLatency` when exposed |
| Process / callback timing | AudioWorklet probe + ScriptProcessor drain cost |
| Dropout heuristic | inter-callback period &gt; 2× expected quantum |
| CPU % | `ps` %cpu of Brave pid tree during the run |

## Limits

JS Web Audio on Chromium ≠ Rust/cpal offline harness. Numbers are side-by-side context, not apples-to-apples. See Project doc `docs/ozo-1.0-frozen-vs-harness-stress.md`.
