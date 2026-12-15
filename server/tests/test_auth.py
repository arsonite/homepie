# Copyright (C) 2024-2025 Burak Günaydin
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, version 3 of the License.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program. If not, see <https://www.gnu.org/licenses/>.

"""Run with: HOMEPIE_VENV/bin/python -m pytest server/tests (needs pytest and httpx)."""

import json
import threading
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from homepie_auth.app import create_app
from homepie_auth.config import SESSION_COOKIE_NAME, Settings
from homepie_auth.crypto import Vault, VaultError
from homepie_auth.users import UserError, UserStore

PASSWORD = "correct-horse-battery"
HEADERS = {"Origin": "https://homepie.net"}


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        assertion_key_file=tmp_path / "secrets" / "assertion.key",
        block_seconds=600,
        cookie_domain=".homepie.net",
        cookie_secure=True,
        data_path=tmp_path / "data",
        domain="homepie.net",
        failed_attempts_file=tmp_path / "run" / "failed-logins.json",
        host="127.0.0.1",
        key_file=tmp_path / "secrets" / "users.key",
        max_failed_attempts=3,
        port=8000,
        runtime_path=tmp_path / "run",
        secrets_path=tmp_path / "secrets",
        session_idle_seconds=3600,
        session_max_seconds=7200,
        sessions_file=tmp_path / "run" / "sessions.json",
        users_file=tmp_path / "data" / "users.json",
    )


@pytest.fixture
def store(settings) -> UserStore:
    store = UserStore(settings.users_file, Vault.load(settings.key_file, create=True))
    store.add("burak", PASSWORD)
    return store


@pytest.fixture
def client(settings, store) -> TestClient:
    return TestClient(create_app(settings), base_url="https://homepie.net")


def login(client: TestClient, username: str = "burak", password: str = PASSWORD, remember: bool = False, **kwargs):
    body = {"username": username, "password": password, "remember": remember}
    return client.post("/api/auth/login", json=body, headers=HEADERS, **kwargs)


def test_password_is_hashed_and_encrypted_at_rest(settings, store):
    content = settings.users_file.read_text()
    assert PASSWORD not in content
    assert "scrypt" not in content
    entry = json.loads(content)["users"]["burak"]["password"]
    assert Vault.load(settings.key_file).decrypt(entry).startswith("scrypt$")
    assert oct(settings.users_file.stat().st_mode & 0o777) == "0o600"


def test_users_file_is_useless_with_another_key(settings, store, tmp_path):
    other = Vault.load(tmp_path / "other" / "users.key", create=True)
    with pytest.raises(VaultError):
        UserStore(settings.users_file, other).get("burak")


def test_missing_key_is_not_recreated(settings):
    with pytest.raises(VaultError):
        Vault.load(settings.key_file)


def test_user_policy(store):
    with pytest.raises(UserError):
        store.add("burak", PASSWORD)
    with pytest.raises(UserError):
        store.add("someone", "short")
    with pytest.raises(UserError):
        store.add("Not Valid!", PASSWORD)


def test_login_sets_domain_wide_cookie(client):
    response = login(client)
    assert response.status_code == 200
    assert response.json()["username"] == "burak"
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{SESSION_COOKIE_NAME}=")
    for attribute in ("HttpOnly", "Secure", "SameSite=lax", "Domain=.homepie.net", "Path=/"):
        assert attribute in cookie


def test_username_is_case_insensitive(client):
    assert login(client, username="  BURAK ").status_code == 200


def test_wrong_credentials_are_indistinguishable(client):
    wrong_password = login(client, password="wrong-password-xx")
    unknown_user = login(client, username="nobody")
    assert wrong_password.status_code == unknown_user.status_code == 401
    assert wrong_password.json() == unknown_user.json()
    assert SESSION_COOKIE_NAME not in wrong_password.headers.get("set-cookie", "")


def test_session_and_verify_need_the_cookie(client):
    assert client.get("/api/auth/session").status_code == 401
    assert client.get("/api/auth/verify").status_code == 401

    login(client)
    assert client.get("/api/auth/session").json()["username"] == "burak"
    verified = client.get("/api/auth/verify")
    assert verified.status_code == 204
    assert verified.headers["x-auth-user"] == "burak"


def test_forged_cookie_is_rejected(client):
    client.cookies.set(SESSION_COOKIE_NAME, "forged", domain="homepie.net")
    assert client.get("/api/auth/verify").status_code == 401


def test_logout_revokes_the_session(client):
    login(client)
    token = client.cookies[SESSION_COOKIE_NAME]
    assert client.post("/api/auth/logout", headers=HEADERS).status_code == 200

    client.cookies.set(SESSION_COOKIE_NAME, token, domain="homepie.net")
    assert client.get("/api/auth/verify").status_code == 401


def test_changed_password_ends_sessions(client, store):
    login(client)
    store.set_password("burak", "another-long-password")
    assert client.get("/api/auth/verify").status_code == 401
    assert login(client).status_code == 401
    assert login(client, password="another-long-password").status_code == 200


def test_deleted_user_ends_sessions(client, store):
    login(client)
    store.delete("burak")
    assert client.get("/api/auth/verify").status_code == 401


def test_sessions_survive_a_restart(settings, store):
    first = TestClient(create_app(settings), base_url="https://homepie.net")
    login(first)
    token = first.cookies[SESSION_COOKIE_NAME]

    second = TestClient(create_app(settings), base_url="https://homepie.net")
    second.cookies.set(SESSION_COOKIE_NAME, token, domain="homepie.net")
    assert second.get("/api/auth/verify").status_code == 204
    assert token not in settings.sessions_file.read_text()


def test_session_expires(settings, store, monkeypatch):
    app_client = TestClient(create_app(replace(settings, session_idle_seconds=1)), base_url="https://homepie.net")
    login(app_client)
    assert app_client.get("/api/auth/verify").status_code == 204

    import time

    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + 5)
    assert app_client.get("/api/auth/verify").status_code == 401


def test_brute_force_is_throttled(client):
    # One client trying many names, each one stays below its own block
    for index in range(20):
        assert login(client, username=f"nobody{index}", password="wrong-password-123").status_code == 401
    blocked = login(client, username="nobody-else", password="wrong-password-123")
    assert blocked.status_code == 429
    assert int(blocked.headers["retry-after"]) > 0


def test_attempts_are_counted_down(client):
    for expected in (2, 1):
        response = login(client, password="wrong-password-123")
        assert response.status_code == 401
        assert response.json()["attempts_left"] == expected
    assert login(client).status_code == 200


def test_user_is_blocked_for_ten_minutes_after_three_failures_and_not_deleted(client, store, monkeypatch):
    results = [login(client, password="wrong-password-123").json() for _ in range(3)]
    assert [result["attempts_left"] for result in results] == [2, 1, 0]
    assert results[-1]["blocked_for"] == 600
    assert store.get("burak") is not None

    # Even the right password is refused during the block
    blocked = login(client)
    assert blocked.status_code == 429
    assert 0 < int(blocked.headers["retry-after"]) <= 601
    assert SESSION_COOKIE_NAME not in blocked.cookies

    import time

    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + 601)
    assert login(client).status_code == 200


def test_failures_during_a_block_do_not_extend_it(client, monkeypatch):
    for _ in range(3):
        login(client, password="wrong-password-123")
    import time

    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + 300)
    assert login(client, password="wrong-password-123").status_code == 429
    monkeypatch.setattr(time, "time", lambda: real_time() + 601)
    assert login(client).status_code == 200


def test_success_resets_the_counter(client, store):
    for _ in range(2):
        login(client, password="wrong-password-123")
    assert login(client).status_code == 200
    for _ in range(2):
        login(client, password="wrong-password-123")
    assert login(client).status_code == 200


def test_block_survives_a_restart(settings, store):
    first = TestClient(create_app(settings), base_url="https://homepie.net")
    for _ in range(3):
        login(first, password="wrong-password-123")
    second = TestClient(create_app(settings), base_url="https://homepie.net")
    assert login(second).status_code == 429


def test_unknown_user_gets_the_same_cycle(client):
    results = [login(client, username="nobody", password="wrong-password-123") for _ in range(4)]
    assert [r.status_code for r in results] == [401, 401, 401, 429]
    assert [r.json().get("attempts_left") for r in results[:3]] == [2, 1, 0]


def test_users_get_stable_ids_and_the_only_existing_user_owns_the_legacy_data(settings):
    settings.users_file.parent.mkdir(parents=True, exist_ok=True)
    vault = Vault.load(settings.key_file, create=True)
    first = UserStore(settings.users_file, vault)
    first.add("burak", PASSWORD)
    raw = json.loads(settings.users_file.read_text())
    # A file from before the ids
    del raw["users"]["burak"]["id"]
    settings.users_file.write_text(json.dumps(raw))

    store = UserStore(settings.users_file, vault)
    user_id = store.get("burak").id
    assert len(user_id) == 32
    assert store.legacy_owner == user_id
    assert UserStore(settings.users_file, vault).get("burak").id == user_id

    store.add("second", PASSWORD)
    assert store.get("second").id != user_id
    assert store.legacy_owner == user_id
    store.set_password("burak", "another-correct-horse")
    assert store.get("burak").id == user_id
    store.delete("second")
    store.add("second", PASSWORD)
    assert len(UserStore(settings.users_file, vault).list()) == 2


def test_fresh_install_has_no_legacy_owner(settings):
    store = UserStore(settings.users_file, Vault.load(settings.key_file, create=True))
    store.add("burak", PASSWORD)
    assert store.legacy_owner is None


def test_verify_hands_out_a_signed_assertion(client, store, settings):
    from homepie_auth import assertion

    assert login(client).status_code == 200
    response = client.get("/api/auth/verify")
    assert response.status_code == 204
    user_id = store.get("burak").id
    assert response.headers["x-auth-user-id"] == user_id
    key = assertion.load_key(settings.assertion_key_file)
    assert assertion.verify(key, response.headers["x-auth-assertion"]) == user_id
    assert client.get("/api/auth/session").json()["user_id"] == user_id


def test_assertion_cannot_be_forged_or_replayed_late(settings):
    from homepie_auth import assertion

    key = assertion.load_key(settings.assertion_key_file)
    token = assertion.sign(key, "abc", now=1000)
    assert assertion.verify(key, token, now=1010) == "abc"
    assert assertion.verify(key, token, now=1000 + assertion.TTL_SECONDS) is None
    assert assertion.verify(b"other", token, now=1010) is None
    version, _, expires, mac = token.split(".")
    assert assertion.verify(key, f"{version}.someone-else.{expires}.{mac}", now=1010) is None
    assert assertion.verify(key, "garbage", now=1010) is None


def test_assertion_format_matches_the_data_servers():
    # The same vector is in teatype/py/tests/ci-cd/test_hsdb_tenancy.py, the two implementations must agree
    from homepie_auth import assertion

    token = assertion.sign(b"contract-key", "user123", now=1000)
    assert token == "v1.user123.1060.dd0b5225c22139243bead6f12cca9cd6e11c5f0d3382c79b87867f8e2d98899c"


def test_keep_signed_in_has_no_idle_expiry(settings, store, monkeypatch):
    client = TestClient(create_app(settings), base_url="https://homepie.net")
    response = login(client, remember=True)
    assert response.status_code == 200
    assert "Max-Age=34560000" in response.headers["set-cookie"]
    import time

    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + 100 * 86400)
    assert client.get("/api/auth/verify").status_code == 204
    assert client.get("/api/auth/session").json()["keep_signed_in"] is True

    # Turning it off puts the normal limits back, from now on
    off = client.patch("/api/auth/session", json={"keep_signed_in": False}, headers=HEADERS)
    assert off.status_code == 200
    assert client.get("/api/auth/session").json()["keep_signed_in"] is False
    monkeypatch.setattr(time, "time", lambda: real_time() + 100 * 86400 + settings.session_idle_seconds + 1)
    assert client.get("/api/auth/verify").status_code == 401


def test_normal_session_still_expires_idle(settings, store, monkeypatch):
    client = TestClient(create_app(settings), base_url="https://homepie.net")
    login(client)
    import time

    real_time = time.time
    monkeypatch.setattr(time, "time", lambda: real_time() + settings.session_idle_seconds + 1)
    assert client.get("/api/auth/verify").status_code == 401


def test_keep_signed_in_still_ends_with_a_password_change(settings, store):
    client = TestClient(create_app(settings), base_url="https://homepie.net")
    login(client, remember=True)
    store.set_password("burak", "another-correct-horse")
    assert client.get("/api/auth/verify").status_code == 401


def test_patching_the_session_needs_a_session_and_our_origin(client):
    assert client.patch("/api/auth/session", json={"keep_signed_in": True}, headers=HEADERS).status_code == 401
    login(client)
    evil = client.patch("/api/auth/session", json={"keep_signed_in": True}, headers={"Origin": "https://evil.example"})
    assert evil.status_code == 403


def test_foreign_origin_is_rejected(client):
    response = client.post(
        "/api/auth/login",
        json={"username": "burak", "password": PASSWORD},
        headers={"Origin": "https://evil.example"},
    )
    assert response.status_code == 403


def test_subdomain_origin_is_accepted(client):
    response = client.post(
        "/api/auth/login",
        json={"username": "burak", "password": PASSWORD},
        headers={"Origin": "https://lockkliye.homepie.net"},
    )
    assert response.status_code == 200


def register(client: TestClient, username: str = "newbie", password: str = PASSWORD, **extra):
    return client.post("/api/auth/register", json={"username": username, "password": password, **extra}, headers=HEADERS)


def test_registering_creates_a_user_and_logs_it_in(client, store):
    response = register(client)
    assert response.status_code == 200
    assert response.json()["username"] == "newbie"
    assert response.json()["user_id"] == store.get("newbie").id != store.get("burak").id
    assert client.get("/api/auth/session").json()["username"] == "newbie"
    assert login(client, "newbie").status_code == 200
    assert store.legacy_owner != store.get("newbie").id


def test_registering_applies_the_user_policy_and_refuses_taken_names(client):
    assert register(client, password="short").status_code == 422
    assert register(client, username="no spaces").status_code == 422
    taken = register(client, username="Burak")
    assert taken.status_code == 409
    assert "password" not in taken.text.lower()


def test_registering_can_be_closed_or_need_an_invite(settings, store):
    closed = TestClient(create_app(replace(settings, registration_enabled=False)), base_url="https://homepie.net")
    assert closed.get("/api/auth/config").json() == {"invite_required": False, "registration": False}
    assert register(closed).status_code == 403

    invite = TestClient(create_app(replace(settings, invite_code="open-sesame")), base_url="https://homepie.net")
    assert invite.get("/api/auth/config").json() == {"invite_required": True, "registration": True}
    assert register(invite).status_code == 403
    assert register(invite, invite="wrong").status_code == 403
    assert store.get("newbie") is None
    assert register(invite, invite="open-sesame").status_code == 200


def test_registering_stops_at_the_user_limit(settings, store):
    limited = TestClient(create_app(replace(settings, max_users=2)), base_url="https://homepie.net")
    assert register(limited, "first-new").status_code == 200
    assert register(limited, "second-new").status_code == 403
    assert store.get("second-new") is None


def test_registering_is_throttled_per_client(client):
    statuses = [register(client, f"user{index}").status_code for index in range(7)]
    assert statuses[:5] == [200] * 5
    assert statuses[5:] == [429, 429]


def test_registering_needs_our_origin(client):
    response = client.post("/api/auth/register", json={"username": "evil", "password": PASSWORD}, headers={"Origin": "https://evil.example"})
    assert response.status_code == 403


def test_admin_assertion_format_matches_the_data_servers():
    from homepie_auth import assertion

    token = assertion.sign_admin(b"contract-key", "user123", now=1000)
    assert token == "admin1.user123.1030.ea3173eea7d046d827c7e0a7c320f0d01076973b3f2e74a36c8426279b96defe"
    assert assertion.verify(b"contract-key", token, now=1029, version=assertion.ADMIN_VERSION) == "user123"
    assert assertion.verify(b"contract-key", token, now=1029) is None


@pytest.fixture
def database(tmp_path):
    """A stand-in for an HSDB server that records what it was asked, published like a real one."""

    class Requests(list):
        owners: dict = {}

    requests = Requests()

    class Handler(BaseHTTPRequestHandler):
        def _answer(self):
            length = int(self.headers.get("Content-Length") or 0)
            requests.append((self.command, self.path, self.headers.get("X-Homepie-Admin-Assertion"), self.rfile.read(length)))
            body = json.dumps({"models": {"Note": {"count": 1, "schema": {}}}, "read_only": False, "rows": [], "total": 0, "owners": requests.owners, "deleted": {"Note": 1}}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        do_DELETE = do_GET = do_PATCH = do_POST = _answer

        def log_message(self, *args):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    runtime = tmp_path / "hsdb" / "lockkliye" / "runtime"
    runtime.mkdir(parents=True)
    (runtime / "server.json").write_text(json.dumps({"host": "127.0.0.1", "port": server.server_address[1]}))
    yield requests
    server.shutdown()


@pytest.fixture
def admin_client(settings, store, database, tmp_path) -> TestClient:
    store.add("someone", PASSWORD)
    client = TestClient(create_app(replace(settings, admins=frozenset({"burak"}), hsdb_path=tmp_path / "hsdb")), base_url="https://homepie.net")
    return client


def test_only_administrators_reach_the_database_administration(admin_client, database):
    assert admin_client.get("/api/admin/db").status_code == 401
    assert login(admin_client, "someone").status_code == 200
    assert admin_client.get("/api/auth/session").json()["admin"] is False
    for method, path in (("get", "/api/admin/db"), ("get", "/api/admin/db/lockkliye/Note"), ("patch", "/api/admin/db/lockkliye/Note/x"), ("delete", "/api/admin/db/lockkliye/Note/x")):
        assert getattr(admin_client, method)(path, headers=HEADERS, **({"json": {}} if method == "patch" else {})).status_code == 403, path
    assert database == [] # Nothing of it ever reached the database


def test_an_administrator_manages_entries_through_the_server(admin_client, database, settings):
    from homepie_auth import assertion

    assert login(admin_client, "burak").status_code == 200
    assert admin_client.get("/api/auth/session").json()["admin"] is True
    overview = admin_client.get("/api/admin/db").json()
    assert [entry["name"] for entry in overview["databases"]] == ["lockkliye"] and overview["databases"][0]["online"] is True
    assert sorted(overview["users"].values()) == ["burak", "someone"]

    assert admin_client.get("/api/admin/db/lockkliye/Note?limit=10&q=hello").status_code == 200
    assert admin_client.patch("/api/admin/db/lockkliye/Note/abc-1", json={"title": "x"}, headers=HEADERS).status_code == 200
    assert admin_client.delete("/api/admin/db/lockkliye/Note/abc-1", headers=HEADERS).status_code == 200
    commands = [(command, path) for command, path, _, _ in database]
    assert commands == [
        ("GET", "/hsdb-admin"),
        ("GET", "/hsdb-admin/Note?limit=10&offset=0&owner=&q=hello"),
        ("PATCH", "/hsdb-admin/Note/abc-1"),
        ("DELETE", "/hsdb-admin/Note/abc-1"),
    ]
    assert json.loads(database[2][3]) == {"title": "x"}
    key = assertion.load_key(settings.assertion_key_file)
    for _, _, token, _ in database:
        assert assertion.verify(key, token, version=assertion.ADMIN_VERSION) == admin_client.get("/api/auth/session").json()["user_id"]
        assert assertion.verify(key, token) is None


def test_the_administration_only_talks_to_known_databases_and_checks_its_input(admin_client, database):
    login(admin_client, "burak")
    assert admin_client.get("/api/admin/db/unknown/Note").status_code == 404
    assert admin_client.get("/api/admin/db/..etc/Note").status_code == 404
    assert admin_client.get("/api/admin/db/lockkliye/No.te").status_code == 404
    assert admin_client.get("/api/admin/db/lockkliye/Note?limit=1000").status_code == 400
    assert admin_client.get("/api/admin/db/lockkliye/Note?owner=a%26b").status_code == 400
    assert admin_client.patch("/api/admin/db/lockkliye/Note/a.b", json={}, headers=HEADERS).status_code == 404
    assert database == []


def test_changes_to_the_administration_need_our_origin(admin_client, database):
    login(admin_client, "burak")
    evil = {"Origin": "https://evil.example"}
    assert admin_client.patch("/api/admin/db/lockkliye/Note/abc", json={}, headers=evil).status_code == 403
    assert admin_client.delete("/api/admin/db/lockkliye/Note/abc", headers=evil).status_code == 403
    assert database == []


def test_a_database_that_is_not_running_is_reported(admin_client, tmp_path):
    login(admin_client, "burak")
    (tmp_path / "hsdb" / "lockkliye" / "runtime" / "server.json").write_text(json.dumps({"host": "127.0.0.1", "port": 9}))
    assert admin_client.get("/api/admin/db").json()["databases"][0]["online"] is False
    assert admin_client.get("/api/admin/db/lockkliye/Note").status_code == 502


def test_a_published_address_must_be_this_machine(admin_client, tmp_path):
    login(admin_client, "burak")
    (tmp_path / "hsdb" / "lockkliye" / "runtime" / "server.json").write_text(json.dumps({"host": "169.254.169.254", "port": 80}))
    assert admin_client.get("/api/admin/db").json()["databases"] == []


def test_nobody_registers_the_name_of_an_administrator(settings, store):
    client = TestClient(create_app(replace(settings, admins=frozenset({"root"}))), base_url="https://homepie.net")
    assert register(client, username="Root").status_code == 409


def user_id_of(store, username):
    return next(user_id for name, user_id, _ in store.list() if name == username)


def test_only_administrators_manage_users(admin_client, database):
    assert admin_client.get("/api/admin/users").status_code == 401
    login(admin_client, "someone")
    assert admin_client.get("/api/admin/users").status_code == 403
    assert admin_client.patch("/api/admin/users/abc", json={"unblock": True}, headers=HEADERS).status_code == 403
    assert admin_client.delete("/api/admin/users/abc", headers=HEADERS).status_code == 403
    assert admin_client.delete("/api/admin/orphans", headers=HEADERS).status_code == 403
    assert admin_client.post("/api/admin/db/lockkliye/Note/bulk-delete", json={"ids": ["a"]}, headers=HEADERS).status_code == 403
    assert database == []


def test_the_user_list_shows_whose_data_is_where(admin_client, database, store):
    someone = user_id_of(store, "someone")
    database.owners = {someone: {"Note": 2}, "ghost": {"Note": 1}, "": {"Note": 4}}
    login(admin_client, "burak")
    answer = admin_client.get("/api/admin/users").json()
    users = {entry["username"]: entry for entry in answer["users"]}
    assert users["burak"]["admin"] is True and users["someone"]["admin"] is False
    assert users["someone"]["data"] == {"lockkliye": {"Note": 2}}
    assert answer["orphans"] == {"ghost": {"lockkliye": {"Note": 1}}} # Entries without any owner are nobody's to delete


def test_an_administrator_edits_a_user(admin_client, store):
    login(admin_client, "burak")
    someone = user_id_of(store, "someone")
    path = f"/api/admin/users/{someone}"
    assert admin_client.patch(path, json={"username": "Renamed"}, headers=HEADERS).json()["username"] == "renamed"
    assert store.get("renamed").id == someone and store.get("someone") is None
    assert admin_client.patch(path, json={"username": "burak"}, headers=HEADERS).status_code == 400 # Administrators are listed by name
    store.add("third", PASSWORD)
    assert admin_client.patch(path, json={"username": "third"}, headers=HEADERS).status_code == 409
    assert admin_client.patch(path, json={"username": "no spaces"}, headers=HEADERS).status_code == 400
    before = store.get("renamed").stamp
    assert admin_client.patch(path, json={"password": "another-long-password"}, headers=HEADERS).status_code == 200
    assert store.get("renamed").stamp != before
    assert admin_client.patch(path, json={"password": "x"}, headers=HEADERS).status_code == 400
    burak = user_id_of(store, "burak")
    assert admin_client.patch(f"/api/admin/users/{burak}", json={"username": "boss"}, headers=HEADERS).status_code == 400
    assert admin_client.patch("/api/admin/users/unknown", json={}, headers=HEADERS).status_code == 404
    assert admin_client.patch(path, json={}, headers={"Origin": "https://evil.example"}).status_code == 403


def test_a_blocked_user_can_be_unblocked(admin_client, store):
    for _ in range(3):
        login(admin_client, "someone", password="wrong-password-here")
    assert login(admin_client, "someone").status_code == 429
    login(admin_client, "burak")
    assert admin_client.patch(f"/api/admin/users/{user_id_of(store, 'someone')}", json={"unblock": True}, headers=HEADERS).status_code == 200
    admin_client.cookies.clear()
    assert login(admin_client, "someone").status_code == 200


def test_deleting_a_user_deletes_its_data_everywhere(admin_client, database, store):
    someone = user_id_of(store, "someone")
    login(admin_client, "burak")
    answer = admin_client.delete(f"/api/admin/users/{someone}", headers=HEADERS)
    assert answer.status_code == 200 and answer.json()["data"] == {"lockkliye": {"Note": 1}}
    assert store.get("someone") is None
    purges = [json.loads(body) for command, path, _, body in database if command == "POST" and path == "/hsdb-admin/purge"]
    assert purges == [{"owners": [someone]}]
    burak = user_id_of(store, "burak")
    assert admin_client.delete(f"/api/admin/users/{burak}", headers=HEADERS).status_code == 400
    assert store.get("burak") is not None


def test_a_user_is_kept_while_its_data_cannot_be_deleted(admin_client, store, tmp_path):
    login(admin_client, "burak")
    (tmp_path / "hsdb" / "lockkliye" / "runtime" / "server.json").write_text(json.dumps({"host": "127.0.0.1", "port": 9}))
    answer = admin_client.delete(f"/api/admin/users/{user_id_of(store, 'someone')}", headers=HEADERS)
    assert answer.status_code == 502 and "lockkliye" in answer.json()["detail"]
    assert store.get("someone") is not None


def test_orphaned_data_is_deleted_without_touching_existing_users(admin_client, database, store):
    database.owners = {user_id_of(store, "someone"): {"Note": 2}, "ghost": {"Note": 1}, "": {"Note": 4}}
    login(admin_client, "burak")
    assert admin_client.delete("/api/admin/orphans", headers=HEADERS).json()["owners"] == 1
    assert [json.loads(body) for command, path, _, body in database if path == "/hsdb-admin/purge"] == [{"owners": ["ghost"]}]


def test_many_entries_are_deleted_at_once(admin_client, database):
    login(admin_client, "burak")
    assert admin_client.post("/api/admin/db/lockkliye/Note/bulk-delete", json={"ids": ["a", "b"]}, headers=HEADERS).status_code == 200
    assert (database[-1][0], database[-1][1], json.loads(database[-1][3])) == ("POST", "/hsdb-admin/Note/bulk-delete", {"ids": ["a", "b"]})
    for bad in ({"ids": []}, {"ids": ["a/b"]}, {"ids": "a"}, {"ids": ["a"] * 501}, {}):
        assert admin_client.post("/api/admin/db/lockkliye/Note/bulk-delete", json=bad, headers=HEADERS).status_code == 400
    assert admin_client.post("/api/admin/db/lockkliye/Note/bulk-delete", json={"ids": ["a"]}, headers={"Origin": "https://evil.example"}).status_code == 403
