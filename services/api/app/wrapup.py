"""AI wrap-up after a call.

  draft_from_run: the call was recorded by DialTip → read the transcript (+ Jarvis reads and the
                  last rolling insight) and pre-fill the wrap-up form.
  read_note:      the rep logged a call by hand → tidy their note into the same structure and
                  judge whether there is a chance worth a follow-up.

Both return a WrapUp; the rep always confirms or edits it before it is saved.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from typing import Any, Literal

from pydantic import BaseModel, Field

from .config import settings
from .db import Database
from .jarvis import resolve_provider

log = logging.getLogger("wrapup")

Outcome = Literal["interested", "callback", "meeting_booked", "won", "not_interested", "do_not_call",
                  "wrong_number", "no_answer", "busy", "switched_off"]


class WrapUp(BaseModel):
    summary: str = Field(description="3-5 short sentences in plain English: who the customer is, what they need, what was agreed. No filler.")
    outcome: Outcome = Field(description="Best matching outcome of the call")
    interest: Literal["hot", "warm", "cold"] = Field(description="How likely the customer is to buy, judged from what they said and how")
    next_step: str = Field(description="The concrete next action for the rep, under 15 words, e.g. 'Send pricing PDF on WhatsApp, call Thursday'")
    followup_at: str | None = Field(description="When to follow up, as local ISO datetime YYYY-MM-DDTHH:MM, if the call implies one (customer named a day/time, asked for a callback, or showed interest). null if no follow-up makes sense")
    followup_reason: str | None = Field(description="Why this follow-up, under 12 words, quoting the customer if possible")
    buying_signals: list[str] = Field(description="0-3 short items")
    objections: list[str] = Field(description="0-3 short items")
    chance: bool = Field(description="true if there is a real chance of a sale worth chasing")


SYSTEM = """You help sales reps in India finish their call notes. Calls are in English, Hindi or Hinglish; always write in English.
Be factual: use only what was said. Never invent prices, dates or promises.
Today is {today} (local office time). Working days are Monday to Saturday, 10:00 to 19:00.
Resolve relative times ("kal", "tomorrow", "next week", "Thursday evening") into a concrete local datetime within working hours.
If the customer showed interest but named no time, suggest the next working day at 11:00."""


def _today() -> str:
    return dt.datetime.now().strftime("%A %d %B %Y, %H:%M")


async def _ask(prompt: str) -> WrapUp | None:
    import anthropic
    from anthropic import AsyncAnthropic

    client = AsyncAnthropic(max_retries=1, timeout=60.0)
    try:
        resp = await client.beta.messages.parse(
            model=settings.claude_model,
            max_tokens=8000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"effort": "low"},
            system=SYSTEM.format(today=_today()),
            messages=[{"role": "user", "content": prompt}],
            output_format=WrapUp,
        )
    except anthropic.APIError as e:
        log.warning("wrap-up failed: %s", e)
        return None
    finally:
        await client.close()
    if resp.stop_reason == "refusal":
        return None
    return resp.parsed_output


def _lead_context(lead: dict[str, Any] | None) -> str:
    if not lead:
        return "Lead: unknown caller"
    bits = [f"Lead: {lead.get('name')}"]
    for k in ("company", "city", "source"):
        if lead.get(k):
            bits.append(f"{k}: {lead[k]}")
    if lead.get("last_summary"):
        bits.append(f"previous call summary: {lead['last_summary']}")
    return " | ".join(bits)


async def draft_from_run(db: Database, run_id: str, lead: dict[str, Any] | None) -> dict[str, Any]:
    lines = db.transcripts(run_id)
    insights = db.insights(run_id)
    last = insights[-1] if insights else None
    if not lines:
        return {**_empty(), "summary": "", "note": "Nothing was transcribed in this call."}
    provider = resolve_provider()
    if provider != "claude":
        return _mock_from_insight(lines, last)
    text = "\n".join(
        f"{'Rep' if t['stream'] == 'A' else 'Customer'}: {t['text']}"
        + (f"  [{t['read']['emotion']}, sentiment {t['read']['sentiment']:+.1f}]" if t.get("read") else "")
        for t in lines[-400:])
    prompt = (f"{_lead_context(lead)}\n\nLast live read by Jarvis: {json.dumps(last) if last else 'none'}\n\n"
              f"Transcript (Rep = our salesperson, Customer = the prospect):\n{text}\n\nFill in the wrap-up.")
    parsed = await _ask(prompt)
    return _out(parsed) if parsed else {**_mock_from_insight(lines, last), "note": "AI unavailable; rough draft"}


async def read_note(note: str, outcome: str | None, lead: dict[str, Any] | None) -> dict[str, Any]:
    note = (note or "").strip()
    if not note:
        return _empty()
    if resolve_provider() != "claude":
        return _mock_note(note, outcome)
    prompt = (f"{_lead_context(lead)}\n\nThe rep took this call WITHOUT recording it"
              f"{f' and chose the outcome {outcome}' if outcome else ''}. Their note:\n\"\"\"{note}\"\"\"\n\n"
              "Turn the note into the wrap-up. Keep the rep's facts; tidy the wording.")
    parsed = await _ask(prompt)
    return _out(parsed) if parsed else {**_mock_note(note, outcome), "note": "AI unavailable; rough read"}


def _out(w: WrapUp) -> dict[str, Any]:
    d = w.model_dump()
    d["followup_ts"] = _parse_local(d.get("followup_at"))
    d["source"] = "claude"
    return d


def _parse_local(s: str | None) -> float | None:
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(s[:16]).timestamp()
    except ValueError:
        return None


def _empty() -> dict[str, Any]:
    return {"summary": "", "outcome": None, "interest": None, "next_step": "", "followup_at": None,
            "followup_ts": None, "followup_reason": None, "buying_signals": [], "objections": [],
            "chance": False, "source": "none"}


# ---- no Claude key: rough heuristics, labelled as such ----------------------------------------
def _mock_from_insight(lines: list[dict[str, Any]], last: dict[str, Any] | None) -> dict[str, Any]:
    from .crm import next_working_slot

    temp = (last or {}).get("deal_temperature") or "cool"
    interest = {"hot": "hot", "warm": "warm"}.get(temp, "cold")
    chance = interest in ("hot", "warm")
    cust = [t["text"] for t in lines if t["stream"] == "B"]
    ts = next_working_slot() if chance else None
    return {
        "summary": (last or {}).get("customer_state") or ("Customer said: " + " ".join(cust[:3]))[:400],
        "outcome": "interested" if chance else "not_interested" if temp == "cold" else "callback",
        "interest": interest, "next_step": (last or {}).get("next_best_line", "")[:120],
        "followup_at": dt.datetime.fromtimestamp(ts).strftime("%Y-%m-%dT%H:%M") if ts else None,
        "followup_ts": ts, "followup_reason": "rough read without Claude" if chance else None,
        "buying_signals": (last or {}).get("buying_signals", []), "objections": (last or {}).get("objections", []),
        "chance": chance, "source": "mock",
    }


def _mock_note(note: str, outcome: str | None) -> dict[str, Any]:
    from .crm import next_working_slot

    low = note.lower()
    positive = any(w in low for w in ("interested", "send", "price", "quote", "demo", "meeting", "call back",
                                      "callback", "tomorrow", "kal", "next week", "proposal", "whatsapp"))
    negative = any(w in low for w in ("not interested", "no need", "don't call", "already have", "busy"))
    chance = positive and not negative
    ts = next_working_slot() if chance else None
    return {
        "summary": note[:500], "outcome": outcome or ("interested" if chance else None),
        "interest": "warm" if chance else "cold", "next_step": "", "followup_ts": ts,
        "followup_at": dt.datetime.fromtimestamp(ts).strftime("%Y-%m-%dT%H:%M") if ts else None,
        "followup_reason": "keywords in the note (no Claude key)" if chance else None,
        "buying_signals": [], "objections": [], "chance": chance, "source": "mock",
    }
