/**
 * DEMO-SHELL ONLY. Legacy direct Web MIDI → engine fanout.
 * Prefer TEMP `temp/midi-pipe/` (ingress → ring → channel→source) for synth hosts.
 * Kept for reference / non-pipe callers. Do not ship into product.
 */
import { fit, fromUnit, type SynthEngine } from '../../engines/synths/engine/types';
import {
  bindCc,
  loadCcMap,
  saveCcMap,
  sequentialParamId,
  type CcMap,
} from './cc-map';

export type MidiStatus = 'unsupported' | 'denied' | 'idle' | 'listening' | 'error';

export interface MidiAttach {
  status: MidiStatus;
  detail: string;
  stop: () => void;
  /** Current CC → paramId map (learned + persisted). */
  getMap: () => CcMap;
  /** Arm learn for a param; next CC binds it. Pass null to cancel. */
  armLearn: (paramId: string | null) => void;
  /** Which param is armed for learn, or null. */
  getLearning: () => string | null;
  /** Drop every learned binding for this engine. */
  clearMap: () => void;
}

export interface MidiHooks {
  onStatus?: (s: MidiAttach) => void;
  /** Fired when a param value changes from a CC (UI sync). */
  onParam?: (paramId: string, value: number) => void;
  /** Fired when learn arms/disarms or a binding is written. */
  onMap?: (map: CcMap, learning: string | null) => void;
}

function applyCc(engine: SynthEngine, paramId: string, value: number): number | null {
  const spec = engine.params.find((p) => p.id === paramId);
  if (!spec) return null;
  const u = value / 127;
  const raw = fromUnit(spec, u);
  const v = fit(spec, raw);
  engine.setParam(paramId, v);
  return v;
}

/** Attach all inputs. Notes + CC map. Starts / resumes audio on first note. */
export async function attachWebMidi(engine: SynthEngine, hooks: MidiHooks = {}): Promise<MidiAttach> {
  let map = loadCcMap(engine.id);
  let learning: string | null = null;
  const paramIds = engine.params.map((p) => p.id);

  const report = (status: MidiStatus, detail: string, stop: () => void): MidiAttach => {
    const a: MidiAttach = {
      status,
      detail,
      stop,
      getMap: () => ({ ...map }),
      armLearn: (paramId) => {
        learning = paramId;
        hooks.onMap?.(map, learning);
      },
      getLearning: () => learning,
      clearMap: () => {
        map = {};
        saveCcMap(engine.id, map);
        hooks.onMap?.(map, learning);
      },
    };
    hooks.onStatus?.(a);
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
  let attach: MidiAttach | null = null;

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
      if (learning) {
        // Learn: bind this CC to the armed param (any controller).
        map = bindCc(map, a, learning);
        saveCcMap(engine.id, map);
        const armed = learning;
        learning = null;
        hooks.onMap?.(map, null);
        const v = applyCc(engine, armed, b);
        if (v !== null) hooks.onParam?.(armed, v);
        return;
      }
      if (a === 7) {
        engine.setVolume(b / 127);
        return;
      }
      const learned = map[String(a)];
      const paramId = learned ?? sequentialParamId(paramIds, a);
      if (!paramId) return;
      const v = applyCc(engine, paramId, b);
      if (v !== null) hooks.onParam?.(paramId, v);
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

  attach = report(
    'listening',
    names.length
      ? `listening: ${names.join(', ')} · learn or sequential CC map`
      : 'listening (no inputs yet — plug in a controller)',
    stop,
  );
  hooks.onMap?.(map, learning);
  return attach;
}
