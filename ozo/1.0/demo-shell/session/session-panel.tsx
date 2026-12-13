/**
 * Core Ableton Session–style view (durable, not TEMP).
 * Skeleton: left packs browser · clip grid · meters/I/O/sends · scene launch ·
 * piano roll · bottom FX chain. Real buses/sends under the hood.
 */
import { Fragment, useEffect, useState } from 'react';
import { InsertParams } from '../hosts/insert-params';
import { ENGINES, INSERTS } from '../registry';
import { CATEGORY_LABELS, groupByCategory } from '../theme';
import { allClips, clipById } from './clips';
import { BUS_IDS, RETURN_IDS, type BusId, type ReturnId } from './graph';
import type { LaunchState } from './launcher';
import { readMeter } from './meter';
import {
  fetchMidiPacks,
  loadPackClip,
  type MidiPackFile,
  type MidiPacksResponse,
} from './midi-packs';
import {
  DEMO_SHELL_SP_BUFFERS,
  spBufferForNode,
  spBufferMs,
} from '../script-processor-buffer';
import { GraphDiagnostic } from './graph-diagnostic-panel';
import { SessionPerfOverlay } from './perf-overlay';
import { PianoRoll } from './piano-roll';
import { startSessionApiBridge } from './api-bridge';
import { bindSession, unbindSession } from './controller';
import { createLiveSession, type LiveSession } from './session';
import { SystemWaveform } from './system-waveform';
import { SCENE_COUNT, type SessionTrackDef, type SynthEngineId } from './tracks';
import type { SimplerSynth } from '../../engines/synths/simpler/engine';
import type { ParamSpec } from '../../engines/synths/engine/types';

function formatDeviceValue(spec: ParamSpec, v: number): string {
  if (spec.options) return spec.options[v] ?? String(v);
  if (spec.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`;
  if (spec.unit === 's') return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (spec.unit === 'ms') return `${Math.round(v)} ms`;
  if (spec.unit === 'dB') return `${v.toFixed(1)} dB`;
  return `${Number(v.toFixed(3))}${spec.unit ? ` ${spec.unit}` : ''}`;
}

type AudioPhase = 'loading' | 'suspended' | 'ready' | 'error';
type BrowserTab = 'instruments' | 'effects' | 'packs';

function levelDb(peak: number): string {
  if (peak <= 0.0001) return '-inf';
  const db = 20 * Math.log10(peak);
  return db.toFixed(1);
}

export function SessionPanel() {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [phase, setPhase] = useState<AudioPhase>('loading');
  const [err, setErr] = useState<string | null>(null);
  const [launch, setLaunch] = useState<LaunchState>({
    playing: {},
    bpm: 120,
    step: 0,
    running: false,
    songPlaying: false,
    songScene: -1,
  });
  const [meters, setMeters] = useState<Record<string, number>>({});
  const [selectedTrack, setSelectedTrack] = useState<string | null>(null);
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  const [browser, setBrowser] = useState<BrowserTab>('packs');
  const [packs, setPacks] = useState<MidiPacksResponse | null>(null);
  const [packStatus, setPackStatus] = useState('');
  const [rev, setRev] = useState(0);
  const [graphOpen, setGraphOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('graph') === '1';
  });
  const refresh = () => setRev((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    let live: LiveSession | null = null;
    let stopBridge = () => {};
    void (async () => {
      try {
        const s = await createLiveSession();
        if (cancelled) {
          s.dispose();
          return;
        }
        live = s;
        s.launcher.onChange = setLaunch;
        bindSession(s);
        stopBridge = await startSessionApiBridge();
        setSession(s);
        setSelectedTrack(s.tracks[0]?.sourceId ?? null);
        setSelectedClip(s.tracks[0]?.slots.find((c) => c) ?? null);
        setPhase(s.ctx.state === 'running' ? 'ready' : 'suspended');
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : String(e));
          setPhase('error');
        }
      }
    })();
    void fetchMidiPacks().then((r) => {
      if (!cancelled) setPacks(r);
    });
    return () => {
      cancelled = true;
      stopBridge();
      if (live) unbindSession(live);
      live?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const resume = () => {
      void session.resume().then(() => {
        setPhase(session.ctx.state === 'running' ? 'ready' : 'suspended');
      });
    };
    window.addEventListener('pointerdown', resume);
    const t = window.setInterval(() => {
      setPhase(session.ctx.state === 'running' ? 'ready' : 'suspended');
    }, 500);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.clearInterval(t);
    };
  }, [session]);

  useEffect(() => {
    if (!session) return;
    return session.onBufferSizeChange(() => refresh());
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const id = window.setInterval(() => {
      const next: Record<string, number> = {};
      for (const [sid, strip] of session.graph.sources) {
        next[sid] = readMeter(strip.meter).peak;
      }
      for (const [bid, bus] of session.graph.buses) next[bid] = readMeter(bus.meter).peak;
      for (const [rid, ret] of session.graph.returns) next[rid] = readMeter(ret.meter).peak;
      next.master = readMeter(session.graph.master.meter).peak;
      setMeters(next);
    }, 50);
    return () => window.clearInterval(id);
  }, [session]);

  const selectedRuntime =
    session && selectedTrack
      ? session.sources.find((s) => s.def.sourceId === selectedTrack) ?? null
      : null;
  void rev;

  if (phase === 'error') {
    return (
      <section className="sv-root">
        <p className="error">{err}</p>
      </section>
    );
  }
  if (!session) {
    return (
      <section className="sv-root">
        <p className="audio-status">booting session…</p>
      </section>
    );
  }

  const tracks = session.tracks;
  const clips = allClips();
  const instruments = ENGINES.filter((e) => e.kind === 'synth');

  const selectSlot = (t: SessionTrackDef, scene: number) => {
    setSelectedTrack(t.sourceId);
    const id = t.slots[scene];
    if (id) setSelectedClip(id);
  };

  const onLoadPack = async (file: MidiPackFile) => {
    setPackStatus(`loading ${file.name}…`);
    try {
      const clip = await loadPackClip(file);
      setPackStatus(clip ? `loaded “${clip.name}”` : 'parse failed');
      if (clip) setSelectedClip(clip.id);
      refresh();
    } catch (e) {
      setPackStatus(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="sv-root">
      {graphOpen ? <GraphDiagnostic session={session} launch={launch} /> : null}
      <header className="sv-top">
        <div className="sv-top-left">
          <strong>Session</strong>
          <span className={`audio-status ${phase}`}>{phase}</span>
          <SystemWaveform session={session} />
        </div>
        <div className="sv-transport">
          <button
            type="button"
            onClick={() => {
              void session.resume().then(() => {
                if (launch.running) session.launcher.stopAll();
                else session.launcher.launchScene(0);
              });
            }}
          >
            {launch.running ? '■ stop' : '▶ scene 1'}
          </button>
          <button
            type="button"
            title="Exclusive scene advance through every filled column (whole song)"
            disabled={launch.running && !launch.songPlaying}
            onClick={() => {
              void session.resume().then(() => {
                if (launch.songPlaying) session.launcher.stopAll();
                else session.launcher.playSong({ barsPerScene: 2, sceneCount: 5 });
              });
            }}
          >
            {launch.songPlaying ? '■ stop song' : '▶ song'}
          </button>
          <button type="button" onClick={() => setGraphOpen((open) => !open)}>
            {graphOpen ? 'hide graph' : 'graph'}
          </button>
          <label>
            bpm
            <input
              type="number"
              min={60}
              max={200}
              value={launch.bpm}
              onChange={(e) => session.launcher.setBpm(Number(e.target.value) || 120)}
            />
          </label>
          <label
            title={
              'Ableton-ish callback buffer (128…4096). ' +
              'Chrome Web Audio cannot set the CoreAudio device buffer like Live ' +
              '(500R8 · 48k · 128 ≈ 9 ms overall). 128 clamps ScriptProcessor to 256. ' +
              'latencyHint applies on Session boot.'
            }
          >
            buffer
            <select
              value={session.bufferSize}
              onChange={(e) => {
                void (async () => {
                  await session.setBufferSize(Number(e.target.value));
                  refresh();
                })();
              }}
            >
              {DEMO_SHELL_SP_BUFFERS.map((n) => {
                const ms = spBufferMs(n, session.ctx.sampleRate);
                const sp = spBufferForNode(n);
                const spNote = sp !== n ? ` · SP ${sp}` : '';
                return (
                  <option key={n} value={n}>
                    {n} · {ms} ms{spNote}
                  </option>
                );
              })}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              void (async () => {
                await session.resume();
                await session.addRandomTracks(10);
                refresh();
              })();
            }}
          >
            +10 tracks
          </button>
          <button
            type="button"
            title="Stress: +100 random tracks (clips stack on early scenes — can exceed 15 concurrent)"
            onClick={() => {
              void (async () => {
                await session.resume();
                await session.addRandomTracks(100);
                refresh();
              })();
            }}
          >
            +100 tracks
          </button>
          <button
            type="button"
            title="Native song: clear → 20 strips, uneven clips across 5 scenes (≤15/scene), ▶ song exclusive 0…4"
            onClick={() => {
              void (async () => {
                await session.resume();
                const defs = await session.buildScatteredSong(20, 15);
                setSelectedTrack(defs[0]?.sourceId ?? null);
                setSelectedClip(defs[0]?.slots.find((c) => c) ?? null);
                refresh();
                // Re-resume after long boot — browsers can suspend during heavy work.
                await session.resume();
                session.launcher.playSong({ barsPerScene: 2, sceneCount: 5 });
              })();
            }}
          >
            20 ≤15 song
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              session.clearAllTracks();
              setSelectedTrack(null);
              setSelectedClip(null);
              refresh();
            }}
          >
            clear strips
          </button>
          <span className="hint">
            {tracks.length} tracks · step {(launch.step % 16) + 1}/16
            {launch.songPlaying ? ` · song sc ${launch.songScene + 1}` : ''} · playing{' '}
            {Object.keys(launch.playing).length} · buf {session.bufferSize}/
            {session.spBufferSize} ·{' '}
            {spBufferMs(session.bufferSize, session.ctx.sampleRate)} ms
          </span>
        </div>
      </header>
      <SessionPerfOverlay session={session} />

      <div className="sv-main">
        {/* Left: Instruments / Effects / Packs */}
        <aside className="sv-browser">
          <nav className="sv-browser-tabs">
            {(['instruments', 'effects', 'packs'] as BrowserTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={browser === tab ? 'on' : ''}
                onClick={() => setBrowser(tab)}
              >
                {tab}
              </button>
            ))}
          </nav>
          <div className="sv-browser-body">
            {browser === 'instruments' && (
              <div>
                {groupByCategory(instruments.map((e) => ({ ...e, engineId: e.id }))).map((g) => (
                  <div key={g.category} className="sv-cat-group" data-category={g.category}>
                    <div className="sv-cat-heading">{g.label}</div>
                    <ul>
                      {g.items.map((e) => (
                        <li key={e.id}>
                          <button
                            type="button"
                            className="linkish"
                            onClick={() => {
                              void (async () => {
                                await session.resume();
                                const def = await session.addTrack(e.id as SynthEngineId);
                                setSelectedTrack(def.sourceId);
                                refresh();
                              })();
                            }}
                          >
                            {e.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {browser === 'effects' && (
              <div>
                {groupByCategory(INSERTS.map((i) => ({ ...i, engineId: i.effectId }))).map((g) => (
                  <div key={g.category} className="sv-cat-group" data-category={g.category}>
                    <div className="sv-cat-heading">{g.label}</div>
                    <ul>
                      {g.items.map((i) => (
                        <li key={i.id}>
                          <button
                            type="button"
                            className="linkish"
                            disabled={!selectedTrack}
                            onClick={() => {
                              if (!selectedTrack) return;
                              void session.setInsert(selectedTrack, i.id).then(refresh);
                            }}
                          >
                            {i.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
            {browser === 'packs' && (
              <div className="sv-packs">
                {!packs && <p className="hint">scanning…</p>}
                {packs && !packs.found && (
                  <p className="hint">
                    Drop <code>.mid</code> into
                    <br />
                    <code>{packs.dropPath || 'session/midi-packs-drop/'}</code>
                  </p>
                )}
                {packs?.packs.map((p) => (
                  <div key={p.id} className="sv-pack-group">
                    <div className="sv-pack-title">{p.id}</div>
                    <ul>
                      {p.files.slice(0, 40).map((f) => (
                        <li key={f.path}>
                          <button type="button" className="linkish" onClick={() => void onLoadPack(f)}>
                            {f.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {packStatus && <p className="hint">{packStatus}</p>}
              </div>
            )}
          </div>
        </aside>

        {/* Session grid + strips */}
        <div className="sv-session">
          <div
            className="sv-grid"
            style={{
              gridTemplateColumns: `repeat(${Math.max(tracks.length, 1)}, 7.2rem) 3.6rem`,
            }}
          >
            {tracks.map((t) => (
              <div
                key={t.sourceId}
                className={`sv-thead ${selectedTrack === t.sourceId ? 'sel' : ''}`}
                data-category={t.category}
                style={{ background: t.color }}
                onClick={() => setSelectedTrack(t.sourceId)}
              >
                <span className="sv-thead-name">{t.label}</span>
                <span className="sv-thead-cat">{CATEGORY_LABELS[t.category]}</span>
              </div>
            ))}
            <div className="sv-thead master">scenes</div>

            {Array.from({ length: SCENE_COUNT }, (_, scene) => (
              <Fragment key={`scene-${scene}`}>
                {tracks.map((t) => {
                  const clipId = t.slots[scene];
                  const active = launch.playing[t.sourceId] === scene;
                  return (
                    <div
                      key={`${t.sourceId}-${scene}`}
                      className={`sv-slot ${active ? 'on' : ''} ${clipId ? 'filled' : 'empty'} ${selectedClip === clipId && selectedTrack === t.sourceId ? 'sel' : ''}`}
                      style={clipId ? { borderColor: t.color } : undefined}
                      onClick={() => selectSlot(t, scene)}
                    >
                      {clipId ? (
                        <button
                          type="button"
                          className="sv-clip"
                          style={{ background: t.color }}
                          onClick={(e) => {
                            e.stopPropagation();
                            selectSlot(t, scene);
                            void session.resume().then(() => {
                              if (active) session.launcher.stopTrack(t.sourceId);
                              else session.launcher.launchClip(t.sourceId, scene);
                            });
                          }}
                        >
                          {active ? '■' : '▶'} {clipById(clipId)?.name ?? clipId}
                        </button>
                      ) : (
                        <span className="sv-stop">■</span>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="sv-scene"
                  onClick={() => {
                    void session.resume().then(() => session.launcher.launchScene(scene));
                  }}
                >
                  ▶ {scene + 1}
                </button>
              </Fragment>
            ))}
          </div>

          {/* Mixer strips: Audio To, sends, meters */}
          <div
            className="sv-mixer"
            style={{
              gridTemplateColumns: `repeat(${Math.max(tracks.length, 1)}, 7.2rem) 3.6rem`,
            }}
          >
            {tracks.map((t) => {
              const strip = session.graph.sources.get(t.sourceId);
              if (!strip) return null;
              const peak = meters[t.sourceId] ?? 0;
              return (
                <div
                  key={t.sourceId}
                  className={`sv-strip ${selectedTrack === t.sourceId ? 'sel' : ''}`}
                  onClick={() => setSelectedTrack(t.sourceId)}
                >
                  <label className="sv-io">
                    <span>Audio To</span>
                    <select
                      value={strip.audioTo}
                      onChange={(e) => {
                        session.setAudioTo(t.sourceId, e.target.value as BusId);
                        refresh();
                      }}
                    >
                      {BUS_IDS.map((b) => (
                        <option key={b} value={b}>
                          {b.replace('bus:', '')}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="sv-io">
                    <span>Send A</span>
                    <select
                      value={strip.sendA.target}
                      onChange={(e) => {
                        session.setSendTarget(t.sourceId, 'A', e.target.value as ReturnId);
                        refresh();
                      }}
                    >
                      {RETURN_IDS.map((r) => (
                        <option key={r} value={r}>
                          {r.replace('return:', '')}
                        </option>
                      ))}
                    </select>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={strip.sendA.level}
                      onChange={(e) => {
                        session.setSendLevel(t.sourceId, 'A', Number(e.target.value));
                        refresh();
                      }}
                    />
                  </label>
                  <label className="sv-io">
                    <span>Send B</span>
                    <select
                      value={strip.sendB.target}
                      onChange={(e) => {
                        session.setSendTarget(t.sourceId, 'B', e.target.value as ReturnId);
                        refresh();
                      }}
                    >
                      {RETURN_IDS.map((r) => (
                        <option key={r} value={r}>
                          {r.replace('return:', '')}
                        </option>
                      ))}
                    </select>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={strip.sendB.level}
                      onChange={(e) => {
                        session.setSendLevel(t.sourceId, 'B', Number(e.target.value));
                        refresh();
                      }}
                    />
                  </label>
                  <div className="sv-fader-row">
                    <input
                      className="sv-fader"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={strip.level}
                      onChange={(e) => {
                        session.graph.setLevel(t.sourceId, Number(e.target.value));
                        refresh();
                      }}
                    />
                    <div className="sv-meter">
                      <div className="sv-meter-fill" style={{ height: `${Math.round(peak * 100)}%` }} />
                    </div>
                  </div>
                  <div className="sv-peak">{levelDb(peak)}</div>
                  <div className="sv-btns">
                    <button
                      type="button"
                      className={`sv-act ${strip.muted ? '' : 'on'}`}
                      style={{ background: strip.muted ? '#555' : t.color }}
                      onClick={(e) => {
                        e.stopPropagation();
                        session.graph.setMute(t.sourceId, !strip.muted);
                        refresh();
                      }}
                    >
                      {tracks.indexOf(t) + 1}
                    </button>
                    <button
                      type="button"
                      className={strip.solo ? 'on' : ''}
                      onClick={(e) => {
                        e.stopPropagation();
                        session.graph.setSolo(t.sourceId, !strip.solo);
                        refresh();
                      }}
                    >
                      S
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Master + buses/returns compact */}
            <div className="sv-strip master">
              <div className="sv-io">
                <span>buses</span>
                {[...session.graph.buses.values()].map((b) => (
                  <label key={b.id}>
                    {b.id.replace('bus:', '')}
                    {b.lock ? ' 🔒' : ''}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={b.level}
                      onChange={(e) => {
                        session.graph.setLevel(b.id, Number(e.target.value));
                        refresh();
                      }}
                    />
                    <span className="hint">
                      →{b.send.target.replace('return:', '')}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={b.send.level}
                      onChange={(e) => {
                        session.graph.setBusSendLevel(b.id, Number(e.target.value));
                        refresh();
                      }}
                    />
                  </label>
                ))}
                {[...session.graph.returns.values()].map((r) => (
                  <label key={r.id}>
                    {r.id.replace('return:', '')}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={r.level}
                      onChange={(e) => {
                        session.graph.setLevel(r.id, Number(e.target.value));
                        refresh();
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="sv-fader-row">
                <input
                  className="sv-fader"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={session.graph.master.level}
                  onChange={(e) => {
                    session.graph.setLevel('master', Number(e.target.value));
                    refresh();
                  }}
                />
                <div className="sv-meter">
                  <div
                    className="sv-meter-fill"
                    style={{ height: `${Math.round((meters.master ?? 0) * 100)}%` }}
                  />
                </div>
              </div>
              <div className="sv-peak">{levelDb(meters.master ?? 0)}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Detail: piano roll + FX chain */}
      <div className="sv-detail">
        <PianoRoll
          clipId={selectedClip}
          color={tracks.find((t) => t.sourceId === selectedTrack)?.color ?? '#8a8a8a'}
        />
        <div className="sv-fx">
          <div className="sv-fx-head">
            Device chain
            {selectedRuntime && (
              <select
                value={selectedRuntime.def.insert ?? ''}
                onChange={(e) => {
                  void session
                    .setInsert(selectedRuntime.def.sourceId, e.target.value || null)
                    .then(refresh);
                }}
              >
                <option value="">(no insert)</option>
                {INSERTS.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="sv-fx-row">
            {selectedRuntime && (
              <div className="sv-fx-device">
                <div className="knob-rack insert-knobs" data-demo-shell-only="true">
                  <p className="hint">
                    Instrument <strong>{selectedRuntime.engine.name}</strong> — device strip
                    {selectedRuntime.def.engineId === 'simpler' && (
                      <>
                        {' · '}
                        {(selectedRuntime.engine as SimplerSynth).loadedSampleName}
                      </>
                    )}
                  </p>
                  {selectedRuntime.def.engineId === 'simpler' && (
                    <label className="param knob">
                      <span>Load sample</span>
                      <input
                        type="file"
                        accept="audio/*,.wav,.mp3,.ogg,.flac,.aif,.aiff"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file || !session) return;
                          void (async () => {
                            const ab = await file.arrayBuffer();
                            const buf = await session.ctx.decodeAudioData(ab.slice(0));
                            (selectedRuntime.engine as SimplerSynth).loadSample(buf, file.name);
                            refresh();
                          })();
                        }}
                      />
                    </label>
                  )}
                  {selectedRuntime.engine.params.map((spec) => (
                    <label key={spec.id} className="param knob">
                      <span>
                        {spec.label}
                        <em>{formatDeviceValue(spec, selectedRuntime.engine.getParam(spec.id))}</em>
                      </span>
                      {spec.options ? (
                        <select
                          value={String(selectedRuntime.engine.getParam(spec.id))}
                          onChange={(ev) => {
                            selectedRuntime.engine.setParam(spec.id, Number(ev.target.value));
                            refresh();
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
                          value={selectedRuntime.engine.getParam(spec.id)}
                          onChange={(ev) => {
                            selectedRuntime.engine.setParam(spec.id, Number(ev.target.value));
                            refresh();
                          }}
                        />
                      )}
                    </label>
                  ))}
                </div>
              </div>
            )}
            {selectedRuntime?.insert && selectedRuntime.effectDef ? (
              <div className="sv-fx-device">
                <InsertParams
                  def={selectedRuntime.effectDef}
                  dsp={selectedRuntime.insert.dsp}
                  values={selectedRuntime.insertValues}
                  onChange={(id, v) => {
                    selectedRuntime.insertValues[id] = v;
                    refresh();
                  }}
                  title={selectedRuntime.effectDef.name}
                />
              </div>
            ) : null}
            <div className="sv-fx-drop">Drop Audio Effects Here</div>
          </div>
        </div>
      </div>

      {/* Hidden unused to quiet lint if clips unused in assign UI */}
      <datalist id="sv-clips">
        {clips.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </datalist>
    </section>
  );
}
