"""One live test run: two audio streams in, two STT sessions out, events to the dashboard."""

from __future__ import annotations

import array
import asyncio
import json
import logging
import math
import struct
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from fastapi import WebSocket

from .config import FRAME_BYTES, FRAME_MS, HEADER_BYTES, STREAM_LABELS, settings
from .db import Database
from .jarvis import Jarvis, Utterance, resolve_provider
from .stt import SttResult, SttStream, make_stream

log = logging.getLogger("session")

ACTIVE_DB = -45.0  # dBFS above which a frame counts as "someone is talking"


def now_ms() -> int:
    return int(time.time() * 1000)


def percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    k = (len(s) - 1) * p
    lo, hi = math.floor(k), math.ceil(k)
    return s[lo] + (s[hi] - s[lo]) * (k - lo)


def frame_dbfs(pcm: bytes) -> float:
    a = array.array("h", pcm)
    if not a:
        return -120.0
    acc = 0
    for s in a:
        acc += s * s
    rms = math.sqrt(acc / len(a))
    return 20 * math.log10(rms / 32768) if rms > 0 else -120.0


class Hub:
    """Fan-out of JSON events to connected dashboards.

    Admins see every run; a rep sees only runs they recorded. Clients without a user (the old
    test-rig pages before sign-in) see nothing.
    """

    def __init__(self) -> None:
        self.clients: dict[WebSocket, dict[str, Any]] = {}
        self.run_owner: dict[str, int | None] = {}

    def can_see(self, user: dict[str, Any], run_id: str | None) -> bool:
        if user.get("role") == "admin":
            return True
        return run_id is not None and self.run_owner.get(run_id) == user.get("id")

    async def broadcast(self, event: dict[str, Any]) -> None:
        if not self.clients:
            return
        run_id = event.get("run_id") or (event.get("run") or {}).get("id")
        payload = json.dumps(event)
        dead = []
        for ws, user in list(self.clients.items()):
            if not self.can_see(user, run_id):
                continue
            try:
                await ws.send_text(payload)
            except Exception:  # noqa: BLE001
                dead.append(ws)
        for ws in dead:
            self.clients.pop(ws, None)


class Recorder:
    """Server-side recording: both streams land in one stereo WAV (left = rep, right = customer).

    Frames are placed by their capture timestamp, so gaps become silence and the two sides stay
    aligned. Raw PCM is kept while the run is live (a reconnect appends), then wrapped as WAV.
    """

    FRAME_BYTES = 640

    def __init__(self, folder: Path):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)
        t0_file = folder / "t0"
        self.t0 = int(t0_file.read_text()) if t0_file.exists() else None
        self.files = {}
        for tag in ("A", "B"):
            path = folder / f"{tag}.pcm"
            self.files[tag] = open(path, "r+b" if path.exists() else "w+b")

    def write(self, tag: str, ts: int, pcm: bytes) -> None:
        f = self.files.get(tag)
        if f is None:
            return
        if self.t0 is None:
            self.t0 = ts
            (self.folder / "t0").write_text(str(ts))
        offset = max(0, (ts - self.t0) // FRAME_MS) * self.FRAME_BYTES
        f.seek(0, 2)
        size = f.tell()
        if offset > size:
            gap = offset - size
            if gap > 16_000 * 2 * 600:  # > 10 min jump: clock change, don't write a huge gap
                offset = size
            else:
                f.write(b"\x00" * gap)
        f.seek(offset)
        f.write(pcm)

    def finalize(self) -> str | None:
        import wave

        for f in self.files.values():
            f.flush()
            f.seek(0)
        a = array.array("h", self.files["A"].read())
        b = array.array("h", self.files["B"].read())
        for f in self.files.values():
            f.close()
        n = max(len(a), len(b))
        if n == 0:
            return None
        a.extend([0] * (n - len(a)))
        b.extend([0] * (n - len(b)))
        stereo = array.array("h", bytes(4 * n))
        stereo[0::2] = a
        stereo[1::2] = b
        out = self.folder / "call.wav"
        with wave.open(str(out), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(16_000)
            w.writeframes(stereo.tobytes())
        return str(out)

    def close_files(self) -> None:
        for f in self.files.values():
            try:
                f.close()
            except Exception:  # noqa: BLE001
                pass


@dataclass
class StreamState:
    tag: str
    stt: SttStream | None = None
    frame_ts: list[int] = field(default_factory=list)  # capture ts per frame of current STT session
    last_seq: int | None = None
    frames: int = 0
    gaps: int = 0          # frames missing according to the sequence numbers
    active_frames: int = 0
    peak_db: float = -120.0
    lat_final: list[float] = field(default_factory=list)
    lat_interim: list[float] = field(default_factory=list)
    stt_error: str | None = None
    # (capture_ts_ms, dBFS) for the last ~2 minutes, for per-utterance voice measures
    recent: deque = field(default_factory=lambda: deque(maxlen=6000))

    def audio_time_to_wall(self, t_s: float | None) -> int | None:
        """Map seconds-into-STT-session to the wall-clock capture time of that audio."""
        if t_s is None or not self.frame_ts:
            return None
        idx = min(max(int(t_s * 1000 // FRAME_MS), 0), len(self.frame_ts) - 1)
        return self.frame_ts[idx] + int(t_s * 1000 - idx * FRAME_MS)


class RunSession:
    def __init__(self, run_id: str, db: Database, hub: Hub, language: str | None,
                 rec_dir: Path | None = None, keyterms: list[str] | None = None):
        self.run_id = run_id
        self.keyterms = keyterms or []
        self.recorder: Recorder | None = None
        if rec_dir is not None:
            try:
                self.recorder = Recorder(rec_dir)
            except OSError as e:
                log.warning("run %s: cannot record on the server: %s", run_id[:8], e)
        self.db = db
        self.hub = hub
        self.language = language
        self.streams = {tag: StreamState(tag) for tag in STREAM_LABELS}
        self.cpu: list[float] = []
        self.battery_first: float | None = None
        self.battery_last: float | None = None
        self.last_telemetry: dict[str, Any] = {}
        self._tasks: list[asyncio.Task] = []
        self.closed = False
        self.jarvis = Jarvis(run_id, db, hub.broadcast, self.talk_stats)

    # ---- lifecycle ------------------------------------------------------
    async def open(self) -> None:
        for st in self.streams.values():
            await self._open_stt(st)
        self._tasks = [asyncio.create_task(self._levels_loop()),
                       asyncio.create_task(self._stats_loop())]

    async def _open_stt(self, st: StreamState) -> None:
        async def on_result(r: SttResult, st: StreamState = st) -> None:
            await self._on_result(st, r)

        async def on_error(msg: str, st: StreamState = st) -> None:
            st.stt_error = msg
            log.warning("[%s/%s] %s", self.run_id[:8], st.tag, msg)
            await self.hub.broadcast({"type": "stt_error", "run_id": self.run_id,
                                      "stream": st.tag, "message": msg})

        st.frame_ts = []
        try:
            st.stt = make_stream(on_result, on_error, self.language, self.keyterms)
            await st.stt.start()
            st.stt_error = None
        except Exception as e:  # noqa: BLE001 — keep capturing levels even if STT fails
            st.stt = None
            await on_error(f"could not start STT: {e}")

    async def close(self, status: str) -> dict[str, Any] | None:
        if self.closed:
            return self.db.get_run(self.run_id)
        self.closed = True
        for t in self._tasks:
            t.cancel()
        await asyncio.gather(*(st.stt.close() for st in self.streams.values() if st.stt),
                             return_exceptions=True)
        await self.jarvis.close()
        if self.recorder is not None:
            try:
                wav = await asyncio.to_thread(self.recorder.finalize)
                if wav:
                    self.db.update_run(self.run_id, {"rec_dir": str(Path(wav).parent)})
                    if status == "completed":  # no resume coming: drop the raw PCM
                        for tag in ("A", "B"):
                            (Path(wav).parent / f"{tag}.pcm").unlink(missing_ok=True)
            except Exception:  # noqa: BLE001
                log.exception("run %s: could not write the call recording", self.run_id[:8])
                self.recorder.close_files()
        run = self._finalize(status)
        await self.hub.broadcast({"type": "run_ended", "run": run})
        return run

    # ---- inbound ----------------------------------------------------------
    async def on_binary(self, data: bytes) -> None:
        if len(data) < HEADER_BYTES + 2:
            return
        tag = chr(data[0])
        st = self.streams.get(tag)
        if st is None:
            return
        ts, seq = struct.unpack_from("<QI", data, 1)
        pcm = data[HEADER_BYTES:]
        # desktop always sends 20 ms frames; tolerate other sizes but keep the index mapping per 20 ms
        n_frames = max(1, len(pcm) // FRAME_BYTES)
        if st.last_seq is not None and seq > st.last_seq + 1:
            st.gaps += seq - st.last_seq - 1
        st.last_seq = seq
        st.frames += n_frames
        for i in range(n_frames):
            st.frame_ts.append(ts + i * FRAME_MS)
        db = frame_dbfs(pcm)
        st.recent.append((ts, db))
        if self.recorder is not None:
            try:
                self.recorder.write(tag, ts, pcm)
            except OSError:
                log.exception("run %s: recording write failed; recording stopped", self.run_id[:8])
                self.recorder.close_files()
                self.recorder = None
        st.peak_db = max(st.peak_db, db)
        if db > ACTIVE_DB:
            st.active_frames += n_frames
        if st.stt is not None:
            await st.stt.send(pcm)

    def on_telemetry(self, data: dict[str, Any]) -> None:
        self.last_telemetry = data
        if isinstance(data.get("cpu_pct"), (int, float)):
            self.cpu.append(float(data["cpu_pct"]))
        if isinstance(data.get("battery_pct"), (int, float)):
            if self.battery_first is None:
                self.battery_first = float(data["battery_pct"])
            self.battery_last = float(data["battery_pct"])

    async def _on_result(self, st: StreamState, r: SttResult) -> None:
        recv = now_ms()
        t_end = st.audio_time_to_wall(r.word_end_s if r.word_end_s is not None else r.end_s)
        t_start = st.audio_time_to_wall(r.word_start_s if r.word_start_s is not None else r.start_s)
        latency = float(recv - t_end) if t_end is not None else None
        if latency is not None:
            (st.lat_final if r.is_final else st.lat_interim).append(latency)
            self.db.add_latency(self.run_id, st.tag, r.is_final, latency, recv)
        tid = None
        if r.is_final:
            tid = self.db.add_transcript(self.run_id, st.tag, r.text, t_start, t_end, recv, latency)
        await self.hub.broadcast({
            "type": "transcript", "run_id": self.run_id, "stream": st.tag, "id": tid,
            "speaker": STREAM_LABELS[st.tag], "text": r.text, "is_final": r.is_final,
            "t_start_ms": t_start, "t_end_ms": t_end, "received_ms": recv, "latency_ms": latency,
        })
        if tid is not None:
            self.jarvis.on_final(self._utterance(st, tid, r.text, t_start, t_end))

    def _utterance(self, st: StreamState, tid: int, text: str, t0: int | None, t1: int | None) -> Utterance:
        """Voice measures for one utterance: mean level of voiced frames, pace, cross-talk."""
        level = wpm = None
        overlap = False
        dur = 0.0
        if t0 is not None and t1 is not None and t1 > t0:
            dur = (t1 - t0) / 1000
            mine = [d for ts, d in st.recent if t0 <= ts <= t1 and d > ACTIVE_DB]
            if mine:
                level = round(sum(mine) / len(mine), 1)
            words = len(text.split())
            if dur >= 0.6:
                wpm = round(words / dur * 60, 0)
            other = self.streams["B" if st.tag == "A" else "A"]
            window = [d for ts, d in other.recent if t0 <= ts <= t1]
            if window:
                overlap = sum(1 for d in window if d > ACTIVE_DB) / len(window) > 0.3
        return Utterance(tid, st.tag, text, t0, round(dur, 2), level, wpm, overlap)

    def talk_stats(self) -> dict[str, Any]:
        a = self.streams["A"].active_frames * FRAME_MS / 1000
        b = self.streams["B"].active_frames * FRAME_MS / 1000
        total = a + b
        return {"rep_s": round(a, 1), "customer_s": round(b, 1),
                "rep_ratio": round(a / total, 2) if total else None}

    # ---- periodic dashboard events ---------------------------------------
    async def _levels_loop(self) -> None:
        while True:
            await asyncio.sleep(0.1)
            levels = {}
            for tag, st in self.streams.items():
                levels[tag] = round(st.peak_db, 1)
                st.peak_db = -120.0
            await self.hub.broadcast({"type": "levels", "run_id": self.run_id, "levels": levels})

    async def _stats_loop(self) -> None:
        while True:
            await asyncio.sleep(1.0)
            await self.hub.broadcast({"type": "stats", "run_id": self.run_id, **self.live_stats()})

    def live_stats(self) -> dict[str, Any]:
        per = {}
        for tag, st in self.streams.items():
            per[tag] = {
                "frames": st.frames,
                "gaps": st.gaps,
                "active_s": round(st.active_frames * FRAME_MS / 1000, 1),
                "latency_final_median_ms": _r(percentile(st.lat_final, 0.5)),
                "latency_final_worst_ms": _r(max(st.lat_final) if st.lat_final else None),
                "latency_interim_median_ms": _r(percentile(st.lat_interim, 0.5)),
                "finals": len(st.lat_final),
                "stt": st.stt.name if st.stt else None,
                "stt_error": st.stt_error,
            }
        all_final = [x for st in self.streams.values() for x in st.lat_final]
        return {
            "streams": per,
            "latency_median_ms": _r(percentile(all_final, 0.5)),
            "latency_worst_ms": _r(max(all_final) if all_final else None),
            "telemetry": self.last_telemetry,
            "talk": self.talk_stats(),
            "jarvis": self.jarvis.provider,
        }

    def _finalize(self, status: str) -> dict[str, Any] | None:
        run = self.db.get_run(self.run_id) or {}
        lat = self.db.latencies(self.run_id, final_only=True)
        lat_interim = self.db.latencies(self.run_id, final_only=False)
        ended = time.time()
        prev_drops = run.get("drops") or 0
        prev_stats = run.get("stats") or {}
        stats = {
            "segments": prev_stats.get("segments", []) + [self.live_stats()["streams"]],
            "latency_all_results_median_ms": _r(percentile(lat_interim, 0.5)),
        }
        prev_active = {"A": run.get("rep_active_s") or 0.0, "B": run.get("customer_active_s") or 0.0}
        fields: dict[str, Any] = {
            "status": status,
            "ended_at": ended,
            "duration_s": round(ended - run.get("created_at", ended), 1),
            "latency_median_ms": _r(percentile(lat, 0.5)),
            "latency_p95_ms": _r(percentile(lat, 0.95)),
            "latency_worst_ms": _r(max(lat) if lat else None),
            "drops": prev_drops + sum(st.gaps for st in self.streams.values()),
            "rep_active_s": round(prev_active["A"] + self.streams["A"].active_frames * FRAME_MS / 1000, 1),
            "customer_active_s": round(prev_active["B"] + self.streams["B"].active_frames * FRAME_MS / 1000, 1),
            "stats_json": json.dumps(stats),
        }
        if self.cpu:
            fields["cpu_avg"] = round(sum(self.cpu) / len(self.cpu), 1)
            fields["cpu_max"] = round(max(self.cpu), 1)
        if self.battery_first is not None and run.get("battery_start") is None:
            fields["battery_start"] = self.battery_first
        if self.battery_last is not None:
            fields["battery_end"] = self.battery_last
        self.db.update_run(self.run_id, fields)
        return self.db.get_run(self.run_id)


def _r(v: float | None) -> float | None:
    return None if v is None else round(v, 1)


class SessionManager:
    def __init__(self, db: Database, hub: Hub):
        self.db = db
        self.hub = hub
        self.active: dict[str, RunSession] = {}

    async def start(self, msg: dict[str, Any], user: dict[str, Any] | None = None) -> RunSession:
        """Handle a desktop `start` message: new run, or resume after a reconnect."""
        meta = msg.get("meta") or {}
        language = msg.get("language") or settings.deepgram_language
        run_id = msg.get("run_id")
        existing = self.db.get_run(run_id) if run_id else None
        if existing:
            old = self.active.pop(run_id, None)
            if old:
                await old.close("disconnected")
            self.db.update_run(run_id, {"status": "live", "ended_at": None,
                                        "reconnects": (existing.get("reconnects") or 0) + 1})
        else:
            run_id = run_id or str(uuid.uuid4())
            allowed = {"call_type", "route", "target_app", "target_pid", "capture_mode",
                       "mic_device", "laptop", "wav_rep", "wav_customer", "audio_output",
                       "phone_device", "codec", "phone_link_on"}
            fields = {k: v for k, v in meta.items() if k in allowed}
            fields["stt_provider"] = settings.stt_provider
            fields["language"] = language
            fields["jarvis_provider"] = resolve_provider()
            if user is not None:
                fields["rep_id"] = user["id"]
            if isinstance(msg.get("lead_id"), int):
                fields["lead_id"] = msg["lead_id"]
            self.db.create_run(run_id, fields)
        run = self.db.get_run(run_id) or {}
        self.hub.run_owner[run_id] = run.get("rep_id")
        rec_dir = settings.recordings_dir / run_id if settings.server_recording else None
        session = RunSession(run_id, self.db, self.hub, language, rec_dir, self._keyterms(run))
        self.active[run_id] = session
        await session.open()
        await self.hub.broadcast({"type": "run_started", "run": self.db.get_run(run_id),
                                  "resumed": bool(existing)})
        return session

    def _keyterms(self, run: dict[str, Any]) -> list[str]:
        """Company terms + this call's rep and customer names, so Deepgram spells them right."""
        terms = list(settings.deepgram_keyterms)
        try:
            if run.get("rep_id"):
                r = self.db.one("select name from users where id=?", (run["rep_id"],))
                if r and r["name"]:
                    terms += [r["name"], *r["name"].split()[:1]]
            if run.get("lead_id"):
                r = self.db.one("select name, company from leads where id=?", (run["lead_id"],))
                for v in (r or {}).values():
                    if v:
                        terms += [v, *v.split()[:1]]
        except Exception:  # noqa: BLE001 — names are a nice-to-have
            log.exception("keyterms lookup failed")
        return terms

    async def end(self, session: RunSession, status: str) -> dict[str, Any] | None:
        self.active.pop(session.run_id, None)
        return await session.close(status)
