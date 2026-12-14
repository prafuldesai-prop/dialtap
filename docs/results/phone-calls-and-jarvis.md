# Phone calls first + Jarvis (status 2026-12-02)

Team decision: test SIM and WhatsApp calls before Zoom/Teams/Meet, Windows only, and make the desktop app a demo-ready live co-pilot ("Jarvis").

## How a phone call reaches the laptop

When a phone is paired over Bluetooth with calling allowed, Windows creates **"Hands-Free AG Audio"** endpoints for it.
The capture side of that endpoint is the call's far end, which is the customer. Shared-mode WASAPI lets several apps read it at once, so we can tap it while Phone Link uses it.

| Desktop option | Matrix rows | What happens |
|---|---|---|
| SIM call on phone, **Phone Link** carries audio | 5, 6 | Phone Link plays the call. We capture the HF AG input (customer) and your mic (rep). |
| SIM call on phone, **this laptop (Route 1)** | 9 | Close Phone Link. We capture the HF AG input, play it to your headset, and send your mic into the HF AG output. |
| WhatsApp on phone | 7, 8 | Always Route 1: Phone Link does not carry WhatsApp calls. The phone must route the call to its Bluetooth headset, which is the laptop. |
| WhatsApp Desktop | 4 | Per-app process loopback on the WhatsApp process tree (tested working on another app). |

The codec is logged from the endpoint's mix rate: 8 kHz = CVSD (narrowband), 16 kHz = mSBC (wideband). The run also records whether Phone Link was running.

## Jarvis

- **Speakers** stay separated physically: stream A is the rep's mic, stream B is the customer.
- **Per line (Claude):** emotion (14 labels), intensity, sentiment −1..1, intent, and a short cue. Claude gets the words **plus voice measurements** the API computes from the audio: mean loudness of voiced frames, words per minute, and whether the other side was talking at the same time.
- **Rolling read** (at most every 8 s, after 3 new lines): customer state, mood, deal temperature, buying signals, objections, risks, the next line to say (in the call's language mix), and one coaching tip. It also gets talk-time stats.
- **Model:** `claude-opus-5-5` (configurable via `CLAUDE_MODEL`), structured outputs. Effort is `low` for per-line reads and `medium` for rolling reads. Server-side refusal fallback is on.
- **Storage:** every read is stored per transcript line and every insight per run, both in SQLite.
- **Without a key:** `JARVIS_PROVIDER=mock` gives keyword heuristics, clearly labelled as mock in the UI.

## Verified

| Check | Result |
|---|---|
| API + Jarvis end-to-end (mock STT + mock Jarvis, 85 s scripted call) | ✅ 204 lines, all with reads; insights stream to both UIs |
| Desktop UI (setup, live call, ended state) in light and dark | ✅ via browser preview; type-checks and builds |
| Dashboard live page + run page show reads and the last Jarvis insight | ✅ builds and renders |
| Rust compiles after Smart App Control was turned off; unit tests pass; full Tauri app builds and launches ("Jarvis by Dialtip") | ✅ |
| CLI `endpoints` lists endpoints + rates; Phone Link detected as running | ✅ (no phone paired yet, so no PHONE rows) |
| Endpoint-by-ID capture path (mic ID standing in for a phone) → run logged as `phone_link_bt`, call type 5, Phone Link on, 0 drops | ✅ |
| Per-app capture regression (speech in, decoy tone out) | ✅ |
| Route 1 bridge players (mic → phone, phone → headset) | ⚠️ compiled, not run: without a phone they would loop the mic to the speakers |

## 2026-12-02: real keys + OnePlus 11R 5G (Intel Bluetooth, Windows build 26300)

| Check | Result |
|---|---|
| Deepgram Nova-3 multi + Claude Jarvis on the 85 s English script (TTS, via `fake_desktop.py`) | ✅ 49 lines, all read by Claude; median latency **483 ms**, p95 2122 ms, worst 2388 ms; final read "deal hot", with correct buying signals and objections |
| OnePlus paired: Windows names the endpoints **"Hands-Free HF Audio"** (not "AG Audio") | ✅ capture + render, **16 kHz = mSBC wideband** |
| `EnumAudioEndpoints` does **not** list them on this build, but PnP does (`SWD\MMDEVAPI\…`) and they open by ID | ✅ fixed: discovery now merges PnP audio endpoints |
| Capture from the phone mic endpoint with no call active | ✅ opens (silence) |
| Live SIM call, Phone Link carrying audio (rep heard the customer on the laptop/headset), tapping the HF Audio mic endpoint | ❌ rep stream fine (10.4 s speech); **customer stream nearly empty**: no packets for about 20 of 30 s, faint audio for 6 s (peak about −33 dBFS). Phone Link plays the call, but the shared HF endpoint does not carry it to other readers. |
| Next: per-app capture of the process that plays the call (expected PhoneExperienceHost, original plan for rows 5/6) | ⏳ needs another live call |
| WhatsApp call on the OnePlus, Phone Link **on**, call audio heard on the laptop (row 7) | ❌ customer silent in all five captures at once: HF mic endpoint (no packets), process loopback of svchost (audio-session owner), whole-system loopback of the default output (L24i monitor), loopback of the Realtek speakers (no packets). Rep mic fine and transcribed as Hindi; it also picks up the caller through the speakers (bleed). No process had a "playing" session, and Phone Link had none. |
| **S1: SIM call, Route 1** (Phone Link killed; Jarvis bridge open: laptop mic → OnePlus HF Speakers, OnePlus HF Microphone → Boult earbuds A2DP) | ❌ all four audio paths opened without error, but the phone's HF Microphone delivered **zero packets for 90 s** (customer 100% silent). Rep mic fine (55 s of sound; only "Hello?" transcribed). Earlier, without the bridge open, the phone snapped the call back to its earpiece when the laptop was chosen. With a Bluetooth headset connected, the default comms mic became the Boult HFP mic and could not open (0x8889000F), so the rep mic must be chosen explicitly (`--mic`). |
| S1 retry: bridge held open for 60 s while the rep switched the phone's call output to the laptop (Phone Link had relaunched itself) | ❌ phone **snaps back to its earpiece** every time; customer stream 100% silent. Route 1 is blocked on this laptop + OnePlus at the phone side too. |
| Conclusion for laptop 1 (Intel Bluetooth with offload) | Phone calls (rows 5-9) are not capturable here. Next: USB Bluetooth dongle (non-offload) on this laptop, and laptop 2 with a non-Intel chip. WhatsApp Desktop (row 4) does not depend on Bluetooth and can be tested here. |
| **Correction (diagnosis 2026-12-02)** | Default **communications output was the L24i-30 monitor** (HDMI/DP audio), which is where Phone Link plays calls; the default output was the Realtek speakers. During the WhatsApp test the rep wore Boult Bluetooth earbuds (also connected in hands-free mode), and no capture looped back the Boult endpoint. So the Intel-offload explanation below is **possible, not proven**. Retest: comms output = the device the rep listens on, Boult disconnected, "Phone calls" enabled on the phone, then capture PhoneExperienceHost + that output's loopback + the HF mic at once. |
| Why (hypothesis) | This laptop has **Intel® Smart Sound Technology for Bluetooth® Audio** (Bluetooth audio offload). The phone's call audio is routed Bluetooth → Intel DSP → speakers in hardware, outside the Windows audio engine, so WASAPI capture/loopback cannot see it. The same thing explains the near-empty SIM call capture. |
| Implication | On Intel-offload laptops, phone calls (rows 5-9) cannot be captured in software as-is. Test the same calls on (a) the second laptop with a non-Intel (e.g. Realtek) Bluetooth chip, and (b) a cheap USB Bluetooth dongle (no offload). If both work, the product needs a "supported Bluetooth" check or a dongle. |
| Deepgram `multi` turned one short rep line into Telugu script | ⚠️ watch on scripted calls; force `hi`/`en` if it repeats |

## Runs 2026-12-02 afternoon (from the SQLite log)

| Time | Row | Setup | Rep active | Customer active | Result |
|---|---|---|---|---|---|
| 15:26, 15:28, 15:35 | 5 (SIM via Phone Link) | HF mic endpoint, Boult earbuds also connected | 13-61 s | **0.0 s** | ❌ caller missing |
| 15:49 | 5 (SIM via Phone Link) | HF mic endpoint (OnePlus 11R, mSBC 16 kHz) + laptop mic array, **no BT earbuds** | 54.3 s | **65.0 s** | ✅ both sides captured, median latency 1.25 s |
| 16:01 | 4 (WhatsApp Desktop) | process loopback `WhatsApp.Root.exe` pid 28892, Boult mic, Boult output | 0.0 s | 0.0 s | ❌ both silent |
| 16:06 | 4 (WhatsApp Desktop) | same, laptop mic array, Boult output | 16.0 s | 0.1 s | ❌ caller missing |

Takeaways so far:
- **Phone Link SIM calls work when no Bluetooth headset is connected to the laptop.** With Boult earbuds connected too, the caller is lost. The laptop's Bluetooth likely carries only one voice (SCO) link at a time, and the earbuds take it, or Intel offload sends the earbud audio past the Windows audio engine. Use laptop speakers or a **wired/USB headset** for phone-link tests.
- WhatsApp Desktop has its own audio sessions (`WhatsApp.Root.exe` plus the WebView2 `audio.mojom.AudioService` child), so the process tree is right.

### WhatsApp Desktop, live call 17:35 (earbuds disconnected, Realtek speakers)

| Check | Result |
|---|---|
| `dialtip-cli sessions` during the call | `WhatsApp.Root.exe` pid 28892 playing at **-2.6 dB** on Realtek speakers (it renders the call itself, not via WebView2) |
| Process loopback on pid 28892 (tree), 15 s | ❌ **pure digital silence** (peak 1/32767) while the session meter showed loud playback |
| Whole-speaker loopback, 12 s | ✅ caller captured, 9.6 s voiced, peak 29496 |
| **Fix:** silence watchdog in `capture.rs` | After 3 s of digital silence from per-app capture, if the target app's session meter shows it playing, the customer stream switches to loopback of that output device and logs a warning. |
| Re-test with the fix, 20 s | ✅ switched at ~3 s; caller audible from second 4; Deepgram transcribed the caller (customer 6.4 s active, rep 13.5 s); Jarvis read both sides; median latency 1.0 s |

Why process loopback is silent for WhatsApp is still unknown. Its call stream may be a communications/raw stream that the per-app tap doesn't see on this Intel SST laptop. Cost of the fallback: anything else played on the same speakers (notifications, music) mixes into the customer stream. Test on the second laptop to see if per-app capture works there.
- **Earbuds:** with the Boult earbuds as the output, the switch should go to the earbud endpoint, but that is not tested. Intel offload may hide it there too.

## Not yet verified

- [ ] A paired phone: HF AG endpoints appear, capture during a SIM call with Phone Link on (rows 5/6).
- [ ] Route 1 with Phone Link closed: does Windows open the SCO link for a SIM call (row 9), and for a WhatsApp call (rows 7/8)?
- [ ] Real Claude reads: needs `ANTHROPIC_API_KEY`. Then check the read quality on the English and Hinglish scripts.
- [ ] Real Deepgram transcription: needs `DEEPGRAM_API_KEY`.

## 2026-12-09: transcript quality on real Phone Link calls (rep laptop MANISHSINGH, iPhone, mSBC 16 kHz)
| Check | Result |
|---|---|
| Phone Link SIM calls on a rep laptop, both sides captured | ✅ 8 min call, rep 352 s / customer 160 s of speech |
| Lines split mid-sentence (Deepgram sends a final piece every ~3-4 s; each piece became a line) | ❌ → fixed: pieces are joined until the speaker pauses (speech_final / UtteranceEnd 1 s, endpointing 500 ms, cut at a sentence end after 20 s). Same 60 s of rep audio: 11 lines → 4 |
| Names and company misheard ("Kronal", "Propellus") | ❌ → fixed with Deepgram keyterms: company terms (`DEEPGRAM_KEYTERMS`) + the rep's and the lead's names per call. Now "Kunal", "Propelius" |
| Customer side accuracy | ⚠️ weaker than the rep's (phone line + Bluetooth), a few wrong words per minute. Re-transcribing the whole recording after the call was tried and was **not** better, so not used |

## 2026-12-14: can our own app take the phone's call without Phone Link? (office PC, Intel BT, OnePlus 11R)
Windows exposes the paired phone's hands-free link through `Windows.ApplicationModel.Calls.PhoneLineTransportDevice`
(the API Phone Link uses). Probe from an unpackaged desktop process (`hfp_probe.ps1`, phone connected, Phone Link running):

| Step | Result |
|---|---|
| Find the phone's phone-line device | ✅ 1 device (OnePlus 11R 5G, Bluetooth, AudioRoutingStatus = CanRouteToLocalDevice) |
| `RequestAccessAsync()` | ❌ **DeniedBySystem** |
| `IsRegistered()` / `Connect()` | ❌ not registered, Connect returns false |

Conclusion: a normal (unpackaged) desktop app cannot act as the phone's hands-free device; Windows reserves it.
Only remaining path: ship DialTip as a sideloaded MSIX package declaring the restricted capability for phone-line
transport, self-signed and trusted on each rep laptop. Unproven; Windows may still deny non-Microsoft packages.

### Same test as a packaged app (MSIX, Developer Mode, 2026-12-14)
Test app packaged with the same restricted capabilities Phone Link declares (`rescap:phoneLineTransportManagement`,
`rescap:phoneCallSystem`, `uap:phoneCall`, `runFullTrust`, `bluetooth`), installed with Add-AppxPackage -Register.

| Step | Result |
|---|---|
| RequestAccessAsync | ❌ DeniedBySystem (3) |
| RegisterApp / ConnectAsync | ❌ Access is denied (0x80070005) |
| Windows privacy switches (phone calls, Bluetooth, radios) | all Allow, so not the cause |

Conclusion: Windows only lets Microsoft's own Phone Link take the phone's hands-free role. Even a package declaring the
same permissions is refused, so a third-party app cannot make the laptop act as the phone's Bluetooth headset.
For calls on the phone, the options are Phone Link (then capture as today), the phone on speaker, or an external
hands-free device. Test package removed afterwards.
