// tumut, ozo's synthesized drum machine, on its own page (#/tumut). Four views over one drum model: Lane Bench (the
// default), Stage, Hit Anatomy and Pattern Text, chosen in maia-ui's ContextRail like pipip's modes. The kit, the
// pattern and the chosen voice are the same in all of them. Plays the kit from pads, the computer keys (Play keys) and
// MIDI (General MIDI drum map). Nothing makes a sound until you press a pad, a key or Play. Every control is maia-ui's.
import '../../src/sharedFlag';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ContextRail, Param, useReducedMotion, type ContextRailItem } from 'maia-ui';
import type { MidiEvent } from 'theory';
import { CaptureBar } from '../capture/CaptureBar';
import { changedParams } from '../capture/describe';
import { useCapture } from '../capture/useCapture';
import { useMidiChoice } from '../instruments/useMidiChoice';
import { MidiChip } from '../keys/MidiChip';
import { DrumMachine } from '../synths/drums/engine';
import { VOICE_NOTE } from '../synths/drums/gm';
import { chainMidi } from '../synths/drums/patternMidi';
import { EngineTheme } from '../../src/theme/ThemeControls';
import { Pads, Said, TumutCtx, useT } from './parts';
import { QWERTY, TumutStore, VIEWS, savedView, type View } from './store';
import { AnatomyView, LaneBench, StageView, TextView } from './views';
import './tumut.css';

const typing = (t: EventTarget | null): boolean => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"]');

export default function TumutPage() {
  const store = useMemo(() => new TumutStore(new DrumMachine(), savedView()), []);
  useEffect(() => { store.attach(); return () => store.dispose(); }, [store]);
  return <TumutCtx.Provider value={store}><Page /></TumutCtx.Provider>;
}

const items: ContextRailItem[] = VIEWS.map((v) => ({ id: v.id, label: v.label, hint: v.hint }));

function Page() {
  const t = useT();
  const reduced = useReducedMotion();
  const [volume, setVolume] = useState(0.7);
  useEffect(() => { t.engine.setVolume(volume); }, [t, volume]);

  // Capture takes tumut's output after its limiter, and the hits played (pads and keys as GM notes, MIDI raw).
  const cap = useCapture({ tool: 'tumut', sources: [t.engine], describe: () => ({ source: { id: t.engine.id, name: 'tumut' }, preset: t.engine.kit.name, tempo: t.engine.seq.settings.bpm, changed: changedParams(t.engine, t.engine.kit.name) }) });
  useEffect(() => { t.onPlay = (v, vel) => { cap.note(true, VOICE_NOTE[v], vel, 9); cap.note(false, VOICE_NOTE[v], 0, 9); }; return () => { t.onPlay = null; }; }, [t, cap.note]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => { if (ev.kind === 'on') t.note(ev.note, ev.velocity / 127); }, [t]), cap.raw, 'tumut');
  void midi;

  // Space plays and stops when nothing else owns it; the computer keys play voices only in Play keys mode (Escape gives them back).
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && t.playKeys) { t.setPlayKeys(false); return; }
      if (typing(e.target)) return;
      if (e.key === ' ' && !(e.target as HTMLElement | null)?.closest?.('button, [role="grid"], [role="slider"], [role="switch"], a')) { e.preventDefault(); t.toggle(); return; }
      if (!t.playKeys || e.repeat) return;
      const v = QWERTY[e.key.toLowerCase()];
      if (v) { e.preventDefault(); t.hit(v, e.shiftKey ? 1 : 0.8); }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [t]);

  const exportMidi = () => {
    const bytes = chainMidi(t.engine.seq.patterns, t.engine.seq.chain, t.engine.seq.settings, `tumut ${t.engine.kit.name}`);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }));
    const a = document.createElement('a'); a.href = url; a.download = `tumut ${t.engine.kit.name} ${t.chain.join(' ')}.mid`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const view = t.view;
  return (
    <EngineTheme engine="tumut" label="tumut">
    <div className="tm" data-reduced={reduced || undefined} data-view={view}>
      <header className="tm-top">
        <div>
          <h1>tumut</h1>
          <MidiChip scope="tumut" scopeName="tumut" />
          <p className="tm-dim tm-about">{t.engine.kit.about}</p>
        </div>
        <div className="tm-top-right">
          <div className="tm-slider"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7} format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>
      <ContextRail className="tm-rail" label="tumut views" levels={[{ label: 'Views', items, activeId: view }]} onSelect={(_, id) => t.setView(id as View)} />
      {view === 'bench' ? <LaneBench reduced={reduced} /> : view === 'stage' ? <StageView reduced={reduced} /> : view === 'anatomy' ? <AnatomyView /> : <TextView />}
      {view !== 'anatomy' ? <section className="tm-padzone" aria-label="Pads"><Pads reduced={reduced} /></section> : null}
      <footer className="tm-foot">
        <button type="button" className="outline-pill sm" onClick={() => t.stopAll()}>Stop all sound</button>
        <button type="button" className="outline-pill sm" onClick={exportMidi}>Export chain as MIDI</button>
        <a className="tm-dim" href="/modules/synths/drums/breaks.html">Break builder</a>
        <span className="tm-dim">Keys (with Play keys on): Z to M drums, A to H metals and texture, Shift for full velocity. Space plays and stops.</span>
      </footer>
      <Said />
      <CaptureBar cap={cap} />
    </div>
    </EngineTheme>
  );
}

