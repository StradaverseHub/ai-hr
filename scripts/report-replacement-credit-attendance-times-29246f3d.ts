/**
 * 29246f3d Point 2 — READ-ONLY BEFORE/AFTER, for HR to sign off before release: every Replacement Credit request sent in
 * the last 90 days with times its employee typed, beside the times attendance shows for the same date and the credit
 * under each. It never writes: every read runs inside a READ ONLY database transaction.
 *
 * WHAT CHANGES. An employee's request used to be credited on the start and end they typed. It is now credited on their
 * attendance (ADR-0033 §10), and a date with no clock-in or clock-out is refused until attendance is corrected.
 *
 * WHICH ROWS. Every worked date of every request submitted in the window, whatever was decided, except requests that
 * already took their times from attendance. `before` is the credit stored on the line. `after` is what the same date
 * would earn today, from the owners the request itself uses: the day and its shift (`extendedHoursDayForTx`), the window
 * (`attendanceClaimWindow`), the company's half-day, full-day, break and grace figures, and the one window → days step
 * (`leaveCreditWindowCredit`). Attendance is read as it stands today, so a date corrected since the request counts as
 * corrected, and a shift or a policy changed since is the current one.
 *
 * NOT COVERED. A date whose overtime is worked out by the new Overtime Patterns is also capped at its proven overtime.
 * That owner takes a row lock, which a READ ONLY transaction refuses, so such a row is marked `overtime rules` and its
 * `after` is the most it could be.
 *
 * Nothing already banked changes, whatever this prints: an approved credit is not recalculated, and a request still
 * waiting when the release arrives keeps the times its employee typed.
 *
 * Output names no person: employee code, dates, times and credits only. Keep it in the release's private evidence store.
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && node --import tsx scripts/report-replacement-credit-attendance-times-29246f3d.ts --tenant <uuid> --actor-user <uuid> \
 *        [--company <uuid>] [--days 90] [--json]
 *
 * --actor-user is an HR administrator of every company in the tenant, whose real grants the database re-verifies. Anyone
 * narrower would be shown fewer rows without being told, so they are refused.
 */
import { and, eq, sql } from 'drizzle-orm';
import { createDb, type SessionContext, type Tx } from '../db/client';
import { appUser, roleAssignment } from '../db/schema';
import { resolveEntitlementsTx } from '../core/entitlements';
import { extendedHoursDayForTx } from '../packs/attendance/service';
import { extendedHoursPolicyForCompanyTx } from '../packs/leave/service';
import { attendanceClaimWindow, eligibleExtendedMinutes, leaveCreditWindowCredit } from '../lib/extended-hours';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';

/** Eight hours, the standard day an Hour request is a proportion of (core/replacement-request.ts). */
const STANDARD_DAY_MINUTES = 480;
const LINES_PER_READ = 200;

export type AttendanceTimesComparison = {
  requestId: string; companyId: string; employeeCode: string | null; status: string; submittedOn: string; workedDate: string;
  /** Null on an older request, which declared a number of days and no times. */
  typed: { start: string; end: string } | null;
  attendance: { start: string; end: string } | null;
  before: number; after: number;
  /** Why the date would be refused; null when it still earns a credit. */
  refused: 'noClocking' | 'noShiftEnd' | 'dayKindChanged' | 'belowThreshold' | null;
  timesDiffer: boolean;
  /** `after` is a ceiling: the new Overtime Patterns also cap this date. */
  overtimeRules: boolean;
};
export type AttendanceTimesReport = {
  tenantId: string; from: string; to: string;
  /** Requests in the window that already took their times from attendance, and so are not compared. */
  alreadyFromAttendance: number;
  companies: { companyId: string; dates: number; timesDiffer: number; less: number; more: number; refused: number; before: number; after: number }[];
  rows: AttendanceTimesComparison[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const hhmm = (time: string) => time.slice(0, 5);

/** `storage` MUST be the operator's owner connection. Reads only. */
export async function reportReplacementCreditAttendanceTimes(
  storage: ReturnType<typeof createDb>,
  p: { tenantId: string; actorUserId: string; companyId?: string; days?: number; today: string },
): Promise<AttendanceTimesReport> {
  const days = p.days ?? 90;
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error('--days must be a whole number from 1 to 366.');
  const [user] = await storage.db.select({ id: appUser.id, personId: appUser.personId }).from(appUser)
    .where(and(eq(appUser.tenantId, p.tenantId), eq(appUser.id, p.actorUserId)));
  if (!user) throw new Error('The named operator is not a user of this tenant.');
  const grants = await storage.db.select({ role: roleAssignment.role, companyId: roleAssignment.companyId }).from(roleAssignment)
    .where(and(eq(roleAssignment.tenantId, p.tenantId), eq(roleAssignment.appUserId, user.id)));
  if (!grants.some((g) => g.role === 'hr_admin' && g.companyId === null))
    throw new Error('The named operator must be an HR administrator of every company, or rows would be missing without a word.');
  const entitlements = await storage.db.transaction((tx) => resolveEntitlementsTx(tx, p.tenantId));
  const ctx: SessionContext = { tenantId: p.tenantId, userId: user.id, personId: user.personId, roles: [...new Set(grants.map((g) => g.role))], grants, entitlements };
  const read = <T>(fn: (tx: Tx) => Promise<T>) => storage.withTenant(ctx, fn, { readOnlySnapshot: true });

  const lines = await read(async (tx) => tx.execute<{
    request_id: string; employment_id: string; company_id: string; employee_code: string | null; status: string; submitted_on: string;
    unit: 'day' | 'hour'; worked_date: string; days: string | null; hours: string | null; from_time: string | null; to_time: string | null;
    source_type: string | null; from_attendance: boolean; overtime_rules: boolean;
  }>(sql`
    SELECT r.id AS request_id, r.employment_id, e.company_id, e.employee_code, r.status::text AS status, r.submitted_on::text AS submitted_on,
           r.unit::text AS unit, d.worked_date::text AS worked_date, d.days::text AS days, d.hours::text AS hours,
           d.from_time::text AS from_time, d.to_time::text AS to_time, d.source_type,
           EXISTS (SELECT 1 FROM domain_event v WHERE v.tenant_id = r.tenant_id AND v.aggregate_type = 'replacement-leave-request'
                      AND v.aggregate_id = r.id AND v.event_type = 'replacement-leave-request.times-from-attendance') AS from_attendance,
           EXISTS (SELECT 1 FROM attendance_overtime_source s WHERE s.tenant_id = r.tenant_id AND s.employment_id = r.employment_id
                      AND s.attendance_date = d.worked_date AND s.current_calculation_id IS NOT NULL) AS overtime_rules
      FROM replacement_leave_request r
      JOIN replacement_leave_request_date d ON d.request_id = r.id AND d.tenant_id = r.tenant_id
      JOIN employment e ON e.id = r.employment_id AND e.tenant_id = r.tenant_id
     WHERE r.tenant_id = ${p.tenantId}::uuid
       AND r.submitted_on > ${p.today}::date - ${days}::int AND r.submitted_on <= ${p.today}::date
       ${p.companyId ? sql`AND e.company_id = ${p.companyId}::uuid` : sql``}
     ORDER BY e.company_id, r.submitted_on, r.id, d.worked_date`));

  const typedLines = lines.filter((l) => !l.from_attendance);
  const rows: AttendanceTimesComparison[] = [];
  for (let i = 0; i < typedLines.length; i += LINES_PER_READ) {
    const chunk = typedLines.slice(i, i + LINES_PER_READ);
    rows.push(...await read(async (tx) => {
      const tiersOf = new Map<string, Awaited<ReturnType<typeof extendedHoursPolicyForCompanyTx>>>();
      const out: AttendanceTimesComparison[] = [];
      for (const l of chunk) {
        if (!tiersOf.has(l.company_id)) tiersOf.set(l.company_id, await extendedHoursPolicyForCompanyTx(tx, l.company_id));
        const day = await extendedHoursDayForTx(tx, l.employment_id, l.worked_date);
        const extended = l.source_type === 'extended_hours';
        const claim = attendanceClaimWindow(day);
        const ready = claim.state === 'ready' ? claim : null;
        let after = 0;
        let refused: AttendanceTimesComparison['refused'] = null;
        // The order the request refuses in: the day's kind, then the clocks, then the hours.
        if (extended !== (day.kind === 'workday')) refused = 'dayKindChanged';
        else if (claim.state !== 'ready') refused = claim.state;
        else {
          after = l.unit === 'hour'
            ? round2(eligibleExtendedMinutes({ ...claim, shiftEnd: null, actualClockOut: null }) / STANDARD_DAY_MINUTES)
            : leaveCreditWindowCredit({
                workedDate: l.worked_date, dayType: day.kind, claimStart: claim.claimStart, claimEnd: claim.claimEnd,
                shiftEnd: day.shiftEnd, actualClockOut: day.actualClockOut, tiers: tiersOf.get(l.company_id)!,
              }).days;
          if (after <= 0) refused = 'belowThreshold';
        }
        const typed = l.from_time && l.to_time ? { start: hhmm(l.from_time), end: hhmm(l.to_time) } : null;
        const attendance = ready ? { start: ready.claimStart, end: ready.claimEnd } : null;
        out.push({
          requestId: l.request_id, companyId: l.company_id, employeeCode: l.employee_code, status: l.status, submittedOn: l.submitted_on, workedDate: l.worked_date,
          typed, attendance, refused, after,
          before: l.days != null ? Number(l.days) : round2((Number(l.hours ?? 0) * 60) / STANDARD_DAY_MINUTES),
          timesDiffer: typed?.start !== attendance?.start || typed?.end !== attendance?.end,
          overtimeRules: l.overtime_rules,
        });
      }
      return out;
    }));
  }

  const companies = new Map<string, AttendanceTimesReport['companies'][number]>();
  for (const r of rows) {
    const c = companies.get(r.companyId) ?? { companyId: r.companyId, dates: 0, timesDiffer: 0, less: 0, more: 0, refused: 0, before: 0, after: 0 };
    c.dates++;
    if (r.timesDiffer) c.timesDiffer++;
    if (r.refused) c.refused++;
    else if (r.after < r.before) c.less++;
    else if (r.after > r.before) c.more++;
    c.before = round2(c.before + r.before);
    c.after = round2(c.after + r.after);
    companies.set(r.companyId, c);
  }
  const [{ first_day: from }] = await read(async (tx) => tx.execute<{ first_day: string }>(sql`SELECT (${p.today}::date - ${days}::int + 1)::text AS first_day`));
  return {
    tenantId: p.tenantId, from, to: p.today,
    alreadyFromAttendance: new Set(lines.filter((l) => l.from_attendance).map((l) => l.request_id)).size,
    companies: [...companies.values()], rows,
  };
}

const REFUSED: Record<NonNullable<AttendanceTimesComparison['refused']>, string> = {
  noClocking: 'refused: no clock-in or clock-out',
  noShiftEnd: 'refused: no shift end',
  dayKindChanged: 'refused: the day is no longer the kind claimed',
  belowThreshold: 'refused: not enough hours',
};

export function formatAttendanceTimesReport(r: AttendanceTimesReport): string[] {
  const out = [
    `READ ONLY. Nothing was written. Requests submitted ${formatDmy(r.from)} to ${formatDmy(r.to)} with typed times.`,
    `Requests already timed by attendance, not compared: ${r.alreadyFromAttendance}`,
  ];
  if (r.rows.length === 0) return [...out, 'No request with typed times was submitted in this window.'];
  for (const c of r.companies) {
    out.push('', `company ${c.companyId}: ${c.dates} date(s) · times differ ${c.timesDiffer} · less credit ${c.less} · more credit ${c.more} · refused ${c.refused} · credit ${c.before.toFixed(2)} → ${c.after.toFixed(2)} day(s)`);
    for (const v of r.rows.filter((x) => x.companyId === c.companyId)) {
      const window = (w: { start: string; end: string } | null) => (w ? `${w.start}-${w.end}` : 'none');
      out.push(`  ${formatDmy(v.workedDate)} · employee ${v.employeeCode ?? '(no code)'} · ${v.status} · typed ${window(v.typed)} = ${v.before.toFixed(2)}`
        + ` · attendance ${window(v.attendance)} = ${v.after.toFixed(2)}${v.refused ? ` (${REFUSED[v.refused]})` : ''}`
        + `${v.overtimeRules ? ' · overtime rules: at most this' : ''} · request ${v.requestId}`);
    }
  }
  return out;
}

function arg(name: string) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }

if (process.argv[1]?.endsWith('report-replacement-credit-attendance-times-29246f3d.ts')) {
  const url = process.env.MIGRATION_DATABASE_URL, tenantId = arg('--tenant'), actorUserId = arg('--actor-user'), companyId = arg('--company'), days = arg('--days');
  if (!url || !tenantId || !actorUserId) {
    console.error('Usage: MIGRATION_DATABASE_URL=… report-replacement-credit-attendance-times-29246f3d.ts --tenant <uuid> --actor-user <hr-admin user uuid> [--company <uuid>] [--days 90] [--json]');
    process.exit(1);
  }
  const storage = createDb(url, { max: 1 });
  reportReplacementCreditAttendanceTimes(storage, { tenantId, actorUserId, companyId, days: days ? Number(days) : undefined, today: todayInKualaLumpur() })
    .then((r) => { console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 1) : formatAttendanceTimesReport(r).join('\n')); })
    .then(() => storage.client.end(), async (e) => { console.error(e); await storage.client.end(); process.exit(1); });
}
