import { useEffect, useRef, useState } from 'react';
import type { EffectDef } from '../../engines/effects/core';
import { makeProbe, startEffectBridge, type EffectBridge } from './effect-bridge';

export function EffectPanel({ def, title }: { def: EffectDef; title: string }) {
  const bridge = useRef<EffectBridge | null>(null);
  const [on, setOn] = useState(false);
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(def.params.map((p) => [p.id, p.default])),
  );

  useEffect(() => {
    start();
    return () => bridge.current?.stop();
    // Mount starts the probe graph; start is stable for this def.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def]);

  const start = () => {
    bridge.current?.stop();
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const dsp = def.create(ctx.sampleRate);
    dsp.snap?.();
    for (const [id, v] of Object.entries(values)) dsp.setParam(id, v);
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
