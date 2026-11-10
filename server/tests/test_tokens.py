import sqlite3

from conftest import auth, good_doc


def make(client, h, name="MCP on my laptop", **extra):
    return client.post("/api/v1/tokens", json={"name": name, **extra}, headers=h)


def test_a_token_is_shown_once_and_only_its_hash_is_stored(client, dino, cfg):
    h = auth(dino.token("ada"))
    r = make(client, h)
    assert r.status_code == 201
    body = r.json()
    secret = body["token"]
    assert secret.startswith("mep_") and len(secret) > 40
    listing = client.get("/api/v1/tokens", headers=h).json()
    assert [t["name"] for t in listing] == ["MCP on my laptop"]
    assert "token" not in listing[0] and "token_hash" not in listing[0] and secret not in str(listing)
    raw = sqlite3.connect(cfg.db_path).execute("SELECT * FROM access_tokens").fetchall()
    assert len(raw) == 1 and secret not in str(raw)            # not stored in the clear


def test_a_token_works_like_a_sign_in_for_the_persons_own_maps(client, dino):
    h = auth(dino.token("ada"))
    secret = make(client, h).json()["token"]
    t = auth(secret)
    r = client.post("/api/v1/maps", json={"doc": good_doc("Made by a tool")}, headers=t)
    assert r.status_code == 201
    mid = r.json()["id"]
    assert [m["title"] for m in client.get("/api/v1/maps", headers=h).json()] == ["Made by a tool"]   # same person, same maps
    assert client.put(f"/api/v1/maps/{mid}", json={"doc": good_doc("Edited"), "baseVersion": 1}, headers=t).status_code == 200
    assert client.get(f"/api/v1/maps/{mid}", headers=t).json()["title"] == "Edited"
    assert client.delete(f"/api/v1/maps/{mid}", headers=t).status_code == 204


def test_a_token_only_reaches_its_owners_maps(client, dino):
    ada, bob = auth(dino.token("ada")), auth(dino.token("bob"))
    ada_token = auth(make(client, ada).json()["token"])
    bob_map = client.post("/api/v1/maps", json={"doc": good_doc("Bob's")}, headers=bob).json()["id"]
    assert client.get("/api/v1/maps", headers=ada_token).json() == []
    assert client.get(f"/api/v1/maps/{bob_map}", headers=ada_token).status_code == 404
    assert client.delete(f"/api/v1/maps/{bob_map}", headers=ada_token).status_code == 404


def test_a_token_cannot_manage_tokens(client, dino):
    h = auth(dino.token("ada"))
    t = auth(make(client, h).json()["token"])
    assert client.get("/api/v1/tokens", headers=t).status_code == 403
    assert make(client, t, name="more").status_code == 403
    tid = client.get("/api/v1/tokens", headers=h).json()[0]["id"]
    assert client.delete(f"/api/v1/tokens/{tid}", headers=t).status_code == 403
    assert len(client.get("/api/v1/tokens", headers=h).json()) == 1


def test_revoked_unknown_and_expired_tokens_are_refused(client, dino, cfg):
    h = auth(dino.token("ada"))
    made = make(client, h).json()
    t = auth(made["token"])
    assert client.get("/api/v1/maps", headers=t).status_code == 200
    assert client.delete(f"/api/v1/tokens/{made['id']}", headers=h).status_code == 204
    assert client.get("/api/v1/maps", headers=t).status_code == 401          # revoked
    assert client.get("/api/v1/maps", headers=auth("mep_" + "x" * 43)).status_code == 401   # never existed
    short = make(client, h, name="short", days=1).json()
    con = sqlite3.connect(cfg.db_path)
    con.execute("UPDATE access_tokens SET expires_at='2000-01-01T00:00:00+00:00' WHERE id=?", (short["id"],)); con.commit()
    assert client.get("/api/v1/maps", headers=auth(short["token"])).status_code == 401   # expired


def test_only_the_owner_can_revoke(client, dino):
    ada, bob = auth(dino.token("ada")), auth(dino.token("bob"))
    made = make(client, ada).json()
    assert client.delete(f"/api/v1/tokens/{made['id']}", headers=bob).status_code == 404
    assert client.get("/api/v1/maps", headers=auth(made["token"])).status_code == 200
    assert client.get("/api/v1/tokens", headers=bob).json() == []


def test_bad_requests_and_the_limit(client, dino):
    h = auth(dino.token("ada"))
    for bad in ({}, {"name": ""}, {"name": "   "}, {"name": "x" * 61}, {"name": 5}, {"name": "ok", "days": 0},
                {"name": "ok", "days": 366}, {"name": "ok", "days": "7"}, {"name": "ok", "days": True}):
        assert client.post("/api/v1/tokens", json=bad, headers=h).status_code == 422, bad
    for i in range(10):
        assert make(client, h, name=f"t{i}").status_code == 201
    r = make(client, h, name="eleventh")
    assert r.status_code == 409 and r.json()["error"]["code"] == "too_many_tokens"
    assert make(client, auth(dino.token("bob"))).status_code == 201       # another person has their own allowance


def test_last_used_is_recorded_and_tokens_need_signing_in_first(client, dino):
    h = auth(dino.token("ada"))
    made = make(client, h).json()
    assert client.get("/api/v1/tokens", headers=h).json()[0]["lastUsedAt"] is None
    client.get("/api/v1/maps", headers=auth(made["token"]))
    assert client.get("/api/v1/tokens", headers=h).json()[0]["lastUsedAt"] is not None
    assert client.get("/api/v1/tokens").status_code == 401
    assert client.post("/api/v1/tokens", json={"name": "x"}).status_code == 401


def test_a_refused_token_is_logged_without_the_token(client, caplog):
    secret = "mep_" + "y" * 43
    with caplog.at_level("WARNING", logger="mapserver"):
        assert client.get("/api/v1/maps", headers=auth(secret)).status_code == 401
    assert "access token refused" in caplog.text and secret not in caplog.text
