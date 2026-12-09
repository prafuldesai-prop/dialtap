"""SQLite test-run log. Small, synchronous, guarded by a lock (writes are tiny)."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    id TEXT PRIMARY KEY,
    created_at REAL NOT NULL,
    ended_at REAL,
    status TEXT NOT NULL DEFAULT 'live',          -- live | completed | disconnected
    -- capture setup (filled by desktop app)
    call_type INTEGER,                             -- row # in the test matrix (1-10)
    route TEXT,                                    -- per_app | system_loopback | route1_bt | browser
    target_app TEXT,
    target_pid INTEGER,
    capture_mode TEXT,                             -- process_loopback | system_loopback
    mic_device TEXT,
    laptop TEXT,
    stt_provider TEXT,
    language TEXT,
    wav_rep TEXT,
    wav_customer TEXT,
    -- test-run form (filled in dashboard)
    phone_model TEXT,
    phone_os TEXT,
    bt_chip TEXT,
    phone_link_on INTEGER,
    audio_output TEXT,                             -- headset | speakers
    script TEXT,                                   -- english | hinglish | free
    rep_captured INTEGER,
    customer_captured INTEGER,
    clean_separation INTEGER,
    transcript_errors INTEGER,
    crashes INTEGER,
    notes TEXT,
    -- measured (filled by API)
    duration_s REAL,
    latency_median_ms REAL,
    latency_p95_ms REAL,
    latency_worst_ms REAL,
    drops INTEGER DEFAULT 0,
    reconnects INTEGER DEFAULT 0,
    cpu_avg REAL,
    cpu_max REAL,
    battery_start REAL,
    battery_end REAL,
    rep_active_s REAL,
    customer_active_s REAL,
    stats_json TEXT
);

CREATE TABLE IF NOT EXISTS transcripts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL REFERENCES runs(id),
    stream TEXT NOT NULL,                          -- A (rep) | B (customer)
    text TEXT NOT NULL,
    t_start_ms INTEGER,                            -- wall-clock capture time of first word
    t_end_ms INTEGER,                              -- wall-clock capture time of last word
    received_ms INTEGER NOT NULL,
    latency_ms REAL
);
CREATE INDEX IF NOT EXISTS ix_transcripts_run ON transcripts(run_id, t_start_ms);

CREATE TABLE IF NOT EXISTS latency_samples (
    run_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    is_final INTEGER NOT NULL,
    latency_ms REAL NOT NULL,
    received_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_latency_run ON latency_samples(run_id);

CREATE TABLE IF NOT EXISTS insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL,
    created_ms INTEGER NOT NULL,
    insight_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_insights_run ON insights(run_id);

-- ---- sales team layer -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'rep',             -- admin | rep
    active INTEGER NOT NULL DEFAULT 1,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    created_at REAL NOT NULL,
    last_used REAL
);

CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    phone_norm TEXT,                               -- last 10 digits, for duplicate checks
    company TEXT,
    email TEXT,
    city TEXT,
    source TEXT,
    notes TEXT,
    extra_json TEXT,                               -- other columns from the import
    owner_id INTEGER REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'new',            -- see crm.LEAD_STATUSES
    temperature TEXT,                              -- hot | warm | cold
    flagged INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_contact_at REAL,
    last_outcome TEXT,
    last_summary TEXT,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_leads_owner ON leads(owner_id, status);
CREATE INDEX IF NOT EXISTS ix_leads_phone ON leads(phone_norm);

CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    rep_id INTEGER NOT NULL REFERENCES users(id),
    run_id TEXT,                                   -- set when DialTip recorded the call
    mode TEXT NOT NULL,                            -- dialtip | manual
    direction TEXT NOT NULL DEFAULT 'outgoing',    -- outgoing | incoming
    outcome TEXT NOT NULL,                         -- see crm.OUTCOMES
    connected INTEGER NOT NULL DEFAULT 0,
    interest TEXT,                                 -- hot | warm | cold
    summary TEXT,
    next_step TEXT,
    flagged INTEGER NOT NULL DEFAULT 0,
    no_dialtip_reason TEXT,
    duration_s REAL,
    call_at REAL NOT NULL,                         -- when the call happened
    created_at REAL NOT NULL,
    ai_json TEXT,                                  -- the AI wrap-up draft or note read
    customer_sentiment REAL,                       -- mean customer sentiment (-1..1) from Jarvis
    coach_note TEXT,
    coach_note_at REAL
);
CREATE INDEX IF NOT EXISTS ix_calls_rep ON calls(rep_id, call_at);
CREATE INDEX IF NOT EXISTS ix_calls_lead ON calls(lead_id, call_at);

CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id),
    rep_id INTEGER NOT NULL REFERENCES users(id),
    due_at REAL NOT NULL,
    note TEXT,
    source TEXT NOT NULL DEFAULT 'rep',            -- rep | flag | ai | retry | admin
    status TEXT NOT NULL DEFAULT 'open',           -- open | done | cancelled
    created_at REAL NOT NULL,
    created_by_call INTEGER,
    done_at REAL,
    done_call_id INTEGER,
    reschedules INTEGER NOT NULL DEFAULT 0,
    reschedule_reason TEXT
);
CREATE INDEX IF NOT EXISTS ix_followups_rep ON followups(rep_id, status, due_at);
CREATE INDEX IF NOT EXISTS ix_followups_lead ON followups(lead_id, status);

-- one row per rep per minute the desktop app was open (heartbeats)
CREATE TABLE IF NOT EXISTS presence (
    user_id INTEGER NOT NULL,
    minute INTEGER NOT NULL,                       -- unix time // 60
    capturing INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, minute)
);
"""

# Columns added after the first schema shipped: (table, column, type)
MIGRATIONS = [
    ("transcripts", "read_json", "TEXT"),
    ("runs", "phone_device", "TEXT"),
    ("runs", "codec", "TEXT"),
    ("runs", "jarvis_provider", "TEXT"),
    ("runs", "rep_id", "INTEGER"),
    ("runs", "lead_id", "INTEGER"),
    ("runs", "rec_dir", "TEXT"),
]

# Columns the dashboard form may edit.
EDITABLE = {
    "call_type", "route", "target_app", "laptop", "phone_model", "phone_os", "bt_chip",
    "phone_link_on", "audio_output", "script", "rep_captured", "customer_captured",
    "clean_separation", "transcript_errors", "crashes", "notes", "wav_rep", "wav_customer",
    "phone_device", "codec",
}


class Database:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._lock = threading.Lock()
        with self._lock:
            self._conn.executescript(SCHEMA)
            for table, col, typ in MIGRATIONS:
                cols = {r[1] for r in self._conn.execute(f"PRAGMA table_info({table})")}
                if col not in cols:
                    self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {typ}")

    # ---- generic helpers (sales layer) ---------------------------------
    def query(self, sql: str, params: Any = ()) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, params).fetchall()]

    def one(self, sql: str, params: Any = ()) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(sql, params).fetchone()
        return dict(row) if row else None

    def scalar(self, sql: str, params: Any = ()) -> Any:
        with self._lock:
            row = self._conn.execute(sql, params).fetchone()
        return row[0] if row else None

    def execute(self, sql: str, params: Any = ()) -> int:
        """Run one write; returns lastrowid."""
        with self._lock:
            return int(self._conn.execute(sql, params).lastrowid or 0)

    def executemany(self, sql: str, rows: list[Any]) -> None:
        with self._lock:
            self._conn.execute("BEGIN")
            try:
                self._conn.executemany(sql, rows)
                self._conn.execute("COMMIT")
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def insert(self, table: str, fields: dict[str, Any]) -> int:
        keys = ", ".join(fields)
        qs = ", ".join("?" for _ in fields)
        return self.execute(f"INSERT INTO {table} ({keys}) VALUES ({qs})", list(fields.values()))

    def update(self, table: str, row_id: Any, fields: dict[str, Any]) -> None:
        if not fields:
            return
        sets = ", ".join(f"{k} = ?" for k in fields)
        self.execute(f"UPDATE {table} SET {sets} WHERE id = ?", [*fields.values(), row_id])

    # ---- runs ---------------------------------------------------------
    def create_run(self, run_id: str, fields: dict[str, Any]) -> None:
        cols = {"id": run_id, "created_at": time.time(), "status": "live", **fields}
        keys = ", ".join(cols)
        qs = ", ".join("?" for _ in cols)
        with self._lock:
            self._conn.execute(f"INSERT INTO runs ({keys}) VALUES ({qs})", list(cols.values()))

    def update_run(self, run_id: str, fields: dict[str, Any]) -> None:
        if not fields:
            return
        sets = ", ".join(f"{k} = ?" for k in fields)
        with self._lock:
            self._conn.execute(f"UPDATE runs SET {sets} WHERE id = ?", [*fields.values(), run_id])

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        return _run_dict(row) if row else None

    def list_runs(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM runs ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [_run_dict(r) for r in rows]

    def delete_run(self, run_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM transcripts WHERE run_id = ?", (run_id,))
            self._conn.execute("DELETE FROM latency_samples WHERE run_id = ?", (run_id,))
            self._conn.execute("DELETE FROM insights WHERE run_id = ?", (run_id,))
            self._conn.execute("DELETE FROM runs WHERE id = ?", (run_id,))

    # ---- transcripts / latency ----------------------------------------
    def add_transcript(self, run_id: str, stream: str, text: str, t_start_ms: int | None,
                       t_end_ms: int | None, received_ms: int, latency_ms: float | None) -> int:
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO transcripts (run_id, stream, text, t_start_ms, t_end_ms, received_ms,"
                " latency_ms) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (run_id, stream, text, t_start_ms, t_end_ms, received_ms, latency_ms),
            )
            return int(cur.lastrowid)

    def set_transcript_read(self, transcript_id: int, read: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute("UPDATE transcripts SET read_json = ? WHERE id = ?",
                               (json.dumps(read), transcript_id))

    def add_insight(self, run_id: str, insight: dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute("INSERT INTO insights (run_id, created_ms, insight_json) VALUES (?, ?, ?)",
                               (run_id, int(time.time() * 1000), json.dumps(insight)))

    def insights(self, run_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT created_ms, insight_json FROM insights WHERE run_id = ? ORDER BY id", (run_id,)
            ).fetchall()
        return [{"created_ms": r[0], **json.loads(r[1])} for r in rows]

    def transcripts(self, run_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, stream, text, t_start_ms, t_end_ms, received_ms, latency_ms, read_json"
                " FROM transcripts WHERE run_id = ? ORDER BY COALESCE(t_start_ms, received_ms)",
                (run_id,),
            ).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            raw = d.pop("read_json")
            d["read"] = json.loads(raw) if raw else None
            out.append(d)
        return out

    def add_latency(self, run_id: str, stream: str, is_final: bool, latency_ms: float,
                    received_ms: int) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO latency_samples VALUES (?, ?, ?, ?, ?)",
                (run_id, stream, int(is_final), latency_ms, received_ms),
            )

    def latencies(self, run_id: str, final_only: bool = True) -> list[float]:
        q = "SELECT latency_ms FROM latency_samples WHERE run_id = ?"
        if final_only:
            q += " AND is_final = 1"
        with self._lock:
            return [r[0] for r in self._conn.execute(q, (run_id,)).fetchall()]


def _run_dict(row: sqlite3.Row) -> dict[str, Any]:
    d = dict(row)
    if d.get("stats_json"):
        try:
            d["stats"] = json.loads(d["stats_json"])
        except ValueError:
            d["stats"] = None
    d.pop("stats_json", None)
    d["verdict"] = verdict(d)
    return d


def verdict(run: dict[str, Any]) -> dict[str, Any]:
    """Proposed pass criteria from CLAUDE.md. 'pending' until the form has the manual checks."""
    reasons: list[str] = []
    manual = [run.get("rep_captured"), run.get("customer_captured"), run.get("clean_separation")]
    if any(v is None for v in manual):
        return {"result": "pending", "reasons": ["fill rep/customer/separation checks"]}
    if not run.get("rep_captured"):
        reasons.append("rep stream not captured")
    if not run.get("customer_captured"):
        reasons.append("customer stream not captured")
    if not run.get("clean_separation"):
        reasons.append("echo/bleed between streams")
    med = run.get("latency_median_ms")
    if med is None:
        reasons.append("no latency data")
    elif med > 1500:
        reasons.append(f"median latency {med:.0f} ms > 1500 ms")
    if (run.get("drops") or 0) > 0:
        reasons.append(f"{run['drops']} dropped frames")
    if (run.get("crashes") or 0) > 0:
        reasons.append("crash during call")
    return {"result": "fail" if reasons else "pass", "reasons": reasons}
