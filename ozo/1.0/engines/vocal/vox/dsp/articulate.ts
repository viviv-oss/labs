// Articulation (SPEC.md section 5): note events with syllables become keyframes (time, F1..F5, levels) and plosive
// bursts. `keyframes` is the offline rule, line for line with the reference. `liveOnset` and `liveTail` split the
// same rule for live notes whose length is unknown at note-on (SPEC 11): the onset and vowels start at note-on,
// the coda and release start at note-off.
import { CONSONANTS, type ExtraVowels, sizeScale, syllable, vowelF } from './data';
import type { Consonant, NoteEvent, VoiceParams } from './types';

/** Level slots in a keyframe. */
export const AV = 0, AH = 1, AF = 2, FC = 3, FBW = 4, NASAL = 5, NZ = 6;
export const N_LEVELS = 7;
export const REST: readonly number[] = [0, 0, 0, 5000, 3000, 0, 1000];

export interface Keyframe { t: number; F: number[]; lv: number[] }
export interface Burst { t: number; fc: number; bw: number; ms: number; level: number }

interface Ctx { sc: number[]; fs: number; speed: number; breath: number; vnas: number; att: number; rel: number; extra?: ExtraVowels }

function ctxOf(p: VoiceParams, extra?: ExtraVowels): Ctx {
  return {
    sc: sizeScale(p.size, p.throat), fs: 2 ** (p.formant_shift / 12), speed: p.consonant_speed, breath: p.breath,
    vnas: p.vowel_nasal, att: p.attack_ms / 1000, rel: p.release_ms / 1000, extra,
  };
}

const vf = (v: string, c: Ctx): number[] => vowelF(v, c.extra).map((f, k) => f * c.sc[k]! * c.fs);

function cons(name: string, c: Ctx, fallback: readonly number[]): { C: Consonant; F: number[]; lv: number[] } {
  const C = CONSONANTS[name]!;
  const F = C.F ? C.F.map((f, k) => f * c.sc[k]! * c.fs) : [...fallback];
  const lv = [C.av ?? 0, C.ah ?? 0, C.af ?? 0, C.fc ?? 5000, C.bw ?? 3000, C.nasal ?? 0, C.nz ?? 1000];
  return { C, F, lv };
}

const scVel = (lv: readonly number[], vel: number): number[] => lv.map((v, k) => (k <= AF ? v * vel : v));
const withLv = (lv: readonly number[], set: Record<number, number>): number[] => {
  const o = [...lv];
  for (const [k, v] of Object.entries(set)) o[Number(k)] = v;
  return o;
};
const vowelLv = (c: Ctx, vel: number): number[] => withLv(REST, { [AV]: vel, [AH]: c.breath * vel, [NASAL]: c.vnas });

interface EvOpts { t1: number; cont: boolean; prevF: number[]; withCoda: boolean }

/** Onset and nucleus (and, offline, the coda) of one event. Returns the new prevF. */
function eventKf(e: NoteEvent, o: EvOpts, c: Ctx, kf: Keyframe[], bursts: Burst[]): number[] {
  const t0 = e.t, dur = e.dur, vel = e.vel ?? 1, t1 = o.t1;
  const { onset: on, vowels: vs, coda: co } = syllable(e.syl, c.extra);
  const vF = vs.length ? vf(vs[0]!, c) : null;
  const vLv = vowelLv(c, vel);
  let prevF = o.prevF;
  let cur = t0;
  if (on) {
    const { C, F: cF, lv } = cons(on, c, vF ?? prevF);
    let seg = (C.seg_ms / 1000) * c.speed, tr = (C.trans_ms / 1000) * c.speed, asp = ((C.asp_ms ?? 0) / 1000) * c.speed;
    const k = vs.length ? Math.min(1, (0.6 * dur) / Math.max(seg + tr + asp, 1e-6)) : 1;
    seg *= k; tr *= k; asp *= k;
    const a = Math.min(0.004, seg / 2);
    if (!o.cont) kf.push({ t: t0, F: cF, lv: withLv(lv, { [AV]: 0, [AH]: 0, [AF]: 0 }) });
    kf.push({ t: t0 + a, F: cF, lv: scVel(lv, vel) });
    kf.push({ t: t0 + seg, F: cF, lv: scVel(lv, vel) });
    if (C.burst) bursts.push({ t: t0 + seg, fc: C.burst.fc, bw: C.burst.bw, ms: C.burst.ms * c.speed, level: C.burst.level * vel });
    cur = t0 + seg;
    if (asp > 0) {
      const alv = scVel(withLv(REST, { [AH]: C.ah ?? 0.5 }), vel);
      kf.push({ t: cur + 0.001, F: cF, lv: alv });
      cur += asp;
      kf.push({ t: cur, F: vF ?? cF, lv: alv });
    }
    if (vs.length) {
      cur += tr;
      kf.push({ t: cur, F: vF!, lv: vLv });
    } else {
      kf.push({ t: t1, F: cF, lv: scVel(lv, vel) });
      cur = t1;
    }
  } else if (vs.length) {
    if (!o.cont) kf.push({ t: t0, F: vF!, lv: withLv(vLv, { [AV]: 0, [AH]: 0 }) });
    cur = t0 + (o.cont ? 0.002 : c.att);
    kf.push({ t: cur, F: vF!, lv: vLv });
  }
  let cd = 0;
  if (co && o.withCoda) {
    const { C } = cons(co, c, vF ?? prevF);
    cd = Math.min(((C.seg_ms + C.trans_ms) / 1000) * c.speed, 0.4 * (t1 - t0));
  }
  if (vs.length) {
    const end = Math.max(t1 - cd, cur + 0.001);
    const rem = end - cur;
    if (vs.length === 1) {
      kf.push({ t: end, F: vF!, lv: vLv });
    } else {
      kf.push({ t: cur + 0.4 * rem, F: vF!, lv: vLv });
      for (let j = 1; j < vs.length; j++) kf.push({ t: cur + rem * (0.4 + (0.5 * j) / (vs.length - 1)), F: vf(vs[j]!, c), lv: vLv });
      kf.push({ t: end, F: vf(vs[vs.length - 1]!, c), lv: vLv });
    }
    prevF = vf(vs[vs.length - 1]!, c);
  }
  if (co && o.withCoda) {
    const { F: cF, lv } = cons(co, c, prevF);
    kf.push({ t: t1 - cd * 0.6, F: cF, lv: scVel(lv, vel) });
    kf.push({ t: t1, F: cF, lv: scVel(lv, vel) });
    prevF = cF;
  }
  return prevF;
}

function release(kf: Keyframe[], at: number): void {
  const last = kf[kf.length - 1]!;
  kf.push({ t: at, F: last.F, lv: withLv(last.lv, { [AV]: 0, [AH]: 0, [AF]: 0 }) });
}

/** Times must not go backwards: time = max(time, previous + 1e-6). */
export function forceIncreasing(kf: Keyframe[], last = -1): Keyframe[] {
  for (const k of kf) { k.t = Math.max(k.t, last + 1e-6); last = k.t; }
  return kf;
}

/** The offline rule (SPEC 5.1): every event's keyframes and bursts. */
export function keyframes(events: readonly NoteEvent[], p: VoiceParams, extra?: ExtraVowels): { kf: Keyframe[]; bursts: Burst[] } {
  const c = ctxOf(p, extra);
  const kf: Keyframe[] = [], bursts: Burst[] = [];
  let prevF = vf('ə', c);
  const ev = [...events].sort((a, b) => a.t - b.t);
  ev.forEach((e, i) => {
    const nxt = i + 1 < ev.length ? ev[i + 1]!.t : null;
    const t1 = nxt === null ? e.t + e.dur : Math.min(e.t + e.dur, nxt);
    const on = syllable(e.syl, extra).onset;
    const cont = i > 0 && !!ev[i - 1]!.legato && !on;
    prevF = eventKf(e, { t1, cont, prevF, withCoda: true }, c, kf, bursts);
    const legatoNext = !!e.legato && nxt !== null && nxt - (e.t + e.dur) < 0.005;
    if (!legatoNext) {
      let rEnd = nxt === null ? t1 + c.rel : Math.min(t1 + c.rel, nxt - 0.001);
      rEnd = Math.max(rEnd, t1 + 0.002);
      release(kf, rEnd);
    }
  });
  return { kf: forceIncreasing(kf), bursts };
}

/** The schwa all voices start from. */
export const startF = (p: VoiceParams, extra?: ExtraVowels): number[] => vf('ə', ctxOf(p, extra));

/**
 * Live note-on: the onset and vowel targets, placed as if the note lasted `expect` seconds (SPEC 11); no coda and
 * no release. `cont` is a legato continuation from a held note. Returns the new prevF.
 */
export function liveOnset(e: NoteEvent, expect: number, cont: boolean, prevF: number[], p: VoiceParams,
  kf: Keyframe[], bursts: Burst[], extra?: ExtraVowels): number[] {
  const c = ctxOf(p, extra);
  const ev = { ...e, dur: expect };
  return eventKf(ev, { t1: e.t + expect, cont: cont && !syllable(e.syl, extra).onset, prevF, withCoda: false }, c, kf, bursts);
}

/**
 * Live note-off at `tOff` for a note that started at `t0`: the coda (if the syllable has one) runs from note-off,
 * then the release. `kf` should already be cut at `tOff` (the voice does that). Returns the new prevF.
 */
export function liveTail(syl: string, vel: number, t0: number, tOff: number, prevF: number[], p: VoiceParams, kf: Keyframe[],
  extra?: ExtraVowels, withRelease = true): number[] {
  const c = ctxOf(p, extra);
  const co = syllable(syl, extra).coda;
  let end = tOff;
  if (co) {
    const { C, F: cF, lv } = cons(co, c, prevF);
    const cd = Math.min(((C.seg_ms + C.trans_ms) / 1000) * c.speed, Math.max(0.4 * (tOff - t0), 0.03));
    const lvv = scVel(lv, vel);
    kf.push({ t: tOff + cd * 0.4, F: cF, lv: lvv });
    kf.push({ t: tOff + cd, F: cF, lv: lvv });
    prevF = cF;
    end = tOff + cd;
  }
  if (withRelease && kf.length) release(kf, end + Math.max(c.rel, 0.002));
  return prevF;
}
