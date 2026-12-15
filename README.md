<a name="readme-top"></a>

<!-- PROJECT LOGO -->
<br />
<div align="center">
  <a href="https://github.com/arsonite/homepie">
    <img src="files/homepie-logo.png" alt="homepie icon" width="80" height="80">
  </a>

<h1 align="center">homepie</h3>
  <p align="center">
    This is the platform that powers all of my self-hosted web-apps
    <br />
    ·
    <a href="https://github.com/arsonite/homepie/issues">Report Bug</a>
    ·
    <a href="https://github.com/arsonite/homepie/issues">Request Feature</a>
  </p>
</div>

<!-- TABLE OF CONTENTS -->
<summary>Table of Contents</summary>
<ol>
  <li><a href="#deployment">Deployment</a></li>
  <li><a href="#troubleshooting">Troubleshooting</a></li>
  <li><a href="#contributing">Contributing</a></li>
  <li><a href="#license">License</a></li>
  <li><a href="#contact">Contact</a></li>
</ol>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

### Built With

-   [![React][React.js]][React-url]
-   [![TypeScript][TypeScript]][TypeScript-url]
-   [![Redis][redis]][redis-url]
-   [![Celery][celery]][celery-url]
-   nginx (reverse proxy), Cloudflare (DNS), Let's Encrypt (TLS)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- DEPLOYMENT -->

## Deployment

```
browser ─► Cloudflare DNS ─► router (80/443) ─► nginx ─┬─ homepie.net           landing page (client/build)
                                                       ├─ lockkliye.homepie.net ─► 127.0.0.1:8101
                                                       ├─ tickfit.homepie.net   ─► 127.0.0.1:8104
                                                       ├─ knitpick.homepie.net  ─► 127.0.0.1:8105
                                                       └─ <app>.homepie.net     ─► see nginx/conf.d/00-homepie-apps.conf
                         every request is checked first by the auth server (FastAPI, 127.0.0.1:8888)
```

All scripts are in [`scripts/`](scripts) (`build`, `client`, `server`) and can be run from anywhere. Needs Ubuntu 22.04,
`node` and `pnpm`.

### Production, fresh server

```bash
scripts/entrypoint     # runs all steps below one by one and asks before each, so you can skip finished ones
```

Or run the steps yourself:

```bash
scripts/build/setup-cloudflare-credentials     # Cloudflare API token (see "DNS setup" below)
scripts/build/setup-periodic-cloudflare-ddns   # DNS records follow the public IP
scripts/build/install-ssl                      # wildcard certificate for homepie.net + *.homepie.net
scripts/build/install-nginx                    # nginx + firewall

scripts/server/install                         # /var/lib/homepie, python venv, encryption key
scripts/server/manage-users add <name>         # without a user nobody can log in
scripts/users-db/start                         # mirrors the users into the HSDB `homepie` (optional)
scripts/client/start-client-prod               # build client, install nginx config, start auth server, health check
```

Router: forward **TCP 80 and 443** to the server (`192.168.2.134`, pinned by `modify-netplan`).

**Update** after a `git pull`: `scripts/build/deploy` (or only `deploy client`, `deploy nginx`, `deploy auth`).

### Development

```bash
scripts/client/install                    # once
scripts/client/start --env dev            # https://localhost:5173, also starts the auth server (dev mode). Ctrl+C stops both
scripts/client/start --env dev --https-port   # port 443 with the nginx certificate (grants node the low-port capability, offers to pause nginx until `stop`)
scripts/client/start --env prod           # build, publish and nginx, same as start-client-prod
scripts/client/stop                       # stops a detached (--detached) dev server, --auth also stops the auth server
```

The start and stop scripts need the teatype environment (`source /usr/local/src/teatype/teatype-venv/bin/activate`).

Dev mode needs a user too (`manage-users add <name>`). The login works on the dev origin only, not on the apps.

### Auth server and users

```bash
scripts/server/start --env prod --detached   # background, stops a running one first. Logs: /var/lib/homepie/run/logs/
scripts/server/start --env prod              # foreground
scripts/server/start --env dev               # auto-reload, cookies for plain http (add --detached for the background)
scripts/server/stop
scripts/server/is-running
scripts/server/manage-users add|passwd|delete|list [name]
```

The start, stop and is-running scripts need the teatype environment, like the client ones (`deploy` activates it itself).

-   Nothing starts at boot. After a reboot run `scripts/server/start --env prod --detached`; until then nginx answers `500`.
-   User changes apply immediately. Changing a password logs that user out everywhere.
-   Users live in `/var/lib/homepie/users.json` (scrypt hashes, additionally encrypted with
    `/var/lib/homepie/secrets/users.key`). **Back up that key**, without it the users are unreadable.
-   Tests: `pip install -r server/requirements/auth-test.txt && python -m pytest server`.

### How the login works

-   The lockscreen asks for the username, then the password (`Esc` goes back; on a phone tap the logo to open the
    keyboard). One request to `POST /api/auth/login` follows.
-   The session is the cookie `homepie_session` (`HttpOnly`, `Secure`, `Domain=.homepie.net`), valid on `homepie.net`
    and all subdomains. 72 h idle / 30 days max. nginx checks it for **every** request via `auth_request`:
    unauthenticated visitors are redirected to `https://homepie.net/login` (from an app with `?app=<name>`).
-   Apps get the user in the headers `X-Homepie-User` and `X-Homepie-Assertion` and never see the session cookie. They
    must listen on `127.0.0.1` only (a direct hit gets no valid assertion, so the data API answers `401`).
-   3 wrong passwords in a row (the 3 hearts) **block that user for 10 minutes** (`HOMEPIE_AUTH_BLOCK_MINUTES`,
    attempts: `HOMEPIE_AUTH_MAX_FAILED_ATTEMPTS`). Nothing is deleted. During the block every attempt is refused, even
    with the right password, and the lockscreen shows a countdown. Trade-off: anyone who knows a username can block it
    for 10 minutes; a blocked login resets itself, there is no unblock command.
-   5 failed logins per client lock login for 15 minutes.
-   **Hub settings** (gear next to your name, stored per device in the browser, **all on by default**, switch them off there): plain username/password form instead
    of the lockscreen (browsers can autofill it), remember the username, and *keep me signed in until I log out*
    (400 day cookie, renewed on use, ended by logout or a password change). The password is never stored.

### Registering new users

The login screen offers **Register a new user** (username, password twice, invite code if one is set). The server
creates the user, logs it in and the user gets an empty data space in every app (see below). Same username and password
rules as `manage-users`. Settings in `.env` (restart the auth server, `deploy auth`):

| Variable                       | Effect                                                              |
| ------------------------------ | ------------------------------------------------------------------- |
| `HOMEPIE_AUTH_REGISTRATION`    | `false` hides the button and refuses `POST /api/auth/register`      |
| `HOMEPIE_AUTH_INVITE_CODE`     | Visitors must enter this code to register (empty: anyone can)       |
| `HOMEPIE_AUTH_MAX_USERS`       | Registration stops once this many users exist (default 25)          |

The endpoint is public, so it is throttled: 5 tries per client and hour (auth server) plus the nginx login limit.
**Trade-off:** with an empty invite code anybody who finds the site can create accounts that use your disk and CPU. Set an
invite code, or turn registration off, once you do not need it.

### Several users and data separation

Every user has a stable id (in `users.json`; the oldest user is the *legacy owner*). The data of all apps is separated by it:

-   nginx asks the auth server, which answers with a signed assertion (HMAC, valid 60 s, key
    `/var/lib/homepie/secrets/assertion.key`, created automatically). nginx overwrites `X-Homepie-Assertion` on every
    request, so a client cannot forge it.
-   Apps use `hsdb.init(..., tenancy=signed_header_owner(<key file>))` (teatype). Every entry carries `user_id`; reads
    and writes only touch the own entries, requests without a valid assertion get `401`.
-   Existing data is stamped with the legacy owner's id by the migrations `lockkliye/migrations/0001_owned_by_user.py`
    and `tickfit/migrations/0008_owned_by_user.py`. **Back up `/var/lib/hsdb` before the first start.** Knitpick has
    no data from before there were users, so it needs no migration.
-   The frontend asks `/_homepie/me` (answered by nginx) and gives other users separate IndexedDB names
    (`<name>--<userId>`); the legacy owner keeps the old names. Service workers never cache `/hsdb/` or `/_homepie/`.
-   The user list is mirrored into the HSDB `homepie` (model `User`, `id` = user id, no secrets) by
    `scripts/users-db/start|stop|is-running` (port `HOMEPIE_HSDB_PORT`, localhost only, no nginx route). Credentials stay
    in `users.json`, so logging in never depends on that database.

### Admin dashboard (database administration)

Administrators get a **Database** tile on the hub (route `/admin/db`) to view, search, edit and delete the entries of
every HSDB database, one tab per database (`lockkliye`, `tickfit`, `knitpick`, `homepie`), with model, owner filter and
text search. Who is an administrator: `HOMEPIE_AUTH_ADMINS` in `.env` (comma separated usernames, default `burak`).
Nobody can register such a name.

How it is built, and why it is safe:

-   The databases keep their data in memory, so the dashboard has to ask the running servers. Each HSDB server has an
    admin plane `/hsdb-admin/*` (teatype, only when it has a tenancy). nginx never routes to it, and a database
    only answers a separate `admin1` assertion that is signed with the same key but is a different message than the
    `v1` assertion of a user, valid 30 seconds.
-   Only the auth server signs it, only for administrators, and only server to server on localhost. It finds the
    running databases through `<HOMEPIE_ADMIN_HSDB_PATH>/*/runtime/server.json` (loopback addresses only). The browser
    talks to `/api/admin/db/*` of the auth server, which checks the session username against the admin list on every
    request (and the `Origin` for changes). Edits keep an entry with its owner, an owner cannot be changed from here.
-   The values are checked against the model before they are stored (also for the apps' own API now): a wrong type is
    answered with `400` instead of being saved and making the entry unloadable at the next start.
-   **Mass deletion**: tick entries (or *Select this page*) and use *Delete selected*, after a confirmation. Up to 500 per
    request (`POST /api/admin/db/<db>/<Model>/bulk-delete`), failures are reported per entry.
-   **Users tab**: lists the users with what they own per database. *Edit* renames a user (not administrators, they are
    listed by name), sets a new password (ends its sessions) and *Unblock* clears the 10 minute block after wrong
    passwords. *Delete* (type the name to confirm) removes the user and everything it owns in every database
    (`/hsdb-admin/purge`). It is refused, and the user kept, while a database is not running, because its data would be
    left behind. Administrators cannot be deleted. *Orphaned data* (entries of owners that are not users any more) is
    listed and can be deleted; entries without any owner are shown in none of this and never deleted.
-   The `homepie` database (the user list) is **read-only** here. It is mirrored from `users.json` every few seconds, so
    an edit would silently be undone. Users are managed in the Users tab or with `manage-users`; a user that is gone from
    `users.json` is removed from the mirror, too.

An HSDB server needs a restart once to get the admin plane (`scripts/start server --detached` in its repository,
`scripts/users-db/start --detached` here); until then its tab says *offline*. `deploy nginx` applies the
`/api/admin/` location (26 MB bodies, large notes), `deploy auth` the server, `deploy client` the dashboard.

### Hardening (nginx)

Security headers (HSTS, CSP subset, COOP/CORP, Permissions-Policy), request and connection limits, body limits (1 MB on
homepie.net, 26 MB on apps), `server_tokens off` and `404` for dotfiles and files such as `.env`, `.sql`, `.log`, `.key`
are in `nginx/snippets/homepie-*.conf` and `nginx/conf.d/00-homepie-hardening.conf`. Apply with `scripts/build/deploy nginx`.

### Configuration

[`.env.template`](.env.template) defines all settings; the scripts copy it to the git-ignored `.env` on first use and
never overwrite your values (precedence: environment > `.env` > `DEFAULT_*`).

Runtime data of every project lives in `/var/lib/<project>` (`homepie`, `knitpick`, `lockkliye`, `teatype`, `tickfit`), never in the repo:
`run/` (pids, logs, sessions), `secrets/` (mode 700), `tmp/`. `setup-data-dirs [project|all]` creates them.

### Adding an app

1. Let it listen on `127.0.0.1:<port>` and let it run on `/` (no base path).
2. Add `<name> 127.0.0.1:<port>;` to the first map of [`nginx/conf.d/00-homepie-apps.conf`](nginx/conf.d/00-homepie-apps.conf). To support a production build as well, add the app to `$homepie_static` (its `dist/`, readable by `www-data`) and `$homepie_api` (its HSDB server `host:port`) there.
3. Add a tile in [`client/src/apps/registry.ts`](client/src/apps/registry.ts).
4. `scripts/build/deploy`

No DNS or certificate change needed. Every app is its own origin (`<name>.homepie.net`), so it can be added to the iOS
home screen as a separate web app. The session cookie covers all subdomains: while you are logged in there is no
redirect at all, only an expired session sends you to the lockscreen and back.

**Production builds**: `nginx/snippets/homepie-app.conf` serves `dist/` of an app (`$homepie_static`) when it has an `index.html`, and otherwise proxies to the dev server of the map, decided per request. The app's `start build` puts `dist/` there, its `start client` removes it, so switching needs no nginx reload. `/hsdb/` always goes to `$homepie_api`, `/assets/` is cached for a year, `index.html` and the service worker never. Needs `deploy nginx` once.

### DNS setup (once)

<details>
<summary>Namecheap → Cloudflare, API token, DDNS, certificate</summary>

1. **Nameservers**: add `homepie.net` to Cloudflare (Free plan). At Namecheap → Domain List → Manage → Nameservers
   choose **Custom DNS** and enter the two Cloudflare nameservers; disable DNSSEC. From then on all DNS records are
   managed in Cloudflare, Namecheap's redirect, parking page and Dynamic DNS no longer work.

   ![Namecheap custom nameservers](docs/namecheap-cloudflare-nameservers.png)

2. **API token** (one token for DDNS and the certificate): Cloudflare → My Profile → API Tokens → Create Token →
   template **Edit zone DNS** → Zone · DNS · Edit, zone `homepie.net`. Then run `setup-cloudflare-credentials`, which
   verifies it and stores it in `/etc/homepie/cloudflare.ini` (root, mode 600). Never commit it.

   ![API token settings](docs/cloudflare-api-token-3.png)

3. **DDNS**: `setup-periodic-cloudflare-ddns` installs a systemd timer (every 5 min) that keeps the A records
   `homepie.net` and `*.homepie.net` on the current public IP (check: `sudo journalctl -u homepie-ddns.service -n 20`).
   It replaces the old ddclient/Namecheap setup. The wildcard record is DNS-only (a proxied wildcard needs Enterprise);
   if you proxy `homepie.net`, set SSL/TLS to **Full (strict)**.
4. **Certificate**: `install-ssl` issues one Let's Encrypt wildcard certificate via the DNS challenge, renewal is
   automatic.

</details>

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- TROUBLESHOOTING -->

## Troubleshooting

Not reachable at all? Check in this order, the first failing step is the problem:

| # | Check                                                              | Healthy                                  |
| - | ------------------------------------------------------------------ | ---------------------------------------- |
| 1 | `dig +short NS homepie.net @8.8.8.8`                               | two `*.ns.cloudflare.com`                |
| 2 | `dig +short homepie.net @8.8.8.8` vs `curl -s https://api.ipify.org` | same IP                               |
| 3 | `curl -I https://homepie.net` **from mobile data**                 | `302` to `/login`                        |
| 4 | `systemctl status nginx`, `sudo nginx -t`                          | active, syntax ok                        |

Many routers have no NAT loopback, so inside the home network the domain may fail although everything works: add
`192.168.2.134 homepie.net` to the hosts file or set a local DNS override. If the router's WAN IP
differs from the public IP (CGNAT), port forwarding cannot work, use a Cloudflare Tunnel.

| Symptom                                   | Cause                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| Namecheap parking page                    | Nameservers still at Namecheap                                                     |
| `NXDOMAIN` for a subdomain                | `*` A record missing, run `setup-periodic-cloudflare-ddns`                         |
| Connection timed out                      | Router forwarding / firewall / CGNAT                                               |
| Connection refused                        | nginx not running (`start-client-prod`)                                            |
| Certificate warning                       | Run `install-ssl` (it replaces a non-wildcard certificate)                         |
| Cloudflare 521/525/526                    | Proxied record while nginx is down, or SSL mode is not **Full (strict)**           |
| `https://192.168.2.134` closes connection | Intended, nginx only answers for `homepie.net` and its subdomains                  |
| `500` on every page                       | Auth server not running: `scripts/server/start --env prod --detached`              |
| Login always fails                        | No user yet (`manage-users list`), or a prod-mode auth server used with `client/start --env dev` |
| Asked to log in again on every subdomain  | Auth server was started with `--dev`, or `HOMEPIE_AUTH_COOKIE_DOMAIN` is not `.homepie.net` |
| `429` on login / "try again in 10:00"     | 3 wrong passwords block the user for 10 minutes, 5 failures per client lock login for 15 |
| "No accounts can be created" / no register button | `HOMEPIE_AUTH_REGISTRATION=false` or `HOMEPIE_AUTH_MAX_USERS` reached (`manage-users list`) |
| Database tab says *offline*               | Its HSDB server is stopped, or was not restarted since the admin plane exists (restart it) |
| `403` on `/api/admin/db`                  | The user is not in `HOMEPIE_AUTH_ADMINS`                                           |
| `401` from `/hsdb/...` on an app          | No valid assertion: not logged in, or opened by IP instead of `<app>.homepie.net`   |
| `502` on `<app>.homepie.net`              | The app is not running on the port from `00-homepie-apps.conf`                     |
| Hub shown instead of the app              | App missing in `00-homepie-apps.conf` (or nginx not reloaded)                      |

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTRIBUTING -->

## Contributing

Contributions are what make the open source community such an amazing place to learn, inspire, and create. Any contributions you make are **greatly appreciated**.

If you have a suggestion that would make this better, please fork the repo and create a pull request. You can also simply open an issue with the tag "enhancement".
Don't forget to give the project a star! Thanks again!

1. Fork the Project
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`)
3. Commit your Changes (`git commit -m 'Add some AmazingFeature'`)
4. Push to the Branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- LICENSE -->

## License

Distributed under GPL-3 license. See `LICENSE` for more information.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- CONTACT -->

## Contact

Project Link: [https://github.com/arsonite/homepie](https://github.com/arsonite/homepie)

<p align="right">(<a href="#readme-top">back to top</a>)</p>

<!-- MARKDOWN LINKS & IMAGES -->
<!-- https://www.markdownguide.org/basic-syntax/#reference-style-links -->

[product-screenshot]: images/screenshot.png
[React.js]: https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB
[React-url]: https://reactjs.org/
[TypeScript]: https://img.shields.io/badge/TypeScript-20232A?style=for-the-badge&logo=typescript&logoColor=3178C6
[TypeScript-url]: https://www.typescriptlang.org/
[redis]: https://img.shields.io/badge/redis-DC382D?style=for-the-badge&logo=redis&logoColor=EEEEEE
[redis-url]: https://redis.io/de/
[Celery]: https://img.shields.io/badge/Celery-37814A?style=for-the-badge&logo=celery&logoColor=EEEEEE
[Celery-url]: https://docs.celeryq.dev/en/stable/index.html