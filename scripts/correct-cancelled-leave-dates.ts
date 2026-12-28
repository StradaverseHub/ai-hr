/**
 * Leave cancelled WHOLE before the writer fix kept its per-date rows (ADR-0068) approved or pending, so those days still
 * read as leave on the calendars, in the manager's summary and in absence relief. New cancellations move their dates
 * themselves (core/leave.ts, cancelRemainingLeaveDatesTx). This lists the ones already stored and corrects the ones an
 * operator names. A script and not a migration on purpose: a correction can end an absence relief, so each request is
 * looked at, with the payroll runs around it, before it is changed.
 *
 * WITHOUT --apply it writes nothing: one READ ONLY transaction, no person's name, only employee codes, dates and runs.
 *
 * WITH --apply it corrects only the requests named, one transaction each, and only what the cancellation should have
 * done: the remaining approved or pending dates become cancelled. Who decided them and when, rejected dates, the
 * request, the balance and every payslip stay as they are. An OPEN run whose pay the dates had relieved from an absence
 * is marked Reprocess Required, as a cancellation marks it. A CLOSED one refuses the correction and nothing is written:
 * Payroll HR decides what happens to that month first. Each correction leaves one `leave-request.dates-corrected` event
 * naming the operator. Running it again finds nothing.
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && node --import tsx scripts/correct-cancelled-leave-dates.ts [--tenant <uuid>] [--json]
 *     && node --import tsx scripts/correct-cancelled-leave-dates.ts --tenant <uuid> --actor-user <hr-admin user uuid> --apply <request uuid>[,<request uuid>…]
 *
 * --actor-user is an HR administrator of every company in the tenant, so no company's payroll run is out of their reach.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { createDb, type SessionContext, type Tx } from '../db/client';
import { appUser, leaveRequest, leaveRequestDate, roleAssignment } from '../db/schema';
import { actorOf, appendEvent } from '../db/events';
import { resolveEntitlementsTx } from '../core/entitlements';
import { applyLeavePayrollEffectsTx, lockPayrollForLeaveChangeTx, LeavePayrollClosedError } from '../packs/payroll/service';
import { formatDmy } from '../lib/date-display';

type Storage = ReturnType<typeof createDb>;
type LeftDate = { date: string; status: 'approved' | 'pending' };
export type CancelledLeaveWithDates = {
  tenantId: string; requestId: string; companyId: string; employeeCode: string | null; from: string; to: string;
  dates: LeftDate[];
  /** The employee's runs from the month before the first date to the month after the last: a cut-off can move a day either way. */
  runs: { payPeriod: string; status: string }[];
};
export type CancelledLeaveDatesCorrection = { requestId: string } & (
  | { outcome: 'corrected'; dates: LeftDate[]; runsToReprocess: number }
  | { outcome: 'nothing_to_correct' | 'not_found' | 'not_cancelled' | 'closed_payroll' });

/** `storage` MUST be the operator's owner connection. Reads only. Every tenant, or the one named. */
export async function listCancelledLeaveWithDates(storage: Storage, p: { tenantId?: string } = {}): Promise<CancelledLeaveWithDates[]> {
  return storage.db.transaction(async (tx) => {
    const rows = await tx.execute<{
      tenant_id: string; request_id: string; company_id: string; employee_code: string | null; from_date: string; to_date: string;
      dates: LeftDate[]; runs: { payPeriod: string; status: string }[];
    }>(sql`
      SELECT r.tenant_id, r.id AS request_id, e.company_id, e.employee_code, r.start_date::text AS from_date, r.end_date::text AS to_date, d.dates,
             coalesce((SELECT jsonb_agg(jsonb_build_object('payPeriod', b.pay_period, 'status', b.status::text) ORDER BY b.pay_period, b.id)
                         FROM payroll_batch b
                        WHERE b.tenant_id = r.tenant_id
                          AND b.pay_period BETWEEN to_char(d.first_date - interval '1 month', 'YYYY-MM') AND to_char(d.last_date + interval '1 month', 'YYYY-MM')
                          AND EXISTS (SELECT 1 FROM payslip s WHERE s.tenant_id = b.tenant_id AND s.batch_id = b.id AND s.employment_id = r.employment_id)), '[]'::jsonb) AS runs
        FROM leave_request r
        JOIN employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
        JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('date', x.leave_date::text, 'status', x.status::text) ORDER BY x.leave_date) AS dates,
                 min(x.leave_date) AS first_date, max(x.leave_date) AS last_date
            FROM leave_request_date x
           WHERE x.leave_request_id = r.id AND x.tenant_id = r.tenant_id AND x.status IN ('approved', 'pending')
        ) d ON d.dates IS NOT NULL
       WHERE r.status = 'cancelled' ${p.tenantId ? sql`AND r.tenant_id = ${p.tenantId}::uuid` : sql``}
       ORDER BY r.tenant_id, e.company_id, r.start_date, r.id`);
    return rows.map((r) => ({
      tenantId: r.tenant_id, requestId: r.request_id, companyId: r.company_id, employeeCode: r.employee_code, from: r.from_date, to: r.to_date,
      dates: r.dates, runs: r.runs,
    }));
  }, { accessMode: 'read only' });
}

async function operatorCtx(storage: Storage, p: { tenantId: string; actorUserId: string }): Promise<SessionContext> {
  const [user] = await storage.db.select({ id: appUser.id, personId: appUser.personId, archivedAt: appUser.archivedAt }).from(appUser)
    .where(and(eq(appUser.tenantId, p.tenantId), eq(appUser.id, p.actorUserId)));
  if (!user || user.archivedAt) throw new Error('The named operator is not an active user of this tenant.');
  const grants = await storage.db.select({ role: roleAssignment.role, companyId: roleAssignment.companyId }).from(roleAssignment)
    .where(and(eq(roleAssignment.tenantId, p.tenantId), eq(roleAssignment.appUserId, user.id)));
  if (!grants.some((g) => g.role === 'hr_admin' && g.companyId === null)) throw new Error('The named operator must be an HR administrator of every company.');
  const entitlements = await storage.db.transaction((tx) => resolveEntitlementsTx(tx, p.tenantId));
  return { tenantId: p.tenantId, userId: user.id, personId: user.personId, roles: [...new Set(grants.map((g) => g.role))], grants, entitlements };
}

async function correctOneTx(tx: Tx, ctx: SessionContext, requestId: string): Promise<CancelledLeaveDatesCorrection> {
  const [req] = await tx.select({ id: leaveRequest.id, status: leaveRequest.status, employmentId: leaveRequest.employmentId }).from(leaveRequest)
    .where(and(eq(leaveRequest.tenantId, ctx.tenantId), eq(leaveRequest.id, requestId))).for('update');
  if (!req) return { requestId, outcome: 'not_found' };
  if (req.status !== 'cancelled') return { requestId, outcome: 'not_cancelled' };
  const left = and(eq(leaveRequestDate.tenantId, ctx.tenantId), eq(leaveRequestDate.leaveRequestId, req.id), inArray(leaveRequestDate.status, ['approved', 'pending']));
  const dates = await tx.select({ date: leaveRequestDate.leaveDate, status: leaveRequestDate.status }).from(leaveRequestDate)
    .where(left).orderBy(asc(leaveRequestDate.leaveDate)) as LeftDate[];
  if (dates.length === 0) return { requestId, outcome: 'nothing_to_correct' };
  // The approved dates must still be approved here: they are what tells Payroll which absences the leave had relieved.
  const hits = await lockPayrollForLeaveChangeTx(tx, { requestIds: [req.id], action: 'cancellation' });
  await tx.update(leaveRequestDate).set({ status: 'cancelled' }).where(left);
  await applyLeavePayrollEffectsTx(tx, hits, 'cancellation');
  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'leave-request', aggregateId: req.id, eventType: 'leave-request.dates-corrected',
    actor: actorOf(ctx), subjectEmploymentId: req.employmentId, payload: { reason: 'whole_cancellation_left_dates', newStatus: 'cancelled', dates },
  });
  return { requestId, outcome: 'corrected', dates, runsToReprocess: hits.length };
}

/** `storage` MUST be the operator's owner connection. Corrects ONLY the requests named, each on its own. */
export async function correctCancelledLeaveDates(storage: Storage, p: { tenantId: string; actorUserId: string; requestIds: string[] }): Promise<CancelledLeaveDatesCorrection[]> {
  if (p.requestIds.length === 0) throw new Error('Name the leave requests to correct.');
  const ctx = await operatorCtx(storage, p);
  const out: CancelledLeaveDatesCorrection[] = [];
  for (const requestId of new Set(p.requestIds)) {
    try {
      out.push(await storage.withTenant(ctx, (tx) => correctOneTx(tx, ctx, requestId)));
    } catch (e) {
      if (!(e instanceof LeavePayrollClosedError)) throw e;
      out.push({ requestId, outcome: 'closed_payroll' });
    }
  }
  return out;
}

export function formatCancelledLeaveWithDates(rows: CancelledLeaveWithDates[]): string[] {
  const out = [`READ ONLY. Nothing was written. Cancelled leave requests that still hold approved or pending dates: ${rows.length}`];
  for (const r of rows) {
    out.push(`  tenant ${r.tenantId} · company ${r.companyId} · employee ${r.employeeCode ?? '(no code)'} · leave ${formatDmy(r.from)} to ${formatDmy(r.to)} · request ${r.requestId}`);
    out.push(`    dates: ${r.dates.map((d) => `${formatDmy(d.date)} ${d.status}`).join(', ')}`);
    out.push(`    payroll runs around them: ${r.runs.length ? r.runs.map((b) => `${b.payPeriod} ${b.status}`).join(', ') : 'none'}`);
  }
  return out;
}

const OUTCOME: Record<CancelledLeaveDatesCorrection['outcome'], string> = {
  corrected: 'corrected',
  nothing_to_correct: 'nothing to correct',
  not_found: 'REFUSED: no such request in this tenant',
  not_cancelled: 'REFUSED: the request is not cancelled',
  closed_payroll: 'REFUSED: these dates count in a closed payroll run; Payroll HR decides first',
};

function arg(name: string) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }

async function main(storage: Storage) {
  const tenantId = arg('--tenant');
  if (!process.argv.includes('--apply')) {
    const rows = await listCancelledLeaveWithDates(storage, { tenantId });
    console.log(process.argv.includes('--json') ? JSON.stringify(rows, null, 1) : formatCancelledLeaveWithDates(rows).join('\n'));
    return;
  }
  const actorUserId = arg('--actor-user');
  const requestIds = (arg('--apply') ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  if (!tenantId || !actorUserId || requestIds.length === 0) throw new Error('--apply needs --tenant, --actor-user and the request ids to correct.');
  const results = await correctCancelledLeaveDates(storage, { tenantId, actorUserId, requestIds });
  for (const r of results) {
    console.log(`request ${r.requestId}: ${OUTCOME[r.outcome]}`
      + (r.outcome === 'corrected' ? ` · ${r.dates.map((d) => `${formatDmy(d.date)} was ${d.status}`).join(', ')} · payroll runs marked Reprocess Required: ${r.runsToReprocess}` : ''));
  }
  if (results.some((r) => r.outcome !== 'corrected' && r.outcome !== 'nothing_to_correct')) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('correct-cancelled-leave-dates.ts')) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('Usage: MIGRATION_DATABASE_URL=… correct-cancelled-leave-dates.ts [--tenant <uuid>] [--json] | --tenant <uuid> --actor-user <hr-admin user uuid> --apply <request uuid>[,…]');
    process.exit(1);
  }
  const storage = createDb(url, { max: 1 });
  main(storage).then(() => storage.client.end(), async (e) => { console.error(e); await storage.client.end(); process.exit(1); });
}
