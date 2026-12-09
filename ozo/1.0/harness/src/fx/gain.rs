use super::Effect;

pub struct Gain {
    pub amount: f32,
}

impl Gain {
    pub fn new(amount: f32) -> Self {
        Self { amount }
    }
}

impl Effect for Gain {
    fn name(&self) -> &str {
        "gain"
    }

    fn process(&mut self, samples: &mut [f32], _channels: usize) {
        let g = self.amount;
        for s in samples.iter_mut() {
            *s *= g;
        }
    }
}
