/**
 * DEMO-SHELL ONLY. Do not ship into product.
 * Drum-machine pads plus a note-key row. Pads call trigger(); keys call noteOn.
 */
import { VOICE_IDS, VOICE_SHORT } from '../../engines/drums/drum-machine/dsp/params';
import type { VoiceId } from '../../engines/drums/drum-machine/dsp/processor.js';
import type { SynthEngine } from '../../engines/synths/engine/types';

type Triggerable = SynthEngine & { trigger: (voice: VoiceId, time?: number, velocity?: number) => void };

function hasTrigger(engine: SynthEngine): engine is Triggerable {
  return typeof (engine as Triggerable).trigger === 'function';
}

export function MidiSurface({
  engine,
  held,
  onNote,
  offNote,
}: {
  engine: SynthEngine;
  held: Set<number>;
  onNote: (note: number) => void;
  offNote: (note: number) => void;
}) {
  return (
    <div className="midi-surface" data-demo-shell-only="true">
      {hasTrigger(engine) && (
        <div className="pads" aria-label="drum pads">
          {VOICE_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className="pad"
              onPointerDown={() => engine.trigger(id, undefined, 0.9)}
            >
              {VOICE_SHORT[id]}
            </button>
          ))}
        </div>
      )}
      <div className="piano" aria-label="note keys">
        {Array.from({ length: 13 }, (_, i) => 48 + i).map((n) => (
          <button
            key={n}
            type="button"
            className={held.has(n) ? 'key on' : 'key'}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              onNote(n);
            }}
            onPointerUp={() => offNote(n)}
            onPointerCancel={() => offNote(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
