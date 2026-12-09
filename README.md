# Dialtip

Live call capture + Jarvis, now with a **sales team layer**: rep accounts, leads, call logs (recorded or manual),
follow-up reminders and an admin dashboard, all on the office network.

- Running it for the team: **[docs/sales-team-guide.md](docs/sales-team-guide.md)** (`scripts\start-office.ps1`).
- The capture test matrix and plan: [CLAUDE.md](CLAUDE.md); results in [docs/results/](docs/results/).

```
apps/desktop    Tauri v2 app — WASAPI mic + per-app loopback → WAV + WebSocket   (Rust + React)
apps/web        Next.js dashboard — live Rep/Customer transcript, meters, test-run log
services/api    FastAPI — Deepgram streaming STT per stream, latency, SQLite log
test-scripts/   2-minute scripted calls (English, Hinglish)
docs/results/   one report per test run / milestone
```

## Prerequisites (Windows 11)

- Node 20+ , Python 3.11+, Rust (rustup, MSVC toolchain), VS 2022 Build Tools with the C++ workload, WebView2 (ships with Windows 11)
- A Deepgram API key

## Keys (`.env` in the repo root)

| Key | For |
|---|---|
| `DEEPGRAM_API_KEY` | live transcription |
| `ANTHROPIC_API_KEY` | Jarvis: emotion per line + live insights (`JARVIS_PROVIDER=mock` to demo without it) |

## Phone calls (priority)

1. Pair the phone in Windows **Settings > Bluetooth & devices**, and allow calls/phone audio. Phone Link does this for you.
2. Start the call, then in Jarvis pick **SIM call on phone** or **WhatsApp on phone**, then **Rescan**.
3. Choose who carries the audio. **Phone Link** = Phone Link plays the call and Jarvis listens. **This laptop (Route 1)** = close Phone Link; Jarvis carries the call audio itself.

```powershell
cd apps\desktop\src-tauri; cargo run --bin dialtip-cli -- endpoints     # lists PHONE (Hands-Free AG Audio) endpoints + codec
```

## One-time setup

```powershell
copy .env.example .env        # then put your DEEPGRAM_API_KEY in .env
cd services\api; python -m venv .venv; .\.venv\Scripts\pip install -r requirements.txt; cd ..\..
npm install --prefix apps\web
npm install --prefix apps\desktop
```

## Run (three terminals)

```powershell
# 1. API  → http://127.0.0.1:8000  (STT_PROVIDER=mock in .env to test without a key)
cd services\api; .\.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

```powershell
# 2. Dashboard → http://localhost:3000
npm --prefix apps\web run dev
```

```powershell
# 3. Desktop app (dev mode, hot reload)
cd apps\desktop; npx tauri dev
```

In the desktop app: open the Zoom meeting first, click **Refresh**, pick **Zoom** as the customer source,
choose headset/speakers, **Start capture**. The red "Recording for test" banner shows while capturing.
After the call, open the run in the dashboard (**Test runs**) and fill in the test-run form.

## Headless capture (no UI)

```powershell
cd apps\desktop\src-tauri
cargo run --bin dialtip-cli -- targets                       # mic + apps with audio sessions
cargo run --bin dialtip-cli -- capture --name Zoom.exe --seconds 120
cargo run --bin dialtip-cli -- capture --pid 1234 --seconds 30
cargo run --bin dialtip-cli -- capture --system --seconds 30   # whole-system fallback
```

## Without the desktop app

`services/api/tools/fake_desktop.py` streams two 16 kHz mono WAVs (or tones) to the API in real time
using the same wire format — handy for testing the API/dashboard or Deepgram settings.
