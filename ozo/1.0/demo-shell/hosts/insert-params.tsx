/**
 * DEMO-SHELL ONLY. Knob rack for the selected effect insert (EffectDef.params → dsp.setParam).
 * Throwaway host UI — do not ship into product.
 */
import type { EffectDef, EffectDsp, ParamSpec } from '../../engines/effects/core';

function formatValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'ms') return `${Math.round(v)} ms`;
  return `${Number(v.toFixed(3))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

export function InsertParams({
  def,
  dsp,
  values,
  onChange,
  title = 'Insert params',
}: {
  def: EffectDef;
  dsp: EffectDsp;
  values: Record<string, number>;
  onChange: (id: string, value: number) => void;
  title?: string;
}) {
  const groups = new Map<string, ParamSpec[]>();
  for (const p of def.params) {
    const g = groups.get(p.group) ?? [];
    g.push(p);
    groups.set(p.group, g);
  }

  return (
    <div className="knob-rack insert-knobs" data-demo-shell-only="true">
      <p className="hint">
        Insert <strong>{def.name}</strong> — EffectDef params via <code>setParam</code>.
      </p>
      {[...groups.entries()].map(([group, specs]) => (
        <fieldset key={group}>
          <legend>
            {title}: {group}
          </legend>
          {specs.map((spec) => (
            <label key={spec.id} className="param knob">
              <span>
                {spec.label}
                <em>{formatValue(spec, values[spec.id] ?? spec.default)}</em>
              </span>
              {spec.options ? (
                <select
                  value={String(values[spec.id] ?? spec.default)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    dsp.setParam(spec.id, v);
                    onChange(spec.id, v);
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
                  aria-label={`Insert ${spec.label}`}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={values[spec.id] ?? spec.default}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    dsp.setParam(spec.id, v);
                    onChange(spec.id, v);
                  }}
                />
              )}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
