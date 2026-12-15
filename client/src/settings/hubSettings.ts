/**
 * @license
 * Copyright (C) 2024-2026 Burak Günaydin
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
import { useSyncExternalStore } from 'react';

/**
 * Settings of the hub that belong to this device (a phone and a laptop may want different ones), not to the account.
 * They live in localStorage. The password is never stored here, only the username, and only if asked for: saving the
 * password is the job of the password manager of the browser, which fills the plain login form.
 */
interface HubSettings {
    keepSignedIn: boolean; // Asks for a session that lasts until logout at the next login (and is what the toggle in the hub changes now)
    rememberUsername: boolean;
    savedUsername: string;
    simpleLogin: boolean; // The plain username/password form instead of the lockscreen
}

// v2: everything is on by default, so the choices stored under the old key (off by default) are not carried over
const STORAGE_KEY = 'homepie-hub-settings-v2';

const DEFAULTS: HubSettings = {
    keepSignedIn: true,
    rememberUsername: true,
    savedUsername: '',
    simpleLogin: true,
};

const read = (): HubSettings => {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<HubSettings>;
        return {
            keepSignedIn: stored.keepSignedIn ?? DEFAULTS.keepSignedIn,
            rememberUsername: stored.rememberUsername ?? DEFAULTS.rememberUsername,
            savedUsername: typeof stored.savedUsername === 'string' ? stored.savedUsername.slice(0, 64) : '',
            simpleLogin: stored.simpleLogin ?? DEFAULTS.simpleLogin,
        };
    } catch {
        return DEFAULTS;
    }
};

localStorage.removeItem('homepie-hub-settings');
let current: HubSettings = read();
const listeners = new Set<() => void>();

const getSettings = (): HubSettings => current;

const updateSettings = (changes: Partial<HubSettings>): void => {
    current = { ...current, ...changes };
    if (!current.rememberUsername) {
        current.savedUsername = ''; // Turning it off forgets the name
    }
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch {
        // Private mode or a full storage: the setting only lasts until the page is closed
    }
    listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

// Another tab changed them
window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
        current = read();
        listeners.forEach((listener) => listener());
    }
});

const useHubSettings = (): HubSettings => useSyncExternalStore(subscribe, getSettings);

export type { HubSettings };
export { getSettings, updateSettings, useHubSettings };
