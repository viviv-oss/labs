//! cpal (or offline tick) audio callback host.

use super::graph::Graph;
use anyhow::{anyhow, Context, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, StreamConfig};
use parking_lot::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

pub struct EngineHandle {
    pub running: Arc<AtomicBool>,
    _keep: Option<cpal::Stream>,
}

/// Open the default output device and drive `Graph::process_block` from cpal.
pub fn run_with_cpal(
    graph: Arc<Mutex<Graph>>,
    sample_rate: u32,
    buffer_size: u32,
    duration: Duration,
) -> Result<EngineHandle> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| anyhow!("no default output device"))?;
    let supported = device
        .default_output_config()
        .context("default_output_config")?;

    if supported.sample_format() != SampleFormat::F32 {
        return Err(anyhow!(
            "default device is {:?}; harness wants F32 (use --offline)",
            supported.sample_format()
        ));
    }

    let channels = supported.channels() as usize;
    {
        let mut g = graph.lock();
        g.set_channels(channels);
    }

    let mut config: StreamConfig = supported.config();
    // Best-effort request; some hosts ignore Fixed buffer / rate.
    config.sample_rate = cpal::SampleRate(sample_rate);
    config.buffer_size = cpal::BufferSize::Fixed(buffer_size);

    let running = {
        let g = graph.lock();
        g.running.clone()
    };
    running.store(true, Ordering::SeqCst);

    let g_cb = graph.clone();
    let stream = device.build_output_stream(
        &config,
        move |data: &mut [f32], _| {
            let mut g = g_cb.lock();
            g.process_block(data);
        },
        |e| eprintln!("cpal stream error: {e}"),
        None,
    );

    // If Fixed buffer/rate rejected, retry with device defaults.
    let stream = match stream {
        Ok(s) => s,
        Err(first) => {
            eprintln!("cpal: requested config failed ({first}); retrying device defaults");
            let fallback: StreamConfig = supported.config();
            {
                let mut g = graph.lock();
                g.set_channels(fallback.channels as usize);
            }
            device.build_output_stream(
                &fallback,
                {
                    let g_cb = graph.clone();
                    move |data: &mut [f32], _| {
                        let mut g = g_cb.lock();
                        g.process_block(data);
                    }
                },
                |e| eprintln!("cpal stream error: {e}"),
                None,
            )
            .with_context(|| format!("cpal build_output_stream (after {first})"))?
        }
    };

    stream.play().context("stream.play")?;

    let stop = running.clone();
    thread::spawn(move || {
        thread::sleep(duration);
        stop.store(false, Ordering::SeqCst);
    });

    let start = Instant::now();
    while running.load(Ordering::SeqCst) && start.elapsed() < duration + Duration::from_millis(50) {
        thread::sleep(Duration::from_millis(10));
    }
    running.store(false, Ordering::SeqCst);

    Ok(EngineHandle {
        running,
        _keep: Some(stream),
    })
}

/// Headless offline driver: ticks the graph on a wall-clock period matching
/// buffer_size / sample_rate. Used when `--offline` or no audio device.
pub fn run_offline(
    graph: Arc<Mutex<Graph>>,
    sample_rate: u32,
    buffer_size: u32,
    channels: usize,
    duration: Duration,
) -> Result<EngineHandle> {
    {
        let mut g = graph.lock();
        g.set_channels(channels.max(1));
    }

    let running = {
        let g = graph.lock();
        g.running.clone()
    };
    running.store(true, Ordering::SeqCst);

    let period = Duration::from_nanos(
        (buffer_size as u64).saturating_mul(1_000_000_000) / sample_rate.max(1) as u64,
    );
    let frames = buffer_size as usize;
    let mut buf = vec![0.0f32; frames * channels.max(1)];
    let start = Instant::now();

    while running.load(Ordering::SeqCst) && start.elapsed() < duration {
        let tick = Instant::now();
        {
            let mut g = graph.lock();
            g.process_block(&mut buf);
        }
        let slept = period.saturating_sub(tick.elapsed());
        if !slept.is_zero() {
            thread::sleep(slept);
        }
    }
    running.store(false, Ordering::SeqCst);

    Ok(EngineHandle {
        running,
        _keep: None,
    })
}
