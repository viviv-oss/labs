// tumut's one drum model for the page: the engine (kit, patterns, chain, tempo) plus what the person is looking at
// (the chosen voice, the cursor, the view). Every view reads this and edits through it, so all four show the same kit
// and pattern. Plain TypeScript; React reads it with useSyncExternalStore (useTumut).
import { useSyncExternalStore } from 'react';
import { DrumMachine, type StepEvent } from '../synths/drums/engine';
import { QWERTY, gmVoice } from '../synths/drums/gm';
import { MODEL_NAMES, PARAMS } from '../synths/drums/params';
import { type Pattern, stepSeconds } from '../synths/drums/sequencer';
import { fromUnit, levelOf, patternToText, textToPattern, toUnit, velLevel, VOICE_IDS, withChance, withLevel, withRatchet, type VoiceId } from './model';

export { MODEL_NAMES, PARAMS, QWERTY, fromUnit, toUnit };

export type View = 'bench' | 'stage' | 'anatomy' | 'text';
export const VIEWS: readonly { id: View; label: string; hint: string }[] = [
  { id: 'bench', label: 'Lane Bench', hint: 'Every voice is a lane of steps and its sound, edited on the same line.' },
  { id: 'stage', label: 'Stage', hint: 'The kit placed on a stereo stage: drag a voice across for pan and toward you for level.' },
  { id: 'anatomy', label: 'Hit Anatomy', hint: 'One voice as its real hit: grab the parts to shape it.' },
  { id: 'text', label: 'Pattern Text', hint: 'The pattern as text, written in a keyboard-first tracker.' },
];
const VIEW_KEY = 'tumut.view';

export interface Cursor { row: number; col: number; field: number }

export class TumutStore {
  readonly engine: DrumMachine;
  private subs = new Set<() => void>();
  private rev = 0;
  /** What the views show. */
  view: View = 'bench';
  selected: VoiceId = 'kick';
  /** The pattern being edited (A or B). */
  edit = 'A';
  playing = false;
  /** The step lit now in the edited pattern, or null when another pattern is playing or the transport is stopped. */
  playhead: number | null = null;
  cursor: Cursor = { row: 0, col: 0, field: 0 };
  /** The computer keys play voices (they are the grid's letters otherwise). */
  playKeys = false;
  /** Playing a voice makes it the chosen one. */
  follow = true;
  /** Hits played while the transport runs are written into the pattern. */
  armed = false;
  /** Voices that just sounded (a short flash), and how many hits each has played this session (for Reduce Motion). */
  lit = new Set<VoiceId>();
  hits: Record<string, number> = {};
  /** The last thing changed, in words, for a screen reader. */
  said = '';
  /** The page's hook for a hit the person played (capture records it as a GM note). */
  onPlay: ((v: VoiceId, vel: number) => void) | null = null;
  private stepAt = 0;
  private timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(engine: DrumMachine = new DrumMachine(), view: View = 'bench') {
    this.engine = engine;
    this.view = view;
    this.edit = engine.seq.chain[0] ?? 'A';
  }

  /** Listen to the engine (the transport's steps and every hit). The page calls this when it mounts, dispose() when it goes. */
  attach(): void {
    const engine = this.engine;
    engine.onStep = (e: StepEvent) => { this.playhead = e.pattern === this.edit ? e.step : null; this.stepAt = performance.now(); this.emit(); };
    engine.onHit = (v, _vel, delay) => {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.hits[v] = (this.hits[v] ?? 0) + 1;
        this.lit = new Set(this.lit).add(v);
        this.emit();
        const off = setTimeout(() => { this.timers.delete(off); const n = new Set(this.lit); n.delete(v); this.lit = n; this.emit(); }, 110);
        this.timers.add(off);
      }, Math.max(0, delay * 1000));
      this.timers.add(t);
    };
  }

  // ---- reading (useSyncExternalStore) ----
  subscribe = (f: () => void): (() => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snapshot = (): number => this.rev;
  emit(): void { this.rev++; for (const f of this.subs) f(); }
  dispose(): void { this.engine.allOff(); this.engine.onStep = null; this.engine.onHit = null; for (const t of this.timers) clearTimeout(t); this.timers.clear(); }

  get pattern(): Pattern { return this.engine.pattern(this.edit); }
  get names(): string[] { return Object.keys(this.engine.seq.patterns); }
  get chain(): string[] { return this.engine.seq.chain; }
  get settings() { return this.engine.seq.settings; }
  param = (id: string): number => this.engine.getParam(id);
  /** The values of every param, as the renderer and the views read them. */
  values(): Record<string, number> { return Object.fromEntries(PARAMS.map((p) => [p.id, this.engine.getParam(p.id)])); }

  // ---- what the person looks at ----
  setView(v: View): void { this.view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window */ } this.emit(); }
  select(v: VoiceId): void { this.selected = v; this.cursor = { ...this.cursor, col: VOICE_IDS.indexOf(v) }; this.emit(); }
  setCursor(c: Cursor): void { this.cursor = c; this.selected = VOICE_IDS[c.col] ?? this.selected; this.emit(); }
  setEdit(name: string): void { this.edit = name; this.cursor = { ...this.cursor, row: Math.min(this.cursor.row, this.pattern.length - 1) }; this.emit(); }
  setPlayKeys(on: boolean): void { this.playKeys = on; this.emit(); }
  setFollow(on: boolean): void { this.follow = on; this.emit(); }
  setArmed(on: boolean): void { this.armed = on; this.emit(); }

  // ---- the sound ----
  setParam(id: string, v: number): void { this.engine.setParam(id, v); this.emit(); }
  nudge(id: string, direction: number, fine = false): void {
    const spec = PARAMS.find((p) => p.id === id);
    if (!spec) return;
    const cur = this.engine.getParam(id);
    const step = fine ? 0.01 : 0.05;
    this.setParam(id, spec.curve === 'log' ? fromUnit(spec, toUnit(spec, cur) + direction * step) : Math.min(spec.max, Math.max(spec.min, cur + direction * step * (spec.max - spec.min))));
  }
  loadKit(name: string): void { this.engine.loadKit(name); this.edit = this.engine.seq.chain[0] ?? 'A'; this.playhead = null; this.said = `Kit ${name}`; this.emit(); }

  // ---- the pattern ----
  /** Set one step's level (0 off .. 4 accent). Chance and ratchet stay. */
  setLevel(v: VoiceId, i: number, level: number): void {
    const s = this.pattern.lanes[v]?.[i];
    if (!s) return;
    this.engine.setStep(this.edit, v, i, withLevel(s, level));
    this.say(v, i);
  }
  cycleLevel(v: VoiceId, i: number): void {
    const s = this.pattern.lanes[v]?.[i];
    if (s) this.setLevel(v, i, (levelOf(s) + 1) % 5);
  }
  /** Chance digit: 0 always, 1..9 is 10..90 %. */
  setChance(v: VoiceId, i: number, digit: number): void {
    const s = this.pattern.lanes[v]?.[i];
    if (!s) return;
    this.engine.setStep(this.edit, v, i, withChance(s, digit));
    this.say(v, i);
  }
  setRatchet(v: VoiceId, i: number, n: number): void {
    const s = this.pattern.lanes[v]?.[i];
    if (!s) return;
    this.engine.setStep(this.edit, v, i, withRatchet(s, n));
    this.say(v, i);
  }
  private say(v: VoiceId, i: number): void {
    const s = this.pattern.lanes[v]![i]!;
    const c = Math.round(s.prob * 10);
    this.said = `${v} step ${i + 1}: ${['off', 'ghost', 'soft', 'hit', 'accent'][levelOf(s)]}${s.vel > 0 ? `, chance ${c >= 10 ? 'always' : `${c * 10} %`}, ratchet ${s.ratchet}` : ''}`;
    this.emit();
  }
  setLength(n: 16 | 32): void { this.engine.setLength(this.edit, n); this.cursor = { ...this.cursor, row: Math.min(this.cursor.row, n - 1) }; this.emit(); }
  setChain(chain: string[]): void { this.engine.setChain(chain); this.emit(); }
  setBpm(v: number): void { this.engine.setBpm(v); this.emit(); }
  setSwing(v: number): void { this.engine.setSwing(v); this.emit(); }
  setAccent(v: number): void { this.engine.setAccent(v); this.emit(); }
  mute(v: VoiceId, on: boolean): void { this.engine.mute(v, on); this.emit(); }

  /** The edited pattern as text. */
  text(): string { return patternToText(this.pattern); }
  /** Replace the edited pattern with text (the same length rules as the engine). Returns an error in words, or null. */
  applyText(text: string): string | null {
    try {
      const p = textToPattern(this.edit, text);
      this.engine.seq.patterns[this.edit] = p;
      this.said = `Pattern ${this.edit} set from text`;
      this.cursor = { ...this.cursor, row: Math.min(this.cursor.row, p.length - 1) };
      this.emit();
      return null;
    } catch (e) { return e instanceof Error ? e.message : String(e); }
  }

  // ---- playing ----
  toggle(): void {
    if (this.engine.playing) { this.engine.stop(); this.playing = false; this.playhead = null; }
    else { this.engine.play(); this.playing = true; }
    this.emit();
  }
  stopAll(): void { this.engine.allOff(); this.playing = false; this.playhead = null; this.emit(); }

  /** Play a voice now (pad, key or MIDI). With follow on it becomes the chosen voice; with record armed and the transport
   *  running the hit is written at the nearest sixteenth; stopped, in Pattern Text, at the cursor (then the cursor moves down). */
  hit(v: VoiceId, vel = 0.8, audible = true): void {
    if (audible) { this.engine.trigger(v, undefined, vel); this.onPlay?.(v, vel); }
    if (this.follow) { this.selected = v; this.cursor = { ...this.cursor, col: VOICE_IDS.indexOf(v) }; }
    if (this.armed) {
      const level = velLevel(vel);
      if (this.playing && this.playhead !== null) {
        const dur = stepSeconds(this.settings.bpm) * 1000;
        const next = performance.now() - this.stepAt > dur / 2 ? 1 : 0;
        this.setLevel(v, (this.playhead + next) % this.pattern.length, level);
      } else if (!this.playing && this.view === 'text') {
        this.setLevel(v, this.cursor.row, level);
        this.cursor = { ...this.cursor, row: (this.cursor.row + 1) % this.pattern.length };
      }
    }
    this.emit();
  }
  /** A MIDI note on the General MIDI drum map. Returns the voice it played, or null. */
  note(note: number, velocity01: number): VoiceId | null {
    const v = gmVoice(note);
    if (v) this.hit(v, velocity01);
    return v;
  }
}

/** The store for a component tree (re-renders on every change). */
export function useTumut(t: TumutStore): TumutStore {
  useSyncExternalStore(t.subscribe, t.snapshot, t.snapshot);
  return t;
}

export function savedView(): View {
  try { const v = localStorage.getItem(VIEW_KEY); if (VIEWS.some((x) => x.id === v)) return v as View; } catch { /* none */ }
  return 'bench';
}
