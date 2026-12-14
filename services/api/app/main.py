"""Dialtip API: live call capture + Jarvis, and the sales team layer.

  WS  /ws/ingest     desktop app → API (JSON control + binary 20 ms PCM frames); start carries the token
  WS  /ws/dashboard  API → dashboards (JSON events), ?token=; reps only get their own runs
  GET /runs, GET/PATCH/DELETE /runs/{id}, GET /runs/{id}/transcripts, GET /health  (runs: admin)
  Sales layer (auth, leads, calls, follow-ups, stats): see routes.py
"""

from __future__ import annotations

import json
import logging
from typing import Any

from urllib.parse import quote

from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.middleware.cors import CORSMiddleware

from . import auth as auth_mod
from . import routes
from .auth import admin_user
from .config import settings
from .crm import Crm
from .db import EDITABLE, Database
from .jarvis import resolve_provider
from .session import Hub, RunSession, SessionManager

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("api")

app = FastAPI(title="Dialtip API")
# Auth is a bearer token, not a cookie, so any origin on the office network may call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

db = Database(settings.db_path)
auth = auth_mod.init(db)
crm = Crm(db)
hub = Hub()
sessions = SessionManager(db, hub)
app.include_router(routes.build(db, auth, crm, sessions.active))


def _server_id() -> str:
    """Stable id of this DialTip server (kept next to the database), so the rep app can tell
    "same server, new address" from "a different server"."""
    import uuid

    path = settings.db_path.parent / "server-id"
    try:
        return path.read_text().strip()
    except OSError:
        sid = str(uuid.uuid4())
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(sid)
        return sid


SERVER_ID = _server_id()


# ---- desktop app updates ---------------------------------------------------------------------
# scripts/release.ps1 puts the signed installer and release.json in data/updates/. The rep app
# asks /updates/latest.json on the server it is signed in to (Tauri updater format); the
# installer link is built from the address the app used, so it works when the office IP changes.

UPDATES_DIR = settings.db_path.parent / "updates"


def _release() -> dict[str, Any] | None:
    try:
        rel = json.loads((UPDATES_DIR / "release.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not rel.get("file") or not (UPDATES_DIR / rel["file"]).is_file():
        return None
    return rel


@app.get("/updates/latest.json")
def updates_latest(request: Request) -> Any:
    rel = _release()
    if rel is None or not rel.get("signature"):
        return Response(status_code=204)  # nothing published: the updater reads this as "no update"
    base = str(request.base_url).rstrip("/")
    return {
        "version": rel["version"],
        "notes": rel.get("notes") or "",
        "pub_date": rel.get("pub_date"),
        "platforms": {"windows-x86_64": {"signature": rel["signature"],
                                         "url": f"{base}/updates/files/{quote(rel['file'])}"}},
    }


@app.get("/updates/files/{name}")
def updates_file(name: str) -> Any:
    path = (UPDATES_DIR / name).resolve()
    if path.parent != UPDATES_DIR.resolve() or not path.is_file() or not name.endswith(".exe"):
        raise HTTPException(404, "not found")
    return FileResponse(path, media_type="application/octet-stream", filename=name)


@app.get("/download")
def download_app() -> Any:
    """First install on a rep laptop: http://<office-pc>:8000/download"""
    rel = _release()
    if rel is None:
        raise HTTPException(404, "No DialTip app published yet. Run scripts\release.ps1 on the office PC.")
    return RedirectResponse(f"/updates/files/{quote(rel['file'])}")


@app.get("/health")
def health() -> dict[str, Any]:
    import os
    import socket

    return {
        "ok": True,
        "service": "dialtip",
        "server_id": SERVER_ID,
        "hostname": os.getenv("COMPUTERNAME") or socket.gethostname(),
        "stt_provider": settings.stt_provider,
        "deepgram_key_set": bool(settings.deepgram_api_key),
        "language": settings.deepgram_language,
        "jarvis": resolve_provider(),
        "claude_model": settings.claude_model,
        "active_runs": len(sessions.active),
        "needs_setup": not auth.has_users(),
    }


@app.get("/runs")
def list_runs(_: dict = Depends(admin_user)) -> list[dict[str, Any]]:
    return db.list_runs()


@app.get("/runs/{run_id}")
def get_run(run_id: str, _: dict = Depends(admin_user)) -> dict[str, Any]:
    run = db.get_run(run_id)
    if not run:
        raise HTTPException(404, "run not found")
    return run


@app.patch("/runs/{run_id}")
def patch_run(run_id: str, body: dict[str, Any], _: dict = Depends(admin_user)) -> dict[str, Any]:
    if not db.get_run(run_id):
        raise HTTPException(404, "run not found")
    bad = set(body) - EDITABLE
    if bad:
        raise HTTPException(400, f"not editable: {sorted(bad)}")
    db.update_run(run_id, body)
    return db.get_run(run_id)  # type: ignore[return-value]


@app.delete("/runs/{run_id}")
def delete_run(run_id: str, _: dict = Depends(admin_user)) -> dict[str, Any]:
    if run_id in sessions.active:
        raise HTTPException(409, "run is live")
    db.delete_run(run_id)
    return {"deleted": run_id}


@app.get("/runs/{run_id}/transcripts")
def get_transcripts(run_id: str, user: dict = Depends(auth_mod.current_user)) -> list[dict[str, Any]]:
    _check_run_access(user, run_id)
    return db.transcripts(run_id)


def _check_run_access(user: dict[str, Any], run_id: str) -> None:
    run = db.get_run(run_id)
    if not run:
        raise HTTPException(404, "run not found")
    if user["role"] != "admin" and run.get("rep_id") != user["id"]:
        raise HTTPException(403, "not your recording")


@app.get("/runs/{run_id}/insights")
def get_insights(run_id: str, user: dict = Depends(auth_mod.current_user)) -> list[dict[str, Any]]:
    _check_run_access(user, run_id)
    return db.insights(run_id)


@app.websocket("/ws/dashboard")
async def dashboard_ws(ws: WebSocket) -> None:
    await ws.accept()
    user = auth.user_for_token(ws.query_params.get("token"))
    if user is None:
        await ws.send_json({"type": "auth_required"})
        await ws.close(code=4401)
        return
    hub.clients[ws] = user
    try:
        live = [db.get_run(rid) for rid in sessions.active if hub.can_see(user, rid)]
        await ws.send_json({
            "type": "hello",
            "live_runs": live,
            "transcripts": {r["id"]: db.transcripts(r["id"])[-300:] for r in live if r},
            "insights": {r["id"]: db.insights(r["id"])[-1:] for r in live if r},
        })
        while True:
            await ws.receive_text()  # dashboards don't send anything meaningful; keep the socket open
    except WebSocketDisconnect:
        pass
    finally:
        hub.clients.pop(ws, None)


@app.websocket("/ws/ingest")
async def ingest_ws(ws: WebSocket) -> None:
    await ws.accept()
    session: RunSession | None = None
    peer = f"{ws.client.host}:{ws.client.port}" if ws.client else "?"
    log.info("ingest connected from %s", peer)
    try:
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                break
            data = msg.get("bytes")
            if data is not None:
                if session is not None:
                    await session.on_binary(data)
                continue
            text = msg.get("text")
            if not text:
                continue
            ctrl = json.loads(text)
            kind = ctrl.get("type")
            if kind == "start":
                user = auth.user_for_token(ctrl.get("token"))
                if user is None and not settings.allow_anon_ingest:
                    await ws.send_json({"type": "error", "message": "sign in to DialTip before recording"})
                    log.warning("ingest from %s refused: no valid token", peer)
                    break
                if session is not None:
                    await sessions.end(session, "completed")
                session = await sessions.start(ctrl, user)
                await ws.send_json({"type": "started", "run_id": session.run_id})
                log.info("run %s started (%s)", session.run_id, ctrl.get("meta"))
            elif kind == "telemetry" and session is not None:
                session.on_telemetry(ctrl)
            elif kind == "stop" and session is not None:
                run = await sessions.end(session, "completed")
                await ws.send_json({"type": "stopped", "run": run})
                log.info("run %s completed", session.run_id)
                session = None
    except WebSocketDisconnect:
        pass
    except Exception:
        log.exception("ingest socket failed")
    finally:
        if session is not None:
            log.warning("run %s: desktop disconnected without stop", session.run_id)
            await sessions.end(session, "disconnected")
