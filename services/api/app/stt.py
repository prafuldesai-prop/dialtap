"""Streaming STT providers. One instance per audio stream (rep / customer).

Each provider gets 16 kHz mono PCM16 in 20 ms frames via `send()` and calls
`on_result(SttResult)` for every interim/final hypothesis.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import random
from dataclasses import dataclass
from typing import Awaitable, Callable
from urllib.parse import urlencode

from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import ConnectionClosed

from .config import SAMPLE_RATE, settings

log = logging.getLogger("stt")


@dataclass
class SttResult:
    text: str
    is_final: bool
    # seconds from the start of this STT session's audio
    start_s: float
    end_s: float
    # first/last word times, if the provider returns word timings
    word_start_s: float | None = None
    word_end_s: float | None = None


ResultCb = Callable[[SttResult], Awaitable[None]]
ErrorCb = Callable[[str], Awaitable[None]]


class SttStream:
    name = "base"

    def __init__(self, on_result: ResultCb, on_error: ErrorCb, language: str | None = None):
        self.on_result = on_result
        self.on_error = on_error
        self.language = language

    async def start(self) -> None: ...
    async def send(self, pcm: bytes) -> None: ...
    async def close(self) -> None: ...


class DeepgramStream(SttStream):
    """Deepgram live streaming over raw websockets (no SDK — fewer moving parts)."""

    name = "deepgram"
    URL = "wss://api.deepgram.com/v1/listen"

    def __init__(self, on_result: ResultCb, on_error: ErrorCb, language: str | None = None):
        super().__init__(on_result, on_error, language or settings.deepgram_language)
        self.ws: ClientConnection | None = None
        self._reader: asyncio.Task | None = None
        self._keepalive: asyncio.Task | None = None
        self._last_send = 0.0
        self._closing = False

    async def start(self) -> None:
        if not settings.deepgram_api_key:
            raise RuntimeError("DEEPGRAM_API_KEY is not set (put it in the repo-root .env)")
        params = {
            "model": settings.deepgram_model,
            "language": self.language,
            "encoding": "linear16",
            "sample_rate": SAMPLE_RATE,
            "channels": 1,
            "interim_results": "true",
            "punctuate": "true",
            "smart_format": "true",
            "endpointing": 300,
        }
        self.ws = await connect(
            f"{self.URL}?{urlencode(params)}",
            additional_headers={"Authorization": f"Token {settings.deepgram_api_key}"},
            max_size=None,
            open_timeout=10,
        )
        loop = asyncio.get_running_loop()
        self._last_send = loop.time()
        self._reader = asyncio.create_task(self._read())
        self._keepalive = asyncio.create_task(self._keepalive_loop())

    async def send(self, pcm: bytes) -> None:
        if self.ws is None or self._closing:
            return
        try:
            await self.ws.send(pcm)
            self._last_send = asyncio.get_running_loop().time()
        except ConnectionClosed as e:
            await self.on_error(f"deepgram connection closed while sending: {e}")
            self.ws = None

    async def _keepalive_loop(self) -> None:
        # Deepgram closes after ~10 s without audio; desktop streams continuously, this is a guard.
        while True:
            await asyncio.sleep(4)
            if self.ws is None or self._closing:
                return
            if asyncio.get_running_loop().time() - self._last_send > 4:
                with contextlib.suppress(ConnectionClosed):
                    await self.ws.send(json.dumps({"type": "KeepAlive"}))

    async def _read(self) -> None:
        assert self.ws is not None
        try:
            async for raw in self.ws:
                if isinstance(raw, bytes):
                    continue
                msg = json.loads(raw)
                mtype = msg.get("type")
                if mtype == "Results":
                    alt = (msg.get("channel", {}).get("alternatives") or [{}])[0]
                    text = (alt.get("transcript") or "").strip()
                    if not text:
                        continue
                    words = alt.get("words") or []
                    start = float(msg.get("start", 0.0))
                    dur = float(msg.get("duration", 0.0))
                    await self.on_result(SttResult(
                        text=text,
                        is_final=bool(msg.get("is_final")),
                        start_s=start,
                        end_s=start + dur,
                        word_start_s=float(words[0]["start"]) if words else None,
                        word_end_s=float(words[-1]["end"]) if words else None,
                    ))
                elif mtype == "Error" or "err_code" in msg:
                    await self.on_error(f"deepgram error: {msg}")
        except ConnectionClosed as e:
            if not self._closing:
                await self.on_error(f"deepgram connection closed: code={e.code} reason={e.reason}")
        except Exception as e:  # noqa: BLE001 — surface anything to the dashboard
            log.exception("deepgram reader crashed")
            await self.on_error(f"deepgram reader crashed: {e!r}")

    async def close(self) -> None:
        self._closing = True
        if self._keepalive:
            self._keepalive.cancel()
        if self.ws is not None:
            with contextlib.suppress(ConnectionClosed):
                await self.ws.send(json.dumps({"type": "CloseStream"}))
            # let Deepgram flush the last finals
            if self._reader:
                with contextlib.suppress(asyncio.TimeoutError, asyncio.CancelledError):
                    await asyncio.wait_for(self._reader, timeout=5)
            with contextlib.suppress(Exception):
                await self.ws.close()
        if self._reader and not self._reader.done():
            self._reader.cancel()


class MockStream(SttStream):
    """Offline stand-in: emits a fake utterance whenever it hears ~1 s of loud audio.

    Lets you test capture → API → dashboard without a Deepgram key (STT_PROVIDER=mock).
    """

    name = "mock"
    WORDS = "hello thanks for joining the call today let us talk about pricing and the next steps".split()

    def __init__(self, on_result: ResultCb, on_error: ErrorCb, language: str | None = None):
        super().__init__(on_result, on_error, language)
        self._frames = 0
        self._voiced = 0
        self._seg_start: int | None = None

    async def send(self, pcm: bytes) -> None:
        import array
        import math

        a = array.array("h", pcm)
        rms = math.sqrt(sum(s * s for s in a) / max(len(a), 1))
        loud = rms > 500
        idx = self._frames
        self._frames += 1
        if loud:
            if self._seg_start is None:
                self._seg_start = idx
            self._voiced += 1
        if self._seg_start is not None and (self._voiced >= 50 or (not loud and self._voiced > 10)):
            n = random.randint(3, 8)
            text = " ".join(random.choice(self.WORDS) for _ in range(n)).capitalize() + "."
            s = self._seg_start * 0.02
            e = idx * 0.02
            await self.on_result(SttResult(text, True, s, e, s, e))
            self._seg_start = None
            self._voiced = 0


def make_stream(on_result: ResultCb, on_error: ErrorCb, language: str | None = None) -> SttStream:
    provider = settings.stt_provider
    if provider == "deepgram":
        return DeepgramStream(on_result, on_error, language)
    if provider == "mock":
        return MockStream(on_result, on_error, language)
    if provider == "sarvam":
        raise RuntimeError("Sarvam provider is planned for the Hinglish tests but not wired yet")
    raise RuntimeError(f"unknown STT_PROVIDER={provider!r}")
