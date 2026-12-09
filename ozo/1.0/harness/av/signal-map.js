// Folof-style SignalMap (labs copy of the product contract shape — not imported from product).
// Spectral-band → uniform + MIDI-CC assign mapping. Pure maths; shared by page + tests.

export const SPECTRAL_BANDS = ['rms', 'low', 'mid', 'high', 'centroid', 'onset', 'kick'] ;

export const CURVES = ['linear', 'ease', 'exp', 'log', 'step'];

/**
 * @typedef {{
 *   param: string,
 *   source: string,
 *   amount: number,
 *   smooth?: number,
 *   curve?: 'linear'|'ease'|'exp'|'log'|'step',
 *   lo?: number,
 *   hi?: number,
 * }} SignalMap
 */

/**
 * @typedef {{
 *   param: string,
 *   cc: number,
 *   channel?: number,
 *   amount?: number,
 *   smooth?: number,
 * }} MidiCcAssign
 */

export function shape(v, curve = 'linear') {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  switch (curve) {
    case 'ease': return x * x * (3 - 2 * x);
    case 'exp': return x * x;
    case 'log': return Math.sqrt(x);
    case 'step': return x >= 0.5 ? 1 : 0;
    default: return x;
  }
}

/** Map raw 0..1 through lo/hi + curve → 0..1. */
export function mapValue(m, raw) {
  const lo = m.lo ?? 0;
  const hi = m.hi ?? 1;
  const x = hi > lo ? (raw - lo) / (hi - lo) : raw >= hi ? 1 : 0;
  return shape(x, m.curve);
}

export function smoothTo(prev, target, dt, tau) {
  if (!(tau > 0)) return target;
  return prev + (target - prev) * (1 - Math.exp(-Math.max(0, dt) / tau));
}

export function applyMap(base, min, max, amount, signal01, strength = 1) {
  const v = base + amount * strength * signal01 * (max - min);
  return v < min ? min : v > max ? max : v;
}

/** Build N spectral → param maps cycling through SPECTRAL_BANDS. */
export function spectralAssigns(n, params) {
  /** @type {SignalMap[]} */
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      param: params[i % params.length],
      source: SPECTRAL_BANDS[i % SPECTRAL_BANDS.length],
      amount: 0.15 + (i % 5) * 0.05,
      smooth: 0.05 + (i % 3) * 0.05,
      curve: CURVES[i % CURVES.length],
    });
  }
  return out;
}

/** Build N MIDI-CC → param assigns (CC 1..119 cycling). */
export function midiCcAssigns(n, params) {
  /** @type {MidiCcAssign[]} */
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      param: params[i % params.length],
      cc: 1 + (i % 119),
      channel: i % 16,
      amount: 0.5,
      smooth: 0.02,
    });
  }
  return out;
}

/**
 * Apply maps + CC state into param bag for one frame.
 * @param {Record<string, number>} base
 * @param {{min:number,max:number}} ranges
 * @param {SignalMap[]} maps
 * @param {Record<string, number>} signals
 * @param {MidiCcAssign[]} ccAssigns
 * @param {Record<string, number>} ccState  key `${ch}:${cc}` → 0..1
 * @param {Map<string, number>} smoothState
 * @param {number} dt
 * @param {number} strength
 */
export function resolveParams(base, ranges, maps, signals, ccAssigns, ccState, smoothState, dt, strength = 1) {
  /** @type {Record<string, number>} */
  const out = { ...base };
  for (const m of maps) {
    const raw = signals[m.source] ?? 0;
    const key = `${m.param}<${m.source}`;
    const target = mapValue(m, raw);
    const s = smoothTo(smoothState.get(key) ?? target, target, dt, m.smooth ?? 0);
    smoothState.set(key, s);
    const r = ranges[m.param] ?? { min: 0, max: 1 };
    out[m.param] = applyMap(out[m.param] ?? r.min, r.min, r.max, m.amount, s, strength);
  }
  for (const a of ccAssigns) {
    const ch = a.channel ?? 0;
    const raw = ccState[`${ch}:${a.cc}`] ?? 0;
    const key = `${a.param}<cc${a.cc}`;
    const target = raw;
    const s = smoothTo(smoothState.get(key) ?? target, target, dt, a.smooth ?? 0);
    smoothState.set(key, s);
    const r = ranges[a.param] ?? { min: 0, max: 1 };
    const amount = a.amount ?? 1;
    out[a.param] = applyMap(out[a.param] ?? r.min, r.min, r.max, amount, s, strength);
  }
  return out;
}
