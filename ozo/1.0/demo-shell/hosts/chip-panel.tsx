import { useEffect, useRef, useState } from 'react';

type ChipPlayer = Awaited<ReturnType<typeof loadPlayer>>;

async function loadPlayer() {
  const { ChipPlayer } = await import('../../engines/synths/chip-tracker/dsp/player');
  return new ChipPlayer();
}

/** Pipip ChipPlayer host — loads a tiny built-in song from dsp/tunes when available. */
export function ChipPanel() {
  const player = useRef<ChipPlayer | null>(null);
  const [status, setStatus] = useState('idle');

  useEffect(() => {
    return () => {
      const p = player.current;
      player.current = null;
      if (!p) return;
      try {
        p.stop();
      } catch {
        /* */
      }
      // Unhook Master → destination so a faded chip graph can't keep the bus busy.
      try {
        p.analyser?.disconnect();
      } catch {
        /* */
      }
      const ctx = p.analyser?.context as AudioContext | undefined;
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
    };
  }, []);

  async function play() {
    setStatus('loading');
    const p = player.current ?? (player.current = await loadPlayer());
    const { TUNES } = await import('../../engines/synths/chip-tracker/dsp/tunes/index');
    const song = TUNES[0];
    if (!song) {
      setStatus('no tunes');
      return;
    }
    await p.play(song);
    setStatus('playing');
  }

  function stop() {
    player.current?.stop();
    setStatus('stopped');
  }

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>chip-tracker</h2>
        <p className="blurb">ChipPlayer — song play/stop (not SynthEngine)</p>
        <button type="button" onClick={() => void play()}>
          Play
        </button>
        <button type="button" onClick={stop}>
          Stop
        </button>
        <span className="hint">{status}</span>
      </header>
    </section>
  );
}
