/**
 * TEMP — drum pad / key injectors into the MIDI pipe (GM notes → ring).
 * UI only; core path is pipe.push → route → drum-machine source.
 * Demo-shell only. Shape toward product MIDI later.
 */
import { KEY_FOR, VOICE_IDS, VOICE_LABELS, VOICE_NOTE, VOICE_SHORT, type VoiceId } from './gm';
import { DRUM_MIDI_CH, type MidiPipe } from './pipe';

export function DrumPadInjectors({
  pipe,
  lit = null,
}: {
  pipe: MidiPipe;
  /** Optional lit voice set for feedback. */
  lit?: ReadonlySet<VoiceId> | null;
}) {
  const hit = (v: VoiceId, velocity = 0.9) => {
    const note = VOICE_NOTE[v];
    pipe.injectNoteOn(DRUM_MIDI_CH, note, Math.round(velocity * 127));
    // One-shots: inject note-off immediately so the pipe sees a complete event pair.
    pipe.injectNoteOff(DRUM_MIDI_CH, note);
  };

  return (
    <div className="drum-injectors" data-demo-shell-only="true" data-temp="midi-pipe">
      <div className="pads" role="group" aria-label="Drum pads — inject GM notes into MIDI pipe">
        {VOICE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className={lit?.has(id) ? 'pad on' : 'pad'}
            title={`${VOICE_LABELS[id]} · GM ${VOICE_NOTE[id]} · key ${KEY_FOR[id] ?? '—'}`}
            onPointerDown={(e) => {
              e.preventDefault();
              hit(id, 0.35 + 0.65 * (e.pressure || 0.85));
            }}
          >
            <span className="pad-short">{VOICE_SHORT[id]}</span>
            <span className="pad-meta">
              {VOICE_NOTE[id]}
              {KEY_FOR[id] ? ` · ${KEY_FOR[id]}` : ''}
            </span>
          </button>
        ))}
      </div>
      <p className="hint">
        TEMP pads inject GM notes (Kick=36) into the MIDI pipe on ch10 →{' '}
        <code>source:drum-machine</code>. Computer keys Z–M / A–H when this host is focused.
      </p>
    </div>
  );
}
