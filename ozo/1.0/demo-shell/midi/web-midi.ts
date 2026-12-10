/** Web MIDI → SynthEngine notes + optional CC→setParam. Labs-native; no product imports. */
import { fit, type SynthEngine } from '../../engines/synths/engine/types';

export type MidiStatus = 'unsupported' | 'denied' | 'idle' | 'listening' | 'error';

export interface MidiAttach {
  status: MidiStatus;
  detail: string;
  stop: () => void;
}

function scaleCc(engine: SynthEngine, paramIndex: number, value: number): void {
  const spec = engine.params[paramIndex];
  if (!spec) return;
  const u = value / 127;
  const raw = spec.min + u * (spec.max - spec.min);
  engine.setParam(spec.id, fit(spec, raw));
}

/** Attach all inputs. Returns a disposer. Starts audio on first note. */
export async function attachWebMidi(engine: SynthEngine, onStatus?: (s: MidiAttach) => void): Promise<MidiAttach> {
  const report = (status: MidiStatus, detail: string, stop: () => void): MidiAttach => {
    const a = { status, detail, stop };
    onStatus?.(a);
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

  const held = new Set<number>();
  const onMessage = (ev: MIDIMessageEvent) => {
    const d = ev.data;
    if (!d || d.length < 2) return;
    const status = d[0]!;
    const cmd = status & 0xf0;
    const a = d[1]!;
    const b = d.length > 2 ? d[2]! : 0;

    if (cmd === 0x90 && b > 0) {
      engine.start();
      engine.noteOn(a, b / 127);
      held.add(a);
      return;
    }
    if (cmd === 0x80 || (cmd === 0x90 && b === 0)) {
      engine.noteOff(a);
      held.delete(a);
      return;
    }
    if (cmd === 0xb0) {
      // CC7 = volume; other CCs map round-robin onto ParamSpec list.
      if (a === 7) {
        engine.setVolume(b / 127);
        return;
      }
      if (engine.params.length === 0) return;
      scaleCc(engine, a % engine.params.length, b);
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
    for (const n of held) engine.noteOff(n);
    held.clear();
  };

  return report(
    'listening',
    names.length ? `listening: ${names.join(', ')}` : 'listening (no inputs yet — plug in a controller)',
    stop,
  );
}
