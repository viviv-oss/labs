import { useEffect, useRef, useState } from 'react';
import { disposeSynth } from './audio-teardown';
import { soloContext } from './session-checks';
import { ChipPanel } from './hosts/chip-panel';
import { EffectPanel } from './hosts/effect-panel';
import { StressPanel } from './hosts/stress-panel';
import { SynthPanel } from './hosts/synth-panel';
import { ENGINES, createEffect, createSynth, type EngineEntry } from './registry';
import type { SynthEngine } from '../engines/synths/engine/types';
import type { EffectDef } from '../engines/effects/core';
import type { SceneApply } from './temp/scenes/apply';
import { sceneToApply, type DemoScene } from './temp/scenes/defs';
import { SessionPanel } from './session/session-panel';
import { OZO_MARK } from './theme';
import { OZO_SHELL_TITLE } from './version';
import { DawPanel } from './temp/daw/daw-panel';
import { ScenesPanel } from './temp/scenes/scenes-panel';

type ShellMode = 'engines' | 'scenes' | 'session' | 'daw' | 'stress';

function initialMode(): ShellMode {
  if (typeof window === 'undefined') return 'engines';
  const q = new URLSearchParams(window.location.search).get('mode');
  if (q === 'session' || q === 'engines' || q === 'scenes' || q === 'daw' || q === 'stress') {
    return q;
  }
  // Tauri 2 Session scatter app boots straight into session.
  if ('__TAURI_INTERNALS__' in window || '__TAURI__' in window) return 'session';
  return 'engines';
}

export function App() {
  const [mode, setMode] = useState<ShellMode>(initialMode);
  const [id, setId] = useState('bassline');
  const entry = ENGINES.find((e) => e.id === id) ?? ENGINES[0]!;
  const [synth, setSynth] = useState<SynthEngine | null>(null);
  const [effect, setEffect] = useState<EffectDef | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [sceneApply, setSceneApply] = useState<SceneApply | null>(null);
  const sceneToken = useRef(0);

  // Engines mode: only the selected host may own a context. TEMP DAW hosts many sources on one
  // shared context instead — leave engines mode (or open DAW) so solo-host graphs dispose first.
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

  const pickScene = (scene: DemoScene) => {
    sceneToken.current += 1;
    setSceneId(scene.id);
    setSceneApply(sceneToApply(scene, sceneToken.current));
    setId(scene.engine);
    setMode('engines');
  };

  return (
    <div className="shell">
      <header className="top">
        <div className="top-brand">
          <img className="ozo-mark" src={OZO_MARK.small} alt="" width={26} height={26} />
          <h1>{OZO_SHELL_TITLE}</h1>
        </div>
        <p>
          Labs throwaway host for descriptive engines. Product pages are not used.
          Polish experiments live under <code>demo-shell/temp/</code> (TEMP).
        </p>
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
            className={mode === 'scenes' ? 'tab on' : 'tab'}
            onClick={() => setMode('scenes')}
          >
            TEMP scenes
          </button>
          <button
            type="button"
            className={mode === 'session' ? 'tab on' : 'tab'}
            onClick={() => setMode('session')}
          >
            session
          </button>
          <button
            type="button"
            className={mode === 'daw' ? 'tab on' : 'tab'}
            onClick={() => setMode('daw')}
          >
            TEMP DAW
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
                onClick={() => {
                  setId(e.id);
                  setSceneId(null);
                  setSceneApply(null);
                }}
              >
                {e.label}
              </button>
            ))}
          </nav>
        )}
      </header>
      {mode === 'stress' ? (
        <StressPanel />
      ) : mode === 'session' ? (
        <SessionPanel />
      ) : mode === 'daw' ? (
        <DawPanel />
      ) : mode === 'scenes' ? (
        <ScenesPanel activeId={sceneId} onPick={pickScene} />
      ) : (
        <>
          {err && <p className="error">{err}</p>}
          {sceneId && (
            <p className="hint temp-banner">
              TEMP scene <strong>{sceneId}</strong> applied — tweak knobs or pick another from TEMP scenes.
            </p>
          )}
          {entry.kind === 'synth' && synth && (
            <SynthPanel
              key={entry.id}
              engine={synth}
              title={entry.label}
              engineId={entry.id}
              sceneApply={sceneApply}
            />
          )}
          {entry.kind === 'effect' && effect && (
            <EffectPanel key={entry.id} def={effect} title={entry.label} sceneApply={sceneApply} />
          )}
          {entry.kind === 'chip' && <ChipPanel key={entry.id} />}
          {entry.kind === 'fm-vocal' && (
            <section className="panel">
              <h2>fm-vocal</h2>
              <p className="blurb">
                Phase 2: fixture Phrase → writeVox → VoxLayer (needs row clock). Use the{' '}
                <strong>formant-synth</strong> tab (or TEMP scene Soft choir) to hear the shared engine now.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
