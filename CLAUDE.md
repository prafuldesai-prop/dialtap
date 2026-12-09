# Dialtip.ai — Audio Capture MVP (test rig)

## What this project is
Dialtip.ai is a live AI co-pilot for sales calls. Before building the product, we must prove one thing:

> **Can we cleanly capture BOTH voices (rep + customer), live, on a Windows laptop, for every call type our reps use?**

This repo is a **test rig**, not the product. No AI board, no person memory, no CRM. Just capture → transcribe → show → log results.

Owner: Praful Desai, Propelius Technologies.

## Call types to test (the test matrix)

| # | Call type | Capture method | Risk |
|---|---|---|---|
| 1 | Zoom desktop | Per-app audio (Zoom process) + mic | Low |
| 2 | Teams desktop (new Teams) | Per-app audio (Teams process) + mic | Low |
| 3 | Google Meet in Chrome/Edge | Per-app audio (browser process tree) + mic | Low |
| 4 | WhatsApp Desktop call | Per-app audio (WhatsApp process) + mic | Low |
| 5 | Android SIM call via Phone Link | Per-app audio (Phone Link process) + mic | Medium |
| 6 | iPhone SIM call via Phone Link | Per-app audio (Phone Link process) + mic | Medium |
| 7 | WhatsApp call on Android phone | **Route 1: laptop acts as Bluetooth headset** | High |
| 8 | WhatsApp call on iPhone | **Route 1: laptop acts as Bluetooth headset** | High |
| 9 | SIM call via Route 1 (Phone Link off) | Laptop acts as Bluetooth headset | High |
| 10 | Meet / Zoom web / Teams web, browser only | `getDisplayMedia` + `getUserMedia` in Chrome | Medium |

Devices: at least 2 Android phones (Samsung + one of Xiaomi/OnePlus/Pixel), 2 iPhones, 2 Windows 11 laptops with **different Bluetooth chips** (e.g. Intel and Realtek). Mac is out of scope for now.

## Architecture

```
[Windows app: Tauri + Rust]
   ├─ Stream A "rep":      default communications mic (WASAPI shared capture)
   ├─ Stream B "customer": per-app loopback OR Hands-Free AG Audio input (Route 1)
   ├─ resample → 16 kHz mono PCM16, 20 ms frames, tagged A/B
   ├─ save both streams as local WAV per test
   └─ WebSocket → API
[API: FastAPI]
   ├─ one streaming STT session per stream (Deepgram Nova-3 multilingual; Sarvam for Hindi/Hinglish, switchable)
   ├─ timestamps: frame captured → transcript received (latency)
   ├─ test-run log in SQLite
   └─ WebSocket fan-out → dashboard
[Web: Next.js]
   ├─ live transcript, labelled Rep / Customer
   ├─ live latency + level meters
   ├─ test-run form + results table (the matrix fills itself)
   └─ /browser-capture page for row 10
```

## Repo layout
```
apps/desktop      Tauri v2 app (Rust core + small React UI)
apps/web          Next.js dashboard
services/api      FastAPI service
test-scripts/     2-minute call scripts: English, Hinglish (read by both sides)
docs/results/     one markdown report per test run + WAV links
```

## Windows capture — technical notes
- **Per-app capture**: WASAPI *process loopback* via `ActivateAudioInterfaceAsync` with `VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK` and `AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK`, mode `PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`. Needs Windows 11 (build 20348+). Use the `windows` crate. Reference: Microsoft's "Application Loopback" sample.
  - Target process names to auto-detect: `Zoom.exe`, `ms-teams.exe`, `chrome.exe` / `msedge.exe` (use the root browser PID so the audio child process is included), `WhatsApp.exe` (WhatsApp Desktop is a Store app; resolve the actual PID), `PhoneExperienceHost.exe` (Phone Link). Verify each name on a real machine; let the user pick from a list of processes currently playing audio.
  - Fallback: whole-system loopback on the default render device (log that it was used).
- **Mic**: WASAPI shared-mode capture on the default *communications* capture device. Note in results whether a headset or laptop speakers were used (speakers cause echo/bleed).
- **Route 1 (laptop as Bluetooth headset)**: when a phone is paired and its hands-free connection is active, Windows exposes **"Hands-Free AG Audio"** endpoints for that phone. Experiment:
  1. Enumerate endpoints, find the phone's Hands-Free AG Audio input + output.
  2. Open the input → that is the far-end (customer) audio = Stream B.
  3. Render the laptop mic into the output so the customer hears the rep; also keep the mic as Stream A.
  4. Play Stream B to the rep's headset so they hear the customer.
  - Test with Phone Link **on** and **off** (it may hold the hands-free link). Log the Bluetooth chip, driver version, codec (CVSD 8 kHz vs mSBC 16 kHz) if detectable.
  - If Windows won't open the endpoint for a VoIP (WhatsApp) call, record exactly what happened; that is a valid result.
- Do **not** use: modded WhatsApp, rooted phones, Android Accessibility tricks, or anything that breaks WhatsApp or Play Store terms.

## Consent
Show a visible "Recording for test" banner in the desktop app while capturing. Both participants in every test call must be team members who have agreed.

## What to measure per test (store in SQLite, show in dashboard)
- Phone model + OS, laptop + Bluetooth chip, call type #, route, Phone Link on/off, headset or speakers
- Rep stream captured? Customer stream captured? Clean separation (no echo/bleed)? yes/no + notes
- Transcript errors on the scripted 2-minute call (English and Hinglish): count of wrong/missed words
- Latency: speech → transcript (median and worst, ms)
- 30-minute stability: drops, reconnects, crashes
- CPU % and battery drain during the call
- Links to the two WAV files

## Pass criteria (proposed — confirm with Praful)
- Both streams captured and separated
- Transcript usable on the scripted call (team judgement + error count)
- Median speech-to-transcript latency under ~1.5 s
- No drop in a 30-minute call

## Milestones (~4 weeks, 1 Rust/Windows dev + 1 full-stack dev)
1. **Week 1** — desktop capture core + API + dashboard end-to-end; pass rows 1–4.
2. **Week 2** — Phone Link SIM calls (rows 5–6); browser-only capture page (row 10).
3. **Weeks 2–3** — Route 1 spike (rows 7–9).
4. **Week 4** — run the full matrix on every phone × laptop combo; write `docs/results/summary.md` with pass/fail per row and the recommendation.

## Decisions the results feed
- Route 1 works → WhatsApp calls on the phone become a headline feature; it may also replace Phone Link for SIM calls.
- Route 1 fails → reps take WhatsApp calls on WhatsApp Desktop; price a hardware Bluetooth bridge for phase 2.
- Browser-only works for Meet/Zoom/Teams → offer a "no install" plan later.

## Priority change (2026-12-02, team decision)
- **Phone calls first.** SIM calls (rows 5, 6, 9) and WhatsApp calls (rows 4, 7, 8) come before Zoom / Teams / Meet (rows 1-3, 10), which move later.
- **Windows only for now.**
- **Jarvis is in scope for the demo.** The desktop app shows the live call; Claude reads each line (emotion, intent, sentiment, from the words plus loudness, pace and overlap) and gives rolling insights (customer state, deal temperature, buying signals, objections, next line, coaching). Speaker separation stays physical: stream A = rep, stream B = customer.
- The desktop UI must be demo-ready; avoid generic AI-looking UI.

## Working rules for Claude
- Build in the priority order above (phone calls first), not the original milestone order.
- Keep secrets in `.env` (DEEPGRAM_API_KEY, SARVAM_API_KEY, ANTHROPIC_API_KEY); never commit them.
- After each milestone, update `docs/results/` and tell Praful what passed, what failed, and what's next.
