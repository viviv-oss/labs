// The bare demo page every engine shares: preset, the engine's controls grouped in maia-ui ControlGrids, volume,
// and the Keys module's piano (mouse, computer keys, MIDI in). Audio starts on the first click or key.
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ControlGrid, Param, type ParamDisplay, PaneGroup, PillButton, Segmented, Select } from 'maia-ui';
import { type MidiEvent, MidiKeys, pitchName, velocityLevel } from 'theory';
import { Piano } from '../keys/Piano';
import { qwertyNote } from '../keys/qwerty';
import { CaptureBar } from '../capture/CaptureBar';
import { changedParams } from '../capture/describe';
import { useCapture } from '../capture/useCapture';
import { MidiChip } from '../keys/MidiChip';
import { useMidiChoice } from '../instruments/useMidiChoice';
import { type ParamSpec, type SynthEngine, fromUnit, toUnit } from './engine/types';
import '../keys/keys.css';
import './synths.css';
import { engineByName } from '../../src/brand/engine-icons';
import { EngineIcon } from '../../src/brand/engine-icons/EngineIcon';

const NONE = new Set<number>();

export function formatValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'oct') return `${v > 0 ? '+' : ''}${v.toFixed(2)} oct`;
  if (spec.id.endsWith('.oct')) return `${v > 0 ? '+' : ''}${v}`;
  if (!spec.unit && spec.max === 1 && spec.min >= 0) return `${Math.round(v * 100)}%`;
  if (!spec.unit && spec.max === 1) return `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`;
  return `${Number(v.toFixed(2))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    return <Select label={spec.label} layout="stack" value={String(value)} options={spec.options.map((label, i) => ({ value: String(i), label }))}
      onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatValue(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default}
    format={(v) => formatValue(spec, v)} onChange={onChange} />;
}

export interface SynthDemoProps {
  engine: SynthEngine;
  title: string;
  line: string;
  /** Drawn above the controls (e.g. the wavetable's frame view); gets the current values. */
  visual?: (values: Record<string, number>) => ReactNode;
}

/** The engine icon for a demo: by its title's first word (a palindrome or code name), else the engine's id. */
const iconOf = (title: string, id: string) => engineByName(title.split(/[\s,]/)[0]) ?? engineByName(id);

export function SynthDemo({ engine, title, line, visual }: SynthDemoProps) {
  const [values, setValues] = useState<Record<string, number>>(() => Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
  const [preset, setPreset] = useState(engine.presets[0]?.name ?? '');
  const [volume, setVolume] = useState(0.7);
  const [mode, setMode] = useState<ParamDisplay>('dial');
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [low, setLow] = useState(36);
  const [baseOctave, setBaseOctave] = useState(4);
  const [running, setRunning] = useState(false);
  const midiKeys = useRef(new MidiKeys());

  const sync = () => setValues(Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
  const set = (id: string, v: number) => { engine.setParam(id, v); setValues((s) => ({ ...s, [id]: engine.getParam(id) })); };
  const load = (name: string) => { engine.loadPreset(name); setPreset(name); sync(); };

  const down = useCallback((note: number, vel = 0.8) => {
    engine.noteOn(note, vel);
    setRunning(true);
    setHeld((h) => new Set(h).add(note));
  }, [engine]);
  const up = useCallback((note: number) => {
    engine.noteOff(note);
    setHeld((h) => { const s = new Set(h); s.delete(note); return s; });
  }, [engine]);

  // Capture: the engine's output after its limiter, and what was played (keys and screen as notes, MIDI raw).
  const cap = useCapture({ tool: `demo:${engine.id}`, sources: [engine], describe: () => ({ source: { id: engine.id, name: title }, preset, changed: changedParams(engine, preset) }) });
  const keyDown = useCallback((n: number) => { cap.note(true, n, 0.8); down(n); }, [cap.note, down]);
  const keyUp = useCallback((n: number) => { cap.note(false, n); up(n); }, [cap.note, up]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => {
    const k = midiKeys.current;
    if (ev.kind === 'on') { k.press(ev.note); down(ev.note, velocityLevel(ev.velocity)); }
    else if (ev.kind === 'off') { if (k.lift(ev.note)) up(ev.note); }
    else if (ev.kind === 'sustain') { for (const n of k.setPedal(ev.down)) up(n); }
    else { for (const n of k.sounding()) up(n); k.clear(); }
  }, [down, up]), cap.raw, `synth:${engine.id}`);

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea'))) return;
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

  return (
    <div className="syn">
      <header className="syn-top">
        <div>
          <h1 className="syn-title">{iconOf(title, engine.id) && <EngineIcon engine={iconOf(title, engine.id)!} size={56} interactive />}{title}</h1>
          <MidiChip scope={`synth:${engine.id}`} scopeName={title} />
          <p className="syn-line">{line}</p>
        </div>
        <div className="syn-bar">
          <Select label="Preset" value={preset} options={engine.presets.map((p) => ({ value: p.name, label: p.name }))} onChange={load} />
          <Segmented label="Control style" value={mode} onChange={setMode} options={[{ value: 'dial', label: 'Dials' }, { value: 'slider', label: 'Sliders' }]} />
          <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7}
            format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>

      {visual?.(values)}

      <div className="syn-groups">
        {groups.map(([group, specs]) => (
          <PaneGroup key={group} title={group}>
            <ControlGrid display={mode} columns={2} toggle={false}>
              {specs.map((s) => <Control key={s.id} spec={s} value={values[s.id]!} onChange={(v) => set(s.id, v)} />)}
            </ControlGrid>
          </PaneGroup>
        ))}
      </div>

      <Piano low={low} high={low + 48} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => keyDown(n)} onUp={keyUp} />
      <div className="syn-pianobar">
        <PillButton size="sm" onClick={() => setLow((l) => Math.max(21, l - 12))} aria-label="Octave down">Octave down</PillButton>
        <span className="syn-dim">{pitchName(low)} to {pitchName(low + 48)}</span>
        <PillButton size="sm" onClick={() => setLow((l) => Math.min(60, l + 12))} aria-label="Octave up">Octave up</PillButton>
        <PillButton size="sm" onClick={() => { engine.allOff(); midiKeys.current.clear(); setHeld(new Set()); }}>All notes off</PillButton>
        <span className="syn-dim">{running ? '' : 'Click a key or press A to ; to start the sound. '}Keys A to ' play from C{baseOctave}; Z and X change octave.</span>
      </div>
      <CaptureBar cap={cap} />
    </div>
  );
}
