//! Callback jitter, dropouts, CPU-per-voice, MIDI event latency.

use parking_lot::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Default)]
struct LatencyAccum {
    count: u64,
    sum_ns: u128,
    max_ns: u64,
    min_ns: u64,
}

impl LatencyAccum {
    fn record(&mut self, ns: u64) {
        self.count += 1;
        self.sum_ns += ns as u128;
        if self.count == 1 {
            self.min_ns = ns;
            self.max_ns = ns;
        } else {
            self.min_ns = self.min_ns.min(ns);
            self.max_ns = self.max_ns.max(ns);
        }
    }

    fn mean_us(&self) -> f64 {
        if self.count == 0 {
            0.0
        } else {
            (self.sum_ns as f64 / self.count as f64) / 1_000.0
        }
    }
}

pub struct Metrics {
    pub callbacks: AtomicU64,
    pub dropouts: AtomicU64,
    pub frames_rendered: AtomicU64,
    pub midi_consumed: AtomicU64,
    /// Sum of callback durations in nanoseconds.
    callback_ns_sum: AtomicU64,
    callback_ns_max: AtomicU64,
    /// Expected callback period in ns (from buffer_size / sample_rate).
    expected_period_ns: AtomicU64,
    /// |actual_period - expected| accumulator for jitter.
    jitter_abs_sum_ns: AtomicU64,
    jitter_max_ns: AtomicU64,
    last_callback_ns: AtomicU64,
    origin_ns_set: AtomicU64,
    midi_latency: Mutex<LatencyAccum>,
    /// Wall CPU estimate: sum of per-callback work ns attributed to voices.
    voice_work_ns_sum: AtomicU64,
    voices: AtomicU64,
}

impl Metrics {
    pub fn new(sample_rate: u32, buffer_size: u32, voices: u32) -> Arc<Self> {
        let period_ns = if sample_rate == 0 {
            0
        } else {
            (buffer_size as u64).saturating_mul(1_000_000_000) / sample_rate as u64
        };
        Arc::new(Self {
            callbacks: AtomicU64::new(0),
            dropouts: AtomicU64::new(0),
            frames_rendered: AtomicU64::new(0),
            midi_consumed: AtomicU64::new(0),
            callback_ns_sum: AtomicU64::new(0),
            callback_ns_max: AtomicU64::new(0),
            expected_period_ns: AtomicU64::new(period_ns),
            jitter_abs_sum_ns: AtomicU64::new(0),
            jitter_max_ns: AtomicU64::new(0),
            last_callback_ns: AtomicU64::new(0),
            origin_ns_set: AtomicU64::new(0),
            midi_latency: Mutex::new(LatencyAccum {
                min_ns: u64::MAX,
                ..Default::default()
            }),
            voice_work_ns_sum: AtomicU64::new(0),
            voices: AtomicU64::new(voices as u64),
        })
    }

    /// Call at the start of each audio callback with Instant nanos since origin.
    pub fn on_callback_begin(&self, now_ns: u64) {
        let last = self.last_callback_ns.swap(now_ns, Ordering::Relaxed);
        if last > 0 {
            let period = now_ns.saturating_sub(last);
            let expected = self.expected_period_ns.load(Ordering::Relaxed);
            let jitter = period.abs_diff(expected);
            self.jitter_abs_sum_ns
                .fetch_add(jitter, Ordering::Relaxed);
            self.jitter_max_ns.fetch_max(jitter, Ordering::Relaxed);
            // Heuristic dropout: period > 2× expected buffer time.
            if expected > 0 && period > expected.saturating_mul(2) {
                self.dropouts.fetch_add(1, Ordering::Relaxed);
            }
        } else {
            self.origin_ns_set.store(1, Ordering::Relaxed);
        }
    }

    pub fn on_callback_end(&self, work_ns: u64, frames: u64, midi_n: u64) {
        self.callbacks.fetch_add(1, Ordering::Relaxed);
        self.callback_ns_sum.fetch_add(work_ns, Ordering::Relaxed);
        self.callback_ns_max.fetch_max(work_ns, Ordering::Relaxed);
        self.frames_rendered.fetch_add(frames, Ordering::Relaxed);
        self.midi_consumed.fetch_add(midi_n, Ordering::Relaxed);
        self.voice_work_ns_sum
            .fetch_add(work_ns, Ordering::Relaxed);
    }

    pub fn record_midi_latency_ns(&self, latency_ns: u64) {
        self.midi_latency.lock().record(latency_ns);
    }

    /// Live partial snapshot for the dashboard (wall since start of run).
    pub fn live(&self, wall: Duration, midi_dropped: u64) -> MetricsReport {
        self.snapshot(wall, midi_dropped)
    }

    pub fn snapshot(&self, wall: Duration, midi_dropped: u64) -> MetricsReport {
        let callbacks = self.callbacks.load(Ordering::Relaxed);
        let dropouts = self.dropouts.load(Ordering::Relaxed);
        let frames = self.frames_rendered.load(Ordering::Relaxed);
        let midi_n = self.midi_consumed.load(Ordering::Relaxed);
        let cb_sum = self.callback_ns_sum.load(Ordering::Relaxed);
        let cb_max = self.callback_ns_max.load(Ordering::Relaxed);
        let jitter_sum = self.jitter_abs_sum_ns.load(Ordering::Relaxed);
        let jitter_max = self.jitter_max_ns.load(Ordering::Relaxed);
        let voices = self.voices.load(Ordering::Relaxed).max(1);
        let lat = self.midi_latency.lock();

        let mean_cb_us = if callbacks == 0 {
            0.0
        } else {
            (cb_sum as f64 / callbacks as f64) / 1_000.0
        };
        let mean_jitter_us = if callbacks <= 1 {
            0.0
        } else {
            (jitter_sum as f64 / (callbacks - 1) as f64) / 1_000.0
        };
        let wall_ns = wall.as_nanos() as f64;
        let cpu_pct = if wall_ns <= 0.0 {
            0.0
        } else {
            (cb_sum as f64 / wall_ns) * 100.0
        };
        let cpu_per_voice_pct = cpu_pct / voices as f64;

        MetricsReport {
            wall_secs: wall.as_secs_f64(),
            callbacks,
            dropouts,
            frames_rendered: frames,
            midi_consumed: midi_n,
            midi_dropped,
            mean_callback_us: mean_cb_us,
            max_callback_us: cb_max as f64 / 1_000.0,
            mean_jitter_us,
            max_jitter_us: jitter_max as f64 / 1_000.0,
            cpu_pct,
            cpu_per_voice_pct,
            midi_latency_mean_us: lat.mean_us(),
            midi_latency_max_us: if lat.count == 0 {
                0.0
            } else {
                lat.max_ns as f64 / 1_000.0
            },
            midi_latency_min_us: if lat.count == 0 || lat.min_ns == u64::MAX {
                0.0
            } else {
                lat.min_ns as f64 / 1_000.0
            },
            midi_latency_samples: lat.count,
            voices,
        }
    }
}

#[derive(Clone, Debug)]
pub struct MetricsReport {
    pub wall_secs: f64,
    pub callbacks: u64,
    pub dropouts: u64,
    pub frames_rendered: u64,
    pub midi_consumed: u64,
    pub midi_dropped: u64,
    pub mean_callback_us: f64,
    pub max_callback_us: f64,
    pub mean_jitter_us: f64,
    pub max_jitter_us: f64,
    pub cpu_pct: f64,
    pub cpu_per_voice_pct: f64,
    pub midi_latency_mean_us: f64,
    pub midi_latency_max_us: f64,
    pub midi_latency_min_us: f64,
    pub midi_latency_samples: u64,
    pub voices: u64,
}

impl MetricsReport {
    pub fn print(&self) {
        println!("── Ozo 1.0 harness metrics ──");
        println!("  duration          {:>10.3} s", self.wall_secs);
        println!("  callbacks         {:>10}", self.callbacks);
        println!("  frames            {:>10}", self.frames_rendered);
        println!("  dropouts (jitter) {:>10}", self.dropouts);
        println!(
            "  callback mean/max {:>10.2} / {:>8.2} µs",
            self.mean_callback_us, self.max_callback_us
        );
        println!(
            "  jitter mean/max   {:>10.2} / {:>8.2} µs",
            self.mean_jitter_us, self.max_jitter_us
        );
        println!("  CPU (callback)    {:>10.2} %", self.cpu_pct);
        println!(
            "  CPU / voice       {:>10.4} %  ({} voices)",
            self.cpu_per_voice_pct, self.voices
        );
        println!(
            "  MIDI consumed     {:>10}  (dropped {})",
            self.midi_consumed, self.midi_dropped
        );
        println!(
            "  MIDI latency      {:>10.2} µs mean  (min {:.2} / max {:.2}, n={})",
            self.midi_latency_mean_us,
            self.midi_latency_min_us,
            self.midi_latency_max_us,
            self.midi_latency_samples
        );
    }
}
