// Cross-thread MIDI injector (harness MidiInjector analogy: producer ≠ audio/UI thread).
let timer = null;
let cfg = null;
let midiCh = 0;
let note = 36;
let on = true;
let ccPhase = 0;

function tick() {
  if (!cfg) return;
  const status = on ? 0x90 : 0x80;
  const vel = on ? 100 : 0;
  const enqueuedAt = performance.now();
  self.postMessage({
    type: 'midi',
    data: [status | (midiCh & 0x0f), note, vel],
    channel: midiCh,
    enqueuedAt,
  });
  if (!on) {
    note += 1;
    if (note > 84) note = 36;
  }
  on = !on;
  ccPhase = (ccPhase + 1) & 0xff;
  if (ccPhase % 8 === 0) {
    self.postMessage({
      type: 'midi',
      data: [0xb0 | (midiCh & 0x0f), 7, 90 + (ccPhase % 20)],
      channel: midiCh,
      enqueuedAt: performance.now(),
    });
  }
  midiCh = (midiCh + 1) % Math.max(1, cfg.midiChannels);
}

self.onmessage = (e) => {
  const msg = e.data || {};
  if (msg.type === 'start') {
    cfg = msg;
    midiCh = 0;
    note = 36;
    on = true;
    ccPhase = 0;
    const intervalMs = 1000 / Math.max(1, cfg.midiRate || 1000);
    // Worker timers are less clamped than main-thread setInterval in background tabs;
    // still not as precise as a Rust thread sleep, but cross-thread.
    clearInterval(timer);
    timer = setInterval(tick, Math.max(1, intervalMs));
  } else if (msg.type === 'stop') {
    clearInterval(timer);
    timer = null;
    cfg = null;
    self.postMessage({ type: 'stopped' });
  }
};
