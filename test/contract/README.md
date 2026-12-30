# Dual-run contract suite

Black-box HTTP tests that run once against the PHP panel and once against the Rust panel service
(`arcpanel-web` of [arcpanel-rust](https://github.com/arc-panel-oss/arcpanel-rust)), then compare
the two records ([E49 spec §6 and §7](https://github.com/arc-panel-oss/docs/blob/main/features/specs/2026-12-10-001-e49-rust-panel-foundation-design.md)).
A difference is a bug of the Rust port. Nothing here ships in a package: `src/arcpanel-build.sh`
never copies `test/`.

They run as root on the WSL test server `arcpanel-test`, never against a customer panel.

## Files

| File                                                     | What it does                                                                                                                                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup-listener.sh`                                      | Installs the Rust binaries in `libexec/`, sets the service up with `v-add-sys-arcpanel`, and adds a test-only nginx server (port 8093) in front of the socket |
| `run.sh`                                                 | One dual run: accounts, keys, REST API v2 opened for the run, both recordings, the comparison; restores what it changed                                       |
| `setup-accounts.sh`                                      | The throw-away accounts `ctr2fa` (2FA on) and `ctrnote` (notification tray), made again on every run                                                          |
| `setup-keys.sh`                                          | One `v2-read` access key per demo account and the key pool of the write suites; `--remove` deletes them                                                       |
| `prepare-server.sh`                                      | The demo accounts, packages and settings of a fresh test server, the same before a recording and before a replay                                              |
| `run-all.sh`                                             | Every suite in groups, for a recording or a replay                                                                                                            |
| `record.js`, `lib/recording.js`                          | Writes the recordings, with placeholders for the values of the run, and refuses one that holds a secret                                                       |
| `*.contract.js`                                          | One file per route group; each exchange is recorded under a step name                                                                                         |
| `compare.js`                                             | The comparison of the two records                                                                                                                             |
| `client.test.js`, `compare.test.js`, `recording.test.js` | Unit tests of the client and of the comparison (`npm run test:contract`, no server needed)                                                                    |
| `lib/dom.js`                                             | The normalized DOM of the E50 spec (D13, §9.1), with `parse5`                                                                                                 |
| `html-normalize-cases.json`                              | The cases shared with the Rust normalizer, copied from `arcpanel-rust/contracts/`; `npm run test:contract` checks them                                        |

## Running it

On a server rebuilt with the demo accounts (`prepare-server.sh`), the files of `dev-sync.sh` and Node.js 20 or later
(`/opt/node/bin/node` is used when `node` is not on the path):

```bash
# Once, and after each new build of arcpanel-rust (cargo build --release --locked)
bash test/contract/setup-listener.sh /path/to/release-binaries
# Every suite, or one of auth, shell, legacy, notifications, api-v2, account-api, users-api, packages-api, keys-api, secret-store-api, logs-api, tasks, cron-api, jobs,
# reset, sudo, impersonation, webmail, web-domains-api, web-domain-php-api, web-domain-deploy-api, dns-api, mail-api, databases-api, node-api, app-processes-api, docker-apps-api, files-api, object-storage-api, backups-api, dashboard, stats-pages, two-factor, dns, mail, mail-accounts, web-domains, web-domain-tabs, api-v1,
# and the pages of E53: users-pages, packages-pages, keys-pages, secret-store-pages, audit-pages, logs-pages, services-pages, ips-pages, firewall-pages,
# system-packages-pages, ports-pages, settings-pages, php-pages, updates-pages, terminal-pages, terminal-shell, backups-pages, backups-hub-pages,
# doctor-pages, alerts-pages, malware-pages, malware-off-pages and job-restart
bash test/contract/run.sh [SUITE...]
# The style guide comparison temporarily enables debug mode on the test server, malware-pages turns the
# scan plugin on, and terminal-shell runs the terminal server of src/deb/web-terminal (setup-terminal.sh).
bash test/contract/run.sh styleguide
```

From the Windows checkout, run CR-stripped copies of the scripts and point `CONTRACT_DIR` at the
checkout's `test/contract`. `bash test/contract/setup-listener.sh --remove` takes the test
server of nginx away again; the service stays, it belongs to the panel.

A new suite is written before its routes exist in Rust. It is proven against PHP alone, recorded
twice and compared with itself; until the routes are ported it stands in `NOT_PORTED` of `run.sh`
and runs only by name:

```bash
CONTRACT_TWICE=yes bash test/contract/run.sh cron
```

## Recording and replay

ArcPanel 4.0 has no PHP to compare with, so the answers of the last PHP panel are recorded and the
Rust panel is compared with them ([E55 spec §8](https://github.com/arc-panel-oss/docs/blob/main/features/specs/2026-12-29-001-e55-php-removed-design.md)):

```bash
# On the test server: PHP writes test/contract/recorded/, in about two hours
CONTRACT_COMMIT=6850c375 bash test/contract/run-all.sh --record [GROUP...]
# The same suites against the listener, compared with the recording; =php proves a recording
bash test/contract/run-all.sh --replay [GROUP...]
bash test/contract/run-all.sh --replay=php [GROUP...]
# Some suites only
bash test/contract/run.sh --replay SUITE...
```

- `run.sh --record` and `--replay` first prepare the server: `prepare-server.sh --fresh` **deletes the
  demo accounts, the archives of the root administrator, the backup jobs, and the jobs, alerts,
  audit events, notifications and logs of the server** and seeds it again. They run on a test
  server only. The jobs of the panel's crontab that write on their own are paused until the run ends.
- Do not run across midnight (of the server or of UTC), nor `updates-api` and `updates-pages`
  between 02:00 and 05:00, when the window for updates is open.
- The server needs a steady connection to the internet. When it drops, or the public address changes
  during a run, `updates-api`, `doctor-pages` and `ips-pages` show differences: run their groups again.
- `run-all.sh` runs the suites in groups, each on a server prepared again: a run stays within the
  key pool, and a failed suite costs one group.
- The group is what a recording is proved with. A suite that lists what earlier suites left, such as
  `jobs` and `tasks`, differs when `run.sh --replay` runs it alone; replay its group before calling
  it a fault.
- A recording holds the prepared answers: what `compare.js` compares, not what the server sent.
  An element of eight lines or more that pages share is kept once, in `parts.json`, and a page
  names it as `{part HASH}`; a changed element shows as one changed part in a review.
- The keys and passwords of the run, and its id, become placeholders by name (`{key pool/…}`,
  `{run}`), because they differ on every server.
- A dual run sees the same moment and the same server twice, a replay does not. A suite whose
  answers hold such values names their kinds, and only those are replaced:
  `suiteName(import.meta.url, { differs: ['month', 'day', 'time', 'id', 'server'] })`. The
  replacements keep what can be compared: the distance of a day, the order of the ids, the clock
  time of a planned run (`moments` in `lib/recording.js`). A suite without `differs` is compared as
  it is, and each recording lists its kinds.
- Anything else that differs must be `volatile`, in its test or, when many answers show it, in
  `suiteName`. A JSON answer that has no stable values takes `shape: true` and is compared by its keys
  and types.
- An answer that is a tar archive takes `archive: true`: its recording keeps the names of the entries.
- `record.js` writes no suite in which it finds a password, a key, a password hash, a private key or
  the public address of the server. It names the step and the secret, never the value. The line that
  begins a private key counts only with a key after it, since a form shows it as an example.
- What the panel derives from the date, such as the state of a PHP version after its end of life,
  changes when that day comes: record the suite again then.
- A wanted change of an answer edits its recording in the same commit as the code.

## REST API v1 listener checks

With the listener on port 8093, run these as root on the test panel:

```bash
bash test/contract/run.sh api-v1
PANEL_PORT=8093 V1_BACKEND=rust bats test/arcpanel-api-v1.bats test/arcpanel-access-key-restrictions.bats
bash test/contract/dns-cluster-v1.sh
```

On a disposable clone with a known fixture administrator password, run `test/api.bats`
with `PANEL_PORT=8093` and `API_TEST_PASSWORD_FILE` pointing to the root-only fixture
file. The suite runs the legacy password and hash flows as well as the DNS cluster check.

The BATS suites default to port 8083 and the PHP counter files. The Rust mode clears
only v1 rows from `panel_rate_limits` between v1 cases. Use the packaged PHP-FPM pool
configuration for the dual run, including its `open_basedir` restrictions.

The DNS check uses `unshare` and `dig`. A private mount namespace supplies the primary's
zone and cluster configuration to `v-sync-dns-cluster`. The production client sends the
zone and record file to the Rust listener over HTTPS, and the test asks the receiver's
authoritative DNS service for the synced record.

## Suites for pages

- `browser.change(step, method, path, { page, form })` makes a change as a browser does: it opens
  `page` for a fresh CSRF token, sends the form from it and opens the page the browser lands on,
  recorded as `<step>: the page after`. `DELETE` and `PUT` go out as `POST` with `_method`; a
  field with a list is sent once per value.
- `once: { name: /pattern/ }` names a value the answer shows once (a webhook secret, an S3 key).
  No record of the run keeps it: it becomes `{once:name}` there and on every later page, so a
  value that comes back later is a difference between the apps. Both apps must show the same names.
- Objects are made and removed by the suite with `cli()`, for a throw-away account of
  `setup-accounts.sh` or under names that start with `ctr`.
- `run.sh` turns on `POLICY_USER_VIEW_SUSPENDED`, so that a suspended account can read its pages.

## Suites for REST API v2 writes

The rules of [E51 spec §8.2](https://github.com/arc-panel-oss/docs/blob/main/features/specs/2026-12-16-001-e51-rust-rest-api-design.md):

- **Keys.** `poolKey(user, kind)` hands out a key of the pool that `setup-keys.sh` makes for each
  demo account: `write` (`v2-write`), `read` (`v2-read`) and `area` (the single set
  `v2-cron`, for the refusal of a plan). Each test takes its own keys, so none comes near the
  limit of 60 requests a minute and key; both runs take them in the same order, so
  `X-RateLimit-Remaining` is the same on both apps. `CONTRACT_POOL_SIZE` (20, 40 in `run-all.sh`) and
  `CONTRACT_POOL_AREA_SIZE` (4) set the size; limits are never raised for the tests.
  For a limiter shared by the target account, such as `php-switch`, use different owners for
  the validation and write flows.
- **State.** A suite makes its objects before its first exchange and removes them after the last,
  under names of its own (`ctr…`), so both runs start from the same state; it removes leftovers
  of an aborted run first. A group whose objects cannot be named freely restores the old value.
- **Volatile values** (times, generated ids and passwords, figures) are named per exchange with
  `volatile`, never ignored for a whole suite.
- **Tasks** are compared when they are queued and when they have finished, not in between.
- **Downloads.** The test listener has the internal locations `/_arc_files/` and `/backup/` of the
  panel server, so an `X-Accel-Redirect` answer is compared by the bytes nginx sends.
- **The request journal.** Each app keeps its own (the listener's is
  `/var/lib/arcpanel-web/api-requests`); `run.sh` empties both, so `getRequest` finds only the
  writes of the run.

The Web domains API suites pair with the browser coverage in `web-domains.spec.js`, `php.spec.js`,
`php-settings.spec.js` and `deploy.spec.js` under `test/e2e/`.

## What is compared

Per exchange: the status, the headers clients read (`Content-Type`, `Cache-Control`, `Expires`,
`Pragma`, `Location`, `Allow`, `ArcPanel-Version`, the rate-limit headers, the presence of
`X-Request-Id`), the `Set-Cookie` attributes, and the body: JSON and plain text byte for byte,
HTML as a normalized DOM.

Before comparing, each app's origin (`https://localhost:<port>`, also JSON-escaped), its CSRF
token and its request id become placeholders. A value that differs by nature (a wait in seconds,
live graph figures, ids the run made) is listed in its test as `volatile`, never ignored for the
whole suite.

One difference is by design: PHP keeps two session cookies (`arcpanel_session` with
`SameSite=Lax` and the legacy `ARCPANELSID` that carries the sign-in), Rust one
(`arcpanel_session`, always `SameSite=Strict`; E49 spec §4.2). The comparison leaves
`ARCPANELSID` out, compares `arcpanel_session` without its `SameSite` attribute, and checks the
Rust cookie's attributes on their own.

The generated ids of cards are numbered in order on every page, which keeps the reference of
`aria-labelledby`. The style guide comparison covers all combinations of theme, density and direction.

The webmail routes run from the server loopback. The comparison omits the unused PHP session
cookie on these routes and checks that Rust sends no cookie. The recorder redacts the webmail
session password before writing the successful sign-on exchange.

`real-sudo.sh` is no comparison: it starts a second `arcpanel-web` with a slow stand-in command
and the real `sudo`, and checks what happens at a timeout, when a client leaves during a change
and when the service stops during one (E51 spec §5.1). Run it from a CR-stripped copy, with the
binary to test as its argument.

Records are kept in `/root/contract-out/<run>/{php,rust}/<suite>.json`; they hold page bodies,
never passwords or keys.

To run the browser checks for the Rust shell, set `E2E_FIXTURES=sign-in` and
`E2E_BASE_URL=https://127.0.0.1:8093`, then run
`npm run test:e2e -- reset.spec.js sign-in-shell.spec.js`. The focused fixture provides the
mailbox and users these specs exercise. The same specs can run against PHP by setting port 8083.
