# Milestone 1 — capture core, API, dashboard (status 2026-12-01)

**Scope:** mic + one app's audio on Windows → API → Deepgram → live Rep/Customer transcript. Starting with Zoom (row 1).

## Built

| Piece | State |
|---|---|
| Desktop capture core (Rust, `windows` 0.61) | Mic = default *communications* capture device. Customer = WASAPI **process loopback** (`VAD\Process_Loopback`, `INCLUDE_TARGET_PROCESS_TREE`), with automatic fallback to whole-system loopback, which is logged and stored as `capture_mode`. Both 16 kHz mono PCM16, 20 ms frames, tagged A/B, WAV per stream. |
| Target picker | Lists processes with audio sessions + known call apps (Zoom, Teams, Chrome/Edge, WhatsApp, Phone Link), resolved to the root PID of the app's process tree. |
| Desktop transport | WebSocket with 2-min frame buffer, reconnect + run resume, telemetry (CPU %, battery) every 5 s. |
| Desktop UI (Tauri v2 + React) | Source pickers, red **"RECORDING FOR TEST"** consent banner + timer, level meters, connection/frames/CPU, WAV paths, log. |
| `dialtip-cli` | Headless version of the same capture code, for scripted tests. |
| API (FastAPI) | One Deepgram Nova-3 streaming session per stream (`language=multi` by default), latency per result, SQLite run log, dashboard fan-out. `mock` STT for offline testing. Sarvam not wired yet. |
| Dashboard (Next.js 16) | Live transcript (Rep/Customer, interim + final), level meters, latency median/worst, capture health; test matrix + runs table; per-run test-run form. |

## Verified on the dev laptop (Intel Smart Sound mic, Realtek speakers, Windows 11 build 26300)

| Check | Result |
|---|---|
| Rust core compiles; resampler unit tests | ✅ |
| Process loopback opens at 16 kHz mono directly (Windows does the conversion) | ✅ |
| **Per-app isolation**: TTS speech in process X, 1234 Hz tone in process Y, capture X | ✅ customer.wav had speech (−23.6 dBFS) and **no tone**; system loopback control had the tone |
| Mic capture | ✅. With speakers, the mic picked up the app audio (−29 dBFS), which is the expected bleed that the headset/speakers field records. |
| Capture → API → dashboard end-to-end (mock STT) | ✅ 0 sequence gaps |
| API killed for 4 s mid-capture, then restarted | ✅ buffered audio delivered, same run resumed, `reconnects=1`, `drops=0` |
| Desktop app window launches | ✅ |
| CPU of the capture process | ~1 % steady state (debug build) |

## Not yet verified — needs a person and a real call

- [ ] **Zoom (row 1)**: Zoom isn't installed on the dev laptop. Confirm `Zoom.exe` is the process that owns meeting audio and that process-tree capture gets it.
- [ ] **Real Deepgram transcription + latency**: no `DEEPGRAM_API_KEY` yet. Then run the English and Hinglish scripts and fill in error counts.
- [ ] Rows 2–4 (Teams, Meet, WhatsApp Desktop). Same code path, only a different target.
- [ ] 30-minute stability run, CPU and battery on battery power.
- [ ] Test-run form + pass/fail on real runs.

## How to run a row-1 test

1. Start API, dashboard, desktop app (see the root README).
2. Join a Zoom meeting between two team members who have agreed to the test. The rep uses a headset.
3. In the desktop app, **Refresh** → pick **Zoom**. It should show "♪ playing" once the other side talks. Then **Start capture**.
4. Read `test-scripts/english-2min.md` aloud, then stop the capture. Repeat with the Hinglish script.
5. Open **Test runs** → the run → fill in phone/laptop/BT, the captured/separation checks and the error count, then **Save**.
