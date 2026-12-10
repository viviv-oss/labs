import { useEffect, useRef, useState } from 'react';
import type { EffectDef } from '../../engines/effects/core';
import type { SceneApply } from '../temp/scenes/apply';
import { makeProbe, startEffectBridge, type EffectBridge } from './effect-bridge';

export function EffectPanel({
  def,
  title,
  sceneApply = null,
}: {
  def: EffectDef;
  title: string;
  /** TEMP scenes: seed params before / after the probe graph starts. */
  sceneApply?: SceneApply | null;
}) {
  const bridge = useRef<EffectBridge | null>(null);
  const [on, setOn] = useState(false);
  const [values, setValues] = useState<Record<string, number>>(() => {
    const base = Object.fromEntries(def.params.map((p) => [p.id, p.default]));
    return sceneApply?.params ? { ...base, ...sceneApply.params } : base;
  });

  useEffect(() => {
    const base = Object.fromEntries(def.params.map((p) => [p.id, p.default]));
    const next = sceneApply?.params ? { ...base, ...sceneApply.params } : base;
    setValues(next);
    start(next);
    return () => bridge.current?.stop();
    // Remount when def or TEMP scene token changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, sceneApply?.token]);

  const start = (seed: Record<string, number> = values) => {
    bridge.current?.stop();
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const dsp = def.create(ctx.sampleRate);
    dsp.snap?.();
    for (const [id, v] of Object.entries(seed)) dsp.setParam(id, v);
    const probe = makeProbe(ctx, 165);
    bridge.current = startEffectBridge(ctx, dsp, probe);
    setOn(true);
  };

  const stop = () => {
    bridge.current?.stop();
    bridge.current = null;
    setOn(false);
  };

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{title}</h2>
        <p className="blurb">{def.line}</p>
        <span className={`audio-status ${on ? 'ready' : 'loading'}`} role="status">
          {on ? 'audio ready' : 'audio loading'}
        </span>
        {on && (
          <button type="button" onClick={stop}>
            Stop
          </button>
        )}
      </header>
      <fieldset>
        <legend>Params</legend>
        {def.params.map((spec) => (
          <label key={spec.id} className="param">
            <span>{spec.label}</span>
            {spec.options ? (
              <select
                value={String(values[spec.id] ?? spec.default)}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setValues((s) => ({ ...s, [spec.id]: v }));
                  bridge.current?.dsp.setParam(spec.id, v);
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
                  setValues((s) => ({ ...s, [spec.id]: v }));
                  bridge.current?.dsp.setParam(spec.id, v);
                }}
              />
            )}
          </label>
        ))}
      </fieldset>
    </section>
  );
}
