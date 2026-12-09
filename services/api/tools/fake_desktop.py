"""Pretend to be the desktop app: stream two 16 kHz mono WAVs (rep, customer) to /ws/ingest
in real time, using the same binary frame format.

    python tools/fake_desktop.py --rep rep.wav --customer customer.wav
    python tools/fake_desktop.py --tone            # no WAVs: alternating tone bursts

Frame: [1 byte stream 'A'|'B'][u64 LE capture_ts_ms][u32 LE seq][640 bytes PCM16 mono]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import struct
import time
import wave

from websockets.asyncio.client import connect

SR, FRAME = 16000, 320


def load(path: str | None, seconds: float, phase: int) -> bytes:
    if path:
        with wave.open(path, "rb") as w:
            assert w.getframerate() == SR and w.getnchannels() == 1 and w.getsampwidth() == 2, \
                f"{path} must be 16 kHz mono PCM16"
            return w.readframes(w.getnframes())
    # tone bursts: 1.5 s on / 1.5 s off, offset per stream so they alternate
    n = int(seconds * SR)
    out = bytearray()
    for i in range(n):
        t = i / SR
        on = int((t + phase * 1.5) / 1.5) % 2 == 0
        v = int(8000 * math.sin(2 * math.pi * (300 + 200 * phase) * t)) if on else 0
        out += struct.pack("<h", v)
    return bytes(out)


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="ws://127.0.0.1:8000/ws/ingest")
    ap.add_argument("--rep")
    ap.add_argument("--customer")
    ap.add_argument("--tone", action="store_true")
    ap.add_argument("--seconds", type=float, default=20)
    ap.add_argument("--language", default=None)
    ap.add_argument("--token", default=None, help="a rep's sign-in token (the API refuses recordings without one)")
    ap.add_argument("--lead", type=int, default=None, help="lead id the call is with")
    a = ap.parse_args()

    rep = load(a.rep, a.seconds, 0)
    cust = load(a.customer, a.seconds, 1)
    n_frames = max(len(rep), len(cust)) // (FRAME * 2)
    async with connect(a.url, max_size=None) as ws:
        await ws.send(json.dumps({
            "type": "start",
            "language": a.language,
            "token": a.token,
            "lead_id": a.lead,
            "meta": {"call_type": 1, "route": "per_app", "target_app": "fake_desktop.py",
                     "capture_mode": "file", "laptop": "test", "mic_device": "file"},
        }))
        started = json.loads(await ws.recv())
        print("started", started)
        t0 = time.perf_counter()
        for i in range(n_frames):
            ts = int(time.time() * 1000)
            for tag, buf in ((b"A", rep), (b"B", cust)):
                chunk = buf[i * FRAME * 2:(i + 1) * FRAME * 2].ljust(FRAME * 2, b"\0")
                await ws.send(tag + struct.pack("<QI", ts, i) + chunk)
            if i % 250 == 0:
                await ws.send(json.dumps({"type": "telemetry", "cpu_pct": 3.0, "battery_pct": 80.0}))
            # pace in real time
            delay = t0 + (i + 1) * 0.02 - time.perf_counter()
            if delay > 0:
                await asyncio.sleep(delay)
        await ws.send(json.dumps({"type": "stop"}))
        while True:
            msg = json.loads(await ws.recv())
            if msg.get("type") == "stopped":
                run = msg["run"]
                print("stopped:", {k: run.get(k) for k in (
                    "id", "latency_median_ms", "latency_worst_ms", "drops",
                    "rep_active_s", "customer_active_s")})
                break


if __name__ == "__main__":
    asyncio.run(main())
