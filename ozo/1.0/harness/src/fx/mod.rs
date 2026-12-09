//! Insertable effects (trait-object style) for buses / returns / master.

mod gain;
mod passthrough;
mod wetdry;

pub use gain::Gain;
pub use passthrough::Passthrough;
pub use wetdry::WetDry;

/// Minimal insert effect interface. Process in-place on an interleaved stereo
/// (or mono-duplicated) buffer for one callback block.
pub trait Effect: Send {
    fn name(&self) -> &str;
    fn process(&mut self, samples: &mut [f32], channels: usize);
}
