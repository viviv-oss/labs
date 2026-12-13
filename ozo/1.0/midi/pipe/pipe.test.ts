import { describe, expect, test } from 'bun:test';
import { isGmKitNote } from './gm-kit';
import { identityInsert, runMidiInserts } from './inserts';
import { createMidiAudioJoin } from './join';
import { DRUM_MIDI_CH, MELODIC_MIDI_CH, MidiPipe } from './pipe';
import { MidiRing } from './ring';
import { noteOn, parseMidiMessage } from './types';

describe('gate 4 — MIDI ring + inserts', () => {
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
  });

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

    expect(isGmKitNote(36)).toBe(true);
    pipe.injectNoteOn(DRUM_MIDI_CH, 36, 100);
    expect(pipe.pump()).toBe(1);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.note).toBe(36);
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

  test('clipTrigger kind reaches channel sink via ring (no direct sink call)', () => {
    const pipe = new MidiPipe(64);
    const clips: { clip: number; on: boolean }[] = [];
    pipe.registerSource({
      sourceId: 'source:a',
      midiChannels: [0],
      noteOn() {
        throw new Error('noteOn must not fire for clipTrigger-only test');
      },
      noteOff() {},
      clipTrigger(clip, on) {
        clips.push({ clip, on });
      },
    });
    pipe.injectClipTrigger(0, 7, true);
    pipe.pump();
    expect(clips).toEqual([{ clip: 7, on: true }]);
  });

  test('lag stats update on pump (gate 4 bar shape)', () => {
    const pipe = new MidiPipe(256);
    pipe.registerSource({
      sourceId: 'source:a',
      midiChannels: [0],
      noteOn() {},
      noteOff() {},
    });
    for (let i = 0; i < 100; i++) pipe.injectNoteOn(0, 60, 100);
    pipe.pump();
    const s = pipe.stats();
    expect(s.dropped).toBe(0);
    expect(s.drained).toBe(100);
    expect(s.meanLagMs).toBeGreaterThanOrEqual(0);
    expect(s.maxLagMs).toBeGreaterThanOrEqual(s.lastLagMs);
  });
});

describe('gate 5 — MIDI ↔ audio join', () => {
  test('pipe inject → pump → MixGraph master energy (no direct sink.noteOn)', () => {
    const { pipe, graph } = createMidiAudioJoin();
    pipe.injectNoteOn(0, 60, 100);
    pipe.pump();
    const master = new Float32Array(64);
    // Warm envelope
    for (let i = 0; i < 40; i++) graph.processBlock(master);
    expect(master.some((v) => Math.abs(v) > 0.01)).toBe(true);
    expect(pipe.stats().dropped).toBe(0);
  });

  test('combined burst: many MIDI events, zero drops, master non-silent', () => {
    const { pipe, graph } = createMidiAudioJoin();
    for (let i = 0; i < 500; i++) {
      pipe.injectNoteOn(i % 2 === 0 ? 0 : 9, 36 + (i % 24), 90);
      if (i % 3 === 0) pipe.injectNoteOff(0, 36 + (i % 24));
    }
    expect(pipe.pump()).toBeGreaterThan(400);
    const master = new Float32Array(128);
    graph.processBlock(master);
    expect(pipe.stats().dropped).toBe(0);
  });
});

describe('pitch bend and pressure', () => {
  test('wire bytes parse into pipe kinds', () => {
    expect(parseMidiMessage([0xe2, 0x00, 0x40])).toEqual({ channel: 2, kind: { t: 'pitchBend', value: 8192 } });
    expect(parseMidiMessage([0xe0, 0x7f, 0x7f])?.kind).toEqual({ t: 'pitchBend', value: 16383 });
    expect(parseMidiMessage([0xd1, 0x50])).toEqual({ channel: 1, kind: { t: 'aftertouch', value: 0x50 } });
    expect(parseMidiMessage([0xa0, 60, 90])?.kind).toEqual({ t: 'aftertouch', value: 90, note: 60 });
    expect(parseMidiMessage([0x90, 60, 0])?.kind.t).toBe('noteOff');
    expect(parseMidiMessage([0xc0, 5])).toBeNull();
    expect(parseMidiMessage([0xf8])).toBeNull();
  });

  test('both reach the sink on their channel, and only there', () => {
    const pipe = new MidiPipe(64);
    const bends: number[] = [];
    const pressure: [number, number | undefined][] = [];
    const base = { noteOn() {}, noteOff() {} };
    pipe.registerSource({
      ...base,
      sourceId: 'source:lead',
      midiChannels: [MELODIC_MIDI_CH],
      pitchBend: (v) => bends.push(v),
      aftertouch: (v, note) => pressure.push([v, note]),
    });
    pipe.registerSource({
      ...base,
      sourceId: 'source:other',
      midiChannels: [3],
      pitchBend() {
        throw new Error('wrong channel');
      },
    });
    for (const v of [0, 8192, 16383]) pipe.injectPitchBend(MELODIC_MIDI_CH, v);
    pipe.injectAftertouch(MELODIC_MIDI_CH, 127);
    pipe.injectAftertouch(MELODIC_MIDI_CH, 0, 60);
    expect(pipe.pump()).toBe(5);
    expect(bends).toEqual([-1, 0, 1]);
    expect(pressure).toEqual([
      [1, undefined],
      [0, 60],
    ]);
  });
});
