/**
 * TEMP — working DAW view: multi-source mixer + buses/returns + clip sequencer.
 * Demo-shell only. Hear all instruments; mess with mixers; assemble a MIDI track.
 */
import { useEffect, useState } from 'react';
import { CLIPS } from './patterns';
import { createDawSession, type DawSession } from './session';
import type { SequencerState } from './sequencer';
import { DEMO_GRAPH } from './graph';

type AudioPhase = 'loading' | 'suspended' | 'ready' | 'error';

export function DawPanel() {
  const [session, setSession] = useState<DawSession | null>(null);
  const [phase, setPhase] = useState<AudioPhase>('loading');
  const [err, setErr] = useState<string | null>(null);
  const [seq, setSeq] = useState<SequencerState>({ playing: false, step: 0, bpm: 120, bars: 1 });
  const [, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    let live: DawSession | null = null;
    setPhase('loading');
    setErr(null);
    void (async () => {
      try {
        const s = await createDawSession();
        if (cancelled) {
          s.dispose();
          return;
        }
        live = s;
        s.sequencer.onChange = setSeq;
        setSession(s);
        setPhase(s.ctx.state === 'running' ? 'ready' : 'suspended');
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : String(e));
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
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
      if (session.ctx.state === 'running') setPhase('ready');
      else if (session.ctx.state === 'suspended') setPhase('suspended');
    }, 400);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.clearInterval(t);
    };
  }, [session]);

  if (phase === 'error') {
    return (
      <section className="panel daw-panel">
        <h2>TEMP DAW</h2>
        <p className="error">{err}</p>
      </section>
    );
  }

  if (!session) {
    return (
      <section className="panel daw-panel">
        <h2>TEMP DAW</h2>
        <p className="audio-status">booting shared graph…</p>
      </section>
    );
  }

  const { graph } = session;

  return (
    <section className="panel daw-panel">
      <div className="panel-head">
        <h2>TEMP DAW</h2>
        <span className={`audio-status ${phase}`}>{phase}</span>
      </div>
      <p className="blurb">
        Shared context · sources → buses → master · sends → returns. MIDI pipe drives every
        engine (not drums alone). Solo/mute are strip gains — they never close other graphs.
      </p>

      <div className="daw-transport">
        <button
          type="button"
          onClick={() => {
            void session.resume().then(() => {
              if (seq.playing) session.sequencer.stop();
              else session.sequencer.play();
            });
          }}
        >
          {seq.playing ? 'stop' : 'play full track'}
        </button>
        <label>
          bpm
          <input
            type="number"
            min={60}
            max={200}
            value={seq.bpm}
            onChange={(e) => session.sequencer.setBpm(Number(e.target.value) || 120)}
          />
        </label>
        <span className="hint">
          step {seq.step + 1}/16 · clips → MidiPipe → channel→source
        </span>
      </div>

      <fieldset className="daw-mixer">
        <legend>sources (channel → source)</legend>
        <div className="daw-strips">
          {[...graph.sources.values()].map((s) => {
            const arm = session.sequencer.trackArms.find((a) => a.sourceId === s.id);
            const runtime = session.sources.find((r) => r.def.sourceId === s.id);
            return (
              <div key={s.id} className="daw-strip">
                <div className="daw-strip-name">{runtime?.def.label ?? s.id}</div>
                <div className="daw-strip-id">{s.id.replace('source:', '')}</div>
                <label>
                  level
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={s.level}
                    onChange={(e) => {
                      graph.setLevel(s.id, Number(e.target.value));
                      refresh();
                    }}
                  />
                </label>
                <label>
                  pan
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.01}
                    value={s.panValue}
                    title="double-click to centre"
                    onChange={(e) => {
                      graph.setPan(s.id, Number(e.target.value));
                      refresh();
                    }}
                    onDoubleClick={() => {
                      graph.setPan(s.id, 0);
                      refresh();
                    }}
                  />
                </label>
                <label>
                  send
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={s.sendLevel}
                    onChange={(e) => {
                      graph.setSend(s.id, Number(e.target.value));
                      refresh();
                    }}
                  />
                </label>
                <div className="daw-strip-btns">
                  <button
                    type="button"
                    className={s.muted ? 'tab on' : 'tab'}
                    onClick={() => {
                      graph.setMute(s.id, !s.muted);
                      refresh();
                    }}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={s.solo ? 'tab on' : 'tab'}
                    onClick={() => {
                      graph.setSolo(s.id, !s.solo);
                      refresh();
                    }}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={arm?.armed ? 'tab on' : 'tab'}
                    onClick={() => {
                      if (arm) session.sequencer.setArmed(s.id, !arm.armed);
                      refresh();
                    }}
                  >
                    clip
                  </button>
                </div>
                <label>
                  clip
                  <select
                    value={arm?.clipId ?? ''}
                    onChange={(e) => {
                      session.sequencer.setClip(s.id, e.target.value);
                      refresh();
                    }}
                  >
                    {CLIPS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="hint">
                  ch {runtime?.def.midiChannel ?? '?'}
                  {runtime?.def.insert ? ` · insert ${runtime.def.insert}` : ''}
                  {runtime?.def.preset ? ` · ${runtime.def.preset}` : ''}
                </p>
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="daw-buses">
        <legend>buses / returns / master</legend>
        <div className="daw-strips">
          {[...graph.buses.values()].map((b) => (
            <div key={b.id} className="daw-strip">
              <div className="daw-strip-name">{b.id}</div>
              <div className="daw-strip-id">
                bus{b.lock ? ' · lock' : ''}
              </div>
              <label>
                level
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={b.level}
                  onChange={(e) => {
                    graph.setLevel(b.id, Number(e.target.value));
                    refresh();
                  }}
                />
              </label>
              <label>
                send→delay
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={b.sendLevel}
                  onChange={(e) => {
                    graph.setSend(b.id, Number(e.target.value));
                    refresh();
                  }}
                />
              </label>
            </div>
          ))}
          {[...graph.returns.values()].map((r) => (
            <div key={r.id} className="daw-strip">
              <div className="daw-strip-name">{r.id}</div>
              <div className="daw-strip-id">return</div>
              <label>
                return level
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={r.level}
                  onChange={(e) => {
                    graph.setLevel(r.id, Number(e.target.value));
                    refresh();
                  }}
                />
              </label>
            </div>
          ))}
          <div className="daw-strip">
            <div className="daw-strip-name">master</div>
            <div className="daw-strip-id">master</div>
            <label>
              level
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={graph.master.level}
                onChange={(e) => {
                  graph.setLevel('master', Number(e.target.value));
                  refresh();
                }}
              />
            </label>
          </div>
        </div>
      </fieldset>

      <details className="daw-schema">
        <summary>graph map (demo vs 1.0 plan)</summary>
        <ul>
          {DEMO_GRAPH.map((n) => (
            <li key={n.id}>
              <code>{n.id}</code> · {n.type}
              {n.lock ? ' lock' : ''} → {n.out ?? 'device'}
            </li>
          ))}
        </ul>
        <p className="hint">
          Product names channel/group/aux map here to source/bus/return. See{' '}
          <code>temp/daw/README.md</code>.
        </p>
      </details>
    </section>
  );
}
