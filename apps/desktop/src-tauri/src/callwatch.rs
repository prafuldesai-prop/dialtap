//! Call detection: is a call going on on this laptop right now?
//!
//! Two signals, polled about once a second:
//!   1. Phone call over Bluetooth: some process (Phone Link, or the Windows audio service that
//!      carries the hands-free link) has an ACTIVE audio session on the phone's hands-free
//!      endpoint ("Hands-Free AG/HF Audio"). Those endpoints carry audio only during a call.
//!   2. Call app: a known call app (WhatsApp, Zoom, Teams, a browser, Phone Link) has an ACTIVE
//!      session on a microphone, i.e. it is using the mic.
//! Our own process is ignored, so DialTip recording the call does not keep the call "alive".
//!
//! Debounced: a call starts after 2 positive polls in a row and ends after 5 s without signal.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use serde::Serialize;
use windows::core::Interface;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::CLSCTX_ALL;

use crate::audio::now_ms;
use crate::audio::targets::{known_ancestor, process_table, Proc, KNOWN};
use crate::audio::wasapi::{self, enumerator};

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct CallSignal {
    /// A call is going on (debounced).
    pub active: bool,
    /// "phone" | "whatsapp" | "zoom" | "teams" | "browser" | "phone_link" | "app"
    pub source: Option<String>,
    /// Human label, e.g. "Phone call (Bluetooth)", "WhatsApp Desktop".
    pub label: Option<String>,
    /// Root PID of the call app (for per-app capture), when the signal came from an app.
    pub pid: Option<u32>,
    /// The phone's hands-free capture endpoint, when the signal came from a phone call.
    pub phone_capture_id: Option<String>,
    pub since_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
struct Raw {
    source: String,
    label: String,
    pid: Option<u32>,
    phone_capture_id: Option<String>,
}

fn is_session_active(ctl: &IAudioSessionControl) -> bool {
    unsafe { ctl.GetState() }.map(|s| s == AudioSessionStateActive).unwrap_or(false)
}

/// PIDs (other than ours) with an active session on this device.
fn active_session_pids(dev: &IMMDevice, me: u32) -> Vec<u32> {
    let mut out = Vec::new();
    unsafe {
        let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { return out };
        let Ok(sessions) = mgr.GetSessionEnumerator() else { return out };
        for j in 0..sessions.GetCount().unwrap_or(0) {
            let Ok(ctl) = sessions.GetSession(j) else { continue };
            if !is_session_active(&ctl) {
                continue;
            }
            let pid = ctl.cast::<IAudioSessionControl2>().ok().and_then(|c| c.GetProcessId().ok()).unwrap_or(0);
            if pid != me {
                out.push(pid);
            }
        }
    }
    out
}

fn app_kind(exe: &str) -> (&'static str, &'static str) {
    let e = exe.to_lowercase();
    if e.starts_with("whatsapp") {
        ("whatsapp", "WhatsApp Desktop")
    } else if e == "zoom.exe" {
        ("zoom", "Zoom")
    } else if e == "ms-teams.exe" {
        ("teams", "Microsoft Teams")
    } else if e == "chrome.exe" || e == "msedge.exe" {
        ("browser", "Browser call (Meet / web)")
    } else if e == "phoneexperiencehost.exe" {
        ("phone_link", "Phone call (Phone Link)")
    } else {
        ("app", "Call app")
    }
}

/// One poll, no debouncing.
fn poll(procs: &HashMap<u32, Proc>, me: u32) -> Result<Option<Raw>> {
    let en = enumerator()?;
    // 1. phone hands-free endpoints (enumerated + PnP-only ones)
    let mut hf: Vec<(String, IMMDevice, bool)> = Vec::new(); // (id, device, is_capture)
    unsafe {
        let devices = en.EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE)?;
        for i in 0..devices.GetCount()? {
            let Ok(dev) = devices.Item(i) else { continue };
            if !wasapi::is_handsfree_name(&wasapi::device_name(&dev)) {
                continue;
            }
            let Some(id) = wasapi::device_id(&dev) else { continue };
            let cap = id.starts_with("{0.0.1.");
            hf.push((id, dev, cap));
        }
    }
    for id in wasapi::pnp_audio_endpoint_ids() {
        if hf.iter().any(|(x, _, _)| x.eq_ignore_ascii_case(&id)) {
            continue;
        }
        let Ok(dev) = wasapi::device_by_id(&id) else { continue };
        if !wasapi::is_handsfree_name(&wasapi::device_name(&dev)) {
            continue;
        }
        let active = unsafe { dev.GetState() }.map(|s| s == DEVICE_STATE_ACTIVE).unwrap_or(false);
        if active {
            let cap = id.starts_with("{0.0.1.");
            hf.push((id, dev, cap));
        }
    }
    // A Bluetooth HEADSET used by a call app also shows up as "hands-free": if the session on
    // the hands-free endpoint belongs to a known call app (not Phone Link), let step 2 name it.
    let mut phone_hit = false;
    for (_, dev, _) in &hf {
        for pid in active_session_pids(dev, me) {
            let app = known_ancestor(procs, pid).and_then(|r| procs.get(&r)).map(|p| p.exe.to_lowercase());
            match app.as_deref() {
                Some(exe) if exe != "phoneexperiencehost.exe" => {}
                _ => phone_hit = true,
            }
        }
    }
    if phone_hit {
        let capture_id = hf.iter().find(|(_, _, cap)| *cap).map(|(id, _, _)| id.clone());
        return Ok(Some(Raw {
            source: "phone".into(),
            label: "Phone call (Bluetooth)".into(),
            pid: None,
            phone_capture_id: capture_id,
        }));
    }

    // 2. known call app using a microphone
    unsafe {
        let devices = en.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
        for i in 0..devices.GetCount()? {
            let Ok(dev) = devices.Item(i) else { continue };
            for pid in active_session_pids(&dev, me) {
                if pid == 0 {
                    continue;
                }
                let Some(root) = known_ancestor(procs, pid) else { continue };
                let Some(p) = procs.get(&root) else { continue };
                if !KNOWN.iter().any(|(n, _, _)| p.exe.eq_ignore_ascii_case(n)) {
                    continue;
                }
                let (source, label) = app_kind(&p.exe);
                return Ok(Some(Raw { source: source.into(), label: label.into(), pid: Some(root), phone_capture_id: None }));
            }
        }
    }
    Ok(None)
}

/// One-off check (used by the CLI `watch` command and on demand).
pub fn poll_once() -> Result<Option<(String, String, Option<u32>, Option<String>)>> {
    let procs = process_table()?;
    Ok(poll(&procs, std::process::id())?.map(|r| (r.source, r.label, r.pid, r.phone_capture_id)))
}

pub struct Watcher {
    pub state: Arc<Mutex<CallSignal>>,
    stop: Arc<AtomicBool>,
}

impl Watcher {
    /// Start polling on a background thread; `on_change` gets every debounced change.
    pub fn spawn(on_change: impl Fn(CallSignal) + Send + 'static) -> Self {
        let state = Arc::new(Mutex::new(CallSignal::default()));
        let stop = Arc::new(AtomicBool::new(false));
        let (st, sp) = (state.clone(), stop.clone());
        std::thread::Builder::new()
            .name("call-watch".into())
            .spawn(move || {
                if wasapi::com_init().is_err() {
                    return;
                }
                let me = std::process::id();
                let mut positives = 0u32;
                let mut last_seen: Option<Instant> = None;
                let mut procs = process_table().unwrap_or_default();
                let mut procs_at = Instant::now();
                while !sp.load(Ordering::Relaxed) {
                    if procs_at.elapsed() > Duration::from_secs(5) {
                        procs = process_table().unwrap_or_default();
                        procs_at = Instant::now();
                    }
                    let raw = poll(&procs, me).ok().flatten();
                    let current = st.lock().unwrap().clone();
                    let mut next = current.clone();
                    match raw {
                        Some(r) => {
                            positives += 1;
                            last_seen = Some(Instant::now());
                            if !current.active && positives >= 2 {
                                procs = process_table().unwrap_or_default();
                                next = CallSignal {
                                    active: true,
                                    source: Some(r.source),
                                    label: Some(r.label),
                                    pid: r.pid,
                                    phone_capture_id: r.phone_capture_id,
                                    since_ms: Some(now_ms()),
                                };
                            }
                        }
                        None => {
                            positives = 0;
                            let quiet = last_seen.map(|t| t.elapsed() > Duration::from_secs(5)).unwrap_or(true);
                            if current.active && quiet {
                                next = CallSignal::default();
                            }
                        }
                    }
                    if next != current {
                        *st.lock().unwrap() = next.clone();
                        on_change(next);
                    }
                    std::thread::sleep(Duration::from_millis(1000));
                }
            })
            .expect("spawn call watcher");
        Watcher { state, stop }
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}
