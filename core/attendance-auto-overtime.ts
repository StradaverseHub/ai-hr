/**
 * Board cd72cebb — Auto Pre-Planned Overtime: the shift's setting and who the background job runs as
 * (docs/adr/2026-12-22-auto-preplanned-overtime.md, migration 10460).
 *
 * THE SETTING is per shift and append-only (shift_auto_overtime): every save adds a revision with the date it applies from,
 * and the setting on a date is the highest revision that has started by then (lib/auto-preplanned-overtime.ts). A shift is
 * shared by every company of the customer, so only a group-wide HR administrator may save it; any administrator who can
 * open the shift may read it.
 *
 * THE JOB (core/attendance-auto-overtime-worker.ts) is a human-captured bulk job: it runs under the freshly resolved access
 * of the administrator who saved a setting, never as an anonymous system user. A save that switches the setting on queues
 * one at once; so does a save of a Schedule Group's Overtime Setting, because a plan is bound to the setting it was filed
 * under; and the nightly sweep queues one per customer. Nothing here files or withdraws a plan.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type Grant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';
import { AUTO_PREPLANNED_HORIZON_DAYS, autoOvertimeOn, isAutoPreplannedRunResult, type AutoOvertimeRevision, type AutoPreplannedRunResult, type AutoPreplannedTrigger } from '../lib/auto-preplanned-overtime';
import { plannedOvertimeMinutes } from '../lib/overtime-duration';
import { pgSqlState } from '../lib/db-error';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso, isIsoDate } from '../lib/roster-month';
import { bulkJobActive } from '../lib/bulk-job';
import { BULK_JOB_BEING_INSTALLED, BulkJobError, enqueueBulkJobTx, listBulkJobsTx } from './bulk-job';
import { isModuleEnabled } from './entitlements';
import { withAttendanceTenant } from './module-gate';

export const AUTO_PREPLANNED_JOB = 'auto_preplanned_overtime';
export type AutoPreplannedJobInput = { trigger: AutoPreplannedTrigger; shiftId?: string };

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

/** An auto plan `c` a run may still have to act on: waiting, approved, or withdrawn by a person (one that was approved and out of
 *  date is filed again). A superset: how it was withdrawn is read from its event. */
export const autoPlanInPlaySql = sql`(c.status in ('pending','approved') or (c.status='cancelled' and coalesce(c.cancellation_reason,'') not like 'auto-preplanned:%'))`;
/** How far back an approved plan that is out of date is still listed for HR. Its payroll month closes long before that; a month
 *  nobody closes in a year is not waiting for this overtime. */
const OUTDATED_PLAN_DAYS = 366;
export const outdatedPlansSince = (today: string) => addDaysIso(today, -OUTDATED_PLAN_DAYS);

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

export const uuids = (ids: readonly string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;
/** CTEs `rotating` and `on_shifts(id)`: every employment whose schedule could put it on one of these shifts in the window (its
 *  default shift, a dated shift arrangement, the roster, a day adjustment, or a rotation of its Schedule Group; a rotation
 *  counts for employees without a group of their own too, because their shift names the group). A superset. */
export const employeesOnShiftsSql = (ctx: SessionContext, shiftIds: readonly string[], window: { from: string; to: string }) => sql`
    rotating as (select distinct r.rule_id from public.attendance_rotation r where r.tenant_id=${ctx.tenantId}::uuid and r.allowed_shift_ids && ${uuids(shiftIds)}),
    on_shifts(id) as (
      select e.id from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and (e.default_shift_id=any(${uuids(shiftIds)})
        or e.attendance_rule_id in (select rule_id from rotating) or (e.attendance_rule_id is null and exists(select 1 from rotating)))
      union select a.employment_id from public.employment_shift_arrangement a where a.tenant_id=${ctx.tenantId}::uuid and a.superseded_at is null
        and a.shift_id=any(${uuids(shiftIds)}) and a.valid_from<=${window.to}::date and (a.valid_to is null or a.valid_to>=${window.from}::date)
      union select r.employment_id from public.roster_assignment r where r.tenant_id=${ctx.tenantId}::uuid and r.shift_id=any(${uuids(shiftIds)})
        and r.shift_date between ${window.from}::date and ${window.to}::date
      union select d.employment_id from public.attendance_day_adjustment d where d.tenant_id=${ctx.tenantId}::uuid and d.shift_id=any(${uuids(shiftIds)})
        and d.attendance_date between ${window.from}::date and ${window.to}::date
    )`;

/**
 * Where an approved plan on this shift can pay its full planned time even when less was worked, which HR must know before
 * switching the setting on:
 *  - `groups`: Schedule Groups on the Approved Overtime method now or from a later date, for a group that uses the shift and for
 *    the group of anyone who can be put on it in the window (rostered here from another group, say);
 *  - `companies`: employers whose approved overtime counts as "requested" or "greater of". That older company policy decides
 *    for people in no group with a dated setting today, and for a group whose setting leaves overtime to Manual approval.
 * One statement whatever the number of people.
 */
async function fullPlanPaidTx(tx: Tx, ctx: SessionContext, shiftId: string, window: { from: string; to: string }): Promise<{ groups: string[]; companies: string[] }> {
  const [row] = await tx.execute<{ groups: string[] | null; companies: string[] | null }>(sql`
    with ${employeesOnShiftsSql(ctx, [shiftId], window)},
    people as (select distinct e.company_id, coalesce(e.attendance_rule_id,(select s.rule_id from public.shift s where s.id=${shiftId}::uuid),
          (select standard.id from public.attendance_rule standard where standard.tenant_id=${ctx.tenantId}::uuid and standard.is_default)) as rule_id
      from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id in (select id from on_shifts)
        and e.hired_on<=${window.to}::date and (e.terminated_on is null or e.terminated_on>=${window.from}::date)),
    live as (select v.company_id, v.rule_id, v.effective_from<=${window.from}::date as in_force, v.policy->'overtime' as overtime
      from public.attendance_group_policy_revision v where v.tenant_id=${ctx.tenantId}::uuid
        and not exists (select 1 from public.attendance_group_policy_revision n where n.tenant_id=v.tenant_id and n.company_id=v.company_id
          and n.rule_id=v.rule_id and n.effective_from>v.effective_from and n.effective_from<=${window.from}::date))
    select (select array_agg(g.name order by g.name) from (select distinct r.name from public.attendance_rule r join live v on v.rule_id=r.id
        where r.tenant_id=${ctx.tenantId}::uuid and v.overtime->>'enabled'='true' and v.overtime->>'approval'='auto' and v.overtime->>'autoMethod'='preApproved'
          and (r.id=(select s.rule_id from public.shift s where s.id=${shiftId}::uuid)
            or exists (select 1 from public.attendance_rule_shift l where l.rule_id=r.id and l.shift_id=${shiftId}::uuid)
            or exists (select 1 from people p where p.rule_id=v.rule_id and p.company_id=v.company_id)) order by r.name limit 20) g) as groups,
      (select array_agg(c.name order by c.name) from (select distinct co.legal_name as name from people p
        join public.attendance_policy ap on ap.tenant_id=${ctx.tenantId}::uuid and ap.company_id=p.company_id and ap.ot_approval_calculation in ('requested','greater_of')
        join public.company co on co.id=p.company_id
        left join live v on v.company_id=p.company_id and v.rule_id=p.rule_id and v.in_force
        where v.company_id is null or (v.overtime->>'enabled'='true' and v.overtime->>'approval'='manual') order by 1 limit 20) c) as companies`);
  return { groups: row?.groups ?? [], companies: row?.companies ?? [] };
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
  /** Schedule Groups and employers for which an approved plan can pay its full planned time (fullPlanPaidTx). */
  approvedOvertimeGroups: string[];
  fullPlanCompanies: string[];
  /** On, but no administrator who saved a setting still holds group-wide HR access, so no new plans are made. */
  stopped: boolean;
  /** The reader's own run is queued or running. */
  running: boolean;
  /** The last finished run that covered this shift, whoever started it; null for a reader who may not save the setting. */
  lastRun: AutoPreplannedLastRun | null;
};
/** `result` is null when the run did not finish. `shiftOnly`: a save of this shift started it, so it covered no other shift. */
export type AutoPreplannedLastRun = { finishedAt: string; shiftOnly: boolean; result: AutoPreplannedRunResult | null };

/** Row security shows the runs to group-wide administrators only, who are the ones who may save the setting. */
async function lastRunTx(tx: Tx, ctx: SessionContext, shiftId: string): Promise<AutoPreplannedLastRun | null> {
  const [row] = await tx.execute<{ finished_at: Date | string; shift_only: boolean; result: unknown }>(sql`select finished_at, shift_id is not null as shift_only, result
    from public.shift_auto_overtime_run where tenant_id=${ctx.tenantId}::uuid and (shift_id is null or shift_id=${shiftId}::uuid) order by finished_at desc limit 1`);
  return row ? { finishedAt: new Date(row.finished_at).toISOString(), shiftOnly: row.shift_only, result: isAutoPreplannedRunResult(row.result) ? row.result : null } : null;
}

/** What section 5 of the shift page shows. Null when Attendance is off for the customer. */
export async function shiftAutoOvertimeView(ctx: SessionContext, shiftId: string): Promise<ShiftAutoOvertimeView | null> {
  if (!isAdmin(ctx) || !UUID.test(shiftId) || !isModuleEnabled(ctx, 'attendance')) return null;
  const today = todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    const revisions = await liveAutoOvertimeRevisionsTx(tx, ctx, today, shiftId);
    const latest = revisions.at(-1) ?? null, inForce = autoOvertimeOn(revisions, today);
    const on = revisions.some((row) => row.enabled);
    const [own] = on && ctx.userId ? await listBulkJobsTx(tx, ctx, AUTO_PREPLANNED_JOB, 1) : [];
    const { groups, companies } = await fullPlanPaidTx(tx, ctx, shiftId, autoPreplannedWindow());
    return {
      latest, inForce: latest && latest.effectiveFrom > today ? inForce : null,
      maySave: isGroupAdmin(withEffectiveGrants(ctx)),
      approvedOvertimeGroups: groups, fullPlanCompanies: companies,
      stopped: on && (await autoPreplannedSponsorTx(tx, ctx)) === null,
      running: own ? bulkJobActive(own.state) : false,
      lastRun: latest ? await lastRunTx(tx, ctx, shiftId) : null,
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

export type AutoPreplannedStart = 'off' | 'no_sponsor' | 'queued' | 'already_queued';
/**
 * Queues one run over every shift, when a setting is on for a date of the window, an auto plan in it may still need work (its day,
 * employer or Overtime Setting may since have changed), or an approved one of a date that has passed may still have to be listed
 * for HR. `base` only opens the read; the job is admitted as
 * the sponsoring administrator, never as the caller. A run missed for days needs no catch-up: every run covers the whole window.
 */
async function startFullRun(base: SessionContext, trigger: 'nightly' | 'rules'): Promise<AutoPreplannedStart> {
  const window = autoPreplannedWindow();
  const start = await withTenant(base, async (tx) => {
    const planned = shiftsPlannedIn(await liveAutoOvertimeRevisionsTx(tx, base, window.from), window).length > 0;
    if (!planned) {
      const [live] = await tx.execute<{ any: boolean }>(sql`select exists(select 1 from public.attendance_correction c
        where c.tenant_id=${base.tenantId}::uuid and c.auto_preplanned_shift_id is not null and ((${autoPlanInPlaySql} and c.attendance_date>=${window.from}::date)
          or (c.status='approved' and c.applied_at is null and c.attendance_date>=${outdatedPlansSince(window.from)}::date))) as any`);
      if (!live?.any) return { needed: false as const };
    }
    return { needed: true as const, sponsor: await autoPreplannedSponsorTx(tx, base) };
  });
  if (!start.needed) return 'off';
  const sponsor = start.sponsor;
  if (!sponsor) return 'no_sponsor';
  return withTenant(sponsor, async (tx) => {
    // A worker that has been down for days must not find one waiting run per night: they would all do the same work. A run
    // that has not started yet reads the settings as they are when it does, so it answers a change made now as well.
    const [open] = await tx.execute<{ any: boolean }>(sql`select exists(select 1 from public.bulk_job where kind=${AUTO_PREPLANNED_JOB}
      and state='queued' and input->>'shiftId' is null) as any`);
    if (open?.any) return 'already_queued';
    await enqueueBulkJobTx(tx, sponsor, { kind: AUTO_PREPLANNED_JOB, input: { trigger } satisfies AutoPreplannedJobInput });
    return 'queued';
  });
}
/** The nightly start (scripts/review-sweep.ts), one job per customer. `agent` is the sweep's own context. */
export const startNightlyAutoPreplannedOvertime = (agent: SessionContext) => startFullRun(agent, 'nightly');
/**
 * After a Schedule Group's Overtime Setting was saved, a company's overtime rules were switched over, or HR withdrew an approved
 * plan that was out of date (the transaction has committed): the waiting plans that are bound to the setting before it, and the
 * date of the withdrawn plan, are filed again without waiting for the night. The administrator who did it may look after a few companies only, so the run is the sponsor's. Never throws: the change is saved
 * whatever happens here, and the nightly run does the same work.
 */
export async function startAutoPreplannedAfterRuleChange(ctx: SessionContext): Promise<AutoPreplannedStart | 'failed'> {
  try {
    return isModuleEnabled(ctx, 'attendance') ? await startFullRun(ctx, 'rules') : 'off';
  } catch (error) {
    if (!(error instanceof BulkJobError)) console.error('[auto pre-planned overtime] the run after an overtime rules change was not queued; the nightly run covers it', pgSqlState(error) ?? (error as Error).name);
    return 'failed';
  }
}
