"""HTTP routes for the sales team layer (accounts, leads, calls, follow-ups, stats)."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse

from . import wrapup
from .auth import Auth, admin_user, current_user, public_user, token_from
from .crm import LEAD_STATUSES, NO_DIALTIP_REASONS, OUTCOMES, Crm
from .db import Database


def build(db: Database, auth: Auth, crm: Crm, active_runs: dict[str, Any]) -> APIRouter:
    r = APIRouter()

    # ---- auth ----------------------------------------------------------------------------
    @r.get("/auth/status")
    def auth_status() -> dict[str, Any]:
        return {"needs_setup": not auth.has_users()}

    @r.post("/auth/setup")
    def setup(body: dict[str, Any]) -> dict[str, Any]:
        """First run only: create the admin account."""
        if auth.has_users():
            raise HTTPException(409, "already set up; sign in")
        auth.create_user(body.get("name") or "Admin", body.get("username") or "", body.get("password") or "", "admin")
        token, user = auth.login(body["username"], body["password"])
        return {"token": token, "user": user}

    @r.post("/auth/login")
    def login(body: dict[str, Any]) -> dict[str, Any]:
        token, user = auth.login(body.get("username") or "", body.get("password") or "")
        return {"token": token, "user": user}

    @r.post("/auth/logout")
    def logout(request: Request, user: dict = Depends(current_user)) -> dict[str, Any]:
        tok = token_from(request)
        if tok:
            auth.logout(tok)
        return {"ok": True}

    @r.get("/me")
    def me(user: dict = Depends(current_user)) -> dict[str, Any]:
        return user

    @r.get("/meta")
    def meta(user: dict = Depends(current_user)) -> dict[str, Any]:
        """Lists the UIs need: outcomes, lead statuses, reasons, reps."""
        reps = db.query("SELECT id, name, username, role, active FROM users WHERE active = 1 ORDER BY name")
        return {"outcomes": OUTCOMES, "lead_statuses": LEAD_STATUSES, "no_dialtip_reasons": NO_DIALTIP_REASONS,
                "users": reps, "sources": crm.sources()}

    # ---- users (admin) -------------------------------------------------------------------
    @r.get("/users")
    def users(_: dict = Depends(admin_user)) -> list[dict[str, Any]]:
        return [public_user(u) for u in db.query("SELECT * FROM users ORDER BY role, name")]

    @r.post("/users")
    def create_user(body: dict[str, Any], _: dict = Depends(admin_user)) -> dict[str, Any]:
        return auth.create_user(body.get("name") or "", body.get("username") or "", body.get("password") or "",
                                body.get("role") or "rep")

    @r.patch("/users/{user_id}")
    def update_user(user_id: int, body: dict[str, Any], admin: dict = Depends(admin_user)) -> dict[str, Any]:
        from .auth import hash_password

        u = db.one("SELECT * FROM users WHERE id = ?", (user_id,))
        if not u:
            raise HTTPException(404, "user not found")
        fields: dict[str, Any] = {}
        if body.get("name"):
            fields["name"] = body["name"].strip()
        if body.get("password"):
            if len(body["password"]) < 6:
                raise HTTPException(400, "password must be at least 6 characters")
            fields["password_hash"] = hash_password(body["password"])
        if "active" in body:
            if user_id == admin["id"] and not body["active"]:
                raise HTTPException(400, "you cannot switch off your own account")
            fields["active"] = 1 if body["active"] else 0
        if body.get("role") in ("admin", "rep"):
            if user_id == admin["id"] and body["role"] != "admin":
                raise HTTPException(400, "you cannot remove your own admin role")
            fields["role"] = body["role"]
        db.update("users", user_id, fields)
        if "password_hash" in fields or fields.get("active") == 0:
            auth.revoke_user(user_id)  # sign them out everywhere
        return public_user(db.one("SELECT * FROM users WHERE id = ?", (user_id,)))  # type: ignore[arg-type]

    # ---- leads ---------------------------------------------------------------------------
    @r.get("/leads")
    def leads(q: str | None = None, status: str | None = None, owner_id: int | None = None,
              source: str | None = None, temperature: str | None = None, flagged: bool | None = None,
              unassigned: bool = False, limit: int = 200, offset: int = 0,
              user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.list_leads(user, q, status, owner_id, source, temperature, flagged, unassigned,
                              min(limit, 1000), offset)

    @r.post("/leads")
    def create_lead(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.create_lead(user, body)

    @r.get("/leads/{lead_id}")
    def lead(lead_id: int, user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.lead_detail(user, lead_id)

    @r.patch("/leads/{lead_id}")
    def update_lead(lead_id: int, body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.update_lead(user, lead_id, body)

    @r.post("/leads/assign")
    def assign(body: dict[str, Any], _: dict = Depends(admin_user)) -> dict[str, Any]:
        n = crm.assign([int(x) for x in body.get("lead_ids") or []], body.get("owner_id"),
                       [int(x) for x in body.get("round_robin") or []] or None)
        return {"assigned": n}

    @r.post("/leads/import/preview")
    async def import_preview(file: UploadFile = File(...), _: dict = Depends(admin_user)) -> dict[str, Any]:
        headers, rows = Crm.read_table(file.filename or "", await file.read())
        return {"headers": headers, "rows": rows[:8], "total": len(rows), "mapping": crm.guess_mapping(headers)}

    @r.post("/leads/import")
    async def import_leads(file: UploadFile = File(...), mapping: str = Form("{}"), source: str = Form(""),
                           owner_id: str = Form(""), round_robin: str = Form(""),
                           _: dict = Depends(admin_user)) -> dict[str, Any]:
        headers, rows = Crm.read_table(file.filename or "", await file.read())
        m = json.loads(mapping or "{}") or crm.guess_mapping(headers)
        rr = [int(x) for x in round_robin.split(",") if x.strip()] or None
        return crm.import_rows(headers, rows, m, source.strip() or None,
                               int(owner_id) if owner_id.strip() else None, rr)

    # ---- calls ---------------------------------------------------------------------------
    @r.get("/calls")
    def calls(rep_id: int | None = None, day: str | None = None, days: int = 1, lead_id: int | None = None,
              user: dict = Depends(current_user)) -> list[dict[str, Any]]:
        return crm.list_calls(user, rep_id, day, days, lead_id)

    @r.post("/calls")
    def log_call(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.log_call(user, body)

    @r.get("/calls/{call_id}")
    def call(call_id: int, user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.call_detail(user, call_id)

    @r.patch("/calls/{call_id}")
    def coach(call_id: int, body: dict[str, Any], admin: dict = Depends(admin_user)) -> dict[str, Any]:
        return crm.coach(admin, call_id, body.get("coach_note") or "")

    @r.post("/calls/draft")
    async def draft(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        """AI pre-fill of the wrap-up form for a recorded call."""
        run_id = body.get("run_id")
        run = db.get_run(run_id) if run_id else None
        if not run:
            raise HTTPException(404, "recording not found")
        if user["role"] != "admin" and run.get("rep_id") not in (None, user["id"]):
            raise HTTPException(403, "not your recording")
        # wait briefly for the run to close so the last lines are in
        for _ in range(20):
            if run_id not in active_runs:
                break
            import asyncio
            await asyncio.sleep(0.5)
        lead_id = body.get("lead_id") or run.get("lead_id")
        lead = None
        if lead_id:
            try:
                lead = crm.lead_for(user, int(lead_id))
            except HTTPException:
                lead = None
        out = await wrapup.draft_from_run(db, run_id, lead)
        out["duration_s"] = (db.get_run(run_id) or {}).get("duration_s")
        out["lead"] = {k: v for k, v in lead.items() if k != "extra_json"} if lead else None
        return out

    @r.post("/calls/read-note")
    async def read_note(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        """AI read of a hand-written call note: tidy summary + is there a chance worth a follow-up."""
        lead = crm.lead_for(user, int(body["lead_id"])) if body.get("lead_id") else None
        return await wrapup.read_note(body.get("note") or "", body.get("outcome"), lead)

    # ---- follow-ups ----------------------------------------------------------------------
    @r.get("/followups")
    def followups(scope: str = "open", rep_id: int | None = None, user: dict = Depends(current_user)) -> list[dict[str, Any]]:
        return crm.followups(user, scope, rep_id)

    @r.post("/followups")
    def create_followup(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.create_followup(user, body)

    @r.patch("/followups/{fid}")
    def update_followup(fid: int, body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.update_followup(user, fid, body)

    # ---- rep app -------------------------------------------------------------------------
    @r.get("/me/day")
    def my_day(user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.my_day(user)

    @r.post("/me/heartbeat")
    def heartbeat(body: dict[str, Any], user: dict = Depends(current_user)) -> dict[str, Any]:
        crm.heartbeat(user["id"], bool(body.get("capturing")))
        return {"ok": True, "server_time": time.time()}

    @r.get("/me/stats")
    def my_stats(day: str | None = None, days: int = 1, user: dict = Depends(current_user)) -> dict[str, Any]:
        return crm.rep_stats(user["id"], day, days)

    # ---- admin dashboard -----------------------------------------------------------------
    @r.get("/team")
    def team(day: str | None = None, days: int = 1, _: dict = Depends(admin_user)) -> dict[str, Any]:
        return crm.team(day, days)

    # ---- recordings ----------------------------------------------------------------------
    @r.get("/runs/{run_id}/audio")
    def audio(run_id: str, user: dict = Depends(current_user)) -> FileResponse:
        run = db.get_run(run_id)
        if not run:
            raise HTTPException(404, "run not found")
        if user["role"] != "admin" and run.get("rep_id") != user["id"]:
            raise HTTPException(403, "not your recording")
        path = Path(run.get("rec_dir") or "") / "call.wav"
        if not run.get("rec_dir") or not path.exists():
            raise HTTPException(404, "no recording on the server for this call")
        return FileResponse(path, media_type="audio/wav", filename=f"call-{run_id[:8]}.wav")

    return r
