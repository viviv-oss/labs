import { describe, expect, test } from 'bun:test';
import { gmVoice, VOICE_NOTE } from './gm';
import { identityInsert, runMidiInserts } from './inserts';
import { DRUM_MIDI_CH, MELODIC_MIDI_CH, MidiPipe } from './pipe';
import { MidiRing } from './ring';
import { noteOn } from './types';

describe('TEMP midi-pipe ring', () => {
  test('tryPush / tryPop and drop when full', () => {
    const ring = new MidiRing(4);
    const origin = 0;
    expect(ring.tryPush(noteOn(0, 60, 100, origin))).toBe(true);
    expect(ring.tryPush(noteOn(0, 61, 100, origin))).toBe(true);
    expect(ring.tryPush(noteOn(0, 62, 100, origin))).toBe(true);
    expect(ring.tryPush(noteOn(0, 63, 100, origin))).toBe(true);
    expect(ring.tryPush(noteOn(0, 64, 100, origin))).toBe(false);
    expect(ring.dropped).toBe(1);
    expect(ring.tryPop()?.kind).toEqual({ t: 'noteOn', note: 60, velocity: 100 });
    expect(ring.popped).toBe(1);
  });
});

describe('TEMP midi-pipe channel→source', () => {
  test('Kick GM note routes to acceptGmAny drum source', () => {
    const pipe = new MidiPipe(64);
    const hits: { note: number; vel: number }[] = [];
    pipe.registerSource({
      sourceId: 'source:drum-machine',
      midiChannels: [DRUM_MIDI_CH],
      acceptGmAny: true,
      noteOn(note, velocity) {
        hits.push({ note, vel: velocity });
      },
      noteOff() {},
    });
    pipe.registerSource({
      sourceId: 'source:bassline',
      midiChannels: [MELODIC_MIDI_CH],
      noteOn() {
        throw new Error('melodic must not receive GM kick');
      },
      noteOff() {},
    });

    const kick = VOICE_NOTE.kick;
    expect(gmVoice(kick)).toBe('kick');
    pipe.injectNoteOn(DRUM_MIDI_CH, kick, 100);
    expect(pipe.pump()).toBe(1);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.note).toBe(kick);
  });

  test('melodic note on ch0 hits melodic source only', () => {
    const pipe = new MidiPipe(64);
    const melodic: number[] = [];
    const drums: number[] = [];
    pipe.registerSource({
      sourceId: 'source:drum-machine',
      midiChannels: [DRUM_MIDI_CH],
      acceptGmAny: true,
      noteOn(note) {
        drums.push(note);
      },
      noteOff() {},
    });
    pipe.registerSource({
      sourceId: 'source:bassline',
      midiChannels: [MELODIC_MIDI_CH],
      noteOn(note) {
        melodic.push(note);
      },
      noteOff() {},
    });

    pipe.injectNoteOn(MELODIC_MIDI_CH, 60, 90);
    pipe.pump();
    expect(melodic).toEqual([60]);
    expect(drums).toEqual([]);
  });

  test('bass low notes on melodic channel are not stripped as GM', () => {
    const pipe = new MidiPipe(64);
    const melodic: number[] = [];
    pipe.registerSource({
      sourceId: 'source:drum-machine',
      midiChannels: [DRUM_MIDI_CH],
      acceptGmAny: true,
      noteOn() {},
      noteOff() {},
    });
    pipe.registerSource({
      sourceId: 'source:bassline',
      midiChannels: [MELODIC_MIDI_CH],
      noteOn(note) {
        melodic.push(note);
      },
      noteOff() {},
    });
    pipe.injectNoteOn(MELODIC_MIDI_CH, 36, 100);
    pipe.pump();
    expect(melodic).toEqual([36]);
  });

  test('MIDI inserts run before route', () => {
    const pipe = new MidiPipe(64);
    const seen: number[] = [];
    pipe.inserts.push((ev) => {
      if (ev.kind.t !== 'noteOn') return ev;
      return { ...ev, kind: { t: 'noteOn', note: ev.kind.note + 1, velocity: ev.kind.velocity } };
    });
    pipe.registerSource({
      sourceId: 'source:bassline',
      midiChannels: [0],
      noteOn(note) {
        seen.push(note);
      },
      noteOff() {},
    });
    pipe.injectNoteOn(0, 60, 80);
    pipe.pump();
    expect(seen).toEqual([61]);
    expect(runMidiInserts(noteOn(0, 1, 1, 0), [identityInsert])[0]!.kind.t).toBe('noteOn');
  });
});
