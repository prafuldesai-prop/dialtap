pub mod audio;
#[cfg(windows)]
pub mod callwatch;
#[cfg(windows)]
pub mod readiness;
#[cfg(windows)]
pub mod capture;
#[cfg(windows)]
pub mod stt;
#[cfg(windows)]
pub mod telemetry;

#[cfg(windows)]
mod app {
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};

    use serde::Serialize;
    use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType};

    use crate::audio::targets::{list_targets, AudioTarget};
    use crate::audio::wasapi;
    use crate::callwatch::{CallSignal, Watcher};
    use crate::capture::{self, CaptureConfig, CaptureEvent, CaptureHandle, CaptureInfo};

    #[derive(Default)]
    pub struct AppState {
        capture: Mutex<Option<CaptureHandle>>,
        watcher: Mutex<Option<Watcher>>,
        /// Short-lived Deepgram key for the current call (refreshed by the UI).
        stt_token: crate::stt::SharedToken,
    }

    /// Current call-detector state (the UI also gets every change as a `call_watch` event).
    #[tauri::command]
    fn call_watch_state(state: State<'_, Arc<AppState>>) -> CallSignal {
        state.watcher.lock().unwrap().as_ref().map(|w| w.state.lock().unwrap().clone()).unwrap_or_default()
    }

    /// Dial a number through the PC's tel: handler (Phone Link on Windows 11).
    #[tauri::command]
    fn open_tel(number: String) -> Result<(), String> {
        let clean: String = number.chars().filter(|c| c.is_ascii_digit() || *c == '+').collect();
        if clean.trim_start_matches('+').len() < 6 {
            return Err("not a phone number".into());
        }
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &format!("tel:{clean}")])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("could not open the dialer: {e}"))
    }

    /// Open a web page (the portal) in the default browser. Only http(s) addresses.
    #[tauri::command]
    fn open_url(url: String) -> Result<(), String> {
        let ok = url.starts_with("https://") || url.starts_with("http://localhost") || url.starts_with("http://127.0.0.1");
        if !ok || url.chars().any(|c| c.is_whitespace() || c == '"') {
            return Err("not a web address".into());
        }
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("could not open the browser: {e}"))
    }

    /// "Ready for calls": Bluetooth, phone paired + connected, call audio, Phone Link, no earbuds.
    #[tauri::command]
    async fn call_readiness() -> Result<crate::readiness::Readiness, String> {
        tauri::async_runtime::spawn_blocking(crate::readiness::check).await.map_err(|e| e.to_string())
    }

    /// Open Phone Link, or Windows' Bluetooth settings, for a readiness fix.
    #[tauri::command]
    fn open_fix(what: String) -> Result<(), String> {
        let target = match what.as_str() {
            "open_phone_link" => "shell:AppsFolder\\Microsoft.YourPhone_8wekyb3d8bbwe!App",
            "bluetooth_settings" => "ms-settings:bluetooth",
            _ => return Err("unknown fix".into()),
        };
        std::process::Command::new("explorer.exe").arg(target).spawn().map(|_| ()).map_err(|e| e.to_string())
    }

    /// This laptop's IPv4 addresses on the local network (to search for the DialTip server).
    /// Uses the route the OS would pick; no packet is sent.
    #[tauri::command]
    fn local_ips() -> Vec<String> {
        let mut out = Vec::new();
        for probe in ["8.8.8.8:80", "192.168.0.1:80", "10.0.0.1:80", "172.16.0.1:80"] {
            if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
                if sock.connect(probe).is_ok() {
                    if let Ok(addr) = sock.local_addr() {
                        let ip = addr.ip().to_string();
                        if !ip.starts_with("127.") && !ip.starts_with("0.") && !out.contains(&ip) {
                            out.push(ip);
                        }
                    }
                }
            }
        }
        out
    }

    /// Bring the window to the front (call detected, follow-up due).
    #[tauri::command]
    fn focus_window(app: AppHandle) {
        bring_to_front(&app);
    }

    fn bring_to_front(app: &AppHandle) {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
            let _ = w.request_user_attention(Some(UserAttentionType::Critical));
        }
    }

    #[derive(Serialize)]
    struct Defaults {
        mic: Option<String>,
        mic_error: Option<String>,
        out_dir: String,
    }

    fn default_out_dir(app: &AppHandle) -> PathBuf {
        app.path()
            .document_dir()
            .unwrap_or_else(|_| std::env::temp_dir())
            .join("Vani")
            .join("recordings")
    }

    #[tauri::command]
    fn defaults(app: AppHandle) -> Defaults {
        let mic = std::thread::spawn(|| {
            wasapi::com_init().and_then(|_| wasapi::default_mic_name()).map_err(|e| format!("{e:#}"))
        })
        .join()
        .unwrap_or_else(|_| Err("panic".into()));
        Defaults {
            mic: mic.as_ref().ok().cloned(),
            mic_error: mic.err(),
            out_dir: default_out_dir(&app).display().to_string(),
        }
    }

    #[tauri::command]
    async fn audio_targets() -> Result<Vec<AudioTarget>, String> {
        tauri::async_runtime::spawn_blocking(|| {
            wasapi::com_init().and_then(|_| list_targets()).map_err(|e| format!("{e:#}"))
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[derive(Serialize)]
    struct PhoneStatus {
        endpoints: Vec<wasapi::EndpointInfo>,
        phone_link_running: bool,
    }

    /// Audio endpoints (phone hands-free ones first) + whether Phone Link is running.
    #[tauri::command]
    async fn phone_status() -> Result<PhoneStatus, String> {
        tauri::async_runtime::spawn_blocking(|| {
            wasapi::com_init().and_then(|_| wasapi::list_endpoints()).map_err(|e| format!("{e:#}")).map(|endpoints| PhoneStatus {
                endpoints,
                phone_link_running: crate::audio::targets::exe_running("PhoneExperienceHost.exe"),
            })
        })
        .await
        .map_err(|e| e.to_string())?
    }

    #[tauri::command]
    async fn start_capture(app: AppHandle, state: State<'_, Arc<AppState>>, config: CaptureConfig, stt_token: Option<String>) -> Result<CaptureInfo, String> {
        if state.capture.lock().unwrap().is_some() {
            return Err("already capturing".into());
        }
        *state.stt_token.lock().unwrap() = stt_token;
        let token = state.stt_token.clone();
        let emitter = app.clone();
        let events: capture::EventSink = Arc::new(move |ev: CaptureEvent| {
            let _ = emitter.emit("capture", ev);
        });
        let handle = tauri::async_runtime::spawn_blocking(move || capture::start(config, token, events))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("{e:#}"))?;
        let info = handle.info.clone();
        *state.capture.lock().unwrap() = Some(handle);
        Ok(info)
    }

    /// A fresh Deepgram key during a long call (used if a stream has to reconnect).
    #[tauri::command]
    fn set_stt_token(state: State<'_, Arc<AppState>>, token: String) {
        *state.stt_token.lock().unwrap() = Some(token);
    }

    #[tauri::command]
    async fn stop_capture(state: State<'_, Arc<AppState>>) -> Result<(), String> {
        let handle = state.capture.lock().unwrap().take();
        if let Some(h) = handle {
            tauri::async_runtime::spawn_blocking(move || h.stop()).await.map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    // ---- updates from the DialTap portal ---------------------------------------------------
    // The UI passes the portal address and the signed-in user's token (the manifest is for
    // signed-in users only). Updates are signed; the public key is in tauri.conf.json.

    #[derive(Serialize)]
    struct UpdateInfo {
        current: String,
        version: String,
        notes: Option<String>,
    }

    fn updater_for(app: &AppHandle, server: &str, token: Option<&str>) -> Result<tauri_plugin_updater::Updater, String> {
        use tauri_plugin_updater::UpdaterExt;
        let base = server.trim_end_matches('/');
        let url = if base.contains("/api/desktop") {
            format!("{base}/updates/latest.json?current={}", app.package_info().version)
        } else {
            format!("{base}/updates/latest.json")
        };
        let url = tauri::Url::parse(&url).map_err(|e| format!("bad server address: {e}"))?;
        let mut b = app.updater_builder()
            .endpoints(vec![url])
            .map_err(|e| e.to_string())?;
        if let Some(t) = token {
            b = b.header("Authorization", format!("Bearer {t}")).map_err(|e| e.to_string())?;
        }
        b
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())
    }

    #[tauri::command]
    fn app_version(app: AppHandle) -> String {
        app.package_info().version.to_string()
    }

    /// Is a newer version published on the office server?
    #[tauri::command]
    async fn update_check(app: AppHandle, server: String, token: Option<String>) -> Result<Option<UpdateInfo>, String> {
        let update = updater_for(&app, &server, token.as_deref())?.check().await.map_err(|e| e.to_string())?;
        Ok(update.map(|u| UpdateInfo { current: u.current_version.clone(), version: u.version.clone(), notes: u.body.clone() }))
    }

    /// Download, verify and install the update, then restart. Refused during a capture.
    #[tauri::command]
    async fn update_install(app: AppHandle, state: State<'_, Arc<AppState>>, server: String, token: Option<String>) -> Result<(), String> {
        if state.capture.lock().unwrap().is_some() {
            return Err("a call is being captured; update after the call".into());
        }
        let Some(update) = updater_for(&app, &server, token.as_deref())?.check().await.map_err(|e| e.to_string())? else {
            return Err("no update available".into());
        };
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
        app.restart();
    }

    pub fn run() {
        tauri::Builder::default()
            .plugin(tauri_plugin_notification::init())
            .plugin(tauri_plugin_updater::Builder::new().build())
            .manage(Arc::new(AppState::default()))
            .setup(|app| {
                let handle = app.handle().clone();
                let watcher = Watcher::spawn(move |sig: CallSignal| {
                    if sig.active {
                        bring_to_front(&handle);
                    }
                    let _ = handle.emit("call_watch", sig);
                });
                let state = app.state::<Arc<AppState>>();
                *state.watcher.lock().unwrap() = Some(watcher);

                // Support: `DialTip.exe --update-from http://192.168.0.15:8000` updates without
                // signing in (an app stuck on an old version). Result in %TEMP%\dialtip-update.log.
                let args: Vec<String> = std::env::args().collect();
                if let Some(server) = args.iter().position(|a| a == "--update-from").and_then(|i| args.get(i + 1)).cloned() {
                    let handle = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        let log = std::env::temp_dir().join("dialtip-update.log");
                        let note = |m: String| { let _ = std::fs::write(&log, m); };
                        let current = handle.package_info().version.to_string();
                        match updater_for(&handle, &server, None) {
                            Err(e) => note(format!("{current}: {e}")),
                            Ok(u) => match u.check().await {
                                Err(e) => note(format!("{current}: check failed: {e}")),
                                Ok(None) => note(format!("{current}: up to date")),
                                Ok(Some(up)) => {
                                    note(format!("{current}: installing {}", up.version));
                                    match up.download_and_install(|_, _| {}, || {}).await {
                                        Ok(()) => handle.restart(),
                                        Err(e) => note(format!("{current}: install of {} failed: {e}", up.version)),
                                    }
                                }
                            },
                        }
                    });
                }
                Ok(())
            })
            .invoke_handler(tauri::generate_handler![
                defaults, audio_targets, phone_status, start_capture, stop_capture, set_stt_token,
                call_watch_state, open_tel, open_url, focus_window, local_ips,
                app_version, update_check, update_install, call_readiness, open_fix
            ])
            .run(tauri::generate_context!())
            .expect("error while running tauri application");
    }
}

#[cfg(windows)]
pub use app::run;

#[cfg(not(windows))]
pub fn run() {
    eprintln!("Dialtip capture is Windows-only for now (WASAPI).");
}
