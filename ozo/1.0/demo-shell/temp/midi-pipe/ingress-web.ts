/**
 * TEMP — Web MIDI ingress adapter into the live pipe (architecture/midi.md).
 * Device backend only: parse bytes → try_push. Filters stay at the adapter edge.
 * Do not call engines directly from here.
 */
import type { MidiPipe } from './pipe';
import { DRUM_MIDI_CH, MELODIC_MIDI_CH } from './pipe';

export type IngressStatus = 'unsupported' | 'denied' | 'idle' | 'listening' | 'error';

export interface WebMidiIngress {
  status: IngressStatus;
  detail: string;
  stop: () => void;
}

/**
 * Open Web MIDI once and push note/CC into the pipe.
 * `defaultChannel` is used only when the status byte channel should be remapped
 * for a solo demo source; pass null to keep the wire channel (0..15).
 */
export async function attachWebMidiIngress(
  pipe: MidiPipe,
  opts: {
    /** When set, force every event onto this channel (solo demo host). */
    forceChannel?: number | null;
    onStatus?: (s: WebMidiIngress) => void;
  } = {},
): Promise<WebMidiIngress> {
  const report = (status: IngressStatus, detail: string, stop: () => void): WebMidiIngress => {
    const a = { status, detail, stop };
    opts.onStatus?.(a);
    return a;
  };

  if (typeof navigator === 'undefined' || !('requestMIDIAccess' in navigator)) {
    return report('unsupported', 'Web MIDI not available in this browser', () => {});
  }

  let access: MIDIAccess;
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (e) {
    return report('denied', e instanceof Error ? e.message : 'MIDI permission denied', () => {});
  }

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

  const names = [...access.inputs.values()].map((i) => i.name || i.id).filter(Boolean);
  const stop = () => {
    for (const input of access.inputs.values()) unbind(input);
    access.onstatechange = null;
  };

  return report(
    'listening',
    names.length
      ? `pipe ingress: ${names.join(', ')} · ch→source`
      : 'pipe ingress (no inputs yet — plug in a controller)',
    stop,
  );
}

export { DRUM_MIDI_CH, MELODIC_MIDI_CH };
