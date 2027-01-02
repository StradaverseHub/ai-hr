# Deploying AI HR to a Linux server (gated consultant demo)

> **Environment policy (25 October 2026):** This existing server is now staging, associated with `alpha`. `main` is reserved for a separate future live installation. Read [Repository and environments](../docs/REPOSITORY-AND-ENVIRONMENTS.md) before running release commands; historical production terminology in this guide does not override that policy.

New customer/UAT installations must follow [CUSTOMER.md](CUSTOMER.md) and [UAT-HOSTING.md](UAT-HOSTING.md). This legacy guide contains demo-specific Node paths, service accounts and schedules. Do not use them as the customer runtime profile.

A native (no-Docker) deployment for **demo/testing on a public-IP server**. The app sits behind the
`SHARE_PASSWORD` HTTP-Basic gate; testers use the top-bar "act as" switcher for roles.

> **⚠️ Still demo-only.** There is no real authentication yet — the password gate is the only
> protection, and anyone past it is effectively admin. **Do not load real client/employee PII.** Also:
> with a public IP and **no TLS**, the Basic-auth password travels over plain HTTP — use a throwaway
> password, rotate it after the test, and consider the HTTPS upgrade note at the bottom.

## Which deployment is this? — read before step 3 (r290 / readiness 1.1)

This document is the **gated consultant demo** runbook. Use CUSTOMER.md for customer prerequisites, service identity and jobs. Following demo steps 3 and 4 on a customer box can install a fictional Demo Group tenant.

| | gated consultant demo | customer |
|---|---|---|
| env template | `deploy/.env.production.example` | `deploy/.env.customer.example` |
| deploy command | `./deploy/deploy.sh` | `./deploy/deploy-customer.sh` |
| `ALLOW_DEMO_SESSION`, `DEV_TENANT_ID`, `DEV_USER_ID` | set | **absent** |
| `db/seed.ts` (the demo fixture) | seeded on the first deploy | **never runs; not reachable** |
| `--reseed` | wipes and re-seeds the demo | refused |

`db/seed.ts` is not a "sample data" script. It opens with
`TRUNCATE tenant, company, person, employment, … CASCADE` over 24 tables and then writes a fixed
fictional tenant. Before r290 `deploy.sh` ran it whenever the `DEV_TENANT_ID` row was **absent** from
the target database — which on a fresh customer database is always — and hard-required `DEV_TENANT_ID`
before it would start at all. Both are fixed: demo seeding is now an opt-in that requires
`ALLOW_DEMO_SESSION=true` in `.env.production`, `--customer` forces it off, and `db/seed.ts` refuses on
its own account (`db/seed-guard.ts`) if it is ever invoked against a deployment that has not declared
itself a demo, that has WorkOS configured, or whose database already holds a tenant it did not create.

**If you are deploying for a customer, skip steps 3 and 4 and use "Deploying for a customer" below.**

## Co-locating safely on a shared / production host

If this box already runs something important (e.g. another app behind nginx), keep AI HR fully
isolated so it can never disturb the incumbent:

- **Isolated Node** — do NOT replace the system Node. Unpack the official Node 20 tarball into its
  own dir and own it as the app user:
  ```bash
  V=$(curl -fsSL https://nodejs.org/dist/index.tab | awk -F'\t' '$1 ~ /^v20\./{print $1; exit}')
  sudo mkdir -p /opt/node20 && curl -fsSL "https://nodejs.org/dist/$V/node-$V-linux-x64.tar.gz" \
    | sudo tar -xz -C /opt/node20 --strip-components=1
  sudo chown -R "$USER":"$USER" /opt/node20
  /opt/node20/bin/corepack enable --install-directory /opt/node20/bin
  /opt/node20/bin/corepack prepare pnpm@10 --activate
  ```
  Point `aihr.service` at `/opt/node20/bin`; `deploy.sh` already prepends it automatically when present.
- **Separate database** — the local Postgres created here is used only by AI HR. If the incumbent
  has its own (or a remote) Postgres, the two never touch.
- **No firewall / proxy changes** — prefer a `cloudflared` tunnel (see the HTTPS section) and bind
  the app to loopback (`-H 127.0.0.1` in `aihr.service`). The app stays off the LAN entirely; you
  open no ports and leave the incumbent's nginx untouched.
- **Memory cap** — keep the `MemoryHigh`/`MemoryMax` lines in `aihr.service` so that under memory
  pressure the kernel kills AI HR, never the neighbour. Cap the one-time build too:
  `NODE_OPTIONS=--max-old-space-size=2048 nice -n 10 pnpm build`.
- **Web heap** — size the web process's V8 heap for every route, not for start-up. `next start` keeps each route's
  modules and manifest once it has served that route, and never unloads them. Measured on the 16 Dec 2026 build
  (1,011 routes, `preloadEntriesOnStart: false` in `next.config.ts`): about 180 MB live at start, 600–680 MB after
  staging's own pages, and about 850 MB once every route has been served. A heap flag below that does not fail at
  start: the process ends with "JavaScript heap out of memory" hours or days later, and systemd restarts it. Staging's
  `--max-old-space-size=768` did this three times on 15–16 Dec. For `aihr.service`, set
  `NODE_OPTIONS=--max-old-space-size=1280` (at least) in the unit's environment file rather than relying on Node's
  default, which depends on the host's memory. Keep `MemoryMax` about 700 MB above the flag for the young generation,
  code and native buffers: `MemoryHigh=1536M` and `MemoryMax=2G` in the template. A `MemoryHigh` below the working set
  makes the kernel reclaim from the process continuously, which shows as swap. Measure again when the route count
  grows. (`aihr-customer.service` unsets `NODE_OPTIONS` and gives the web process 10–12 GiB; see `CUSTOMER.md`.)

## 0. Prerequisites on the server

- **Linux** with `sudo`, a non-root user to run the app (examples use `aihr`).
- **Node 20 LTS** (Next 16 needs ≥20.9) and **pnpm via corepack**:
  ```bash
  # e.g. on Ubuntu/Debian:
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs
  sudo corepack enable
  ```
- **PostgreSQL 14+** running locally:
  ```bash
  sudo apt-get install -y postgresql
  sudo systemctl enable --now postgresql
  ```

## 1. Get the code onto the server

There's no git remote configured, so copy the project up (from your Mac), excluding build artifacts:

```bash
rsync -az --delete \
  --exclude node_modules --exclude .next --exclude .git --exclude '.env*' --exclude graphify-out \
  ~/Projects/ai-hr/  aihr@YOUR_SERVER_IP:/opt/ai-hr/
```

(Or push the repo to a git host and `git clone` it into `/opt/ai-hr` — either way the app lives in
`/opt/ai-hr`.)

## 2. One-time database bootstrap

Create/store three distinct passwords through the approved secret manager, then run the secure wrapper with PostgreSQL 16+ clients:

```bash
cd /opt/ai-hr
sudo -u postgres deploy/bootstrap-db.sh
```

The wrapper reads owner, application and platform passwords through hidden prompts. For automated secret-manager input use --stdin with exactly three newline-terminated records. Never pass passwords via psql -v arguments, print them or enable shell tracing. Missing/empty input refuses before roles are created. Existing roles are not rotated or certified safe by this bootstrap.

This creates ai_hr owned by ai_hr_owner, the restricted ai_hr_app, the BYPASSRLS ai_hr_platform control-plane role and migration default grants. Do not blanket-grant tables after migrations.

It also grants `ai_hr_app` to `ai_hr_owner` WITH INHERIT FALSE, SET TRUE: the review and notification sweeps connect as the owner and switch DOWN to the application role before projecting notifications. The owner gains no application privileges by inheritance and the application never becomes a member of the owner. Installations bootstrapped before this edge existed need it once from the installation DBA (the owner cannot grant it to itself, so no migration can):

```bash
sudo -u postgres psql -X -v ON_ERROR_STOP=1 --dbname=ai_hr --file=deploy/runner-control/notification-role-prerequisite.sql
```

Without it the 03:00 review sweep exits 1 for every tenant with notifications, and the minute notification sweep fails whenever events are pending (staging, 25 October to 4 November 2026). `deploy.sh` refuses at `phase=notification-role` until it is present.

### Rewards upload reader prerequisite (8690)

A release that applies `8690_reward_upload_checker_rule` to an installation whose ledger predates it needs the
installation DBA immediately around the migration, because the migration replaces a function owned by the confined role
`ai_hr_reward_upload_reader`. Run the migration with `--migrate-only` between the two scripts, then resume the regular
deployment:

```sh
sudo -u postgres psql -X -v ON_ERROR_STOP=1 --dbname=ai_hr --file=deploy/runner-control/reward-upload-reader-prerequisite.sql
# the release's migration (--migrate-only)
sudo -u postgres psql -X -v ON_ERROR_STOP=1 --dbname=ai_hr --file=deploy/runner-control/reward-upload-reader-cleanup.sql
```

Run the cleanup whether the migration passed or failed. Without the prerequisite, 8690 refuses with a message naming it
and the migration transaction applies nothing. Both scripts are safe to repeat and change no table row. This privileged
step needs the owner's approval on every installation.

### Rewards database prerequisite

After the Rewards migrations, the installation DBA must apply this script once to the
same application database used by the migration account. It is safe to repeat. On a fresh
install or an upgrade that has yet to apply the Rewards migrations, run the applicable
deployment command with `--migrate-only` first. Then run:

```sh
sudo -u postgres psql -X -v ON_ERROR_STOP=1 --dbname=ai_hr --file=deploy/runner-control/rewards-deletion-role-prerequisite.sql
```

For a remote database, use the approved DBA connection for that installation and the same
SQL file. Resume the regular deployment after the script commits. The deploy script checks
the grant before build activation or service restart. The grant lets the existing Rewards
deletion guard evaluate row policies and does not change application user permissions.


## 3. Configure the environment (gated demo)

```bash
cp deploy/.env.production.example .env.production
nano .env.production
```

Fill in:
- `DATABASE_URL` → `postgresql://ai_hr_app:<APP_PW>@localhost:5432/ai_hr`
- `MIGRATION_DATABASE_URL` → `postgresql://ai_hr_owner:<OWNER_PW>@localhost:5432/ai_hr`
- `AI_CONFIG_SECRET` → `openssl rand -base64 32` (keep it stable — changing it breaks stored AI keys)
- `TERAS_PROPOSAL_SECRET` → `openssl rand -base64 48` (at least 32 characters; keep it stable — it signs Noveri leave cards and conversation continuations, and without it every Noveri turn fails)
- `SHARE_PASSWORD` → a strong throwaway password (you'll give this to the consultant)
- `PORT` → leave as-is
- `ALLOW_DEMO_SESSION`, `DEV_TENANT_ID`, `DEV_USER_ID` → leave as-is **on the gated demo box only.**
  These three are what let `deploy.sh` run the demo seeder. **A customer deployment must not have
  them** — see "Deploying for a customer" below and use `deploy/.env.customer.example`, which does not
  contain them. (This bullet used to read "leave … as-is" with no such qualification, and following it
  on a customer box planted `Demo Group` in their production database on the first deploy.)

> Postgres auth: if `ai_hr_app`/`ai_hr_owner` can't log in with a password, set `scram-sha-256` for
> `127.0.0.1/32` in `pg_hba.conf` and `sudo systemctl reload postgresql`.

## 4. Build, migrate, seed (gated demo)

```bash
./deploy/deploy.sh
```

This installs deps, builds, runs migrations (as the owner), and seeds the demo data the first time
(it skips the seed on later runs so tester data survives; `./deploy/deploy.sh --reseed` forces a reset).

## Deploying for a customer (replaces steps 3 and 4)

Follow [CUSTOMER.md](CUSTOMER.md) in order. Use deploy/.env.customer.example with explicit Keycloak authentication, audit chaining, private verified-TLS database connections and the dedicated customer service. The first customer is created with scripts/bootstrap-customer.ts after migrations; identity enrollment and activation are separate acceptance steps.

Use ./deploy/deploy-customer.sh --migrate-only during initial commissioning. This still installs/builds/migrates/catalog-seeds and stops before restart; it never runs the demo seeder. --reseed is refused. Configure supported Node paths, isolated runtime credentials and customer job definitions from that guide; do not continue into the demo service/cron setup below.

### If you get a refusal from the seeder

`db/seed.ts` exits non-zero with `✗ REFUSING TO SEED` rather than truncating. It fires on any of:
real authentication configured (a non-empty `WORKOS_*`); `NODE_ENV=production` without
`ALLOW_DEMO_SESSION=true`; a `DEV_TENANT_ID` that disagrees with the id the seeder writes; or a
`tenant` table that already holds a row the seeder did not create. On a customer deployment the right
response is never to satisfy the condition — it is that the seeder was invoked at all. Deploy with
`./deploy/deploy-customer.sh`.

## 5. Run it as a service (survives reboots)

```bash
sudo cp deploy/aihr.service /etc/systemd/system/aihr.service
sudoedit /etc/systemd/system/aihr.service     # adjust User / WorkingDirectory if not aihr:/opt/ai-hr
sudo systemctl daemon-reload && sudo systemctl enable --now aihr
sudo systemctl status aihr                    # confirm running   ·   journalctl -u aihr -f  for logs
```

### Passwordless restart (so `deploy.sh` finishes on its own)

`deploy.sh` ends with `sudo -n systemctl restart aihr`. If the deploy user has no passwordless sudo, that step is skipped and the script prints the manual command to run. To let updates restart the service unattended, install the narrow `NOPASSWD` rule (only this one restart, nothing else):

```bash
sudo install -m 440 -o root -g root deploy/aihr-sudoers /etc/sudoers.d/aihr-restart
sudo visudo -cf /etc/sudoers.d/aihr-restart   # must print "parsed OK"
```

Edit `deploy/aihr-sudoers` first if your deploy user isn't `ubuntu` or `systemctl` isn't at `/usr/bin/systemctl`. Without this, just run `sudo systemctl restart aihr` yourself after each `deploy.sh`.

### Staging only: passwordless import-worker upgrade

On the **staging** server the owner may also install the hash-pinned `aihr-worker-upgrade` helper and its one
sudoers line (`deploy/systemd/aihr-worker-upgrade-sudoers`), so a release session upgrades `aihr-bank-import`
without a password. It installs only worker packages signed by the main/alpha `bank-import-worker-package`
workflow for the exact web source staging runs, under a held staging lease, and refuses on any other host.
Steps, checks and rollback: [systemd/BANK-IMPORT.md](systemd/BANK-IMPORT.md#passwordless-staging-worker-upgrade-aihr-worker-upgrade-adr-0185);
decision: [ADR-0185](../docs/adr/0185-passwordless-staging-worker-upgrade.md). **Never install it on production.**
Production worker updates keep the owner's manual sudo (`production-drain`/`production-activate`).

## AI custody and transcript retention

The application process and deploy.sh do not schedule AI retirement. The separate
`aihr-ai-retention.timer` must be provisioned by the release owner using the immutable privileged
maintenance bundle and prerequisites in [systemd/AI-RETENTION.md](systemd/AI-RETENTION.md).
Source implements 30-day raw transcript retirement plus bounded expired-custody cleanup; this is
not proof of installation, maximum cleanup lag or provider-side deletion.

**Read-only staging observation, 29 October 2026:** through the documented private `aihr-staging`
operator alias, `systemctl is-enabled aihr-ai-retention.timer` returned `not-found`, `is-active`
returned `inactive`, and `systemctl show` returned `LoadState=not-found` with no trigger timestamps.
The timer is absent on that observed target. This PR installs nothing. The release owner must verify
migration prerequisites, bundle identity/ownership, a successful service pass, two timer-triggered
passes and aggregate backlog/oldest-expired age before treating retention as operational. Monitor the
failure/missing-pass/aging-backlog signals documented in AI-RETENTION.md; never log retained content.

## 5b. Scheduled sweeps (REQUIRED — the app does not run these itself)

Three routine jobs in the table below keep leave and reviews correct; separate sweeps and retention units are documented in deploy/systemd/. **Nothing in the app starts them.** Without this step
they never run, and the failure is silent: leave quietly stops accruing, expired leave is never forfeited,
probation and contract reviews are never opened, and the notifications that depend on the review sweep are
only dispatched when an admin happens to load a page. The demo server ran for months in exactly that state.

| Job | Schedule (server-local) | What it does |
| --- | --- | --- |
| `scripts/accrue-earned.ts` | `0 2 1 * *` | Tops earned-leave policies up to the amount earned |
| `scripts/review-sweep.ts` | `0 3 * * *` | Opens due reviews, applies due movements, gives the leave days of benefit effective dates that have come, escalates leave approvals, reconciles the HR work queue, runs readiness nudges and claims triage, and dispatches notifications |
| `scripts/expire-carry.ts` | `0 3 1 4 *` | Forfeits carried-forward leave, just after the 31 Mar expiry |

All three are idempotent — re-running grants, opens and forfeits nothing extra.

> **REMOVED 2026-08 (c459bff9).** `scripts/expire-aged-leave.ts` (`30 3 * * *`, "Forfeits earned leave past
> its configured age") is GONE, together with the `leave_type.expiry_value` / `expiry_unit` columns it read.
> If you are upgrading a host that already has the crontab installed, **remove that line from the crontab
> BEFORE deploying**, or cron fires nightly at a file that no longer exists. `crontab -e`, delete the
> `expire-aged-leave` line, save.

**The host timezone matters.** The scripts resolve "today" via `todayInKualaLumpur()`, and the schedules
above are small-hours local times. Confirm the host agrees before installing:

```bash
timedatectl | grep "Time zone"      # expect Asia/Kuala_Lumpur (+08)
```

Install as the deploy user (no root needed):

**The crontab must start with these two environment lines** (cron passes them to every job; Node's
`--env-file` never overrides a variable that is already set, so they win over `.env.production`):

```cron
AIHR_DB_PROCESS_ROLE=worker
AIHR_DB_POOL_MAX=2
```

`AIHR_DB_PROCESS_ROLE=worker` makes each job connect directly with a small pool (docs/SCALE-AND-RELEASE-RULES.md
rule 5). The worker pool may be at most 8 (`db/capacity.ts`), but `.env.production` carries the WEB pool size
(10 on staging), so without `AIHR_DB_POOL_MAX` every job refuses to start with "AIHR_DB_POOL_MAX must be an
integer from 1 to 8". That is what happened on staging from 11 to 14 November 2026: every cron job (the minutely
provision runner, the 15-minute payroll loop tick and all nightly sweeps) failed for three days until the second
line was added. The heartbeat files under `/home/ubuntu/aihr-cron-logs/heartbeat/` show each job's last success.


```bash
crontab -e
```

```cron
0 2 1 * * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/accrue-earned.ts >> /home/ubuntu/aihr-cron-logs/accrue.log 2>&1
0 3 * * * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/review-sweep.ts >> /home/ubuntu/aihr-cron-logs/review-sweep.log 2>&1
0 3 1 4 * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/expire-carry.ts >> /home/ubuntu/aihr-cron-logs/expire-carry.log 2>&1
0 1 * * * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/capture-usage.ts >> /home/ubuntu/aihr-cron-logs/capture-usage.log 2>&1
30 2 * * * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/anomaly-sweep.ts >> /home/ubuntu/aihr-cron-logs/anomaly-sweep.log 2>&1
```

`capture-usage` runs FIRST, at 01:00, because it meters the day before the other sweeps mutate anything.
`anomaly-sweep` (ADR-0076) runs at 02:30, after metering and before the 03:00 review sweep; it evaluates
every PROCESSED payroll run for anomalies so the exceptions queue is already filled when an operator
opens it. It is **read-only with respect to money** and idempotent — a re-run supersedes its previous
verdicts rather than duplicating them — so a missed night costs nothing and needs no backfill. Add
`--dry-run` to see what it would evaluate without writing.

**The block above is the ORIGINAL plain form and is NOT what the box runs.** Every live job was routed
through `deploy/cron-alert.sh` in r295 so a non-zero exit reaches cron's mail path instead of being
swallowed by a redirect. `crontab -l` is the truth (CLAUDE.md §7); this file has already drifted from it
once. The child-relief job below is written in the wrapper form because that is what was installed.

```cron
15 1 * * * cd /opt/ai-hr && deploy/cron-alert.sh child-relief /home/ubuntu/aihr-cron-logs/child-relief.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/resync-child-relief-grid.ts
```

`resync-child-relief-grid` (b25e421e, r352) runs at 01:15, between metering and the anomaly sweep, and it
is the reason a child's birthday reaches the payslip at all. `employee_statutory_my.num_children` and
`.child_relief_table` are a cached projection of the Family register that the payroll kernel reads, and
`syncChildReliefFromFamily` only ever fired on a dependent add / edit / archive — so the figure aged only
when a human happened to touch the record. This job re-derives it nightly for every employee on `auto`.

It does **not** write the column itself: it calls that same `syncChildReliefFromFamily`, so a resynced row
is byte-identical to what the next family edit would have produced, including the rail that skips anyone on
`manual`, the rail that reports `unchanged` when nothing moved, and the alert raised when a figure moves
while a payroll batch for the current period is still open. That alert is why the job is scheduled BEFORE
the working day rather than during it. It is safe to run more than once — a second run the same night
reports `unchanged` for everyone — and it does not recompute issued payslips; it changes what FUTURE runs
compute. Add `--dry-run` to print whose relief would move without writing, and **read that output before
the first real run**: on a register that has never been resynced, relief moves in both directions.

Installed and verified on 2026-09-28 (r352). The first production run moved nothing — 4 employees on
`auto` across 2 tenants, all four `unchanged`, 0 payroll alerts — so the stored figures already agreed
with the register that day. ⚠️ **`--dry-run` lists who would be examined; it does NOT compute the delta**
(it counts every row as `unchanged` and writes nothing). To see what a run would actually move, read
`num_children` and `child_relief_table` before and after.

First `mkdir -p /home/ubuntu/aihr-cron-logs`. Keep the logs **outside** `/opt/ai-hr`: `improve:release`
rsyncs with `--delete` and would wipe anything it doesn't exclude.

Use the absolute node path — cron's `PATH` does not include `/opt/node20/bin`. Do **not** rely on the
`pnpm leave:*` scripts here: they load `.env.local`, which does not exist on a server.

Verify:

```bash
crontab -l                                   # the five lines
systemctl is-active cron                     # active
tail -f /home/ubuntu/aihr-cron-logs/review-sweep.log   # after the next 03:00
```

A reboot spanning a trigger means cron skips that run — it does not catch up. For the monthly and annual
jobs that is worth guarding with systemd timers (`OnCalendar` + `Persistent=true`) instead, which needs
root and additional `aihr-sudoers` entries for `daemon-reload` and `enable`.

### Mobile push sweep (M10, D6) — NOT installed; an owner activation step

`scripts/mobile-push-sweep.ts` turns unread in-app notifications into ONE generic push per installation, sent direct
to APNs (iOS) and FCM (Android): title "AI HR", a fixed "you have a new update" body in the installation's language
(en/ms) and the notification id — never its text. It needs the reserved 0673 draft tables, so **it cannot run on a
server until 0673 is journaled and applied**; until then it is not in any crontab and nothing schedules it. It reads
notifications that the workflow-notification sweep has already projected; it projects none itself.

Keys live in `.env.production` (server-only; never `EXPO_PUBLIC_`). A provider whose variables are absent or
unusable is simply off: the sweep logs `{"push":"disabled"}` and exits 0. Names (see also `.env.example`):

| Variable | What the operator provides |
| --- | --- |
| `AIHR_PUSH_APNS_KEY_ID` | Key ID of an APNs authentication key (.p8) created in the Apple Developer account |
| `AIHR_PUSH_APNS_TEAM_ID` | the Apple Developer Team ID |
| `AIHR_PUSH_APNS_PRIVATE_KEY` | the .p8 PEM; literal `\n` separators are read as newlines |
| `AIHR_PUSH_APNS_BUNDLE_ID` | the iOS bundle id (`ai.stradaverse.aihr.test` in `mobile/app.json` today) |
| `AIHR_PUSH_APNS_ENVIRONMENT` | `production` (default) or `development`; must match the installed builds, or APNs answers `BadDeviceToken` and the sweep REVOKES those registrations |
| `AIHR_PUSH_APNS_TOKEN_CACHE` | optional private file path (0600) so successive runs reuse the APNs provider token (Apple: refresh no more than every 20 minutes) |
| `AIHR_PUSH_FCM_PROJECT_ID` | the Firebase project id the Android app is registered in |
| `AIHR_PUSH_FCM_SERVICE_ACCOUNT` | that project's service-account JSON on one line, with permission to send FCM messages |

The Android build additionally needs that Firebase project's `google-services.json` referenced by
`expo.android.googleServicesFile` in `mobile/app.json` (not committed; a native rebuild), and the iOS build needs the
Push Notifications capability on its App ID (the expo-notifications config plugin writes the entitlement).

When the owner activates it, the line has the same form as the other wrapped jobs (every minute, under `flock`):

```cron
* * * * * cd /opt/ai-hr && flock -n /tmp/aihr-mobile-push.lock deploy/cron-alert.sh mobile-push /home/ubuntu/aihr-cron-logs/mobile-push.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/mobile-push-sweep.ts
```

Each push is claimed before it is sent and never retried, so a crash or a provider error loses that one doorbell, not
the notification (it stays in the inbox). Logs carry counts only — no token, key, notification text or provider body.

### OneHR read-ahead sweep — NOT installed; an owner activation step

`scripts/onehr-read-ahead-sweep.ts` works out a line manager's AI reading of a team member ahead of their visit: the
performance reading after a save, and the competency reading once the person submits their answers or the answers sent in
change. It can also work out the calibration reading of an HOD, a BU calibrator or a BG CEO on their turn, from the marks their saves leave. It is in no crontab and does nothing unless `ONEHR_READ_AHEAD=1` is set for the application as well as the timer, the
provider data review `performance_narrative_selection_v1` is approved, and that kind's own record in
`lib/ai/provider-data-approvals.ts` (`onehr_read_ahead_pm_lm_v1` for performance, `onehr_read_ahead_comp_lm_v1` for
competency, `onehr_read_ahead_pm_calib_v1` for calibration; all pending) is approved. Approving one kind does not switch on another. It needs `DATABASE_URL`,
`MIGRATION_DATABASE_URL` and the application's AI and sign-in settings (with the built-in login, `AUTH_PROVIDER`,
`AUTH_PUBLIC_ORIGIN` and `AUTH_SESSION_KEY`); under Keycloak it makes no reading. Run it once on a server-like login before
installing it. Run it with `node --import tsx`, without the `react-server` condition. One pass runs at a time; `ONEHR_READ_AHEAD_RUN_CAP` (20) caps a pass and `ONEHR_READ_AHEAD_DAY_CAP`
(200) caps a tenant's day; both caps count every kind together, and `ONEHR_READ_AHEAD_SEAT_DAY_CAP` (100) caps the calibrators' share of that day. A job is tried three times, then waits for a new save.
A job not finished leaves the page to work the reading out itself.

### OneHR email sweep — NOT installed; an owner activation step

`scripts/onehr-email-sweep.ts` sends the OneHR email queue (Performance › Emails) through the tenant's own active relay: oldest
first, 30 a minute, each email claimed before it goes and tried once more if the send fails. A row left claimed by a run that
stopped goes back in the queue after 10 minutes. It is in no crontab. Before it is installed:

- `AUTH_PROVIDER=internal` with an active relay for the tenant (its `noreply` sender or the installation's relay);
- `NEXT_PUBLIC_APP_URL`, which the emails' links use, and `MIGRATION_DATABASE_URL`, which lists the tenants;
- a current tenant-wide super admin: the run acts as one, because the queue is theirs alone.

Without a relay, the address or a super admin it queues and claims nothing and logs which is missing (`"blocked"`). Every email
kind is off until a super admin switches it on, so an installed timer alone sends nothing. A switched-on kind listed under
`"notBuilt"` cannot be sent yet.

When the owner activates it, the line has the same form as the other wrapped jobs (every minute, under `flock`):

```cron
* * * * * cd /opt/ai-hr && flock -n /tmp/aihr-onehr-email.lock deploy/cron-alert.sh onehr-email /home/ubuntu/aihr-cron-logs/onehr-email.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/onehr-email-sweep.ts
```

Logs carry tenant ids, email kinds and counts only — no address, name or email text.

### The provisioning runner (REQUIRED if you use the operator console)

`scripts/provision-runner.ts` is the out-of-band half of the `/operator` console (ADR-0079). Without it,
clicking **Create customer** queues a request that stays "Queued" forever — the web tier deliberately
cannot provision a tenant itself, and that is the point, not a limitation to work around.

```cron
* * * * * cd /opt/ai-hr && /opt/node20/bin/node --env-file=.env.production --import tsx scripts/provision-runner.ts >> /home/ubuntu/aihr-cron-logs/provision.log 2>&1
```

**Preferred on an installed host: the resident service.** `deploy/scheduled-jobs/` runs this runner and the workflow
notification sweep in one long-running user service, `aihr-scheduled-jobs.service`. It runs as the same user with
the same `.env.production`, keeps each job's once-only lock, cadence, log file, heartbeat and failure alerts, and
avoids the cold `node --import tsx` start and new database connections each minute. An administrator installs it with
`deploy/scheduled-jobs/install.sh` (it comments out this crontab line); see [its README](scheduled-jobs/README.md).
The crontab line below remains the fallback, and it takes the same advisory lock, so the two never overlap.

**Env contract: `MIGRATION_DATABASE_URL` only.** It runs as the table owner, which is exactly why it is a
separate process — the credentials that can create a tenant are kept out of the application. It does not
read `DATABASE_URL`; no app-role service is called. `NEXT_PUBLIC_APP_URL` is read if set, to build an
absolute activation URL (without it the link is stored path-only).

One minute is the intended cadence and one request is handled per tick; a new customer is therefore ready
within about a minute of the click. Overlapping ticks are safe (`FOR UPDATE SKIP LOCKED` plus a status
recheck), and a runner killed mid-flight is reclaimed after 10 minutes rather than leaving a stuck row.

The log is safe to keep: the activation URL is **never** written to it.

Verify:

```bash
tail -f /home/ubuntu/aihr-cron-logs/provision.log   # "· nothing to do" once a minute when idle
```

Grant the operator role by hand, as the DB owner — there is deliberately no UI or invitation path for it
(a customer's group admin cannot mint one; migration 0295 forbids it):

```sql
INSERT INTO role_assignment (tenant_id, app_user_id, company_id, role)
VALUES ('<tenant-uuid>', '<app-user-uuid>', NULL, 'operator');
```

Note: **suspending or deleting a customer is not implemented** (ADR-0079, deferred).

## 5b-pool. Optional: PgBouncer transaction pooling

The web application can share a few real database connections through PgBouncer. It is off by default, is not installed by `deploy.sh`, and is a separate, owner-approved step: [deploy/pgbouncer/README.md](pgbouncer/README.md).

## 5c. Alerting and log rotation (readiness 1.6 — NOT installed by deploy.sh)

Three pieces, and only the first is already live after a deploy. The other two are text files in this
repo that **you install by hand**, because both change the crontab or `/etc`, which no automated release
here is allowed to touch.

### `GET /health` — the endpoint to monitor (live after any deploy)

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/health     # 200
```

It is reachable **without** `SHARE_PASSWORD` — an uptime monitor holding the shared demo password would
be a second place that password lives, and most monitors cannot tell a 401 from an outage. It is the
**only** unauthenticated path in the application, and it is an exact match: `/health/anything` is still
gated. Point whatever you monitor with at it, over the same URL the customer uses, and alert on anything
that is not 200.

| It answers | Meaning |
| --- | --- |
| `200 {"status":"ok"}` | Alive, and a real `select 1` on the application pool came back |
| `503 {"status":"unhealthy"}` | Alive and **cannot serve requests** — the database round trip failed |
| `503` + a `SHARE_PASSWORD` text body | The deployment is unconfigured (readiness 1.4). Also an alarm |
| No answer at all | The process is down, or nothing routes to it |

It discloses **nothing else** — no version, no host, no counts, no database error text. The reason a
probe failed goes to the journal instead, where it is already behind ssh:

```bash
journalctl -u aihr | grep 'HEALTH:'
# ✗ HEALTH: the database probe FAILED, ... Reason: connect ECONNREFUSED 127.0.0.1:5999
# ✓ HEALTH: the database probe recovered; /health is answering 200 again.
```

One line per **transition**, not per request, so the line that says when an outage began is not buried.
The probe is bounded to 2 s, single-flighted and cached for 1 s, so polling it hard cannot exhaust the
connection pool.

### `deploy/cron-alert.sh` — make a failing sweep reach a human

Today every crontab line ends `>> …log 2>&1`, which takes stdout and stderr away from cron and therefore
disables cron's only built-in alerting. A sweep that dies at 03:00 writes a stack trace to a file and
nothing else happens. The wrapper moves the redirect inside the job and alerts on a non-zero exit through
three channels: `logger -p user.err` (a priority-3 journal line — a stream that is otherwise **empty** on
this box, so it is either silent or an incident), stdout (so cron mails it if `MAILTO` and an MTA exist),
and `AIHR_ALERT_COMMAND` (optional, your own webhook / `mail` / push — it gets the summary on stdin).

The file ships executable. Rewrite each crontab line so the wrapper owns the log — **there is no `>>` and
no `2>&1` any more, that is the point**:

```cron
MAILTO=ops@example.com
AIHR_ALERT_COMMAND=curl -sS -X POST -d @- https://your-webhook.example/aihr
0 1 * * * cd /opt/ai-hr && deploy/cron-alert.sh capture-usage /home/ubuntu/aihr-cron-logs/usage-capture.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/capture-usage.ts
30 2 * * * cd /opt/ai-hr && deploy/cron-alert.sh anomaly-sweep /home/ubuntu/aihr-cron-logs/anomaly-sweep.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/anomaly-sweep.ts
0 3 * * * cd /opt/ai-hr && deploy/cron-alert.sh review-sweep /home/ubuntu/aihr-cron-logs/review-sweep.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/review-sweep.ts
0 2 1 * * cd /opt/ai-hr && deploy/cron-alert.sh accrue-earned /home/ubuntu/aihr-cron-logs/accrue.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/accrue-earned.ts
0 3 1 4 * cd /opt/ai-hr && deploy/cron-alert.sh expire-carry /home/ubuntu/aihr-cron-logs/expire-carry.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/expire-carry.ts
* * * * * cd /opt/ai-hr && deploy/cron-alert.sh provision /home/ubuntu/aihr-cron-logs/provision.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/provision-runner.ts
30 3 * * * cd /opt/ai-hr && deploy/cron-alert.sh entitlement-alarm /home/ubuntu/aihr-cron-logs/entitlement-alarm.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/entitlement-alarm.ts
15 * * * * cd /opt/ai-hr && deploy/cron-alert.sh ai-alerts /home/ubuntu/aihr-cron-logs/ai-alerts.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/ai-alerts.ts
10 0 * * * cd /opt/ai-hr && deploy/cron-alert.sh access-effective-company /home/ubuntu/aihr-cron-logs/access-effective-company.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/access-effective-company-check.ts
20 0 * * * cd /opt/ai-hr && deploy/cron-alert.sh access-visible-employment /home/ubuntu/aihr-cron-logs/access-visible-employment.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/access-visible-employment-check.ts
*/10 * * * * cd /opt/ai-hr && deploy/cron-alert.sh access-visible-employment-rebuild /home/ubuntu/aihr-cron-logs/access-visible-employment-rebuild.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/access-visible-employment-check.ts --rebuild-only
5-55/10 * * * * cd /opt/ai-hr && AIHR_VISIBILITY_WALKTHROUGH=on flock -n /tmp/aihr-visibility-walkthrough.lock deploy/cron-alert.sh visibility-walkthrough /home/ubuntu/aihr-cron-logs/visibility-walkthrough.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/visibility-walkthrough.ts
40 0 * * * cd /opt/ai-hr && deploy/cron-alert.sh payroll-read-access /home/ubuntu/aihr-cron-logs/payroll-read-access.log /opt/node20/bin/node --env-file=.env.production --import tsx scripts/payroll-read-access-check.ts
```

The `ai-alerts` line (WP12, review R20) is **documented here, not installed**; the release owner adds it. It is a
DETECTOR in the same shape as `entitlement-alarm` (READ ONLY tenant transactions, exit `0` clean, `3` alert, `2` a
tenant could not be checked) and writes a `job_run` row (`ai.alerts`) each run. It covers AI failure rate over 24
hours, refusals under the scheduled agent principal, this month's USD allocation against the tenant cap (and a
breach), and stale AI switch overrides that disagree with the real switch. Allowance meters and module- or
platform-held switches are shown only on the AI management banner (they need a signed-in session's entitlements).

The `access-effective-company` line (ADR 0181 Phase 2 pilot, migration 7210) is **documented here, not installed**.
It runs ten minutes after midnight Kuala Lumpur time (on a host whose clock is UTC, use `10 16 * * *`). On the
owner connection it recomputes each tenant's precomputed company access from scratch and compares it with the
trigger-maintained rows (`app.access_effective_company_verify`). A future-dated restructure whose day has come is
recomputed, not reported. A difference marks that tenant untrusted, so its Job descriptions reads fall back to the
legacy per-company check, and the job exits `3` with the tenant id and counts only. It stays `3` every night until an
operator fixes the cause and runs `select app.access_effective_company_retrust('<tenant id>')` as the owner. Exit `2`
means a tenant could not be checked. The installation's mode is `legacy` until changed with
`select app.access_precompute_set_mode('shadow' | 'precomputed' | 'legacy')`; staging runs `shadow` under the staging
lease, production stays `legacy` until the pilot is accepted and a separate production request changes it.

The two `access-visible-employment` lines (ADR 0181 employment visibility, migration 7240) are **documented here, not
installed**. The first runs twenty minutes after midnight Kuala Lumpur time (`20 16 * * *` on a UTC host): it rebuilds
any tenant that is stale or past its date window, then recomputes each tenant's stored reporting reach, department
closure and company closure from scratch and compares them with the trigger-maintained rows
(`app.access_visible_employment_verify`). A difference marks that tenant untrusted, so its employment visibility falls
back to the legacy walk, and the job exits `3` with the tenant id and counts only until an operator fixes the cause and
runs `select app.access_visible_employment_retrust('<tenant id>')` as the owner. The second, every ten minutes with
`--rebuild-only`, rebuilds tenants a large restructure marked stale (above `inline_rebuild_limit` employments in
`access_employment_precompute_control`), so their reads return to the stored answer soon. The mode is `legacy` until
changed with `select app.access_visible_employment_set_mode('shadow' | 'precomputed' | 'legacy')`; the same staging and
production rules as the company pilot apply.

The `visibility-walkthrough` line is **staging only, documented here, not installed**, and never goes on a production
or customer crontab. It supplies the employment visibility shadow period's manager and department-head reads
(addendum section 10 decision 5: 20,000 `reason=compared` reader calls in seven days, at least 2,000 with
`relationship=1`), which administrator traffic does not produce. Every ten minutes, offset five minutes from the rebuild
pass, it reads as the demo seed tenant's fictional line managers and department heads (current employments with a
login that manage at least one current administrative line), through the row policies their screens use: My Team,
Personnel, assignments, leave, approvals, people and the organisation chart, as counts only. Its guards
(`core/visibility-walkthrough.ts`):

- it does nothing unless `AIHR_VISIBILITY_WALKTHROUGH=on`, which only this crontab line sets (keep it out of
  `.env.production`);
- the tenant is fixed in code to the demo seed's (`db/seed-guard.ts`); if that tenant is absent, or `DEV_TENANT_ID`
  names another one, it exits `2` without reading;
- it reads only while the 7240 mode is `shadow` (in `legacy` or `precomputed` it exits `0` at once), so it may be
  installed before the switch and left in place after it;
- every transaction is `BEGIN READ ONLY` and checked before its statement; it writes nothing, not even a `job_run`
  row, and its log carries counts only;
- 40 statements per run by default (`AIHR_VISIBILITY_WALKTHROUGH_STATEMENTS`, at most 120), at least 100 ms apart
  (`AIHR_VISIBILITY_WALKTHROUGH_PAUSE_MS`, default 250), over up to 6 actors (`AIHR_VISIBILITY_WALKTHROUGH_ACTORS`,
  at most 12), a 5 s statement timeout and a 240 s run budget; `flock -n` stops a second copy. It opens one owner
  connection (preflight only) and one application connection.

Exit `2` means it refused (not the demo installation, no actor) or a read failed. Remove the line when the shadow
period is accepted. Count the period from the PostgreSQL log, per day, with counts only:

```bash
cd /opt/ai-hr && sudo cat /var/log/postgresql/postgresql-*-main.log | /opt/node20/bin/node --import tsx scripts/access-visible-employment-shadow-report.ts -
cd /opt/ai-hr && /opt/node20/bin/node --import tsx scripts/access-visible-employment-shadow-report.ts --through=2026-12-02 /path/to/postgresql-*.log*
```

It prints compared lines per day by `relationship=0/1`, the summed `missing` and `extra`, the fallback reasons
(`untrusted`, `stale`, `outside_window`, `clock`), and the seven-day window against the minimum. It exits `3` if any
compared call had a difference (each needs an explanation before the period counts), `2` if a file could not be
read, and `0` otherwise, whether or not the minimum is met yet.

The `payroll-read-access` line (ADR 0181 payroll read addendum, migration 7460 and its later steps) is **documented
here, not installed**. It runs forty minutes after midnight Kuala Lumpur time (`40 16 * * *` on a UTC host). On the
owner connection it runs `app.payroll_read_access_compare(step, tenant)` for every step whose mode is `shadow` or
`precomputed` and every tenant: each user of the tenant, under their own role assignments, with and without the payroll
reader settings, has each of the step's old and new policy pieces evaluated and compared. A difference marks that
tenant's step untrusted, so its payroll reads use the legacy functions, and the job exits `3` with the step, tenant id
and counts only until an operator fixes the cause and runs `select app.payroll_read_access_retrust('<step>', '<tenant
id>')` as the owner (which compares again and trusts only a clean result). Each step is switched on its own with
`select app.payroll_read_access_set_mode('<step>', 'shadow' | 'precomputed' | 'legacy')` (the swap takes the payroll
tables' locks for a moment; it waits at most five seconds). `shadow` keeps the old policy text and turns on the nightly
comparison. **The `admin_scope_memo` step (migration 9660) must be switched, including its rollback
`select app.payroll_read_access_set_mode('admin_scope_memo', 'legacy')`, at READ COMMITTED**: plain `psql` in autocommit,
or a transaction opened with a bare `BEGIN`, is fine. Inside a `REPEATABLE READ` or `SERIALIZABLE` transaction it is
refused with SQLSTATE `25001` and "Change the admin_scope_memo mode under READ COMMITTED"; nothing has changed, so run the
same statement again outside that transaction. The refusal exists because an older snapshot would miss a tenant's
serving row committed after it began, and that tenant would keep being served. A `TRUNCATE` of
`payroll_read_access_tenant` or `payroll_read_access_control` is refused the same way. From migration 10010 the same switch also installs the bodies of `app.is_admin_for`, `app.can_admin_payroll_for` and `app.has_role_for` in its transaction: the previous bodies for `legacy` and `shadow`, the served ones for `precomputed`; other sessions use the new bodies once the switch commits. It refuses with "is not the reviewed body" if a reviewed source was changed, and nothing changes. Other steps are not affected. Every step is `legacy` until a separate owner request switches it on staging, and production needs its own.

**Hard precondition: `admin_scope_memo` stays off `precomputed` on production** (integrator decision, 17 December 2026;
ADR 2026-12-14 access-primitive sweep, 17 December amendment). With the step at `precomputed`, every served
administration check in a tenant walks that tenant's organisation source epoch version chain. Writers that issue one
statement per row in one transaction still leave one version per statement, and that degrades the tenant's served
checks until the chain is pruned or vacuumed:
- the synchronous whole-file employee import and chat import: 4 versions per hire;
- the employee import worker chunk: up to about 256;
- `processCompanyOrganisationRun`, if it is ever used.
From migration 10250 both employee imports save their rows in groups (a handful of versions per group; ADR amendment of
20 December 2026, which also lists the rows still written one by one). The switch still needs its own decision after that
release is installed.
Production may not be switched to `precomputed` until those writers stop producing hundreds of versions per
transaction. Staging may run `precomputed` for measurement. If a tenant degrades, roll back with the `legacy` switch
above, at READ COMMITTED.
Recorded limit, not a blocker: the memo holds at most 7 pairs per setting (a company id's first two hex digits), so an
administrator with four or more checked companies under one prefix walks the extra pairs on every statement, at the
previous body's cost and never more. Staging's shared fictional tenant (about 76 companies) will show it occasionally;
the staging re-measure reports each measured administrator's over-cap settings.

The last line is **readiness 2.1 (r296) and it is a DETECTOR, not a sweep** — it changes nothing, and
every transaction it opens is `SET TRANSACTION READ ONLY`, so the server refuses a write from it. It is
the only job here whose non-zero exit is a statement about the CUSTOMER'S DATA rather than about the job,
so it carries three codes and the wrapper prints the number in its own summary:

| exit | means | what to do |
| --- | --- | --- |
| `0` | every tenant checked, entitlement tables in force everywhere | nothing |
| `3` | at least one tenant resolves nobody to any leave entitlement | read the alarm lines, restore the tables |
| `2` | the check could not answer for at least one tenant | the answer is INCOMPLETE — fix the check first |

It exists because one admin edit zeroed a live tenant's entitlement engine on 2026-09-12, it stayed down
for a day, and nothing raised an alarm; nobody would have noticed until an employee was refused leave.
A brand-new tenant, a tenant mid-setup and a deliberately retired rule all stay SILENT by design — see
`core/entitlement-alarm.ts` for each predicate and what it deliberately does not cover.

**Its alarm is STANDING**, which is why it is its own job and not folded into `review-sweep`: the
condition is still true tomorrow night, so it pins its own exit code non-zero until a human fixes the
configuration — and therefore its own heartbeat stale. On any other job that would break the staleness
signal below; here it is the same incident reported twice, and the alarm itself is the louder half.
Read `heartbeat/entitlement-alarm` as "last CHECKED AND CLEAN", not as "last ran".

Read it back with `crontab -l` — never trust the install command; a sweep has gone missing from this
crontab before. Then prove the alarm works by failing a job **on purpose**, which is the only way to know:

```bash
cd /opt/ai-hr && deploy/cron-alert.sh selftest /home/ubuntu/aihr-cron-logs/selftest.log sh -c 'exit 7'
echo "exit=$?"                                        # 7 — the status survives
journalctl -t aihr-cron -p err -n 5 --no-pager        # the alert line
```

The resident `aihr-scheduled-jobs.service` (deploy/scheduled-jobs/README.md) applies this same contract to the
provisioning runner and the notification sweep from inside its process: the same log files and heartbeat files,
and on failure the same `logger -t aihr-cron -p user.err` line, stdout summary and `AIHR_ALERT_COMMAND`.

**A job that stops running has no exit code**, so no wrapper can see it — and `scripts/review-sweep.ts`
records that it was absent from this crontab for six weeks while every log looked fine. Each successful
run therefore touches `/home/ubuntu/aihr-cron-logs/heartbeat/<job>`, and staleness is the signal for that
class. Schedule the check separately, against whatever interval each job should meet:

```cron
7 * * * * find /home/ubuntu/aihr-cron-logs/heartbeat -name provision -mmin +10 -exec sh -c 'echo "AI HR: provision runner has not succeeded in 10 minutes" | logger -t aihr-cron -p user.err' \;
17 6 * * * find /home/ubuntu/aihr-cron-logs/heartbeat -name entitlement-alarm -mmin +2880 -exec sh -c 'echo "AI HR: the entitlement alarm has not completed cleanly in 48 hours" | logger -t aihr-cron -p user.err' \;
27 7 * * * find /home/ubuntu/aihr-cron-logs/heartbeat -name ai-alerts -mmin +2880 -exec sh -c 'echo "AI HR: the AI alert check has not completed cleanly in 48 hours" | logger -t aihr-cron -p user.err' \;
37 7 * * * find /home/ubuntu/aihr-cron-logs/heartbeat -name access-effective-company -mmin +2880 -exec sh -c 'echo "AI HR: the precomputed access check has not completed cleanly in 48 hours" | logger -t aihr-cron -p user.err' \;
```

`heartbeat/ai-alerts` also means "last CHECKED AND CLEAN": a standing AI alert keeps it stale while the hourly
alert itself is the louder signal, so its window is 48 hours like `entitlement-alarm`'s. Whether it RAN is its
`ai.alerts` row on `/admin/scheduled-actions`.

The entitlement-alarm window is **48 hours, not 25**, precisely because its heartbeat means "checked and
clean": a single night's standing alarm must not also page somebody about staleness. Two consecutive
nights without a clean run is either a real outage nobody has fixed or a job that has stopped running,
and both deserve the line. `/admin/scheduled-actions` carries a card for it either way, so a job that was
never installed reads "Never run" inside the application instead of only as a missing file on the box.

### `deploy/logrotate-aihr` — bound the log files

Nothing rotates them today; `/etc/logrotate.d` on the box has entries for nginx, postgresql, rsyslog, ufw
and zabbix-agent and **none for ai-hr**. `provision.log` had reached 81,847 lines on its own.

```bash
sudo cp /opt/ai-hr/deploy/logrotate-aihr /etc/logrotate.d/aihr
sudo chown root:root /etc/logrotate.d/aihr && sudo chmod 0644 /etc/logrotate.d/aihr
sudo logrotate --debug /etc/logrotate.d/aihr     # dry run — prints what it would do, changes nothing
sudo logrotate --force /etc/logrotate.d/aihr     # once, now; then read the directory back
ls -la /home/ubuntu/aihr-cron-logs/
```

Two traps, both silent. The installed filename **must not contain a dot** (logrotate's `tabooext` skips
such files without a word), and the `su ubuntu ubuntu` line inside must stay — without it logrotate
refuses a group-writable directory it does not own and simply does nothing. The config keeps the journal
itself out of scope: that is journald's own `SystemMaxUse`, not this file's.

### What is still NOT covered

**Application 5xx does not reach anybody.** Next writes its errors to stdout, which systemd files at
priority **info**, so `journalctl -u aihr -p err` is empty even during an incident — over seven days it
returned zero entries while the log held a `ChunkLoadError` storm, eight `Failed query` lines and four
`ENOENT .next/server/pages/500.html`. Nothing in this repo changes that yet; see readiness 1.6.

## 6. Open the firewall + share

```bash
sudo ufw allow 3000/tcp        # or your PORT
```

Confirm the gate is live (should be `401`):
```bash
curl -s -o /dev/null -w '%{http_code}\n' http://YOUR_SERVER_IP:3000/
```

**Share with the consultant:** `http://YOUR_SERVER_IP:3000` **+** the `SHARE_PASSWORD`. They type any
username + that password at the browser prompt, then use the top-bar **"act as"** switcher to try
HR Admin / Manager / Employee, the 文A button for language, and the **?** tour.

## Backups, restore and rollback

**Read this before the first real employee record exists.** This document ran to 28 KB without the
words backup, restore or rollback appearing once, and the box matched: as of 2026-09-16 `crontab -l`,
`/etc/cron.d`, `/etc/cron.daily` and `systemctl list-timers` contain **no dump job**; `archive_mode` is
`off` and `wal_level` is `replica`, so there is **no point-in-time recovery**; and the eight dumps in
`/home/ubuntu` are ad-hoc pre-migration artefacts sitting on the same disk as the database — the one
failure a backup exists for is the one that takes them with it. The only restore anyone has rehearsed
failed (`/home/ubuntu/rehearsal-restore.log`: `database "ai_hr_rehearsal" does not exist`).

Two scripts exist for this. **Neither is installed.** Installing them is the two decisions below.

### What the owner has to decide first

1. **Where the backups live.** `BACKUP_DEST` has no default and `scripts/backup-db.sh` refuses to run
   without it — a local path is refused too, unless you pass `BACKUP_ALLOW_LOCAL_DEST=1` to say the
   path is somewhere other than this disk. Cheapest workable answer: another machine you can ssh to,
   `BACKUP_DEST=user@host:/srv/ai-hr-backups`, which needs no software beyond rsync and a key. Object
   storage is supported through `BACKUP_SHIP_CMD` (your uploader, your credentials); nothing in this
   repo picks a provider or holds a key.
2. **When it runs and who hears about a failure.** Nothing here schedules anything, and readiness 1.6
   owns the alerting. Until somebody is nominated, a failed backup is a line in a log nobody reads.

Two more, if the customer's tolerance requires them: **point-in-time recovery** (`archive_mode=on` plus
somewhere to put the WAL, or a streaming replica — a dump-only arrangement loses everything written
since the last dump), and **how long backups are kept**, which is a retention default here and may be a
contractual number for them.

### Taking a backup

```bash
cd /opt/ai-hr && set -a && . ./.env.production && set +a &&   BACKUP_DATABASE_URL="$MIGRATION_DATABASE_URL"   BACKUP_APP_DATABASE_URL="$DATABASE_URL"   BACKUP_DEST=user@host:/srv/ai-hr-backups   scripts/backup-db.sh
```

It picks a `pg_dump` at least as new as the server (the box has 16.15; a dump taken with an older
client is a restore failure deferred to the worst possible day), takes the dump and MEASURES the
database in the same snapshot, writes a `.manifest` beside the `.dump`, ships both, reads the size back
to prove they arrived, and prunes old backups **at the destination** — never below
`BACKUP_RETAIN_MIN` (default 7) however old they are. It exits non-zero on every failure with a
stage-specific code, writes a status file, and ends every run on one
`BACKUP_RESULT=PASS|FAIL stage=… exit=…` line. For cron, alert on the exit code AND on the status
file's `at` field going stale — a non-zero exit cannot tell you the job never ran.

Run it away from a deploy window: `pg_dump` holds `ACCESS SHARE`, so a migration's `ALTER TABLE` will
wait behind it. Safe to run twice (it takes a lock and refuses rather than overwriting).

### Rehearsing the restore — the half that matters

**An untested backup is not a backup.** `scripts/restore-rehearsal.sh` restores a backup into a scratch
database and then decides whether the result is USABLE, which is not the same as present:

```bash
REHEARSAL_DATABASE_URL="$MIGRATION_DATABASE_URL" REHEARSAL_APP_DATABASE_URL="$DATABASE_URL"   scripts/restore-rehearsal.sh --dump /path/to/ai_hr-ai_hr-20260916T010000Z.dump
```

It checks the archive against the manifest's checksum, refuses a `pg_restore` too old for it, CREATES
the scratch database and proves it can connect to it *before* invoking `pg_restore` (the 2026-09-11
failure), restores with `--exit-on-error`, then diffs the restored database against the manifest —
tables, exact row counts, RLS flags, policy counts, the drizzle watermark — and finally connects **as
the application role** to check that it can read what it could read before, and that with no tenant
context it reads nothing. That last check is the one a superuser's inspection can never make: a restore
that loses the `GRANT`s is a database `psql` reads perfectly and the product cannot read at all.

It times the restore and appends one line per run to `$REHEARSAL_LOG`. That line is the recovery-time
objective; the manifest's `taken_at` is the recovery point. Both are numbers you can quote to a
customer only after this has actually run.

Rehearse on the server or on a machine you would call production. A production dump is real salaries
and identity numbers; restoring one onto a laptop is a PDPA problem, not a testing convenience.

### Rollback

- **Code.** `improve:release` rsyncs; the previous release is the previous commit on `main`. Roll back
  by re-syncing that commit and re-running `./deploy/deploy.sh` (or `deploy-customer.sh`).
- **Schema.** There are no down-migrations in this repo, by design. A schema rollback IS a restore:
  take a backup with the script above BEFORE a risky migration, and if it goes wrong restore that
  backup into a new database and repoint `DATABASE_URL` / `MIGRATION_DATABASE_URL` at it.
- **Before a risky deploy**, run the backup manually and rehearse it. `deploy.sh` does **not** take one
  automatically and deliberately: a pre-deploy dump whose destination was unreachable would either
  block every deploy or fail quietly, and neither is a decision this repo should make for you.

## Updating later

On a customer deployment, re-sync the code (step 1) and re-run `./deploy/deploy-customer.sh`. The rest
of this section is the gated demo's.

Re-sync the code (step 1) and re-run `./deploy/deploy.sh` — it rebuilds, applies any new migrations,
keeps the data, and restarts the service. Reset the demo with `--reseed`. `--migrate-only` stops after
the migrations and the catalog seed, without seeding demo data or restarting, for a deploy that needs a
manual step in between (see the entitlement-parity one-shot below); run it again with no arguments to
finish.

### Online post-migration step

Drizzle applies all pending migrations in one transaction, so a migration must not scan or lock a populated
table: anything it takes is held until the whole batch commits. Migrations therefore record that work and
`deploy.sh` finishes it right after `pnpm db:migrate`, before the service restarts:

    node --env-file=.env.production --import tsx scripts/post-migrate-online.ts

It builds the indexes listed in `online_migration.deferred_index` with `CREATE INDEX CONCURRENTLY` (tables under 8 MB
are built inside the migration instead) and writes `notification_event_processing` receipts for existing
`domain_event` history in small physical-range transactions (150 table pages each), frozen against the notification cursors recorded at cutover.
Neither blocks application reads or writes. It is idempotent and resumable: if it fails, the release stops with the
previous build still serving, and re-running it continues where it stopped. It exits non-zero unless every event has
its receipt. `AIHR_ONLINE_BACKFILL_PAGES` and `AIHR_ONLINE_BACKFILL_PAUSE_MS` tune the batch size and pacing.

### Asking the box what happened to its last deploy (r291 / readiness 7.1)

A deploy takes minutes, and from outside the box a deploy that is RUNNING, one that FINISHED, and one
that DIED PARTWAY all look the same: no output, a URL that still answers, a service that is still up.
`deploy.sh` now records itself, and the box will tell you which it was:

    ssh aihr-staging 'cd /opt/ai-hr && deploy/deploy-state.sh status'

    state=ok | running | failed | died | incomplete | unknown
    phase=preflight|install|audit-chain|notification-role|build|migrate|catalogs|seed|restart|migrate-only
    ref=<the source ref improve:release shipped>     built_ref=<what .next was built from>
    build_id=<.next/BUILD_ID on disk>                built_build_id=<what the last clean deploy built>
    stale_build=0|1                                  log=<the full output of that deploy>

- `failed` — deploy.sh exited non-zero; `exit_code` and `phase` say where (an OOM in `next build` is
  `phase=build`). `died` — nothing finalized the record and the recorded pid is gone: SIGKILL, the OOM
  killer, or a reboot. `incomplete` — a release announced itself and deploy.sh never started, so the
  rsync was interrupted. `unknown` is never read as success.
- **`stale_build=1` means the source on disk is not what `.next` was built from.** The service keeps
  serving the OLD build until it is restarted, so this is recoverable: fix the cause and re-run the
  deploy. Do **not** `systemctl restart aihr` first.
- State lives in `/var/tmp/aihr-deploy` (`AIHR_DEPLOY_STATE_DIR` to move it), outside `/opt/ai-hr`
  because `improve:release` rsyncs that tree with `--delete`.

`pnpm improve:release` launches the deploy detached (`setsid nohup … &`) and follows it by polling, so
a Ctrl-C or a dropped connection stops the watching, not the deploy — and a remote failure still makes
the local command exit non-zero. Running `deploy.sh` by hand over SSH, do the same and keep the state
readable:

    cd /opt/ai-hr && LOG=/var/tmp/aihr-deploy/deploy-$(date -u +%Y%m%dT%H%M%SZ).log && mkdir -p /var/tmp/aihr-deploy \
      && AIHR_DEPLOY_LOG="$LOG" setsid nohup ./deploy/deploy.sh > "$LOG" 2>&1 < /dev/null & \
      echo "$LOG"
    # then: tail -f "$LOG"   and   deploy/deploy-state.sh status

#### Recovering `incomplete`: announced and transferred, never launched (`aihr-announced-unlaunched-recovery/v1`)

The CI operator's normal `deploy` writes `pending <candidate>`, rsyncs the source, then revalidates and
launches. If it exits between the rsync and the launch (18 December 2026: a GitHub secondary rate limit
during that revalidation), the box reports `state=incomplete`, `ref=<candidate>`, `stale_build=1`, and the
service keeps serving the previous build. A normal `deploy` retry then refuses ("no complete, stable
deployed baseline"), and it should. The GitHub calls in verification and revalidation now retry transient
failures (rate limit, secondary limit, 5xx, network) for up to about 10 minutes, so this is rarer. It can
still happen.

Use `verify-announced-recovery`, then `deploy-announced-recovery`. Both take the normal `deploy` arguments:
the same candidate worktree and the same gate run. The route proceeds only when ALL of these hold.
Otherwise it refuses and says why:

- `state=incomplete`, the status `ref` and the `pending` marker both name the exact verified candidate,
  and no `deploy.sh` process is alive on the box.
- The running build is the untouched last complete deploy. `build_id`, `built_build_id` and `built_ref`
  equal the `current` record (`result=ok`, `exit_code=0`) and `last-ok`. That record is the baseline for
  every later check: ledger preflight, environment snapshot `baselineBuildId`, and the grant.
- The applied migration ledger is exactly the baseline's expected ledger. Nothing has migrated.
- The same gate evidence verifies as for a normal deploy. The lease is valid and still in phase
  `installing` for this candidate. On `deploy-…`, `AIHR_ANNOUNCED_REVIEWED_CONTROLLER` equals the clean
  operator controller.

It then follows the normal path. It asserts the existing `pending` marker (it never writes deploy-state
records), re-runs the idempotent canonical source rsync, and initializes a fresh installation. It sends
the same gate-verified CI build packet and launches it. The arrival verification is the same as for a
normal deploy. It never builds on the host. A partly-copied source tree from the earlier attempt is not
proven by the route's preflight. The profile check compares only `package.json`, against the candidate's.
The re-run canonical rsync completes the copy before the launch. After the build, arrival runs the full
`--checksum` comparison of the whole source tree, before and after owned cleanup. If either finds a
difference, the route refuses and the previous build is retained.

Before the launch, the operator refuses if the installation grant has 5 minutes or less left. `deploy.sh`
checks expiry only after `begin` clears `pending`, which would turn a recoverable `incomplete` into
`failed`. GitHub retry waits during the pre-launch revalidations also stop at that deadline. Both rules
apply to the normal `deploy` as well. A refusal there leaves the state `incomplete`, and this route can
be run again with a gate that is still under 24 hours old.

If the operator controller is newer than the gate's controller, it must descend from that controller.
`git diff --name-status --no-renames` must list only added or modified files from
`ANNOUNCED_CONTROLLER_DELTA` (`.github/ci/announced-recovery.mjs`). Renames, copies and deletions refuse.
In `alpha-staging.yml`, the only allowed change is these hosted tests added to the integrity step. It also
needs a successful same-day `controller_only` diagnostic of that controller (`AIHR_RECOVERY_CONTROLLER_RUN_ID`).
Plan, policy, grant and installer code stay byte-identical to what the gate ran.

    cd /ABSOLUTE/CANDIDATE
    AIHR_RECOVERY_CONTROLLER_RUN_ID=CONTROLLER_ONLY_RUN AIHR_SSH_CONFIG=/PRIVATE/ssh_config \
      node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs verify-announced-recovery /ABSOLUTE/CANDIDATE GATE_RUN_ID
    # after review, with the staging lease:
    AIHR_ANNOUNCED_REVIEWED_CONTROLLER=CONTROLLER_SHA AIHR_RECOVERY_CONTROLLER_RUN_ID=CONTROLLER_ONLY_RUN \
      AIHR_SSH_CONFIG=/PRIVATE/ssh_config AIHR_STAGING_LEASE_FILE=/PRIVATE/lease.json \
      node --import tsx /ABSOLUTE/CONTROLLER/.github/ci/operator-release.mjs deploy-announced-recovery /ABSOLUTE/CANDIDATE GATE_RUN_ID

The gate run must still be under 24 hours old, as for any deploy. The earlier attempt's initialized
`~/.aihr-ci-builds/<installId>` is left in place for explicit owner cleanup.

### ONE-SHOT: entitlement parity, at the ADR-0077 slice-3 deploy only

Slice 3 turns eight `*_ENABLED` env flags into per-tenant entitlement rows. Migration 0313 already
backfilled those rows for every tenant that existed **when it ran** — but a migration runs once, and
any tenant provisioned through the operator console **after** that has been running
`notifications`, `multi_cycle_payroll`, `typed_pay_components` and the three payroll settings on the
strength of `.env.production` alone, with no row to inherit. Those six would switch off silently at the
flip; `typed_pay_components` changes payroll numbers when it does.

Run this **after `migrate`, before restarting the service**, in the same window. `./deploy/deploy.sh
--migrate-only` stops at exactly that point — migrations applied, catalogs seeded, service still on the
previous build — so the documented ordering is reachable rather than aspirational. Finish with a plain
`./deploy/deploy.sh` afterwards.

The reconcile is a **dry run by default** — it prints a per-tenant plan and writes nothing until you
pass `--apply`. `--created-before` is the **flip date**, and `--apply` refuses without it:

```bash
cd /opt/ai-hr
./deploy/deploy.sh --migrate-only
/opt/node20/bin/node --env-file=.env.production --import tsx \
  scripts/reconcile-entitlement-parity.ts --created-before=YYYY-MM-DD
# read the plan against your customer list, then:
/opt/node20/bin/node --env-file=.env.production --import tsx \
  scripts/reconcile-entitlement-parity.ts --created-before=YYYY-MM-DD --apply
./deploy/deploy.sh          # build the rest of the way and restart
```

Use **today's date** when you run this inside the deploy window; use the date the slice-3 deploy went
out if you are reconciling later. The boundary is what separates the two populations: a tenant created
**before** the flip was running on `.env.production` and needs its rows; a tenant created **after** it
already got correct install defaults from `db/provision.ts`, and granting the env set on top of that
would write `payroll.reset_enabled=true` and `payroll.unlock_enabled=true` for a brand-new customer —
`scope='platform'` rows `ai_hr_app` can never close again.

Read the plan properly rather than skimming it. The script grants only what `.env.production` actually
has on and never revokes, but a grant is **permanent** and it cannot tell "this tenant predates the
row" from "the operator deliberately left this module unticked" — before slice 3 an untick had no
effect, because nothing read the row, so both look identical in the data. The plan lists every tenant
with its creation date; anything you do not want granted, record that decision first — see "If you
decide a tenant should stay without something the plan proposes" below, which gives the statement for
each axis (a `disabled` row is a **module** remedy; `tenant_setting` has no status column). The script
skips any tenant that already has a row at any grain, including a company-scoped one. Safe to re-run.
It is **not** a cron entry — delete the script once slice 7 ships the plan-management plane.

To confirm afterwards, `--preflight` re-plans and exits non-zero if anything is still outstanding. Pass
the same `--created-before` — without it the verdict can never be green (see below):

```bash
/opt/node20/bin/node --env-file=.env.production --import tsx \
  scripts/reconcile-entitlement-parity.ts --created-before=YYYY-MM-DD --preflight
```

`deploy.sh` deliberately does **not** run that check. `db/provision.ts` writes no **platform-scoped**
`tenant_setting` row for a new tenant — `payroll.reset_enabled` and `payroll.unlock_enabled` keep
`defaultOnInstall: false` because a purchased module must never arrive with a risk switch already open —
while this box has both flags set to true. So every tenant created from now on is "missing" those two
rows forever, by design. Unbounded, that made the preflight permanently red: as a blocking gate the
first customer provisioned after this deploy would block every deploy after it, and the only ways out
were to grant two platform-scoped switches `ai_hr_app` can never close again, or to switch the gate off
permanently. `--created-before` removes those tenants from the question; the reconciliation still needs
you to read a plan against your customer list, which is what keeps it a step in this runbook rather than
something a script can decide.

The **third** payroll key, `payroll.individual_txn_pay_enabled`, is not in that group. It is
`scope: 'tenant'`, it decides ordinary payslip arithmetic rather than opening a control hatch, and it
carries `defaultOnInstall: true` — so every tenant that buys payroll gets it, before and after the flip
alike, and it needs nothing from you.

If you decide a tenant should stay **without** something the plan proposes, record that decision before
you `--apply`:

- a **module**: insert a `disabled` `tenant_module` row for that tenant and code.
- a **setting**: `tenant_setting` has no status column, so the equivalent is an explicit OFF row,
  written on the **owner** connection (`ai_hr_app` cannot write a platform-scoped key at all):

```bash
psql "$MIGRATION_DATABASE_URL" -c \
  "INSERT INTO tenant_setting (tenant_id, key, value, source)
   VALUES ('<TENANT-UUID>', 'payroll.reset_enabled', 'false'::jsonb, 'platform')
   ON CONFLICT DO NOTHING;"
```

**The audit hash chain is checked automatically and blocks the deploy.** `AUDIT_HASH_CHAIN_ENABLED`
used to be read with a truthiness test, so the literal `AUDIT_HASH_CHAIN_ENABLED=false` that
`.env.example` shipped **armed** the ADR-0030 hash chain. It is now `=== 'true'`, which stops the chain
on any box that copied the template — and stopping it is **not** something the verifier can report:
`verifyTenantChain()` only inspects rows that carry chain columns, so events written while the gate is
off are absent from the chain rather than a break in it, and re-arming later links contiguously across
the hole. A green "chain intact" over an unverifiable window is the failure mode.

So `deploy.sh` runs `scripts/check-audit-chain-gate.ts` **before the build**, not just before the
restart: it needs only the env file and a database connection, so refusing there costs nothing and
leaves the box exactly as it was, rather than serving the old code against an already-migrated
schema. Run it by hand with `MIGRATION_DATABASE_URL` (the **owner** role) — `domain_event` is
RLS-bound for `ai_hr_app`, and a filtered zero would read as "this database has no chain". It
compares the env value against what the database already holds and **exits non-zero** — halting the
deploy — when the database has a chain this env would not keep. To resolve it, either:

- set `AUDIT_HASH_CHAIN_ENABLED=true` in `.env.production` (keeps doing what the box does today), or
- leave the gate off and add `AUDIT_CHAIN_STOP_ACKNOWLEDGED=true`, which records the stop as a
  decision. The admin **Data Privacy & Audit Integrity** page then reports, alongside the verdict, how
  many events were recorded **after** the chain started without being chained — a genuine hole, as
  distinct from ordinary history predating the chain, which is permanently unchained by design
  (0074 defers that backfill to ADR-0030 §3). So the window is visible rather than silent, and the
  banner means something an admin can act on.

There is no way back afterwards: ADR-0030 §3's historical backfill, the only thing that could chain the
window retroactively, is not built.

The parity reconciliation above is the other half of this window, and unlike the chain check it is
**yours to run**, for the reason given there: only you can tell a tenant that predates the row from one
whose module was deliberately left unticked.

### ONE-SHOT: convert the approval rules the Assignment Template screen cannot own (241817ef)

Run this **before** the Approval Workflows and Company base approval chain sections are removed from the
Approval tab, not after. Those two sections are the only editor for rules whose `leave_type_id` is null
("applies to every leave type", which the assign form cannot express) and for rules that carry their own
chain instead of a template (the assignments table filters `template_id is not null`). Removing them
first does not break routing — resolution falls through to the tenant-default template and then the
built-in `direct_manager → hr_admin` chain — it re-routes requests to a different approver with nothing
on screen saying so.

```bash
cd /opt/ai-hr
/opt/node20/bin/node --env-file=.env.production --import tsx \
  scripts/convert-approval-rules.ts            # dry run — writes nothing
```

The dry run is a **measurement, not a forecast**: it performs the identical writes and the identical
proof inside a transaction and then rolls back on purpose. Read the printed list — it names every
company and leave type that changes, and the approved plan promises the reporter that list before
anything is removed. Then:

```bash
/opt/node20/bin/node --env-file=.env.production --import tsx \
  scripts/convert-approval-rules.ts --apply
```

Every routing subject × leave type × day-range probe is resolved before and after the rewrite in the
same transaction; the first difference aborts and rolls back with the affected employment, leave type
and both chains printed. A tenant that fails that way has rules needing a human decision — a rewrite
that would move an approver is exactly what this step exists to refuse. Safe to re-run: a converted row
is no longer a candidate.

One consequence the proof cannot cover, printed as a `NOTE` line per company: "applies to every leave
type" also meant every leave type created **later**. After the conversion those companies have explicit
per-type assignments, so a leave type added afterwards needs an assignment of its own instead of
inheriting the company's base chain. That is inherent in the Assignment Template model — its assign form
requires at least one leave type — and it is the price of having one place to configure approvals. Tell
the customer before you run `--apply`, not after.

### Provisioning the platform plane on an EXISTING install (ADR-0077 slice 7)

If `ai_hr_platform` is missing — which is the case on any database bootstrapped before the role was
added to `bootstrap-db.sql`, and on any install that followed the old two-password instructions above:

```bash
sudo -u postgres psql -d ai_hr -At -c "select rolname from pg_roles where rolname like 'ai_hr%'"
```

Two rows instead of three means the plane was never provisioned. Fix it with:

```bash
bash deploy/provision-platform-role.sh          # run on the server, as the deploy user
```

**Re-running `bootstrap-db.sql` is NOT sufficient, and this is the whole reason the script exists.**
Migration `0351_platform_plane.sql` wraps every one of its `GRANT`s in
`IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_hr_platform') THEN RAISE NOTICE; RETURN`.
On a database where the role was absent when `0351` ran, that guard fired and **every grant was
skipped** — and drizzle has recorded `0351` as applied, so it will never run again. Creating the role
on its own therefore yields a role that can log in and read nothing. The script creates the role *and*
replays `0351`'s grant list, then verifies the boundary (it asserts SQLSTATE `42501` specifically, so a
probe that fails for an unrelated reason cannot masquerade as a boundary).

It is idempotent, refuses to run twice, backs up `.env.production`, generates the password on the host
so it never reaches a transcript, and derives `PLATFORM_DATABASE_URL` from `DATABASE_URL` so the host,
port and database name cannot drift. No service restart is needed — `db/platform.ts` is imported only
by `scripts/platform-usage-report.ts`.

To undo:

```bash
sudo -u postgres psql -d ai_hr -c 'DROP OWNED BY ai_hr_platform; DROP ROLE ai_hr_platform;'
# then remove the PLATFORM_DATABASE_URL line from .env.production
```

### Switching a platform-scoped setting on (until slice 7)

Four keys in `packs/catalog.ts` are `scope: 'platform'`, which migration 0313 enforces in Postgres: the
`tenant_setting_write` policy requires `scope='tenant'`, so **`ai_hr_app` can never write them** and no
screen in the product can either. That is deliberate — `payroll.reset_enabled` and
`payroll.unlock_enabled` reopen or wipe a finalised payroll run, `audit.hash_chain_enabled` is the
tamper evidence itself, and `feedback.ai_planning_enabled` is operator tooling rather than a customer
feature. The plane that will manage these properly is ADR-0077 slice 7.

Until then the only writer is the **owner** connection, by hand. `feedback.ai_planning_enabled` in
particular has no other path at all: it is absent from 0313's backfill, absent from
`LEGACY_ENABLED_SETTINGS` (so the reconcile script never emits it), and excluded from the install
defaults, so `scripts/feedback-plan.ts` and the admin "generate plan" button stay off for every tenant
on every deployment until someone runs this:

```bash
psql "$MIGRATION_DATABASE_URL" -c \
  "INSERT INTO tenant_setting (tenant_id, key, value, source)
   VALUES ('<TENANT-UUID>', 'feedback.ai_planning_enabled', 'true'::jsonb, 'platform')
   ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value"
```

Substitute the key to switch a different platform setting on, and `'false'::jsonb` to switch one off.
Do **not** use this for `audit.hash_chain_enabled`: that gate is still read from the environment until
slice 8 (see `DEFERRED_ENV_GATES`), so a row for it changes nothing today, and ADR-0030 §3 requires a
historical backfill that is not built before the chain can legitimately be turned on for an existing
database.

## Optional: HTTPS / cleaner URL

No domain is required to run, but to remove the plain-HTTP caveat you can either:
- put **Caddy** or **nginx** in front (needs a domain for a real cert), or
- run **`cloudflared tunnel --url http://localhost:3000`** on the server (free HTTPS URL, no domain,
  no open ports) — the same tunnel model as the laptop, but from the always-on box.
