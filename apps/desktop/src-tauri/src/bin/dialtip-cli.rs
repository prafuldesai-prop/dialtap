//! Headless capture for testing the Rust core without the UI.
//!
//!   dialtip-cli targets
//!   dialtip-cli watch [--seconds 120]      print what the call detector sees, once a second
//!   dialtip-cli capture [--pid N | --name Zoom.exe | --system] [--seconds 30]
//!                       [--api ws://127.0.0.1:8000/ws/ingest] [--out DIR] [--language multi] [--call-type 1]

#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use std::sync::Arc;
    use std::time::Duration;

    use dialtip_desktop_lib::audio::{targets, wasapi};
    use dialtip_desktop_lib::capture::{self, CaptureConfig, CaptureEvent};

    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    let has = |flag: &str| args.iter().any(|a| a == flag);

    wasapi::com_init()?;
    match args.first().map(String::as_str) {
        Some("targets") => {
            println!("default mic: {}", wasapi::default_mic_name().unwrap_or_else(|e| format!("ERROR {e:#}")));
            for t in targets::list_targets()? {
                println!(
                    "{:>7}  {:<28} call_type={:<4} session={} playing={}",
                    t.pid, t.exe, t.call_type.map(|c| c.to_string()).unwrap_or("-".into()), t.has_session, t.playing
                );
            }
        }
        Some("watch") => {
            let secs: u64 = get("--seconds").and_then(|s| s.parse().ok()).unwrap_or(120);
            println!("Watching for calls for {secs} s. Start or end a call now.");
            let mut last = String::new();
            for _ in 0..secs {
                let now = match dialtip_desktop_lib::callwatch::poll_once() {
                    Ok(Some((source, label, pid, phone))) => format!(
                        "CALL  source={source} label=\"{label}\" pid={} phone_endpoint={}",
                        pid.map(|p| p.to_string()).unwrap_or("-".into()),
                        phone.unwrap_or("-".into())
                    ),
                    Ok(None) => "no call".to_string(),
                    Err(e) => format!("ERROR {e:#}"),
                };
                if now != last {
                    println!("{}  {now}", chrono::Local::now().format("%H:%M:%S"));
                    last = now;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
        }
        Some("defaults") => {
            use windows::Win32::Media::Audio::*;
            let en = wasapi::enumerator()?;
            for (flow, fname) in [(eRender, "output"), (eCapture, "input")] {
                for (role, rname) in [(eConsole, "default"), (eCommunications, "communications")] {
                    let name = unsafe { en.GetDefaultAudioEndpoint(flow, role) }
                        .map(|d| wasapi::device_name(&d))
                        .unwrap_or_else(|e| format!("none ({e})"));
                    println!("{fname:<6} {rname:<15} {name}");
                }
            }
        }
        Some("sessions") => {
            // Who is making sound, and where? Samples peak meters of every active endpoint and
            // every audio session on it for N seconds, then prints the loudest seen.
            use windows::core::Interface;
            use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
            use windows::Win32::Media::Audio::*;
            use windows::Win32::System::Com::CLSCTX_ALL;
            let secs: u64 = get("--seconds").and_then(|s| s.parse().ok()).unwrap_or(5);
            let en = wasapi::enumerator()?;
            struct Row { what: String, meter: IAudioMeterInformation, peak: f32, state: String }
            let mut rows: Vec<Row> = Vec::new();
            for (flow, fname) in [(eRender, "OUT"), (eCapture, "IN ")] {
                let devs = unsafe { en.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)? };
                for i in 0..unsafe { devs.GetCount()? } {
                    let Ok(dev) = (unsafe { devs.Item(i) }) else { continue };
                    let dname = wasapi::device_name(&dev);
                    if let Ok(m) = unsafe { dev.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None) } {
                        rows.push(Row { what: format!("{fname} {dname}  [whole device]"), meter: m, peak: 0.0, state: String::new() });
                    }
                    let Ok(mgr) = (unsafe { dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) }) else { continue };
                    let Ok(list) = (unsafe { mgr.GetSessionEnumerator() }) else { continue };
                    for j in 0..unsafe { list.GetCount().unwrap_or(0) } {
                        let Ok(ctl) = (unsafe { list.GetSession(j) }) else { continue };
                        let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                        let pid = unsafe { ctl2.GetProcessId() }.unwrap_or(0);
                        let Some(exe) = (if pid == 0 { Some("system".to_string()) } else { targets::exe_name(pid) }) else { continue };
                        let state = match unsafe { ctl2.GetState() } {
                            Ok(s) if s == AudioSessionStateActive => "active",
                            Ok(s) if s == AudioSessionStateInactive => "inactive",
                            _ => "expired",
                        };
                        let Ok(m) = ctl.cast::<IAudioMeterInformation>() else { continue };
                        rows.push(Row { what: format!("{fname} {dname}  <- {exe} pid {pid}"), meter: m, peak: 0.0, state: state.into() });
                    }
                }
            }
            println!("sampling {} meters for {secs}s ...", rows.len());
            let end = std::time::Instant::now() + Duration::from_secs(secs);
            while std::time::Instant::now() < end {
                for r in rows.iter_mut() {
                    if let Ok(p) = unsafe { r.meter.GetPeakValue() } {
                        r.peak = r.peak.max(p);
                    }
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            for r in &rows {
                let db = if r.peak > 0.0 { format!("{:6.1} dB", 20.0 * r.peak.log10()) } else { "  silent ".into() };
                println!("{db}  {:<8} {}", r.state, r.what);
            }
        }
        Some("ready") => {
            let r = dialtip_desktop_lib::readiness::check();
            println!("{}", if r.ready { "READY for calls" } else { "NOT READY for calls" });
            for c in &r.checks {
                println!("  [{}] {}", if c.ok { "ok" } else { "!!" }, c.label);
                if !c.ok {
                    if let Some(f) = &c.fix { println!("       fix: {f}"); }
                }
            }
        }
        Some("endpoints") => {
            for e in wasapi::list_endpoints()? {
                println!("{:<7} {:<5} {:<8} {:<9} {}  [{}]", e.flow, if e.handsfree { "PHONE" } else { "" },
                    if e.active { "active" } else { "inactive" },
                    e.mix_rate.map(|r| r.to_string()).unwrap_or("-".into()), e.name, e.id);
            }
        }
        Some("capture") => {
            let list = targets::list_targets()?;
            let (pid, name, call_type) = if let Some(id) = get("--endpoint") {
                let _ = id;
                (None, Some("bluetooth phone".to_string()), get("--call-type").and_then(|s| s.parse().ok()).or(Some(5)))
            } else if has("--system") {
                (None, Some("system".to_string()), None)
            } else if let Some(p) = get("--pid") {
                let pid: u32 = p.parse()?;
                let t = list.iter().find(|t| t.pid == pid);
                let exe = t.map(|t| t.exe.clone()).or_else(|| targets::exe_name(pid)).unwrap_or(format!("pid {pid}"));
                (Some(pid), Some(exe), t.and_then(|t| t.call_type))
            } else {
                let want = get("--name").unwrap_or("Zoom.exe".into());
                let t = list.iter().find(|t| t.exe.eq_ignore_ascii_case(&want))
                    .ok_or_else(|| anyhow::anyhow!("{want} is not running (use `targets` to list)"))?;
                (Some(t.pid), Some(t.exe.clone()), t.call_type)
            };
            let seconds: u64 = get("--seconds").map(|s| s.parse()).transpose()?.unwrap_or(30);
            let cfg = CaptureConfig {
                api_url: get("--api").unwrap_or("ws://127.0.0.1:8000/ws/ingest".into()),
                target_pid: pid,
                target_name: name,
                call_type: get("--call-type").map(|s| s.parse()).transpose()?.or(call_type),
                out_dir: get("--out").map(Into::into).unwrap_or_else(|| std::env::temp_dir().join("dialtip")),
                language: get("--language"),
                audio_output: get("--output"),
                phone_capture_id: get("--endpoint"),
                bridge: has("--bridge"),
                phone_render_id: get("--phone-out"),
                mic_id: get("--mic"),
                headset_render_id: get("--headset-out"),
                auth_token: get("--token"),
                lead_id: None,
            };
            let events: capture::EventSink = Arc::new(|ev: CaptureEvent| match ev {
                CaptureEvent::Levels { .. } => {}
                other => println!("{}", serde_json::to_string(&other).unwrap()),
            });
            let handle = capture::start(cfg, events)?;
            println!("{}", serde_json::to_string_pretty(&handle.info)?);
            println!("** RECORDING FOR TEST — {seconds} s **");
            std::thread::sleep(Duration::from_secs(seconds));
            handle.stop();
        }
        _ => {
            eprintln!("usage: dialtip-cli targets | endpoints | ready | watch | capture [--endpoint ID [--bridge] [--phone-out ID]] [--pid N | --name EXE | --system] [--seconds N] [--api URL] [--out DIR]");
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows only");
}
