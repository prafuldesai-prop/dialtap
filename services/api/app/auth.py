"""Accounts for the sales team: admin creates reps; everyone signs in with username + password.

Passwords: PBKDF2-SHA256 (stdlib). Sessions: random bearer tokens stored in SQLite, so a
restart of the API does not sign anyone out. HTTP: `Authorization: Bearer <token>`.
WebSockets and <audio> links: `?token=<token>` (they cannot set headers).
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from typing import Any

from fastapi import Depends, HTTPException, Request

from .db import Database

ITERATIONS = 240_000
TOKEN_TTL_S = 60 * 60 * 24 * 30  # 30 days


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, iters, salt, digest = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), int(iters))
        return hmac.compare_digest(dk.hex(), digest)
    except (ValueError, TypeError):
        return False


def public_user(u: dict[str, Any]) -> dict[str, Any]:
    return {k: u[k] for k in ("id", "name", "username", "role", "active", "created_at")}


class Auth:
    def __init__(self, db: Database):
        self.db = db

    def has_users(self) -> bool:
        return bool(self.db.scalar("SELECT COUNT(*) FROM users"))

    def create_user(self, name: str, username: str, password: str, role: str) -> dict[str, Any]:
        if role not in ("admin", "rep"):
            raise HTTPException(400, "role must be admin or rep")
        username = username.strip()
        if not username or not name.strip():
            raise HTTPException(400, "name and username are required")
        if len(password) < 6:
            raise HTTPException(400, "password must be at least 6 characters")
        if self.db.one("SELECT id FROM users WHERE username = ?", (username,)):
            raise HTTPException(409, f"username '{username}' is taken")
        uid = self.db.insert("users", {
            "name": name.strip(), "username": username, "password_hash": hash_password(password),
            "role": role, "active": 1, "created_at": time.time(),
        })
        return public_user(self.db.one("SELECT * FROM users WHERE id = ?", (uid,)))  # type: ignore[arg-type]

    def login(self, username: str, password: str) -> tuple[str, dict[str, Any]]:
        u = self.db.one("SELECT * FROM users WHERE username = ?", (username.strip(),))
        if not u or not verify_password(password, u["password_hash"]):
            raise HTTPException(401, "wrong username or password")
        if not u["active"]:
            raise HTTPException(403, "this account is switched off; ask your admin")
        token = secrets.token_urlsafe(32)
        self.db.insert("auth_tokens", {"token": token, "user_id": u["id"], "created_at": time.time(),
                                        "last_used": time.time()})
        return token, public_user(u)

    def logout(self, token: str) -> None:
        self.db.execute("DELETE FROM auth_tokens WHERE token = ?", (token,))

    def user_for_token(self, token: str | None) -> dict[str, Any] | None:
        if not token:
            return None
        row = self.db.one(
            "SELECT u.*, t.created_at AS token_created FROM auth_tokens t JOIN users u ON u.id = t.user_id"
            " WHERE t.token = ?", (token,))
        if not row or not row["active"] or time.time() - row["token_created"] > TOKEN_TTL_S:
            return None
        return public_user(row)

    def revoke_user(self, user_id: int) -> None:
        self.db.execute("DELETE FROM auth_tokens WHERE user_id = ?", (user_id,))


_auth: Auth | None = None


def init(db: Database) -> Auth:
    global _auth
    _auth = Auth(db)
    return _auth


def token_from(request: Request) -> str | None:
    h = request.headers.get("authorization", "")
    if h.lower().startswith("bearer "):
        return h[7:].strip()
    return request.query_params.get("token")


def current_user(request: Request) -> dict[str, Any]:
    assert _auth is not None
    user = _auth.user_for_token(token_from(request))
    if not user:
        raise HTTPException(401, "sign in first")
    return user


def admin_user(user: dict[str, Any] = Depends(current_user)) -> dict[str, Any]:
    if user["role"] != "admin":
        raise HTTPException(403, "admins only")
    return user
