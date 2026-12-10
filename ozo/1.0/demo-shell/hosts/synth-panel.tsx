/**
 * DEMO-SHELL ONLY. Throwaway host: page-load audio, knob rack for every setParam,
 * effect insert, drum pads + note keys, generic MIDI learn. Do not ship into product.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ParamSpec, SynthEngine } from '../../engines/synths/engine/types';
import { qwertyNote } from '../keys/qwerty';
import { ccForParam, type CcMap } from '../midi/cc-map';
import { attachWebMidi, type MidiAttach } from '../midi/web-midi';
import { contextReadyForNote, soloContext } from '../session-checks';
import { INSERTS, createEffect } from '../registry';
import type { SceneApply } from '../temp/scenes/apply';
import { PresetsPanel } from '../temp/presets/presets-panel';
import { makeEffectInsert, type LiveInsert } from './effect-insert';
import { MidiSurface } from './midi-surface';
import { PerfOverlay } from './perf-overlay';

function formatValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  return `${Number(v.toFixed(3))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

type AudioPhase = 'loading' | 'suspended' | 'ready';

export function SynthPanel({
  engine,
  title,
  engineId,
  sceneApply = null,
}: {
  engine: SynthEngine;
  title: string;
  /** Registry engine id (e.g. drum-machine) for TEMP/exportable presets. */
  engineId: string;
  /** TEMP scenes: apply preset/params/insert once ready. */
  sceneApply?: SceneApply | null;
}) {
  const [phase, setPhase] = useState<AudioPhase>('loading');
  const [ctx, setCtx] = useState<AudioContext | null>(null);
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])),
  );
  const [held, setHeld] = useState<Set<number>>(() => new Set());
  const [midi, setMidi] = useState<MidiAttach | null>(null);
  const [ccMap, setCcMap] = useState<CcMap>({});
  const [learning, setLearning] = useState<string | null>(null);
  /** Click sticks until the next CC; hover is temporary and cleared on leave. */
  const [stickyLearn, setStickyLearn] = useState(false);
  const [insertId, setInsertId] = useState('');

  // Graph + Web MIDI on mount (page load for the selected engine), not on the first key.
  useEffect(() => {
    const audio = engine.start();
    soloContext(audio);
    setCtx(audio);
    let stop = false;
    const tick = () => {
      if (stop) return;
      if (audio.state === 'running') setPhase('ready');
      else if (audio.state === 'suspended') setPhase('suspended');
      else setPhase('loading');
    };
    tick();
    void engine.ready.then(tick);
    const resume = () => {
      if (audio.state === 'suspended') void audio.resume().then(tick);
    };
    window.addEventListener('pointerdown', resume);
    const timer = window.setInterval(tick, 400);
    return () => {
      stop = true;
      window.removeEventListener('pointerdown', resume);
      window.clearInterval(timer);
    };
  }, [engine]);

  // TEMP scenes: after ready, load preset → params → insert.
  useEffect(() => {
    if (!sceneApply) return;
    let cancelled = false;
    void engine.ready.then(() => {
      if (cancelled) return;
      if (sceneApply.preset) {
        try {
          engine.loadPreset(sceneApply.preset);
        } catch {
          /* unknown preset — still apply params */
        }
      }
      if (sceneApply.params) {
        for (const [id, v] of Object.entries(sceneApply.params)) {
          try {
            engine.setParam(id, v);
          } catch {
            /* */
          }
        }
      }
      setValues(Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
      if (sceneApply.insert !== undefined) setInsertId(sceneApply.insert);
    });
    return () => {
      cancelled = true;
    };
  }, [engine, sceneApply]);

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    void attachWebMidi(engine, {
      onStatus: (s) => {
        if (alive) setMidi(s);
      },
      onParam: (paramId, value) => {
        if (alive) setValues((s) => ({ ...s, [paramId]: value }));
      },
      onMap: (map, arm) => {
        if (!alive) return;
        setCcMap(map);
        setLearning(arm);
        if (!arm) setStickyLearn(false);
      },
    }).then((a) => {
      stop = a.stop;
      if (alive) {
        setMidi(a);
        setCcMap(a.getMap());
        setLearning(a.getLearning());
      }
    });
    return () => {
      alive = false;
      stop();
    };
  }, [engine]);

  useEffect(() => {
    const audio = engine.context;
    if (!audio || !engine.setInsert) return;
    let cancelled = false;
    let live: LiveInsert | null = null;
    if (!insertId) {
      engine.setInsert(null);
      return;
    }
    const choice = INSERTS.find((i) => i.id === insertId);
    if (!choice) return;
    void (async () => {
      const def = await createEffect(choice.effectId);
      if (cancelled) return;
      live = makeEffectInsert(audio, def, choice.mode);
      engine.setInsert?.(live);
    })();
    return () => {
      cancelled = true;
      try { engine.setInsert?.(null); } catch { /* */ }
      live?.stop();
    };
  }, [engine, insertId, ctx]);

  const noteOn = useCallback(
    (note: number) => {
      if (!contextReadyForNote(engine.context?.state)) void engine.context?.resume();
      engine.noteOn(note, 0.85);
      setHeld((h) => new Set(h).add(note));
    },
    [engine],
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
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;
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

  const status =
    phase === 'ready' ? 'audio ready' : phase === 'suspended' ? 'audio suspended — click the page' : 'audio loading';

  const armClick = (paramId: string) => {
    if (!midi) return;
    if (learning === paramId && stickyLearn) {
      midi.armLearn(null);
      setStickyLearn(false);
      return;
    }
    midi.armLearn(paramId);
    setStickyLearn(true);
  };

  return (
    <section className="panel" data-demo-shell-only="true">
      <header className="panel-head">
        <h2>{title}</h2>
        <span className={`audio-status ${phase}`} role="status">{status}</span>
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
        <span
          className={`midi-status ${midi?.status ?? ''}`}
          title="Any controller: notes + CC. Learn binds the next CC to a param. Unlearned CCs use sequential param order (CC7 = volume)."
        >
          MIDI: {midi?.detail ?? '…'}
        </span>
        {midi && Object.keys(ccMap).length > 0 && (
          <button type="button" className="learn-clear" onClick={() => midi.clearMap()}>
            clear CC map
          </button>
        )}
      </header>

      <PerfOverlay ctx={ctx} />

      <label className="preset">
        Insert
        <select value={insertId} onChange={(e) => setInsertId(e.target.value)} disabled={!engine.setInsert}>
          <option value="">none</option>
          {INSERTS.map((i) => (
            <option key={i.id} value={i.id}>{i.label}</option>
          ))}
        </select>
      </label>

      <MidiSurface engine={engine} held={held} onNote={noteOn} offNote={noteOff} />
      <p className="hint">
        Keys A–K (and black-key row W E T Y U). Drum pads show on drum-machine. Learn: click or hover a Learn
        button, then turn any controller knob.
      </p>

      {engine.presets.length > 0 && (
        <label className="preset">
          Preset
          <select
            defaultValue=""
            onChange={(e) => {
              if (!e.target.value) return;
              engine.loadPreset(e.target.value);
              setValues(Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
            }}
          >
            <option value="">—</option>
            {engine.presets.map((p) => (
              <option key={p.name} value={p.name}>{p.name}</option>
            ))}
          </select>
        </label>
      )}

      <PresetsPanel
        engine={engine}
        engineId={engineId}
        insertId={insertId}
        onApplied={() => {
          setValues(Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])));
        }}
      />

      <div className="knob-rack" data-demo-shell-only="true">
        {[...groups.entries()].map(([group, specs]) => (
          <fieldset key={group}>
            <legend>{group}</legend>
            {specs.map((spec) => {
              const bound = ccForParam(ccMap, spec.id);
              const armed = learning === spec.id;
              return (
                <label key={spec.id} className="param knob">
                  <span>
                    {spec.label}
                    <em>{formatValue(spec, values[spec.id] ?? spec.default)}</em>
                    {bound !== null && <em className="cc-tag">CC{bound}</em>}
                  </span>
                  {spec.options ? (
                    <select
                      value={String(values[spec.id] ?? spec.default)}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        engine.setParam(spec.id, v);
                        setValues((s) => ({ ...s, [spec.id]: engine.getParam(spec.id) }));
                      }}
                    >
                      {spec.options.map((label, i) => (
                        <option key={label} value={i}>{label}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="range"
                      aria-label={spec.label}
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      value={values[spec.id] ?? spec.default}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        engine.setParam(spec.id, v);
                        setValues((s) => ({ ...s, [spec.id]: engine.getParam(spec.id) }));
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className={armed ? 'learn on' : 'learn'}
                    title="Arm learn — next MIDI CC from any controller binds this param (stored in localStorage)"
                    onClick={(e) => {
                      e.preventDefault();
                      armClick(spec.id);
                    }}
                    onPointerEnter={() => {
                      if (!stickyLearn && midi) midi.armLearn(spec.id);
                    }}
                    onPointerLeave={() => {
                      if (!stickyLearn && learning === spec.id && midi) midi.armLearn(null);
                    }}
                  >
                    {armed ? 'listening…' : 'Learn'}
                  </button>
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
    </section>
  );
}
