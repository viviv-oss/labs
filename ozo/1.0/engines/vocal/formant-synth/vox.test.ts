// vox port checks (SPEC.md sections 12 and 13): the golden vectors, aliasing, DC, the limiter ceiling, the live
// engine and the style schema. The DSP runs here offline, the same classes the AudioWorklet runs.
import { describe, expect, it } from 'bun:test';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STYLES } from './data.gen';
import { CONSONANTS, SCALES, SIZES, VOICE_DEFAULTS, VOWELS, db, noteToMidi, syllable } from './dsp/data';
import { Rng } from './dsp/dsp';
import { readWav } from './dsp/fft';
import { type Stats, hfSpikes, mono, snr, stats } from './dsp/measure';
import { eventsFromPattern, renderStyle, softclip } from './dsp/style';
import { VoxSynth } from './dsp/synth';
import type { NoteEvent, StyleJson, VoiceParams } from './dsp/types';
import { renderVoice } from './dsp/voice';
import { PARAMS, styleValues } from './params';
import { VOWEL_MARKS, normaliseSyllable, padFormants, parseSyllableField } from './vowelSpace';

const SR = 48000;
const VOX = join(import.meta.dir, '..', '..', '..', 'vox');
const GOLDEN = join(VOX, 'golden');

interface GoldenCase {
  id: string; samples: number; channels: number; stats: Stats; hf_spike_db: number;
  input: { exact: boolean; events?: NoteEvent[]; params?: Partial<VoiceParams>; root?: number; style?: string };
}

const index = JSON.parse(readFileSync(join(GOLDEN, 'index.json'), 'utf8')) as { cases: { id: string; exact: boolean }[] };
const cases = index.cases.map((c) => JSON.parse(readFileSync(join(GOLDEN, `${c.id}.json`), 'utf8')) as GoldenCase);
const haveWavs = cases.every((c) => existsSync(join(GOLDEN, `${c.id}.wav`)));
if (!haveWavs) console.warn('vox golden WAVs missing: rebuild them with `python3 vox.py golden` in the vox reference folder');

function renderCase(c: GoldenCase): Float64Array[] {
  if (c.input.style) {
    const st = STYLES.find((s) => s.id === c.input.style)!;
    return renderStyle(st, { sr: SR });
  }
  return [renderVoice(c.input.events!, c.input.params!, { sr: SR, seed: 1, root: c.input.root ?? undefined })];
}

/**
 * The two style cases mix many random voices (choir detune, jitter, drift), and the autocorrelation f0 of a stacked
 * chord jumps between chord tones with the random draws: the reference itself, rendered with seeds 1-7 instead of
 * the style's seed, measures these ranges (vox.py, 6 Dec 2026). A port with its own RNG (SPEC 11) is held to
 * "within the reference's own seed spread", widened by the usual tolerance. With the random parts zeroed, both
 * styles match the reference at over 125 dB SNR (the deterministic style check below).
 */
const SEED_SPREAD: Record<string, { f0: [number, number]; band: [number, number][] }> = {
  g17_style_future_bass: { f0: [564.7, 581.8], band: [[-48.85, -46.53], [-14.95, -12.83], [-1.3, -0.89], [-8.31, -6.95]] },
  g18_style_choir_pad: { f0: [177.4, 222.7], band: [[-18.21, -13.62], [-12.79, -10.69], [-1.75, -1.22], [-7.8, -6.85]] },
};

/** The pass criteria of SPEC 12 between the port's stats and the reference's (both measured by measure.ts). */
function statsProblems(port: Stats, ref: Stats, id = ''): string[] {
  const bad: string[] = [];
  const spread = SEED_SPREAD[id];
  if (spread) {
    const [lo, hi] = spread.f0;
    if (port.f0_hz < lo * 0.99 || port.f0_hz > hi * 1.01) bad.push(`f0 ${port.f0_hz.toFixed(1)} outside the reference's ${lo}-${hi}`);
    spread.band.forEach(([a, b], i) => {
      const v = port.band_db[i]!;
      if (v < a - 2 || v > b + 2) bad.push(`band ${i} ${v.toFixed(2)} outside the reference's ${a} to ${b}`);
    });
    ref = { ...ref, f0_hz: 0, band_db: ref.band_db.map((b, i) => (i < spread.band.length ? -999 : b)) };
  }
  if (Math.abs(port.rms_dbfs - ref.rms_dbfs) > 1) bad.push(`rms ${port.rms_dbfs.toFixed(2)} vs ${ref.rms_dbfs.toFixed(2)}`);
  port.band_db.forEach((b, i) => {
    if (ref.band_db[i]! > -60 && Math.abs(b - ref.band_db[i]!) > 2) bad.push(`band ${i} ${b.toFixed(2)} vs ${ref.band_db[i]!.toFixed(2)}`);
  });
  if (ref.f0_hz > 0 && Math.abs(port.f0_hz / ref.f0_hz - 1) > 0.01) bad.push(`f0 ${port.f0_hz.toFixed(1)} vs ${ref.f0_hz.toFixed(1)}`);
  if (Math.abs(port.centroid_hz / ref.centroid_hz - 1) > 0.08) bad.push(`centroid ${port.centroid_hz.toFixed(0)} vs ${ref.centroid_hz.toFixed(0)}`);
  if (port.peak_dbfs > 0) bad.push(`peak ${port.peak_dbfs.toFixed(2)} dBFS`);
  return bad;
}

describe('golden vectors', () => {
  it('has the data generated from the reference (data.gen.ts is up to date)', () => {
    const r = Bun.spawnSync(['python3', join(import.meta.dir, 'gen-data.py'), '--check']);
    expect(r.stdout.toString() + r.stderr.toString()).toContain('up to date');
  });

  for (const c of cases) {
    it.skipIf(!haveWavs)(`${c.id}: ${c.input.exact ? 'SNR >= 40 dB and ' : ''}stats within tolerance`, () => {
      const port = renderCase(c);
      const ref = readWav(readFileSync(join(GOLDEN, `${c.id}.wav`))).data;
      expect(port.length).toBe(c.channels);
      expect(port[0]!.length).toBe(c.samples);
      if (c.input.exact) {
        const s = snr(ref[0]!, port[0]!);
        console.log(`  ${c.id}: SNR ${s.toFixed(1)} dB`);
        expect(s).toBeGreaterThanOrEqual(40);
      }
      const pm = mono(port), rm = mono(ref);
      const ps = stats(pm, SR), rs = stats(rm, SR);
      const bad = statsProblems(ps, rs, c.id);
      const spike = hfSpikes(pm, SR);
      console.log(`  ${c.id}: rms ${ps.rms_dbfs.toFixed(2)} (ref ${rs.rms_dbfs.toFixed(2)}), f0 ${ps.f0_hz.toFixed(1)} (${rs.f0_hz.toFixed(1)}), centroid ${ps.centroid_hz.toFixed(0)} (${rs.centroid_hz.toFixed(0)}), hf spike ${spike.toFixed(1)} dB${bad.length ? `; ${bad.join('; ')}` : ''}`);
      expect(bad).toEqual([]);
      expect(spike).toBeLessThanOrEqual(-40);
      // our measure of the reference agrees with the reference's own stats
      expect(Math.abs(rs.rms_dbfs - c.stats.rms_dbfs)).toBeLessThan(0.05);
      if (c.stats.f0_hz > 0) expect(Math.abs(rs.f0_hz / c.stats.f0_hz - 1)).toBeLessThan(0.01);
    }, 60000);
  }
});

// A Python with numpy, to render the reference live (the zeroed style check). Skipped when there is none.
const PY = ['python3.11', 'python3.12', 'python3'].find((py) => {
  try { return Bun.spawnSync([py, '-c', 'import numpy']).exitCode === 0; } catch { return false; }
});

describe('style layer', () => {
  it.skipIf(!PY)('matches the reference at >= 100 dB SNR with the random parts zeroed (stack, stutter, pan, width, safety)', () => {
    for (const id of ['future_bass_bright_chops', 'choir_pad_aah']) {
      const st = structuredClone(STYLES.find((s) => s.id === id)!) as StyleJson;
      Object.assign(st.voice, { jitter: 0, shimmer_db: 0, drift_cents: 0, breath: 0 });
      if (st.choir) Object.assign(st.choir, { detune_cents: 0, timing_ms: 0, formant_var: 0 });
      delete st.mix?.reverb;
      const out = join(tmpdir(), `vox-zeroed-${id}-${process.pid}.wav`);
      const script = 'import json,sys\nsys.path.insert(0,sys.argv[1])\nfrom vox import chop,wavio\n'
        + 'y,_=chop.render_style(json.loads(sys.argv[2]),48000)\nwavio.write_wav(sys.argv[3],y,48000,24)';
      const r = Bun.spawnSync([PY!, '-c', script, VOX, JSON.stringify(st), out]);
      expect(r.exitCode).toBe(0);
      const ref = readWav(readFileSync(out)).data;
      rmSync(out);
      const port = renderStyle(st, { sr: SR });
      for (const c of [0, 1]) {
        const s = snr(ref[c]!, port[c]!);
        console.log(`  zeroed ${id} ch ${c}: SNR ${s.toFixed(1)} dB`);
        expect(s).toBeGreaterThanOrEqual(100);
      }
    }
  }, 120000);
});

describe('DSP', () => {
  const note = (syl: string, pitch: number, dur = 0.5): NoteEvent[] => [{ t: 0.05, dur, pitch, syl, vel: 1 }];

  it('does not alias: no line above 16 kHz within 50 dB of the main peak, even for high voices', () => {
    for (const [size, pitch, syl] of [['child', 84, 'ee'], ['female', 79, 'ah'], ['male', 72, 'oh']] as const) {
      const y = renderVoice(note(syl, pitch), { size, jitter: 0, shimmer_db: 0, drift_cents: 0, breath: 0, vibrato_cents: 0 });
      expect(hfSpikes(y, SR)).toBeLessThan(-50);
    }
    const buzz = renderVoice(note('ah', 76), { size: 'female', source: 'buzz', jitter: 0, shimmer_db: 0, drift_cents: 0, breath: 0 });
    expect(hfSpikes(buzz, SR)).toBeLessThan(-50);
  });

  it('has no DC', () => {
    for (const syl of ['ah', 'mm', 'sa', 'hey', 'ka']) {
      const y = renderVoice(note(syl, 57), { size: 'female' });
      let m = 0;
      for (const v of y) m += v;
      expect(Math.abs(m / y.length)).toBeLessThan(1e-4);
    }
  });

  it('keeps one raw voice under 0 dBFS from an octave below to 19 semitones above the size f0', () => {
    for (const size of Object.keys(SIZES) as VoiceParams['size'][]) {
      const f0 = 69 + 12 * Math.log2(SIZES[size]!.f0 / 440);
      for (const off of [-12, 0, 12, 19]) {
        for (const syl of ['ah', 'ee', 'ooh', 'na', 'sa', 'ka']) {
          const y = renderVoice(note(syl, f0 + off, 0.3), { size });
          let pk = 0;
          for (const v of y) pk = Math.max(pk, Math.abs(v));
          expect(pk).toBeLessThan(1);
        }
      }
    }
  }, 60000);

  it('the limiter never passes -1 dBFS and leaves quiet signals alone', () => {
    const c = db(-1);
    for (const x of [-10, -2, -1, -0.5, 0, 0.3, 0.5, 0.9, 2, 50]) expect(Math.abs(softclip(x, c))).toBeLessThanOrEqual(c + 1e-12);
    expect(softclip(0.5, c)).toBe(0.5);
    // the live engine driven hard: six keys, +12 dB voices, no layers off
    const s = new VoxSynth(SR);
    s.setStyle(STYLES.find((x) => x.id === 'choir_pad_aah')!);
    s.setParams({ level_db: 12 });
    for (const k of [48, 52, 55, 60, 64, 67]) s.noteOn(k, 1);
    const L = new Float32Array(128), R = new Float32Array(128);
    let pk = 0;
    for (let b = 0; b < 300; b++) { s.process(L, R); pk = Math.max(pk, s.peak); }
    expect(pk).toBeLessThanOrEqual(c + 1e-6);
    expect(pk).toBeGreaterThan(0.5);
  });
});

describe('live engine', () => {
  const run = (s: VoxSynth, blocks: number): { rms: number; peak: number; finite: boolean } => {
    const L = new Float32Array(128), R = new Float32Array(128);
    let ss = 0, pk = 0, finite = true;
    for (let b = 0; b < blocks; b++) {
      s.process(L, R);
      for (let i = 0; i < 128; i++) { ss += L[i]! ** 2 + R[i]! ** 2; pk = Math.max(pk, Math.abs(L[i]!)); if (!Number.isFinite(L[i]!) || !Number.isFinite(R[i]!)) finite = false; }
    }
    return { rms: Math.sqrt(ss / (blocks * 256)), peak: pk, finite };
  };

  it('sounds in poly, mono and pattern mode, then falls silent after note-off', () => {
    for (const mode of ['poly', 'mono', 'pattern'] as const) {
      const s = new VoxSynth(SR);
      s.setStyle(STYLES.find((x) => x.id === 'future_bass_bright_chops')!);
      s.setControls({ mode });
      s.noteOn(60); s.noteOn(64);
      const on = run(s, 200);
      expect(on.finite).toBe(true);
      expect(on.rms).toBeGreaterThan(0.003);
      s.noteOff(64); s.noteOff(60);
      run(s, 400);
      const after = run(s, 100);
      expect(after.rms).toBeLessThan(1e-4);
      expect(s.activeVoices).toBe(0);
    }
  });

  it('a live vowel lands on the reference vowel: the held part of a live "ah" matches the offline render', () => {
    const p = { size: 'male' as const, jitter: 0, shimmer_db: 0, drift_cents: 0, breath: 0, vibrato_cents: 0 };
    const off = renderVoice([{ t: 0, dur: 1, pitch: 48, syl: 'ah', vel: 1 }], p, { seconds: 0.6 });
    const s = new VoxSynth(SR);
    s.setStyle({ ...STYLES[0]!, voice: p, chop: {}, harmony: undefined, choir: undefined, drone: undefined, mix: {} });
    s.setControls({ layers: false, reverb: 0, gate: false, stutter: false });
    s.setSyllables(['ah']);
    s.noteOn(48, 1);
    const L = new Float32Array(SR * 0.6), R = new Float32Array(SR * 0.6);
    for (let i = 0; i < L.length; i += 128) s.process(L.subarray(i, i + 128), R.subarray(i, i + 128));
    // after the onset the live voice is the offline voice x the centre pan gain (cos(pi/4)), under the knee
    const a = off.subarray(SR * 0.3, SR * 0.6), b = Float64Array.from(L.subarray(SR * 0.3, SR * 0.6), (v) => v / Math.SQRT1_2);
    expect(snr(a, b)).toBeGreaterThan(40);
  });

  it('plays every style for a second in pattern mode without NaNs or silence', () => {
    for (const st of STYLES) {
      const s = new VoxSynth(SR);
      s.setStyle(st);
      s.setControls({ mode: 'pattern' });
      s.noteOn(noteToMidi(st.key.root));
      const r = run(s, 375);
      expect(r.finite).toBe(true);
      expect(r.rms).toBeGreaterThan(1e-4);
      expect(r.peak).toBeLessThanOrEqual(db(-1) + 1e-6);
    }
  }, 120000);

  it('bends a held note by the pitch wheel, an octave up at +12', () => {
    const p = { size: 'male' as const, jitter: 0, shimmer_db: 0, drift_cents: 0, breath: 0, vibrato_cents: 0 };
    const f0 = (bend: number) => {
      const s = new VoxSynth(SR);
      s.setStyle({ ...STYLES[0]!, voice: p, chop: {}, harmony: undefined, choir: undefined, drone: undefined, mix: {} });
      s.setControls({ layers: false, reverb: 0, gate: false, stutter: false });
      s.setSyllables(['ah']);
      s.noteOn(48, 1);
      s.setBend(bend);
      const L = new Float32Array(SR * 0.6), R = new Float32Array(SR * 0.6);
      for (let i = 0; i < L.length; i += 128) s.process(L.subarray(i, i + 128), R.subarray(i, i + 128));
      return stats(Float64Array.from(L.subarray(SR * 0.3)), SR).f0_hz;
    };
    const flat = f0(0), up = f0(12), down = f0(-2);
    expect(up / flat).toBeGreaterThan(1.97);
    expect(up / flat).toBeLessThan(2.03);
    expect(Math.abs(down / flat - 2 ** (-2 / 12))).toBeLessThan(0.02);
  });

  it('moves a held note to the vowel pad point', () => {
    const s = new VoxSynth(SR);
    s.setStyle(STYLES[0]!);
    s.noteOn(57);
    run(s, 50);
    s.setPad(padFormants(0.1, 0.9));
    expect(run(s, 50).finite).toBe(true);
  });
});

describe('styles', () => {
  const VOICE_KEYS = new Set(Object.keys(VOICE_DEFAULTS));
  it('has 51 styles that match the schema (SPEC 10)', () => {
    expect(STYLES.length).toBe(51);
    const ids = new Set<string>();
    for (const st of STYLES as StyleJson[]) {
      for (const k of ['id', 'name', 'genre', 'traits', 'description', 'tradition', 'bpm', 'key', 'pattern', 'voice'] as const) expect(st[k]).toBeDefined();
      expect(st.id).toMatch(/^[a-z0-9_]+$/);
      expect(existsSync(join(VOX, 'styles', `${st.id}.json`))).toBe(true);
      expect(ids.has(st.id)).toBe(false); ids.add(st.id);
      expect(st.bpm).toBeGreaterThan(20);
      expect(Number.isFinite(noteToMidi(st.key.root))).toBe(true);
      if (typeof st.key.scale === 'string') expect(SCALES[st.key.scale]).toBeDefined();
      expect(st.pattern.steps.replace(/[| ]/g, '')).toMatch(/^[xX.\-]+$/);
      for (const syl of st.pattern.syllables ?? ['ah']) expect(() => syllable(syl)).not.toThrow();
      for (const k of Object.keys(st.voice)) expect(VOICE_KEYS.has(k)).toBe(true);
      expect(SIZES[st.voice.size ?? 'female']).toBeDefined();
      for (const sz of st.choir?.sizes ?? []) expect(SIZES[sz]).toBeDefined();
      if (st.chop?.gate) expect(st.chop.gate.replace(/[| ]/g, '')).toMatch(/^[0-9]+$/);
      const { events } = eventsFromPattern(st, new Rng(1));
      expect(events.length).toBeGreaterThan(0);
      for (const e of events) expect(Number.isFinite(e.pitch)).toBe(true);
    }
  });

  it('maps every style onto the controls within their ranges', () => {
    for (const st of STYLES) {
      const v = styleValues(st);
      for (const p of PARAMS) {
        const x = v[p.id];
        if (x === undefined) continue;
        expect(x).toBeGreaterThanOrEqual(p.min);
        expect(x).toBeLessThanOrEqual(p.max);
      }
    }
  });
});

describe('vowel pad and syllable field', () => {
  it('marks every vowel inside the pad, and a mark gives back that vowel', () => {
    expect(VOWEL_MARKS.length).toBe(Object.keys(VOWELS).length);
    for (const m of VOWEL_MARKS) {
      expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x).toBeLessThanOrEqual(1);
      const F = padFormants(m.x, m.y);
      expect(F[0]!).toBeCloseTo(VOWELS[m.id]!.F[0]!, -1);
      expect(F[1]!).toBeCloseTo(VOWELS[m.id]!.F[1]!, -1);
      for (let k = 1; k < 5; k++) expect(F[k]!).toBeGreaterThan(F[k - 1]!);
    }
  });

  it('reads named syllables, the engine spelling and plain vowel names', () => {
    expect(normaliseSyllable('yeah')).toBe('yeah');
    expect(normaliseSyllable(':ɑ>i:')).toBe(':ɑ>i:');
    expect(normaliseSyllable('ah>ee')).toBe(':ɑ>i:');
    expect(normaliseSyllable('oh:ah>ee')).toBe(':o>ɑ>i:');
    expect(normaliseSyllable('n:ah:m')).toBe('n:ɑ:m');
    expect(parseSyllableField('yeah, oh  mm').list).toEqual(['yeah', 'oh', 'mm']);
    expect(parseSyllableField('yeah qq').error).toContain('qq');
    expect(parseSyllableField('  ').error).not.toBeNull();
    for (const c of Object.keys(CONSONANTS)) expect(() => syllable(`${c}:ɑ:`)).not.toThrow();
  });
});
