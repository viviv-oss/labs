// Pieces every tumut view shares: the transport bar, the voice's controls, the pads, and the chosen voice's step,
// chance and ratchet rows. Every control is maia-ui's; this file only wires them to the one drum model.
import { createContext, useContext, type KeyboardEvent, type PointerEvent } from 'react';
import {
  Chip, ChipRow, ControlGrid, Keycap, NumberField, Param, PillButton, PlayButton, Segmented, Select, Slider, StepPads, Toggle,
  type StepLane,
} from 'maia-ui';
import { KEY_FOR } from '../synths/drums/gm';
import { fmtParam, GLYPHS, levelOf, LEVEL_NAMES, stepWords, VOICE_IDS, VOICE_LABELS, VOICE_SHORT, chanceDigit, type VoiceId } from './model';
import { MODEL_NAMES, PARAMS, fromUnit, toUnit, type TumutStore, useTumut } from './store';

export const TumutCtx = createContext<TumutStore | null>(null);
export function useT(): TumutStore {
  const t = useContext(TumutCtx);
  if (!t) throw new Error('tumut: no store');
  return useTumut(t);
}

/** Voice colours for the lit pads (a lane keeps its colour in every view). */
export const COLORS: Record<VoiceId, string> = {
  kick: '#e86f5a', snare: '#e8b65a', clap: '#e8d75a', rim: '#b9e85a', chh: '#5ae8c4', ohh: '#5ac4e8', tomL: '#8c7ae8', tomM: '#a77ae8',
  tomH: '#c27ae8', cow: '#e87ab5', crash: '#7ab0e8', ride: '#7ad0e8', tex: '#9a9a9a',
};

const specOf = (id: string) => PARAMS.find((p) => p.id === id);

/** One parameter as a maia-ui Param (log params move on a log curve). */
export function Ctl({ id, label, variant }: { id: string; label?: string; variant?: 'slider' }) {
  const t = useT();
  const spec = specOf(id);
  if (!spec) return null;
  const v = t.param(id);
  const log = spec.curve === 'log';
  return (
    <Param variant={variant} label={label ?? spec.label} min={log ? 0 : spec.min} max={log ? 1 : spec.max} step={log ? 0.001 : spec.step}
      value={log ? toUnit(spec, v) : v} defaultValue={log ? toUnit(spec, spec.default) : spec.default}
      format={(x) => fmtParam(id, log ? fromUnit(spec, x) : x)} onChange={(x) => t.setParam(id, log ? fromUnit(spec, x) : x)} effects={false} />
  );
}

/** The ids a voice's controls hold: its six, plus the kick's punch and click or the snare's snap. */
export const voiceIds = (v: VoiceId): string[] => PARAMS.filter((p) => p.id.startsWith(`${v}.`)).map((p) => p.id);

export function VoiceControls({ v, columns = 3, title }: { v: VoiceId; columns?: 2 | 3 | 4; title?: string }) {
  return (
    <ControlGrid display="dial" columns={columns} title={title ?? VOICE_LABELS[v]} toggle={false}>
      {voiceIds(v).map((id) => <Ctl key={id} id={id} />)}
    </ControlGrid>
  );
}

export function MixControls() {
  return (
    <div className="tm-mix">
      <Ctl id="mix.drive" label="Kit drive" />
      <Ctl id="mix.crush" label="Crush" />
    </div>
  );
}

/** The transport: play, tempo, swing, accent, pattern A/B with its length, the chain, the kit and its machine model. */
export function Transport({ chain = true, kit = true, accent = true }: { chain?: boolean; kit?: boolean; accent?: boolean }) {
  const t = useT();
  const s = t.settings;
  const kitDef = t.engine.kit;
  const names = t.names;
  return (
    <div className="tm-bar" role="group" aria-label="Transport">
      <PlayButton playing={t.playing} stopKind="stop" onClick={() => t.toggle()} label={{ play: 'Play pattern', stop: 'Stop pattern' }} />
      <NumberField label="Tempo" value={Math.round(s.bpm)} min={40} max={300} onChange={(v) => t.setBpm(v)} />
      <div className="tm-slider"><Slider label="Swing" value={s.swing} min={0.5} max={0.75} step={0.01} defaultValue={kitDef.swing} display={`${Math.round(s.swing * 100)} %`} onChange={(v) => t.setSwing(v)} effects={false} /></div>
      {accent ? <div className="tm-slider"><Slider label="Accent" value={s.accent} min={0} max={1} step={0.01} defaultValue={0.25} display={`+${Math.round(s.accent * 100)} %`} onChange={(v) => t.setAccent(v)} effects={false} /></div> : null}
      <Segmented label="Pattern" value={t.edit} options={names.map((n) => ({ value: n, label: n }))} onChange={(n) => t.setEdit(n)} />
      <Segmented label="Steps" value={String(t.pattern.length)} options={[{ value: '16', label: '16' }, { value: '32', label: '32' }]} onChange={(n) => t.setLength(Number(n) as 16 | 32)} />
      {chain ? <Chain /> : null}
      {kit ? (
        <>
          <Select label="Kit" layout="stack" value={kitDef.name} options={t.engine.kits.map((k) => ({ value: k.name, label: k.name }))} onChange={(n) => t.loadKit(n)} />
          <Select label="Model" layout="stack" value={String(t.param('mix.model'))} options={MODEL_NAMES.map((m, i) => ({ value: String(i), label: m }))} onChange={(n) => t.setParam('mix.model', Number(n))} />
        </>
      ) : null}
    </div>
  );
}

/** The chain as chips: press one to flip it between the patterns; add or take away the last. */
export function Chain() {
  const t = useT();
  const chain = t.chain, names = t.names;
  const next = (p: string) => names[(names.indexOf(p) + 1) % names.length] ?? p;
  return (
    <div className="tm-chain" role="group" aria-label="Chain, played in order">
      <ChipRow>
        {chain.map((p, i) => <Chip key={i} label={`${p}`} active={p === t.edit} onClick={() => { const c = [...chain]; c[i] = next(p); t.setChain(c); }} />)}
        <Chip label="+" onClick={() => t.setChain([...chain, chain[chain.length - 1] ?? 'A'])} />
        {chain.length > 1 ? <Chip label="−" onClick={() => t.setChain(chain.slice(0, -1))} /> : null}
      </ChipRow>
    </div>
  );
}

/** How the kit is played: computer keys, record, follow. */
export function PlayOptions() {
  const t = useT();
  return (
    <div className="tm-options" role="group" aria-label="Playing">
      <Toggle label="Play keys" description="Z–M drums, A–H metals" checked={t.playKeys} onChange={(on) => t.setPlayKeys(on)} />
      <Toggle label="Record" description="Hits you play are written in" checked={t.armed} onChange={(on) => t.setArmed(on)} />
      <Toggle label="Follow" description="A voice you play is chosen" checked={t.follow} onChange={(on) => t.setFollow(on)} />
    </div>
  );
}

/** Pads that play the kit. Velocity follows where the pointer lands (low on the pad is harder), or the pen's pressure. */
export function Pads({ grid = false, reduced = false }: { grid?: boolean; reduced?: boolean }) {
  const t = useT();
  const press = (v: VoiceId, e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    const vel = e.pressure > 0 && e.pointerType === 'pen' ? e.pressure : 0.55 + 0.45 * Math.min(1, Math.max(0, (e.clientY - r.top) / (r.height || 1)));
    t.hit(v, vel);
  };
  const key = (v: VoiceId, e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); t.hit(v, e.shiftKey ? 1 : 0.8); }
  };
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!grid) return;
    const cols = 4;
    const cur = (e.target as HTMLElement).closest<HTMLElement>('[data-pad-voice]')?.dataset.padVoice as VoiceId | undefined;
    if (!cur) return;
    const i = VOICE_IDS.indexOf(cur);
    const to = ({ ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols, ArrowDown: i + cols } as Record<string, number>)[e.key];
    if (to === undefined || to < 0 || to >= VOICE_IDS.length) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-pad-voice="${VOICE_IDS[to]}"]`)?.focus();
  };
  return (
    <div className={grid ? 'tm-pads tm-pads-grid' : 'tm-pads'} role="group" aria-label="Pads: press to play and choose a voice" onKeyDown={arrows}>
      {VOICE_IDS.map((v) => (
        <PillButton key={v} size="sm" data-pad-voice={v} data-lit={t.lit.has(v) || undefined} pressed={v === t.selected}
          aria-label={`${VOICE_LABELS[v]}, select and play, key ${KEY_FOR[v].toUpperCase()}`}
          onPointerDown={(e) => press(v, e)} onKeyDown={(e) => key(v, e)}>
          <Keycap>{KEY_FOR[v].toUpperCase()}</Keycap>
          <span className="tm-pad-name">{grid ? VOICE_LABELS[v] : VOICE_SHORT[v]}</span>
          {reduced && (t.hits[v] ?? 0) > 0 ? <span className="tm-count" aria-hidden="true">×{t.hits[v]}</span> : null}
        </PillButton>
      ))}
    </div>
  );
}

/** Keys on a focused pad: . g o x X set the level, - and 1 to 9 the chance, 2 to 4 the ratchet (the row says which). */
export function stepKeys(t: TumutStore, voiceAt: (lane: number) => VoiceId, rows: 'voices' | 'voice') {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (t.playKeys || e.metaKey || e.ctrlKey || e.altKey) return;
    const pad = (e.target as HTMLElement).closest<HTMLElement>('[data-pad]')?.dataset.pad;
    if (!pad) return;
    const [li, si] = pad.split('-').map(Number) as [number, number];
    const v = voiceAt(li);
    const kind = rows === 'voices' ? 'hits' : (['hits', 'chance', 'ratchet'] as const)[li];
    const g = GLYPHS.indexOf(e.key as (typeof GLYPHS)[number]);
    if (kind === 'hits' && g >= 0) { e.preventDefault(); t.setLevel(v, si, g); }
    else if (kind === 'hits' && e.key === 'Backspace') { e.preventDefault(); t.setLevel(v, si, 0); }
    else if (kind === 'chance' && /^[-0-9]$/.test(e.key)) { e.preventDefault(); t.setChance(v, si, e.key === '-' ? 0 : Number(e.key)); }
    else if (kind === 'ratchet' && /^[1-4]$/.test(e.key)) { e.preventDefault(); t.setRatchet(v, si, Number(e.key)); }
  };
}

/** The chosen voice's hits, chance and ratchet as three rows of pads, with the same row as text beside it. */
export function VoiceSteps({ v, size = 24 }: { v: VoiceId; size?: number }) {
  const t = useT();
  const lane = t.pattern.lanes[v];
  const cycle = (lane: string, i: number) => {
    const s = t.pattern.lanes[v]![i]!;
    if (lane === 'hits') t.cycleLevel(v, i);
    else if (s.vel <= 0) return;
    else if (lane === 'chance') t.setChance(v, i, (chanceDigit(s) + 1) % 10);
    else t.setRatchet(v, i, (s.ratchet % 4) + 1);
  };
  const rows: StepLane[] = [
    { id: 'hits', label: 'Hits', steps: lane.map((s) => levelOf(s) / 4), color: COLORS[v] },
    { id: 'chance', label: 'Chance', steps: lane.map((s) => (s.vel > 0 && chanceDigit(s) ? chanceDigit(s) / 9 : 0)) },
    { id: 'ratchet', label: 'Ratchet', steps: lane.map((s) => (s.vel > 0 && s.ratchet > 1 ? (s.ratchet - 1) / 3 : 0)) },
  ];
  return (
    <div className="tm-voicesteps" onKeyDown={stepKeys(t, () => v, 'voice')}>
      <StepPads label={`${VOICE_LABELS[v]}: steps, chance and ratchet. Keys: . g o x X, - 1 to 9, 2 to 4`} lanes={rows} size={size} playhead={t.playhead} beat={4} onToggle={cycle} />
      <code className="tm-glyphline" aria-label={`${VOICE_LABELS[v]} as text`}>
        {lane.map((s) => GLYPHS[levelOf(s)]).join('')}<br />
        {lane.map((s) => (s.vel > 0 && chanceDigit(s) ? chanceDigit(s) : '-')).join('')}<br />
        {lane.map((s) => (s.vel > 0 && s.ratchet > 1 ? s.ratchet : '-')).join('')}
      </code>
    </div>
  );
}

/** Screen-reader line: what changed last, and the step the cursor is on. */
export function Said() {
  const t = useT();
  const s = t.pattern.lanes[t.selected]?.[t.cursor.row];
  return (
    <p className="tm-sr" aria-live="polite">
      {t.said || (s ? stepWords(t.selected, t.cursor.row, s) : '')}
    </p>
  );
}
export { LEVEL_NAMES };
