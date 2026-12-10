/**
 * TEMP — Save / list / load exportable param presets on synth & drum panels.
 */
import { useCallback, useEffect, useState } from 'react';
import type { SynthEngine } from '../../../engines/synths/engine/types';
import {
  applyPresetParams,
  captureLivePreset,
  type CaptureScope,
} from './capture';
import { downloadPresetJson, listPresets, savePreset } from './storage';
import type { DemoShellPreset } from './types';

export function PresetsPanel({
  engine,
  engineId,
  insertId = '',
  onApplied,
}: {
  engine: SynthEngine;
  /** Registry id (drum-machine, bassline, …) — not the engine's internal id. */
  engineId: string;
  insertId?: string;
  /** Refresh host knob state after load. */
  onApplied?: () => void;
}) {
  const isDrums = engineId === 'drum-machine';
  const [name, setName] = useState('');
  const [scope, setScope] = useState<CaptureScope>(isDrums ? 'kick' : 'all');
  const [list, setList] = useState<DemoShellPreset[]>([]);
  const [backend, setBackend] = useState<'disk' | 'local'>('local');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState('');

  const refresh = useCallback(async () => {
    const { presets, backend: b } = await listPresets(engineId);
    setList(presets);
    setBackend(b);
    if (selected && !presets.some((p) => p.id === selected)) setSelected('');
  }, [engineId, selected]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setScope(isDrums ? 'kick' : 'all');
  }, [isDrums, engineId]);

  const onSave = async () => {
    const label = name.trim() || (scope === 'kick' ? 'Kick find' : 'Live find');
    setBusy(true);
    setStatus(null);
    try {
      const preset = captureLivePreset({
        engine,
        engineId,
        name: label,
        scope: isDrums ? scope : 'all',
        insert: insertId,
      });
      const result = await savePreset(preset);
      downloadPresetJson(preset);
      setName('');
      setSelected(preset.id);
      setStatus(
        result.path
          ? `Saved TEMP/exportable → temp/presets/${result.path} (+ download)`
          : `Saved to localStorage + download (${result.backend}${result.error ? `; ${result.error}` : ''})`,
      );
      await refresh();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onLoad = () => {
    const preset = list.find((p) => p.id === selected);
    if (!preset) return;
    applyPresetParams(engine, preset);
    onApplied?.();
    setStatus(
      `Loaded “${preset.name}”${preset.voiceSlice ? ` (${preset.voiceSlice.voice} slice)` : ''} · ${preset.mark}`,
    );
  };

  const onExport = () => {
    const preset = list.find((p) => p.id === selected);
    if (!preset) return;
    downloadPresetJson(preset);
    setStatus(`Downloaded ${preset.id}.json`);
  };

  return (
    <fieldset className="presets-box" data-demo-shell-only="true">
      <legend>TEMP presets (exportable)</legend>
      <p className="hint">
        Save live knobs{isDrums ? ' (or Kick slice)' : ''} as durable JSON under{' '}
        <code>demo-shell/temp/presets/</code>. Marked TEMP/exportable — not product Ozo. Backend:{' '}
        <em>{backend}</em>.
      </p>
      <div className="presets-row">
        <label>
          Name
          <input
            type="text"
            value={name}
            placeholder={isDrums ? 'e.g. punchy kick' : 'e.g. acid tweak'}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
        </label>
        <label>
          Engine
          <input type="text" value={engineId} readOnly aria-readonly="true" />
        </label>
        {isDrums && (
          <label>
            Scope
            <select value={scope} onChange={(e) => setScope(e.target.value as CaptureScope)}>
              <option value="kick">Kick (+ mix)</option>
              <option value="all">All voices</option>
            </select>
          </label>
        )}
        <button type="button" disabled={busy} onClick={() => void onSave()}>
          {busy ? 'Saving…' : 'Save preset'}
        </button>
      </div>
      <div className="presets-row">
        <label className="preset-list">
          Saved
          <select value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="">—</option>
            {list.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.voiceSlice ? ` · ${p.voiceSlice.voice}` : ''}
                {p.source === 'scene-seed' ? ' · seed' : ''}
              </option>
            ))}
          </select>
        </label>
        <button type="button" disabled={!selected} onClick={onLoad}>
          Load
        </button>
        <button type="button" disabled={!selected} onClick={onExport}>
          Download JSON
        </button>
        <button type="button" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {status && <p className="hint presets-status">{status}</p>}
    </fieldset>
  );
}
