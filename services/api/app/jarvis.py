"""Jarvis: live call understanding with Claude.

Speaker separation is physical (stream A = rep mic, stream B = customer audio), so every
utterance already knows who said it. Jarvis adds, per final utterance:
  - emotion, intensity, sentiment, intent and a short cue, using the words AND simple
    voice measurements (loudness, pace, overlap) the API computes from the audio;
and every few utterances a rolling read of the call:
  - customer state, deal temperature, buying signals, objections, risks,
    the next line the rep could say, and one coaching tip.

Providers: claude (ANTHROPIC_API_KEY), mock (heuristics, for demos without a key), off.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import random
import time
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, Field

from .config import STREAM_LABELS, settings
from .db import Database

log = logging.getLogger("jarvis")

Emotion = Literal[
    "neutral", "interested", "excited", "happy", "confident", "curious", "confused",
    "hesitant", "skeptical", "frustrated", "annoyed", "anxious", "disappointed", "rushed",
]
Intent = Literal[
    "question", "objection", "agreement", "buying_signal", "pricing", "commitment",
    "information", "request", "complaint", "small_talk", "other",
]


class UtteranceRead(BaseModel):
    emotion: Emotion = Field(description="Dominant emotion of the speaker in this utterance")
    intensity: float = Field(description="How strongly the emotion shows, 0.0 to 1.0")
    sentiment: float = Field(description="Attitude toward the deal or the other person, -1.0 (negative) to 1.0 (positive)")
    intent: Intent = Field(description="What the utterance is doing in the conversation")
    cue: str = Field(description="At most 8 words: the evidence for this read, e.g. 'asks twice about discount, slower pace'")


class CallRead(BaseModel):
    customer_state: str = Field(description="One sentence: where the customer's head is right now")
    customer_mood: Emotion
    deal_temperature: Literal["cold", "cool", "warm", "hot"]
    buying_signals: list[str] = Field(description="0-3 short items, each under 10 words, quoting or paraphrasing the customer")
    objections: list[str] = Field(description="0-3 short open objections or concerns, each under 10 words")
    risks: list[str] = Field(description="0-2 short risks to the deal, each under 10 words")
    next_best_line: str = Field(description="What the rep could say next, in the call's language mix, under 25 words")
    coaching: str = Field(description="One tip about the rep's tone, pace, talk ratio or listening, under 15 words")


UTTERANCE_SYSTEM = """You are Jarvis, an assistant that listens to live sales calls between a sales rep and a customer, often in India, in English, Hindi or Hinglish.

For the LAST utterance in the transcript, judge the speaker's emotion and intent.
Use both the words and the voice measurements given with each line:
- level_dbfs: loudness (about -30 is normal speech; louder than -18 is raised voice; quieter than -40 is soft or distant)
- wpm: speaking pace (120-160 is normal; above 190 is fast or rushed; below 100 is slow or hesitant)
- overlap: true if the other side was talking at the same time (interruption or cross-talk)
Speech-to-text can contain mistakes; read through obvious mis-recognitions.
Be calibrated: most lines are neutral or mildly positive. Only report strong emotion when the evidence supports it."""

CALL_SYSTEM = """You are Jarvis, a co-pilot whispering to a sales rep during a live call, often in India, in English, Hindi or Hinglish.
Read the transcript so far (Rep = the salesperson, Customer = the prospect) with per-line emotion reads and voice measurements, plus talk-time stats.
Give the rep a fast, honest read of the customer and one concrete next line. Be specific to what was actually said; never invent facts, prices or commitments that were not mentioned.
Write the next line in the same language mix the customer is using."""


@dataclass
class Utterance:
    id: int
    stream: str
    text: str
    t_start_ms: int | None
    duration_s: float
    level_dbfs: float | None
    wpm: float | None
    overlap: bool
    read: dict[str, Any] | None = None

    def line(self) -> str:
        who = STREAM_LABELS[self.stream].capitalize()
        meas = {
            "level_dbfs": None if self.level_dbfs is None else round(self.level_dbfs),
            "wpm": None if self.wpm is None else round(self.wpm),
            "overlap": self.overlap,
        }
        s = f"[{self.id}] {who}: {self.text}  {json.dumps(meas)}"
        if self.read:
            s += f"  read={self.read['emotion']}/{self.read['intent']}"
        return s


@dataclass
class Jarvis:
    run_id: str
    db: Database
    broadcast: Any  # async callable(dict)
    talk_stats: Any  # callable() -> dict
    provider: str = field(default_factory=lambda: resolve_provider())
    history: list[Utterance] = field(default_factory=list)
    _tasks: set[asyncio.Task] = field(default_factory=set)
    _sem: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(4))
    _since_insight: int = 0
    _last_insight: float = 0.0
    _insight_running: bool = False
    _client: Any = None

    def __post_init__(self) -> None:
        if self.provider == "claude":
            from anthropic import AsyncAnthropic

            self._client = AsyncAnthropic(max_retries=1, timeout=30.0)

    @property
    def enabled(self) -> bool:
        return self.provider in ("claude", "mock")

    # ---- inbound -----------------------------------------------------------------
    def on_final(self, utt: Utterance) -> None:
        if not self.enabled:
            return
        self.history.append(utt)
        self._spawn(self._read_utterance(utt))
        self._since_insight += 1
        quiet = time.monotonic() - self._last_insight
        due = quiet > 8 and (self._since_insight >= 3 or (quiet > 15 and self._since_insight > 0))
        if due and not self._insight_running and any(u.stream == "B" for u in self.history):
            self._insight_running = True
            self._since_insight = 0
            self._spawn(self._read_call())

    async def close(self) -> None:
        if self._tasks:
            await asyncio.wait(self._tasks, timeout=25)
        for t in self._tasks:
            t.cancel()
        if self._client is not None:
            with contextlib.suppress(Exception):
                await self._client.close()

    def _spawn(self, coro) -> None:
        t = asyncio.create_task(coro)
        self._tasks.add(t)
        t.add_done_callback(self._tasks.discard)

    # ---- per-utterance read ----------------------------------------------------------
    async def _read_utterance(self, utt: Utterance) -> None:
        async with self._sem:
            started = time.monotonic()
            try:
                if self.provider == "mock":
                    read = mock_utterance(utt)
                else:
                    context = "\n".join(u.line() for u in self.history[-12:] if u.id != utt.id)
                    prompt = (f"Earlier in the call:\n{context or '(start of call)'}\n\n"
                              f"Utterance to read:\n{utt.line()}")
                    parsed = await self._ask(UTTERANCE_SYSTEM, prompt, UtteranceRead, effort="low", max_tokens=4000)
                    if parsed is None:
                        return
                    read = parsed.model_dump()
                read["intensity"] = _clamp(read["intensity"], 0, 1)
                read["sentiment"] = _clamp(read["sentiment"], -1, 1)
            except Exception as e:  # noqa: BLE001 — Jarvis must never break capture
                await self._error(f"emotion read failed: {e}")
                return
            utt.read = read
            self.db.set_transcript_read(utt.id, read)
            await self.broadcast({
                "type": "emotion", "run_id": self.run_id, "transcript_id": utt.id,
                "stream": utt.stream, "read": read,
                "voice": {"level_dbfs": utt.level_dbfs, "wpm": utt.wpm, "overlap": utt.overlap},
                "took_ms": int((time.monotonic() - started) * 1000),
            })

    # ---- rolling call read ------------------------------------------------------------
    async def _read_call(self) -> None:
        started = time.monotonic()
        try:
            stats = self.talk_stats()
            if self.provider == "mock":
                insight = mock_call(self.history)
            else:
                transcript = "\n".join(u.line() for u in self.history[-60:])
                prompt = f"Talk-time so far: {json.dumps(stats)}\n\nTranscript:\n{transcript}"
                parsed = await self._ask(CALL_SYSTEM, prompt, CallRead, effort="medium", max_tokens=8000)
                if parsed is None:
                    return
                insight = parsed.model_dump()
            insight["talk"] = stats
            insight["upto_transcript_id"] = self.history[-1].id if self.history else None
            self.db.add_insight(self.run_id, insight)
            await self.broadcast({"type": "insight", "run_id": self.run_id, "insight": insight,
                                  "took_ms": int((time.monotonic() - started) * 1000)})
        except Exception as e:  # noqa: BLE001
            await self._error(f"call read failed: {e}")
        finally:
            self._last_insight = time.monotonic()
            self._insight_running = False

    async def _ask(self, system: str, prompt: str, schema: type[BaseModel], effort: str, max_tokens: int):
        import anthropic

        try:
            resp = await self._client.beta.messages.parse(
                model=settings.claude_model,
                max_tokens=max_tokens,
                # Server-side refusal fallback: if the model declines, the API retries on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                output_config={"effort": effort},
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                messages=[{"role": "user", "content": prompt}],
                output_format=schema,
            )
        except anthropic.AuthenticationError:
            await self._error("Claude rejected the API key (check ANTHROPIC_API_KEY)")
            self.provider = "off"
            return None
        except anthropic.RateLimitError:
            await self._error("Claude rate limit hit; skipping this read")
            return None
        except anthropic.APIStatusError as e:
            await self._error(f"Claude API error {e.status_code}: {e.message}")
            return None
        except anthropic.APIConnectionError:
            await self._error("cannot reach the Claude API")
            return None
        if resp.stop_reason == "refusal" or resp.parsed_output is None:
            log.info("claude returned no structured output (stop_reason=%s)", resp.stop_reason)
            return None
        return resp.parsed_output

    async def _error(self, msg: str) -> None:
        log.warning("[%s] %s", self.run_id[:8], msg)
        await self.broadcast({"type": "jarvis_error", "run_id": self.run_id, "message": msg})


def resolve_provider() -> str:
    p = settings.jarvis_provider
    if p in ("claude", "mock", "off"):
        return p
    return "claude" if settings.anthropic_api_key else "off"


def _clamp(v: Any, lo: float, hi: float) -> float:
    try:
        return max(lo, min(hi, float(v)))
    except (TypeError, ValueError):
        return 0.0


# ---- mock provider (no key): keyword heuristics, clearly labelled in the UI ----------------

_KEYWORDS: list[tuple[tuple[str, ...], str, str, float]] = [
    (("discount", "price", "pricing", "cost", "kitna", "dollars", "budget"), "curious", "pricing", 0.0),
    (("expensive", "too much", "mehenga", "not sure", "concern", "worried"), "skeptical", "objection", -0.4),
    (("great", "perfect", "badhiya", "love", "accha laga", "helpful", "liked"), "happy", "agreement", 0.6),
    (("send me", "proposal", "schedule", "next monday", "let's", "bhej"), "interested", "buying_signal", 0.5),
    (("security", "data", "stored", "where"), "anxious", "question", -0.1),
    (("?", "kya", "how", "what", "does"), "curious", "question", 0.1),
]


def mock_utterance(u: Utterance) -> dict[str, Any]:
    t = u.text.lower()
    for words, emo, intent, sent in _KEYWORDS:
        if any(w in t for w in words):
            break
    else:
        emo, intent, sent = "neutral", "information", 0.1
    if u.wpm and u.wpm > 190:
        emo = "rushed"
    if u.level_dbfs is not None and u.level_dbfs > -18 and sent < 0:
        emo = "frustrated"
    return {"emotion": emo, "intensity": round(random.uniform(0.35, 0.8), 2), "sentiment": sent,
            "intent": intent, "cue": "mock heuristic, no Claude key"}


def mock_call(history: list[Utterance]) -> dict[str, Any]:
    cust = [u for u in history if u.stream == "B"]
    reads = [u.read for u in cust if u.read]
    avg = sum(r["sentiment"] for r in reads) / len(reads) if reads else 0.0
    temp = "hot" if avg > 0.4 else "warm" if avg > 0.1 else "cool" if avg > -0.2 else "cold"
    sig = [u.text[:60] for u in cust if u.read and u.read["intent"] == "buying_signal"][-3:]
    obj = [u.text[:60] for u in cust if u.read and u.read["intent"] == "objection"][-3:]
    return {
        "customer_state": "Mock read: add ANTHROPIC_API_KEY for real analysis.",
        "customer_mood": reads[-1]["emotion"] if reads else "neutral",
        "deal_temperature": temp, "buying_signals": sig, "objections": obj, "risks": [],
        "next_best_line": "Summarise what you heard and confirm the next step.",
        "coaching": "Pause after questions and let the customer finish.",
    }
