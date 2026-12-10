// The bare pipip demo (pipip is the chip engine's public name; code name chip): pick a song, play it on its chip, change the output's bit depth and rate, watch the pattern.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { CaptureBar } from '../../capture/CaptureBar';
import { useCapture } from '../../capture/useCapture';
import { PaneGroup, Param, PlayButton, Select } from 'maia-ui';
import { Scope } from '../../instruments/Scope';
import { CHIPS } from './chips';
import type { Song } from './format';
import { ChipPlayer, type RowEvent } from './player';
import { PatternView } from './PatternView';
import { songBpm } from './sequencer';
import '../synths.css';
import './chip.css';

const BITS = [{ value: '-1', label: 'Chip default' }, { value: '0', label: 'Off (float)' }, { value: '8', label: '8-bit' }, { value: '6', label: '6-bit' }, { value: '4', label: '4-bit' }];
const RATES = [{ value: '-1', label: 'Chip default' }, { value: '0', label: 'Off' }, { value: '22050', label: '22 kHz' }, { value: '11025', label: '11 kHz' }, { value: '5512', label: '5.5 kHz' }];

export function ChipDemo({ songs }: { songs: readonly Song[] }) {
  const player = useRef(new ChipPlayer()).current;
  const [pick, setPick] = useState(songs[0]?.name ?? '');
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState<RowEvent | null>(null);
  const [bits, setBits] = useState('-1');
  const [rate, setRate] = useState('-1');
  const [volume, setVolume] = useState(0.7);
  const song = songs.find((s) => s.name === pick) ?? songs[0]!;
  const chip = CHIPS[song.chip];
  // Capture: the tune's output after the limiter (the tunes play themselves; there is no MIDI in here).
  const cap = useCapture({ tool: 'demo:chip', sources: [player], describe: () => ({ source: { id: 'chip', name: 'pipip' }, preset: song.name, tempo: songBpm(song.tempo, song.speed), changed: { 'crush.bits': Number(bits), 'crush.rate': Number(rate) } }) });

  useEffect(() => { player.onRow = setPos; return () => { player.onRow = null; player.stop(); }; }, [player]);
  useEffect(() => { player.setVolume(volume); }, [player, volume]);
  useEffect(() => { player.setCrush(Number(bits), Number(rate)); }, [player, bits, rate]);

  const play = async (s: Song) => { await player.play(s); setPlaying(true); };
  const toggle = () => { if (playing) { player.stop(); setPlaying(false); setPos(null); } else void play(song); };
  const choose = (name: string) => {
    setPick(name);
    const s = songs.find((x) => x.name === name);
    if (playing && s) void play(s);
  };

  return (
    <div className="syn" style={{ '--chip-ch': chip.channels.length } as CSSProperties}>
      <header className="syn-top">
        <div>
          <h1>pipip</h1>
          <p className="syn-line">A tracker on chip voices: pulses with width and PWM, triangle, noise, a 4-bit wave channel and 8-bit samples, with arpeggio, slides, vibrato, volume slides, retrigger and width per row. Every song here is original.</p>
        </div>
      </header>
      <div className="chip-bar">
        <PlayButton playing={playing} stopKind="stop" onClick={toggle} />
        <Select label="Song" layout="stack" value={song.name} options={songs.map((s) => ({ value: s.name, label: `${s.name} · ${CHIPS[s.chip].name}` }))} onChange={choose} />
        <Select label="Bit depth" layout="stack" value={bits} options={BITS} onChange={setBits} />
        <Select label="Sample rate" layout="stack" value={rate} options={RATES} onChange={setRate} />
        <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7} format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
      </div>
      <p className="chip-about">{song.about} {song.key} · {Math.round(songBpm(song.tempo, song.speed))} BPM · {chip.name}: {chip.line}</p>
      <PaneGroup title="Output"><Scope sources={() => [player.analyser]} live={playing} id="chip" caption={false} /></PaneGroup>
      <PatternView song={song} pattern={pos?.pattern ?? song.order[0]!} row={pos?.row ?? 0} channels={chip.channels.map((c) => c.name)} />
      <CaptureBar cap={cap} />
    </div>
  );
}
