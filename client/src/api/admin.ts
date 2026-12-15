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
 * Client for the admin dashboard API of the auth server (src/server/homepie_auth/admin.py). The server only answers
 * administrators, whatever this client shows.
 */

const ADMIN_API_ROUTE = '/api/admin';

interface AdminAttribute {
    computed: boolean;
    description: string | null;
    editable: boolean;
    raw_file: string | null;
    required: boolean;
    type: string;
}

interface AdminModel {
    count: number;
    schema: { attributes: Record<string, AdminAttribute>; relations: Record<string, { editable: boolean; target_model: string; type: string }> };
}

interface AdminDatabase {
    models: Record<string, AdminModel>;
    name: string;
    online: boolean;
    owner_attribute?: string | null;
    /** Entries of a read-only database can be looked at but neither changed nor deleted */
    read_only: boolean;
}

interface AdminOverview {
    databases: AdminDatabase[];
    /** Username by user id, to show whom an entry belongs to */
    users: Record<string, string>;
}

type AdminRow = Record<string, unknown> & { id: string };

interface AdminPage {
    limit: number;
    offset: number;
    rows: AdminRow[];
    total: number;
}

class AdminError extends Error {
    public readonly status: number;

    public constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const request = async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    let response: Response;
    try {
        response = await fetch(`${ADMIN_API_ROUTE}${path}`, {
            ...init,
            credentials: 'same-origin',
            headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
        });
    } catch {
        throw new AdminError(0, 'The server cannot be reached');
    }
    if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { detail?: unknown };
        throw new AdminError(response.status, typeof data.detail === 'string' ? data.detail : `Request failed (${response.status})`);
    }
    return (await response.json()) as T;
};

const getOverview = (): Promise<AdminOverview> => request<AdminOverview>('/db');

const getEntries = (db: string, model: string, params: { limit: number; offset: number; owner: string; q: string }): Promise<AdminPage> => {
    const query = new URLSearchParams({ limit: String(params.limit), offset: String(params.offset) });
    if (params.owner) query.set('owner', params.owner);
    if (params.q) query.set('q', params.q);
    return request<AdminPage>(`/db/${encodeURIComponent(db)}/${encodeURIComponent(model)}?${query}`);
};

const updateEntry = (db: string, model: string, id: string, changes: Record<string, unknown>): Promise<AdminRow> =>
    request<AdminRow>(`/db/${encodeURIComponent(db)}/${encodeURIComponent(model)}/${encodeURIComponent(id)}`, { body: JSON.stringify(changes), method: 'PATCH' });

const deleteEntry = (db: string, model: string, id: string): Promise<{ deleted: boolean }> =>
    request(`/db/${encodeURIComponent(db)}/${encodeURIComponent(model)}/${encodeURIComponent(id)}`, { method: 'DELETE' });

const deleteEntries = (db: string, model: string, ids: string[]): Promise<{ deleted: number; failed: { error: string; id: string }[] }> =>
    request(`/db/${encodeURIComponent(db)}/${encodeURIComponent(model)}/bulk-delete`, { body: JSON.stringify({ ids }), method: 'POST' });

/** database -> model -> entries */
type AdminData = Record<string, Record<string, number>>;

interface AdminUser {
    admin: boolean;
    /** Seconds the user is still blocked after too many wrong passwords, 0 if not */
    blocked_for: number;
    created_at: string;
    /** What the user owns, per database */
    data: AdminData;
    id: string;
    username: string;
}

interface AdminUsers {
    /** Owners of entries that are no longer users, by owner id */
    orphans: Record<string, AdminData>;
    /** Databases that could not be asked, their data can not be counted nor deleted */
    unreachable: string[];
    users: AdminUser[];
}

const getUsers = (): Promise<AdminUsers> => request<AdminUsers>('/users');

const updateUser = (id: string, changes: { password?: string; unblock?: boolean; username?: string }): Promise<unknown> =>
    request(`/users/${encodeURIComponent(id)}`, { body: JSON.stringify(changes), method: 'PATCH' });

const deleteUser = (id: string): Promise<{ data: AdminData; deleted: boolean }> => request(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });

const deleteOrphans = (): Promise<{ deleted: AdminData; owners: number }> => request('/orphans', { method: 'DELETE' });

export { AdminError, deleteEntries, deleteEntry, deleteOrphans, deleteUser, getEntries, getOverview, getUsers, updateEntry, updateUser };
export type { AdminAttribute, AdminData, AdminDatabase, AdminModel, AdminOverview, AdminPage, AdminRow, AdminUser, AdminUsers };
