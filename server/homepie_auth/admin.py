# Copyright (C) 2024-2026 Burak Günaydin
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, version 3 of the License.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU General Public License for more details.

"""
The database administration of the hub: every entry of every HSDB database, for the administrators (HOMEPIE_AUTH_ADMINS).

    GET    /api/admin/db                          -> {"databases": [...], "users": {id: username}}
    GET    /api/admin/db/<db>/<Model>?limit&offset&q&owner  -> {"rows", "total", "limit", "offset"}
    PATCH  /api/admin/db/<db>/<Model>/<id>  {...} -> the changed entry
    DELETE /api/admin/db/<db>/<Model>/<id>        -> {"deleted": true}

The browser never talks to a database. This module checks the session (the user must be an administrator), then asks the
database on 127.0.0.1 itself, with an admin assertion that only exists inside this process. The databases to show are the
ones that publish a runtime/server.json in the HSDB folder, so a new app appears on its own once it runs.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Callable
from urllib import error, parse, request as urlrequest

from fastapi import FastAPI, HTTPException, Request, Response

from . import assertion
from .config import Settings

LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost"}
NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MODEL = re.compile(r"^[A-Za-z0-9_]{1,64}$")
ENTRY_ID = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
OWNER = re.compile(r"^[A-Za-z0-9_-]{0,64}$")
TIMEOUT_SECONDS = 20
NO_STORE = {"Cache-Control": "no-store"}


def _discover(root: Path) -> dict[str, str]:
    """name -> base url of every database that has published itself under the HSDB folder."""
    found: dict[str, str] = {}
    try:
        folders = sorted(root.iterdir())
    except OSError:
        return found
    for folder in folders:
        try:
            info = json.loads((folder / "runtime" / "server.json").read_text(encoding="utf-8"))
            host, port = str(info["host"]), int(info["port"])
        except (OSError, ValueError, KeyError, TypeError):
            continue
        # Whatever the file says, it must never make this server talk to anything but the machine itself
        if NAME.match(folder.name) and host in LOOPBACK_HOSTS and 0 < port < 65536:
            found[folder.name] = f"http://{host}:{port}"
    return found


def register_admin_routes(
    app: FastAPI,
    *,
    assertion_key: bytes,
    check_origin: Callable[[Request], None],
    logger,
    settings: Settings,
    username_of: Callable[[Request], str | None],
    users_by_id: Callable[[], dict[str, str]],
) -> None:
    def require_admin(request: Request) -> str:
        username = username_of(request)
        if username is None:
            raise HTTPException(status_code=401, detail="Not authenticated", headers=NO_STORE)
        if username not in settings.admins:
            raise HTTPException(status_code=403, detail="Forbidden", headers=NO_STORE)
        return username

    def call(administrator_id: str, base: str, method: str, path: str, body: object = None):
        """One request to a database. Returns (status, parsed json)."""
        data = None if body is None else json.dumps(body).encode()
        headers = {"X-Homepie-Admin-Assertion": assertion.sign_admin(assertion_key, administrator_id)}
        if data is not None:
            headers["Content-Type"] = "application/json"
        outgoing = urlrequest.Request(base + path, data=data, headers=headers, method=method)
        try:
            with urlrequest.urlopen(outgoing, timeout=TIMEOUT_SECONDS) as response:
                return response.status, json.loads(response.read() or b"null")
        except error.HTTPError as failure:
            try:
                return failure.code, json.loads(failure.read() or b"null")
            except ValueError:
                return failure.code, None
        except (OSError, ValueError):
            return 502, None

    def database(name: str) -> str:
        if not NAME.match(name):
            raise HTTPException(status_code=404, detail="Unknown database", headers=NO_STORE)
        base = _discover(settings.hsdb_path).get(name)
        if base is None:
            raise HTTPException(status_code=404, detail="Unknown database", headers=NO_STORE)
        return base

    def check_model(model: str) -> None:
        if not MODEL.match(model):
            raise HTTPException(status_code=404, detail="Unknown model", headers=NO_STORE)

    def check_id(entry_id: str) -> None:
        if not ENTRY_ID.match(entry_id):
            raise HTTPException(status_code=404, detail="Unknown entry", headers=NO_STORE)

    def result(status: int, payload):
        if status == 200:
            return payload
        if status == 502:
            raise HTTPException(status_code=502, detail="The database is not running", headers=NO_STORE)
        if status == 401:
            # The database does not trust our assertion: its key file differs, that is not a problem of the browser's session
            raise HTTPException(status_code=502, detail="The database refused the administrator", headers=NO_STORE)
        detail = payload.get("detail") if isinstance(payload, dict) else None
        raise HTTPException(status_code=status, detail=detail if isinstance(detail, str) else "Request failed", headers=NO_STORE)

    def administrator_id(username: str) -> str:
        for user_id, name in users_by_id().items():
            if name == username:
                return user_id
        raise HTTPException(status_code=401, detail="Not authenticated", headers=NO_STORE)

    @app.get("/api/admin/db")
    def overview(request: Request, response: Response):
        username = require_admin(request)
        response.headers.update(NO_STORE)
        admin_id = administrator_id(username)
        databases = []
        for name, base in _discover(settings.hsdb_path).items():
            status, payload = call(admin_id, base, "GET", "/hsdb-admin")
            if status == 200 and isinstance(payload, dict):
                databases.append({**payload, "name": name, "online": True})
            else:
                # Running without the administration routes (not restarted since they exist), or not running at all
                databases.append({"name": name, "online": False, "models": {}, "read_only": True})
        return {"databases": databases, "users": users_by_id()}

    @app.get("/api/admin/db/{db}/{model}")
    def entries(db: str, model: str, request: Request, response: Response, limit: int = 50, offset: int = 0, q: str = "", owner: str = ""):
        username = require_admin(request)
        response.headers.update(NO_STORE)
        base = database(db)
        check_model(model)
        if not 1 <= limit <= 200 or offset < 0 or len(q) > 200 or not OWNER.match(owner):
            raise HTTPException(status_code=400, detail="Invalid parameters", headers=NO_STORE)
        query = parse.urlencode({"limit": limit, "offset": offset, "owner": owner, "q": q})
        return result(*call(administrator_id(username), base, "GET", f"/hsdb-admin/{model}?{query}"))

    @app.patch("/api/admin/db/{db}/{model}/{entry_id}")
    def update(db: str, model: str, entry_id: str, data: dict, request: Request, response: Response):
        check_origin(request)
        username = require_admin(request)
        response.headers.update(NO_STORE)
        base = database(db)
        check_model(model)
        check_id(entry_id)
        outcome = call(administrator_id(username), base, "PATCH", f"/hsdb-admin/{model}/{entry_id}", data)
        logger.info("Administrator %r changed %s/%s/%s (%d)", username, db, model, entry_id, outcome[0])
        return result(*outcome)

    @app.delete("/api/admin/db/{db}/{model}/{entry_id}")
    def delete(db: str, model: str, entry_id: str, request: Request, response: Response):
        check_origin(request)
        username = require_admin(request)
        response.headers.update(NO_STORE)
        base = database(db)
        check_model(model)
        check_id(entry_id)
        outcome = call(administrator_id(username), base, "DELETE", f"/hsdb-admin/{model}/{entry_id}")
        logger.info("Administrator %r deleted %s/%s/%s (%d)", username, db, model, entry_id, outcome[0])
        return result(*outcome)
