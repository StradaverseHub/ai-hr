/**
 * Board cd72cebb — Auto Pre-Planned Overtime: the shift's setting and who the background job runs as
 * (docs/adr/2026-12-22-auto-preplanned-overtime.md, migration 10430).
 *
 * THE SETTING is per shift and append-only (shift_auto_overtime): every save adds a revision with the date it applies from,
 * and the setting on a date is the highest revision that has started by then (lib/auto-preplanned-overtime.ts). A shift is
 * shared by every company of the customer, so only a group-wide HR administrator may save it; any administrator who can
 * open the shift may read it.
 *
 * THE JOB (core/attendance-auto-overtime-worker.ts) is a human-captured bulk job: it runs under the freshly resolved access
 * of the administrator who saved a setting, never as an anonymous system user. A save that switches the setting on queues
 * one at once; the nightly sweep queues one per customer. Nothing here files or withdraws a plan.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type Grant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { AUTO_PREPLANNED_HORIZON_DAYS, autoOvertimeOn, type AutoOvertimeRevision } from '../lib/auto-preplanned-overtime';
import { plannedOvertimeMinutes } from '../lib/overtime-duration';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso, isIsoDate } from '../lib/roster-month';
import type { BulkJobProgress } from '../lib/bulk-job';
import { BULK_JOB_BEING_INSTALLED, BulkJobError, bulkJobProgress, enqueueBulkJobTx, listBulkJobsTx } from './bulk-job';
import { isModuleEnabled } from './entitlements';
import { withAttendanceTenant } from './module-gate';

export const AUTO_PREPLANNED_JOB = 'auto_preplanned_overtime';
export type AutoPreplannedJobInput = { trigger: 'setting' | 'nightly'; shiftId?: string };

export type AutoOvertimeRefusal = 'notAllowed' | 'shiftNotFound' | 'times' | 'equalTimes' | 'date' | 'pastDate' | 'tooFar';
/** A refusal the screen translates (admin.autoOvertime.refused.<code>). */
export class AutoOvertimeSettingRefused extends Error {
  constructor(readonly code: AutoOvertimeRefusal) {
    super(`auto-overtime-refused:${code}`);
    this.name = 'AutoOvertimeSettingRefused';
  }
}

export type ShiftAutoOvertimeRow = AutoOvertimeRevision & { shiftId: string };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The window a run covers: today and the next 14 days, Kuala Lumpur calendar. */
export const autoPreplannedWindow = (now = new Date()) => {
  const from = todayInKualaLumpur(now);
  return { from, to: addDaysIso(from, AUTO_PREPLANNED_HORIZON_DAYS) };
};

/** Every revision that can still decide a date from `from` onwards: one that a later save replaced from its own start, or
 *  replaced before `from`, is left in the table. One statement whatever the number of shifts. */
export async function liveAutoOvertimeRevisionsTx(tx: Tx, ctx: SessionContext, from: string, shiftId?: string): Promise<ShiftAutoOvertimeRow[]> {
  const rows = await tx.execute<{ shift_id: string; revision: number; effective_from: string; enabled: boolean; start_time: string | null; end_time: string | null }>(sql`
    select s.shift_id, s.revision, s.effective_from::text as effective_from, s.enabled,
      to_char(s.start_time,'HH24:MI') as start_time, to_char(s.end_time,'HH24:MI') as end_time
    from public.shift_auto_overtime s
    where s.tenant_id=${ctx.tenantId}::uuid ${shiftId ? sql`and s.shift_id=${shiftId}::uuid` : sql``}
      and not exists (select 1 from public.shift_auto_overtime n where n.tenant_id=s.tenant_id and n.shift_id=s.shift_id
        and n.revision>s.revision and n.effective_from<=greatest(s.effective_from,${from}::date))
    order by s.shift_id, s.revision`);
  return rows.map((row) => ({ shiftId: row.shift_id, revision: row.revision, effectiveFrom: row.effective_from, enabled: row.enabled,
    startTime: row.start_time, endTime: row.end_time }));
}
export const autoOvertimeByShift = (rows: readonly ShiftAutoOvertimeRow[]) => {
  const byShift = new Map<string, ShiftAutoOvertimeRow[]>();
  for (const row of rows) byShift.set(row.shiftId, [...(byShift.get(row.shiftId) ?? []), row]);
  return byShift;
};
/** The shifts whose setting is on for at least one date of the window. A revision that is on always decides at least its own
 *  start date once a later save has not replaced it, so only its start has to fall inside the window. */
export const shiftsPlannedIn = (rows: readonly ShiftAutoOvertimeRow[], window: { from: string; to: string }): string[] =>
  [...autoOvertimeByShift(rows)].filter(([, revisions]) =>
    autoOvertimeOn(revisions, window.from)?.enabled || revisions.some((r) => r.enabled && r.effectiveFrom > window.from && r.effectiveFrom <= window.to))
    .map(([shiftId]) => shiftId);

/** Schedule Groups that use this shift and pay by the Approved Overtime method now or from a later date: there, an approved
 *  plan pays its full planned time even when less was worked, which HR must know before switching the setting on. */
async function approvedOvertimeGroupsTx(tx: Tx, ctx: SessionContext, shiftId: string, today: string): Promise<string[]> {
  const rows = await tx.execute<{ name: string }>(sql`
    select distinct r.name from public.attendance_rule r
    join public.attendance_group_policy_revision v on v.tenant_id=r.tenant_id and v.rule_id=r.id
    where r.tenant_id=${ctx.tenantId}::uuid
      and (exists (select 1 from public.attendance_rule_shift l where l.rule_id=r.id and l.shift_id=${shiftId}::uuid)
        or r.id=(select s.rule_id from public.shift s where s.id=${shiftId}::uuid))
      and v.policy->'overtime'->>'enabled'='true' and v.policy->'overtime'->>'approval'='auto' and v.policy->'overtime'->>'autoMethod'='preApproved'
      and not exists (select 1 from public.attendance_group_policy_revision n where n.tenant_id=v.tenant_id and n.company_id=v.company_id
        and n.rule_id=v.rule_id and n.effective_from>v.effective_from and n.effective_from<=${today}::date)
    order by r.name limit 20`);
  return rows.map((row) => row.name);
}

/**
 * The administrator a nightly run acts as: the one who made the most recent save of a setting that is on, and whose CURRENT
 * access still makes them a group-wide HR administrator (an ended login, a removed role or a narrowed scope is passed over).
 * Null when nobody qualifies: nothing is planned until a group-wide administrator saves a setting again.
 */
export async function autoPreplannedSponsorTx(tx: Tx, base: Pick<SessionContext, 'tenantId' | 'entitlements'>): Promise<SessionContext | null> {
  const rows = await tx.execute<{ user_id: string; person_id: string | null; grants: Grant[] | null }>(sql`
    with latest as (select distinct on (shift_id) shift_id, enabled, saved_by_user_id, created_at from public.shift_auto_overtime
        where tenant_id=${base.tenantId}::uuid order by shift_id, revision desc),
      savers as (select saved_by_user_id as user_id, bool_or(enabled) as enabled, max(created_at) as saved_at from latest group by 1)
    select s.user_id, p.person_id, p.grants from savers s cross join lateral app.principal(s.user_id) p
    where p.tenant_id=${base.tenantId}::uuid and not app.login_blocked(s.user_id)
    order by s.enabled desc, s.saved_at desc limit 50`);
  for (const row of rows) {
    const grants = (row.grants ?? []).map((grant) => ({ role: grant.role, companyId: grant.companyId ?? null }));
    const sponsor: SessionContext = { tenantId: base.tenantId, userId: row.user_id, personId: row.person_id ?? null, grants,
      roles: [...new Set(grants.map((grant) => grant.role))], entitlements: base.entitlements };
    if (isGroupAdmin(sponsor)) return sponsor;
  }
  return null;
}

export type ShiftAutoOvertimeView = {
  /** The last saved setting; null when the shift never had one. */
  latest: AutoOvertimeRevision | null;
  /** What applies today, when the last saved setting starts on a later date. */
  inForce: AutoOvertimeRevision | null;
  maySave: boolean;
  approvedOvertimeGroups: string[];
  /** On, but no administrator who saved a setting still holds group-wide HR access, so no new plans are made. */
  stopped: boolean;
  /** The reader's own latest run, for the counts and the refusals. */
  lastRun: BulkJobProgress | null;
};

/** What section 5 of the shift page shows. Null when Attendance is off for the customer. */
export async function shiftAutoOvertimeView(ctx: SessionContext, shiftId: string): Promise<ShiftAutoOvertimeView | null> {
  if (!isAdmin(ctx) || !UUID.test(shiftId) || !isModuleEnabled(ctx, 'attendance')) return null;
  const today = todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    const revisions = await liveAutoOvertimeRevisionsTx(tx, ctx, today, shiftId);
    const latest = revisions.at(-1) ?? null, inForce = autoOvertimeOn(revisions, today);
    const on = revisions.some((row) => row.enabled);
    const [lastRun] = on && ctx.userId ? await listBulkJobsTx(tx, ctx, AUTO_PREPLANNED_JOB, 1) : [];
    return {
      latest, inForce: latest && latest.effectiveFrom > today ? inForce : null,
      maySave: isGroupAdmin(withEffectiveGrants(ctx)),
      approvedOvertimeGroups: await approvedOvertimeGroupsTx(tx, ctx, shiftId, today),
      stopped: on && (await autoPreplannedSponsorTx(tx, ctx)) === null,
      lastRun: lastRun ? bulkJobProgress(lastRun) : null,
    };
  });
}

export type SaveShiftAutoOvertimeInput = { shiftId: string; enabled: boolean; startTime: string | null; endTime: string | null; effectiveFrom: string };

/**
 * Saves the shift's setting from a date (today or later: plans already made for earlier dates are history). Switching it on
 * queues the job in the same transaction; switching it off changes no plan that exists (D5). When the background worker is
 * older than this feature the save is still kept and the nightly run picks it up (`queued: false`).
 */
export async function saveShiftAutoOvertime(ctx: SessionContext, input: SaveShiftAutoOvertimeInput): Promise<{ queued: boolean }> {
  const p = structuredClone(input);
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) };
  if (!ctx.userId || !isGroupAdmin(withEffectiveGrants(ctx))) throw new AutoOvertimeSettingRefused('notAllowed');
  if (!UUID.test(p.shiftId)) throw new AutoOvertimeSettingRefused('shiftNotFound');
  const enabled = p.enabled === true, startTime = enabled ? p.startTime : null, endTime = enabled ? p.endTime : null;
  if (enabled) {
    if (!startTime || !endTime || !CLOCK.test(startTime) || !CLOCK.test(endTime)) throw new AutoOvertimeSettingRefused('times');
    if (startTime === endTime || plannedOvertimeMinutes(startTime, endTime) === null) throw new AutoOvertimeSettingRefused('equalTimes');
  }
  if (!isIsoDate(p.effectiveFrom) || Number.isNaN(Date.parse(`${p.effectiveFrom}T00:00:00Z`)) || addDaysIso(p.effectiveFrom, 0) !== p.effectiveFrom) throw new AutoOvertimeSettingRefused('date');
  const today = todayInKualaLumpur();
  if (p.effectiveFrom < today) throw new AutoOvertimeSettingRefused('pastDate');
  if (p.effectiveFrom > addDaysIso(today, 366)) throw new AutoOvertimeSettingRefused('tooFar');
  return withAttendanceTenant(ctx, async (tx) => {
    // The shift's row lock orders two saves of one shift; the revision index would refuse the second otherwise.
    const [target] = await tx.execute<{ id: string }>(sql`select id from public.shift where id=${p.shiftId}::uuid and tenant_id=${ctx.tenantId}::uuid for update`);
    if (!target) throw new AutoOvertimeSettingRefused('shiftNotFound');
    const [before] = await tx.execute<{ revision: number; effective_from: string; enabled: boolean; start_time: string | null; end_time: string | null }>(sql`
      select revision, effective_from::text as effective_from, enabled, to_char(start_time,'HH24:MI') as start_time, to_char(end_time,'HH24:MI') as end_time
      from public.shift_auto_overtime where tenant_id=${ctx.tenantId}::uuid and shift_id=${p.shiftId}::uuid order by revision desc limit 1`);
    const revision = (before?.revision ?? 0) + 1;
    await tx.execute(sql`insert into public.shift_auto_overtime(tenant_id,shift_id,revision,effective_from,enabled,start_time,end_time,saved_by_user_id)
      values (${ctx.tenantId}::uuid,${p.shiftId}::uuid,${revision},${p.effectiveFrom}::date,${enabled},${startTime}::time,${endTime}::time,${ctx.userId}::uuid)`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'shift', aggregateId: p.shiftId, eventType: 'shift.auto-overtime.saved', actor: actorOf(ctx),
      payload: {
        before: before ? { effectiveFrom: before.effective_from, enabled: before.enabled, startTime: before.start_time, endTime: before.end_time } : null,
        after: { effectiveFrom: p.effectiveFrom, enabled, startTime, endTime }, revision,
      },
    });
    if (!enabled) return { queued: false };
    try {
      await tx.transaction((savepoint) => enqueueBulkJobTx(savepoint, ctx, {
        kind: AUTO_PREPLANNED_JOB, input: { trigger: 'setting', shiftId: p.shiftId } satisfies AutoPreplannedJobInput }));
      return { queued: true };
    } catch (error) {
      if (error instanceof BulkJobError && error.message === BULK_JOB_BEING_INSTALLED) return { queued: false };
      throw error;
    }
  });
}

export type NightlyAutoPreplannedStart = 'off' | 'no_sponsor' | 'queued' | 'already_queued';
/**
 * The nightly start (scripts/review-sweep.ts), one job per customer: queued when a setting is on for a date of the window or
 * an auto plan is still waiting for a decision (its day may since have changed). `agent` is the sweep's own context; the job
 * is admitted as the sponsoring administrator. A run missed for days needs no catch-up: every run covers the whole window.
 */
export async function startNightlyAutoPreplannedOvertime(agent: SessionContext): Promise<NightlyAutoPreplannedStart> {
  const window = autoPreplannedWindow();
  const start = await withTenant(agent, async (tx) => {
    const planned = shiftsPlannedIn(await liveAutoOvertimeRevisionsTx(tx, agent, window.from), window).length > 0;
    if (!planned) {
      const [waiting] = await tx.execute<{ any: boolean }>(sql`select exists(select 1 from public.attendance_correction
        where tenant_id=${agent.tenantId}::uuid and auto_preplanned_shift_id is not null and status='pending' and attendance_date>=${window.from}::date) as any`);
      if (!waiting?.any) return { needed: false as const };
    }
    return { needed: true as const, sponsor: await autoPreplannedSponsorTx(tx, agent) };
  });
  if (!start.needed) return 'off';
  const sponsor = start.sponsor;
  if (!sponsor) return 'no_sponsor';
  return withTenant(sponsor, async (tx) => {
    // A worker that has been down for days must not find one waiting run per night: they would all do the same work.
    const [open] = await tx.execute<{ any: boolean }>(sql`select exists(select 1 from public.bulk_job where kind=${AUTO_PREPLANNED_JOB}
      and state='queued' and input->>'trigger'='nightly') as any`);
    if (open?.any) return 'already_queued';
    await enqueueBulkJobTx(tx, sponsor, { kind: AUTO_PREPLANNED_JOB, input: { trigger: 'nightly' } satisfies AutoPreplannedJobInput });
    return 'queued';
  });
}
