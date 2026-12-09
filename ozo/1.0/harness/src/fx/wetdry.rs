use super::Effect;

/// Tiny one-pole lowpass as a stand-in "wet" path, blended with dry.
pub struct WetDry {
    pub wet: f32,
    state: Vec<f32>,
    coeff: f32,
}

impl WetDry {
    pub fn new(wet: f32) -> Self {
        Self {
            wet: wet.clamp(0.0, 1.0),
            state: Vec::new(),
            coeff: 0.15,
        }
    }
}

impl Effect for WetDry {
    fn name(&self) -> &str {
        "wetdry"
    }

    fn process(&mut self, samples: &mut [f32], channels: usize) {
        let ch = channels.max(1);
        if self.state.len() != ch {
            self.state = vec![0.0; ch];
        }
        let wet = self.wet;
        let dry = 1.0 - wet;
        let c = self.coeff;
        for (i, s) in samples.iter_mut().enumerate() {
            let ch_i = i % ch;
            let x = *s;
            let y = self.state[ch_i] + c * (x - self.state[ch_i]);
            self.state[ch_i] = y;
            *s = dry * x + wet * y;
        }
    }
}
