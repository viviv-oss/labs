import { useState } from 'react';

/** Runs labs harness-stress.sh via Vite middleware (local demo only). */
export function StressPanel() {
  const [channels, setChannels] = useState(100);
  const [tabat, setTabat] = useState(20);
  const [offline, setOffline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState('');

  async function run() {
    setBusy(true);
    setLog('starting…');
    try {
      const res = await fetch('/api/harness-stress', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          channels,
          tumut: true,
          tabat,
          offline,
          duration: 3,
          dashboard: false,
        }),
      });
      const body = (await res.json()) as { ok: boolean; log?: string; error?: string; cmd?: string };
      if (!res.ok || !body.ok) {
        setLog(body.error || body.log || `HTTP ${res.status}`);
      } else {
        setLog(`${body.cmd ?? ''}\n\n${body.log ?? ''}`.trim());
      }
    } catch (e) {
      setLog(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stress">
      <header className="panel-head">
        <h2>harness stress</h2>
        <p className="blurb">Calls <code>harness/harness-stress.sh</code> on this machine (Vite API). Rust MVP: drum-machine + wavetable-synth×N.</p>
      </header>
      <div className="stress-row">
        <label>
          MIDI channels
          <input type="number" min={1} max={2000} value={channels} onChange={(e) => setChannels(Number(e.target.value))} />
        </label>
        <label>
          wavetable-synth instances
          <input type="number" min={1} max={64} value={tabat} onChange={(e) => setTabat(Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} />
          offline
        </label>
        <button type="button" disabled={busy} onClick={() => void run()}>
          {busy ? 'running…' : 'Run stress'}
        </button>
      </div>
      {log && <pre className="stress-log">{log}</pre>}
    </section>
  );
}
