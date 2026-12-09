//! WASAPI capture: default communications mic, per-process loopback, whole-system loopback.
//!
//! Every source is opened *and* run on the same thread (COM objects are not Send).
//! Output is always 16 kHz mono PCM16 chunks stamped with wall-clock capture time.

use std::ptr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use windows::core::{implement, Interface, HRESULT, IUnknown};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
};
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject};
use windows::Win32::System::Variant::VT_BLOB;

use super::resample::{Resampler, OUT_RATE};
use super::now_ms;

const WAVE_FORMAT_PCM_TAG: u16 = 1;
const BUFFER_HNS: i64 = 2_000_000; // 200 ms

/// A chunk of 16 kHz mono PCM16 plus the wall-clock time (ms since epoch) of its first sample.
pub struct Chunk {
    pub samples: Vec<i16>,
    pub ts_ms: u64,
}

#[derive(Clone, Debug)]
pub enum SourceKind {
    Mic,
    SystemLoopback,
    ProcessLoopback { pid: u32 },
    /// A specific capture endpoint by device ID, e.g. a phone's "Hands-Free AG Audio" input.
    Endpoint { id: String },
}

#[derive(serde::Serialize, Clone, Debug)]
pub struct EndpointInfo {
    pub id: String,
    pub name: String,
    /// "capture" | "render"
    pub flow: String,
    /// Shared-mode mix rate. For Bluetooth hands-free: 8000 = CVSD (narrowband), 16000 = mSBC (wideband).
    pub mix_rate: Option<u32>,
    pub handsfree: bool,
    /// Bluetooth hands-free endpoints stay "unplugged" until a call opens the audio link.
    pub active: bool,
}

pub(crate) fn device_id(dev: &IMMDevice) -> Option<String> {
    unsafe {
        let p = dev.GetId().ok()?;
        let s = p.to_string().ok();
        windows::Win32::System::Com::CoTaskMemFree(Some(p.0 as *const _));
        s
    }
}

fn mix_rate(dev: &IMMDevice) -> Option<u32> {
    unsafe {
        let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).ok()?;
        let fmt = client.GetMixFormat().ok()?;
        let rate = (*fmt).nSamplesPerSec;
        windows::Win32::System::Com::CoTaskMemFree(Some(fmt as *const _));
        Some(rate)
    }
}

pub fn is_handsfree_name(name: &str) -> bool {
    let n = name.to_lowercase();
    n.contains("hands-free") || n.contains("handsfree") || n.contains("ag audio")
}

/// All active audio endpoints, hands-free (phone) ones first.
pub fn list_endpoints() -> Result<Vec<EndpointInfo>> {
    let mut out = Vec::new();
    let en = enumerator()?;
    for (flow, name) in [(eCapture, "capture"), (eRender, "render")] {
        let devices = unsafe { en.EnumAudioEndpoints(flow, DEVICE_STATE(DEVICE_STATEMASK_ALL)) }?;
        for i in 0..unsafe { devices.GetCount() }? {
            let Ok(dev) = (unsafe { devices.Item(i) }) else { continue };
            let Some(id) = device_id(&dev) else { continue };
            let dname = device_name(&dev);
            let active = unsafe { dev.GetState() }.map(|s| s == DEVICE_STATE_ACTIVE).unwrap_or(false);
            let handsfree = is_handsfree_name(&dname);
            if !active && !handsfree {
                continue; // only phones are interesting while unplugged
            }
            out.push(EndpointInfo {
                handsfree,
                active,
                mix_rate: if active { mix_rate(&dev) } else { None },
                id,
                name: dname,
                flow: name.into(),
            });
        }
    }
    // Some Windows builds keep Bluetooth hands-free endpoints out of EnumAudioEndpoints even though
    // they exist as PnP devices and open fine by ID. Pick those up from the PnP list.
    for id in pnp_audio_endpoint_ids() {
        if out.iter().any(|e| e.id.eq_ignore_ascii_case(&id)) {
            continue;
        }
        let Ok(dev) = device_by_id(&id) else { continue };
        let dname = device_name(&dev);
        if !is_handsfree_name(&dname) {
            continue;
        }
        let active = unsafe { dev.GetState() }.map(|s| s == DEVICE_STATE_ACTIVE).unwrap_or(false);
        let flow = if id.starts_with("{0.0.1.") { "capture" } else { "render" };
        out.push(EndpointInfo { mix_rate: mix_rate(&dev), handsfree: true, active, id, name: dname, flow: flow.into() });
    }
    out.sort_by_key(|e| (!e.handsfree, !e.active, e.flow.clone(), e.name.to_lowercase()));
    Ok(out)
}

/// MMDevice IDs of present audio endpoints according to PnP (`SWD\MMDEVAPI\{0.0.x.00000000}.{guid}`).
pub(crate) fn pnp_audio_endpoint_ids() -> Vec<String> {
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW, CM_GETIDLIST_FILTER_ENUMERATOR,
        CM_GETIDLIST_FILTER_PRESENT, CR_SUCCESS,
    };
    let filter: Vec<u16> = "SWD\0".encode_utf16().collect();
    let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
    let mut len = 0u32;
    unsafe {
        if CM_Get_Device_ID_List_SizeW(&mut len, windows::core::PCWSTR(filter.as_ptr()), flags) != CR_SUCCESS || len == 0 {
            return vec![];
        }
        let mut buf = vec![0u16; len as usize];
        if CM_Get_Device_ID_ListW(windows::core::PCWSTR(filter.as_ptr()), &mut buf, flags) != CR_SUCCESS {
            return vec![];
        }
        buf.split(|&c| c == 0)
            .filter(|s| !s.is_empty())
            .map(String::from_utf16_lossy)
            .filter_map(|s| {
                let up = s.to_uppercase();
                up.strip_prefix("SWD\\MMDEVAPI\\").map(|rest| rest.to_lowercase())
            })
            .collect()
    }
}

pub(crate) fn device_by_id(id: &str) -> Result<IMMDevice> {
    let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe { enumerator()?.GetDevice(windows::core::PCWSTR(wide.as_ptr())) }
        .with_context(|| format!("audio endpoint not found: {id}"))
}

pub fn codec_label(rate: Option<u32>) -> Option<String> {
    match rate {
        Some(8000) => Some("CVSD 8 kHz (narrowband)".into()),
        Some(16000) => Some("mSBC 16 kHz (wideband)".into()),
        Some(r) => Some(format!("{r} Hz")),
        None => None,
    }
}

pub fn endpoint_rate(id: &str) -> Option<u32> {
    device_by_id(id).ok().and_then(|d| mix_rate(&d))
}

pub struct OpenedSource {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    rate: u32,
    channels: u16,
    /// Pad silence into the stream when the endpoint stops delivering packets
    /// (loopback endpoints go quiet when nothing is playing).
    gap_fill: bool,
    pub description: String,
}

pub fn com_init() -> Result<()> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() }.context("CoInitializeEx")
}

fn pcm_format(rate: u32, channels: u16) -> WAVEFORMATEX {
    let block_align = channels * 2;
    WAVEFORMATEX {
        wFormatTag: WAVE_FORMAT_PCM_TAG,
        nChannels: channels,
        nSamplesPerSec: rate,
        nAvgBytesPerSec: rate * block_align as u32,
        nBlockAlign: block_align,
        wBitsPerSample: 16,
        cbSize: 0,
    }
}

pub fn enumerator() -> Result<IMMDeviceEnumerator> {
    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
        .context("create IMMDeviceEnumerator")
}

pub fn device_name(dev: &IMMDevice) -> String {
    unsafe {
        dev.OpenPropertyStore(STGM_READ)
            .and_then(|store| store.GetValue(&PKEY_Device_FriendlyName))
            .map(|v| v.to_string())
            .unwrap_or_else(|_| "unknown device".to_string())
    }
}

/// Name of the default communications capture device (the rep's mic).
pub fn default_mic_name() -> Result<String> {
    let dev = unsafe { enumerator()?.GetDefaultAudioEndpoint(eCapture, eCommunications) }
        .context("no default communications microphone")?;
    Ok(device_name(&dev))
}

fn initialize(client: &IAudioClient, extra_flags: u32, rate: u32, channels: u16, autoconvert: bool) -> Result<()> {
    let fmt = pcm_format(rate, channels);
    let mut flags = extra_flags;
    if autoconvert {
        flags |= AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    }
    unsafe { client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, BUFFER_HNS, 0, &fmt, None) }
        .with_context(|| format!("IAudioClient::Initialize({rate} Hz, {channels} ch, autoconvert={autoconvert})"))
}

fn finish_open(client: IAudioClient, rate: u32, channels: u16, gap_fill: bool, description: String) -> Result<OpenedSource> {
    let capture: IAudioCaptureClient = unsafe { client.GetService() }.context("GetService(IAudioCaptureClient)")?;
    Ok(OpenedSource { client, capture, rate, channels, gap_fill, description })
}

pub fn open(kind: &SourceKind) -> Result<OpenedSource> {
    match kind {
        SourceKind::Mic => {
            let dev = unsafe { enumerator()?.GetDefaultAudioEndpoint(eCapture, eCommunications) }
                .context("no default communications microphone")?;
            let client: IAudioClient = unsafe { dev.Activate(CLSCTX_ALL, None) }.context("activate mic")?;
            initialize(&client, 0, OUT_RATE, 1, true)?;
            finish_open(client, OUT_RATE, 1, false, format!("mic: {}", device_name(&dev)))
        }
        SourceKind::SystemLoopback => {
            let dev = unsafe { enumerator()?.GetDefaultAudioEndpoint(eRender, eConsole) }
                .context("no default render device")?;
            let client: IAudioClient = unsafe { dev.Activate(CLSCTX_ALL, None) }.context("activate render device")?;
            initialize(&client, AUDCLNT_STREAMFLAGS_LOOPBACK, OUT_RATE, 1, true)?;
            finish_open(client, OUT_RATE, 1, true, format!("system loopback: {}", device_name(&dev)))
        }
        SourceKind::Endpoint { id } => {
            let dev = device_by_id(id)?;
            let client: IAudioClient = unsafe { dev.Activate(CLSCTX_ALL, None) }.context("activate endpoint")?;
            // A render endpoint ID ({0.0.0.…}) means: loopback of that output device
            // (e.g. the speakers Windows plays a Bluetooth call on, with no app owning the audio).
            let loopback = id.starts_with("{0.0.0.");
            initialize(&client, if loopback { AUDCLNT_STREAMFLAGS_LOOPBACK } else { 0 }, OUT_RATE, 1, true)?;
            // Hands-free endpoints deliver nothing until the phone opens the SCO audio link.
            // (Codec is reported separately from the endpoint's mix rate.)
            finish_open(client, OUT_RATE, 1, true, format!("endpoint: {}", device_name(&dev)))
        }
        SourceKind::ProcessLoopback { pid } => {
            // Try to let Windows do the conversion first; fall back to formats the
            // Microsoft ApplicationLoopback sample is known to use.
            let mut errors = Vec::new();
            for (rate, ch, autoconvert) in [(OUT_RATE, 1, true), (48_000, 2, false), (44_100, 2, false)] {
                let client = activate_process_loopback(*pid)?;
                match initialize(&client, AUDCLNT_STREAMFLAGS_LOOPBACK, rate, ch, autoconvert) {
                    Ok(()) => {
                        return finish_open(
                            client, rate, ch, true,
                            format!("process loopback: pid {pid} (tree), {rate} Hz {ch} ch"),
                        )
                    }
                    Err(e) => errors.push(format!("{e:#}")),
                }
            }
            Err(anyhow!("process loopback init failed for pid {pid}: {}", errors.join(" | ")))
        }
    }
}

// ---- process loopback activation ----------------------------------------------------

#[implement(IActivateAudioInterfaceCompletionHandler)]
struct ActivationHandler {
    done: HANDLE,
}

impl IActivateAudioInterfaceCompletionHandler_Impl for ActivationHandler_Impl {
    fn ActivateCompleted(
        &self,
        _op: windows_core::Ref<'_, IActivateAudioInterfaceAsyncOperation>,
    ) -> windows::core::Result<()> {
        unsafe { SetEvent(self.done) }
    }
}

/// `ActivateAudioInterfaceAsync(VAD\Process_Loopback)` for `pid` and its child processes.
/// Needs Windows 10 2004 / build 19041+ (CLAUDE.md targets Windows 11).
fn activate_process_loopback(pid: u32) -> Result<IAudioClient> {
    let mut params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };

    // PROPVARIANT { vt = VT_BLOB, blob = { sizeof(params), &params } }
    let mut prop = PROPVARIANT::default();
    unsafe {
        let inner = &mut prop.Anonymous.Anonymous;
        inner.vt = VT_BLOB;
        inner.Anonymous.blob.cbSize = std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32;
        inner.Anonymous.blob.pBlobData = &mut params as *mut _ as *mut u8;
    }
    // The blob points at stack memory we own — never let PROPVARIANT's Drop free it.
    let prop = std::mem::ManuallyDrop::new(prop);

    let done = unsafe { CreateEventW(None, true, false, None) }.context("CreateEvent")?;
    let handler: IActivateAudioInterfaceCompletionHandler = ActivationHandler { done }.into();
    let result = (|| -> Result<IAudioClient> {
        let op = unsafe {
            ActivateAudioInterfaceAsync(
                VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
                &IAudioClient::IID,
                Some(&*prop as *const PROPVARIANT),
                &handler,
            )
        }
        .context("ActivateAudioInterfaceAsync")?;
        if unsafe { WaitForSingleObject(done, 5_000) } != WAIT_OBJECT_0 {
            return Err(anyhow!("process loopback activation timed out"));
        }
        let mut hr = HRESULT(0);
        let mut unk: Option<IUnknown> = None;
        unsafe { op.GetActivateResult(&mut hr, &mut unk) }.context("GetActivateResult")?;
        hr.ok().with_context(|| format!("process loopback activation failed for pid {pid}"))?;
        let unk = unk.ok_or_else(|| anyhow!("activation returned no interface"))?;
        Ok(unk.cast::<IAudioClient>()?)
    })();
    unsafe {
        let _ = CloseHandle(done);
    }
    result
}

// ---- render (Route 1 bridge) -----------------------------------------------------------

/// Shared sample queue (16 kHz mono) between a capture thread and a player.
pub type AudioQueue = std::sync::Arc<std::sync::Mutex<std::collections::VecDeque<i16>>>;

const MAX_QUEUE: usize = OUT_RATE as usize * 3 / 10; // 300 ms: drop older audio rather than drift

pub fn queue_push(q: &AudioQueue, samples: &[i16]) {
    let mut q = q.lock().unwrap();
    q.extend(samples.iter().copied());
    let excess = q.len().saturating_sub(MAX_QUEUE);
    if excess > 0 {
        q.drain(..excess);
    }
}

/// Plays a queue into a render endpoint (by ID, or the default communications device).
pub struct Player {
    client: IAudioClient,
    render: IAudioRenderClient,
    buffer_frames: u32,
    pub description: String,
}

impl Player {
    pub fn open(endpoint_id: Option<&str>) -> Result<Self> {
        let dev = match endpoint_id {
            Some(id) => device_by_id(id)?,
            None => unsafe { enumerator()?.GetDefaultAudioEndpoint(eRender, eCommunications) }
                .context("no default communications output")?,
        };
        let client: IAudioClient = unsafe { dev.Activate(CLSCTX_ALL, None) }.context("activate render endpoint")?;
        let fmt = pcm_format(OUT_RATE, 1);
        let flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
        unsafe { client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 1_000_000, 0, &fmt, None) }
            .context("render IAudioClient::Initialize")?;
        let render: IAudioRenderClient = unsafe { client.GetService() }.context("GetService(IAudioRenderClient)")?;
        let buffer_frames = unsafe { client.GetBufferSize() }?;
        Ok(Self { client, render, buffer_frames, description: device_name(&dev) })
    }

    pub fn run(self, stop: &AtomicBool, queue: &AudioQueue) -> Result<()> {
        unsafe { self.client.Start() }.context("render Start")?;
        let result = (|| -> Result<()> {
            while !stop.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(10));
                let padding = unsafe { self.client.GetCurrentPadding() }?;
                let free = self.buffer_frames.saturating_sub(padding);
                if free == 0 {
                    continue;
                }
                let mut q = queue.lock().unwrap();
                // Keep ~40 ms queued in the device; write silence on underrun so the link stays open.
                let n = if q.is_empty() && padding > OUT_RATE / 25 { 0 } else { free.min(q.len().max(160) as u32) };
                if n == 0 {
                    continue;
                }
                let buf = unsafe { self.render.GetBuffer(n) }?;
                let out = unsafe { std::slice::from_raw_parts_mut(buf as *mut i16, n as usize) };
                for s in out.iter_mut() {
                    *s = q.pop_front().unwrap_or(0);
                }
                drop(q);
                unsafe { self.render.ReleaseBuffer(n, 0) }?;
            }
            Ok(())
        })();
        unsafe {
            let _ = self.client.Stop();
        }
        result
    }
}

// ---- capture loop --------------------------------------------------------------------

impl OpenedSource {
    /// Pull packets until `stop` is set. Calls `sink` with 16 kHz mono chunks.
    pub fn run(self, stop: &AtomicBool, mut sink: impl FnMut(Chunk)) -> Result<()> {
        let mut resampler = Resampler::new(self.rate, self.channels);
        let ch = self.channels as usize;
        unsafe { self.client.Start() }.context("IAudioClient::Start")?;

        let started = Instant::now();
        let mut produced: u64 = 0; // output samples emitted (16 kHz)
        let mut last_packet = Instant::now();
        let result = (|| -> Result<()> {
            while !stop.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(10));
                let mut got_packet = false;
                loop {
                    let next = unsafe { self.capture.GetNextPacketSize() }.context("GetNextPacketSize")?;
                    if next == 0 {
                        break;
                    }
                    let mut data: *mut u8 = ptr::null_mut();
                    let mut frames: u32 = 0;
                    let mut flags: u32 = 0;
                    unsafe { self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None) }
                        .context("GetBuffer")?;
                    let n = frames as usize * ch;
                    let silent = flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
                    let input: Vec<i16> = if silent || data.is_null() {
                        vec![0; n]
                    } else {
                        unsafe { std::slice::from_raw_parts(data as *const i16, n) }.to_vec()
                    };
                    unsafe { self.capture.ReleaseBuffer(frames) }.context("ReleaseBuffer")?;

                    let out = resampler.process(&input);
                    let ts = now_ms().saturating_sub(frames as u64 * 1000 / self.rate as u64);
                    produced += out.len() as u64;
                    if !out.is_empty() {
                        sink(Chunk { samples: out, ts_ms: ts });
                    }
                    got_packet = true;
                }
                if got_packet {
                    last_packet = Instant::now();
                } else if self.gap_fill && last_packet.elapsed() > Duration::from_millis(100) {
                    // Loopback endpoints deliver nothing while the app is silent.
                    // Keep the stream continuous so STT timing stays aligned.
                    let expected = (started.elapsed().as_secs_f64() * OUT_RATE as f64) as u64;
                    if expected > produced + 320 {
                        let n = (expected - produced) as usize;
                        produced += n as u64;
                        let ts = now_ms().saturating_sub(n as u64 * 1000 / OUT_RATE as u64);
                        sink(Chunk { samples: vec![0; n], ts_ms: ts });
                    }
                }
            }
            Ok(())
        })();
        unsafe {
            let _ = self.client.Stop();
        }
        result
    }
}
