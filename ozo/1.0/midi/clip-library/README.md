# MIDI clip library (durable)

Path: `ozo/1.0/midi/clip-library/` (kebab; was `MIDI/`). Organized by **key** under `keys/`.

# MIDI clip library

Chords, basslines, melodies and arps for a set of progressions in the project's keys, ready to drag into Live (or onto a Push pad, or a hardware synth's MIDI track). Every file is 8 bars at 140 BPM: halftime feel, chords two bars each. Bass, chords and melody of one progression agree with each other, so any mix of its files plays together.

Built by `python3 Tools/theory/midilib.py` (the theory engine, Tools/theory; runs on script, no model). The same clips are in Templates/VT Chord Playground.als, one scene per progression, and in ozo's Keys page (Progressions), where a melody can be re-rolled.

## How to drag

1. In Live's browser, open the **music-sandbox** Place (or the Void Token Pack Place) and go to `midi/clip-library/`, then a progression folder. Click a file to hear it on the selected MIDI track (browser preview on).
2. Drag the file straight into Arrangement View, onto a MIDI track at the bar you want: it lands as an 8-bar clip at 140 BPM (it follows the set's tempo). Drag several parts of one progression onto separate tracks; they agree with each other.
3. To write a part into a clip you already drew instead, use the **VT Progressions** MIDI Generator (clip view, Generate tab): it makes the same notes, in any key, length or seed.

Live's browser index already holds all of these files (checked on a read-only copy of Live's index, 6 Dec 2026).

## The parts

- **chords block**: the chords held, voice-led (each chord moves as little as it can from the last); for a pad.
- **chords stabs**: the same voicings as short halftime hits; for a stab or keys sound.
- **bass halftime**: a long root, a push on the and of three, a lead-in to the next chord.
- **bass rolling**: a syncopated rolling line on root, fifth and octave.
- **melody sparse**: a few long notes: a motif repeated over the chords, landing home.
- **melody busy**: the busier answer: runs of eighths over the same chords.
- **arp**: sixteenth-note arpeggio of each chord, chord tones only.

File names: `<key> · <Roman numerals> · <mood> · <part>.mid`. Keys: `Bm harm` = B harmonic minor, `Bm mel` = B melodic minor, `F# phryg` = F# Phrygian, `E dor` = E Dorian, `C# lyd` = C# Lydian, `Bm` / `F#m` / `Em` / `Dm` = natural minor.

## The progressions

| # | Key | Chords | Mood | Use it for | What it feels like |
|---|---|---|---|---|---|
| 01 | B harmonic minor | Bm G Em F# (i bVI iv V) | dark | Drop | Home key. Bm sinks to G, drops to Em, then the raised F# major (with its A#) pulls hard back home. The classic halftime menace. |
| 02 | B harmonic minor | Bm Em F#7 Bm (i iv V7 i) | dark | Half time | Bm to Em to F#7 and back: short and exotic, the A# in the F#7 gives it the Eastern bite. Good under a slow, heavy drop. |
| 03 | B harmonic minor | Bm A#dim Bm G (i vii° i bVI) | tense | Build | Bm and A#dim trade places, then G opens it up. Uneasy and climbing: a build or a pre-drop. |
| 04 | B harmonic minor | Bm Bm Bm Bm (i i i i) | hypnotic | Half time | One chord, Bm, all the way. Nothing moves in the harmony, so the bass, the melody and the sound design carry it. A trip. |
| 05 | B minor | Bm7 Gmaj7 Dmaj7 A7 (i bVI bIII bVII) | emotional | Breakdown | Bm7, Gmaj7, Dmaj7, A7: the minor axis with sevenths. Big and bittersweet, the breakdown before the last drop. |
| 06 | B minor | Bm G A Bm (i bVI bVII i) | dark | Drop | Bm, G, A, Bm: dark but sure of itself. Plain enough to let a big bass sound take the lead. |
| 07 | F# phrygian | F#m G F#m G (i bII i bII) | hypnotic | Half time | F#m to G and back: the half step up is the whole sound of phrygian. Hypnotic, alien, made for psybass rolls. |
| 08 | F# phrygian | F#m G Em F#m (i bII bvii i) | dark | Drop | F#m, G, Em, F#m: the half step up, then down through Em. Menacing and strange. |
| 09 | F# phrygian | F#m G A G (i bII bIII bII) | hypnotic | Verse | F#m, G, A, G: climbs a step at a time and falls back. A hypnotic loop that never quite arrives. |
| 10 | F# minor | F#m7 E Dmaj7 E (i7 bVII bVImaj7 bVII) | emotional | Breakdown | F#m7, E, Dmaj7, E: warm and rolling, the liquid sound. Emotional without being sweet. |
| 11 | F# minor | F#m7 Bm7 E Amaj7 (i7 iv7 bVII bIIImaj7) | moody | Verse | F#m7, Bm7, E, Amaj7: a moody jungle roll with seventh colour. Works at 140 halftime or doubled to 170. |
| 12 | E minor | Em Bm C Am (i v bVI iv) | emotional | Breakdown | Em, Bm, C, Am: a slow sad descent. Pads and a lonely lead. |
| 13 | E minor | Em G D Am (i bIII bVII iv) | emotional | Chorus | Em, G, D, Am: lifts from minor to the bright major chords and sinks back. Hope in a dark song. |
| 14 | D minor | Dm C Bb A (i bVII bVI V) | dramatic | Bridge | Dm, C, Bb, A: steps down to the major A, the flamenco cadence. Dramatic and old. |
| 15 | E dorian | Em7 A7 Em7 A7 (i7 IV7 i7 IV7) | hypnotic | Verse | Em7 to A7: the dorian vamp, cool and groovy. The C# in the A7 keeps it from going sad. |
| 16 | C# lydian | Dbmaj7 Eb Dbmaj7 Eb (Imaj7 II Imaj7 II) | dreamy | Intro | C# major seven to D# (spelled Dbmaj7 and Eb in the clips): the raised fourth floats. Dreamy and a little alien: an intro, or a breath between drops. |
| 17 | B melodic minor | Bm E Bm F# (i IV i V) | emotional | Bridge | Bm, E, Bm, F#: minor with a major IV, so it is dark and bright at once. Bittersweet, a bridge into the last section. |

Not checked in Live by ear yet: the files are written and their keys read back by script.
