// The bare drum machine page: kit, transport (tempo, swing, accent), the step grid with four edit modes (hits,
// accents, chance, ratchets), pattern and chain, pads you can click or play from the keyboard or MIDI, and the
// selected voice's six controls. Every control is maia-ui's.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scope } from '../../instruments/Scope';
import { ControlGrid, Keycap, PaneGroup, Param, PillButton, PlayButton, Segmented, Select, StepPads, type StepLane } from 'maia-ui';
import type { MidiEvent } from 'theory';
import { CaptureBar } from '../../../capture/CaptureBar';
import { changedParams } from '../../../capture/describe';
import { useCapture } from '../../../capture/useCapture';
import { MidiChip } from '../../keys/MidiChip';
import { useMidiChoice } from '../../instruments/useMidiChoice';
import { formatValue } from '../SynthDemo';
import type { ParamSpec } from '../../../synths/engine/types';
import { fromUnit, toUnit } from '../../../synths/engine/types';
import type { DrumMachine, StepEvent } from './engine';
import { KEY_FOR, QWERTY, VOICE_NOTE, gmVoice } from './gm';
import { MODEL_NAMES, PARAMS, VOICE_IDS, VOICE_LABELS, VOICE_SHORT } from './params';
import { chainMidi } from './patternMidi';
import type { VoiceId } from './processor.js';
import '../synths.css';
import './drums.css';

type Mode = 'hits' | 'accent' | 'prob' | 'ratchet';
const MODES: { value: Mode; label: string }[] = [{ value: 'hits', label: 'Hits' }, { value: 'accent', label: 'Accent' }, { value: 'prob', label: 'Chance' }, { value: 'ratchet', label: 'Ratchet' }];
const PROB_CYCLE = [1, 0.75, 0.5, 0.25];
const VEL_CYCLE = [0.8, 0.55, 0.3, 0];
const COLORS: Partial<Record<VoiceId, string>> = { kick: '#e86f5a', snare: '#e8b65a', clap: '#e8d75a', rim: '#b9e85a', chh: '#5ae8c4', ohh: '#5ac4e8', tomL: '#8c7ae8', tomM: '#a77ae8', tomH: '#c27ae8', cow: '#e87ab5', crash: '#7ab0e8', ride: '#7ad0e8', tex: '#9a9a9a' };

function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatValue(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default}
    format={(v) => (spec.unit === 'st' ? `${v > 0 ? '+' : ''}${v.toFixed(1)} st` : spec.id.endsWith('.pan') ? (Math.abs(v) < 0.01 ? 'C' : `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}`) : formatValue(spec, v))}
    onChange={onChange} />;
}

export function DrumsDemo({ engine }: { engine: DrumMachine }) {
  const [, setRev] = useState(0);
  const bump = () => setRev((r) => r + 1);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [now, setNow] = useState<StepEvent | null>(null);
  const [edit, setEdit] = useState(() => engine.seq.chain[0] ?? 'A');
  const [mode, setMode] = useState<Mode>('hits');
  const [voice, setVoice] = useState<VoiceId>('kick');
  const [lit, setLit] = useState<ReadonlySet<VoiceId>>(new Set());
  const [volume, setVolume] = useState(0.7);

  useEffect(() => {
    engine.onStep = setNow;
    engine.onHit = (v, _vel, delay) => {
      setTimeout(() => {
        setLit((s) => new Set(s).add(v));
        setTimeout(() => setLit((s) => { const n = new Set(s); n.delete(v); return n; }), 90);
      }, Math.max(0, delay * 1000));
    };
    return () => { engine.onStep = null; engine.onHit = null; engine.allOff(); };
  }, [engine]);
  useEffect(() => { engine.setVolume(volume); }, [engine, volume]);

  // Capture: tumut's output after its limiter (pattern and pads), and the hits played (pads and keys as GM notes,
  // MIDI raw).
  const cap = useCapture({ tool: 'demo:drums', sources: [engine], describe: () => ({ source: { id: engine.id, name: 'tumut' }, preset: engine.kit.name, tempo: engine.seq.settings.bpm, changed: changedParams(engine, engine.kit.name) }) });
  const hit = useCallback((v: VoiceId, vel = 0.8, fromMidi = false) => {
    if (!fromMidi) { cap.note(true, VOICE_NOTE[v], vel, 9); cap.note(false, VOICE_NOTE[v], 0, 9); }
    engine.trigger(v, undefined, vel); setStarted(true); setVoice(v);
  }, [engine, cap.note]);
  const toggle = useCallback(() => {
    if (engine.playing) { engine.stop(); setPlaying(false); setNow(null); }
    else { engine.play(); setPlaying(true); setStarted(true); }
  }, [engine]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => {
    if (ev.kind !== 'on') return;
    const v = gmVoice(ev.note);
    if (v) hit(v, ev.velocity / 127, true);
  }, [hit]), cap.raw, 'tumut');

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea, [role="grid"]'))) return;
      if (e.key === ' ') { e.preventDefault(); toggle(); return; }
      const v = QWERTY[e.key.toLowerCase()];
      if (v) { e.preventDefault(); hit(v, e.shiftKey ? 1 : 0.8); }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [hit, toggle]);

  const kit = engine.kit;
  const pattern = engine.pattern(edit);
  const names = Object.keys(engine.seq.patterns);
  const lanes: StepLane[] = VOICE_IDS.map((v) => ({
    id: v, label: VOICE_SHORT[v], color: COLORS[v], muted: engine.seq.muted.has(v),
    steps: pattern.lanes[v].map((s) => {
      if (s.vel <= 0) return 0;
      if (mode === 'accent') return s.accent ? 1 : 0.2;
      if (mode === 'prob') return s.prob;
      if (mode === 'ratchet') return s.ratchet / 4;
      return s.vel;
    }),
  }));

  const onToggle = (laneId: string, step: number) => {
    const v = laneId as VoiceId, s = pattern.lanes[v][step]!;
    if (mode === 'hits') engine.setStep(edit, v, step, s.vel <= 0 ? { vel: 0.8, prob: 1, ratchet: 1, accent: false } : { vel: VEL_CYCLE[VEL_CYCLE.indexOf(s.vel) + 1] ?? 0 });
    else if (s.vel <= 0) return;
    else if (mode === 'accent') engine.setStep(edit, v, step, { accent: !s.accent });
    else if (mode === 'prob') engine.setStep(edit, v, step, { prob: PROB_CYCLE[(PROB_CYCLE.indexOf(s.prob) + 1) % PROB_CYCLE.length] ?? 1 });
    else engine.setStep(edit, v, step, { ratchet: (s.ratchet % 4) + 1 });
    setVoice(v);
    bump();
  };

  const loadKit = (name: string) => { engine.loadKit(name); setEdit(engine.seq.chain[0] ?? 'A'); bump(); };
  const chains = [...new Set([kit.chain.join(' '), ...names, names.join(' ')])];
  const voiceSpecs = PARAMS.filter((p) => p.id.startsWith(`${voice}.`));
  const mixSpecs = PARAMS.filter((p) => p.group === 'Mix' && p.id !== 'mix.model');
  const exportMidi = () => {
    const bytes = chainMidi(engine.seq.patterns, engine.seq.chain, engine.seq.settings, `tumut ${kit.name}`);
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' }));
    const a = document.createElement('a'); a.href = url; a.download = `tumut ${kit.name} ${engine.seq.chain.join(' ')}.mid`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  const set = (id: string, v: number) => { engine.setParam(id, v); bump(); };
  const s = engine.seq.settings;
  const playhead = now && engine.seq.chain[now.link] === edit ? now.step : null;

  return (
    <div className="syn">
      <header className="syn-top">
        <div>
          <h1>tumut</h1>
          <MidiChip scope="tumut" scopeName="tumut" />
<p className="syn-line">A drum machine where every sound is synthesised: kick, snare, clap, rim, two hats with choke, three toms, cowbell, crash, ride and a noise texture. Steps with accent, chance and ratchets, swing, and patterns chained. Every kit is original.</p>
        </div>
        <div className="syn-bar">
          <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7} format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>

      <div className="drm-bar">
        <PlayButton playing={playing} stopKind="stop" onClick={toggle} label={{ play: 'Play pattern', stop: 'Stop pattern' }} />
        <Select label="Kit" layout="stack" value={kit.name} options={engine.kits.map((k) => ({ value: k.name, label: k.name }))} onChange={loadKit} />
        <Select label="Model" layout="stack" value={String(engine.getParam('mix.model'))} options={MODEL_NAMES.map((m, i) => ({ value: String(i), label: m }))} onChange={(v) => set('mix.model', Number(v))} />
        <div className="drm-slider"><Param variant="slider" label="Tempo" min={60} max={200} step={1} value={s.bpm} defaultValue={kit.bpm} format={(v) => `${v} BPM`} onChange={(v) => { engine.setBpm(v); bump(); }} /></div>
        <div className="drm-slider"><Param variant="slider" label="Swing" min={0.5} max={0.75} step={0.01} value={s.swing} defaultValue={kit.swing} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => { engine.setSwing(v); bump(); }} /></div>
        <div className="drm-slider"><Param variant="slider" label="Accent" min={0} max={1} step={0.01} value={s.accent} defaultValue={0.25} format={(v) => `+${Math.round(v * 100)}%`} onChange={(v) => { engine.setAccent(v); bump(); }} /></div>
      </div>
      <p className="drm-about">{kit.about} {kit.bpm} BPM, swing {Math.round(kit.swing * 100)}%.</p>

      <Scope sources={() => [engine.analyser]} live={started} id="drums" />

      <div className="drm-bar">
        <Segmented label="Edit pattern" value={edit} options={names.map((n) => ({ value: n, label: n }))} onChange={setEdit} />
        <Segmented label="Steps" value={String(pattern.length)} options={[{ value: '16', label: '16' }, { value: '32', label: '32' }]} onChange={(v) => { engine.setLength(edit, Number(v)); bump(); }} />
        <Select label="Chain" layout="stack" value={engine.seq.chain.join(' ')} options={chains.map((c) => ({ value: c, label: c }))} onChange={(c) => { engine.setChain(c.split(' ')); bump(); }} />
        <Segmented label="Click sets" value={mode} options={MODES} onChange={setMode} />
      </div>
      <div className="drm-grid">
        <StepPads label={`Pattern ${edit}, ${MODES.find((m) => m.value === mode)!.label.toLowerCase()}`} lanes={lanes} playhead={playhead} beat={4} size={pattern.length > 16 ? 20 : 28} onToggle={onToggle} />
      </div>
      <p className="syn-dim">Hits: click cycles hit, soft, ghost, off. Accent toggles. Chance cycles 100, 75, 50, 25%. Ratchet cycles 1 to 4 hits in the step. Brighter pads are louder or likelier.</p>

      <div className="drm-pads" role="group" aria-label="Pads">
        {VOICE_IDS.map((v) => (
          <PillButton key={v} size="sm" pressed={lit.has(v) || v === voice} onClick={() => hit(v)} aria-label={`${VOICE_LABELS[v]} (key ${KEY_FOR[v].toUpperCase()})`}>
            <Keycap>{KEY_FOR[v].toUpperCase()}</Keycap>{VOICE_LABELS[v]}
          </PillButton>
        ))}
      </div>

      <div className="drm-edit">
        <PaneGroup title={VOICE_LABELS[voice]}>
          <ControlGrid display="dial" columns={3} toggle={false}>
            {voiceSpecs.map((p) => <Control key={p.id} spec={p} value={engine.getParam(p.id)} onChange={(v) => set(p.id, v)} />)}
          </ControlGrid>
          <div className="drm-foot">
            <PillButton size="sm" pressed={engine.seq.muted.has(voice)} onClick={() => { engine.mute(voice, !engine.seq.muted.has(voice)); bump(); }}>Mute in sequence</PillButton>
          </div>
        </PaneGroup>
        <PaneGroup title="Mix">
          <ControlGrid display="dial" columns={2} toggle={false}>
            {mixSpecs.map((p) => <Control key={p.id} spec={p} value={engine.getParam(p.id)} onChange={(v) => set(p.id, v)} />)}
          </ControlGrid>
        </PaneGroup>
      </div>

      <div className="drm-foot">
        <PillButton size="sm" onClick={() => { engine.allOff(); setPlaying(false); setNow(null); }}>Stop all sound</PillButton>
        <PillButton size="sm" onClick={exportMidi}>Export chain as MIDI</PillButton>
        <a className="syn-dim" href="./breaks.html">Break builder</a>
        <span className="syn-dim">{started ? '' : 'Click a pad or press Space to start the sound. '}Keys: Z to M drums, A to H metals and texture (Shift for full velocity), Space plays and stops.</span>
      </div>
      <CaptureBar cap={cap} />
    </div>
  );
}
