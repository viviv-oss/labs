// The bundled songs: original keygen-style loops written by the project's numpy renderer (the JSON is generated there;
// change the songs in that script, not here). Order: the order they sit in the demo's song menu.
import type { Song } from '../format';
import serialBloom from './serial-bloom.json';
import patchNotes from './patch-notes.json';
import nullCartridge from './null-cartridge.json';
import fourTrackDawn from './four-track-dawn.json';
import echoCanon from './echo-canon.json';
import keyframe from './keyframe.json';
import lowbandRun from './lowband-run.json';
import midnightSerial from './midnight-serial.json';

export const TUNES: readonly Song[] = [serialBloom, patchNotes, nullCartridge, fourTrackDawn, echoCanon, keyframe, lowbandRun, midnightSerial] as Song[];
