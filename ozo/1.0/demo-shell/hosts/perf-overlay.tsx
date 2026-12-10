/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Callback timing, rough render load, and late-callback drops. Not a product meter.
 */
import { useEffect, useState } from 'react';
import { DEMO_SHELL_SP_BUFFER, spBufferForNode } from '../script-processor-buffer';

export function PerfOverlay({ ctx }: { ctx: AudioContext | null }) {
  const [row, setRow] = useState('audio idle');

  useEffect(() => {
    if (!ctx || typeof ctx.createScriptProcessor !== 'function') {
      setRow(ctx ? `state ${ctx.state}` : 'audio idle');
      return;
    }
    const size = spBufferForNode(DEMO_SHELL_SP_BUFFER);
    const sp = ctx.createScriptProcessor(size, 1, 1);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    const dummy = ctx.createGain();
    dummy.gain.value = 0;
    dummy.connect(sp);
    sp.connect(sink);
    sink.connect(ctx.destination);

    let last = performance.now();
    let drops = 0;
    let callbackMs = 0;
    let load = 0;
    const quantum = (size / ctx.sampleRate) * 1000;
    sp.onaudioprocess = () => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      callbackMs = dt;
      load = quantum > 0 ? Math.min(4, dt / quantum) : 0;
      if (dt > quantum * 1.75) drops += 1;
    };
    const timer = window.setInterval(() => {
      setRow(
        `demo-only  callback ${callbackMs.toFixed(1)} ms  load ${load.toFixed(2)}×  drops ${drops}  ctx ${ctx.state}`,
      );
    }, 250);
    return () => {
      window.clearInterval(timer);
      sp.onaudioprocess = null;
      try { sp.disconnect(); } catch { /* */ }
      try { sink.disconnect(); } catch { /* */ }
      try { dummy.disconnect(); } catch { /* */ }
    };
  }, [ctx]);

  return <p className="perf-overlay" data-demo-shell-only="true">{row}</p>;
}
