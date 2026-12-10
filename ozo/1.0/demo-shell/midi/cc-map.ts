/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Generic CC → paramId map, optional sequential auto-map, localStorage persistence.
 * No controller brand or device hardcoding.
 */

export type CcMap = Record<string, string>; // cc number as string → param id

const PREFIX = 'ozo.demo-shell.midi-cc.';

export function storageKey(engineId: string): string {
  return `${PREFIX}${engineId}`;
}

export function loadCcMap(engineId: string): CcMap {
  try {
    const raw = localStorage.getItem(storageKey(engineId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: CcMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && typeof v === 'string' && v) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCcMap(engineId: string, map: CcMap): void {
  try {
    localStorage.setItem(storageKey(engineId), JSON.stringify(map));
  } catch {
    /* quota / private mode */
  }
}

/** Bind CC → param; one param keeps one CC (drops any previous CC for that param). */
export function bindCc(map: CcMap, cc: number, paramId: string): CcMap {
  const next: CcMap = {};
  for (const [k, v] of Object.entries(map)) {
    if (v !== paramId) next[k] = v;
  }
  next[String(cc)] = paramId;
  return next;
}

export function unbindParam(map: CcMap, paramId: string): CcMap {
  const next: CcMap = {};
  for (const [k, v] of Object.entries(map)) {
    if (v !== paramId) next[k] = v;
  }
  return next;
}

export function ccForParam(map: CcMap, paramId: string): number | null {
  for (const [k, v] of Object.entries(map)) {
    if (v === paramId) return Number(k);
  }
  return null;
}

/**
 * Sequential auto-map when a CC has no learned binding: walk params in order,
 * skip CC7 (volume). Returns a param id or null.
 */
export function sequentialParamId(paramIds: readonly string[], cc: number): string | null {
  if (cc === 7 || paramIds.length === 0) return null;
  // Prefer CCs commonly used as continuous controls (1–31, 70–119) without branding.
  const idx = cc < 7 ? cc - 1 : cc - 2;
  if (idx < 0) return null;
  return paramIds[idx % paramIds.length] ?? null;
}
