# API

FastAPI service. One streaming STT session per audio stream; results fan out to dashboards and are logged in SQLite (`data/dialtip.db`).

```powershell
.\.venv\Scripts\python -m uvicorn app.main:app --port 8000
```

Config comes from the repo-root `.env` (see `.env.example`). `STT_PROVIDER=mock` runs without a Deepgram key.

## Desktop → API: `WS /ws/ingest`

1. Text `{"type":"start","run_id":null,"language":"multi","meta":{call_type, route, target_app, target_pid, capture_mode, mic_device, laptop, wav_rep, wav_customer, audio_output}}`
   → API replies `{"type":"started","run_id":"…"}`. Re-sending `start` with that `run_id` after a reconnect **resumes** the run (`reconnects` +1).
2. Binary frames, 20 ms each:

   | bytes | field |
   |---|---|
   | 0 | stream tag: `A` (0x41) rep / `B` (0x42) customer |
   | 1–8 | capture time, u64 LE, ms since Unix epoch (time of the first sample) |
   | 9–12 | sequence number per stream, u32 LE (gaps → `drops`) |
   | 13– | 320 samples PCM16 LE, 16 kHz mono |

3. Text `{"type":"telemetry","cpu_pct":…,"battery_pct":…,"on_ac":…}` every 5 s.
4. Text `{"type":"stop"}` → API flushes STT, computes stats, replies `{"type":"stopped","run":{…}}`.

## Latency

`latency = time transcript received − wall-clock capture time of the last word`, mapped through the per-frame capture timestamps.
Desktop and API must share a clock (same machine, or NTP-synced) for this to be meaningful.
Reported per run: median / p95 / worst over **final** results; interim latency is shown live in the dashboard.

## API → dashboard: `WS /ws/dashboard`

Events: `hello`, `run_started`, `transcript` (interim + final), `levels` (10 Hz, dBFS per stream as received by the API), `stats` (1 Hz), `stt_error`, `run_ended`.

## REST

`GET /health` · `GET /runs` · `GET|PATCH|DELETE /runs/{id}` · `GET /runs/{id}/transcripts`
