import { useCallback, useEffect, useState } from 'react';
import type { ParamSpec, SynthEngine } from '../../engines/synths/engine/types';
import { qwertyNote } from '../keys/qwerty';
import { attachWebMidi, type MidiAttach } from '../midi/web-midi';

function formatValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  return `${Number(v.toFixed(3))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

export function SynthPanel({ engine, title }: { engine: SynthEngine; title: string }) {
  const [ready, setReady] = useState(false);
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])),
  );
  const [held, setHeld] = useState<Set<number>>(() => new Set());
  const [midi, setMidi] = useState<MidiAttach | null>(null);

  useEffect(() => {
    void engine.ready.then(() => setReady(true));
  }, [engine]);

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    void attachWebMidi(engine, (s) => {
      if (alive) setMidi(s);
    }).then((a) => {
      stop = a.stop;
      if (alive) setMidi(a);
    });
    return () => {
      alive = false;
      stop();
    };
  }, [engine]);

  const ensure = useCallback(() => {
    engine.start();
    void engine.ready.then(() => setReady(true));
  }, [engine]);

  const noteOn = useCallback(
    (note: number) => {
      ensure();
      engine.noteOn(note, 0.85);
      setHeld((h) => new Set(h).add(note));
    },
    [engine, ensure],
  );
  const noteOff = useCallback(
    (note: number) => {
      engine.noteOff(note);
      setHeld((h) => {
        const n = new Set(h);
        n.delete(note);
        return n;
      });
    },
    [engine],
  );

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const n = qwertyNote(e.code);
      if (n == null) return;
      e.preventDefault();
      noteOn(n);
    };
    const up = (e: KeyboardEvent) => {
      const n = qwertyNote(e.code);
      if (n == null) return;
      noteOff(n);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [noteOn, noteOff]);

  const groups = new Map<string, ParamSpec[]>();
  for (const p of engine.params) {
    const g = groups.get(p.group) ?? [];
    g.push(p);
    groups.set(p.group, g);
  }

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{title}</h2>
        <button type="button" onClick={ensure}>
          {ready ? 'Audio ready' : 'Start audio'}
        </button>
        <label>
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            defaultValue={0.7}
            onChange={(e) => engine.setVolume(Number(e.target.value))}
          />
        </label>
        <span className={`midi-status ${midi?.status ?? ''}`} title="Web MIDI → noteOn/Off; CC7 volume; other CC → params">
          MIDI: {midi?.detail ?? '…'}
        </span>
      </header>

      <div className="piano">
        {Array.from({ length: 13 }, (_, i) => 48 + i).map((n) => (
          <button
            key={n}
            type="button"
            className={held.has(n) ? 'key on' : 'key'}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              noteOn(n);
            }}
            onPointerUp={() => noteOff(n)}
            onPointerCancel={() => noteOff(n)}
          >
            {n}
          </button>
        ))}
      </div>
      <p className="hint">Keys A–K (and black-key row W E T Y U) · pads above</p>

      {engine.presets.length > 0 && (
        <label className="preset">
          Preset
          <select
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              ensure();
              engine.loadPreset(e.target.value);
              setValues(Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
            }}
          >
            <option value="">—</option>
            {engine.presets.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {[...groups.entries()].map(([group, specs]) => (
        <fieldset key={group}>
          <legend>{group}</legend>
          {specs.map((spec) => (
            <label key={spec.id} className="param">
              <span>
                {spec.label}
                <em>{formatValue(spec, values[spec.id] ?? spec.default)}</em>
              </span>
              {spec.options ? (
                <select
                  value={String(values[spec.id] ?? spec.default)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    ensure();
                    engine.setParam(spec.id, v);
                    setValues((s) => ({ ...s, [spec.id]: v }));
                  }}
                >
                  {spec.options.map((label, i) => (
                    <option key={label} value={i}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="range"
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={values[spec.id] ?? spec.default}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    ensure();
                    engine.setParam(spec.id, v);
                    setValues((s) => ({ ...s, [spec.id]: v }));
                  }}
                />
              )}
            </label>
          ))}
        </fieldset>
      ))}
    </section>
  );
}
