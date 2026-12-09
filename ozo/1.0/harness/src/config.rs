//! CLI flags + optional TOML config for channel counts, buffer, rate, duration.

use anyhow::{Context, Result};
use clap::Parser;
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Parser)]
#[command(
    name = "ozo-harness",
    about = "Headless Ozo 1.0 audio/MIDI pipeline harness (labs only)"
)]
pub struct Cli {
    /// Optional TOML config file (CLI flags override file values).
    #[arg(short, long)]
    pub config: Option<PathBuf>,

    /// Run synthetic stress load.
    #[arg(long, default_value_t = false)]
    pub stress: bool,

    /// MIDI channels under stress (N).
    #[arg(long)]
    pub midi_channels: Option<u32>,

    /// Audio channels / voices per instrument under stress (M).
    #[arg(long)]
    pub audio_channels: Option<u32>,

    /// Instruments to compare against the new pipeline under stress (sine mode).
    #[arg(long)]
    pub instruments: Option<u32>,

    /// Include Tama (tumut drum/breaks MVP) as a source instrument.
    #[arg(long, default_value_t = false)]
    pub tama: bool,

    /// Concurrent wavetable (tabat) instances as source instruments.
    #[arg(long)]
    pub wavetable: Option<u32>,

    /// Sample rate (Hz).
    #[arg(long)]
    pub sample_rate: Option<u32>,

    /// Callback buffer size in frames.
    #[arg(long)]
    pub buffer_size: Option<u32>,

    /// Run duration in seconds.
    #[arg(long)]
    pub duration: Option<f64>,

    /// Prefer null/offline driver (no device open). Useful for CI / headless.
    #[arg(long, default_value_t = false)]
    pub offline: bool,

    /// MIDI events per second injected across all channels under stress.
    #[arg(long)]
    pub midi_rate: Option<u32>,

    /// Print graph summary and exit (no audio).
    #[arg(long, default_value_t = false)]
    pub dry_run: bool,

    /// Live terminal dashboard (CPU, latency, MIDI drops, voices). Alias: `--watch`.
    #[arg(long, alias = "watch", default_value_t = false)]
    pub dashboard: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct FileConfig {
    pub midi_channels: Option<u32>,
    pub audio_channels: Option<u32>,
    pub instruments: Option<u32>,
    pub sample_rate: Option<u32>,
    pub buffer_size: Option<u32>,
    pub duration: Option<f64>,
    pub offline: Option<bool>,
    pub midi_rate: Option<u32>,
    pub stress: Option<bool>,
    pub tama: Option<bool>,
    pub wavetable: Option<u32>,
    pub dashboard: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct Config {
    pub stress: bool,
    pub midi_channels: u32,
    pub audio_channels: u32,
    pub instruments: u32,
    pub sample_rate: u32,
    pub buffer_size: u32,
    pub duration_secs: f64,
    pub offline: bool,
    pub midi_rate: u32,
    pub dry_run: bool,
    pub tama: bool,
    pub wavetable: u32,
    pub dashboard: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            stress: false,
            midi_channels: 100,
            audio_channels: 100,
            instruments: 1,
            sample_rate: 48_000,
            buffer_size: 256,
            duration_secs: 5.0,
            offline: false,
            midi_rate: 1_000,
            dry_run: false,
            tama: false,
            wavetable: 0,
            dashboard: false,
        }
    }
}

impl Config {
    pub fn from_cli(cli: Cli) -> Result<Self> {
        let mut cfg = Config::default();

        if let Some(path) = &cli.config {
            let text = std::fs::read_to_string(path)
                .with_context(|| format!("reading config {}", path.display()))?;
            let file: FileConfig = toml::from_str(&text)
                .with_context(|| format!("parsing config {}", path.display()))?;
            if let Some(v) = file.midi_channels {
                cfg.midi_channels = v;
            }
            if let Some(v) = file.audio_channels {
                cfg.audio_channels = v;
            }
            if let Some(v) = file.instruments {
                cfg.instruments = v;
            }
            if let Some(v) = file.sample_rate {
                cfg.sample_rate = v;
            }
            if let Some(v) = file.buffer_size {
                cfg.buffer_size = v;
            }
            if let Some(v) = file.duration {
                cfg.duration_secs = v;
            }
            if let Some(v) = file.offline {
                cfg.offline = v;
            }
            if let Some(v) = file.midi_rate {
                cfg.midi_rate = v;
            }
            if let Some(v) = file.stress {
                cfg.stress = v;
            }
            if let Some(v) = file.tama {
                cfg.tama = v;
            }
            if let Some(v) = file.wavetable {
                cfg.wavetable = v;
            }
            if let Some(v) = file.dashboard {
                cfg.dashboard = v;
            }
        }

        if cli.stress {
            cfg.stress = true;
        }
        if let Some(v) = cli.midi_channels {
            cfg.midi_channels = v;
        }
        if let Some(v) = cli.audio_channels {
            cfg.audio_channels = v;
        }
        if let Some(v) = cli.instruments {
            cfg.instruments = v;
        }
        if let Some(v) = cli.sample_rate {
            cfg.sample_rate = v;
        }
        if let Some(v) = cli.buffer_size {
            cfg.buffer_size = v;
        }
        if let Some(v) = cli.duration {
            cfg.duration_secs = v;
        }
        if cli.offline {
            cfg.offline = true;
        }
        if let Some(v) = cli.midi_rate {
            cfg.midi_rate = v;
        }
        if cli.tama {
            cfg.tama = true;
        }
        if let Some(v) = cli.wavetable {
            cfg.wavetable = v;
        }
        cfg.dry_run = cli.dry_run;
        if cli.dashboard {
            cfg.dashboard = true;
        }

        Ok(cfg)
    }

    pub fn voice_count(&self) -> u32 {
        if self.tama || self.wavetable > 0 {
            u32::from(self.tama) + self.wavetable
        } else {
            self.instruments.saturating_mul(self.audio_channels).max(1)
        }
    }

    pub fn uses_product_instruments(&self) -> bool {
        self.tama || self.wavetable > 0
    }
}
