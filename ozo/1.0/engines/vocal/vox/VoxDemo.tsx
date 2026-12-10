// The vovov (code name vox) demo page: style picker, the vowel pad (an XY of F1 and F2 with the table's vowels marked), the syllable
// field, the voice and chop controls in ControlGrids of Params, volume, and the Keys module's piano (mouse,
// computer keys, MIDI in). Every control is maia-ui's. Audio starts on the first click or key.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlGrid, Param, type ParamDisplay, PaneGroup, PillButton, Segmented, Select, TextField, XYPad } from 'maia-ui';
import { type MidiEvent, MidiKeys, pitchName, velocityLevel } from 'theory';
import { Piano } from '../keys/Piano';
import { qwertyNote } from '../keys/qwerty';
import { CaptureBar } from '../capture/CaptureBar';
import { changedParams } from '../capture/describe';
import { useCapture } from '../capture/useCapture';
import { MidiChip } from '../keys/MidiChip';
import { useMidiChoice } from '../instruments/useMidiChoice';
import { type ParamSpec, fromUnit, toUnit } from '../synths/engine/types';
import type { VoxEngine, VoxLevel } from './engine';
import { VOWELS } from './dsp/data';
import { VOWEL_MARKS, padF1, padF2, padFormants, padX, padY } from './vowelSpace';
import '../keys/keys.css';
import '../synths/synths.css';
import './vox.css';

const NONE = new Set<number>();

export function formatVox(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'ms') return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v < 10 ? v.toFixed(1) : Math.round(v)} ms`;
  if (spec.unit === 'st') return `${v > 0 ? '+' : ''}${v.toFixed(1)} st`;
  if (spec.unit === 'x') return `${v.toFixed(2)}x`;
  if (!spec.unit && spec.max === 1 && spec.min >= 0) return `${Math.round(v * 100)}%`;
  if (!spec.unit && spec.min < 0) return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
  return `${Number(v.toFixed(2))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    return <Select label={spec.label} layout="stack" value={String(value)} options={spec.options.map((label, i) => ({ value: String(i), label }))}
      onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatVox(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default}
    format={(v) => formatVox(spec, v)} onChange={onChange} />;
}

export function VoxDemo({ engine }: { engine: VoxEngine }) {
  const read = () => Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)]));
  const [values, setValues] = useState<Record<string, number>>(read);
  const [style, setStyle] = useState(engine.currentStyle.id);
  const [syl, setSyl] = useState(() => engine.syllableList.join(' '));
  const [sylMsg, setSylMsg] = useState<{ text: string; error: boolean }>({ text: '', error: false });
  const [pad, setPad] = useState<{ x: number; y: number } | null>(null);
  const [volume, setVolume] = useState(0.7);
  const [mode, setMode] = useState<ParamDisplay>('dial');
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [low, setLow] = useState(48);
  const [baseOctave, setBaseOctave] = useState(4);
  const [level, setLevel] = useState<VoxLevel>({ rms: 0, peak: 0, voices: 0 });
  const [running, setRunning] = useState(false);
  const midiKeys = useRef(new MidiKeys());

  useEffect(() => { engine.onLevel = setLevel; return () => { engine.onLevel = null; }; }, [engine]);

  const set = (id: string, v: number) => { engine.setParam(id, v); setValues((s) => ({ ...s, [id]: engine.getParam(id) })); };
  const loadStyle = (id: string) => {
    engine.loadStyle(id);
    setStyle(id); setValues(read()); setSyl(engine.syllableList.join(' ')); setSylMsg({ text: '', error: false }); setPad(null);
  };
  const changeSyl = (text: string) => {
    setSyl(text);
    const err = engine.setSyllables(text);
    if (err) setSylMsg({ text: err, error: true });
    else { setSylMsg({ text: `sings ${engine.syllableList.join('  ')}`, error: false }); setPad(null); }
  };
  const movePad = (x: number, y: number) => {
    setPad({ x, y });
    engine.setPad(padFormants(x, y));
  };

  const down = useCallback((note: number, vel = 0.8) => {
    engine.noteOn(note, vel);
    setRunning(true);
    setHeld((h) => new Set(h).add(note));
  }, [engine]);
  const up = useCallback((note: number) => {
    engine.noteOff(note);
    setHeld((h) => { const s = new Set(h); s.delete(note); return s; });
  }, [engine]);

  // Capture: vovov's output after its limiter, and what was played (keys and screen as notes, MIDI raw).
  const cap = useCapture({ tool: 'demo:vox', sources: [engine], describe: () => ({ source: { id: engine.id, name: 'vovov' }, preset: `${engine.currentStyle.name}: ${engine.syllableList.join(' ')}`, changed: changedParams(engine) }) });
  const keyDown = useCallback((n: number) => { cap.note(true, n, 0.8); down(n); }, [cap.note, down]);
  const keyUp = useCallback((n: number) => { cap.note(false, n); up(n); }, [cap.note, up]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => {
    const k = midiKeys.current;
    if (ev.kind === 'on') { k.press(ev.note); down(ev.note, velocityLevel(ev.velocity)); }
    else if (ev.kind === 'off') { if (k.lift(ev.note)) up(ev.note); }
    else if (ev.kind === 'sustain') { for (const n of k.setPedal(ev.down)) up(n); }
    else { for (const n of k.sounding()) up(n); k.clear(); }
  }, [down, up]), cap.raw, 'vovov');

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea, [role="slider"]'))) return;
      if (e.key === 'z') { setBaseOctave((o) => Math.max(1, o - 1)); return; }
      if (e.key === 'x') { setBaseOctave((o) => Math.min(7, o + 1)); return; }
      const n = qwertyNote(e.key, baseOctave);
      if (n !== null) { e.preventDefault(); keyDown(n); }
    };
    const ku = (e: KeyboardEvent) => { const n = qwertyNote(e.key, baseOctave); if (n !== null) keyUp(n); };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [baseOctave, keyDown, keyUp]);

  useEffect(() => { engine.setVolume(volume); }, [engine, volume]);
  useEffect(() => () => engine.allOff(), [engine]);

  const groups = useMemo(() => {
    const m = new Map<string, ParamSpec[]>();
    for (const p of engine.params) m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return [...m];
  }, [engine]);

  const st = engine.styles.find((s) => s.id === style)!;
  // where the pad's thumb sits: the pad point, else the first vowel of the first syllable
  const thumb = pad ?? (() => {
    const first = engine.syllableList[0] ?? 'ah';
    const v = Object.keys(VOWELS).find((k) => first.includes(k)) ?? 'ɑ';
    const F = VOWELS[v]!.F;
    return { x: padX(F[1]!), y: padY(F[0]!) };
  })();

  return (
    <div className="syn">
      <header className="syn-top">
        <div>
          <h1>vovov</h1>
          <MidiChip scope="vovov" scopeName="vovov" />
          <p className="syn-line">Vocal chops and vowels from scratch: a glottal pulse, breath and eight formant resonators, shaped into
            syllables. Pick a style, type syllables or drag the vowel pad, and play the keys.</p>
        </div>
        <div className="syn-bar">
          <Segmented label="Control style" value={mode} onChange={setMode} options={[{ value: 'dial', label: 'Dials' }, { value: 'slider', label: 'Sliders' }]} />
          <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7}
            format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>

      <div className="vox-top">
        <PaneGroup title="Style">
          <Select label="Style" layout="stack" wide value={style} onChange={loadStyle}
            options={engine.styles.map((s) => ({ value: s.id, label: `${s.genre}: ${s.name}` }))} />
          <p className="vox-style-note">{st.description} {st.tradition}</p>
          <div className="vox-syl">
            <TextField label="Syllables" value={syl} onChange={changeSyl} placeholder="yeah  oh:ah>ee  n:ah:m" />
            <span className="vox-syl-msg" data-error={sylMsg.error ? '' : undefined}>{sylMsg.text || 'Spaces separate syllables; each note sings the next one.'}</span>
          </div>
        </PaneGroup>
        <PaneGroup title="Vowel pad">
          <XYPad label="Vowel" x={thumb.x} y={thumb.y} marks={VOWEL_MARKS} onChange={movePad}
            display={`F1 ${Math.round(padF1(thumb.y))} Hz, F2 ${Math.round(padF2(thumb.x))} Hz`}
            xAxis={['front', 'back']} yAxis={['open', 'close']} />
        </PaneGroup>
      </div>

      <div className="syn-groups">
        {groups.map(([group, specs]) => (
          <PaneGroup key={group} title={group}>
            <ControlGrid display={mode} columns={2} toggle={false}>
              {specs.map((s) => <Control key={s.id} spec={s} value={values[s.id]!} onChange={(v) => set(s.id, v)} />)}
            </ControlGrid>
          </PaneGroup>
        ))}
      </div>

      <Piano low={low} high={low + 36} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => keyDown(n)} onUp={keyUp} />
      <div className="syn-pianobar">
        <PillButton size="sm" onClick={() => setLow((l) => Math.max(21, l - 12))} aria-label="Octave down">Octave down</PillButton>
        <span className="syn-dim">{pitchName(low)} to {pitchName(low + 36)}</span>
        <PillButton size="sm" onClick={() => setLow((l) => Math.min(72, l + 12))} aria-label="Octave up">Octave up</PillButton>
        <PillButton size="sm" onClick={() => { engine.allOff(); midiKeys.current.clear(); setHeld(new Set()); }}>All notes off</PillButton>
        <span className="syn-dim">{level.voices} voices, {level.rms > 0 ? `${(20 * Math.log10(level.rms)).toFixed(0)} dBFS` : 'silent'}</span>
        <span className="syn-dim">{running ? '' : 'Click a key or press A to ; to start the sound. '}Keys A to ' play from C{baseOctave}; Z and X change octave.</span>
      </div>
      <CaptureBar cap={cap} />
    </div>
  );
}
