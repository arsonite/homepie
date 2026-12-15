# Copyright (C) 2024-2026 Burak Günaydin
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in
# all copies or substantial portions of the Software.

# Standard-library imports
import json
import os
import threading
from pathlib import Path

# Third-party imports
from teatype.db.hsdb.tenancy import signed_header_admin
from teatype.io import env, path
from teatype.logging import log
from teatype.modulo.hsdb import hsdb

# Local imports
from server.models import User

# Settings of .env next to this file, variables that are already set win over it
_preset = dict(os.environ)
env.load(path.join(path.caller_parent(), '.env'))
os.environ.update(_preset)

DB_NAME = 'homepie'
MODELS = [User]
PORT = int(env.get('HOMEPIE_HSDB_PORT', 8769))
USERS_FILE = Path(env.get('HOMEPIE_DATA_PATH', '/var/lib/homepie')) / 'users.json'
SYNC_INTERVAL_SECONDS = int(env.get('HOMEPIE_HSDB_SYNC_SECONDS', 5))

def read_users() -> tuple:
    """
    The users of the auth server: {name: {id, created_at}} and the id of the legacy owner. The password never leaves the file.
    """
    document = json.loads(USERS_FILE.read_text(encoding='utf-8'))
    users = {name: {'id': entry['id'], 'registered': entry.get('created_at', '')} for name, entry in document.get('users', {}).items() if entry.get('id')}
    return users, document.get('legacy_owner')

def sync(db) -> int:
    """
    Makes the User entries match users.json: new users are added with their id as the entry id and a user that is gone from the
    file is deleted (what it owned in the apps is removed by the admin dashboard). Returns the number of changes.
    """
    try:
        users, legacy_owner = read_users()
    except (OSError, ValueError):
        return 0 # No file (yet) or it is being replaced, the next round tries again
    known = {row['id']: row for row in db.all('User')}
    changes = 0
    for name, user in users.items():
        row = known.get(user['id'])
        wanted = {'active': True, 'legacy_owner': user['id'] == legacy_owner, 'registered': user['registered'], 'username': name}
        if row is None:
            db.create('User', {**wanted, 'id': user['id']})
            changes += 1
        elif any(row.get(key) != value for key, value in wanted.items()):
            db.update('User', user['id'], wanted)
            changes += 1
    ids = {user['id'] for user in users.values()}
    for user_id in known:
        if users and user_id not in ids: # An empty file is never taken as "everybody is gone"
            db.delete('User', user_id)
            changes += 1
    return changes

def sync_loop(db) -> None:
    while True:
        try:
            if sync(db):
                log(f'Users: {db.server.counts()}')
        except Exception as error: # Must never take the server down
            log(f'User sync failed: {error}')
        threading.Event().wait(SYNC_INTERVAL_SECONDS)

if __name__ == '__main__':
    # Only reachable from this machine and not behind nginx: the apps never talk to it, they get the user id from the auth server
    # The admin dashboard of the hub may look at the users but not change them: the next sync would undo it
    admin = signed_header_admin(env.get('HOMEPIE_ASSERTION_KEY_FILE', '/var/lib/homepie/secrets/assertion.key'), read_only=True)
    db = hsdb.init(DB_NAME, models=MODELS, port=PORT, root_path=env.get('HOMEPIE_HSDB_PATH'), admin=admin)
    if not db.server:
        raise SystemExit(f'"{DB_NAME}" is already hosted by another process')
    log(f'Users: {db.server.counts()}')
    threading.Thread(target=sync_loop, args=(db,), name='user-sync', daemon=True).start()
    db.server.join() # Blocks until Ctrl+C, the server lives in this process
