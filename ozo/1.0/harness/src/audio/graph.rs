//! Hybrid Ableton/Logic-style graph: source → bus* → master, with returns.

use crate::fx::{Gain, Passthrough, WetDry};
use crate::midi::{MidiEvent, MidiKind, MidiRing};
use crate::metrics::Metrics;
use crate::track::{Track, TrackType};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

/// Per-voice synth state (tiny sine + envelope) driven by MIDI note events.
struct Voice {
    phase: f64,
    freq: f64,
    amp: f32,
    target_amp: f32,
    midi_channel: u16,
}

impl Voice {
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

pub struct Graph {
    pub tracks: Vec<Track>,
    voices: Vec<Voice>,
    sample_rate: f64,
    channels: usize,
    /// Scratch: one buffer per track for the current block.
    scratch: Vec<Vec<f32>>,
    master_id: u32,
    bus_id: u32,
    return_id: u32,
    midi: MidiRing,
    metrics: Arc<Metrics>,
    origin: Instant,
    pub running: Arc<AtomicBool>,
}

impl Graph {
    /// Build a minimal 1.0 graph: N instruments × M audio voices as sources,
    /// one mix bus (optionally locked), one return with wet/dry, master.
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

        let mut voices = Vec::new();
        let midi_ch_count = midi_channels.max(1);
        for inst in 0..instruments.max(1) {
            for ch in 0..audio_channels.max(1) {
                let id = next_id;
                next_id += 1;
                let name = format!("src-i{inst}-c{ch}");
                let mut src = Track::source(id, name);
                src.gain = 0.15 / ((audio_channels as f32).sqrt().max(1.0));
                src.sends.push((bus_id, 1.0));
                src.sends.push((return_id, 0.2));
                tracks.push(src);

                let midi_ch = ((inst * audio_channels + ch) % midi_ch_count) as u16;
                let base = 110.0 * (1.0 + (ch % 12) as f64 / 12.0) * (1.0 + inst as f64 * 0.01);
                voices.push(Voice::new(midi_ch, base));
            }
        }

        let n_tracks = tracks.len();
        Self {
            tracks,
            voices,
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
        }
    }

    pub fn set_channels(&mut self, channels: usize) {
        self.channels = channels.max(1);
    }

    pub fn channels(&self) -> usize {
        self.channels
    }

    pub fn summary(&self) -> String {
        let mut lines = Vec::new();
        lines.push(format!(
            "graph: {} tracks, {} voices, sr={:.0}, ch={}",
            self.tracks.len(),
            self.voices.len(),
            self.sample_rate,
            self.channels
        ));
        let show = if self.tracks.len() > 12 {
            // Under stress, print schema tracks + a few sources only.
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
                    .take(3),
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
            lines.push(format!("  … +{} more source tracks", n_src.saturating_sub(3)));
        }
        lines.join("\n")
    }

    fn apply_midi(&mut self, now_ns: u64) -> u64 {
        let mut n = 0u64;
        while let Some(ev) = self.midi.try_pop() {
            n += 1;
            let latency = now_ns.saturating_sub(ev.enqueued_at_ns);
            self.metrics.record_midi_latency_ns(latency);
            self.handle_midi(ev);
        }
        n
    }

    fn handle_midi(&mut self, ev: MidiEvent) {
        match ev.kind {
            MidiKind::NoteOn { note, velocity } => {
                let freq = 440.0 * 2f64.powf((note as f64 - 69.0) / 12.0);
                let vel = velocity as f32 / 127.0;
                for v in self.voices.iter_mut().filter(|v| v.midi_channel == ev.channel) {
                    v.freq = freq;
                    v.target_amp = vel * 0.3;
                }
            }
            MidiKind::NoteOff { .. } => {
                for v in self.voices.iter_mut().filter(|v| v.midi_channel == ev.channel) {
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

    /// Render one callback block into `out` (interleaved, `self.channels`).
    pub fn process_block(&mut self, out: &mut [f32]) {
        let now_ns = self.origin.elapsed().as_nanos() as u64;
        self.metrics.on_callback_begin(now_ns);
        let t0 = Instant::now();

        let ch = self.channels.max(1);
        let frames = out.len() / ch;
        let midi_n = self.apply_midi(now_ns);

        // Ensure scratch buffers.
        for buf in &mut self.scratch {
            buf.resize(out.len(), 0.0);
            buf.fill(0.0);
        }
        out.fill(0.0);

        // Render voices into their source track scratch.
        // Source tracks are those with kind == Source, in voice order.
        let source_indices: Vec<usize> = self
            .tracks
            .iter()
            .enumerate()
            .filter(|(_, t)| t.kind == TrackType::Source)
            .map(|(i, _)| i)
            .collect();

        let sr = self.sample_rate;
        let ch = self.channels;
        for (vi, &ti) in source_indices.iter().enumerate() {
            if vi >= self.voices.len() {
                break;
            }
            let gain = self.tracks[ti].gain;
            let v = &mut self.voices[vi];
            let buf = &mut self.scratch[ti];
            let mut phase = v.phase;
            let incr = std::f64::consts::TAU * v.freq / sr;
            for f in 0..frames {
                // Simple envelope slew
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
        }

        // Apply source inserts, then route sends into bus / return / master scratch.
        self.route_and_mix(out, frames);

        let work_ns = t0.elapsed().as_nanos() as u64;
        self.metrics
            .on_callback_end(work_ns, frames as u64, midi_n);
    }

    fn route_and_mix(&mut self, out: &mut [f32], frames: usize) {
        let ch = self.channels;
        let n = self.tracks.len();

        // Process inserts on each non-master track first (in place on scratch).
        for i in 0..n {
            if self.tracks[i].kind == TrackType::Master {
                continue;
            }
            // Split borrow: process inserts using a temporary take of insert list? 
            // Instead process via indices carefully.
            let samples_ptr = self.scratch[i].as_mut_ptr();
            let len = frames * ch;
            // Safety: we only hold inserts mutably from tracks[i] while scratch[i] is
            // separate memory — but Rust won't allow both. Use raw approach via split.
            let _ = (samples_ptr, len);
        }

        // Safer path: process inserts with index + scoped borrow of inserts only.
        for i in 0..n {
            if self.tracks[i].kind == TrackType::Master {
                continue;
            }
            let ch_count = ch;
            // Collect processed by taking buffer out temporarily.
            let mut buf = std::mem::take(&mut self.scratch[i]);
            for fx in self.tracks[i].inserts.iter_mut() {
                fx.process(&mut buf[..frames * ch_count], ch_count);
            }
            // Apply track gain for bus/return
            if matches!(self.tracks[i].kind, TrackType::Bus | TrackType::Return) {
                let g = self.tracks[i].gain;
                for s in buf.iter_mut().take(frames * ch_count) {
                    *s *= g;
                }
            }
            self.scratch[i] = buf;
        }

        // Accumulate sends: for each track, add into destination scratch.
        // Two-pass: sources → bus/return, then bus/return → master, then master → out.
        // We copy send contributions into destinations.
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
        // Sources first, then bus/return → master. Copy src slice so we can
        // mutably borrow the destination scratch without aliasing.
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

        // Master → out (plus master inserts)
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
