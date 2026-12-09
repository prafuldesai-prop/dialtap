"""Sales team layer: leads, call logs, follow-ups, presence and per-rep stats.

Rules that keep follow-ups from slipping (agreed with the team):
  - Logging a call on a lead closes that lead's open follow-ups.
  - A follow-up date in the wrap-up form creates the next follow-up.
  - No date, but the call was flagged, or the rep or the AI judged it hot/warm, or the outcome
    is interested/callback/meeting → the system creates one for the next working day, 11:00.
  - No answer / busy / switched off → automatic retry in 3 hours, at most 3 tries in a row.
  - Won / not interested / wrong number / do-not-call close the lead: open follow-ups are cancelled.
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re
import time
from typing import Any

from fastapi import HTTPException

from .db import Database

OUTCOMES: dict[str, dict[str, Any]] = {
    "no_answer": {"label": "No answer", "connected": False},
    "busy": {"label": "Busy", "connected": False},
    "switched_off": {"label": "Switched off / unreachable", "connected": False},
    "wrong_number": {"label": "Wrong number", "connected": False},
    "interested": {"label": "Interested", "connected": True},
    "callback": {"label": "Call back later", "connected": True},
    "meeting_booked": {"label": "Meeting / demo booked", "connected": True},
    "won": {"label": "Deal won", "connected": True},
    "not_interested": {"label": "Not interested", "connected": True},
    "do_not_call": {"label": "Do not call", "connected": True},
}
NOT_CONNECTED = {"no_answer", "busy", "switched_off"}
OUTCOME_STATUS = {
    "wrong_number": "invalid", "interested": "interested", "callback": "follow_up",
    "meeting_booked": "meeting", "won": "won", "not_interested": "lost", "do_not_call": "dnc",
}
LEAD_STATUSES = {
    "new": "New", "attempted": "Attempted", "interested": "Interested", "follow_up": "Follow-up",
    "meeting": "Meeting", "won": "Won", "lost": "Not interested", "invalid": "Wrong number",
    "dnc": "Do not call",
}
CLOSED = {"won", "lost", "invalid", "dnc"}
OPEN_PIPELINE = {"interested", "follow_up", "meeting"}
NO_DIALTIP_REASONS = {
    "away_from_desk": "Away from my desk",
    "customer_called_mobile": "Customer called my mobile",
    "whatsapp_on_phone": "WhatsApp call on my phone",
    "app_issue": "DialTip / laptop issue",
    "forgot": "Forgot to start DialTip",
    "other": "Other",
}
MAX_RETRIES = 3
RETRY_AFTER_S = 3 * 3600
WORK_START_H, WORK_END_H, FOLLOWUP_H = 10, 19, 11


# ---- time helpers (server local time = office time) ----------------------------------------
def day_bounds(day: str | None = None) -> tuple[float, float]:
    d = dt.date.fromisoformat(day) if day else dt.date.today()
    start = dt.datetime.combine(d, dt.time.min)
    return start.timestamp(), (start + dt.timedelta(days=1)).timestamp()


def next_working_slot(after: float | None = None, hour: int = FOLLOWUP_H) -> float:
    """Next working day (Mon-Sat) at `hour`:00."""
    base = dt.datetime.fromtimestamp(after or time.time())
    d = base.date() + dt.timedelta(days=1)
    while d.weekday() == 6:  # Sunday
        d += dt.timedelta(days=1)
    return dt.datetime.combine(d, dt.time(hour)).timestamp()


def retry_slot(now: float | None = None) -> float:
    now = now or time.time()
    t = now + RETRY_AFTER_S
    end = dt.datetime.fromtimestamp(now).replace(hour=WORK_END_H, minute=0, second=0).timestamp()
    if t > end or dt.datetime.fromtimestamp(now).weekday() == 6:
        return next_working_slot(now, WORK_START_H + 1)
    return t


def norm_phone(phone: str | None) -> str | None:
    digits = re.sub(r"\D", "", phone or "")
    return digits[-10:] if len(digits) >= 6 else None


class Crm:
    def __init__(self, db: Database):
        self.db = db

    # ---- access --------------------------------------------------------------------------
    def lead_for(self, user: dict[str, Any], lead_id: int) -> dict[str, Any]:
        lead = self.db.one("SELECT * FROM leads WHERE id = ?", (lead_id,))
        if not lead:
            raise HTTPException(404, "lead not found")
        if user["role"] != "admin" and lead["owner_id"] != user["id"]:
            raise HTTPException(403, "this lead belongs to another rep")
        return lead

    # ---- leads ---------------------------------------------------------------------------
    def create_lead(self, user: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
        name = (body.get("name") or "").strip()
        phone = (body.get("phone") or "").strip() or None
        if not name and not phone:
            raise HTTPException(400, "a lead needs a name or a phone number")
        pn = norm_phone(phone)
        if pn:
            dup = self.db.one("SELECT id, name, owner_id FROM leads WHERE phone_norm = ?", (pn,))
            if dup:
                raise HTTPException(409, json.dumps({"message": "a lead with this phone number exists",
                                                     "lead_id": dup["id"], "name": dup["name"]}))
        owner = body.get("owner_id") if user["role"] == "admin" else user["id"]
        now = time.time()
        lid = self.db.insert("leads", {
            "name": name or phone, "phone": phone, "phone_norm": pn,
            "company": body.get("company"), "email": body.get("email"), "city": body.get("city"),
            "source": body.get("source") or ("Added by rep" if user["role"] != "admin" else None),
            "notes": body.get("notes"), "owner_id": owner, "status": "new",
            "created_at": now, "updated_at": now,
        })
        return self.lead_detail(user, lid)

    def update_lead(self, user: dict[str, Any], lead_id: int, body: dict[str, Any]) -> dict[str, Any]:
        self.lead_for(user, lead_id)
        editable = {"name", "phone", "company", "email", "city", "notes", "temperature", "flagged"}
        if user["role"] == "admin":
            editable |= {"owner_id", "status", "source"}
        fields = {k: v for k, v in body.items() if k in editable}
        if "status" in fields and fields["status"] not in LEAD_STATUSES:
            raise HTTPException(400, "unknown status")
        if "phone" in fields:
            fields["phone_norm"] = norm_phone(fields["phone"])
        if fields.get("owner_id") is not None:
            self._check_rep(fields["owner_id"])
            # open follow-ups move with the lead
            self.db.execute("UPDATE followups SET rep_id = ? WHERE lead_id = ? AND status = 'open'",
                            (fields["owner_id"], lead_id))
        if fields.get("status") in CLOSED:
            self._cancel_open(lead_id)
        fields["updated_at"] = time.time()
        self.db.update("leads", lead_id, fields)
        return self.lead_detail(user, lead_id)

    def _check_rep(self, user_id: int) -> None:
        if not self.db.one("SELECT id FROM users WHERE id = ? AND active = 1", (user_id,)):
            raise HTTPException(400, "no active user with that id")

    def assign(self, lead_ids: list[int], owner_id: int | None, round_robin: list[int] | None) -> int:
        if not lead_ids:
            return 0
        reps = round_robin or ([owner_id] if owner_id is not None else [])
        for r in reps:
            self._check_rep(r)
        now = time.time()
        known = {r["id"] for r in self.db.query(
            f"SELECT id FROM leads WHERE id IN ({','.join('?' for _ in lead_ids)})", lead_ids)}
        lead_ids = [x for x in lead_ids if x in known]
        for i, lid in enumerate(lead_ids):
            owner = reps[i % len(reps)] if reps else None
            self.db.execute("UPDATE leads SET owner_id = ?, updated_at = ? WHERE id = ?", (owner, now, lid))
            if owner is not None:
                self.db.execute("UPDATE followups SET rep_id = ? WHERE lead_id = ? AND status = 'open'",
                                (owner, lid))
        return len(lead_ids)

    def list_leads(self, user: dict[str, Any], q: str | None = None, status: str | None = None,
                   owner_id: int | None = None, source: str | None = None, temperature: str | None = None,
                   flagged: bool | None = None, unassigned: bool = False, limit: int = 200,
                   offset: int = 0) -> dict[str, Any]:
        where, args = [], []
        if user["role"] != "admin":
            where.append("l.owner_id = ?")
            args.append(user["id"])
        elif unassigned:
            where.append("l.owner_id IS NULL")
        elif owner_id is not None:
            where.append("l.owner_id = ?")
            args.append(owner_id)
        if status:
            st = status.split(",")
            where.append(f"l.status IN ({','.join('?' for _ in st)})")
            args += st
        if source:
            where.append("l.source = ?")
            args.append(source)
        if temperature:
            where.append("l.temperature = ?")
            args.append(temperature)
        if flagged:
            where.append("l.flagged = 1")
        if q:
            like = f"%{q.strip()}%"
            pn = norm_phone(q)
            where.append("(l.name LIKE ? OR l.company LIKE ? OR l.phone LIKE ? OR l.city LIKE ?"
                         + (" OR l.phone_norm LIKE ?" if pn else "") + ")")
            args += [like, like, like, like] + ([f"%{pn}%"] if pn else [])
        w = f"WHERE {' AND '.join(where)}" if where else ""
        total = self.db.scalar(f"SELECT COUNT(*) FROM leads l {w}", args)
        rows = self.db.query(
            f"""SELECT l.*, u.name AS owner_name,
                   (SELECT MIN(f.due_at) FROM followups f WHERE f.lead_id = l.id AND f.status = 'open') AS next_followup_at,
                   (SELECT COUNT(*) FROM calls c WHERE c.lead_id = l.id) AS call_count
                FROM leads l LEFT JOIN users u ON u.id = l.owner_id {w}
                ORDER BY l.updated_at DESC LIMIT ? OFFSET ?""",
            [*args, limit, offset])
        return {"total": total, "leads": [_lead_out(r) for r in rows]}

    def sources(self) -> list[str]:
        return [r["source"] for r in self.db.query(
            "SELECT DISTINCT source FROM leads WHERE source IS NOT NULL ORDER BY source")]

    def lead_detail(self, user: dict[str, Any], lead_id: int) -> dict[str, Any]:
        self.lead_for(user, lead_id)
        lead = self.db.one(
            """SELECT l.*, u.name AS owner_name,
                  (SELECT MIN(f.due_at) FROM followups f WHERE f.lead_id = l.id AND f.status = 'open') AS next_followup_at,
                  (SELECT COUNT(*) FROM calls c WHERE c.lead_id = l.id) AS call_count
               FROM leads l LEFT JOIN users u ON u.id = l.owner_id WHERE l.id = ?""", (lead_id,))
        calls = self.db.query(
            """SELECT c.*, u.name AS rep_name FROM calls c JOIN users u ON u.id = c.rep_id
               WHERE c.lead_id = ? ORDER BY c.call_at DESC""", (lead_id,))
        followups = self.db.query(
            """SELECT f.*, u.name AS rep_name FROM followups f JOIN users u ON u.id = f.rep_id
               WHERE f.lead_id = ? ORDER BY f.due_at DESC""", (lead_id,))
        return {**_lead_out(lead), "calls": [_call_out(c) for c in calls], "followups": followups}  # type: ignore[arg-type]

    # ---- import --------------------------------------------------------------------------
    FIELD_ALIASES = {
        "name": ["name", "full name", "contact", "contact name", "customer", "customer name", "lead", "lead name", "person"],
        "phone": ["phone", "mobile", "mobile no", "mobile number", "phone number", "contact number", "number", "cell", "whatsapp", "phone no"],
        "company": ["company", "company name", "organisation", "organization", "business", "firm"],
        "email": ["email", "e-mail", "email id", "mail"],
        "city": ["city", "location", "town", "place", "area"],
        "notes": ["notes", "note", "remarks", "remark", "comments", "comment", "requirement", "description"],
        "source": ["source", "lead source", "campaign"],
    }

    @staticmethod
    def read_table(filename: str, data: bytes) -> tuple[list[str], list[list[str]]]:
        name = filename.lower()
        if name.endswith((".xlsx", ".xlsm")):
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            ws = wb.worksheets[0]
            rows = [["" if v is None else str(v).strip() for v in r] for r in ws.iter_rows(values_only=True)]
        elif name.endswith((".csv", ".txt")):
            text = data.decode("utf-8-sig", errors="replace")
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t") if text.strip() else csv.excel
            rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text), dialect)]
        else:
            raise HTTPException(400, "upload a .csv or .xlsx file")
        rows = [r for r in rows if any(c for c in r)]
        if not rows:
            raise HTTPException(400, "the file is empty")
        headers = [h or f"Column {i + 1}" for i, h in enumerate(rows[0])]
        body = [r + [""] * (len(headers) - len(r)) for r in rows[1:]]
        return headers, body

    def guess_mapping(self, headers: list[str]) -> dict[str, str | None]:
        out: dict[str, str | None] = {}
        low = {h.lower().strip(): h for h in headers}
        for field, aliases in self.FIELD_ALIASES.items():
            out[field] = next((low[a] for a in aliases if a in low), None)
            if out[field] is None:  # partial match, e.g. "Mobile No."
                out[field] = next((h for h in headers if any(a in h.lower() for a in aliases[:3])), None)
        return out

    def import_rows(self, headers: list[str], rows: list[list[str]], mapping: dict[str, str | None],
                    source: str | None, owner_id: int | None, round_robin: list[int] | None) -> dict[str, Any]:
        idx = {f: headers.index(c) for f, c in mapping.items() if c and c in headers}
        if "phone" not in idx and "name" not in idx:
            raise HTTPException(400, "map at least the name or the phone column")
        reps = round_robin or ([owner_id] if owner_id is not None else [])
        for r in reps:
            self._check_rep(r)
        existing = {r["phone_norm"] for r in self.db.query("SELECT phone_norm FROM leads WHERE phone_norm IS NOT NULL")}
        mapped_cols = set(idx.values())
        added, dups, skipped = 0, 0, 0
        now = time.time()
        batch = []
        for row in rows:
            get = lambda f: (row[idx[f]].strip() if f in idx and idx[f] < len(row) else "") or None  # noqa: E731
            name, phone = get("name"), get("phone")
            if phone and phone.endswith(".0"):  # Excel numbers
                phone = phone[:-2]
            if not name and not phone:
                skipped += 1
                continue
            pn = norm_phone(phone)
            if pn and pn in existing:
                dups += 1
                continue
            if pn:
                existing.add(pn)
            extra = {headers[i]: row[i] for i in range(len(headers)) if i not in mapped_cols and i < len(row) and row[i]}
            owner = reps[added % len(reps)] if reps else None
            batch.append((name or phone, phone, pn, get("company"), get("email"), get("city"),
                          get("source") or source, get("notes"), json.dumps(extra) if extra else None,
                          owner, "new", now, now))
            added += 1
        if batch:
            self.db.executemany(
                "INSERT INTO leads (name, phone, phone_norm, company, email, city, source, notes, extra_json,"
                " owner_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", batch)
        return {"added": added, "duplicates": dups, "skipped": skipped}

    # ---- calls ---------------------------------------------------------------------------
    def log_call(self, user: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
        lead = self.lead_for(user, int(body.get("lead_id") or 0))
        outcome = body.get("outcome")
        if outcome not in OUTCOMES:
            raise HTTPException(400, f"outcome must be one of {sorted(OUTCOMES)}")
        interest = body.get("interest") or None
        if interest not in (None, "hot", "warm", "cold"):
            raise HTTPException(400, "interest must be hot, warm or cold")
        run_id = body.get("run_id") or None
        now = time.time()
        call_at = float(body.get("call_at") or now)
        duration = body.get("duration_s")
        sentiment = None
        if run_id:
            run = self.db.get_run(run_id)
            if not run:
                raise HTTPException(400, "unknown recording (run_id)")
            if self.db.one("SELECT id FROM calls WHERE run_id = ?", (run_id,)):
                raise HTTPException(409, "this recording is already logged")
            duration = duration or run.get("duration_s")
            call_at = run.get("created_at") or call_at
            sentiment = self.run_sentiment(run_id)
            self.db.update_run(run_id, {"lead_id": lead["id"], "rep_id": user["id"]})
        elif not body.get("no_dialtip_reason") and outcome not in NOT_CONNECTED:
            raise HTTPException(400, "say why DialTip was not used for this call")
        flagged = 1 if body.get("flagged") else 0
        connected = OUTCOMES[outcome]["connected"]
        cid = self.db.insert("calls", {
            "lead_id": lead["id"], "rep_id": user["id"], "run_id": run_id,
            "mode": "dialtip" if run_id else "manual",
            "direction": body.get("direction") if body.get("direction") in ("incoming", "outgoing") else "outgoing",
            "outcome": outcome, "connected": int(connected), "interest": interest,
            "summary": (body.get("summary") or "").strip() or None,
            "next_step": (body.get("next_step") or "").strip() or None,
            "flagged": flagged, "no_dialtip_reason": None if run_id else body.get("no_dialtip_reason"),
            "duration_s": float(duration) if duration else None, "call_at": call_at, "created_at": now,
            "ai_json": json.dumps(body["ai"]) if body.get("ai") else None,
            "customer_sentiment": sentiment,
        })

        # 1. this call answers every open follow-up on the lead
        self.db.execute(
            "UPDATE followups SET status = 'done', done_at = ?, done_call_id = ? WHERE lead_id = ? AND status = 'open'",
            (now, cid, lead["id"]))

        # 2. lead status
        attempts = 0 if connected else (lead["attempts"] or 0) + (1 if outcome in NOT_CONNECTED else 0)
        status = OUTCOME_STATUS.get(outcome)
        if status is None:  # not connected: keep a warm lead warm
            status = "attempted" if lead["status"] in ("new", "attempted") else lead["status"]
        ai_temp = (body.get("ai") or {}).get("interest")
        lead_fields: dict[str, Any] = {
            "status": status, "attempts": attempts, "last_contact_at": call_at, "last_outcome": outcome,
            "updated_at": now,
        }
        if interest:
            lead_fields["temperature"] = interest
        if connected and body.get("summary"):
            lead_fields["last_summary"] = body["summary"].strip()[:500]
        if flagged:
            lead_fields["flagged"] = 1
        if status in CLOSED:
            lead_fields["flagged"] = 0
        self.db.update("leads", lead["id"], lead_fields)

        # 3. next follow-up
        followup = None
        if status not in CLOSED:
            due, source, note = None, None, (body.get("followup_note") or "").strip() or None
            if body.get("followup_at"):
                due = float(body["followup_at"])
                source = body.get("followup_source") if body.get("followup_source") in ("ai", "rep") else "rep"
            elif outcome in NOT_CONNECTED:
                if attempts < MAX_RETRIES:
                    due, source = retry_slot(now), "retry"
                    note = note or f"Try {attempts + 1} of {MAX_RETRIES}: {OUTCOMES[outcome]['label'].lower()} last time"
            else:
                reason = None
                if flagged:
                    reason, source = "flagged as a chance", "flag"
                elif interest in ("hot", "warm"):
                    reason, source = f"rep marked it {interest}", "rep"
                elif ai_temp in ("hot", "warm"):
                    reason, source = f"AI read the call as {ai_temp}", "ai"
                elif outcome in ("interested", "callback", "meeting_booked"):
                    reason, source = OUTCOMES[outcome]["label"].lower(), "rep"
                if reason:
                    due = next_working_slot(now)
                    note = note or (body.get("next_step") or "").strip() or f"Follow up: {reason}"
            if due:
                fid = self.db.insert("followups", {
                    "lead_id": lead["id"], "rep_id": lead["owner_id"] or user["id"], "due_at": due,
                    "note": note, "source": source, "status": "open", "created_at": now,
                    "created_by_call": cid,
                })
                followup = self.db.one("SELECT * FROM followups WHERE id = ?", (fid,))
        call = self.db.one("SELECT c.*, u.name AS rep_name FROM calls c JOIN users u ON u.id = c.rep_id WHERE c.id = ?", (cid,))
        return {"call": _call_out(call), "followup": followup}  # type: ignore[arg-type]

    def run_sentiment(self, run_id: str) -> float | None:
        vals = []
        for t in self.db.transcripts(run_id):
            if t["stream"] == "B" and t.get("read"):
                try:
                    vals.append(float(t["read"]["sentiment"]))
                except (KeyError, TypeError, ValueError):
                    pass
        return round(sum(vals) / len(vals), 2) if vals else None

    def call_detail(self, user: dict[str, Any], call_id: int) -> dict[str, Any]:
        c = self.db.one(
            """SELECT c.*, u.name AS rep_name, l.name AS lead_name, l.company AS lead_company, l.phone AS lead_phone
               FROM calls c JOIN users u ON u.id = c.rep_id JOIN leads l ON l.id = c.lead_id WHERE c.id = ?""",
            (call_id,))
        if not c:
            raise HTTPException(404, "call not found")
        if user["role"] != "admin" and c["rep_id"] != user["id"]:
            raise HTTPException(403, "not your call")
        out = _call_out(c)
        if c["run_id"]:
            out["run"] = self.db.get_run(c["run_id"])
            out["transcript"] = self.db.transcripts(c["run_id"])
            ins = self.db.insights(c["run_id"])
            out["insight"] = ins[-1] if ins else None
        return out

    def list_calls(self, user: dict[str, Any], rep_id: int | None, day: str | None, days: int = 1,
                   lead_id: int | None = None, limit: int = 300) -> list[dict[str, Any]]:
        where, args = [], []
        if user["role"] != "admin":
            where.append("c.rep_id = ?")
            args.append(user["id"])
        elif rep_id is not None:
            where.append("c.rep_id = ?")
            args.append(rep_id)
        if lead_id is not None:
            where.append("c.lead_id = ?")
            args.append(lead_id)
        if day or lead_id is None:
            start, end = day_bounds(day)
            start -= (max(days, 1) - 1) * 86400
            where.append("c.call_at >= ? AND c.call_at < ?")
            args += [start, end]
        rows = self.db.query(
            f"""SELECT c.*, u.name AS rep_name, l.name AS lead_name, l.company AS lead_company
                FROM calls c JOIN users u ON u.id = c.rep_id JOIN leads l ON l.id = c.lead_id
                WHERE {' AND '.join(where) or '1'} ORDER BY c.call_at DESC LIMIT ?""", [*args, limit])
        return [_call_out(r) for r in rows]

    def coach(self, user: dict[str, Any], call_id: int, note: str) -> dict[str, Any]:
        if not self.db.one("SELECT id FROM calls WHERE id = ?", (call_id,)):
            raise HTTPException(404, "call not found")
        self.db.update("calls", call_id, {"coach_note": note.strip() or None, "coach_note_at": time.time()})
        return self.call_detail(user, call_id)

    # ---- follow-ups ----------------------------------------------------------------------
    def followups(self, user: dict[str, Any], scope: str = "open", rep_id: int | None = None) -> list[dict[str, Any]]:
        where, args = ["f.status = 'open'"], []
        if user["role"] != "admin":
            where.append("f.rep_id = ?")
            args.append(user["id"])
        elif rep_id is not None:
            where.append("f.rep_id = ?")
            args.append(rep_id)
        now = time.time()
        _, end = day_bounds()
        if scope == "overdue":
            where.append("f.due_at < ?")
            args.append(now)
        elif scope == "today":
            where.append("f.due_at < ?")
            args.append(end)
        elif scope == "upcoming":
            where.append("f.due_at >= ?")
            args.append(end)
        elif scope == "done":
            where[0] = "f.status IN ('done', 'cancelled')"
        return self.db.query(
            f"""SELECT f.*, u.name AS rep_name, l.name AS lead_name, l.company AS lead_company, l.phone AS lead_phone,
                   l.status AS lead_status, l.temperature AS lead_temperature, l.flagged AS lead_flagged,
                   l.last_summary AS lead_last_summary
                FROM followups f JOIN users u ON u.id = f.rep_id JOIN leads l ON l.id = f.lead_id
                WHERE {' AND '.join(where)} ORDER BY f.due_at {'DESC' if scope == 'done' else 'ASC'} LIMIT 500""", args)

    def create_followup(self, user: dict[str, Any], body: dict[str, Any]) -> dict[str, Any]:
        lead = self.lead_for(user, int(body.get("lead_id") or 0))
        due = float(body.get("due_at") or 0)
        if not due:
            raise HTTPException(400, "due_at is required")
        fid = self.db.insert("followups", {
            "lead_id": lead["id"], "rep_id": lead["owner_id"] or user["id"], "due_at": due,
            "note": body.get("note"), "source": "admin" if user["role"] == "admin" else "rep",
            "status": "open", "created_at": time.time(),
        })
        if body.get("flag"):
            self.db.update("leads", lead["id"], {"flagged": 1, "updated_at": time.time()})
        return self.db.one("SELECT * FROM followups WHERE id = ?", (fid,))  # type: ignore[return-value]

    def update_followup(self, user: dict[str, Any], fid: int, body: dict[str, Any]) -> dict[str, Any]:
        f = self.db.one("SELECT * FROM followups WHERE id = ?", (fid,))
        if not f:
            raise HTTPException(404, "follow-up not found")
        if user["role"] != "admin" and f["rep_id"] != user["id"]:
            raise HTTPException(403, "not your follow-up")
        fields: dict[str, Any] = {}
        if body.get("due_at"):
            reason = (body.get("reason") or "").strip()
            if user["role"] != "admin" and not reason:
                raise HTTPException(400, "give a reason to reschedule")
            fields.update({"due_at": float(body["due_at"]), "reschedules": f["reschedules"] + 1,
                           "reschedule_reason": reason or None})
        if "note" in body:
            fields["note"] = body["note"]
        if body.get("status") in ("cancelled", "done"):
            fields.update({"status": body["status"], "done_at": time.time()})
        self.db.update("followups", fid, fields)
        return self.db.one("SELECT * FROM followups WHERE id = ?", (fid,))  # type: ignore[return-value]

    # ---- presence ------------------------------------------------------------------------
    def heartbeat(self, user_id: int, capturing: bool) -> None:
        minute = int(time.time() // 60)
        self.db.execute(
            "INSERT INTO presence (user_id, minute, capturing) VALUES (?, ?, ?)"
            " ON CONFLICT(user_id, minute) DO UPDATE SET capturing = MAX(capturing, excluded.capturing)",
            (user_id, minute, int(capturing)))

    # ---- rep home ------------------------------------------------------------------------
    def my_day(self, user: dict[str, Any]) -> dict[str, Any]:
        now = time.time()
        fus = self.followups(user, "today")
        new = self.db.query(
            """SELECT l.*, NULL AS owner_name, NULL AS next_followup_at, 0 AS call_count FROM leads l
               WHERE l.owner_id = ? AND l.status = 'new' ORDER BY l.created_at LIMIT 100""", (user["id"],))
        no_next = self.db.query(
            f"""SELECT l.*, NULL AS owner_name, NULL AS next_followup_at,
                   (SELECT COUNT(*) FROM calls c WHERE c.lead_id = l.id) AS call_count
                FROM leads l WHERE l.owner_id = ? AND l.status NOT IN ({','.join('?' for _ in CLOSED)})
                  AND (l.status IN ('interested','follow_up','meeting') OR l.temperature IN ('hot','warm') OR l.flagged = 1)
                  AND NOT EXISTS (SELECT 1 FROM followups f WHERE f.lead_id = l.id AND f.status = 'open')
                ORDER BY l.updated_at DESC LIMIT 50""", (user["id"], *CLOSED))
        upcoming = self.followups(user, "upcoming")[:20]
        return {
            "overdue": [f for f in fus if f["due_at"] < now],
            "due_today": [f for f in fus if f["due_at"] >= now],
            "new_leads": [_lead_out(r) for r in new],
            "no_next_step": [_lead_out(r) for r in no_next],
            "upcoming": upcoming,
            "stats": self.rep_stats(user["id"]),
            "new_count": self.db.scalar("SELECT COUNT(*) FROM leads WHERE owner_id = ? AND status = 'new'", (user["id"],)),
        }

    # ---- stats ---------------------------------------------------------------------------
    def rep_stats(self, rep_id: int, day: str | None = None, days: int = 1) -> dict[str, Any]:
        start, end = day_bounds(day)
        start -= (max(days, 1) - 1) * 86400
        calls = self.db.query("SELECT * FROM calls WHERE rep_id = ? AND call_at >= ? AND call_at < ?",
                              (rep_id, start, end))
        connected = [c for c in calls if c["connected"]]
        dialtip = [c for c in calls if c["mode"] == "dialtip"]
        by_outcome: dict[str, int] = {}
        for c in calls:
            by_outcome[c["outcome"]] = by_outcome.get(c["outcome"], 0) + 1
        sentiments = [c["customer_sentiment"] for c in calls if c["customer_sentiment"] is not None]
        talk = sum(c["duration_s"] or 0 for c in connected)
        runs = self.db.query(
            "SELECT rep_active_s, customer_active_s FROM runs WHERE rep_id = ? AND created_at >= ? AND created_at < ?",
            (rep_id, start, end))
        rep_s = sum(r["rep_active_s"] or 0 for r in runs)
        cust_s = sum(r["customer_active_s"] or 0 for r in runs)
        minutes = self.db.query("SELECT minute, capturing FROM presence WHERE user_id = ? AND minute >= ? AND minute < ?",
                                (rep_id, int(start // 60), int(end // 60)))
        last_seen = self.db.scalar("SELECT MAX(minute) FROM presence WHERE user_id = ?", (rep_id,))
        now = time.time()
        overdue = self.db.scalar("SELECT COUNT(*) FROM followups WHERE rep_id = ? AND status = 'open' AND due_at < ?",
                                 (rep_id, now))
        due_today = self.db.scalar(
            "SELECT COUNT(*) FROM followups WHERE rep_id = ? AND status = 'open' AND due_at >= ? AND due_at < ?",
            (rep_id, now, day_bounds()[1]))
        fu_done = self.db.scalar(
            "SELECT COUNT(*) FROM followups WHERE rep_id = ? AND status = 'done' AND done_at >= ? AND done_at < ?",
            (rep_id, start, end))
        return {
            "calls": len(calls),
            "connected": len(connected),
            "not_connected": len(calls) - len(connected),
            "dialtip_calls": len(dialtip),
            "manual_calls": len(calls) - len(dialtip),
            "recorded_share": round(len([c for c in connected if c["mode"] == "dialtip"]) / len(connected), 2) if connected else None,
            "talk_s": round(talk),
            "avg_call_s": round(talk / len(connected)) if connected else None,
            "rep_talk_ratio": round(rep_s / (rep_s + cust_s), 2) if rep_s + cust_s > 0 else None,
            "avg_customer_sentiment": round(sum(sentiments) / len(sentiments), 2) if sentiments else None,
            "outcomes": by_outcome,
            "interested": sum(by_outcome.get(k, 0) for k in ("interested", "callback")),
            "meetings": by_outcome.get("meeting_booked", 0),
            "won": by_outcome.get("won", 0),
            "hot": len([c for c in calls if c["interest"] == "hot" or c["flagged"]]),
            "followups_done": fu_done,
            "followups_overdue": overdue,
            "followups_due_today": due_today,
            "online_minutes": len(minutes),
            "capturing_minutes": len([m for m in minutes if m["capturing"]]),
            "first_seen": min(m["minute"] for m in minutes) * 60 if minutes else None,
            "last_seen": last_seen * 60 if last_seen else None,
            "online_now": bool(last_seen and now - last_seen * 60 < 150),
            "leads_owned": self.db.scalar("SELECT COUNT(*) FROM leads WHERE owner_id = ?", (rep_id,)),
            "leads_new": self.db.scalar("SELECT COUNT(*) FROM leads WHERE owner_id = ? AND status = 'new'", (rep_id,)),
        }

    def team(self, day: str | None = None, days: int = 1) -> dict[str, Any]:
        reps = self.db.query("SELECT id, name, username, role, active FROM users WHERE role = 'rep' ORDER BY name")
        out = [{**r, "stats": self.rep_stats(r["id"], day, days)} for r in reps]
        start, end = day_bounds(day)
        start -= (max(days, 1) - 1) * 86400
        hot = self.db.query(
            """SELECT c.*, u.name AS rep_name, l.name AS lead_name, l.company AS lead_company FROM calls c
               JOIN users u ON u.id = c.rep_id JOIN leads l ON l.id = c.lead_id
               WHERE c.call_at >= ? AND c.call_at < ? AND (c.interest = 'hot' OR c.flagged = 1 OR c.outcome IN ('meeting_booked','won'))
               ORDER BY c.call_at DESC LIMIT 30""", (start, end))
        overdue = self.followups({"role": "admin", "id": 0}, "overdue")
        funnel = {s: self.db.scalar("SELECT COUNT(*) FROM leads WHERE status = ?", (s,)) for s in LEAD_STATUSES}
        by_source = self.db.query(
            """SELECT COALESCE(source, '(none)') AS source, COUNT(*) AS leads,
                   SUM(CASE WHEN status IN ('interested','follow_up','meeting','won') THEN 1 ELSE 0 END) AS positive,
                   SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won
               FROM leads GROUP BY COALESCE(source, '(none)') ORDER BY leads DESC""")
        return {
            "range": {"start": start, "end": end, "days": days},
            "reps": out, "hot_calls": [_call_out(c) for c in hot], "overdue": overdue[:100],
            "funnel": funnel, "by_source": by_source,
            "unassigned": self.db.scalar("SELECT COUNT(*) FROM leads WHERE owner_id IS NULL"),
        }


def _lead_out(r: dict[str, Any]) -> dict[str, Any]:
    d = dict(r)
    raw = d.pop("extra_json", None)
    d["extra"] = json.loads(raw) if raw else {}
    d.pop("phone_norm", None)
    return d


def _call_out(r: dict[str, Any]) -> dict[str, Any]:
    d = dict(r)
    raw = d.pop("ai_json", None)
    d["ai"] = json.loads(raw) if raw else None
    return d
