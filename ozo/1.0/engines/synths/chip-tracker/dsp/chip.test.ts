import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { midiToHz } from '../../engine/types';
import { CHIPS, snapDuty, snapVol, validate } from './chips';
import { type Song, parseCell, parseNote } from './format';
import { ChipCore, blep, crush, lfsrSequence, tri4 } from './processor.js';
import { SAMPLES, SAMPLE_NAMES, tableFrom } from './samples';
import { Sequencer, arpOffset, plan, rowSeconds, slideToward, songBpm, tickSeconds, vibratoOffset, volumeSlide } from './sequencer';

const semis = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

/** A one-channel-in-use NES song from rows of the first channel's cells. */
function nes(rows: string[], extra: Partial<Song> = {}): Song {
  return {
    name: 't', chip: 'nes', tempo: 125, speed: 6,
    instruments: [{ name: 'p', wave: 'pulse', duty: 0.5, env: { attack: 0.001, decay: 0.1, sustain: 1, release: 0.05 } }],
    patterns: { A: rows.map((r) => `${r}|---|---|---`) }, order: ['A'], ...extra,
  };
}

describe('timing', () => {
  it('uses classic tracker ticks: 2.5 / tempo seconds, speed ticks a row, four rows a beat', () => {
    expect(tickSeconds(125)).toBeCloseTo(0.02, 12);
    expect(rowSeconds(125, 6)).toBeCloseTo(0.12, 12);
    expect(songBpm(125, 6)).toBe(125);
    expect(songBpm(125, 3)).toBe(250);
  });

  it('plans rows × speed ticks, back to back, for one pass', () => {
    const { ticks, seconds } = plan(nes(Array(16).fill('C-4 1 .. ...')));
    expect(ticks).toHaveLength(96);
    expect(seconds).toBeCloseTo(16 * 0.12, 9);
    ticks.forEach((t, i) => expect(t.t).toBeCloseTo(i * 0.02, 9));
    expect(ticks[7]!.row).toBe(1);
    expect(ticks[7]!.k).toBe(1);
  });

  it('changes speed and tempo with Fxx from that row on', () => {
    const { ticks, seconds } = plan(nes(['C-4 1 .. F03', '--- . .. ...', '--- . .. F96', '--- . .. ...']));
    expect(ticks).toHaveLength(12);
    expect(seconds).toBeCloseTo(6 * 0.02 + 6 * (2.5 / 150), 9);
  });

  it('loops from the loop point forever', () => {
    const s = new Sequencer({ ...nes(['C-4 1 .. ...']), patterns: { A: ['C-4 1 .. ...|---|---|---'], B: ['D-4 1 .. ...|---|---|---'] }, order: ['A', 'B'], loop: 1 });
    const seen = Array.from({ length: 30 }, () => s.next()).filter((t) => t.k === 0).map((t) => t.order);
    expect(seen).toEqual([0, 1, 1, 1, 1]);
    expect(s.loops).toBeGreaterThanOrEqual(3);
  });
});

describe('effect maths', () => {
  it('arpeggio steps root, x, y on successive ticks', () => {
    expect([0, 1, 2, 3, 4, 5].map((k) => arpOffset(3, 7, k))).toEqual([0, 3, 7, 0, 3, 7]);
    const { ticks } = plan(nes(['A-4 1 .. 037']));
    expect(ticks.map((t) => Math.round(semis(t.ch[0]!.f)))).toEqual([69, 72, 76, 69, 72, 76]);
  });

  it('slides up and down by xx/16 semitone on every tick but the first', () => {
    const up = plan(nes(['A-4 1 .. 110'])).ticks.map((t) => semis(t.ch[0]!.f));
    expect(up[0]).toBeCloseTo(69, 6);
    expect(up[5]).toBeCloseTo(74, 6);
    const down = plan(nes(['A-4 1 .. 208'])).ticks.map((t) => semis(t.ch[0]!.f));
    expect(down[5]).toBeCloseTo(66.5, 6);
  });

  it('tone portamento glides to the note without retriggering or overshooting', () => {
    expect(slideToward(60, 62, 16)).toBe(61);
    expect(slideToward(61.5, 62, 16)).toBe(62);
    expect(slideToward(64, 62, 48)).toBe(62);
    const { ticks } = plan(nes(['C-4 1 .. ...', 'D-4 . .. 310', '--- . .. 310']));
    const row1 = ticks.slice(6, 12);
    expect(row1.some((t) => t.ch[0]!.trig)).toBe(false);
    expect(semis(row1[5]!.ch[0]!.f)).toBeCloseTo(62, 6);
    expect(semis(ticks[17]!.ch[0]!.f)).toBeCloseTo(62, 6);
  });

  it('vibrato is a sine of depth/16 semitone advancing speed/64 cycle a tick', () => {
    expect(vibratoOffset(16, 0.25)).toBeCloseTo(1, 9);
    expect(vibratoOffset(8, 0.75)).toBeCloseTo(-0.5, 9);
    const { ticks } = plan(nes(['A-4 1 .. 4F8']));
    // speed 15/64 a tick, depth 8/16: tick 1 at phase 15/64
    expect(semis(ticks[1]!.ch[0]!.f) - 69).toBeCloseTo(0.5 * Math.sin((2 * Math.PI * 15) / 64), 6);
  });

  it('volume slides clamp to 0..64', () => {
    expect(volumeSlide(60, 8, 0)).toBe(64);
    expect(volumeSlide(3, 0, 8)).toBe(0);
    const { ticks } = plan(nes(['A-4 1 20 A04']));
    const v = ticks.map((t) => t.ch[0]!.v);
    expect(v[5]!).toBeLessThan(v[1]!);
    expect(v[5]).toBeCloseTo(snapVol(CHIPS.nes, (0x20 - 20) / 64), 9);
  });

  it('retrigger restarts the note every x ticks', () => {
    const { ticks } = plan(nes(['A-4 1 .. Q02']));
    expect(ticks.map((t) => t.ch[0]!.trig)).toEqual([true, false, true, false, true, false]);
  });

  it('sets pulse width per row, snapped to the chip', () => {
    expect(snapDuty(CHIPS.nes, 0.3)).toBe(0.25);
    expect(snapDuty(CHIPS.c64, 0.3)).toBe(0.3);
    expect(snapDuty(CHIPS.c64, 1)).toBeLessThan(1);
    const { ticks } = plan(nes(['A-4 1 .. P20', '--- . .. PC0']));
    expect(ticks[0]!.ch[0]!.duty).toBe(0.125);
    expect(ticks[6]!.ch[0]!.duty).toBe(0.75);
  });

  it('key off runs the release; levels sit on the chip volume steps', () => {
    const { ticks } = plan(nes(['A-4 1 .. ...', '=== . .. ...', '--- . .. ...']));
    expect(ticks[5]!.ch[0]!.v).toBe(1);
    expect(ticks[17]!.ch[0]!.v).toBe(0);
    for (const t of ticks) expect(Math.round(t.ch[0]!.v * 15)).toBeCloseTo(t.ch[0]!.v * 15, 9);
  });
});

describe('cells', () => {
  it('parses notes, instruments, volume and up to two effects', () => {
    expect(parseNote('C-4')).toBe(60);
    expect(parseNote('A#3')).toBe(58);
    expect(parseNote('===')).toBe('off');
    expect(parseCell('C#5 A 3F 047 P40')).toEqual({ note: 73, inst: 10, vol: 63, fx: [{ cmd: '0', x: 4, y: 7, xy: 0x47 }, { cmd: 'P', x: 4, y: 0, xy: 0x40 }] });
    expect(() => parseCell('C-4 1 .. X12')).toThrow();
  });

  it('validate catches waves a channel cannot play', () => {
    const bad = nes(['C-4 1 .. ...']);
    bad.patterns.A = ['---|---|C-4 1 .. ...|---'];
    expect(validate(bad).join()).toContain("Triangle can't play pulse");
    expect(validate(nes(['C-4 1 .. ...']))).toEqual([]);
  });
});

describe('sound core', () => {
  it('noise LFSR loops every 32767 steps (long) and 93 (short)', () => {
    expect(lfsrSequence(false).length).toBe(32767);
    expect(lfsrSequence(true).length).toBe(93);
  });

  it('the triangle is 4-bit and the wave table maps 0..15 to -1..1', () => {
    const levels = new Set(Array.from({ length: 64 }, (_, i) => tri4(i / 64)));
    expect(levels.size).toBe(16);
    expect(tableFrom([0, 15])).toEqual(Float32Array.from([-1, 1]));
    expect(blep(0.5, 0.01)).toBe(0);
    expect(crush(0.3, 2)).toBe(0.5);
    expect(crush(0.3, 0)).toBe(0.3);
  });

  it('samples are drawn on an 8-bit grid', () => {
    for (const s of SAMPLES) for (const x of s.data) expect(Math.round(x * 127)).toBeCloseTo(x * 127, 4);
    expect(SAMPLE_NAMES).toContain('kick');
  });

  it('renders a pulse at its pitch and width, gliding level with no jump', () => {
    const sr = 48000, core = new ChipCore(sr, 4);
    const t = plan(nes(['A-4 1 .. P40'])).ticks[0]!;
    core.push(0, t.ch);
    const l = new Float32Array(sr), r = new Float32Array(sr);
    core.process(l, r);
    expect(Math.abs(l[0]!)).toBeLessThan(0.05);
    const tail = l.slice(sr / 2);
    const high = tail.filter((x) => x > 0).length / tail.length;
    expect(high).toBeCloseTo(0.25, 1);
    let crossings = 0;
    for (let i = 1; i < tail.length; i++) if (tail[i - 1]! <= 0 && tail[i]! > 0) crossings++;
    expect(crossings / (tail.length / sr)).toBeCloseTo(midiToHz(69), -1);
  });
});

describe('the keygen tunes', () => {
  const dir = new URL('./tunes/', import.meta.url).pathname;
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  it('there are six to ten, each valid for its chip, 15 to 40 seconds a pass', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
    expect(files.length).toBeLessThanOrEqual(10);
    for (const f of files) {
      const song = JSON.parse(readFileSync(dir + f, 'utf8')) as Song;
      expect(validate(song, SAMPLE_NAMES)).toEqual([]);
      const s = plan(song).seconds;
      expect(s).toBeGreaterThan(15);
      expect(s).toBeLessThan(40);
    }
  });
});
