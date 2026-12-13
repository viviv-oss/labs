/**
 * TEMP — wrap a SynthEngine as a SourceMidiSink for the MIDI pipe.
 * CC learn / sequential map live as a per-source MIDI-path concern (adapter edge).
 * Demo-shell only.
 */
import { fit, fromUnit, type ParamSpec, type SynthEngine } from '../../../engines/synths/engine/types';
import {
  bindCc,
  loadCcMap,
  saveCcMap,
  sequentialParamId,
  type CcMap,
} from '../../midi/cc-map';
import type { SourceMidiSink } from '../../../midi/pipe/route';

/** Wheel range in semitones each way, the usual synth default. */
const BEND_RANGE = 2;

export interface SynthSinkHooks {
  onParam?: (paramId: string, value: number) => void;
  onMap?: (map: CcMap, learning: string | null) => void;
}

export interface SynthMidiSink extends SourceMidiSink {
  getMap(): CcMap;
  armLearn(paramId: string | null): void;
  getLearning(): string | null;
  clearMap(): void;
}

/** Build a channel→source sink over a SynthEngine (melodic or drum). */
export function makeSynthMidiSink(
  engine: SynthEngine,
  opts: {
    sourceId: string;
    midiChannels: readonly number[];
    acceptGmAny?: boolean;
    hooks?: SynthSinkHooks;
  },
): SynthMidiSink {
  let map: CcMap = loadCcMap(engine.id);
  let learning: string | null = null;
  const paramIds = engine.params.map((p: ParamSpec) => p.id);
  const hooks = opts.hooks;

  const applyCc = (paramId: string, value: number): number | null => {
    const spec = engine.params.find((p) => p.id === paramId);
    if (!spec) return null;
    const raw = fromUnit(spec, value / 127);
    const v = fit(spec, raw);
    engine.setParam(paramId, v);
    return v;
  };

  return {
    sourceId: opts.sourceId,
    midiChannels: opts.midiChannels,
    acceptGmAny: opts.acceptGmAny,
    noteOn(note, velocity) {
      engine.start();
      engine.noteOn(note, velocity);
    },
    noteOff(note) {
      engine.noteOff(note);
    },
    pitchBend(amount) {
      engine.pitchBend?.(amount * BEND_RANGE);
    },
    controlChange(controller, value) {
      if (learning) {
        map = bindCc(map, controller, learning);
        saveCcMap(engine.id, map);
        const armed = learning;
        learning = null;
        hooks?.onMap?.(map, null);
        const v = applyCc(armed, value);
        if (v !== null) hooks?.onParam?.(armed, v);
        return;
      }
      if (controller === 7) {
        engine.setVolume(value / 127);
        return;
      }
      const learned = map[String(controller)];
      const paramId = learned ?? sequentialParamId(paramIds, controller);
      if (!paramId) return;
      const v = applyCc(paramId, value);
      if (v !== null) hooks?.onParam?.(paramId, v);
    },
    getMap: () => ({ ...map }),
    armLearn(paramId) {
      learning = paramId;
      hooks?.onMap?.(map, learning);
    },
    getLearning: () => learning,
    clearMap() {
      map = {};
      saveCcMap(engine.id, map);
      hooks?.onMap?.(map, learning);
    },
  };
}
