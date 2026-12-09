# Stack — Rust core · Tauri 2 · Web Audio / WASM · cpal

Status: **accepted direction** · one engine design, two runtimes.  
Index: [`../ozo-1.0-architecture.md`](../ozo-1.0-architecture.md)

## Answer first

| Surface | Runtime |
|---|---|
| **Desktop** | Rust audio/MIDI core hosted by **Tauri 2**; native I/O via **cpal** |
| **Web** | Same graph/MIDI semantics on **Web Audio + WASM** (AudioWorklet where the quantum lives) |

Do not assume one shared `AudioContext` across OS process and browser — treat each surface as its own graph instance or an explicit bridge.

---

## Desktop (Tauri 2 + Rust + cpal)

```
UI (webview) ── commands / events ──► Rust core
                                        │
                              MIDI ring + graph + instruments
                                        │
                              cpal input / output callbacks
```

| Concern | Rule |
|---|---|
| Core | Graph, MIDI pipe, instruments, metrics in Rust (labs harness is the proving ground) |
| Shell | Tauri 2 — planned cross-desktop path (product already lists Tauri CLI; Mac also has WKWebView shell history) |
| Output / input | **cpal** against CoreAudio (and peers); request device-native format |
| Bit depth | Prefer the device’s **native sample format / bit depth**; convert at the edge only when required. Do not silently downsample bit depth “for convenience.” |
| MIDI | CoreMIDI / OS MIDI as ingress into the same timestamped pipe |
| Sync to visuals | Shared memory / atomics twin of the web SAB layout ([`sync-visual.md`](sync-visual.md)) |

### cpal I/O policy

- Open streams at the device’s native rate/channels when possible; Fixed buffer/rate are best-effort.
- Harness today requires F32 output for the stress path and falls back to `--offline` when unavailable — that is a **test harness** constraint, not the product I/O policy. Architecture target: accept native integer/float formats at the device edge and normalize inside the engine as needed.
- Input (live-in) uses the same rule: native bit depth in; engine-internal processing format is an explicit choice documented at the graduate gate.

---

## Web (Web Audio + WASM)

| Concern | Rule |
|---|---|
| Graph realisation | Web Audio nodes + AudioWorklet / WASM DSP twins of the Rust core |
| MIDI | Web MIDI API → same pipe event kinds |
| Package / UI | Bun + Vite + React (product stack constraint; labs web experiments may stay lighter) |
| Devices | `setSinkId` / browser device ids — not portable to desktop strings |
| SAB sync | Requires cross-origin isolation for `SharedArrayBuffer` |
| Cue / monitor | Parallel sinks via elements / worklet outs mapped to cue roles |

WASM is the portability layer for DSP that must match desktop measurements within tolerance. GPU stays off the live audio quantum (labs `docs/ARCHITECTURE.md`).

---

## Platform forks (never pretend they are one)

| Concern | Web | Desktop |
|---|---|---|
| Output devices | Browser sink ids | CoreAudio / OS enumeration |
| MIDI backends | Web MIDI | CoreMIDI / OS MIDI; USB / Push ownership may stay native |
| DSP threads | AudioWorklet quantum | Native callback thread via cpal |
| File / sandbox | Origin + server config | Tauri FS scopes / Keychain |
| Shared context | One tab’s `globalThis` | Multiple webviews must not accidentally share one graph |
| Stream encode | Often outside the studio bus (Nova / ffmpeg air path) | Same — encoder may stay out of app |

---

## Labs proving ground

| Layer | Path |
|---|---|
| Headless Rust + cpal harness | `~/viviv/labs/ozo/1.0/harness/` |
| DSP / worklet experiments | `~/viviv/labs/dsp/` |
| GPU scoreboards (offline / visual) | `~/viviv/labs/gpu/` |

Graduate only after the full core audio + MIDI pipeline passes — see [`performance.md`](performance.md) and [`boundaries.md`](boundaries.md).

---

## Related

- Product stack notes: Project `docs/ozo-1.0-routing-compare.md` §B  
- Labs architecture layers: `~/viviv/labs/docs/ARCHITECTURE.md`
