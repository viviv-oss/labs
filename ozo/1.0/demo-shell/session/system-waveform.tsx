/**
 * DEMO-SHELL ONLY. Top-bar master waveform — always-on system state cue.
 * Reads the session master meter AnalyserNode. Not a product meter.
 */
import { useEffect, useRef } from 'react';
import type { LiveSession } from './session';

const W = 220;
const H = 28;

export function SystemWaveform({ session }: { session: LiveSession }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bufRef = useRef(new Float32Array(256));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;
    const meter = session.graph.master.meter;
    let raf = 0;
    const draw = () => {
      const buf = bufRef.current;
      const n = Math.min(buf.length, meter.fftSize);
      const slice = buf.subarray(0, n);
      if (typeof meter.getFloatTimeDomainData === 'function') {
        meter.getFloatTimeDomainData(slice);
      } else {
        slice.fill(0);
      }
      ctx2d.clearRect(0, 0, W, H);
      ctx2d.fillStyle = '#121216';
      ctx2d.fillRect(0, 0, W, H);
      ctx2d.strokeStyle = '#6a8f7a';
      ctx2d.lineWidth = 1;
      ctx2d.beginPath();
      const mid = H / 2;
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1 || 1)) * W;
        const y = mid - slice[i]! * mid * 0.92;
        if (i === 0) ctx2d.moveTo(x, y);
        else ctx2d.lineTo(x, y);
      }
      ctx2d.stroke();
      ctx2d.strokeStyle = 'rgba(106, 143, 122, 0.25)';
      ctx2d.beginPath();
      ctx2d.moveTo(0, mid);
      ctx2d.lineTo(W, mid);
      ctx2d.stroke();
      raf = window.requestAnimationFrame(draw);
    };
    raf = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(raf);
  }, [session]);

  return (
    <canvas
      className="sv-system-wave"
      data-demo-shell-only="true"
      width={W}
      height={H}
      aria-label="Master waveform"
      title="Master bus time-domain (demo-shell only)"
      ref={canvasRef}
    />
  );
}
