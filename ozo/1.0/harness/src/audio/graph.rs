//! Hybrid Ableton/Logic-style graph: source → bus* → master, with returns.

use crate::fx::{Gain, Passthrough, WetDry};
use crate::instruments::{SourceInstrument, Tama, WavetableVoice};
use crate::midi::{MidiEvent, MidiKind, MidiRing};
use crate::metrics::Metrics;
use crate::track::{Track, TrackType};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

/// Legacy per-voice sine (used when no product instruments requested).
struct SineVoice {
    phase: f64,
    freq: f64,
    amp: f32,
    target_amp: f32,
    midi_channel: u16,
}

impl SineVoice {
    fn new(midi_channel: u16, base_hz: f64) -> Self {
        Self {
            phase: 0.0,
            freq: base_hz,
            amp: 0.0,
            target_amp: 0.0,
            midi_channel,
        }
    }
}

/// How sources are built for a stress / idle graph.
#[derive(Clone, Debug)]
pub struct GraphPlan {
    pub tama: bool,
    pub wavetable_count: u32,
    /// Fallback sine-stress: instruments × audio_channels.
    pub instruments: u32,
    pub audio_channels: u32,
    pub midi_channels: u32,
}

impl GraphPlan {
    pub fn source_count(&self) -> u32 {
        if self.tama || self.wavetable_count > 0 {
            (if self.tama { 1 } else { 0 }) + self.wavetable_count
        } else {
            self.instruments.max(1) * self.audio_channels.max(1)
        }
    }

    pub fn uses_product_instruments(&self) -> bool {
        self.tama || self.wavetable_count > 0
    }
}

pub struct Graph {
    pub tracks: Vec<Track>,
    /// Product / MVP instruments on source tracks (parallel to source order).
    sources: Vec<SourceInstrument>,
    /// Legacy sine voices when not using product instruments.
    sine_voices: Vec<SineVoice>,
    /// MIDI channel each source listens on (same length as sources or sine_voices).
    source_midi_ch: Vec<u16>,
    sample_rate: f64,
    channels: usize,
    scratch: Vec<Vec<f32>>,
    master_id: u32,
    bus_id: u32,
    return_id: u32,
    midi: MidiRing,
    metrics: Arc<Metrics>,
    origin: Instant,
    pub running: Arc<AtomicBool>,
    /// Live activity counters for the dashboard.
    pub active_voices: Arc<AtomicU32>,
    pub active_channels: Arc<AtomicU32>,
    plan: GraphPlan,
}

impl Graph {
    pub fn build(
        sample_rate: u32,
        out_channels: usize,
        plan: GraphPlan,
        midi: MidiRing,
        metrics: Arc<Metrics>,
        origin: Instant,
    ) -> Self {
        let mut tracks = Vec::new();
        let mut next_id = 0u32;

        let master_id = next_id;
        tracks.push(Track::master(master_id));
        next_id += 1;

        let bus_id = next_id;
        let mut bus = Track::bus(bus_id, "mix-bus", true);
        bus.push_insert(Box::new(Gain::new(0.9)));
        bus.push_insert(Box::new(Passthrough));
        bus.sends.push((master_id, 1.0));
        tracks.push(bus);
        next_id += 1;

        let return_id = next_id;
        let mut ret = Track::return_track(return_id, "room");
        ret.push_insert(Box::new(WetDry::new(0.35)));
        ret.sends.push((master_id, 0.4));
        tracks.push(ret);
        next_id += 1;

        let mut sources = Vec::new();
        let mut sine_voices = Vec::new();
        let mut source_midi_ch = Vec::new();
        let midi_ch_count = plan.midi_channels.max(1);

        if plan.uses_product_instruments() {
            if plan.tama {
                let id = next_id;
                next_id += 1;
                let mut src = Track::source(id, "tama");
                src.gain = 0.85;
                src.sends.push((bus_id, 1.0));
                src.sends.push((return_id, 0.15));
                tracks.push(src);
                // Channel 9 (0-based) = GM drums; also accepts any drum notes on any ch via GM map.
                source_midi_ch.push(9);
                sources.push(SourceInstrument::Tama(Tama::new(sample_rate as f32)));
            }
            for i in 0..plan.wavetable_count {
                let id = next_id;
                next_id += 1;
                let name = format!("wavetable-{i}");
                let mut src = Track::source(id, name);
                let n = plan.wavetable_count.max(1) as f32;
                src.gain = 0.55 / n.sqrt();
                src.sends.push((bus_id, 1.0));
                src.sends.push((return_id, 0.2));
                tracks.push(src);
                let ch = (i % midi_ch_count) as u16;
                source_midi_ch.push(ch);
                sources.push(SourceInstrument::Wavetable(WavetableVoice::new(
                    sample_rate as f32,
                    i,
                )));
            }
        } else {
            for inst in 0..plan.instruments.max(1) {
                for ch in 0..plan.audio_channels.max(1) {
                    let id = next_id;
                    next_id += 1;
                    let name = format!("src-i{inst}-c{ch}");
                    let mut src = Track::source(id, name);
                    src.gain = 0.15 / ((plan.audio_channels as f32).sqrt().max(1.0));
                    src.sends.push((bus_id, 1.0));
                    src.sends.push((return_id, 0.2));
                    tracks.push(src);

                    let midi_ch = ((inst * plan.audio_channels + ch) % midi_ch_count) as u16;
                    let base =
                        110.0 * (1.0 + (ch % 12) as f64 / 12.0) * (1.0 + inst as f64 * 0.01);
                    source_midi_ch.push(midi_ch);
                    sine_voices.push(SineVoice::new(midi_ch, base));
                }
            }
        }

        let n_tracks = tracks.len();
        Self {
            tracks,
            sources,
            sine_voices,
            source_midi_ch,
            sample_rate: sample_rate as f64,
            channels: out_channels.max(1),
            scratch: (0..n_tracks).map(|_| Vec::new()).collect(),
            master_id,
            bus_id,
            return_id,
            midi,
            metrics,
            origin,
            running: Arc::new(AtomicBool::new(true)),
            active_voices: Arc::new(AtomicU32::new(0)),
            active_channels: Arc::new(AtomicU32::new(0)),
            plan,
        }
    }

    /// Backward-compatible stress builder (sine voices).
    pub fn build_stress(
        sample_rate: u32,
        out_channels: usize,
        instruments: u32,
        audio_channels: u32,
        midi_channels: u32,
        midi: MidiRing,
        metrics: Arc<Metrics>,
        origin: Instant,
    ) -> Self {
        Self::build(
            sample_rate,
            out_channels,
            GraphPlan {
                tama: false,
                wavetable_count: 0,
                instruments,
                audio_channels,
                midi_channels,
            },
            midi,
            metrics,
            origin,
        )
    }

    pub fn set_channels(&mut self, channels: usize) {
        self.channels = channels.max(1);
    }

    pub fn channels(&self) -> usize {
        self.channels
    }

    pub fn plan(&self) -> &GraphPlan {
        &self.plan
    }

    pub fn summary(&self) -> String {
        let mut lines = Vec::new();
        let voice_n = if self.plan.uses_product_instruments() {
            self.sources.len()
        } else {
            self.sine_voices.len()
        };
        lines.push(format!(
            "graph: {} tracks, {} sources, sr={:.0}, ch={}  (tama={} wt={})",
            self.tracks.len(),
            voice_n,
            self.sample_rate,
            self.channels,
            self.plan.tama,
            self.plan.wavetable_count
        ));
        let show = if self.tracks.len() > 12 {
            let mut idxs: Vec<usize> = self
                .tracks
                .iter()
                .enumerate()
                .filter(|(_, t)| t.kind != TrackType::Source)
                .map(|(i, _)| i)
                .collect();
            idxs.extend(
                self.tracks
                    .iter()
                    .enumerate()
                    .filter(|(_, t)| t.kind == TrackType::Source)
                    .map(|(i, _)| i)
                    .take(4),
            );
            idxs
        } else {
            (0..self.tracks.len()).collect()
        };
        for i in show {
            let t = &self.tracks[i];
            let lock = if t.kind == TrackType::Bus {
                format!(" lock={}", t.lock)
            } else {
                String::new()
            };
            let fx: Vec<_> = t.inserts.iter().map(|e| e.name()).collect();
            lines.push(format!(
                "  [{:>3}] {:<8} {}{} inserts={:?} sends={:?}",
                t.id, t.kind, t.name, lock, fx, t.sends
            ));
        }
        if self.tracks.len() > 12 {
            let n_src = self
                .tracks
                .iter()
                .filter(|t| t.kind == TrackType::Source)
                .count();
            lines.push(format!(
                "  … +{} more source tracks",
                n_src.saturating_sub(4)
            ));
        }
        lines.join("\n")
    }

    fn apply_midi(&mut self, now_ns: u64) -> u64 {
        let mut n = 0u64;
        let mut touched = [false; 64];
        while let Some(ev) = self.midi.try_pop() {
            n += 1;
            let latency = now_ns.saturating_sub(ev.enqueued_at_ns);
            self.metrics.record_midi_latency_ns(latency);
            if (ev.channel as usize) < touched.len() {
                touched[ev.channel as usize] = true;
            }
            self.handle_midi(ev);
        }
        let active_ch = touched.iter().filter(|&&t| t).count() as u32;
        // sticky-ish: keep last non-zero for dashboard smoothness
        if active_ch > 0 {
            self.active_channels.store(active_ch, Ordering::Relaxed);
        }
        n
    }

    fn handle_midi(&mut self, ev: MidiEvent) {
        if self.plan.uses_product_instruments() {
            for (i, src) in self.sources.iter_mut().enumerate() {
                let listen = self.source_midi_ch.get(i).copied().unwrap_or(0);
                let is_tama = matches!(src, SourceInstrument::Tama(_));
                if is_tama {
                    // Tama accepts GM drum notes on any channel (non-GM = no-op).
                    src.handle_midi(&ev);
                    continue;
                }
                if ev.channel != listen {
                    continue;
                }
                // Skip drum-map hits so wavetables aren't all kicked by note 36.
                if let MidiKind::NoteOn { note, .. } | MidiKind::NoteOff { note, .. } = ev.kind {
                    if crate::instruments::gm_voice(note).is_some() && note < 60 {
                        continue;
                    }
                }
                src.handle_midi(&ev);
            }
            if let MidiKind::Cc { controller, value } = ev.kind {
                if controller == 7 {
                    let g = value as f32 / 127.0;
                    if let Some(bus) = self.tracks.iter_mut().find(|t| t.id == self.bus_id) {
                        bus.gain = g;
                    }
                }
            }
            return;
        }

        match ev.kind {
            MidiKind::NoteOn { note, velocity } => {
                let freq = 440.0 * 2f64.powf((note as f64 - 69.0) / 12.0);
                let vel = velocity as f32 / 127.0;
                for v in self
                    .sine_voices
                    .iter_mut()
                    .filter(|v| v.midi_channel == ev.channel)
                {
                    v.freq = freq;
                    v.target_amp = vel * 0.3;
                }
            }
            MidiKind::NoteOff { .. } => {
                for v in self
                    .sine_voices
                    .iter_mut()
                    .filter(|v| v.midi_channel == ev.channel)
                {
                    v.target_amp = 0.0;
                }
            }
            MidiKind::Cc { controller, value } => {
                if controller == 7 {
                    let g = value as f32 / 127.0;
                    if let Some(bus) = self.tracks.iter_mut().find(|t| t.id == self.bus_id) {
                        bus.gain = g;
                    }
                }
            }
            _ => {}
        }
    }

    pub fn process_block(&mut self, out: &mut [f32]) {
        let now_ns = self.origin.elapsed().as_nanos() as u64;
        self.metrics.on_callback_begin(now_ns);
        let t0 = Instant::now();

        let ch = self.channels.max(1);
        let frames = out.len() / ch;
        let midi_n = self.apply_midi(now_ns);

        for buf in &mut self.scratch {
            buf.resize(out.len(), 0.0);
            buf.fill(0.0);
        }
        out.fill(0.0);

        let source_indices: Vec<usize> = self
            .tracks
            .iter()
            .enumerate()
            .filter(|(_, t)| t.kind == TrackType::Source)
            .map(|(i, _)| i)
            .collect();

        let mut active = 0u32;
        if self.plan.uses_product_instruments() {
            for (si, &ti) in source_indices.iter().enumerate() {
                if si >= self.sources.len() {
                    break;
                }
                let gain = self.tracks[ti].gain;
                let buf = &mut self.scratch[ti];
                self.sources[si].process(buf, ch);
                for s in buf.iter_mut() {
                    *s *= gain;
                }
                active += self.sources[si].active_voices();
            }
        } else {
            let sr = self.sample_rate;
            for (vi, &ti) in source_indices.iter().enumerate() {
                if vi >= self.sine_voices.len() {
                    break;
                }
                let gain = self.tracks[ti].gain;
                let v = &mut self.sine_voices[vi];
                let buf = &mut self.scratch[ti];
                let mut phase = v.phase;
                let incr = std::f64::consts::TAU * v.freq / sr;
                for f in 0..frames {
                    v.amp += (v.target_amp - v.amp) * 0.002;
                    let s = (phase.sin() as f32) * v.amp * gain;
                    phase += incr;
                    if phase > std::f64::consts::TAU {
                        phase -= std::f64::consts::TAU;
                    }
                    for c in 0..ch {
                        buf[f * ch + c] += s;
                    }
                }
                v.phase = phase;
                if v.amp > 1e-4 || v.target_amp > 0.0 {
                    active += 1;
                }
            }
        }
        self.active_voices.store(active, Ordering::Relaxed);

        self.route_and_mix(out, frames);

        let work_ns = t0.elapsed().as_nanos() as u64;
        self.metrics
            .on_callback_end(work_ns, frames as u64, midi_n);
    }

    fn route_and_mix(&mut self, out: &mut [f32], frames: usize) {
        let ch = self.channels;
        let n = self.tracks.len();

        for i in 0..n {
            if self.tracks[i].kind == TrackType::Master {
                continue;
            }
            let ch_count = ch;
            let mut buf = std::mem::take(&mut self.scratch[i]);
            for fx in self.tracks[i].inserts.iter_mut() {
                fx.process(&mut buf[..frames * ch_count], ch_count);
            }
            if matches!(self.tracks[i].kind, TrackType::Bus | TrackType::Return) {
                let g = self.tracks[i].gain;
                for s in buf.iter_mut().take(frames * ch_count) {
                    *s *= g;
                }
            }
            self.scratch[i] = buf;
        }

        let send_plan: Vec<(usize, Vec<(usize, f32)>)> = self
            .tracks
            .iter()
            .enumerate()
            .map(|(i, t)| {
                let sends = t
                    .sends
                    .iter()
                    .filter_map(|(dest_id, lvl)| {
                        self.tracks
                            .iter()
                            .position(|x| x.id == *dest_id)
                            .map(|di| (di, *lvl))
                    })
                    .collect();
                (i, sends)
            })
            .collect();

        let n_samples = frames * ch;
        for pass_sources in [true, false] {
            for (i, sends) in &send_plan {
                let is_src = self.tracks[*i].kind == TrackType::Source;
                if pass_sources != is_src {
                    continue;
                }
                if !pass_sources
                    && !matches!(self.tracks[*i].kind, TrackType::Bus | TrackType::Return)
                {
                    continue;
                }
                if sends.is_empty() {
                    continue;
                }
                let src_copy: Vec<f32> = self.scratch[*i][..n_samples.min(self.scratch[*i].len())]
                    .to_vec();
                for (di, lvl) in sends {
                    mix_into(&src_copy, &mut self.scratch[*di], *lvl, n_samples);
                }
            }
        }

        if let Some(mi) = self.tracks.iter().position(|t| t.id == self.master_id) {
            let mut buf = std::mem::take(&mut self.scratch[mi]);
            for fx in self.tracks[mi].inserts.iter_mut() {
                fx.process(&mut buf[..frames * ch], ch);
            }
            let g = self.tracks[mi].gain;
            for (o, s) in out.iter_mut().zip(buf.iter().take(frames * ch)) {
                *o = (*s * g).clamp(-1.0, 1.0);
            }
            self.scratch[mi] = buf;
        }

        let _ = (self.bus_id, self.return_id);
    }
}

fn mix_into(src: &[f32], dst: &mut [f32], level: f32, n: usize) {
    let n = n.min(src.len()).min(dst.len());
    for i in 0..n {
        dst[i] += src[i] * level;
    }
}
