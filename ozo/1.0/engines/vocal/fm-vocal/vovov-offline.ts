// vovov's fm part rendered offline (tests and tools, never shipped in the page): the same VoxSynth the timed worklet
// runs, set up as VoxLayer sets it (style with harmony off and the choir cut to the cap, air and breath held down,
// fm's syllables), fed each phrase's notes on the phrase clock, through the vox bus's de-ess shelf and low-pass.
import { VoxSynth } from '../formant-synth/dsp/synth';
import { STYLES } from '../formant-synth/data.gen';
import type { StyleJson } from '../formant-synth/dsp/types';
import { Biquad } from './offline';
import { ROWS, type Phrase } from './compose';
import { VOX_BUS, VOX_TAME, writeVox, type VoxOptions, type VoxPart } from './vovov';

export interface VoxRender { mix: Float32Array; parts: (VoxPart | null)[]; renderMs: number; audioSeconds: number; mostVoices: number }

/** vovov alone for `phrases` (mono, bus gain and filters applied unless `filters` is false), `seconds` long. */
export function renderVox(phrases: Phrase[], seed: number, seconds: number, sr: number, o: VoxOptions & { filters?: boolean } = {}): VoxRender {
  const s = new VoxSynth(sr);
  const parts = phrases.map((p) => writeVox(p, seed, o));
  const events: { frame: number; f: () => void }[] = [];
  let t = 0, styleKey = '', sylKey = '';
  const level = { v: 0 };
  phrases.forEach((p, i) => {
    const v = parts[i]!, rowSec = 15 / p.tempo, f0 = Math.round(t * sr);
    events.push({ frame: f0, f: () => {
      if (!v) { level.v = 0; return; }
      const sk = `${v.style}|${v.stack}|${v.role}`;
      if (sk !== styleKey) {
        styleKey = sk; sylKey = '';
        const st = STYLES.find((x) => x.id === v.style)!;
        const ch = (st as { choir?: { voices?: number } }).choir;
        s.setStyle({ ...st, harmony: [0], ...(ch ? { choir: { ...ch, voices: Math.min(ch.voices ?? 1, v.stack) } } : {}) } as StyleJson);
        s.setParams({ air_db: VOX_TAME.air_db, breath: Math.min((st.voice as { breath?: number }).breath ?? 0, VOX_TAME.breath_max) });
        s.setControls({ mode: v.mode, layers: true, stutter: v.role === 'chops', gate: false, bpm: p.tempo, reverb: Math.min(VOX_TAME.reverb_max, st.mix?.reverb?.mix ?? 0.2) });
      }
      const syk = v.syl.join(' ');
      if (syk !== sylKey) { sylKey = syk; s.setSyllables(v.syl); s.useOwnSyllables(true); }
      level.v = v.level;
    } });
    for (const n of v?.notes ?? []) {
      const on = Math.round((t + n.row * rowSec) * sr), off = Math.round((t + (n.row + n.len * (v!.role === 'chops' ? 0.85 : 0.98)) * rowSec) * sr);
      events.push({ frame: on, f: () => s.noteOn(n.note, n.vel) });
      events.push({ frame: off, f: () => s.noteOff(n.note) });
    }
    t += ROWS * rowSec;
  });
  events.sort((a, b) => a.frame - b.frame);
  const frames = Math.round(seconds * sr), B = 128, mix = new Float32Array(frames);
  const L = new Float32Array(B), R = new Float32Array(B);
  const fs = o.filters === false ? [] : [new Biquad('highshelf', VOX_BUS.deessHz, sr, 0.707, VOX_BUS.deessDb), new Biquad('lowpass', VOX_BUS.lowpassHz, sr, 0.5)];
  let k = 0, most = 0, g = 0;
  const t0 = performance.now();
  for (let i = 0; i < frames; i += B) {
    while (k < events.length && events[k]!.frame < i + B) events[k++]!.f();
    s.process(L, R);
    most = Math.max(most, s.activeVoices);
    const n = Math.min(B, frames - i);
    for (let j = 0; j < n; j++) {
      g += (level.v - g) * 0.0005;
      mix[i + j] = fs.reduce((x, f) => f.run(x), (L[j]! + R[j]!) * 0.5) * g * VOX_BUS.gain;
    }
  }
  return { mix, parts, renderMs: performance.now() - t0, audioSeconds: seconds, mostVoices: most };
}
