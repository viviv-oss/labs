# tumut, the drum machine (code name drums)

Every sound is synthesized: no samples anywhere. Thirteen voices, a step sequencer, and eight original kits.
Demo: with `bun run dev` in ozo, http://127.0.0.1:5847/modules/synths/drums/demo.html.

## Files

| File | What |
|---|---|
| `processor.js` | The AudioWorklet and its `DrumCore` (plain JS, no imports; the tests run it directly). All voice DSP, slots, choke, mix. |
| `params.ts` | The schema: tune, decay, tone, level, pan, drive on every voice; kick punch and click; snare snap; mix drive and crush. |
| `sequencer.ts` | Pure: pattern text, steps (velocity, accent, chance, ratchet), swing, chains, `hitsAt(step, time)`. |
| `kits.ts` | The eight kits: voice values, patterns A and B, chain, tempo, swing. |
| `gm.ts` | GM drum notes and computer keys to voices. |
| `engine.ts` | `DrumMachine`: the `SynthEngine` contract plus `trigger`, `clock`, the transport and pattern editing. |
| `DrumsDemo.tsx`, `demo.*`, `drums.css` | The bare demo page (maia-ui controls only, including `StepPads`). |
| `drums.test.ts` | The core, sequencer and kit tests. `bun test modules/synths/drums`. |
| `breaks.ts` | The break builder, pure: the break bank, styles, slices (source, reverse, pitch, stutter, gain, mute), re-chop, randomise within style, offline render through DrumCore, grit, MIDI hits, slice points. |
| `breakWorker.ts`, `breakPlayer.ts` | The source render off the main thread; a looping player whose edits take over at the loop boundary. |
| `BreakBuilder.tsx`, `breaks.html`, `breaksPage.tsx` | The break builder page (maia-ui controls). |
| `handoff.ts` | Send to lupul: the rendered break and its slice points through IndexedDB; lupul's demo loads it with `?from=tumut`. |
| `patternMidi.ts` | A chain as a MIDI file. |
| `breaks.test.ts` | Break builder, models and MIDI export tests. |

## The voices

- **Kick:** a sine with a pitch sweep (Punch is its depth, Tone its speed), a little second harmonic for bright tones,
  a filtered-noise Click, settling into the sub tail; Decay is the tail.
- **Snare:** two tones with a small pitch drop, band-passed noise (Tone moves it), and Snap, a short high-passed burst.
- **Clap:** band-passed noise in four bursts about 8 to 11 ms apart, then a tail.
- **Rim:** a high sine and a low triangle with a tiny click.
- **Closed and open hats:** six band-limited squares at our own inharmonic ratios plus noise, band-passed and
  high-passed. A closed hat chokes the open hat over 5 ms.
- **Toms (low, mid, high):** sines with a pitch drop and a noise touch.
- **Cowbell:** two squares through a resonant band-pass, a fast drop then a tail.
- **Crash and ride:** their own metal banks; the ride adds a bell ping (more with Tone).
- **Texture:** a swell of filtered noise (sin² over the decay, so it starts and ends at zero) with crackle; Tone opens it.

Every voice: Tune (±24 semitones), Decay (time to -60 dB), Tone, Level, Pan, Drive (tanh with make-up).

## Clicks, peaks, DC

- Each voice owns three slots. A new hit fades that voice's earlier hits out over 3 ms, so retriggers and ratchets
  never click; `allOff()` fades everything over 5 ms. Hits get a 0.1 ms onset ramp. Decays end below -80 dB.
- The mix: kit drive, crush (bit depth and sample hold), an 8 Hz DC blocker, an output gain of 0.3 (about -10.5 dB,
  so a pattern sits at the other engines' loudness: single hits peak near 0.26), then a soft ceiling that is straight to
  0.8 and bends toward 0.98, so no sample reaches 1. The shared `Master` limiter follows.
- Stopping the transport lets tails ring out. The engine's own fades are in the core rather than on AudioParams, so
  `engine/adsr.ts`'s release isn't used here; the 5 ms choke and the 3 ms steal are tested per sample instead.

## The sequencer

Patterns are text, one character per 16th: `.` off, `g` ghost, `o` soft, `x` hit, `X` accent. Optional lanes per
voice: `prob` (`-` always, `1`..`9` = 10 to 90 %) and `ratchet` (`2`..`4` hits in the step). Swing 50 to 75 % delays
every second 16th. Accent lifts velocity by the Accent amount. Chains name patterns (A A A B).

Outside clock (Generate, Live link): call `engine.clock(n, time)` for absolute 16th step `n` starting at AudioContext
time `time`; it plays that step of the chain with swing, chance and ratchets. Or skip the sequencer:
`engine.trigger('snare', time, 0.9)`. `noteOn(note, vel)` plays the GM map; note-off does nothing.

## Kits

Dusty Boom-Bap (90), Tight Techno (130), Footwork 160, UKG 2-Step (132), Deep Halftime (140), Synth Breaks (170),
IDM Glitch (125), Chip Kit (150). The genre names describe a feel; the patterns are our own, not copied
from any machine or record. Model A's voices use the Roland TR-808's published circuit values (see Machine models).

## Machine models

`mix.model` picks the circuits every voice uses (`MODELS` in processor.js); each model has a kit. Names are ours;
the styles below are for these docs only, never the UI.

| Model | Style it recalls | What changes |
|---|---|---|
| 0 core | tumut's own | The original voices |
| A Boom | 808 (its circuit values) | Slow, shallow kick sweep on a long tuned sine; two-tone snare (238/476 Hz); six fixed squares (205 to 800 Hz) for hats and cymbal; 10 ms clap bursts; cowbell 540/800 |
| B Punch | 909 | Fast deep sweep into a tanh-rounded body, hard noise click; louder noise snare; denser, brighter additive banks for hats and ride |
| C Tin | 606 | High short kick (62 Hz), thin noisy snare, hats high-passed at about 9 kHz |
| D Byte | 707 / LinnDrum | Firm kick, tight snare, noisy bright hats, the whole kit through 8-bit mu-law at a 25 kHz hold |
| E Parlour | CR-78 | Almost no kick sweep, resonant snare, noise hats, a one-pole roll-off at 7.6 kHz |
| F Rush | Drum and bass | Deep 44 Hz sub kick, tight high snappy snare, crisp short hats, 12-bit grit at 32 kHz |

## Break builder

breaks.html. Eight two-bar breaks in the manner of funk and soul drum breaks (our own patterns, none transcribed),
rendered by a kit through DrumCore (one pass plus a tail folded back under the start, so it loops seamlessly), cut
into sixteen eighth-note slices. A slice plays any source slice, reversed or not, resampled by ±12 semitones,
stuttered 2 to 4 times (each repeat 8 % quieter), with gain or muted; 1.5 ms edges wherever the audio jumps, and an
unedited run plays bit for bit. Styles set the kit, tempo range and grit: hip-hop 85 to 98 (Boom), breaks 118 to 138
(Punch), jungle 160 to 170 and drum and bass 170 to 176 (Rush). Re-chop and Randomise are seeded, so a seed always
gives the same break. Grit: sample-and-hold rate, bits, tanh saturation, vinyl (low-pass from 18 kHz to 4.2 kHz,
hiss, seeded crackle), DC blocker, soft ceiling. Export: 24-bit WAV, MIDI (four loops of GM notes), Send to lupul.

## CPU

A whole chain renders 43 to 256 times faster than real time in the tests (bun, one core): the busiest kit (Dusty
Boom-Bap, with the long dust swell) 43×. In a worklet that is roughly 2 % of one core.

## Who wrote what

- DSP core, schema, sequencer, engine, demo, tests and all kits' patterns and values, the six machine models, the break bank and break builder: Claude Code (Claude Opus 5.5). No local model was used for the models and breaks (time-critical slice).
- Local model: qwen3:8b (Ollama) was asked first to draft the kit patterns; the run returned nothing within its
  10-minute limit (the model was shared with other agents), so the patterns are Claude's. A second, smaller
  qwen3:8b request (a genre-feel review of the patterns) was still queued when this landed; nothing from it is in.
- Controls: maia-ui (`StepPads`, `Param`, `Select`, `Segmented`, `PillButton`, `Keycap`, `ScopeFrame`, `PlayButton`).

## Not checked

- Not heard by ear yet: checked by measurement and in the browser (plays, playhead, no console errors).
- Worklet CPU in the browser not measured (only in bun).
- MIDI in not tried with a real controller.
- The machine models and the break builder: not heard by ear; the break builder page's controls not yet seen on screen (maia-ui was mid-edit).
- Generate does not play tumut yet (its drums are samples).

## Its own page

`/tumut` (`modules/tumut`) is the full page: Lane Bench, Stage, Hit Anatomy and Pattern Text over one kit and pattern. This folder stays the engine and the bare demo.
