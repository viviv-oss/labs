import { useEffect, useState } from 'react';
import { disposeSynth } from './audio-teardown';
import { soloContext } from './session-checks';
import { ChipPanel } from './hosts/chip-panel';
import { EffectPanel } from './hosts/effect-panel';
import { StressPanel } from './hosts/stress-panel';
import { SynthPanel } from './hosts/synth-panel';
import { ENGINES, createEffect, createSynth, type EngineEntry } from './registry';
import type { SynthEngine } from '../engines/synths/engine/types';
import type { EffectDef } from '../engines/effects/core';

type ShellMode = 'engines' | 'stress';

export function App() {
  const [mode, setMode] = useState<ShellMode>('engines');
  const [id, setId] = useState('bassline');
  const entry = ENGINES.find((e) => e.id === id) ?? ENGINES[0]!;
  const [synth, setSynth] = useState<SynthEngine | null>(null);
  const [effect, setEffect] = useState<EffectDef | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Only the selected engine host may own an AudioContext → destination. Leaving engines
  // mode (or switching tabs) disposes the previous synth; chip/effect panels tear down on unmount.
  useEffect(() => {
    if (mode !== 'engines' || entry.kind !== 'synth') {
      setSynth(null);
      setEffect(null);
      return;
    }
    let cancelled = false;
    let created: SynthEngine | null = null;
    setSynth(null);
    setEffect(null);
    setErr(null);
    (async () => {
      try {
        const e = await createSynth(entry.id);
        if (cancelled) {
          disposeSynth(e);
          return;
        }
        const audio = e.start();
        soloContext(audio);
        created = e;
        setSynth(e);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      disposeSynth(created);
      setSynth(null);
    };
  }, [mode, entry.id, entry.kind]);

  useEffect(() => {
    if (mode !== 'engines' || entry.kind !== 'effect') {
      setEffect(null);
      return;
    }
    let cancelled = false;
    setEffect(null);
    setErr(null);
    (async () => {
      try {
        const d = await createEffect(entry.id);
        if (!cancelled) setEffect(d);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      setEffect(null);
    };
  }, [mode, entry.id, entry.kind]);

  return (
    <div className="shell">
      <header className="top">
        <h1>ozo 1.0 · demo shell</h1>
        <p>Labs-native host for the nine engines. Product pages/shells are not used.</p>
        <nav className="tabs mode-tabs">
          <button
            type="button"
            className={mode === 'engines' ? 'tab on' : 'tab'}
            onClick={() => setMode('engines')}
          >
            engines
          </button>
          <button
            type="button"
            className={mode === 'stress' ? 'tab on' : 'tab'}
            onClick={() => setMode('stress')}
          >
            stress
          </button>
        </nav>
        {mode === 'engines' && (
          <nav className="tabs">
            {ENGINES.map((e: EngineEntry) => (
              <button
                key={e.id}
                type="button"
                className={e.id === id ? 'tab on' : 'tab'}
                onClick={() => setId(e.id)}
              >
                {e.label}
              </button>
            ))}
          </nav>
        )}
      </header>
      {mode === 'stress' ? (
        <StressPanel />
      ) : (
        <>
          {err && <p className="error">{err}</p>}
          {entry.kind === 'synth' && synth && <SynthPanel key={entry.id} engine={synth} title={entry.label} />}
          {entry.kind === 'effect' && effect && <EffectPanel key={entry.id} def={effect} title={entry.label} />}
          {entry.kind === 'chip' && <ChipPanel key={entry.id} />}
          {entry.kind === 'fm-vocal' && (
            <section className="panel">
              <h2>fm-vocal</h2>
              <p className="blurb">
                Phase 2: fixture Phrase → writeVox → VoxLayer (needs row clock). Use the{' '}
                <strong>formant-synth</strong> tab to hear the shared engine now.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
