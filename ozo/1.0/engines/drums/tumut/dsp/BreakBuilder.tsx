// tumut's break builder page: pick a break from the bank, a style (hip-hop, breaks, jungle, drum and bass) and a kit,
// set the tempo (85 to 180), swing and ghost notes, then chop: sixteen eighth-note slices, each with its own source,
// reverse, pitch, stutter and gain; Re-chop and Randomise within style do it for you. A grit stage (bits, rate,
// saturation, vinyl) roughs it up like a resampled break. Export WAV or MIDI, or send it to lupul to play as slices.
// Every hit is tumut's own synthesis: no sampled breaks. Every control is maia-ui's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipView, ControlGrid, PaneGroup, Param, PillButton, PlayButton, Segmented, Select } from 'maia-ui';
import { CaptureBar } from '../../../capture/CaptureBar';
import { HOLO_CLIP, Scope } from '../../instruments/Scope';
import { useCapture } from '../../../capture/useCapture';
import { encodeWav } from '../../../capture/core/audio';
import { encodeMidi } from '../../../capture/core/midi';
import { BreakPlayer } from './breakPlayer';
import {
  BREAKS, type BreakState, type BreakStyle, CELLS, type Cell, MAX_BPM, MIN_BPM, STYLES, type Stereo, applyGrit, applyStyle, arrange,
  arrangedHits, breakMidiEvents, cellVoices, identityCells, initialBreak, loopSeconds, randomiseInStyle, rechop, slicePoints,
} from './breaks';
import { LUPUL_URL, sendBreak } from './handoff';
import { KITS } from './kits';
import '../synths.css';
import './drums.css';

const SR = 48000;
const sourceKey = (s: BreakState) => `${s.source}|${s.kit}|${s.bpm}|${s.swing}|${s.ghost}`;

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function cellLabel(c: Cell): string {
  let t = String(c.src + 1);
  if (c.reverse) t += ' ◂';
  if (c.stutter > 1) t += ` ×${c.stutter}`;
  if (c.pitch) t += ` ${c.pitch > 0 ? '+' : ''}${c.pitch}`;
  return c.mute ? `(${t})` : t;
}

const SLICE_MARKS = Array.from({ length: CELLS - 1 }, (_, i) => (i + 1) / CELLS);
const REVERSED = '#ff8fd6', STUTTERED = '#ffd59a';

/** The break, sixteen slices: maia-ui's ClipView in the Holo look. Reversed slices pink, stuttered gold, muted faded,
 *  the selected slice washed, the playing slice glowing, the playhead a glowing line. The waveform is drawn once per
 *  render of the break (it was redrawn every frame), and the playhead runs only while the break plays. */
function Wave({ audio, player, sel, cells, playing }: { audio: Stereo | null; player: BreakPlayer; sel: number; cells: readonly Cell[]; playing: boolean }) {
  const channels = useMemo(() => (audio ? [audio.left, audio.right] : null), [audio]);
  const regions = useMemo(() => cells.map((c, i) => ({
    start: i / CELLS, end: (i + 1) / CELLS,
    tint: c.reverse ? REVERSED : c.stutter > 1 ? STUTTERED : undefined,
    faded: c.mute,
  })), [cells]);
  const n = { rev: cells.filter((c) => c.reverse).length, stut: cells.filter((c) => c.stutter > 1).length, mute: cells.filter((c) => c.mute).length };
  return (
    <ClipView className="holo-clip" label={`The break, sixteen slices: ${n.rev} reversed, ${n.stut} stuttered, ${n.mute} muted; slice ${sel + 1} selected`}
      caption="The break, sixteen slices" channels={channels} height={150} markers={SLICE_MARKS} regions={regions} selected={sel}
      palette={HOLO_CLIP} playing={playing} position={() => player.position()} />
  );
}

export function BreakBuilder({ player }: { player: BreakPlayer }) {
  const [s, setS] = useState<BreakState>(() => ({ ...initialBreak('dnb'), cells: rechop(initialBreak('dnb'), 1) }));
  const [source, setSource] = useState<{ key: string; audio: Stereo } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState(0);
  const [note, setNote] = useState('');
  const [volume, setVolume] = useState(0.7);
  const worker = useRef<Worker | null>(null);
  const ticket = useRef(0);

  useEffect(() => {
    const w = new Worker(new URL('./breakWorker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    return () => { w.terminate(); player.stop(); };
  }, [player]);
  useEffect(() => { player.setVolume(volume); }, [player, volume]);

  // The source re-renders (in the worker) only when the break, kit, tempo, swing or ghost level change.
  const key = sourceKey(s);
  useEffect(() => {
    const w = worker.current;
    if (!w) return;
    const id = ++ticket.current;
    const t = setTimeout(() => {
      w.onmessage = (e: MessageEvent<{ id: number; left: Float32Array; right: Float32Array; sampleRate: number }>) => {
        if (e.data.id !== ticket.current) return;
        setSource({ key, audio: { left: e.data.left, right: e.data.right, sampleRate: e.data.sampleRate } });
      };
      w.postMessage({ id, state: s, sr: SR });
    }, 90);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Chop and grit are fast: they run here on every edit.
  const out = useMemo(() => (source ? applyGrit(arrange(source.audio, s.cells), s.grit, s.seed) : null), [source, s.cells, s.grit, s.seed]);
  const stale = !source || source.key !== key;
  useEffect(() => { if (out && playing) player.update(out); }, [out, playing, player]);

  const toggle = useCallback(() => {
    if (playing) { player.stop(); setPlaying(false); return; }
    player.start();
    if (out) player.play(out);
    setPlaying(true);
  }, [playing, player, out]);
  useEffect(() => { if (playing && out && !player.playing) player.play(out); }, [playing, out, player]);

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea'))) return;
      if (e.key === ' ') { e.preventDefault(); toggle(); }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, [toggle]);

  // Keep this: capture what the break builder plays (after its limiter), with the break, kit, style and chop in the
  // sidecar, so a break he likes can be saved and rebuilt.
  const cap = useCapture({ sources: [player], describe: () => ({
    source: { id: 'drums', name: 'tumut breaks' }, preset: `${s.source} · ${s.kit} · ${STYLES.find((x) => x.id === s.style)!.label} · chop ${s.cells.map(cellLabel).join(' ')}`, tempo: s.bpm,
    changed: { swing: s.swing, ghost: s.ghost, seed: s.seed, 'grit.bits': s.grit.bits, 'grit.rate': s.grit.rate, 'grit.sat': s.grit.sat, 'grit.vinyl': s.grit.vinyl },
  }) });
  const set = (p: Partial<BreakState>) => setS((x) => ({ ...x, ...p }));
  const setCell = (i: number, p: Partial<Cell>) => setS((x) => ({ ...x, cells: x.cells.map((c, j) => (j === i ? { ...c, ...p } : c)) }));
  const style = STYLES.find((x) => x.id === s.style)!;
  const voices = useMemo(() => cellVoices(s), [s.source, s.bpm, s.swing, s.ghost]); // eslint-disable-line react-hooks/exhaustive-deps
  const cell = s.cells[sel]!;
  const slug = `tumut break ${s.source} ${s.bpm}`;

  const exportWav = () => { if (out) download(encodeWav(out, 24), `${slug}.wav`, 'audio/wav'); };
  const exportMidi = () => download(encodeMidi(breakMidiEvents(arrangedHits(s), 4, loopSeconds(s.bpm)), { bpm: s.bpm, name: slug }), `${slug}.mid`, 'audio/midi');
  const toLupul = async () => {
    if (!out) return;
    await sendBreak({ id: slug, rate: out.sampleRate, channels: [out.left, out.right], slices: slicePoints(out.left.length), bpm: s.bpm, made: new Date().toISOString() });
    setNote('Sent to lupul: it opens in a new tab in Slices mode, one slice per key.');
    window.open(LUPUL_URL, '_blank');
  };

  return (
    <div className="syn">
      <header className="syn-top">
        <div>
          <h1>tumut breaks</h1>
<p className="syn-line">Build breakbeats from tumut's own synthesised kits: pick a break, chop it into sixteen slices, rearrange, reverse, pitch and roll them, then rough it up like a resampled break. The same break runs from 85 BPM hip-hop to 180 BPM jungle and drum and bass.</p>
        </div>
        <div className="syn-bar">
          <div className="syn-vol"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={volume} defaultValue={0.7} format={(v) => `${Math.round(v * 100)}%`} onChange={setVolume} /></div>
        </div>
      </header>

      <div className="drm-bar">
        <PlayButton playing={playing} stopKind="stop" onClick={toggle} label={{ play: 'Play break', stop: 'Stop break' }} />
        <Segmented label="Style" value={s.style} options={STYLES.map((x) => ({ value: x.id, label: x.label }))} onChange={(v) => setS((x) => applyStyle(x, v as BreakStyle))} />
        <Select label="Break" layout="stack" value={s.source} options={BREAKS.map((b) => ({ value: b.name, label: b.name }))} onChange={(v) => set({ source: v, swing: BREAKS.find((b) => b.name === v)!.swing })} />
        <Select label="Kit" layout="stack" value={s.kit} options={KITS.map((k) => ({ value: k.name, label: k.name }))} onChange={(v) => set({ kit: v })} />
      </div>
      <p className="drm-about">{BREAKS.find((b) => b.name === s.source)?.about} {style.label}: {style.bpm[0]} to {style.bpm[1]} BPM.</p>

      <div className="drm-bar">
        <div className="drm-slider"><Param variant="slider" label="Tempo" min={MIN_BPM} max={MAX_BPM} step={1} value={s.bpm} defaultValue={174} format={(v) => `${v} BPM`} onChange={(v) => set({ bpm: v })} /></div>
        <div className="drm-slider"><Param variant="slider" label="Swing" min={0.5} max={0.75} step={0.01} value={s.swing} defaultValue={0.55} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ swing: v })} /></div>
        <div className="drm-slider"><Param variant="slider" label="Ghost notes" min={0} max={1} step={0.01} value={s.ghost} defaultValue={0.8} format={(v) => (v < 0.01 ? 'Off' : `${Math.round(v * 100)}%`)} onChange={(v) => set({ ghost: v })} /></div>
      </div>

      <Wave audio={out} player={player} sel={sel} cells={s.cells} playing={playing} />
      <Scope sources={() => [player.analyser]} live={playing} height={180} label="Output" id="breaks" />
      <p className="syn-dim" aria-live="polite">{stale ? 'Rendering the break…' : `${loopSeconds(s.bpm).toFixed(2)} s loop, two bars.`} {note}</p>

      <div className="drm-bar">
        <PillButton onClick={() => { const seed = s.seed + 1; setS((x) => ({ ...x, seed, cells: rechop({ ...x, seed }, seed) })); }}>Re-chop</PillButton>
        <PillButton onClick={() => setS((x) => randomiseInStyle(x, x.seed + 1))}>Randomise within style</PillButton>
        <PillButton onClick={() => set({ cells: identityCells() })}>As played</PillButton>
      </div>

      <div className="drm-pads" role="group" aria-label="Slices">
        {s.cells.map((c, i) => (
          <PillButton key={i} size="sm" pressed={i === sel} onClick={() => { setSel(i); if (out) { const n = Math.floor(out.left.length / CELLS); player.audition(out, i * n, (i + 1) * n); } }}
            aria-label={`Slice ${i + 1}: plays ${c.src + 1}${c.reverse ? ', reversed' : ''}${c.stutter > 1 ? `, rolled ${c.stutter} times` : ''}${c.pitch ? `, ${c.pitch} semitones` : ''}${c.mute ? ', muted' : ''}`}>
            {cellLabel(c)}
          </PillButton>
        ))}
      </div>
      <p className="syn-dim">Each pad is an eighth note; its number is the slice of the break it plays. ◂ reversed, ×n rolled, ± pitch. Click a pad to hear it and edit it below.</p>

      <div className="drm-edit">
        <PaneGroup title={`Slice ${sel + 1}`}>
          <div className="drm-bar">
            <Select label="Plays" layout="stack" value={String(cell.src)} options={Array.from({ length: CELLS }, (_, i) => ({ value: String(i), label: `${i + 1}${[...voices[i]!].length ? ` · ${[...voices[i]!].join(', ')}` : ''}` }))} onChange={(v) => setCell(sel, { src: Number(v) })} />
            <Segmented label="Stutter" value={String(cell.stutter)} options={['1', '2', '3', '4'].map((v) => ({ value: v, label: v === '1' ? 'Off' : `×${v}` }))} onChange={(v) => setCell(sel, { stutter: Number(v) })} />
          </div>
          <ControlGrid display="dial" columns={2} toggle={false}>
            <Param label="Pitch" min={-12} max={12} step={1} value={cell.pitch} defaultValue={0} format={(v) => `${v > 0 ? '+' : ''}${v} st`} onChange={(v) => setCell(sel, { pitch: v })} />
            <Param label="Gain" min={0} max={1.5} step={0.01} value={cell.gain} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setCell(sel, { gain: v })} />
          </ControlGrid>
          <div className="drm-foot">
            <PillButton size="sm" pressed={cell.reverse} onClick={() => setCell(sel, { reverse: !cell.reverse })}>Reverse</PillButton>
            <PillButton size="sm" pressed={cell.mute} onClick={() => setCell(sel, { mute: !cell.mute })}>Mute</PillButton>
            <PillButton size="sm" onClick={() => setCell(sel, { src: sel, reverse: false, pitch: 0, stutter: 1, gain: 1, mute: false })}>Reset slice</PillButton>
          </div>
        </PaneGroup>
        <PaneGroup title="Grit">
          <ControlGrid display="dial" columns={2} toggle={false}>
            <Param label="Bits" min={6} max={16} step={1} value={s.grit.bits} defaultValue={16} format={(v) => (v >= 16 ? 'Clean' : `${v} bit`)} onChange={(v) => set({ grit: { ...s.grit, bits: v } })} />
            <Param label="Rate" min={6000} max={48000} step={100} value={s.grit.rate} defaultValue={48000} format={(v) => (v >= 48000 ? 'Clean' : `${(v / 1000).toFixed(1)} kHz`)} onChange={(v) => set({ grit: { ...s.grit, rate: v } })} />
            <Param label="Saturation" min={0} max={1} step={0.01} value={s.grit.sat} defaultValue={0} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ grit: { ...s.grit, sat: v } })} />
            <Param label="Vinyl" min={0} max={1} step={0.01} value={s.grit.vinyl} defaultValue={0} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => set({ grit: { ...s.grit, vinyl: v } })} />
          </ControlGrid>
        </PaneGroup>
      </div>

      <div className="drm-foot">
        <PillButton size="sm" onClick={exportWav} disabled={!out}>Export audio (WAV)</PillButton>
        <PillButton size="sm" onClick={exportMidi}>Export MIDI</PillButton>
        <PillButton size="sm" onClick={() => void toLupul()} disabled={!out}>Send to lupul</PillButton>
        <a className="syn-dim" href="./demo.html">tumut drum machine</a>
        <span className="syn-dim">Space plays and stops. MIDI exports four loops of the chopped break as GM drum notes.</span>
      </div>
      <CaptureBar cap={cap} />
    </div>
  );
}
