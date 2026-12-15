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

# Third-party imports
from teatype.db.hsdb.core import HSDBAttribute, HSDBModel

# A person who can log in to homepie. The id of the entry IS the user id that all the data of the apps is tagged with
# (user_id of lockkliye, tickfit and knitpick). Nothing secret is in here: the passwords stay in the encrypted users.json of the auth
# server, which this database only mirrors (homepie_server.py), so a broken database can never lock anybody out.
class User(HSDBModel):
    active       = HSDBAttribute(bool, required=True, description='False once the user was deleted from the auth server, the entry stays so its id is never reused')
    legacy_owner = HSDBAttribute(bool, description='Owns the data of the time before the apps had users')
    registered   = HSDBAttribute(str, description='When the auth server created the user (ISO 8601)')
    username     = HSDBAttribute(str, required=True)
