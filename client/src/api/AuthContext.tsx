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

// React imports
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// API
import * as AuthAPI from '@/api/auth.ts';

// Settings
import { getSettings, updateSettings } from '@/settings/hubSettings.ts';

type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
    /** Whether the user may use the admin dashboard */
    admin: boolean;
    /** Whether the session of this login lasts until logout (what the server holds, not only what was asked for) */
    keepSignedIn: boolean;
    /** Logs in, as a session that stays if "keep me signed in" is on for this device */
    login: (username: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    /** Creates an account and logs in with it */
    register: (username: string, password: string, invite: string) => Promise<void>;
    setKeepSignedIn: (keep: boolean) => Promise<void>;
    status: AuthStatus;
    username: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Keeps track of the server-side session. The session cookie is HttpOnly, so the only way to know whether the user is
 * logged in is to ask the auth server.
 */
const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }): React.JSX.Element => {
    const [status, setStatus] = useState<AuthStatus>('loading');
    const [username, setUsername] = useState<string | null>(null);
    const [keepSignedIn, setKept] = useState<boolean>(false);
    const [admin, setAdmin] = useState<boolean>(false);

    useEffect(() => {
        let cancelled = false;
        AuthAPI.getSession().then((session) => {
            if (cancelled) {
                return;
            }
            setUsername(session?.username ?? null);
            setKept(session?.keepSignedIn ?? false);
            setAdmin(session?.admin ?? false);
            setStatus(session ? 'authenticated' : 'anonymous');
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const login = useCallback(async (name: string, password: string): Promise<void> => {
        const session = await AuthAPI.login(name, password, getSettings().keepSignedIn);
        setUsername(session.username);
        setKept(session.keepSignedIn);
        setAdmin((await AuthAPI.getSession())?.admin ?? false); // Only the session check says whether this is an administrator
        setStatus('authenticated');
    }, []);

    const register = useCallback(async (name: string, password: string, invite: string): Promise<void> => {
        const session = await AuthAPI.register(name, password, invite, getSettings().keepSignedIn);
        setUsername(session.username);
        setKept(session.keepSignedIn);
        setAdmin((await AuthAPI.getSession())?.admin ?? false); // Only the session check says whether this is an administrator
        setStatus('authenticated');
    }, []);

    const setKeepSignedIn = useCallback(async (keep: boolean): Promise<void> => {
        const kept = await AuthAPI.setKeepSignedIn(keep);
        if (kept !== null) {
            setKept(kept);
            updateSettings({ keepSignedIn: kept }); // The next login on this device asks for the same
        }
    }, []);

    const logout = useCallback(async (): Promise<void> => {
        await AuthAPI.logout();
        setUsername(null);
        setKept(false);
        setAdmin(false);
        setStatus('anonymous');
    }, []);

    const value = useMemo(
        () => ({ admin, keepSignedIn, login, logout, register, setKeepSignedIn, status, username }),
        [admin, keepSignedIn, login, logout, register, setKeepSignedIn, status, username]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

const useAuth = (): AuthContextValue => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};

export { AuthProvider, useAuth };
