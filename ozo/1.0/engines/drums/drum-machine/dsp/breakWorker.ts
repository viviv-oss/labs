// Renders a break's source off the main thread (DrumCore over two bars can take a few hundred ms on a busy machine).
import { type BreakState, renderSource } from './breaks';

self.onmessage = (e: MessageEvent<{ id: number; state: BreakState; sr: number }>) => {
  const { id, state, sr } = e.data;
  const a = renderSource(state, sr);
  (self as unknown as Worker).postMessage({ id, left: a.left, right: a.right, sampleRate: a.sampleRate }, [a.left.buffer, a.right.buffer]);
};
