//! Tama — MVP port of product tumut (`modules/synths/drums` / breaks).
//!
//! Synthesized one-shots (no samples). Core model only; GM note map matches product.

use super::Instrument;
use std::f64::consts::{PI, TAU};

const TWO_PI: f64 = TAU;
const LN1000: f64 = 6.907_755_278_982_137; // ln(1000) ≈ time to -60 dB
const FLOOR: f32 = 1e-4;
const STEAL_SECONDS: f64 = 0.003;
const CHOKE_SECONDS: f64 = 0.005;
const OUTPUT_GAIN: f32 = 0.3;
const SLOTS: usize = 3;

const HAT_RATIOS: [f64; 6] = [1.0, 1.3416, 1.5933, 1.9152, 2.2387, 2.7817];
const CLAP_BURSTS: [f64; 4] = [0.0, 0.0083, 0.0176, 0.0291];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VoiceId {
    Kick,
    Snare,
    Clap,
    Rim,
    Chh,
    Ohh,
    TomL,
    TomM,
    TomH,
    Cow,
    Crash,
    Ride,
    Tex,
}

impl VoiceId {
    pub const ALL: [VoiceId; 13] = [
        Self::Kick,
        Self::Snare,
        Self::Clap,
        Self::Rim,
        Self::Chh,
        Self::Ohh,
        Self::TomL,
        Self::TomM,
        Self::TomH,
        Self::Cow,
        Self::Crash,
        Self::Ride,
        Self::Tex,
    ];

    fn idx(self) -> usize {
        match self {
            Self::Kick => 0,
            Self::Snare => 1,
            Self::Clap => 2,
            Self::Rim => 3,
            Self::Chh => 4,
            Self::Ohh => 5,
            Self::TomL => 6,
            Self::TomM => 7,
            Self::TomH => 8,
            Self::Cow => 9,
            Self::Crash => 10,
            Self::Ride => 11,
            Self::Tex => 12,
        }
    }

    fn trim(self) -> f32 {
        match self {
            Self::Kick => 0.82,
            Self::Snare => 0.78,
            Self::Clap => 0.78,
            Self::Rim => 0.9,
            Self::Chh => 2.9,
            Self::Ohh => 2.7,
            Self::TomL | Self::TomM | Self::TomH => 0.93,
            Self::Cow => 1.13,
            Self::Crash => 2.3,
            Self::Ride => 2.2,
            Self::Tex => 1.4,
        }
    }

    fn tom_base(self) -> f64 {
        match self {
            Self::TomL => 88.0,
            Self::TomM => 128.0,
            Self::TomH => 182.0,
            _ => 100.0,
        }
    }
}

/// GM drum map (product `gm.ts`).
pub fn gm_voice(note: u8) -> Option<VoiceId> {
    Some(match note {
        35 | 36 => VoiceId::Kick,
        37 => VoiceId::Rim,
        38 | 40 => VoiceId::Snare,
        39 => VoiceId::Clap,
        42 | 44 => VoiceId::Chh,
        46 => VoiceId::Ohh,
        41 | 43 => VoiceId::TomL,
        45 | 47 => VoiceId::TomM,
        48 | 50 => VoiceId::TomH,
        49 | 52 | 55 | 57 => VoiceId::Crash,
        51 | 53 | 59 => VoiceId::Ride,
        56 => VoiceId::Cow,
        54 | 69 | 70 => VoiceId::Tex,
        _ => return None,
    })
}

fn decay_mul(seconds: f64, sr: f64) -> f64 {
    (-LN1000 / (seconds.max(0.005) * sr)).exp()
}

fn blep(p: f64, dt: f64) -> f64 {
    if p < dt {
        let x = p / dt;
        x + x - x * x - 1.0
    } else if p > 1.0 - dt {
        let x = (p - 1.0) / dt;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

fn square(p: f64, dt: f64) -> f64 {
    let s = if p < 0.5 { 1.0 } else { -1.0 };
    s + blep(p, dt) - blep((p + 0.5) % 1.0, dt)
}

fn drive(x: f32, amount: f32) -> f32 {
    if amount <= 0.0 {
        return x;
    }
    let g = 1.0 + amount * 7.0;
    ((x * g).tanh()) / g.tanh()
}

fn ceiling(x: f32) -> f32 {
    const KNEE: f32 = 0.8;
    const TOP: f32 = 0.98;
    let a = x.abs();
    if a <= KNEE {
        return x;
    }
    let y = KNEE + (TOP - KNEE) * ((a - KNEE) / (TOP - KNEE)).tanh();
    if x < 0.0 {
        -y
    } else {
        y
    }
}

#[derive(Clone)]
struct Svf {
    ic1: f64,
    ic2: f64,
    low: f64,
    band: f64,
    high: f64,
    a1: f64,
    a2: f64,
    a3: f64,
    k: f64,
}

impl Svf {
    fn new() -> Self {
        let mut s = Self {
            ic1: 0.0,
            ic2: 0.0,
            low: 0.0,
            band: 0.0,
            high: 0.0,
            a1: 0.0,
            a2: 0.0,
            a3: 0.0,
            k: 0.0,
        };
        s.set(1000.0, 0.7, 48_000.0);
        s
    }

    fn set(&mut self, fc: f64, q: f64, sr: f64) {
        let g = ((PI * fc.min(sr * 0.45)) / sr).tan();
        self.k = 1.0 / q;
        self.a1 = 1.0 / (1.0 + g * (g + self.k));
        self.a2 = g * self.a1;
        self.a3 = g * self.a2;
    }

    fn run(&mut self, v0: f64) {
        let v3 = v0 - self.ic2;
        let v1 = self.a1 * self.ic1 + self.a2 * v3;
        let v2 = self.ic2 + self.a2 * self.ic1 + self.a3 * v3;
        self.ic1 = 2.0 * v1 - self.ic1;
        self.ic2 = 2.0 * v2 - self.ic2;
        self.low = v2;
        self.band = v1;
        self.high = v0 - self.k * v1 - v2;
    }

    fn reset(&mut self) {
        self.ic1 = 0.0;
        self.ic2 = 0.0;
    }
}

#[derive(Clone)]
struct VoiceParams {
    tune: f32,
    decay: f32,
    tone: f32,
    level: f32,
    pan: f32,
    drive: f32,
    punch: f32,
    click: f32,
    snap: f32,
}

impl Default for VoiceParams {
    fn default() -> Self {
        Self {
            tune: 0.0,
            decay: 0.3,
            tone: 0.5,
            level: 0.8,
            pan: 0.0,
            drive: 0.0,
            punch: 0.5,
            click: 0.3,
            snap: 0.4,
        }
    }
}

struct Slot {
    voice: VoiceId,
    active: bool,
    t: u64,
    vel: f32,
    p: VoiceParams,
    fade: f32,
    fade_step: f32,
    ramp: f32,
    env: f64,
    env2: f64,
    mul: f64,
    mul2: f64,
    ph: [f64; 8],
    f: [f64; 8],
    a: Svf,
    b: Svf,
    c: Svf,
    g_l: f32,
    g_r: f32,
}

impl Slot {
    fn new(voice: VoiceId) -> Self {
        Self {
            voice,
            active: false,
            t: 0,
            vel: 0.0,
            p: VoiceParams::default(),
            fade: 1.0,
            fade_step: 0.0,
            ramp: 0.0,
            env: 0.0,
            env2: 0.0,
            mul: 1.0,
            mul2: 1.0,
            ph: [0.0; 8],
            f: [0.0; 8],
            a: Svf::new(),
            b: Svf::new(),
            c: Svf::new(),
            g_l: 1.0,
            g_r: 1.0,
        }
    }
}

/// Tama drum/breaks machine (one instance, many internal voices).
pub struct Tama {
    sr: f64,
    frame: u64,
    rng: u32,
    params: [VoiceParams; 13],
    slots: [[Slot; SLOTS]; 13],
    tmp: Vec<f32>,
    dc_x1: [f64; 2],
    dc_y1: [f64; 2],
    dc_r: f64,
    active: u32,
}

impl Tama {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate as f64;
        let slots = VoiceId::ALL.map(|v| std::array::from_fn(|_| Slot::new(v)));
        Self {
            sr,
            frame: 0,
            rng: 0x9e37_79b9,
            params: std::array::from_fn(|_| VoiceParams::default()),
            slots,
            tmp: vec![0.0; 256],
            dc_x1: [0.0; 2],
            dc_y1: [0.0; 2],
            dc_r: 1.0 - (TWO_PI * 8.0) / sr,
            active: 0,
        }
    }

    fn noise(&mut self) -> f64 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng = x;
        (self.rng as f64 / 4_294_967_296.0) * 2.0 - 1.0
    }

    fn fade_out(s: &mut Slot, seconds: f64, sr: f64) {
        let step = 1.0 / (seconds * sr).max(1.0) as f32;
        if s.fade_step == 0.0 || step > s.fade_step {
            s.fade_step = step;
        }
    }

    fn start(&mut self, voice: VoiceId, vel: f32) {
        let vi = voice.idx();
        let group = &mut self.slots[vi];
        let mut pick: Option<usize> = None;
        for (i, s) in group.iter_mut().enumerate() {
            if s.active {
                Self::fade_out(s, STEAL_SECONDS, self.sr);
            } else if pick.is_none() {
                pick = Some(i);
            }
        }
        let pi = pick.unwrap_or_else(|| {
            group
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| {
                    (a.fade * a.env as f32)
                        .partial_cmp(&(b.fade * b.env as f32))
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
                .map(|(i, _)| i)
                .unwrap_or(0)
        });
        if voice == VoiceId::Chh {
            for s in &mut self.slots[VoiceId::Ohh.idx()] {
                if s.active {
                    Self::fade_out(s, CHOKE_SECONDS, self.sr);
                }
            }
        }
        let p = self.params[vi].clone();
        let sr = self.sr;
        Self::init_slot(&mut self.slots[vi][pi], &p, vel.clamp(0.0, 1.0), sr);
    }

    fn init_slot(s: &mut Slot, p: &VoiceParams, vel: f32, sr: f64) {
        let r = 2f64.powf(p.tune as f64 / 12.0);
        let tone = p.tone as f64;
        s.active = true;
        s.t = 0;
        s.vel = vel;
        s.p = p.clone();
        s.fade = 1.0;
        s.fade_step = 0.0;
        s.ramp = 0.0;
        s.env = 1.0;
        s.env2 = 1.0;
        s.mul = decay_mul(p.decay as f64, sr);
        s.mul2 = 1.0;
        s.ph = [0.0; 8];
        s.a.reset();
        s.b.reset();
        s.c.reset();
        let pan = p.pan.clamp(-1.0, 1.0) as f64;
        s.g_l = (1.0 - pan).min(1.0) as f32;
        s.g_r = (1.0 + pan).min(1.0) as f32;

        match s.voice {
            VoiceId::Kick => {
                s.f[0] = 47.0 * r;
                s.f[1] = 0.05 * (1.0 - 0.84 * tone);
                s.a.set(2500.0 + 6000.0 * tone, 0.6, sr);
            }
            VoiceId::Snare => {
                s.f[0] = 178.0 * r;
                s.f[1] = 318.0 * r;
                s.mul2 = decay_mul(0.35 * p.decay as f64 + 0.03, sr);
                s.a.set(1600.0 + 5200.0 * tone, 0.8, sr);
                s.b.set(5200.0, 0.7, sr);
            }
            VoiceId::Clap => {
                s.a.set((850.0 + 1900.0 * tone) * r, 1.6, sr);
                s.b.set(420.0, 0.7, sr);
            }
            VoiceId::Rim => {
                s.f[0] = 1720.0 * r;
                s.f[1] = 470.0 * r;
                s.a.set(3000.0, 0.7, sr);
            }
            VoiceId::Chh | VoiceId::Ohh => {
                for i in 0..6 {
                    s.f[i] = r * 318.0 * HAT_RATIOS[i];
                }
                s.a.set(7400.0 + 3200.0 * tone, 1.3, sr);
                s.b.set(5600.0 + 2200.0 * tone, 0.7, sr);
                s.c.set(9000.0, 0.7, sr);
            }
            VoiceId::Crash => {
                for i in 0..6 {
                    s.f[i] = r * 405.0 * HAT_RATIOS[i] * 1.15;
                }
                s.a.set(4600.0 + 4400.0 * tone, 0.75, sr);
                s.b.set(2800.0, 0.7, sr);
                s.c.set(7000.0, 0.7, sr);
            }
            VoiceId::Ride => {
                for i in 0..6 {
                    s.f[i] = 512.0 * r * HAT_RATIOS[i];
                }
                s.f[6] = 2420.0 * r;
                s.f[7] = 3710.0 * r;
                s.mul2 = decay_mul(0.55 * p.decay as f64, sr);
                s.a.set(6200.0 + 3000.0 * tone, 0.8, sr);
                s.b.set(3600.0, 0.7, sr);
            }
            VoiceId::Cow => {
                s.f[0] = 583.0 * r;
                s.f[1] = 841.0 * r;
                s.mul2 = decay_mul(0.05, sr);
                s.a.set(1350.0 + 1700.0 * tone, 2.2, sr);
            }
            VoiceId::TomL | VoiceId::TomM | VoiceId::TomH => {
                s.f[0] = s.voice.tom_base() * r;
                s.a.set(s.voice.tom_base() * r * 7.0, 1.2, sr);
            }
            VoiceId::Tex => {
                s.f[0] = r;
                s.a.set(800.0 * r, 0.9, sr);
            }
        }
    }

    fn render_slot(&mut self, vi: usize, si: usize, out: &mut [f32]) -> usize {
        let count = out.len();
        let sr = self.sr;
        for j in 0..count {
            // Pull slot fields we need without fighting the borrow checker.
            let voice = self.slots[vi][si].voice;
            let p = self.slots[vi][si].p.clone();
            let vel = self.slots[vi][si].vel;
            let ts = self.slots[vi][si].t as f64 / sr;
            let tone = p.tone as f64;
            let mut x;

            match voice {
                VoiceId::Kick => {
                    let f = self.slots[vi][si].f[0]
                        * (1.0
                            + p.punch as f64
                                * 6.0
                                * (-ts / self.slots[vi][si].f[1].max(1e-4)).exp());
                    self.slots[vi][si].ph[0] += f / sr;
                    if self.slots[vi][si].ph[0] >= 1.0 {
                        self.slots[vi][si].ph[0] -= 1.0;
                    }
                    let sn = (TWO_PI * self.slots[vi][si].ph[0]).sin();
                    let h2 = (2.0 * TWO_PI * self.slots[vi][si].ph[0]).sin()
                        * 0.25
                        * tone
                        * (-ts / 0.03).exp();
                    let n = self.noise();
                    self.slots[vi][si].a.run(n);
                    let click =
                        p.click as f64 * self.slots[vi][si].a.band * 2.2 * (-ts / 0.0012).exp();
                    x = (sn + h2) * self.slots[vi][si].env + click;
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                }
                VoiceId::Snare => {
                    let drop = 1.0 + 0.35 * (-ts / 0.012).exp();
                    self.slots[vi][si].ph[0] += (self.slots[vi][si].f[0] * drop) / sr;
                    self.slots[vi][si].ph[1] += (self.slots[vi][si].f[1] * drop) / sr;
                    if self.slots[vi][si].ph[0] >= 1.0 {
                        self.slots[vi][si].ph[0] -= 1.0;
                    }
                    if self.slots[vi][si].ph[1] >= 1.0 {
                        self.slots[vi][si].ph[1] -= 1.0;
                    }
                    let tones = ((TWO_PI * self.slots[vi][si].ph[0]).sin() * 0.6
                        + (TWO_PI * self.slots[vi][si].ph[1]).sin() * 0.4)
                        * self.slots[vi][si].env2
                        * (1.0 - 0.45 * tone);
                    let n = self.noise();
                    self.slots[vi][si].a.run(n);
                    self.slots[vi][si].b.run(n);
                    x = tones * 0.8
                        + self.slots[vi][si].a.band * 1.4 * self.slots[vi][si].env
                        + p.snap as f64 * self.slots[vi][si].b.high * (-ts / 0.007).exp();
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                    self.slots[vi][si].env2 *= self.slots[vi][si].mul2;
                }
                VoiceId::Clap => {
                    let mut burst = 0.0;
                    for i in (0..CLAP_BURSTS.len()).rev() {
                        if ts >= CLAP_BURSTS[i] {
                            burst = (-(ts - CLAP_BURSTS[i]) / 0.0038).exp();
                            break;
                        }
                    }
                    let last = CLAP_BURSTS[CLAP_BURSTS.len() - 1];
                    let mut tail = 0.0;
                    if ts >= last {
                        tail = 0.55
                            * self.slots[vi][si].env
                            * ((ts - last) / 0.002).min(1.0);
                        self.slots[vi][si].env *= self.slots[vi][si].mul;
                    }
                    let n = self.noise();
                    self.slots[vi][si].a.run(n);
                    let band = self.slots[vi][si].a.band;
                    self.slots[vi][si].b.run(band);
                    x = self.slots[vi][si].b.high * burst.max(tail) * 1.6;
                }
                VoiceId::Rim => {
                    self.slots[vi][si].ph[0] += self.slots[vi][si].f[0] / sr;
                    self.slots[vi][si].ph[1] += self.slots[vi][si].f[1] / sr;
                    if self.slots[vi][si].ph[0] >= 1.0 {
                        self.slots[vi][si].ph[0] -= 1.0;
                    }
                    if self.slots[vi][si].ph[1] >= 1.0 {
                        self.slots[vi][si].ph[1] -= 1.0;
                    }
                    let hi = (TWO_PI * self.slots[vi][si].ph[0]).sin();
                    let lo = 1.0 - 4.0 * (self.slots[vi][si].ph[1] - 0.5).abs();
                    let n = self.noise();
                    self.slots[vi][si].a.run(n);
                    x = (hi * (0.4 + 0.5 * tone) + lo * (0.6 - 0.4 * tone))
                        * self.slots[vi][si].env
                        + self.slots[vi][si].a.high * 0.6 * (-ts / 0.0008).exp();
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                }
                VoiceId::Chh | VoiceId::Ohh | VoiceId::Crash => {
                    let mut m = 0.0;
                    for i in 0..6 {
                        let dt = self.slots[vi][si].f[i] / sr;
                        self.slots[vi][si].ph[i] += dt;
                        if self.slots[vi][si].ph[i] >= 1.0 {
                            self.slots[vi][si].ph[i] -= 1.0;
                        }
                        m += square(self.slots[vi][si].ph[i], dt.min(0.5));
                    }
                    let noise_mix = if voice == VoiceId::Crash {
                        0.55 + 0.25 * tone
                    } else {
                        0.25 + 0.35 * tone
                    };
                    let src = m * (1.0 / 6.0) * (1.0 - noise_mix) + self.noise() * noise_mix;
                    self.slots[vi][si].a.run(src);
                    let band = self.slots[vi][si].a.band;
                    self.slots[vi][si].b.run(band);
                    let high = self.slots[vi][si].b.high;
                    self.slots[vi][si].c.run(high);
                    let swell = if voice == VoiceId::Crash {
                        (ts / 0.0015).min(1.0)
                    } else {
                        1.0
                    };
                    x = (self.slots[vi][si].b.high * 0.75 + self.slots[vi][si].c.high * 0.35)
                        * self.slots[vi][si].env
                        * swell;
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                }
                VoiceId::Ride => {
                    let mut m = 0.0;
                    for i in 0..6 {
                        let dt = self.slots[vi][si].f[i] / sr;
                        self.slots[vi][si].ph[i] += dt;
                        if self.slots[vi][si].ph[i] >= 1.0 {
                            self.slots[vi][si].ph[i] -= 1.0;
                        }
                        m += square(self.slots[vi][si].ph[i], dt.min(0.5));
                    }
                    self.slots[vi][si].ph[6] += self.slots[vi][si].f[6] / sr;
                    self.slots[vi][si].ph[7] += self.slots[vi][si].f[7] / sr;
                    if self.slots[vi][si].ph[6] >= 1.0 {
                        self.slots[vi][si].ph[6] -= 1.0;
                    }
                    if self.slots[vi][si].ph[7] >= 1.0 {
                        self.slots[vi][si].ph[7] -= 1.0;
                    }
                    let ping = ((TWO_PI * self.slots[vi][si].ph[6]).sin()
                        + 0.6 * (TWO_PI * self.slots[vi][si].ph[7]).sin())
                        * (0.15 + 0.35 * tone)
                        * self.slots[vi][si].env2;
                    let src = m * (1.0 / 6.0) * 0.7 + self.noise() * 0.3;
                    self.slots[vi][si].a.run(src);
                    let band = self.slots[vi][si].a.band;
                    self.slots[vi][si].b.run(band);
                    x = self.slots[vi][si].b.high * 0.9 * self.slots[vi][si].env + ping * 0.5;
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                    self.slots[vi][si].env2 *= self.slots[vi][si].mul2;
                }
                VoiceId::Cow => {
                    let d0 = self.slots[vi][si].f[0] / sr;
                    let d1 = self.slots[vi][si].f[1] / sr;
                    self.slots[vi][si].ph[0] += d0;
                    self.slots[vi][si].ph[1] += d1;
                    if self.slots[vi][si].ph[0] >= 1.0 {
                        self.slots[vi][si].ph[0] -= 1.0;
                    }
                    if self.slots[vi][si].ph[1] >= 1.0 {
                        self.slots[vi][si].ph[1] -= 1.0;
                    }
                    let src = (square(self.slots[vi][si].ph[0], d0)
                        + square(self.slots[vi][si].ph[1], d1))
                        * 0.5;
                    self.slots[vi][si].a.run(src);
                    x = self.slots[vi][si].a.band
                        * (0.6 * self.slots[vi][si].env2 + 0.4 * self.slots[vi][si].env);
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                    self.slots[vi][si].env2 *= self.slots[vi][si].mul2;
                }
                VoiceId::TomL | VoiceId::TomM | VoiceId::TomH => {
                    let f = self.slots[vi][si].f[0] * (1.0 + 0.55 * (-ts / 0.045).exp());
                    self.slots[vi][si].ph[0] += f / sr;
                    if self.slots[vi][si].ph[0] >= 1.0 {
                        self.slots[vi][si].ph[0] -= 1.0;
                    }
                    let body = (TWO_PI * self.slots[vi][si].ph[0]).sin()
                        + 0.18 * tone * (3.0 * TWO_PI * self.slots[vi][si].ph[0]).sin();
                    let n = self.noise();
                    self.slots[vi][si].a.run(n);
                    x = body * self.slots[vi][si].env
                        + self.slots[vi][si].a.band * 0.5 * tone * (-ts / 0.012).exp();
                    self.slots[vi][si].env *= self.slots[vi][si].mul;
                }
                VoiceId::Tex => {
                    let d = (p.decay as f64).max(0.02);
                    let u = ts / d;
                    if u >= 1.0 {
                        self.slots[vi][si].env = 0.0;
                        out[j] = 0.0;
                        self.slots[vi][si].active = false;
                        for k in (j + 1)..count {
                            out[k] = 0.0;
                        }
                        return j + 1;
                    }
                    if self.slots[vi][si].t & 31 == 0 {
                        self.slots[vi][si].a.set(
                            (300.0 + 9000.0 * tone * (-2.2 * u).exp()) * self.slots[vi][si].f[0],
                            0.9,
                            sr,
                        );
                    }
                    let mut n = self.noise() * 0.6;
                    if self.noise() > 1.0 - (2.0 * (60.0 + 900.0 * (1.0 - tone))) / sr {
                        n += if self.noise() > 0.0 { 2.5 } else { -2.5 };
                    }
                    self.slots[vi][si].a.run(n);
                    let w = (PI * u).sin();
                    self.slots[vi][si].env = w * w;
                    x = self.slots[vi][si].a.low * self.slots[vi][si].env;
                }
            }

            if self.slots[vi][si].ramp < 1.0 {
                self.slots[vi][si].ramp =
                    (self.slots[vi][si].ramp + 1.0 / (0.0001 * sr) as f32).min(1.0);
                x *= self.slots[vi][si].ramp as f64;
            }
            let mut sample =
                drive(x as f32 * vel, p.drive) * voice.trim() * p.level;
            self.slots[vi][si].t += 1;
            if self.slots[vi][si].fade_step > 0.0 {
                self.slots[vi][si].fade -= self.slots[vi][si].fade_step;
                if self.slots[vi][si].fade <= 0.0 {
                    self.slots[vi][si].fade = 0.0;
                    self.slots[vi][si].active = false;
                }
            }
            sample *= self.slots[vi][si].fade;
            out[j] = sample;

            let finished = match voice {
                VoiceId::Tex => ts >= (p.decay as f64).max(0.02),
                VoiceId::Clap => {
                    ts > CLAP_BURSTS[CLAP_BURSTS.len() - 1] + 0.002
                        && self.slots[vi][si].env < FLOOR as f64
                }
                VoiceId::Snare | VoiceId::Ride | VoiceId::Cow => {
                    self.slots[vi][si].env < FLOOR as f64
                        && self.slots[vi][si].env2 < FLOOR as f64
                }
                _ => ts > 0.005 && self.slots[vi][si].env < FLOOR as f64,
            };
            if finished {
                self.slots[vi][si].active = false;
            }
            if !self.slots[vi][si].active {
                for k in (j + 1)..count {
                    out[k] = 0.0;
                }
                return j + 1;
            }
        }
        count
    }

    fn master(&mut self, left: &mut [f32], right: &mut [f32]) {
        let gain = OUTPUT_GAIN;
        let r = self.dc_r;
        for j in 0..left.len() {
            let x0 = left[j] as f64;
            let y0 = x0 - self.dc_x1[0] + r * self.dc_y1[0];
            self.dc_x1[0] = x0;
            self.dc_y1[0] = y0;
            left[j] = ceiling((y0 as f32) * gain);

            let x1 = right[j] as f64;
            let y1 = x1 - self.dc_x1[1] + r * self.dc_y1[1];
            self.dc_x1[1] = x1;
            self.dc_y1[1] = y1;
            right[j] = ceiling((y1 as f32) * gain);
        }
    }

    fn recount_active(&mut self) {
        let mut n = 0u32;
        for group in &self.slots {
            for s in group {
                if s.active {
                    n += 1;
                }
            }
        }
        self.active = n;
    }
}

impl Instrument for Tama {
    fn name(&self) -> &str {
        "tama"
    }

    fn note_on(&mut self, note: u8, velocity: u8) {
        if let Some(v) = gm_voice(note) {
            self.start(v, velocity as f32 / 127.0);
        }
    }

    fn note_off(&mut self, _note: u8) {
        // one-shots
    }

    fn process(&mut self, out: &mut [f32], channels: usize) {
        let ch = channels.max(1);
        let frames = out.len() / ch;
        out.fill(0.0);
        if self.tmp.len() < frames {
            self.tmp.resize(frames, 0.0);
        }
        let mut left = vec![0.0f32; frames];
        let mut right = vec![0.0f32; frames];
        let mut tmp = std::mem::take(&mut self.tmp);

        for vi in 0..13 {
            for si in 0..SLOTS {
                if !self.slots[vi][si].active {
                    continue;
                }
                tmp[..frames].fill(0.0);
                let done = self.render_slot(vi, si, &mut tmp[..frames]);
                let g_l = self.slots[vi][si].g_l;
                let g_r = self.slots[vi][si].g_r;
                for j in 0..done {
                    left[j] += tmp[j] * g_l;
                    right[j] += tmp[j] * g_r;
                }
            }
        }
        self.tmp = tmp;
        self.master(&mut left, &mut right);
        for f in 0..frames {
            if ch == 1 {
                out[f] = 0.5 * (left[f] + right[f]);
            } else {
                out[f * ch] = left[f];
                out[f * ch + 1] = right[f];
                for c in 2..ch {
                    out[f * ch + c] = 0.5 * (left[f] + right[f]);
                }
            }
        }
        self.frame += frames as u64;
        self.recount_active();
    }

    fn active_voices(&self) -> u32 {
        self.active
    }
}
