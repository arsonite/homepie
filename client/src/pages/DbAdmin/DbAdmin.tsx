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
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

// API
import * as AdminAPI from '@/api/admin.ts';
import type { AdminAttribute, AdminDatabase, AdminOverview, AdminPage, AdminRow } from '@/api/admin.ts';

// Components
import { TeaButton } from '@teatype/components/input/TeaButton';
import { TeaCheckbox } from '@teatype/components/input/TeaCheckbox';
import { TeaInput, TeaSelect, TeaTextarea } from '@teatype/components/input/TeaInput';
import { TeaModal } from '@teatype/components/TeaModal';
import TeaTable, { TeaTablePagination } from '@teatype/components/TeaTable';

import UsersAdmin from './UsersAdmin.tsx';

// Style
import './_style/DbAdmin.scss';

const PAGE_SIZE = 25;
/** The tab of the user administration, no database has this name (they are lowercase words) */
const USERS_TAB = '@users';
const SEARCH_DELAY_MS = 300;
/** Never edited by hand: identity, bookkeeping and the owner (the server refuses them as well) */
const LOCKED_ATTRIBUTES = new Set(['created_at', 'id', 'updated_at', 'user_id']);
const MAX_COLUMNS = 5;

const asText = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');

const shorten = (value: unknown, length = 80): string => {
    const text = asText(value).replace(/\s+/g, ' ');
    return text.length > length ? `${text.slice(0, length)}…` : text;
};

const formatDate = (value: unknown): string => {
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? asText(value) : date.toLocaleString();
};

/** The text of an input for a value, and back again. Anything that is not a plain string, number or bool is edited as JSON. */
const toField = (attribute: AdminAttribute, value: unknown): string =>
    value === null || value === undefined ? '' : attribute.type === 'str' || attribute.type === 'int' || attribute.type === 'float' ? String(value) : attribute.type === 'bool' ? String(value) : JSON.stringify(value, null, 2);

const fromField = (attribute: AdminAttribute, text: string): unknown => {
    if (text === '' && !attribute.required && attribute.type !== 'str') return null;
    switch (attribute.type) {
        case 'str':
            return text;
        case 'int':
        case 'float': {
            const number = Number(text);
            if (text.trim() === '' || Number.isNaN(number) || (attribute.type === 'int' && !Number.isInteger(number))) {
                throw new Error(`"${text}" is not a${attribute.type === 'int' ? 'n integer' : ' number'}`);
            }
            return number;
        }
        case 'bool':
            return text === 'true';
        default:
            try {
                return JSON.parse(text);
            } catch {
                throw new Error('This is not valid JSON');
            }
    }
};

interface EditorProps {
    database: AdminDatabase;
    model: string;
    onChanged: () => void;
    onClose: () => void;
    row: AdminRow;
    users: Record<string, string>;
}

const Editor: React.FC<EditorProps> = ({ database, model, onChanged, onClose, row, users }): React.JSX.Element => {
    const schema = database.models[model].schema;
    const editable = Object.entries(schema.attributes).filter(([name, attribute]) => attribute.editable && !attribute.computed && !attribute.raw_file && !LOCKED_ATTRIBUTES.has(name));
    const [fields, setFields] = useState<Record<string, string>>(() => Object.fromEntries(editable.map(([name, attribute]) => [name, toField(attribute, row[name])])));
    const [confirming, setConfirming] = useState<boolean>(false);
    const [busy, setBusy] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const readOnly = database.read_only;

    const save = async () => {
        setError(null);
        const changes: Record<string, unknown> = {};
        try {
            for (const [name, attribute] of editable) {
                if (fields[name] === toField(attribute, row[name])) continue;
                changes[name] = fromField(attribute, fields[name]);
            }
        } catch (failure) {
            return setError((failure as Error).message);
        }
        if (Object.keys(changes).length === 0) return onClose();
        setBusy(true);
        try {
            await AdminAPI.updateEntry(database.name, model, row.id, changes);
            onChanged();
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        setError(null);
        setBusy(true);
        try {
            await AdminAPI.deleteEntry(database.name, model, row.id);
            onChanged();
        } catch (failure) {
            setError((failure as Error).message);
            setConfirming(false);
        } finally {
            setBusy(false);
        }
    };

    const owner = typeof row.user_id === 'string' ? row.user_id : null;
    const fixed = Object.keys(row).filter((name) => !editable.some(([editableName]) => editableName === name));

    return (
        <TeaModal
            footer={
                readOnly ? (
                    <TeaButton onClick={onClose}>Close</TeaButton>
                ) : confirming ? (
                    <>
                        <span className='db-admin-confirm'>Delete this entry for good?</span>
                        <TeaButton disabled={busy} onClick={() => setConfirming(false)}>Cancel</TeaButton>
                        <TeaButton loading={busy} onClick={() => void remove()} theme='danger'>Yes, delete</TeaButton>
                    </>
                ) : (
                    <>
                        <TeaButton disabled={busy} onClick={() => setConfirming(true)} theme='danger' variant='borderless'>Delete</TeaButton>
                        <TeaButton disabled={busy} onClick={onClose}>Cancel</TeaButton>
                        <TeaButton loading={busy} onClick={() => void save()} theme='filled'>Save</TeaButton>
                    </>
                )
            }
            isOpen
            onClose={onClose}
            size='lg'
            title={`${model} ${row.id}`}
        >
            <div className='db-admin-editor'>
                {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
                {readOnly ? <p className='db-admin-note'>This database is read-only here.</p> : null}

                <dl className='db-admin-fixed'>
                    {owner ? (
                        <>
                            <dt>Owner</dt>
                            <dd>{users[owner] ?? owner}</dd>
                        </>
                    ) : null}
                    {fixed.filter((name) => name !== 'user_id').map((name) => (
                        <React.Fragment key={name}>
                            <dt>{name}</dt>
                            <dd>{name.endsWith('_at') ? formatDate(row[name]) : shorten(row[name], 300)}</dd>
                        </React.Fragment>
                    ))}
                </dl>

                {editable.map(([name, attribute]) => {
                    const common = { disabled: readOnly || busy, label: name, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setFields((current) => ({ ...current, [name]: event.target.value })), value: fields[name] };
                    if (attribute.type === 'bool') {
                        return <TeaSelect key={name} {...common} options={[{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }]} />;
                    }
                    const multiline = !['int', 'float'].includes(attribute.type) && (attribute.type !== 'str' || fields[name].length > 80 || fields[name].includes('\n'));
                    return multiline ? (
                        <TeaTextarea key={name} {...common} hint={attribute.description ?? undefined} rows={Math.min(14, Math.max(3, fields[name].split('\n').length + 1))} />
                    ) : (
                        <TeaInput key={name} {...common} hint={attribute.description ?? undefined} />
                    );
                })}
            </div>
        </TeaModal>
    );
};

const DbAdmin: React.FC = (): React.JSX.Element => {
    const [overview, setOverview] = useState<AdminOverview | null>(null);
    const [dbName, setDbName] = useState<string>('');
    const [chosenModel, setModel] = useState<string>('');
    const [search, setSearch] = useState<string>('');
    const [query, setQuery] = useState<string>('');
    const [owner, setOwner] = useState<string>('');
    const [page, setPage] = useState<number>(1);
    const [data, setData] = useState<AdminPage | null>(null);
    const [loading, setLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [selected, setSelected] = useState<AdminRow | null>(null);
    const [checked, setChecked] = useState<Set<string>>(new Set());
    const [confirmingBulk, setConfirmingBulk] = useState<boolean>(false);
    const [bulkBusy, setBulkBusy] = useState<boolean>(false);
    const [notice, setNotice] = useState<string | null>(null);

    const loadOverview = useCallback(async () => {
        try {
            const next = await AdminAPI.getOverview();
            setOverview(next);
            setError(null);
            setDbName((current) => (current === USERS_TAB || next.databases.some((database) => database.name === current) ? current : (next.databases.find((database) => database.online) ?? next.databases[0])?.name ?? ''));
        } catch (failure) {
            setError((failure as Error).message);
        }
    }, []);

    useEffect(() => {
        void loadOverview();
    }, [loadOverview]);

    const database = overview?.databases.find((candidate) => candidate.name === dbName) ?? null;
    const models = useMemo(() => Object.keys(database?.models ?? {}), [database]);

    // The first model of a database when the chosen one does not exist in it, so that a request is never made for a model of another database
    const model = models.includes(chosenModel) ? chosenModel : (models[0] ?? '');

    useEffect(() => {
        setPage(1);
        setOwner('');
    }, [dbName]);

    // What is ticked belongs to one list, never carry it over to another
    useEffect(() => {
        setChecked(new Set());
        setConfirmingBulk(false);
        setNotice(null);
    }, [dbName, model, owner, page, query]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setQuery(search.trim());
            setPage(1);
        }, SEARCH_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [search]);

    const loadEntries = useCallback(async () => {
        if (!database?.online || !model) {
            return setData(null);
        }
        setLoading(true);
        try {
            setData(await AdminAPI.getEntries(database.name, model, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, owner, q: query }));
            setError(null);
        } catch (failure) {
            setError((failure as Error).message);
            setData(null);
        } finally {
            setLoading(false);
        }
    }, [database, model, owner, page, query]);

    useEffect(() => {
        void loadEntries();
    }, [loadEntries]);

    const toggle = useCallback((id: string, on: boolean) => {
        setChecked((current) => {
            const next = new Set(current);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });
    }, []);

    const columns = useMemo(() => {
        const attributes = Object.entries(database?.models[model]?.schema.attributes ?? {}).filter(([name, attribute]) => !LOCKED_ATTRIBUTES.has(name) && !attribute.raw_file).slice(0, MAX_COLUMNS);
        return [
            ...(database?.read_only ? [] : [{ className: 'db-admin-check', header: '', key: 'select', render: (row: AdminRow) => <TeaCheckbox checked={checked.has(row.id)} onChange={(on) => toggle(row.id, on)} /> }]),
            ...attributes.map(([name]) => ({ header: name, key: name, render: (row: AdminRow) => shorten(row[name]) })),
            { header: 'owner', key: 'owner', render: (row: AdminRow) => (typeof row.user_id === 'string' ? overview?.users[row.user_id] ?? row.user_id : '') },
            { header: 'created', key: 'created_at', render: (row: AdminRow) => formatDate(row.created_at) },
            {
                className: 'db-admin-actions',
                header: '',
                key: 'actions',
                render: (row: AdminRow) => (
                    <TeaButton onClick={() => setSelected(row)} size='small'>
                        {database?.read_only ? 'View' : 'Edit'}
                    </TeaButton>
                ),
            },
        ];
    }, [checked, database, model, overview, toggle]);

    const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
    const users = overview?.users ?? {};

    const changed = () => {
        setSelected(null);
        void loadEntries();
        void loadOverview(); // The counts
    };

    const rows = data?.rows ?? [];
    const allChecked = rows.length > 0 && rows.every((row) => checked.has(row.id));

    const removeChecked = async () => {
        if (!database) return;
        setBulkBusy(true);
        try {
            const result = await AdminAPI.deleteEntries(database.name, model, [...checked]);
            setNotice(`${result.deleted} deleted${result.failed.length ? `, ${result.failed.length} failed: ${result.failed[0].error}` : ''}`);
            setError(null);
        } catch (failure) {
            setError((failure as Error).message);
        } finally {
            setBulkBusy(false);
            setChecked(new Set());
            setConfirmingBulk(false);
            void loadEntries();
            void loadOverview();
        }
    };

    return (
        <div id='db-admin'>
            <header id='db-admin-header'>
                <Link id='db-admin-back' to='/hub'>← Hub</Link>
                <h1>Database administration</h1>
                {database?.read_only && database.online ? <span className='db-admin-badge'>read-only</span> : null}
            </header>

            {error ? <p className='db-admin-error' role='alert'>{error}</p> : null}
            {notice ? <p className='db-admin-success' role='status'>{notice}</p> : null}

            <div id='db-admin-tabs' role='tablist'>
                {overview?.databases.map((candidate) => (
                    <button
                        aria-selected={candidate.name === dbName}
                        className={`db-admin-tab${candidate.name === dbName ? ' active' : ''}${candidate.online ? '' : ' offline'}`}
                        key={candidate.name}
                        onClick={() => setDbName(candidate.name)}
                        role='tab'
                        type='button'
                    >
                        {candidate.name}
                        {candidate.online ? null : <small>offline</small>}
                    </button>
                ))}
                <button aria-selected={dbName === USERS_TAB} className={`db-admin-tab${dbName === USERS_TAB ? ' active' : ''}`} onClick={() => setDbName(USERS_TAB)} role='tab' type='button'>
                    users
                </button>
            </div>

            {dbName === USERS_TAB ? <UsersAdmin /> : null}

            {database && !database.online ? (
                <p className='db-admin-note'>This database is not running, or has to be restarted to be administrable (scripts/start server --detached in its repository).</p>
            ) : null}

            {dbName !== USERS_TAB && database?.online ? (
                <>
                    <div id='db-admin-filters'>
                        <TeaSelect
                            label='Model'
                            onChange={(event) => { setModel(event.target.value); setPage(1); }}
                            options={models.map((name) => ({ label: `${name} (${database.models[name].count})`, value: name }))}
                            value={model}
                        />
                        <TeaSelect
                            label='Owner'
                            onChange={(event) => { setOwner(event.target.value); setPage(1); }}
                            options={[{ label: 'Everyone', value: '' }, ...Object.entries(users).map(([id, name]) => ({ label: name, value: id }))]}
                            value={owner}
                        />
                        <TeaInput label='Search' onChange={(event) => setSearch(event.target.value)} placeholder='Text in any value' value={search} />
                    </div>

                    {database.read_only ? null : (
                        <div className='db-admin-selection'>
                            <TeaCheckbox checked={allChecked} disabled={rows.length === 0} label='Select this page' onChange={(on) => setChecked(on ? new Set(rows.map((row) => row.id)) : new Set())} />
                            {checked.size > 0 ? (
                                confirmingBulk ? (
                                    <>
                                        <span className='db-admin-confirm'>Delete {checked.size} entries for good?</span>
                                        <TeaButton disabled={bulkBusy} onClick={() => setConfirmingBulk(false)} size='small'>Cancel</TeaButton>
                                        <TeaButton loading={bulkBusy} onClick={() => void removeChecked()} size='small' theme='danger'>Yes, delete</TeaButton>
                                    </>
                                ) : (
                                    <>
                                        <span>{checked.size} selected</span>
                                        <TeaButton onClick={() => setConfirmingBulk(true)} size='small' theme='danger'>Delete selected</TeaButton>
                                    </>
                                )
                            ) : null}
                        </div>
                    )}

                    <TeaTable<AdminRow>
                        className='db-admin-table'
                        columns={columns}
                        data={rows}
                        emptyMessage='No entries'
                        keyExtractor={(row) => row.id}
                        loading={loading}
                    />

                    <TeaTablePagination currentPage={Math.min(page, totalPages)} onPageChange={setPage} totalItems={data?.total ?? 0} totalPages={totalPages} />
                </>
            ) : null}

            {selected && database ? <Editor database={database} model={model} onChanged={changed} onClose={() => setSelected(null)} row={selected} users={users} /> : null}
        </div>
    );
};

export default DbAdmin;
