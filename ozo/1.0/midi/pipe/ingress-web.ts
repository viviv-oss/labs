/**
 * Web MIDI ingress adapter into the live pipe (architecture/midi.md).
 * Device backend only: parse bytes → try_push. Filters stay at the adapter edge.
 * Do not call engines / sinks directly from here.
 *
 * Chromium / Electron (Grok Simple Browser, OBS CEF) auto-deny requestMIDIAccess
 * when it runs on load with no gesture. Ask only after a click, and send
 * Permissions-Policy: midi=(self) from the demo-shell Vite server.
 */
import { DRUM_MIDI_CH, MELODIC_MIDI_CH, type MidiPipe } from './pipe';

export type IngressStatus = 'unsupported' | 'denied' | 'idle' | 'listening' | 'error';

export interface WebMidiIngress {
  status: IngressStatus;
  detail: string;
  stop: () => void;
  retry: () => Promise<WebMidiIngress>;
}

async function midiPermissionState(): Promise<PermissionState | 'unknown'> {
  try {
    return (await navigator.permissions.query({ name: 'midi' as PermissionName })).state;
  } catch {
    return 'unknown';
  }
}

function waitForGesture(): Promise<void> {
  return new Promise((resolve) => {
    const once = () => resolve();
    window.addEventListener('pointerdown', once, { once: true });
    window.addEventListener('keydown', once, { once: true });
  });
}

/**
 * Open Web MIDI once and push note/CC into the pipe.
 * Pass `forceChannel` to remap every event onto one channel; null keeps wire channel.
 */
export async function attachWebMidiIngress(
  pipe: MidiPipe,
  opts: {
    forceChannel?: number | null;
    onStatus?: (s: WebMidiIngress) => void;
  } = {},
): Promise<WebMidiIngress> {
  let stopFn = () => {};
  let current: WebMidiIngress;

  const report = (status: IngressStatus, detail: string): WebMidiIngress => {
    current = { status, detail, stop: () => stopFn(), retry: () => open(true) };
    opts.onStatus?.(current);
    return current;
  };

  const bindAccess = (access: MIDIAccess): WebMidiIngress => {
    const onMessage = (ev: MIDIMessageEvent) => {
      const d = ev.data;
      if (!d || d.length < 2) return;
      const status = d[0]!;
      const cmd = status & 0xf0;
      const wireCh = status & 0x0f;
      const channel = opts.forceChannel != null ? opts.forceChannel : wireCh;
      const a = d[1]!;
      const b = d.length > 2 ? d[2]! : 0;

      if (cmd === 0x90 && b > 0) {
        pipe.injectNoteOn(channel, a, b);
        return;
      }
      if (cmd === 0x80 || (cmd === 0x90 && b === 0)) {
        pipe.injectNoteOff(channel, a);
        return;
      }
      if (cmd === 0xb0) {
        pipe.injectCc(channel, a, b);
      }
    };

    const bind = (input: MIDIInput) => {
      input.onmidimessage = onMessage;
    };
    const unbind = (input: MIDIInput) => {
      input.onmidimessage = null;
    };

    for (const input of access.inputs.values()) bind(input);
    access.onstatechange = () => {
      for (const input of access.inputs.values()) bind(input);
    };

    stopFn = () => {
      for (const input of access.inputs.values()) unbind(input);
      access.onstatechange = null;
    };

    const names = [...access.inputs.values()].map((i) => i.name || i.id).filter(Boolean);
    return report(
      'listening',
      names.length
        ? `pipe ingress: ${names.join(', ')} · ch→source`
        : 'pipe ingress (no inputs yet — plug in a controller)',
    );
  };

  const open = async (fromRetry: boolean): Promise<WebMidiIngress> => {
    if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
      return report('unsupported', 'Web MIDI not available in this browser');
    }
    const perm = await midiPermissionState();
    if (perm === 'denied') {
      return report(
        'denied',
        'MIDI blocked for this origin. Click this chip to retry, or allow MIDI for 127.0.0.1 in the browser site settings.',
      );
    }
    if (!fromRetry && perm !== 'granted') {
      report('idle', 'Click to allow MIDI');
      await waitForGesture();
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      return bindAccess(access);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'MIDI permission denied';
      return report(
        'denied',
        msg.includes('not granted')
          ? 'MIDI was blocked. Click this chip after allowing MIDI for this page (site settings → MIDI).'
          : msg,
      );
    }
  };

  current = report('idle', 'Click to allow MIDI');
  return open(false);
}

export { DRUM_MIDI_CH, MELODIC_MIDI_CH };
