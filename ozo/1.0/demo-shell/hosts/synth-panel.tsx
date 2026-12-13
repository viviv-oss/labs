/**
 * DEMO-SHELL ONLY. Throwaway host: page-load audio, knob rack for every setParam,
 * effect insert + insert params, drum pads + note keys via TEMP MIDI pipe.
 * Do not ship into product.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EffectDef } from '../../engines/effects/core';
import type { ParamSpec, SynthEngine } from '../../engines/synths/engine/types';
import { qwertyNote } from '../keys/qwerty';
import { ccForParam, type CcMap } from '../midi/cc-map';
import { contextReadyForNote, soloContext } from '../session-checks';
import { INSERTS, createEffect } from '../registry';
import { DrumPadInjectors } from '../temp/midi-pipe/drum-pads';
import { QWERTY, VOICE_NOTE, type VoiceId } from '../temp/midi-pipe/gm';
import { attachWebMidiIngress } from '../temp/midi-pipe/ingress-web';
import { DRUM_MIDI_CH, MELODIC_MIDI_CH, MidiPipe } from '../temp/midi-pipe/pipe';
import { makeSynthMidiSink, type SynthMidiSink } from '../temp/midi-pipe/sink-synth';
import type { SceneApply } from '../temp/scenes/apply';
import { PresetsPanel } from '../temp/presets/presets-panel';
import type { SimplerSynth } from '../../engines/synths/simpler/engine';
import { makeEffectInsert, type LiveInsert } from './effect-insert';
import { InsertParams } from './insert-params';
import { MidiSurface } from './midi-surface';
import { PerfOverlay } from './perf-overlay';

function formatValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  return `${Number(v.toFixed(3))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

type AudioPhase = 'loading' | 'suspended' | 'ready';

function sourceIdFor(engineId: string): string {
  return `source:${engineId}`;
}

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
  const isDrum = engineId === 'drum-machine';
  const isSimpler = engineId === 'simpler';
  const [phase, setPhase] = useState<AudioPhase>('loading');
  const [sampleLabel, setSampleLabel] = useState(
    isSimpler ? (engine as SimplerSynth).loadedSampleName : '',
  );
  const [ctx, setCtx] = useState<AudioContext | null>(null);
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(engine.params.map((p) => [p.id, engine.getParam(p.id)])),
  );
  const [held, setHeld] = useState<Set<number>>(() => new Set());
  const [midiDetail, setMidiDetail] = useState('…');
  const [midiStatus, setMidiStatus] = useState('');
  const [ccMap, setCcMap] = useState<CcMap>({});
  const [learning, setLearning] = useState<string | null>(null);
  /** Click sticks until the next CC; hover is temporary and cleared on leave. */
  const [stickyLearn, setStickyLearn] = useState(false);
  const [insertId, setInsertId] = useState('');
  const [insertDef, setInsertDef] = useState<EffectDef | null>(null);
  const [insertValues, setInsertValues] = useState<Record<string, number>>({});
  const liveInsert = useRef<LiveInsert | null>(null);
  const pipeRef = useRef<MidiPipe | null>(null);
  const sinkRef = useRef<SynthMidiSink | null>(null);
  const midiRetry = useRef<() => Promise<unknown>>(() => Promise.resolve());
  const [pipe, setPipe] = useState<MidiPipe | null>(null);

  // Graph + TEMP MIDI pipe (ingress → ring → channel→source) on mount.
  useEffect(() => {
    const audio = engine.start();
    soloContext(audio);
    setCtx(audio);

    const nextPipe = new MidiPipe();
    pipeRef.current = nextPipe;
    setPipe(nextPipe);
    const sink = makeSynthMidiSink(engine, {
      sourceId: sourceIdFor(engineId),
      midiChannels: isDrum ? [DRUM_MIDI_CH, MELODIC_MIDI_CH] : [MELODIC_MIDI_CH],
      acceptGmAny: isDrum,
      hooks: {
        onParam: (paramId, value) => setValues((s) => ({ ...s, [paramId]: value })),
        onMap: (map, arm) => {
          setCcMap(map);
          setLearning(arm);
          if (!arm) setStickyLearn(false);
        },
      },
    });
    sinkRef.current = sink;
    nextPipe.registerSource(sink);
    nextPipe.startAudioDrain(audio, 1024); // demo default; Session transport owns live buffer UI

    let stopIngress = () => {};
    void attachWebMidiIngress(nextPipe, {
      // Solo host: keep wire channel for drums (GM-any); force melodic to ch0.
      forceChannel: isDrum ? null : MELODIC_MIDI_CH,
      onStatus: (s) => {
        setMidiStatus(s.status);
        setMidiDetail(s.detail);
        midiRetry.current = s.retry;
      },
    }).then((a) => {
      stopIngress = a.stop;
      midiRetry.current = a.retry;
      setMidiStatus(a.status);
      setMidiDetail(a.detail);
      setCcMap(sink.getMap());
      setLearning(sink.getLearning());
    });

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
      stopIngress();
      nextPipe.stopDrain();
      nextPipe.unregisterSource(sink.sourceId);
      pipeRef.current = null;
      sinkRef.current = null;
      setPipe(null);
    };
  }, [engine, engineId, isDrum]);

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

  // Effect insert graph + exposed EffectDef params for knobs.
  useEffect(() => {
    const audio = engine.context;
    if (!audio || !engine.setInsert) return;
    let cancelled = false;
    liveInsert.current = null;
    setInsertDef(null);
    setInsertValues({});
    if (!insertId) {
      engine.setInsert(null);
      return;
    }
    const choice = INSERTS.find((i) => i.id === insertId);
    if (!choice) return;
    void (async () => {
      const def = await createEffect(choice.effectId);
      if (cancelled) return;
      const live = makeEffectInsert(audio, def, choice.mode);
      liveInsert.current = live;
      engine.setInsert?.(live);
      const seed = Object.fromEntries(def.params.map((p) => [p.id, p.default]));
      if (choice.mode !== undefined) {
        seed.mode = choice.mode;
        live.dsp.setParam('mode', choice.mode);
      }
      setInsertDef(def);
      setInsertValues(seed);
    })();
    return () => {
      cancelled = true;
      try {
        engine.setInsert?.(null);
      } catch {
        /* */
      }
      liveInsert.current?.stop();
      liveInsert.current = null;
    };
  }, [engine, insertId, ctx]);

  const noteOn = useCallback(
    (note: number) => {
      if (!contextReadyForNote(engine.context?.state)) void engine.context?.resume();
      const pipe = pipeRef.current;
      if (pipe) {
        pipe.injectNoteOn(isDrum ? DRUM_MIDI_CH : MELODIC_MIDI_CH, note, Math.round(0.85 * 127));
      } else {
        engine.noteOn(note, 0.85);
      }
      setHeld((h) => new Set(h).add(note));
    },
    [engine, isDrum],
  );
  const noteOff = useCallback(
    (note: number) => {
      const pipe = pipeRef.current;
      if (pipe) pipe.injectNoteOff(isDrum ? DRUM_MIDI_CH : MELODIC_MIDI_CH, note);
      else engine.noteOff(note);
      setHeld((h) => {
        const n = new Set(h);
        n.delete(note);
        return n;
      });
    },
    [engine, isDrum],
  );

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) return;

      if (isDrum) {
        const voice = QWERTY[e.key.toLowerCase()] as VoiceId | undefined;
        if (voice) {
          e.preventDefault();
          const p = pipeRef.current;
          if (!p) return;
          const note = VOICE_NOTE[voice];
          p.injectNoteOn(DRUM_MIDI_CH, note, 110);
          p.injectNoteOff(DRUM_MIDI_CH, note);
          return;
        }
      }

      const n = qwertyNote(e.code);
      if (n == null) return;
      e.preventDefault();
      noteOn(n);
    };
    const up = (e: KeyboardEvent) => {
      if (isDrum) return;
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
  }, [noteOn, noteOff, isDrum]);

  const groups = new Map<string, ParamSpec[]>();
  for (const p of engine.params) {
    const g = groups.get(p.group) ?? [];
    g.push(p);
    groups.set(p.group, g);
  }

  const status =
    phase === 'ready' ? 'audio ready' : phase === 'suspended' ? 'audio suspended — click the page' : 'audio loading';

  const armClick = (paramId: string) => {
    const sink = sinkRef.current;
    if (!sink) return;
    if (learning === paramId && stickyLearn) {
      sink.armLearn(null);
      setStickyLearn(false);
      return;
    }
    sink.armLearn(paramId);
    setStickyLearn(true);
  };

  return (
    <section className="panel" data-demo-shell-only="true">
      <header className="panel-head">
        <h2>{title}</h2>
        <span className={`audio-status ${phase}`} role="status">
          {status}
        </span>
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
        <button
          type="button"
          className={`midi-status ${midiStatus}`}
          title="Click to allow Web MIDI (needed in Grok Simple Browser / Electron)."
          onClick={() => {
            void midiRetry.current();
          }}
        >
          MIDI: {midiDetail}
        </button>
        {sinkRef.current && Object.keys(ccMap).length > 0 && (
          <button type="button" className="learn-clear" onClick={() => sinkRef.current?.clearMap()}>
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
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
      </label>

      {isSimpler && (
        <label className="preset">
          Sample ({sampleLabel || 'builtin'})
          <input
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.aif,.aiff"
            onChange={(e) => {
              const file = e.target.files?.[0];
              const audio = engine.context;
              if (!file || !audio) return;
              void (async () => {
                const ab = await file.arrayBuffer();
                const buf = await audio.decodeAudioData(ab.slice(0));
                (engine as SimplerSynth).loadSample(buf, file.name);
                setSampleLabel(file.name);
              })();
            }}
          />
        </label>
      )}

      {isDrum && pipe ? (
        <DrumPadInjectors pipe={pipe} />
      ) : (
        <MidiSurface engine={engine} held={held} onNote={noteOn} offNote={noteOff} />
      )}
      <p className="hint">
        {isDrum
          ? 'TEMP drum MIDI: pads/keys inject GM notes into the pipe → source:drum-machine (Kick=36).'
          : 'Keys A–K (and black-key row W E T Y U). Learn: click or hover Learn, then turn any controller knob.'}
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
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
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

      {insertDef && liveInsert.current && (
        <InsertParams
          def={insertDef}
          dsp={liveInsert.current.dsp}
          values={insertValues}
          onChange={(id, v) => setInsertValues((s) => ({ ...s, [id]: v }))}
        />
      )}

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
                        <option key={label} value={i}>
                          {label}
                        </option>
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
                      if (!stickyLearn) sinkRef.current?.armLearn(spec.id);
                    }}
                    onPointerLeave={() => {
                      if (!stickyLearn && learning === spec.id) sinkRef.current?.armLearn(null);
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
