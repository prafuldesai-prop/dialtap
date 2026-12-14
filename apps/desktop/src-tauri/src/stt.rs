//! Speech-to-text straight from this laptop to Deepgram: one live connection per stream
//! (A = rep mic, B = customer). The short-lived key comes from the DialTap portal; the master key
//! never reaches the laptop. Deepgram's times are turned into wall-clock ms here, so the UI can
//! line up both streams. The UI also gets the audio (100 ms batches) for the call recording.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::mpsc as tmpsc;
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, http::HeaderValue, Message};

use crate::capture::{CaptureEvent, EventSink, FRAME_SAMPLES};

const URL: &str = "wss://api.deepgram.com/v1/listen";
/// Frames kept while Deepgram is unreachable (per stream): 2 minutes.
const MAX_BUFFERED: usize = 50 * 120;
/// Audio batches sent to the UI: 5 frames = 100 ms.
const UI_BATCH_FRAMES: usize = 5;

pub type SharedToken = Arc<Mutex<Option<String>>>;

#[derive(Clone, Debug)]
pub struct SttParams {
    pub language: String,
    pub keyterms: Vec<String>,
}

/// One Deepgram hypothesis or status change, with wall-clock times.
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SttPiece {
    Result { text: String, is_final: bool, speech_final: bool, t0_ms: Option<u64>, t1_ms: Option<u64>, w0_ms: Option<u64>, w1_ms: Option<u64> },
    UtteranceEnd,
    Status { connected: bool, reconnects: u32, message: Option<String> },
    Error { message: String },
}

fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn listen_url(p: &SttParams) -> String {
    let mut q = vec![
        ("model".to_string(), "nova-3".to_string()),
        ("language".into(), if p.language.is_empty() { "multi".into() } else { p.language.clone() }),
        ("encoding".into(), "linear16".into()),
        ("sample_rate".into(), "16000".into()),
        ("channels".into(), "1".into()),
        ("interim_results".into(), "true".into()),
        ("punctuate".into(), "true".into()),
        ("smart_format".into(), "true".into()),
        ("endpointing".into(), "500".into()),
        ("utterance_end_ms".into(), "1000".into()),
    ];
    let mut seen = std::collections::HashSet::new();
    for t in &p.keyterms {
        let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
        let t: String = t.chars().take(60).collect();
        if !t.is_empty() && seen.len() < 50 && seen.insert(t.to_lowercase()) {
            q.push(("keyterm".into(), t));
        }
    }
    let qs: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect();
    format!("{URL}?{}", qs.join("&"))
}

/// Seconds of audio on this connection → wall-clock ms, via the capture time of each 20 ms frame sent.
fn wall(frame_ts: &[u64], t: f64) -> Option<u64> {
    if frame_ts.is_empty() || !t.is_finite() || t < 0.0 {
        return None;
    }
    let idx = ((t / 0.02) as usize).min(frame_ts.len() - 1);
    let within = ((t - idx as f64 * 0.02) * 1000.0).max(0.0) as u64;
    Some(frame_ts[idx] + within)
}

fn convert(v: &Value, frame_ts: &[u64]) -> Option<SttPiece> {
    match v["type"].as_str() {
        Some("Results") => {
            let alt = &v["channel"]["alternatives"][0];
            let text = alt["transcript"].as_str().unwrap_or("").trim().to_string();
            let start = v["start"].as_f64().unwrap_or(0.0);
            let dur = v["duration"].as_f64().unwrap_or(0.0);
            let words = alt["words"].as_array();
            let w0 = words.and_then(|w| w.first()).and_then(|w| w["start"].as_f64());
            let w1 = words.and_then(|w| w.last()).and_then(|w| w["end"].as_f64());
            Some(SttPiece::Result {
                text,
                is_final: v["is_final"].as_bool().unwrap_or(false),
                speech_final: v["speech_final"].as_bool().unwrap_or(false),
                t0_ms: wall(frame_ts, start),
                t1_ms: wall(frame_ts, start + dur),
                w0_ms: w0.and_then(|t| wall(frame_ts, t)),
                w1_ms: w1.and_then(|t| wall(frame_ts, t)),
            })
        }
        Some("UtteranceEnd") => Some(SttPiece::UtteranceEnd),
        Some("Error") => Some(SttPiece::Error { message: v.to_string() }),
        _ if v.get("err_code").is_some() => Some(SttPiece::Error { message: v.to_string() }),
        _ => None,
    }
}

/// (capture time ms, PCM16 little-endian bytes) for one 20 ms frame.
type Frame = (u64, Vec<u8>);

/// Reads tagged frames from the pipeline, feeds both Deepgram streams and the UI. Returns why it ended.
pub async fn run(
    params: SttParams,
    token: SharedToken,
    mut frames: tmpsc::UnboundedReceiver<Vec<u8>>,
    events: EventSink,
) -> String {
    let (tx_a, rx_a) = tmpsc::unbounded_channel::<Frame>();
    let (tx_b, rx_b) = tmpsc::unbounded_channel::<Frame>();
    let url = listen_url(&params);
    let dg_a = tokio::spawn(stream_task("A", url.clone(), token.clone(), rx_a, events.clone()));
    let dg_b = tokio::spawn(stream_task("B", url, token, rx_b, events.clone()));

    let mut batch: [(Option<u64>, Vec<u8>, usize); 2] = [(None, Vec::new(), 0), (None, Vec::new(), 0)];
    let b64 = base64::engine::general_purpose::STANDARD;
    while let Some(msg) = frames.recv().await {
        // [tag][ts u64][seq u32][pcm]
        if msg.len() < 13 + FRAME_SAMPLES * 2 {
            continue;
        }
        let tag = msg[0];
        let ts = u64::from_le_bytes(msg[1..9].try_into().unwrap());
        let pcm = msg[13..].to_vec();
        let i = if tag == b'A' { 0 } else { 1 };
        let b = &mut batch[i];
        if b.0.is_none() {
            b.0 = Some(ts);
        }
        b.1.extend_from_slice(&pcm);
        b.2 += 1;
        if b.2 >= UI_BATCH_FRAMES {
            events(CaptureEvent::Audio { stream: if i == 0 { "A" } else { "B" }.into(), ts_ms: b.0.unwrap_or(ts), pcm: b64.encode(&b.1) });
            *b = (None, Vec::new(), 0);
        }
        let _ = if i == 0 { tx_a.send((ts, pcm)) } else { tx_b.send((ts, pcm)) };
    }
    for (i, b) in batch.iter().enumerate() {
        if !b.1.is_empty() {
            events(CaptureEvent::Audio { stream: if i == 0 { "A" } else { "B" }.into(), ts_ms: b.0.unwrap_or(0), pcm: b64.encode(&b.1) });
        }
    }
    drop(tx_a);
    drop(tx_b);
    let _ = dg_a.await;
    let _ = dg_b.await;
    "capture stopped".into()
}

fn emit(events: &EventSink, stream: &str, piece: SttPiece) {
    events(CaptureEvent::Stt { stream: stream.into(), piece });
}

async fn stream_task(
    stream: &'static str,
    url: String,
    token: SharedToken,
    mut rx: tmpsc::UnboundedReceiver<Frame>,
    events: EventSink,
) {
    let mut out: VecDeque<Frame> = VecDeque::new();
    let mut input_done = false;
    let mut reconnects = 0u32;
    let mut ever = false;
    let mut backoff = Duration::from_millis(500);

    loop {
        let tok = token.lock().unwrap().clone();
        let Some(tok) = tok else {
            emit(&events, stream, SttPiece::Status { connected: false, reconnects, message: Some("transcription is off".into()) });
            // no key: keep draining so recording continues
            while rx.recv().await.is_some() {}
            return;
        };
        let mut req = match url.as_str().into_client_request() {
            Ok(r) => r,
            Err(e) => {
                emit(&events, stream, SttPiece::Error { message: format!("bad Deepgram URL: {e}") });
                while rx.recv().await.is_some() {}
                return;
            }
        };
        if let Ok(v) = HeaderValue::from_str(&format!("Bearer {tok}")) {
            req.headers_mut().insert("Authorization", v);
        }
        let conn = tokio::time::timeout(Duration::from_secs(8), tokio_tungstenite::connect_async(req)).await;
        let ws = match conn {
            Ok(Ok((ws, _))) => ws,
            other => {
                let err = match other {
                    Ok(Err(e)) => e.to_string(),
                    _ => "connect timeout".into(),
                };
                emit(&events, stream, SttPiece::Status { connected: false, reconnects, message: Some(err) });
                if input_done {
                    return;
                }
                let deadline = tokio::time::sleep(backoff);
                tokio::pin!(deadline);
                loop {
                    tokio::select! {
                        _ = &mut deadline => break,
                        f = rx.recv() => match f {
                            Some(f) => { if out.len() >= MAX_BUFFERED { out.pop_front(); } out.push_back(f); }
                            None => { input_done = true; break; }
                        },
                    }
                }
                backoff = (backoff * 2).min(Duration::from_secs(8));
                continue;
            }
        };
        backoff = Duration::from_millis(500);
        if ever {
            reconnects += 1;
        }
        ever = true;
        emit(&events, stream, SttPiece::Status { connected: true, reconnects, message: None });

        let (mut sink, mut src) = ws.split();
        let mut frame_ts: Vec<u64> = Vec::new();
        let mut last_send = Instant::now();
        let mut keepalive = tokio::time::interval(Duration::from_secs(4));
        let mut close_sent: Option<Instant> = None;
        let lost = loop {
            tokio::select! {
                f = rx.recv(), if !input_done => match f {
                    Some(f) => { if out.len() >= MAX_BUFFERED { out.pop_front(); } out.push_back(f); }
                    None => input_done = true,
                },
                m = src.next() => match m {
                    Some(Ok(Message::Text(t))) => {
                        if let Ok(v) = serde_json::from_str::<Value>(t.as_str()) {
                            if let Some(p) = convert(&v, &frame_ts) { emit(&events, stream, p); }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                        if close_sent.is_some() { return; }
                        break true;
                    }
                    _ => {}
                },
                _ = keepalive.tick() => {
                    if last_send.elapsed() > Duration::from_secs(4) && close_sent.is_none()
                        && sink.send(Message::text(json!({"type": "KeepAlive"}).to_string())).await.is_err() {
                        break true;
                    }
                    if let Some(t) = close_sent { if t.elapsed() > Duration::from_secs(6) { let _ = sink.close().await; return; } }
                },
            }
            if close_sent.is_none() {
                let mut failed = false;
                while let Some((ts, pcm)) = out.pop_front() {
                    if sink.feed(Message::binary(pcm.clone())).await.is_err() {
                        out.push_front((ts, pcm));
                        failed = true;
                        break;
                    }
                    frame_ts.push(ts);
                    last_send = Instant::now();
                }
                if failed || sink.flush().await.is_err() {
                    break true;
                }
                if input_done && out.is_empty() {
                    if sink.send(Message::text(json!({"type": "CloseStream"}).to_string())).await.is_err() {
                        return;
                    }
                    close_sent = Some(Instant::now());
                }
            }
        };
        if lost {
            emit(&events, stream, SttPiece::Status { connected: false, reconnects, message: Some("connection lost; reconnecting".into()) });
            if input_done && out.is_empty() {
                return;
            }
        }
    }
}
