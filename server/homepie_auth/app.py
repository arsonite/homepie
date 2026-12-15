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

"""
HTTP API of the auth server. It listens on 127.0.0.1 only, nginx is the one talking to the internet.

    POST  /api/auth/login    {"username", "password", "remember"?} -> sets the session cookie, "remember" keeps it forever
    GET   /api/auth/config   -> {"registration", "invite_required"}, tells the login screen whether to offer "create account"
    POST  /api/auth/register {"username", "password", "invite"?, "remember"?} -> creates the user and logs it in
    POST  /api/auth/logout   -> revokes the session and clears the cookie
    GET   /api/auth/session  -> 200 {"username", "user_id", "keep_signed_in", "admin"} or 401, used by the client
    PATCH /api/auth/session  {"keep_signed_in"} -> switches "keep me signed in" of the current session
    GET   /api/auth/verify   -> 204 + X-Auth-User, X-Auth-User-Id, X-Auth-Assertion or 401, used by nginx `auth_request`
    GET  /api/auth/health    -> 200
    /api/admin/db/...        -> database administration for the administrators, see admin.py

The session cookie is scoped to the whole domain (".homepie.net"), so one login covers all subdomains.
"""

from __future__ import annotations

import hmac
import logging
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import assertion
from .config import SESSION_COOKIE_NAME, Settings, get_settings
from .admin import register_admin_routes
from .crypto import DUMMY_HASH, Vault, verify_password
from .security import FailedAttempts, LoginRateLimiter, RegistrationLimiter, SessionStore
from .users import UserError, UserLimitError, UserStore, normalize_username

logger = logging.getLogger("homepie_auth")
if not logger.handlers:
    # uvicorn only configures its own loggers, without this the login messages would be lost
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s homepie_auth: %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

NO_STORE = {"Cache-Control": "no-store"}
LOOPBACK_HOSTS = {"127.0.0.1", "::1"}
PERSISTENT_COOKIE_SECONDS = 400 * 86400


class LoginRequest(BaseModel):
    # Generous upper bounds, they only protect the hashing from absurd input. The real policy is applied on creation.
    password: str = Field(max_length=256, min_length=1)
    username: str = Field(max_length=64, min_length=1)
    # "Keep me signed in": a session without idle expiry
    remember: bool = False


class RegisterRequest(LoginRequest):
    invite: str = Field(default="", max_length=128)


class SessionPatch(BaseModel):
    keep_signed_in: bool


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    users = UserStore(settings.users_file, Vault.load(settings.key_file))
    sessions = SessionStore(settings.sessions_file, settings.session_idle_seconds, settings.session_max_seconds)
    limiter = LoginRateLimiter()
    registrations = RegistrationLimiter()
    failed_attempts = FailedAttempts(
        settings.failed_attempts_file, max_failed=settings.max_failed_attempts, block_seconds=settings.block_seconds
    )
    assertion_key = assertion.load_key(settings.assertion_key_file)

    app = FastAPI(docs_url=None, openapi_url=None, redoc_url=None, title="homepie auth")

    def client_address(request: Request) -> str:
        # X-Real-IP is only trustworthy when it was set by our own reverse proxy
        peer = request.client.host if request.client else "unknown"
        if peer in LOOPBACK_HOSTS:
            return request.headers.get("x-real-ip", peer)
        return peer

    def check_origin(request: Request) -> None:
        """Browsers always send Origin on cross-site POSTs. Allow our own domain and same-origin requests only."""
        origin = request.headers.get("origin")
        if origin is None:
            if request.headers.get("sec-fetch-site") == "cross-site":
                raise HTTPException(status_code=403, detail="Forbidden")
            return
        origin_host = urlsplit(origin).hostname or ""
        own_host = request.headers.get("host", "").split(":")[0]
        if origin_host in (settings.domain, own_host) or origin_host.endswith(settings.allowed_origin_suffix):
            return
        raise HTTPException(status_code=403, detail="Forbidden")

    def current_session(request: Request):
        token = request.cookies.get(SESSION_COOKIE_NAME)
        if not token:
            return None
        session = sessions.validate(token)
        if session is None:
            return None
        user = users.get(session.username)
        # Deleted users and changed passwords end all their sessions
        if user is None or user.stamp != session.stamp:
            sessions.revoke(token)
            return None
        return session

    def set_session_cookie(response: Response, token: str, persistent: bool) -> None:
        response.set_cookie(
            SESSION_COOKIE_NAME,
            token,
            domain=settings.cookie_domain,
            httponly=True,
            # Browsers cap the lifetime of a cookie at about 400 days, so a kept session renews it on every /session
            max_age=PERSISTENT_COOKIE_SECONDS if persistent else settings.session_max_seconds,
            path="/",
            samesite="lax",
            secure=settings.cookie_secure,
        )

    def clear_cookie(response: Response) -> None:
        response.delete_cookie(
            SESSION_COOKIE_NAME,
            domain=settings.cookie_domain,
            httponly=True,
            path="/",
            samesite="lax",
            secure=settings.cookie_secure,
        )

    @app.post("/api/auth/login")
    def login(body: LoginRequest, request: Request, response: Response):
        check_origin(request)
        client = client_address(request)
        username = normalize_username(body.username)

        wait = limiter.retry_after(client, username)
        if wait:
            raise HTTPException(status_code=429, detail="Too many attempts", headers={"Retry-After": str(wait), **NO_STORE})

        # Blocked names are refused whatever they send, unknown names go through the same cycle as known ones
        blocked = failed_attempts.blocked_for(username)
        if blocked:
            raise HTTPException(
                status_code=429,
                detail="Blocked",
                headers={"Retry-After": str(blocked), **NO_STORE},
            )

        user = users.get(username)
        # Always hash, so that response times do not reveal whether a username exists
        valid = verify_password(body.password, user.password_hash if user else DUMMY_HASH)
        if user is None or not valid:
            limiter.failed(client, username)
            attempts_left, blocked_for = failed_attempts.failed(username)
            logger.warning("Failed login for %r from %s", username[:64], client)
            if blocked_for:
                logger.warning("Blocked %r for %d seconds after %d failed logins", username[:64], blocked_for, settings.max_failed_attempts)
            content = {"detail": "Invalid credentials", "attempts_left": attempts_left}
            if blocked_for:
                content["blocked_for"] = blocked_for
            return JSONResponse(status_code=401, content=content, headers=NO_STORE)

        limiter.succeeded(client, username)
        failed_attempts.clear(username)
        token = sessions.create(user.username, user.stamp, persistent=body.remember)
        set_session_cookie(response, token, body.remember)
        response.headers.update(NO_STORE)
        logger.info("Login of %r from %s%s", user.username, client, " (kept signed in)" if body.remember else "")
        return {"username": user.username, "user_id": user.id}

    @app.get("/api/auth/config")
    def public_config(response: Response):
        response.headers.update(NO_STORE)
        return {"invite_required": bool(settings.invite_code), "registration": settings.registration_enabled}

    @app.post("/api/auth/register")
    def register(body: RegisterRequest, request: Request, response: Response):
        check_origin(request)
        response.headers.update(NO_STORE)
        if not settings.registration_enabled:
            raise HTTPException(status_code=403, detail="Registration is closed", headers=NO_STORE)
        client = client_address(request)
        wait = registrations.take(client)
        if wait:
            raise HTTPException(status_code=429, detail="Too many attempts", headers={"Retry-After": str(wait), **NO_STORE})
        if settings.invite_code and not hmac.compare_digest(body.invite.encode(), settings.invite_code.encode()):
            logger.warning("Registration with a wrong invite code from %s", client)
            raise HTTPException(status_code=403, detail="Invalid invite code", headers=NO_STORE)
        if normalize_username(body.username) in settings.admins:
            # Nobody may become an administrator by registering the name, should the real one ever be deleted
            raise HTTPException(status_code=409, detail="Username is already taken", headers=NO_STORE)
        try:
            users.add(body.username, body.password, max_users=settings.max_users)
        except UserLimitError:
            logger.warning("Registration refused, the limit of %d users is reached (%s)", settings.max_users, client)
            raise HTTPException(status_code=403, detail="No more accounts can be created", headers=NO_STORE)
        except UserError as error:
            # Messages of UserError are written for the operator and safe to show: the rules, or "already exists"
            taken = "already exists" in str(error)
            raise HTTPException(
                status_code=409 if taken else 422,
                detail="Username is already taken" if taken else str(error),
                headers=NO_STORE,
            )
        user = users.get(body.username)
        token = sessions.create(user.username, user.stamp, persistent=body.remember)
        set_session_cookie(response, token, body.remember)
        logger.info("New user %r (%s) registered from %s", user.username, user.id, client)
        return {"username": user.username, "user_id": user.id}

    @app.post("/api/auth/logout")
    def logout(request: Request, response: Response):
        check_origin(request)
        token = request.cookies.get(SESSION_COOKIE_NAME)
        if token:
            sessions.revoke(token)
        clear_cookie(response)
        response.headers.update(NO_STORE)
        return {"ok": True}

    @app.get("/api/auth/session")
    def session(request: Request, response: Response):
        current = current_session(request)
        response.headers.update(NO_STORE)
        if current is None:
            raise HTTPException(status_code=401, detail="Not authenticated", headers=NO_STORE)
        if current.persistent:
            set_session_cookie(response, request.cookies[SESSION_COOKIE_NAME], True)
        return {
            "username": current.username,
            "user_id": users.get(current.username).id,
            "keep_signed_in": current.persistent,
            "admin": current.username in settings.admins,
        }

    @app.patch("/api/auth/session")
    def patch_session(body: SessionPatch, request: Request, response: Response):
        check_origin(request)
        current = current_session(request)
        response.headers.update(NO_STORE)
        if current is None:
            raise HTTPException(status_code=401, detail="Not authenticated", headers=NO_STORE)
        token = request.cookies[SESSION_COOKIE_NAME]
        updated = sessions.set_persistent(token, body.keep_signed_in)
        if updated is None:
            raise HTTPException(status_code=401, detail="Not authenticated", headers=NO_STORE)
        set_session_cookie(response, token, body.keep_signed_in)
        logger.info("%r %s keep signed in", current.username, "turned on" if body.keep_signed_in else "turned off")
        return {"keep_signed_in": updated.persistent}

    @app.get("/api/auth/verify")
    def verify(request: Request):
        current = current_session(request)
        if current is None:
            return Response(status_code=401, headers=NO_STORE)
        user = users.get(current.username)
        headers = {
            "X-Auth-User": current.username,
            "X-Auth-User-Id": user.id,
            "X-Auth-Assertion": assertion.sign(assertion_key, user.id),
            **NO_STORE,
        }
        if users.legacy_owner == user.id:
            headers["X-Auth-Legacy-Owner"] = "1"
        return Response(status_code=204, headers=headers)

    @app.get("/api/auth/health")
    def health():
        return {"status": "ok"}

    def session_username(request: Request) -> str | None:
        current = current_session(request)
        return current.username if current else None

    register_admin_routes(
        app,
        assertion_key=assertion_key,
        check_origin=check_origin,
        logger=logger,
        settings=settings,
        username_of=session_username,
        failed_attempts=failed_attempts,
        users=users,
        users_by_id=lambda: {user_id: name for name, user_id, _ in users.list()},
    )

    return app
