//! "Ready for calls": is this laptop set up so the phone's calls come to it through Phone Link?
//!
//! Only Microsoft's Phone Link may act as the phone's Bluetooth hands-free device (tested 2026-12-14,
//! see docs/results/phone-calls-and-jarvis.md), so DialTip checks what Phone Link needs and says
//! how to fix what is missing:
//!   1. Bluetooth is on
//!   2. a phone is paired for calls (Windows' phone-line device for it exists)
//!   3. that phone is connected (its hands-free service link is up)
//!   4. its call audio is ready (the phone's "Hands-Free HF/AG Audio" endpoints are present)
//!   5. Phone Link is running
//!   6. no Bluetooth earbuds/headset hold the laptop's call link, and the rep's mic is not Bluetooth

use serde::Serialize;

use crate::audio::{targets, wasapi};

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub id: &'static str,
    pub ok: bool,
    pub label: String,
    /// what to do when not ok
    pub fix: Option<String>,
    /// a button the UI can offer: "bluetooth_settings" | "open_phone_link"
    pub action: Option<&'static str>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Readiness {
    pub ready: bool,
    pub phone: Option<String>,
    pub checks: Vec<Check>,
}

/// Windows' phone-line transport interface for paired phones (Bluetooth hands-free, UUID 0x111f).
const PHONE_LINE_AQS: &str = "System.Devices.InterfaceClassGuid:=\"{BD41DF2D-ADDD-4FC9-A194-B9881D2A2EFA}\" AND System.Devices.DeviceInstanceId:~~\"{0000111f-0000-1000-8000-00805f9b34fb}\"";

struct PhoneLine {
    name: String,
    connected: bool,
}

fn phone_lines() -> Vec<PhoneLine> {
    use windows::Devices::Enumeration::DeviceInformation;
    let Ok(op) = DeviceInformation::FindAllAsyncAqsFilter(&windows::core::HSTRING::from(PHONE_LINE_AQS)) else { return vec![] };
    let Ok(list) = op.get() else { return vec![] };
    let mut out: Vec<PhoneLine> = Vec::new();
    for d in list {
        let name = d.Name().map(|s| s.to_string()).unwrap_or_default();
        let connected = d.IsEnabled().unwrap_or(false);
        match out.iter_mut().find(|p| p.name == name) {
            Some(p) => p.connected |= connected,
            None => out.push(PhoneLine { name, connected }),
        }
    }
    out.sort_by_key(|p| !p.connected);
    out
}

fn bluetooth_on() -> Option<bool> {
    use windows::Devices::Radios::{Radio, RadioKind, RadioState};
    let radios = Radio::GetRadiosAsync().ok()?.get().ok()?;
    let mut seen = false;
    for r in radios {
        if r.Kind().ok()? == RadioKind::Bluetooth {
            seen = true;
            if r.State().ok()? == RadioState::On {
                return Some(true);
            }
        }
    }
    if seen { Some(false) } else { None }
}

/// The phone's own call endpoints (laptop as hands-free unit): "... Hands-Free HF Audio" / "AG Audio".
fn is_phone_call_endpoint(name: &str) -> bool {
    let n = name.to_lowercase();
    n.contains("hf audio") || n.contains("ag audio")
}

pub fn check() -> Readiness {
    let _ = wasapi::com_init();
    let mut checks = Vec::new();

    let bt = bluetooth_on();
    checks.push(Check {
        id: "bluetooth",
        ok: bt != Some(false),
        label: "Bluetooth is on".into(),
        fix: Some("Turn Bluetooth on: Settings > Bluetooth & devices.".into()),
        action: Some("bluetooth_settings"),
    });

    let lines = phone_lines();
    let phone = lines.first().map(|p| p.name.clone());
    checks.push(Check {
        id: "paired",
        ok: !lines.is_empty(),
        label: match &phone { Some(n) => format!("{n} is paired for calls"), None => "A phone is paired for calls".into() },
        fix: Some("Open Phone Link, go to Calls and choose Set up, then pair your phone with this laptop.".into()),
        action: Some("open_phone_link"),
    });

    let connected = lines.iter().any(|p| p.connected);
    checks.push(Check {
        id: "connected",
        ok: connected,
        label: "Phone is connected over Bluetooth".into(),
        fix: Some("Turn Bluetooth on on your phone and keep it near the laptop. On the phone, open Bluetooth and tap this laptop's name.".into()),
        action: Some("bluetooth_settings"),
    });

    let endpoints = wasapi::list_endpoints().unwrap_or_default();
    let call_audio = endpoints.iter().any(|e| e.active && e.flow == "capture" && is_phone_call_endpoint(&e.name));
    checks.push(Check {
        id: "call_audio",
        ok: call_audio,
        label: "Phone calls can play on this laptop".into(),
        fix: Some("On your phone: Settings > Bluetooth > the gear next to this laptop > turn on Calls. Then open Phone Link and check Calls shows no error (if it does, click Try again).".into()),
        action: Some("open_phone_link"),
    });

    let phone_link = targets::exe_running("PhoneExperienceHost.exe");
    checks.push(Check {
        id: "phone_link",
        ok: phone_link,
        label: "Phone Link is running".into(),
        fix: Some("Open Phone Link and leave it running (it can stay minimised).".into()),
        action: Some("open_phone_link"),
    });

    // Bluetooth earbuds/headsets connected to the laptop: their hands-free endpoint is active.
    let mut earbuds: Vec<String> = endpoints
        .iter()
        .filter(|e| e.active && wasapi::is_handsfree_name(&e.name) && !is_phone_call_endpoint(&e.name))
        .map(|e| clean_name(&e.name))
        .collect();
    earbuds.sort();
    earbuds.dedup();
    checks.push(Check {
        id: "earbuds",
        ok: earbuds.is_empty(),
        label: if earbuds.is_empty() { "No Bluetooth earbuds on the laptop".into() } else { format!("Bluetooth earbuds connected: {}", earbuds.join(", ")) },
        fix: Some("Disconnect Bluetooth earbuds from this laptop (Settings > Bluetooth & devices) and use a wired or USB headset. Earbuds take the laptop's only call link, so the customer's voice is lost.".into()),
        action: Some("bluetooth_settings"),
    });

    let ready = checks.iter().all(|c| c.ok);
    Readiness { ready, phone, checks }
}

/// "Headset (Boult Audio Airbass Hands-Free)" -> "Boult Audio Airbass"
fn clean_name(name: &str) -> String {
    let inner = name.split_once('(').map(|(_, r)| r.trim_end_matches(')')).unwrap_or(name);
    inner.replace("Hands-Free", "").replace("Handsfree", "").trim().to_string()
}
