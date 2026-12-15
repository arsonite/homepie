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
import React, { useCallback, useEffect, useState } from 'react';

// API
import * as AdminAPI from '@/api/admin.ts';
import type { AdminData, AdminUser, AdminUsers } from '@/api/admin.ts';

// Components
import { TeaButton } from '@teatype/components/input/TeaButton';
import { TeaInput } from '@teatype/components/input/TeaInput';
import { TeaModal } from '@teatype/components/TeaModal';
import TeaTable from '@teatype/components/TeaTable';

/** "lockkliye: 12, tickfit: 3" */
const summarize = (data: AdminData): string => {
    const parts = Object.entries(data).map(([database, models]) => `${database}: ${Object.values(models).reduce((sum, count) => sum + count, 0)}`);
    return parts.length ? parts.join(', ') : 'no data';
};

const countEntries = (data: AdminData): number => Object.values(data).reduce((sum, models) => sum + Object.values(models).reduce((inner, count) => inner + count, 0), 0);

type Action = { kind: 'delete'; user: AdminUser } | { kind: 'edit'; user: AdminUser } | { kind: 'orphans' };

interface DialogProps {
    action: Action;
    onClose: () => void;
    onDone: (message: string) => void;
    orphanCount: number;
}

const Dialog: React.FC<DialogProps> = ({ action, onClose, onDone, orphanCount }): React.JSX.Element => {
    const user = action.kind === 'orphans' ? null : action.user;
    const [username, setUsername] = useState<string>(user?.username ?? '');
    const [password, setPassword] = useState<string>('');
    const [busy, setBusy] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [typed, setTyped] = useState<string>('');

    const run = async (task: () => Promise<string>) => {
        setBusy(true);
        setError(null);
        try {
            onDone(await task());
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const save = () => {
        if (!user) return;
        const changes: { password?: string; username?: string } = {};
        if (username.trim() && username.trim().toLowerCase() !== user.username) changes.username = username.trim();
        if (password) changes.password = password;
        if (Object.keys(changes).length === 0) return onClose();
        void run(async () => {
            await AdminAPI.updateUser(user.id, changes);
            return `${user.username} was updated`;
        });
    };

    if (action.kind === 'edit' && user) {
        return (
            <TeaModal
                footer={
                    <>
                        <TeaButton disabled={busy} onClick={onClose}>Cancel</TeaButton>
                        <TeaButton loading={busy} onClick={save} theme='filled'>Save</TeaButton>
                    </>
                }
                isOpen
                onClose={onClose}
                title={`Edit ${user.username}`}
            >
                <div className='db-admin-editor'>
                    {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
                    {user.admin ? <p className='db-admin-note'>Administrators are listed by name, so only the password can be changed.</p> : null}
                    <TeaInput autoComplete='off' disabled={user.admin || busy} label='Username' maxLength={64} onChange={(event) => setUsername(event.target.value)} value={username} />
                    <TeaInput autoComplete='new-password' disabled={busy} hint='Leave empty to keep it. A new password logs the user out everywhere.' label='New password' onChange={(event) => setPassword(event.target.value)} type='password' value={password} />
                </div>
            </TeaModal>
        );
    }

    if (action.kind === 'delete' && user) {
        const confirmed = typed.trim().toLowerCase() === user.username;
        return (
            <TeaModal
                footer={
                    <>
                        <TeaButton disabled={busy} onClick={onClose}>Cancel</TeaButton>
                        <TeaButton disabled={!confirmed} loading={busy} onClick={() => void run(async () => {
                            const answer = await AdminAPI.deleteUser(user.id);
                            return `${user.username} and ${countEntries(answer.data)} entries were deleted`;
                        })} theme='danger'>
                            Delete for good
                        </TeaButton>
                    </>
                }
                isOpen
                onClose={onClose}
                title={`Delete ${user.username}`}
            >
                <div className='db-admin-editor'>
                    {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
                    <p>This deletes the user and everything it owns in every app ({summarize(user.data)}). It can not be undone.</p>
                    <TeaInput autoComplete='off' label={`Type "${user.username}" to confirm`} onChange={(event) => setTyped(event.target.value)} value={typed} />
                </div>
            </TeaModal>
        );
    }

    return (
        <TeaModal
            footer={
                <>
                    <TeaButton disabled={busy} onClick={onClose}>Cancel</TeaButton>
                    <TeaButton loading={busy} onClick={() => void run(async () => {
                        const answer = await AdminAPI.deleteOrphans();
                        return `The data of ${answer.owners} removed users was deleted`;
                    })} theme='danger'>
                        Delete orphaned data
                    </TeaButton>
                </>
            }
            isOpen
            onClose={onClose}
            title='Delete orphaned data'
        >
            <div className='db-admin-editor'>
                {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
                <p>This deletes the entries of {orphanCount} owners that are not users any more. Entries without any owner are not touched.</p>
            </div>
        </TeaModal>
    );
};

const formatBlocked = (seconds: number): string => (seconds > 0 ? `blocked ${Math.ceil(seconds / 60)} min` : '');

const UsersAdmin: React.FC = (): React.JSX.Element => {
    const [overview, setOverview] = useState<AdminUsers | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);
    const [action, setAction] = useState<Action | null>(null);

    const load = useCallback(async () => {
        try {
            setOverview(await AdminAPI.getUsers());
            setError(null);
        } catch (failure) {
            setError((failure as Error).message);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const unblock = async (user: AdminUser) => {
        try {
            await AdminAPI.updateUser(user.id, { unblock: true });
            setMessage(`${user.username} was unblocked`);
            void load();
        } catch (failure) {
            setError((failure as Error).message);
        }
    };

    const orphanCount = Object.keys(overview?.orphans ?? {}).length;
    const orphanEntries = Object.values(overview?.orphans ?? {}).reduce((sum, data) => sum + countEntries(data), 0);

    const columns = [
        { header: 'username', key: 'username', render: (user: AdminUser) => `${user.username}${user.admin ? ' (admin)' : ''}` },
        { header: 'id', key: 'id', render: (user: AdminUser) => user.id },
        { header: 'created', key: 'created_at', render: (user: AdminUser) => new Date(user.created_at).toLocaleString() },
        { header: 'data', key: 'data', render: (user: AdminUser) => summarize(user.data) },
        { header: 'status', key: 'status', render: (user: AdminUser) => formatBlocked(user.blocked_for) },
        {
            className: 'db-admin-actions',
            header: '',
            key: 'actions',
            render: (user: AdminUser) => (
                <div className='db-admin-row-actions'>
                    {user.blocked_for > 0 ? <TeaButton onClick={() => void unblock(user)} size='small'>Unblock</TeaButton> : null}
                    <TeaButton onClick={() => setAction({ kind: 'edit', user })} size='small'>Edit</TeaButton>
                    {user.admin ? null : <TeaButton onClick={() => setAction({ kind: 'delete', user })} size='small' theme='danger'>Delete</TeaButton>}
                </div>
            ),
        },
    ];

    return (
        <>
            {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
            {message ? <p className='db-admin-success' role='status'>{message}</p> : null}
            {overview?.unreachable.length ? (
                <p className='db-admin-note'>These databases are not running, their data is not listed and users can not be deleted until they are: {overview.unreachable.join(', ')}</p>
            ) : null}

            {orphanCount > 0 ? (
                <div className='db-admin-selection'>
                    <span>{orphanEntries} entries belong to {orphanCount} users that no longer exist.</span>
                    <TeaButton onClick={() => setAction({ kind: 'orphans' })} size='small' theme='danger'>Delete them</TeaButton>
                </div>
            ) : null}

            <TeaTable<AdminUser> className='db-admin-table' columns={columns} data={overview?.users ?? []} emptyMessage='No users' keyExtractor={(user) => user.id} loading={!overview && !error} />

            {action ? (
                <Dialog
                    action={action}
                    onClose={() => setAction(null)}
                    onDone={(done) => {
                        setAction(null);
                        setMessage(done);
                        void load();
                    }}
                    orphanCount={orphanCount}
                />
            ) : null}
        </>
    );
};

export default UsersAdmin;
