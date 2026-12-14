//! Capture session: two WASAPI sources → 20 ms framing → WAV backup files + Deepgram + the UI.
//!
//! Threads:
//!   source A (mic)   ─┐
//!                     ├─ std mpsc ─→ pipeline (frame, WAV, levels) ─→ tokio mpsc ─→ stt (own runtime)
//!   source B (app)   ─┘
//! Stop: set the flag → sources exit → pipeline drains → Deepgram flushes its last lines → done.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc as tmpsc;

use crate::audio::targets;
use crate::stt::{self, SharedToken, SttParams, SttPiece};
use crate::audio::wasapi::{self, Chunk, SourceKind};

/// Digital silence (16 kHz samples) from per-app capture before we check whether the app is
/// actually playing elsewhere: 3 s.
const SILENCE_CHECK_SAMPLES: usize = 48_000;

pub const FRAME_SAMPLES: usize = 320; // 20 ms @ 16 kHz

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CaptureConfig {
    /// Process to capture as the customer. None = whole-system loopback.
    pub target_pid: Option<u32>,
    pub target_name: Option<String>,
    pub call_type: Option<u32>,
    /// Base folder; a timestamped sub-folder is created per run.
    pub out_dir: PathBuf,
    /// Deepgram language ("multi" = English + Hindi and more).
    pub language: Option<String>,
    /// Names Deepgram should prefer: the lead, the company, the rep, the project.
    #[serde(default)]
    pub keyterms: Vec<String>,
    /// "headset" | "speakers"
    pub audio_output: Option<String>,
    /// Phone call over Bluetooth: the phone's "Hands-Free AG Audio" capture endpoint ID.
    /// When set, it is the customer source (overrides target_pid).
    #[serde(default)]
    pub phone_capture_id: Option<String>,
    /// Route 1 bridge: the laptop carries the call audio itself
    /// (mic → phone's hands-free output, phone audio → rep's headset).
    /// Off = Phone Link (or Windows) already plays the call; we only tap it.
    #[serde(default)]
    pub bridge: bool,
    #[serde(default)]
    pub phone_render_id: Option<String>,
    /// Rep mic by endpoint ID (default: the default communications mic). Needed when the default
    /// communications mic is a Bluetooth headset that cannot open alongside the phone's call link.
    #[serde(default)]
    pub mic_id: Option<String>,
    /// Where the rep hears the customer in Route 1 (default: default communications output).
    #[serde(default)]
    pub headset_render_id: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CaptureEvent {
    Levels { rep_db: f32, customer_db: f32 },
    /// 100 ms of one stream's audio (16 kHz mono PCM16, base64) for the call recording.
    Audio { stream: String, ts_ms: u64, pcm: String },
    /// A Deepgram result or status for one stream.
    Stt { stream: String, piece: SttPiece },
    Log { level: String, message: String },
    Stopped { reason: String },
}

pub type EventSink = Arc<dyn Fn(CaptureEvent) + Send + Sync>;

fn log(events: &EventSink, level: &str, message: impl Into<String>) {
    events(CaptureEvent::Log { level: level.into(), message: message.into() });
}

#[derive(Serialize, Clone, Debug)]
pub struct CaptureInfo {
    pub mic: String,
    pub customer_source: String,
    /// process_loopback | system_loopback
    pub capture_mode: String,
    pub fallback_reason: Option<String>,
    pub wav_rep: String,
    pub wav_customer: String,
    pub codec: Option<String>,
    pub bridge: Option<String>,
    pub phone_link_running: bool,
}

pub struct CaptureHandle {
    stop: Arc<AtomicBool>,
    threads: Vec<JoinHandle<()>>,
    pub info: CaptureInfo,
}

impl CaptureHandle {
    /// Stop capturing and wait (up to ~10 s) for Deepgram to send its last lines.
    pub fn stop(self) {
        self.stop.store(true, Ordering::Relaxed);
        for t in self.threads {
            let _ = t.join();
        }
    }
}

type Tagged = (u8, Chunk);

/// Open a source on its own thread and keep running it there. Returns its description once open.
fn spawn_source(
    tag: u8,
    kinds: Vec<SourceKind>,
    tx: mpsc::Sender<Tagged>,
    tap: Option<wasapi::AudioQueue>,
    stop: Arc<AtomicBool>,
    events: EventSink,
) -> (JoinHandle<()>, mpsc::Receiver<Result<(String, SourceKind, Option<String>), String>>) {
    let (ready_tx, ready_rx) = mpsc::channel();
    let handle = std::thread::Builder::new()
        .name(format!("capture-{}", tag as char))
        .spawn(move || {
            if let Err(e) = wasapi::com_init() {
                let _ = ready_tx.send(Err(format!("{e:#}")));
                return;
            }
            let mut fallback_reason = None;
            let mut opened = None;
            for kind in &kinds {
                match wasapi::open(kind) {
                    Ok(src) => {
                        opened = Some((src, kind.clone()));
                        break;
                    }
                    Err(e) => fallback_reason = Some(format!("{e:#}")),
                }
            }
            let Some((src, kind)) = opened else {
                let _ = ready_tx.send(Err(fallback_reason.unwrap_or_else(|| "no source".into())));
                return;
            };
            let used_fallback = std::mem::discriminant(&kinds[0]) != std::mem::discriminant(&kind);
            let _ = ready_tx.send(Ok((src.description.clone(), kind.clone(), if used_fallback { fallback_reason } else { None })));

            // Watchdog for per-app capture: some apps (WhatsApp Desktop, seen 2026-12-02) play loudly
            // per the Windows session meter while process loopback delivers pure digital silence.
            // Then switch to loopback of the device the app is playing on.
            let watch_pid = match kind { SourceKind::ProcessLoopback { pid } => Some(pid), _ => None };
            let seg_stop = AtomicBool::new(false);
            let mut switch_to: Option<(String, String)> = None;
            let (mut silent_samples, mut next_check) = (0usize, SILENCE_CHECK_SAMPLES);
            let result = src.run(&seg_stop, |chunk| {
                if stop.load(Ordering::Relaxed) {
                    seg_stop.store(true, Ordering::Relaxed);
                }
                if let Some(pid) = watch_pid {
                    if chunk.samples.iter().all(|s| s.unsigned_abs() <= 2) {
                        silent_samples += chunk.samples.len();
                    } else {
                        silent_samples = 0;
                        next_check = SILENCE_CHECK_SAMPLES;
                    }
                    if silent_samples >= next_check && switch_to.is_none() {
                        next_check += 16_000; // re-check once per second of silence
                        if let Some((id, name, peak)) = targets::playing_device(pid) {
                            if peak > 0.01 {
                                switch_to = Some((id, name));
                                seg_stop.store(true, Ordering::Relaxed);
                            }
                        }
                    }
                }
                if let Some(q) = &tap {
                    wasapi::queue_push(q, &chunk.samples);
                }
                let _ = tx.send((tag, chunk));
            });
            if let Err(e) = result {
                log(&events, "error", format!("stream {} stopped: {e:#}", tag as char));
            }
            let Some((id, name)) = switch_to else { return };
            if stop.load(Ordering::Relaxed) {
                return;
            }
            log(&events, "warn", format!(
                "per-app capture is silent while the app is playing; SWITCHED customer stream to loopback of \
                 '{name}' (other sounds on that device are mixed in)"
            ));
            match wasapi::open(&SourceKind::Endpoint { id }) {
                Ok(src) => {
                    let result = src.run(&stop, |chunk| {
                        if let Some(q) = &tap {
                            wasapi::queue_push(q, &chunk.samples);
                        }
                        let _ = tx.send((tag, chunk));
                    });
                    if let Err(e) = result {
                        log(&events, "error", format!("stream {} stopped: {e:#}", tag as char));
                    }
                }
                Err(e) => log(&events, "error", format!("device loopback failed: {e:#}")),
            }
        })
        .expect("spawn capture thread");
    (handle, ready_rx)
}

pub fn start(cfg: CaptureConfig, token: SharedToken, events: EventSink) -> Result<CaptureHandle> {
    // This thread queries endpoints (codec) below; it may be a fresh worker thread without COM.
    let _ = wasapi::com_init();
    let run_dir = cfg.out_dir.join(chrono::Local::now().format("%Y%m%d-%H%M%S").to_string());
    std::fs::create_dir_all(&run_dir).with_context(|| format!("create {}", run_dir.display()))?;
    let wav_rep = run_dir.join("rep.wav");
    let wav_customer = run_dir.join("customer.wav");

    let stop = Arc::new(AtomicBool::new(false));
    let (chunk_tx, chunk_rx) = mpsc::channel::<Tagged>();

    let customer_kinds = match (&cfg.phone_capture_id, cfg.target_pid) {
        (Some(id), _) => vec![SourceKind::Endpoint { id: id.clone() }],
        (None, Some(pid)) => vec![SourceKind::ProcessLoopback { pid }, SourceKind::SystemLoopback],
        (None, None) => vec![SourceKind::SystemLoopback],
    };
    let bridging = cfg.bridge && cfg.phone_capture_id.is_some();
    let (to_phone, to_headset): (Option<wasapi::AudioQueue>, Option<wasapi::AudioQueue>) = if bridging {
        (Some(Default::default()), Some(Default::default()))
    } else {
        (None, None)
    };
    let mic_kind = match &cfg.mic_id {
        Some(id) => SourceKind::Endpoint { id: id.clone() },
        None => SourceKind::Mic,
    };
    let (th_a, ready_a) = spawn_source(b'A', vec![mic_kind], chunk_tx.clone(), to_phone.clone(), stop.clone(), events.clone());
    let (th_b, ready_b) = spawn_source(b'B', customer_kinds, chunk_tx, to_headset.clone(), stop.clone(), events.clone());

    let wait = |rx: mpsc::Receiver<_>| rx.recv_timeout(Duration::from_secs(10)).unwrap_or_else(|_| Err("timed out opening audio source".to_string()));
    let (ra, rb) = (wait(ready_a), wait(ready_b));
    let (mic, cust) = match (ra, rb) {
        (Ok(a), Ok(b)) => (a, b),
        (a, b) => {
            stop.store(true, Ordering::Relaxed);
            let _ = th_a.join();
            let _ = th_b.join();
            let mut msgs = vec![];
            if let Err(e) = a { msgs.push(format!("mic: {e}")); }
            if let Err(e) = b { msgs.push(format!("customer audio: {e}")); }
            return Err(anyhow!(msgs.join("; ")));
        }
    };
    let capture_mode = match cust.1 {
        SourceKind::ProcessLoopback { .. } => "process_loopback",
        SourceKind::Endpoint { .. } => "bluetooth_handsfree",
        _ => "system_loopback",
    };
    let codec = cfg.phone_capture_id.as_deref().and_then(|id| wasapi::codec_label(wasapi::endpoint_rate(id)));
    let phone_link_running = crate::audio::targets::exe_running("PhoneExperienceHost.exe");

    // ---- Route 1 bridge players ----------------------------------------------------
    let mut threads = vec![th_a, th_b];
    let mut bridge_desc = None;
    if let (Some(q_phone), Some(q_headset)) = (to_phone, to_headset) {
        let mut descs = Vec::new();
        for (label, endpoint, queue) in [
            ("rep mic → phone", cfg.phone_render_id.clone(), q_phone),
            ("phone → rep headset", cfg.headset_render_id.clone(), q_headset),
        ] {
            let (ready_tx, ready_rx) = mpsc::channel::<Result<String, String>>();
            let stop = stop.clone();
            let ev = events.clone();
            let t = std::thread::Builder::new().name(format!("player {label}")).spawn(move || {
                let player = wasapi::com_init().and_then(|_| wasapi::Player::open(endpoint.as_deref()));
                match player {
                    Ok(p) => {
                        let _ = ready_tx.send(Ok(p.description.clone()));
                        if let Err(e) = p.run(&stop, &queue) {
                            log(&ev, "error", format!("{label}: {e:#}"));
                        }
                    }
                    Err(e) => { let _ = ready_tx.send(Err(format!("{e:#}"))); }
                }
            })?;
            threads.push(t);
            match ready_rx.recv_timeout(Duration::from_secs(10)) {
                Ok(Ok(dev)) => { log(&events, "info", format!("bridge {label}: {dev}")); descs.push(format!("{label}: {dev}")); }
                Ok(Err(e)) => log(&events, "error", format!("bridge {label} failed: {e}")),
                Err(_) => log(&events, "error", format!("bridge {label} timed out")),
            }
        }
        bridge_desc = Some(descs.join("; "));
    }
    if let Some(reason) = &cust.2 {
        log(&events, "warn", format!("process loopback failed, FELL BACK to whole-system loopback: {reason}"));
    }
    log(&events, "info", format!("rep ← {}", mic.0));
    log(&events, "info", format!("customer ← {}", cust.0));

    let info = CaptureInfo {
        mic: mic.0.trim_start_matches("mic: ").to_string(),
        customer_source: cust.0.clone(),
        capture_mode: capture_mode.into(),
        fallback_reason: cust.2.clone(),
        wav_rep: wav_rep.display().to_string(),
        wav_customer: wav_customer.display().to_string(),
        codec: codec.clone(),
        bridge: bridge_desc,
        phone_link_running,
    };
    let (frame_tx, frame_rx) = tmpsc::unbounded_channel::<Vec<u8>>();

    // ---- pipeline thread ---------------------------------------------------------
    let ev = events.clone();
    let (wr, wc) = (wav_rep.clone(), wav_customer.clone());
    let pipeline = std::thread::Builder::new().name("pipeline".into()).spawn(move || {
        if let Err(e) = run_pipeline(chunk_rx, frame_tx, wr, wc, &ev) {
            log(&ev, "error", format!("pipeline: {e:#}"));
        }
    })?;

    // ---- speech-to-text thread -----------------------------------------------------
    let ev = events.clone();
    let params = SttParams { language: cfg.language.clone().unwrap_or_default(), keyterms: cfg.keyterms.clone() };
    let ws = std::thread::Builder::new().name("stt".into()).spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("tokio runtime");
        let reason = rt.block_on(stt::run(params, token, frame_rx, ev.clone()));
        ev(CaptureEvent::Stopped { reason });
    })?;

    threads.push(pipeline);
    threads.push(ws);
    Ok(CaptureHandle { stop, threads, info })
}

// ---- framing + WAV + levels ------------------------------------------------------------

struct Framer {
    tag: u8,
    pending: Vec<i16>,
    pending_ts: u64,
    seq: u32,
    peak: f32,
}

impl Framer {
    fn new(tag: u8) -> Self {
        Self { tag, pending: Vec::new(), pending_ts: 0, seq: 0, peak: 0.0 }
    }

    fn push(&mut self, chunk: Chunk, mut out: impl FnMut(Vec<u8>, &[i16])) {
        // re-anchor to the chunk's wall-clock time if our running estimate drifted > 40 ms
        let expected = self.pending_ts + (self.pending.len() as u64) / 16;
        if self.pending.is_empty() || expected.abs_diff(chunk.ts_ms) > 40 {
            self.pending_ts = chunk.ts_ms.saturating_sub(self.pending.len() as u64 / 16);
        }
        self.pending.extend_from_slice(&chunk.samples);
        while self.pending.len() >= FRAME_SAMPLES {
            let frame: Vec<i16> = self.pending.drain(..FRAME_SAMPLES).collect();
            let mut msg = Vec::with_capacity(13 + FRAME_SAMPLES * 2);
            msg.push(self.tag);
            msg.extend_from_slice(&self.pending_ts.to_le_bytes());
            msg.extend_from_slice(&self.seq.to_le_bytes());
            for s in &frame {
                msg.extend_from_slice(&s.to_le_bytes());
                self.peak = self.peak.max((*s as f32).abs());
            }
            self.seq = self.seq.wrapping_add(1);
            self.pending_ts += 20;
            out(msg, &frame);
        }
    }

    fn take_peak_db(&mut self) -> f32 {
        let p = self.peak;
        self.peak = 0.0;
        if p <= 0.0 { -120.0 } else { 20.0 * (p / 32768.0).log10() }
    }
}

fn run_pipeline(
    rx: mpsc::Receiver<Tagged>,
    tx: tmpsc::UnboundedSender<Vec<u8>>,
    wav_rep: PathBuf,
    wav_customer: PathBuf,
    events: &EventSink,
) -> Result<()> {
    let spec = hound::WavSpec { channels: 1, sample_rate: 16_000, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    let mut w_rep = hound::WavWriter::create(&wav_rep, spec)?;
    let mut w_cust = hound::WavWriter::create(&wav_customer, spec)?;
    let mut fa = Framer::new(b'A');
    let mut fb = Framer::new(b'B');
    let mut last_levels = Instant::now();

    loop {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok((tag, chunk)) => {
                let (framer, writer) = if tag == b'A' { (&mut fa, &mut w_rep) } else { (&mut fb, &mut w_cust) };
                let mut werr = None;
                framer.push(chunk, |msg, pcm| {
                    for s in pcm {
                        if let Err(e) = writer.write_sample(*s) {
                            werr = Some(e);
                        }
                    }
                    let _ = tx.send(msg); // ws thread gone = we're stopping
                });
                if let Some(e) = werr {
                    return Err(e.into());
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        if last_levels.elapsed() >= Duration::from_millis(100) {
            last_levels = Instant::now();
            events(CaptureEvent::Levels { rep_db: fa.take_peak_db(), customer_db: fb.take_peak_db() });
        }
    }
    w_rep.finalize()?;
    w_cust.finalize()?;
    log(events, "info", format!("saved {} and {}", wav_rep.display(), wav_customer.display()));
    Ok(())
}
