// tumut's four views over one drum model: Lane Bench (the default), Stage, Hit Anatomy and Pattern Text. They share the
// store, so the kit, the pattern and the chosen voice are the same in all of them. Every control is maia-ui's.
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Badge, Collapsible, ControlGrid, GlassCard, PillButton, SectionHead, Select, Sheet, SheetSection, SongMap, StepPads, TrackerGrid, type GridPos,
} from 'maia-ui';
import {
  GLYPHS, LEVEL_NAMES, cellChars, levelOf, stepWords, VOICE_IDS, VOICE_LABELS, VOICE_SHORT, fmtParam, type VoiceId,
} from './model';
import { COLORS, Ctl, MixControls, Pads, PlayOptions, Transport, VoiceControls, VoiceSteps, stepKeys, useT, voiceIds } from './parts';
import { HitAnatomy, Stage, TailSpark, WeightRuler } from './visuals';

const FIELDS = [{ id: 'vel', label: 'Level', width: 1 }, { id: 'ch', label: 'Chance', width: 1 }, { id: 'rat', label: 'Ratchet', width: 1 }];

/** A sheet over the page that holds one voice's every control. */
function Overlay({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="tm-overlay" role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <Sheet title={title} eyebrow="tumut" onClose={onClose}>{children}</Sheet>
    </div>
  );
}

// ---- A. Lane Bench ----
export function LaneBench({ reduced }: { reduced: boolean }) {
  const t = useT();
  const v = t.selected;
  const lanes = VOICE_IDS.map((id) => ({
    id, label: VOICE_SHORT[id], color: COLORS[id], muted: t.engine.seq.muted.has(id),
    steps: t.pattern.lanes[id].map((s) => levelOf(s) / 4),
  }));
  const choose = (e: { target: EventTarget }) => {
    const pad = (e.target as HTMLElement).closest<HTMLElement>('[data-pad]')?.dataset.pad;
    const id = pad ? VOICE_IDS[Number(pad.split('-')[0])] : undefined;
    if (id && id !== t.selected) t.select(id);
  };
  return (
    <div className="tm-view tm-bench">
      <Transport />
      <div className="tm-bar tm-bar-quiet">
        <MixControls />
        <PlayOptions />
      </div>
      <div className="tm-bench-grid" style={{ ['--tm-rows' as string]: VOICE_IDS.length }}>
        <div className="tm-col" role="group" aria-label="Voices: choose one">
          {VOICE_IDS.map((id) => (
            <PillButton key={id} size="sm" pressed={id === v} data-lit={(!reduced && t.lit.has(id)) || undefined} onClick={() => t.select(id)}
              aria-label={`${VOICE_LABELS[id]}, level ${fmtParam(`${id}.level`, t.param(`${id}.level`))}, choose voice`}>
              <span className="tm-dim">{reduced && (t.hits[id] ?? 0) > 0 ? `×${t.hits[id]}` : fmtParam(`${id}.level`, t.param(`${id}.level`))}</span>
            </PillButton>
          ))}
        </div>
        <div className="tm-steps" onKeyDown={stepKeys(t, (li) => VOICE_IDS[li]!, 'voices')} onFocusCapture={choose}>
          <StepPads label={`Pattern ${t.edit}, ${VOICE_IDS.length} lanes. A pad cycles off, ghost, soft, hit, accent. Keys: . g o x X`} lanes={lanes} size={26}
            playhead={t.playhead} beat={4} onToggle={(lane, i) => { t.select(lane as VoiceId); t.cycleLevel(lane as VoiceId, i); }} />
        </div>
        <div className="tm-col tm-glyphs" aria-hidden="true">
          {VOICE_IDS.map((id) => <code key={id}>{t.pattern.lanes[id].map((s) => GLYPHS[levelOf(s)]).join('')}</code>)}
        </div>
        <div className="tm-col" aria-label="Tails: each voice's decay, tone, drive and tune drawn small">
          {VOICE_IDS.map((id) => <TailSpark key={id} t={t} v={id} />)}
        </div>
      </div>
      <GlassCard variant="panel" className="tm-drawer">
        <SectionHead title={`${VOICE_LABELS[v]}`} meta=". off · g ghost · o soft · x hit · X accent" />
        <div className="tm-drawer-row">
          <VoiceControls v={v} columns={4} title={`${VOICE_LABELS[v]} sound`} />
          <Collapsible key={v} title={`${VOICE_LABELS[v]} chance and ratchet`} defaultOpen><VoiceSteps v={v} size={20} /></Collapsible>
        </div>
      </GlassCard>
    </div>
  );
}

// ---- B. Stage ----
export function StageView({ reduced }: { reduced: boolean }) {
  const t = useT();
  const v = t.selected;
  const [open, setOpen] = useState<VoiceId | null>(null);
  const overview = VOICE_IDS.map((id) => ({
    id, label: VOICE_SHORT[id], color: COLORS[id], muted: id !== v, steps: t.pattern.lanes[id].map((s) => levelOf(s) / 4),
  }));
  return (
    <div className="tm-view tm-stageview">
      <Transport chain={false} />
      <div className="tm-stage-main">
        <div className="tm-stagewrap">
          <Stage t={t} reduced={reduced} onOpen={(id) => setOpen(id)} />
          <div className="tm-corner"><MixControls /></div>
        </div>
        <GlassCard variant="panel" className="tm-insp">
          <Select label="Voice" layout="stack" value={v} options={VOICE_IDS.map((id) => ({ value: id, label: VOICE_LABELS[id] }))} onChange={(id) => t.select(id as VoiceId)} />
          <ControlGrid display="dial" columns={2} toggle={false} title={VOICE_LABELS[v]}>
            {['pan', 'level', 'tune', 'decay'].map((k) => <Ctl key={k} id={`${v}.${k}`} />)}
          </ControlGrid>
          <PillButton onClick={() => setOpen(v)}>All {VOICE_LABELS[v]} controls</PillButton>
          <p className="tm-dim">Drag a voice: across is pan, toward you is louder. Shift drag is tune, Alt drag is drive, drag the edge for decay.</p>
        </GlassCard>
      </div>
      <div className="tm-stage-bottom">
        <div>
          <SectionHead title="Whole pattern" meta="press a lane to choose its voice" />
          <StepPads label={`Pattern ${t.edit} overview: press a pad to choose its voice`} lanes={overview} size={11} playhead={t.playhead} beat={4} onToggle={(lane) => t.select(lane as VoiceId)} />
        </div>
        <div><SectionHead title={`${VOICE_LABELS[v]} steps`} /><VoiceSteps v={v} /></div>
      </div>
      {open ? <Overlay title={`${VOICE_LABELS[open]} controls`} onClose={() => setOpen(null)}><SheetSection title="Sound"><VoiceControls v={open} columns={3} title={VOICE_LABELS[open]} /></SheetSection></Overlay> : null}
    </div>
  );
}

// ---- C. Hit Anatomy ----
export function AnatomyView() {
  const t = useT();
  const v = t.selected;
  const [all, setAll] = useState(false);
  const lanes = VOICE_IDS.map((id) => ({ id, label: VOICE_SHORT[id], color: COLORS[id], steps: t.pattern.lanes[id].map((s) => levelOf(s) / 4) }));
  return (
    <div className="tm-view tm-anatview">
      <div className="tm-anat-main">
        <GlassCard variant="panel" className="tm-anat-pads">
          <Pads grid />
          <Select label="Kit" layout="stack" value={t.engine.kit.name} options={t.engine.kits.map((k) => ({ value: k.name, label: k.name }))} onChange={(n) => t.loadKit(n)} />
          <PillButton onClick={() => setAll(true)}>All lanes</PillButton>
        </GlassCard>
        <div className="tm-anat-draw"><HitAnatomy t={t} v={v} /></div>
        <GlassCard variant="panel" className="tm-anat-side">
          <ControlGrid display="dial" columns={2} toggle={false} title={`${VOICE_LABELS[v]}: every control`}>
            {voiceIds(v).map((id) => <Ctl key={id} id={id} />)}
          </ControlGrid>
        </GlassCard>
      </div>
      <Transport chain={false} kit={false} accent={false} />
      <div className="tm-anat-bottom">
        <VoiceSteps v={v} size={22} />
        <MixControls />
        <PlayOptions />
      </div>
      {all ? (
        <Overlay title="All lanes" onClose={() => setAll(false)}>
          <div onKeyDown={stepKeys(t, (li) => VOICE_IDS[li]!, 'voices')}>
            <StepPads label={`Pattern ${t.edit}, all lanes`} size={18} lanes={lanes} playhead={t.playhead} onToggle={(lane, i) => { t.select(lane as VoiceId); t.cycleLevel(lane as VoiceId, i); }} />
          </div>
        </Overlay>
      ) : null}
    </div>
  );
}

// ---- D. Pattern Text ----
export function TextView() {
  const t = useT();
  const v = t.selected;
  const rows = t.pattern.length;
  const wrap = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(34);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useLayoutEffect(() => { const h = wrap.current?.querySelector<HTMLElement>('.tg-head')?.offsetHeight; if (h && h !== headH) setHeadH(h); });

  const cur: GridPos = { row: Math.min(t.cursor.row, rows - 1), col: t.cursor.col, field: t.cursor.field };
  const go = (p: GridPos) => t.setCursor({ row: ((p.row % rows) + rows) % rows, col: Math.min(VOICE_IDS.length - 1, Math.max(0, p.col)), field: p.field });
  const advance = () => go({ ...cur, row: cur.row + 1 });
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.altKey) return;
    const k = e.key;
    const jump = e.ctrlKey ? { bar: 4, voice: 1 } : { bar: 1, voice: 1 };
    const moves: Record<string, GridPos> = {
      ArrowUp: { ...cur, row: cur.row - jump.bar }, ArrowDown: { ...cur, row: cur.row + jump.bar },
      ArrowLeft: { ...cur, col: cur.col - jump.voice }, ArrowRight: { ...cur, col: cur.col + jump.voice },
    };
    if (moves[k]) { e.preventDefault(); go(moves[k]!); return; }
    if (k === 'Tab') { e.preventDefault(); go({ ...cur, field: Math.min(2, Math.max(0, cur.field + (e.shiftKey ? -1 : 1))) }); return; }
    if (e.ctrlKey) return;
    if (t.playKeys) return; // the computer keys play voices in Play keys mode
    if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); if (cur.field === 0) t.setLevel(v, cur.row, 0); else if (cur.field === 1) t.setChance(v, cur.row, 0); else t.setRatchet(v, cur.row, 1); return; }
    if (cur.field === 0 && GLYPHS.includes(k as (typeof GLYPHS)[number])) { e.preventDefault(); t.setLevel(v, cur.row, GLYPHS.indexOf(k as (typeof GLYPHS)[number])); advance(); }
    else if (cur.field === 1 && /^[-0-9]$/.test(k)) { e.preventDefault(); t.setChance(v, cur.row, k === '-' ? 0 : Number(k)); advance(); }
    else if (cur.field === 2 && /^[1-4]$/.test(k)) { e.preventDefault(); t.setRatchet(v, cur.row, Number(k)); advance(); }
  };
  const apply = () => { const err = t.applyText(draft ?? t.text()); setError(err); if (!err) setDraft(null); };
  const text = draft ?? t.text();
  const s = t.pattern.lanes[v]![cur.row]!;
  const chainValues = t.chain.map((p) => (p === t.edit ? 1 : 0.5));
  return (
    <div className="tm-view tm-text">
      <Transport chain={false} />
      <div className="tm-bar tm-bar-quiet"><MixControls /><PlayOptions /></div>
      <div className="tm-text-main">
        <div className="tm-text-left">
          <SectionHead title="Chain" />
          <SongMap label={`Pattern chain: ${t.chain.join(' ')}`} height={44} lanes={[{ label: 'Chain', values: chainValues }]} playhead={null}
            onSeek={(u) => { const p = t.chain[Math.min(t.chain.length - 1, Math.floor(u))]; if (p) t.setEdit(p); }} />
          <p className="tm-dim">{t.chain.join(' ')}</p>
          <SectionHead title="Swing and weight" />
          <div style={{ marginTop: 0 }}><WeightRuler t={t} rowH={32} headH={headH} w={112} /></div>
        </div>
        <div className="tm-text-grid" ref={wrap}>
          <TrackerGrid label={`Pattern ${t.edit}: type . g o x X, then chance - or 1 to 9, then ratchet 1 to 4. Tab moves between the three.`}
            rows={rows} centred={false} height={32 * 16 + headH + 4} beat={4} bar={16} editing
            columns={VOICE_IDS.map((id) => ({ id, label: VOICE_SHORT[id], sub: VOICE_LABELS[id], color: COLORS[id], muted: t.engine.seq.muted.has(id) }))}
            fields={FIELDS} cell={(row, col) => cellChars(t.pattern.lanes[VOICE_IDS[col]!]![row]!)}
            cursor={cur} playRow={t.playhead} onCursor={go} onKeyDown={key} rowLabel={(r) => String(r + 1).padStart(2, '0')} />
          <p className="tm-dim">{stepWords(v, cur.row, s)} <Badge>{LEVEL_NAMES[levelOf(s)]}</Badge></p>
        </div>
        <GlassCard variant="panel" className="tm-insp">
          <VoiceControls v={v} columns={2} title={`${VOICE_LABELS[v]} column`} />
          <p className="tm-dim">Level {fmtParam(`${v}.level`, t.param(`${v}.level`))} weighs every hit in this column on the ruler.</p>
        </GlassCard>
      </div>
      <GlassCard variant="panel" className="tm-textbox">
        <SectionHead title={`Pattern ${t.edit} as text`} meta="edit it here and apply, or type in the grid" />
        <textarea className="tm-textarea" aria-label={`Pattern ${t.edit} as text`} spellCheck={false} rows={Math.min(14, Math.max(4, text.split('\n').length))}
          value={text} onChange={(e) => { setDraft(e.target.value); setError(null); }} />
        <div className="tm-row">
          <PillButton onClick={apply} disabled={draft === null}>Apply text</PillButton>
          <PillButton onClick={() => { setDraft(null); setError(null); }} disabled={draft === null}>Revert</PillButton>
          <PillButton onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? 'Copied' : 'Copy'}</PillButton>
          {error ? <span className="tm-error" role="alert">{error}</span> : null}
        </div>
      </GlassCard>
    </div>
  );
}
