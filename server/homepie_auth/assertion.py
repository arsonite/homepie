"""
The signed identity assertion: how the data servers (HSDB) learn who is asking, without trusting any header.

After a successful `auth_request` nginx forwards `X-Homepie-Assertion: v1.<user id>.<expires at>.<hmac>` to the app. The
mac is HMAC-SHA256 over "v1.<user id>.<expires at>" with a key only the auth server and the data servers can read
(secrets/assertion.key). Anybody who can reach a data server directly (another process, a dev server that listens on the
network) cannot make one up, and a copy of a captured one is only good for TTL_SECONDS.

teatype (teatype/db/hsdb/tenancy.py) verifies the same format, keep the two in sync (the tests of both check it).
"""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from pathlib import Path

VERSION = "v1"
TTL_SECONDS = 60
# The administration routes of the HSDB servers only take this version. The signature covers the version, so an assertion
# of an ordinary user can not be turned into one, and it is signed for administrators only and never leaves the server.
ADMIN_VERSION = "admin1"
ADMIN_TTL_SECONDS = 30


def load_key(path: Path) -> bytes:
    """Reads the key, creates it if there is none. Nothing is encrypted with it, a new key only ends running assertions."""
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(descriptor, "w", encoding="ascii") as file:
                file.write(secrets.token_hex(32) + "\n")
    return path.read_text(encoding="ascii").strip().encode("ascii")


def sign(key: bytes, user_id: str, now: float | None = None, version: str = VERSION, ttl: int = TTL_SECONDS) -> str:
    expires = int((time.time() if now is None else now) + ttl)
    payload = f"{version}.{user_id}.{expires}"
    return f"{payload}.{hmac.new(key, payload.encode(), hashlib.sha256).hexdigest()}"


def sign_admin(key: bytes, user_id: str, now: float | None = None) -> str:
    return sign(key, user_id, now, version=ADMIN_VERSION, ttl=ADMIN_TTL_SECONDS)


def verify(key: bytes, token: str, now: float | None = None, version: str = VERSION) -> str | None:
    """The user id of a valid, unexpired assertion, otherwise None."""
    parts = token.split(".")
    if len(parts) != 4 or parts[0] != version:
        return None
    version, user_id, expires, mac = parts
    expected = hmac.new(key, f"{version}.{user_id}.{expires}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(mac, expected):
        return None
    try:
        if (time.time() if now is None else now) >= int(expires):
            return None
    except ValueError:
        return None
    return user_id
