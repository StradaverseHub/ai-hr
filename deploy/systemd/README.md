# Scheduled sweeps — the units, and why none of them are installed by deploy.sh

For the dedicated Bank & Statutory background worker, follow [BANK-IMPORT.md](BANK-IMPORT.md).

Seven service/timer pairs are supplied, including AI custody and account-email retention and the Pre-salary loop's tick. **`deploy.sh` deliberately does not install or enable any of them**, because
scheduling a job that suspends a customer or writes billing data is an OWNER decision, not a
deployment side effect. These files exist so that decision is a one-line `systemctl enable`, not a
half-hour of writing units under pressure.

    sudo cp deploy/systemd/aihr-*.service deploy/systemd/aihr-*.timer /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now aihr-usage-capture.timer     # start with this one — see below

## Connection budget

Every Node unit here (and `aihr-entra.service`) sets `AIHR_DB_PROCESS_ROLE=worker` and a pool of two connections. These count in
`AIHR_DB_BACKGROUND_CONNECTIONS`, not the web fleet's `AIHR_DB_TOTAL_CONNECTIONS`, so their real connections are declared
against PostgreSQL's `max_connections`. `deploy/deploy.sh` refuses a deploy that does not fit (`scripts/check-db-connection-budget.ts`).
Add the same two lines to any new Node unit.

These units stay on direct connections when the web application uses PgBouncer: `AIHR_DB_PROCESS_ROLE=worker` makes them ignore `DATABASE_POOLED_URL`. See [PgBouncer transaction pooling](../pgbouncer/README.md).

## The one that costs money to leave off

**`aihr-usage-capture`** meters seats and payslips for billing. **Usage cannot be backfilled** — a day
that is not captured is permanently unbillable, so every day this is not scheduled is revenue lost for
good. It writes to `usage_snapshot` only, touches no customer data, and changes nothing an employee or
an HR administrator can see. It is the safe one to enable first, and the expensive one to delay.

Scheduled at **01:00**, deliberately AHEAD of the leave sweeps at 02:00/03:00, so it meters the day as
it stood before they mutate it.

## The ones that need you to decide

| unit | at | what it does | why it is not on by default |
|---|---|---|---|
| `aihr-accrue-earned` | 02:00 | grants monthly earned leave | grants entitlement to real employees |
| `aihr-expire-carry` | 03:00 | forfeits carried leave past its expiry | **takes days away**; see reactivation below |
| `aihr-apply-dunning` | 04:00 | suspends tenants for non-payment | **suspends a customer's payroll**; ships report-only (no `--apply`) |

`aihr-apply-dunning.service` intentionally omits `--apply`, so enabling the timer gives you a nightly
REPORT and suspends nobody. Adding `--apply` is a second, separate decision.

## Production: one job at a time

A customer-managed installation carries its own units (`User=aihr-sweeps`, a protected `EnvironmentFile`, `/opt/node24`).
Those written on 1 November 2026 run a **pinned copy of that day's code** and were left disabled. Never enable such a timer
as it stands: it would run old code against the current database. After the owner approves a job **by name**, root runs:

    sudo bash /opt/ai-hr/deploy/systemd/production-job.sh check review-sweep   # changes nothing
    sudo bash /opt/ai-hr/deploy/systemd/production-job.sh on    review-sweep   # next run at its own time
    sudo bash /opt/ai-hr/deploy/systemd/production-job.sh off   review-sweep

`on` checks that the job's account can read the installed release and that the code loads with the job's own settings and
no database, writes one drop-in (`<unit>.d/10-installed-release.conf`) that runs the job from `/opt/ai-hr`, confirms
systemd reads it back, and only then enables the timer. The drop-in follows every later release. `off` only disables the
timer; it does not undo what a run did. Jobs: `usage-capture`, `entitlement-alarm`, `anomaly-sweep`, `review-sweep`,
`payroll-loop-tick` (installed from `production/` on first use), `child-relief`, `accrue-earned`, `expire-carry`,
`notification-email`. `ai-retention` keeps its own runbook ([AI-RETENTION.md](AI-RETENTION.md)).

The first `review-sweep` on an installation where it was off applies every overdue dated change on its **real** date,
leaves closed payroll untouched (`test/overdue-termination-catch-up.test.ts`), and opens reviews only for end dates in the
last month or the next; older ones are counted as `reviewsEndedEarlier` in the run log for HR to start by hand.

## The payroll loops' tick (AI v2 P2-2a; Phase 2 hardening, 4 November 2026)

**`aihr-payroll-loop-tick`** runs every 15 minutes after the previous tick finishes (`OnUnitInactiveSec=15min`, first
run five minutes after boot). Each tick (`scripts/payroll-loop-tick.ts`, `core/loops/tick.ts runPayrollTick`), for every
tenant in scope:

1. runs the **Pre-salary loop** for the companies whose own check interval has come round (AI Centre › Operations ›
   Loops › Payroll cycle › settings: hourly, twice daily or daily per company, daily by default), and once more for a
   company whose salary cut-off is **today**, from 23:00 Kuala Lumpur time, so "done" is re-checked at the end of the day
   the inputs close; this step also sends the automatic cut-off reminders (5, 2 and 1 days before each cut-off) where the
   company has not switched them off;
2. refreshes the **Salary payroll loop** for the companies whose payroll changed since it last ran there (a run created,
   processed, reprocessed, closed, reopened or reset), so a processed or closed run shows its checks within the quarter
   hour instead of after the next nightly sweep;
3. refreshes the **Audit loop** the same way, also after a statutory report or file, a filing or a bank file.

A company with no change is left to the 03:00 review sweep, which still runs every loop once a day. Without the tick
that sweep is the only run: every company is checked daily whatever it chose, the cut-off-day re-check does not happen,
reminders go out only at 03:00, and the payroll and audit views can be up to a day old. The tick changes no HR record
and no pay and calls no model: it prepares cases for payroll administrators and records each run (`teras_loop_run`), as
the loops do in the nightly sweep. A loop switched off, stopped or paused for a company does nothing there. Watch it with
`systemctl list-timers aihr-payroll-loop-tick.timer` and `journalctl -u aihr-payroll-loop-tick.service`: each tick prints
one summary line, and exits non-zero when a tenant's loop failed (the next tick retries; it never retries itself).
Enable it at release, after the migrations that add the loops' settings (2005, 2006 and 2011) are applied:

    sudo cp deploy/systemd/aihr-payroll-loop-tick.service deploy/systemd/aihr-payroll-loop-tick.timer /etc/systemd/system/
    sudo systemctl daemon-reload
    sudo systemctl enable --now aihr-payroll-loop-tick.timer

Two ticks never check one company together: a tick that finds the previous one still running for a tenant skips that
tenant, and the loop checks again under its own lock that a company is still due before writing anything for it.

## Before enabling the expiry sweep

`aihr-expire-aged-leave` used to be listed here too; c459bff9 deleted it along with the leave-type expiry
feature, so `aihr-expire-carry` is now the only sweep of this kind.

It compares a stored date to today. If a tenant has been suspended, running it straight after
reinstatement forfeits everything whose expiry fell inside the suspended window — days the employee
never had a chance to use. `scripts/reactivate-tenant.ts` closes the window and prints the replay plan;
run reinstatement through it, not by flipping `tenant.status` by hand.

## Node path

The server's default `node` is v18 and predates `--env-file`. Every unit here pins
`/opt/node20/bin/node` for that reason — running these by hand over plain ssh needs
`PATH=/opt/node20/bin:$PATH` or you get "node: bad option: --env-file" and chase a phantom bug.
