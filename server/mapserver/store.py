"""SQLite storage. One row per map, owned by a DINO user ID. A connection per call keeps threads simple."""
from __future__ import annotations

import hashlib
import json
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

SCHEMA = """
CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  doc TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS maps_owner ON maps (owner, updated_at DESC);
CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS access_tokens_owner ON access_tokens (owner, created_at DESC);
"""

TOKEN_PREFIX = "mep_"   # personal access tokens; a DINO sign-in token starts with "eyJ"


def hash_token(token: str) -> str:
    """Only this hash is stored. Tokens are 256 random bits, so a plain SHA-256 is enough (no password-style stretching needed)."""
    return hashlib.sha256(token.encode()).hexdigest()


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, path: str):
        self.path = path
        with self._conn() as c:
            c.executescript(SCHEMA)

    @contextmanager
    def _conn(self) -> Iterator[sqlite3.Connection]:
        c = sqlite3.connect(self.path, timeout=10)
        c.row_factory = sqlite3.Row
        try:
            with c:  # commit or roll back
                yield c
        finally:
            c.close()

    def count(self, owner: str) -> int:
        with self._conn() as c:
            return c.execute("SELECT COUNT(*) FROM maps WHERE owner=?", (owner,)).fetchone()[0]

    def list(self, owner: str) -> list[dict[str, Any]]:
        with self._conn() as c:
            rows = c.execute("SELECT id,title,version,updated_at FROM maps WHERE owner=? ORDER BY updated_at DESC, id", (owner,)).fetchall()
        return [{"id": r["id"], "title": r["title"], "version": r["version"], "updatedAt": r["updated_at"]} for r in rows]

    def create(self, owner: str, title: str, doc: dict[str, Any]) -> dict[str, Any]:
        mid, t = uuid.uuid4().hex, now()
        with self._conn() as c:
            c.execute("INSERT INTO maps VALUES (?,?,?,?,?,?,?)", (mid, owner, title, json.dumps(doc), 1, t, t))
        return {"id": mid, "version": 1, "updatedAt": t}

    def get(self, owner: str, mid: str) -> dict[str, Any] | None:
        with self._conn() as c:
            r = c.execute("SELECT * FROM maps WHERE id=? AND owner=?", (mid, owner)).fetchone()
        if r is None:
            return None
        return {"id": r["id"], "title": r["title"], "version": r["version"], "updatedAt": r["updated_at"], "doc": json.loads(r["doc"])}

    def update(self, owner: str, mid: str, title: str, doc: dict[str, Any], base_version: int | None) -> dict[str, Any] | str | None:
        """The new {id, version, updatedAt}; "conflict" when base_version is not current; None when there is no such map."""
        t = now()
        with self._conn() as c:
            r = c.execute("SELECT version FROM maps WHERE id=? AND owner=?", (mid, owner)).fetchone()
            if r is None:
                return None
            if base_version is not None and base_version != r["version"]:
                return "conflict"
            v = r["version"] + 1
            c.execute("UPDATE maps SET title=?, doc=?, version=?, updated_at=? WHERE id=? AND owner=? AND version=?",
                      (title, json.dumps(doc), v, t, mid, owner, r["version"]))
        return {"id": mid, "version": v, "updatedAt": t}

    # ---- personal access tokens (for tools such as the MCP server; a person makes them while signed in with DINO) ----
    def count_tokens(self, owner: str) -> int:
        with self._conn() as c:
            return c.execute("SELECT COUNT(*) FROM access_tokens WHERE owner=?", (owner,)).fetchone()[0]

    def create_token(self, owner: str, name: str, days: int) -> dict[str, Any]:
        """Returns the new token's details INCLUDING the secret, once. Only its hash is kept."""
        tid, secret = uuid.uuid4().hex, TOKEN_PREFIX + secrets.token_urlsafe(32)
        created = now()
        expires = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat(timespec="seconds")
        with self._conn() as c:
            c.execute("INSERT INTO access_tokens (id,owner,name,token_hash,created_at,expires_at) VALUES (?,?,?,?,?,?)",
                      (tid, owner, name, hash_token(secret), created, expires))
        return {"id": tid, "name": name, "token": secret, "createdAt": created, "expiresAt": expires}

    def list_tokens(self, owner: str) -> list[dict[str, Any]]:
        with self._conn() as c:
            rows = c.execute("SELECT id,name,created_at,expires_at,last_used_at FROM access_tokens WHERE owner=? ORDER BY created_at DESC, id", (owner,)).fetchall()
        return [{"id": r["id"], "name": r["name"], "createdAt": r["created_at"], "expiresAt": r["expires_at"], "lastUsedAt": r["last_used_at"]} for r in rows]

    def delete_token(self, owner: str, tid: str) -> bool:
        with self._conn() as c:
            return c.execute("DELETE FROM access_tokens WHERE id=? AND owner=?", (tid, owner)).rowcount > 0

    def owner_for_token(self, token: str) -> str | None:
        """The owner of a valid, unexpired token, else None. Notes when it was last used (at most once a minute)."""
        with self._conn() as c:
            r = c.execute("SELECT id,owner,expires_at,last_used_at FROM access_tokens WHERE token_hash=?", (hash_token(token),)).fetchone()
            if r is None or r["expires_at"] <= now():
                return None
            last = r["last_used_at"]
            if last is None or (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds() >= 60:
                c.execute("UPDATE access_tokens SET last_used_at=? WHERE id=?", (now(), r["id"]))
            return r["owner"]

    def delete(self, owner: str, mid: str) -> bool:
        with self._conn() as c:
            return c.execute("DELETE FROM maps WHERE id=? AND owner=?", (mid, owner)).rowcount > 0
