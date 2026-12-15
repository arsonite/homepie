/**
 * @license
 * Copyright (C) 2024-2025 Burak Günaydin
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

/**
 * Client for the homepie auth server (src/server/homepie_auth).
 *
 * All requests are relative to the current origin: nginx proxies /api/auth to the auth server in production and the
 * vite dev server does the same in development, so that the session cookie always belongs to the page's own origin.
 */

const AUTH_API_ROUTE = '/api/auth';

type AuthFailure = 'blocked' | 'invalid' | 'rate-limited' | 'unreachable';

class AuthError extends Error {
    public readonly attemptsLeft: number | null;
    /** Seconds until the user may try again, set when the failed attempts are used up */
    public readonly blockedFor: number | null;
    public readonly failure: AuthFailure;

    public constructor(failure: AuthFailure, attemptsLeft: number | null = null, blockedFor: number | null = null) {
        super(failure);
        this.attemptsLeft = attemptsLeft;
        this.blockedFor = blockedFor;
        this.failure = failure;
    }
}

interface Session {
    keepSignedIn: boolean;
    userId: string | null;
    username: string;
}

/**
 * Asks the server whether the browser holds a valid session.
 *
 * @returns The session, or null if there is none.
 */
const getSession = async (): Promise<Session | null> => {
    try {
        const response = await fetch(`${AUTH_API_ROUTE}/session`, { credentials: 'same-origin' });
        if (!response.ok) {
            return null;
        }
        const data = (await response.json()) as { keep_signed_in?: boolean; user_id?: string; username?: string };
        return data.username ? { keepSignedIn: data.keep_signed_in === true, userId: data.user_id ?? null, username: data.username } : null;
    } catch {
        return null;
    }
};

/**
 * Logs in and thereby sets the session cookie (valid for all of homepie.net).
 *
 * @param remember Asks for a session that stays until the user logs out.
 * @throws {AuthError} If the credentials are wrong, the user is blocked or the server cannot be reached.
 * @returns The session of the logged-in user.
 */
const login = async (username: string, password: string, remember = false): Promise<Session> => {
    let response: Response;
    try {
        response = await fetch(`${AUTH_API_ROUTE}/login`, {
            body: JSON.stringify({ password, remember, username }),
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            method: 'POST',
        });
    } catch {
        throw new AuthError('unreachable');
    }

    if (response.status === 429) {
        // Blocked after too many failed attempts (the auth server says for how long) or limited by nginx (no body)
        const data = (await response.json().catch(() => ({}))) as { blocked_for?: number };
        const retryAfter = Number(response.headers.get('Retry-After'));
        const seconds = data.blocked_for ?? (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null);
        throw seconds === null ? new AuthError('rate-limited') : new AuthError('blocked', 0, Math.ceil(seconds));
    }
    if (response.status === 401) {
        const data = (await response.json().catch(() => ({}))) as { attempts_left?: number; blocked_for?: number };
        throw data.blocked_for
            ? new AuthError('blocked', 0, Math.ceil(data.blocked_for))
            : new AuthError('invalid', data.attempts_left ?? null);
    }
    if (!response.ok) {
        throw new AuthError('unreachable');
    }
    const data = (await response.json()) as { user_id?: string; username?: string };
    return { keepSignedIn: remember, userId: data.user_id ?? null, username: data.username ?? username };
};

/**
 * Changes whether the current session lasts until logout.
 *
 * @returns Whether the server now keeps the session, or null if the change failed.
 */
const setKeepSignedIn = async (keepSignedIn: boolean): Promise<boolean | null> => {
    try {
        const response = await fetch(`${AUTH_API_ROUTE}/session`, {
            body: JSON.stringify({ keep_signed_in: keepSignedIn }),
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            method: 'PATCH',
        });
        if (!response.ok) {
            return null;
        }
        const data = (await response.json()) as { keep_signed_in?: boolean };
        return data.keep_signed_in === true;
    } catch {
        return null;
    }
};

const logout = async (): Promise<void> => {
    try {
        await fetch(`${AUTH_API_ROUTE}/logout`, { credentials: 'same-origin', method: 'POST' });
    } catch {
        // The session expires on its own, nothing else to do on the client
    }
};

export type { Session };
export { AuthError, getSession, login, logout, setKeepSignedIn };

export type { AuthFailure };