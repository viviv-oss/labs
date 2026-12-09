//! Wavetable voice — MVP port of product tabat (`modules/synths/wavetable`).
//!
//! Morph table (sine→tri→saw→square) with mip levels; linear frame crossfade +
//! sample interpolation. One poly voice per instance (steal on re-trigger).

use super::Instrument;
use std::sync::Arc;
use std::sync::OnceLock;

/// Smaller than product (2048×64×10) so init stays cheap; scan algorithm matches.
pub const SIZE: usize = 512;
pub const FRAMES: usize = 32;
pub const LEVELS: usize = 8;

fn shared_table() -> Arc<Vec<f32>> {
    static TABLE: OnceLock<Arc<Vec<f32>>> = OnceLock::new();
    TABLE
        .get_or_init(|| Arc::new(build_morph_table()))
        .clone()
}

fn limit(level: usize) -> usize {
    (SIZE / 4 >> level).max(1)
}

fn shape_amp(shape: usize, k: usize) -> f64 {
    let k = k as f64;
    match shape {
        0 => {
            if k == 1.0 {
                1.0
            } else {
                0.0
            }
        } // sine
        1 => {
            if (k as usize) % 2 == 1 {
                let sign = if (((k as usize) - 1) / 2) % 2 == 1 {
                    -1.0
                } else {
                    1.0
                };
                sign * (8.0 / (std::f64::consts::PI * std::f64::consts::PI)) / (k * k)
            } else {
                0.0
            }
        } // triangle
        2 => {
            let sign = if (k as usize) % 2 == 1 { 1.0 } else { -1.0 };
            sign * (2.0 / std::f64::consts::PI) / k
        } // saw
        _ => {
            if (k as usize) % 2 == 1 {
                4.0 / (std::f64::consts::PI * k)
            } else {
                0.0
            }
        } // square
    }
}

fn synthesize_frame(p: f64, max_h: usize) -> Vec<f32> {
    let order = 4usize;
    let x = p.min(0.99999) * (order - 1) as f64;
    let i = x.floor() as usize;
    let f = x - i as f64;
    let mut wave = vec![0.0f32; SIZE];
    for n in 0..SIZE {
        let mut s = 0.0f64;
        for k in 1..=max_h {
            let a0 = shape_amp(i, k);
            let a1 = shape_amp((i + 1).min(order - 1), k);
            let amp = (1.0 - f) * a0 + f * a1;
            let phase = std::f64::consts::TAU * (k as f64) * (n as f64) / SIZE as f64;
            s += amp * phase.sin();
        }
        wave[n] = s as f32;
    }
    // peak-normalize
    let peak = wave.iter().map(|x| x.abs()).fold(0.0f32, f32::max);
    if peak > 0.0 {
        for s in &mut wave {
            *s /= peak;
        }
    }
    wave
}

/// Shared morph mipmap table: layout `[frame][level][sample]`.
fn build_morph_table() -> Vec<f32> {
    let mut data = vec![0.0f32; FRAMES * LEVELS * SIZE];
    for f in 0..FRAMES {
        let p = f as f64 / (FRAMES - 1) as f64;
        let full = synthesize_frame(p, SIZE / 4);
        let peak = full.iter().map(|x| x.abs()).fold(0.0f32, f32::max).max(1e-6);
        for l in 0..LEVELS {
            let wave = synthesize_frame(p, limit(l));
            let off = (f * LEVELS + l) * SIZE;
            for i in 0..SIZE {
                data[off + i] = wave[i] / peak;
            }
        }
    }
    data
}

fn level_for(freq: f64, sample_rate: f64) -> usize {
    for l in 0..LEVELS {
        if (limit(l) as f64) * freq < sample_rate * 0.5 {
            return l;
        }
    }
    LEVELS - 1
}

struct Voice {
    active: bool,
    phase: f64,
    freq: f64,
    amp: f32,
    target_amp: f32,
    position: f32,
    note: u8,
}

impl Voice {
    fn new() -> Self {
        Self {
            active: false,
            phase: 0.0,
            freq: 440.0,
            amp: 0.0,
            target_amp: 0.0,
            position: 0.35,
            note: 0,
        }
    }
}

/// One concurrent wavetable instance (small poly, steal oldest).
pub struct WavetableVoice {
    table: Arc<Vec<f32>>,
    sample_rate: f64,
    voices: [Voice; 4],
    name_owned: String,
    instance: u32,
}

impl WavetableVoice {
    pub fn new(sample_rate: f32, instance: u32) -> Self {
        Self {
            table: shared_table(),
            sample_rate: sample_rate as f64,
            voices: std::array::from_fn(|_| Voice::new()),
            name_owned: format!("wavetable-{instance}"),
            instance,
        }
    }

    fn sample_at(&self, frame: usize, level: usize, phase: f64) -> f32 {
        let p = phase * SIZE as f64;
        let j = p.floor() as usize % SIZE;
        let k = (j + 1) % SIZE;
        let w = (p - p.floor()) as f32;
        let off = (frame * LEVELS + level) * SIZE;
        let a = self.table[off + j];
        let b = self.table[off + k];
        a + (b - a) * w
    }

    fn read(&self, freq: f64, position: f32, phase: f64) -> f32 {
        let level = level_for(freq, self.sample_rate);
        let x = position.clamp(0.0, 1.0) * (FRAMES - 1) as f32;
        let f0 = x.floor() as usize;
        let f1 = (f0 + 1).min(FRAMES - 1);
        let fr = x - f0 as f32;
        let a = self.sample_at(f0, level, phase);
        let b = self.sample_at(f1, level, phase);
        a + (b - a) * fr
    }
}

impl Instrument for WavetableVoice {
    fn name(&self) -> &str {
        &self.name_owned
    }

    fn note_on(&mut self, note: u8, velocity: u8) {
        // Prefer free voice; else steal quietest.
        let mut pick = None;
        for (i, v) in self.voices.iter().enumerate() {
            if !v.active {
                pick = Some(i);
                break;
            }
        }
        let i = pick.unwrap_or_else(|| {
            self.voices
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    a.amp
                        .partial_cmp(&b.amp)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .map(|(i, _)| i)
                .unwrap_or(0)
        });
        let v = &mut self.voices[i];
        v.active = true;
        v.note = note;
        v.freq = 440.0 * 2f64.powf((note as f64 - 69.0) / 12.0);
        // Slight detune / position spread across concurrent instances.
        v.freq *= 1.0 + (self.instance as f64 % 7.0) * 0.0015;
        v.position = 0.2 + 0.55 * ((note as f32 % 24.0) / 24.0);
        v.target_amp = (velocity as f32 / 127.0) * 0.22;
        v.phase = (self.instance as f64 * 0.17) % 1.0;
    }

    fn note_off(&mut self, note: u8) {
        for v in &mut self.voices {
            if v.active && v.note == note {
                v.target_amp = 0.0;
            }
        }
    }

    fn process(&mut self, out: &mut [f32], channels: usize) {
        let ch = channels.max(1);
        let frames = out.len() / ch;
        out.fill(0.0);
        let sr = self.sample_rate;
        // Snapshot voice params, render via shared table (immutable), write amps back.
        for vi in 0..self.voices.len() {
            if !self.voices[vi].active && self.voices[vi].amp < 1e-5 {
                continue;
            }
            let incr = self.voices[vi].freq / sr;
            let mut phase = self.voices[vi].phase;
            let pos = self.voices[vi].position;
            let freq = self.voices[vi].freq;
            let target = self.voices[vi].target_amp;
            let mut amp = self.voices[vi].amp;
            let mut still_active = self.voices[vi].active;
            for f in 0..frames {
                amp += (target - amp) * 0.003;
                if target <= 0.0 && amp < 1e-4 {
                    still_active = false;
                    amp = 0.0;
                    break;
                }
                let s = self.read(freq, pos, phase) * amp;
                phase += incr;
                if phase >= 1.0 {
                    phase -= 1.0;
                }
                for c in 0..ch {
                    out[f * ch + c] += s;
                }
            }
            self.voices[vi].phase = phase;
            self.voices[vi].amp = amp;
            self.voices[vi].active = still_active;
        }
    }

    fn active_voices(&self) -> u32 {
        self.voices
            .iter()
            .filter(|v| v.active || v.amp > 1e-4)
            .count() as u32
    }
}
