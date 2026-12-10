/**
 * TEMP — re-export drum GM map for pipe injectors / pad UI.
 * Engine owns the authoritative map (engines/drums/.../gm.ts); this file only
 * labels the demo surface so UI never invents a second map. Demo-shell only.
 */
export {
  GM_NOTES,
  KEY_FOR,
  QWERTY,
  VOICE_NOTE,
  gmVoice,
} from '../../../engines/drums/drum-machine/dsp/gm';
export { VOICE_IDS, VOICE_LABELS, VOICE_SHORT } from '../../../engines/drums/drum-machine/dsp/params';
export type { VoiceId } from '../../../engines/drums/drum-machine/dsp/processor.js';
