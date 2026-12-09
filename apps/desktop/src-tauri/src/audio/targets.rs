//! Find capture targets: processes that currently own an audio session, plus any
//! running process from the known call-app list (Zoom may not open a session until a call starts).

use std::collections::{BTreeMap, HashMap};

use anyhow::Result;
use serde::Serialize;
use windows::core::Interface;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::CLSCTX_ALL;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};

use super::wasapi::enumerator;

/// Known call apps → test-matrix row. Names to be verified on real machines (CLAUDE.md).
pub const KNOWN: &[(&str, u32, &str)] = &[
    ("zoom.exe", 1, "Zoom"),
    ("ms-teams.exe", 2, "Microsoft Teams"),
    ("chrome.exe", 3, "Chrome (Meet)"),
    ("msedge.exe", 3, "Edge (Meet)"),
    ("whatsapp.exe", 4, "WhatsApp Desktop"),
    ("whatsapp.root.exe", 4, "WhatsApp Desktop"),
    ("phoneexperiencehost.exe", 5, "Phone Link"),
];

#[derive(Serialize, Clone, Debug)]
pub struct AudioTarget {
    /// Root PID of the app's process tree (what we hand to process loopback).
    pub pid: u32,
    pub exe: String,
    pub label: String,
    /// Some(row) if this is a known call app.
    pub call_type: Option<u32>,
    /// Has at least one audio session (any state) on an active render device.
    pub has_session: bool,
    /// At least one of its sessions is currently playing.
    pub playing: bool,
}

#[derive(Clone)]
pub(crate) struct Proc {
    pub(crate) exe: String,
    pub(crate) parent: u32,
}

pub(crate) fn process_table() -> Result<HashMap<u32, Proc>> {
    let mut map = HashMap::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..len]);
                map.insert(entry.th32ProcessID, Proc { exe, parent: entry.th32ParentProcessID });
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    Ok(map)
}

/// Climb to the top-most ancestor with the same exe name (browser main process, etc.).
fn root_pid(procs: &HashMap<u32, Proc>, pid: u32) -> u32 {
    let Some(me) = procs.get(&pid) else { return pid };
    let name = me.exe.to_lowercase();
    let mut cur = pid;
    for _ in 0..32 {
        let parent = procs[&cur].parent;
        match procs.get(&parent) {
            Some(p) if parent != cur && p.exe.to_lowercase() == name => cur = parent,
            _ => break,
        }
    }
    cur
}

/// For apps whose audio comes from a helper (WebView2, browser audio service), climb to the
/// nearest known call app in the ancestor chain so the whole tree is captured.
pub(crate) fn known_ancestor(procs: &HashMap<u32, Proc>, pid: u32) -> Option<u32> {
    let mut cur = pid;
    for _ in 0..32 {
        let p = procs.get(&cur)?;
        if KNOWN.iter().any(|(n, _, _)| p.exe.eq_ignore_ascii_case(n)) {
            return Some(root_pid(procs, cur));
        }
        if p.parent == cur || p.parent == 0 {
            return None;
        }
        cur = p.parent;
    }
    None
}

fn session_pids() -> Result<Vec<(u32, bool)>> {
    let mut out = Vec::new();
    unsafe {
        let devices = enumerator()?.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        for i in 0..devices.GetCount()? {
            let Ok(dev) = devices.Item(i) else { continue };
            let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sessions) = mgr.GetSessionEnumerator() else { continue };
            for j in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(ctl) = sessions.GetSession(j) else { continue };
                let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                let Ok(pid) = ctl2.GetProcessId() else { continue };
                if pid == 0 {
                    continue; // system sounds
                }
                let playing = ctl2.GetState().map(|s| s == AudioSessionStateActive).unwrap_or(false);
                out.push((pid, playing));
            }
        }
    }
    Ok(out)
}

/// `root` and every descendant process.
fn tree_pids(procs: &HashMap<u32, Proc>, root: u32) -> Vec<u32> {
    let mut out = vec![root];
    let mut i = 0;
    while i < out.len() {
        let cur = out[i];
        let kids: Vec<u32> = procs.iter().filter(|(&pid, p)| p.parent == cur && pid != cur && !out.contains(&pid)).map(|(&pid, _)| pid).collect();
        out.extend(kids);
        i += 1;
    }
    out
}

/// The output device on which `root` (or a child process) is audibly playing right now, by the
/// session peak meters sampled for ~300 ms. Returns (device id, device name, peak 0..1).
/// Used to detect apps whose audio process loopback cannot see (WhatsApp Desktop on this laptop).
pub fn playing_device(root: u32) -> Option<(String, String, f32)> {
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    let pids = tree_pids(&process_table().ok()?, root);
    let mut meters: Vec<(String, String, IAudioMeterInformation, f32)> = Vec::new();
    unsafe {
        let devices = enumerator().ok()?.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE).ok()?;
        for i in 0..devices.GetCount().ok()? {
            let Ok(dev) = devices.Item(i) else { continue };
            let Ok(id) = dev.GetId() else { continue };
            let id = id.to_string().unwrap_or_default();
            let Ok(mgr) = dev.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sessions) = mgr.GetSessionEnumerator() else { continue };
            for j in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(ctl) = sessions.GetSession(j) else { continue };
                let Ok(ctl2) = ctl.cast::<IAudioSessionControl2>() else { continue };
                if !ctl2.GetProcessId().map(|p| pids.contains(&p)).unwrap_or(false) {
                    continue;
                }
                if let Ok(m) = ctl.cast::<IAudioMeterInformation>() {
                    meters.push((id.clone(), super::wasapi::device_name(&dev), m, 0.0));
                }
            }
        }
        for _ in 0..6 {
            for m in meters.iter_mut() {
                m.3 = m.3.max(m.2.GetPeakValue().unwrap_or(0.0));
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
    meters.into_iter().map(|(id, name, _, p)| (id, name, p)).max_by(|a, b| a.2.total_cmp(&b.2))
}

/// Is any process with this exe name running (case-insensitive)?
pub fn exe_running(exe: &str) -> bool {
    process_table().map(|t| t.values().any(|p| p.exe.eq_ignore_ascii_case(exe))).unwrap_or(false)
}

/// Executable name for a PID, if it is running.
pub fn exe_name(pid: u32) -> Option<String> {
    process_table().ok()?.remove(&pid).map(|p| p.exe)
}

pub fn list_targets() -> Result<Vec<AudioTarget>> {
    let procs = process_table()?;
    let mut targets: BTreeMap<u32, AudioTarget> = BTreeMap::new();
    let me = std::process::id();

    let make = |pid: u32| -> Option<AudioTarget> {
        let p = procs.get(&pid)?;
        let known = KNOWN.iter().find(|(n, _, _)| p.exe.eq_ignore_ascii_case(n));
        Some(AudioTarget {
            pid,
            exe: p.exe.clone(),
            label: known.map(|k| k.2.to_string()).unwrap_or_else(|| p.exe.clone()),
            call_type: known.map(|k| k.1),
            has_session: false,
            playing: false,
        })
    };

    for (pid, playing) in session_pids()? {
        // Sessions of exited processes linger in the enumerator; skip them.
        if pid == me || !procs.contains_key(&pid) {
            continue;
        }
        let root = known_ancestor(&procs, pid).unwrap_or_else(|| root_pid(&procs, pid));
        let t = targets.entry(root).or_insert_with(|| {
            make(root).unwrap_or_else(|| AudioTarget {
                pid: root,
                exe: format!("pid {root}"),
                label: format!("pid {root}"),
                call_type: None,
                has_session: false,
                playing: false,
            })
        });
        t.has_session = true;
        t.playing |= playing;
    }
    for (&pid, p) in &procs {
        if KNOWN.iter().any(|(n, _, _)| p.exe.eq_ignore_ascii_case(n)) {
            let root = root_pid(&procs, pid);
            if let Some(t) = make(root) {
                targets.entry(root).or_insert(t);
            }
        }
    }
    let mut list: Vec<AudioTarget> = targets.into_values().collect();
    // known call apps first, then playing, then the rest
    list.sort_by_key(|t| (t.call_type.is_none(), !t.playing, !t.has_session, t.label.to_lowercase()));
    Ok(list)
}
