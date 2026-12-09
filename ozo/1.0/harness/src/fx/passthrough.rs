use super::Effect;

/// No-op insert — useful as a wiring stub / baseline CPU cost.
pub struct Passthrough;

impl Effect for Passthrough {
    fn name(&self) -> &str {
        "passthrough"
    }

    fn process(&mut self, _samples: &mut [f32], _channels: usize) {
        // intentionally empty
    }
}
