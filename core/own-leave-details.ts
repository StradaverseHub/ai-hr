/**
 * 6c8fb705 — the reads behind Mine > Leave Details that its balance rows do not already carry: the leave year each type
 * runs on, the leave booked after the chosen date, and, for the one leave type whose View Details panel is open, the
 * applications and credits its figures are made of.
 *
 * WHOSE ROWS. The signed-in PERSON's. `employmentId` is the one the caller got from the session, and every statement
 * also requires that employment to be this person's: row security lets a manager or an HR administrator read other
 * people's rows, so it is not what makes these reads "my own".
 *
 * Read-only → no DomainEvent. No balance is calculated here: the figures come from the shared balance read, and these are
 * the records behind them.
 */
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { company, employment, leaveLedger, leaveRequest, leaveType, replacementLeaveRequest, toilAccrual } from '../db/schema';
import { anyUuid } from '../db/sql-arrays';
import { automaticAdjustmentSql, eventQuotaConfig, resolveLeaveYearCycle } from '../packs/leave/service';
import { isReplacementLeaveType } from './ess-view';
import { ownCreditGrantsTx } from './own-leave-screens';
import { creditRegisterFigures, type CreditRegisterStatus } from '../lib/leave-credit-register';
import type { CreditDayType } from '../lib/leave-credit-history';
import { byUsefulness, REPLACEMENT_ENTRY_KINDS, type EventLeave, type ReplacementEntryKind, type ReplacementTotals } from '../lib/leave-details';
import { HR_LOCAL_TZ } from '../lib/hr-date';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { daysOutsideBalanceSql } from './leave-recorded-days';

/** The employment is the signed-in person's. Repeated in every statement below. */
const ownEmployment = (ctx: SessionContext, employmentId: string): SQL =>
  sql`exists (select 1 from ${employment} mine where mine.id = ${employmentId}::uuid and mine.person_id = ${ctx.personId ?? null}::uuid)`;

export type OwnLeaveTypeFacts = {
  /** The leave-year cycle the type runs on (its own, else the company's). */
  cycle: string | null | undefined;
  /** Leave given per event, or null. */
  event: EventLeave;
  replacement: boolean;
};

/** The leave year and kind of each listed type, for the company of the person's own employment. One statement. */
export async function ownLeaveTypeFactsTx(tx: Tx, ctx: SessionContext, employmentId: string, leaveTypeIds: readonly string[]): Promise<Map<string, OwnLeaveTypeFacts>> {
  const ids = [...new Set(leaveTypeIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({
      id: leaveType.id, code: leaveType.code, role: leaveType.role, yearCycleOverride: leaveType.yearCycleOverride,
      entitlementType: leaveType.entitlementType, eventDaysPerEvent: leaveType.eventDaysPerEvent, eventMaxEvents: leaveType.eventMaxEvents, eventMaxTotalDays: leaveType.eventMaxTotalDays,
      companyCycle: sql<string | null>`(select co.leave_cycle from ${employment} mine join ${company} co on co.id = mine.company_id
        where mine.id = ${employmentId}::uuid and mine.person_id = ${ctx.personId ?? null}::uuid)`,
    })
    .from(leaveType)
    .where(inArray(leaveType.id, ids));
  return new Map(rows.map((r) => {
    const cycle = resolveLeaveYearCycle(r.yearCycleOverride, r.companyCycle);
    // ea12f4c1 — a No Balance type is given no days, so none per event either.
    const quota = leaveTypeHasNoBalance(r) ? null : eventQuotaConfig(r);
    const event: EventLeave = quota && { perEvent: quota.daysPerEvent, maxEvents: quota.maxEvents, maxTotalDays: quota.maxTotalDays };
    return [r.id, { cycle, event, replacement: isReplacementLeaveType(r) }];
  }));
}

/** The approved days no balance paid for: the unpaid ones, or all of a paid No Balance application (d5444f97). */
const outsideBalance = daysOutsideBalanceSql(sql`r.id`, sql`r.days`, sql`r.unpaid_days`);

/** What each application took from a balance: the net of its deductions, a returned day included. */
const chargedByRequest = (employmentId: string): SQL => sql`
  select ${leaveLedger.sourceRequestId} as request_id, -sum(${leaveLedger.days}) as days
    from ${leaveLedger}
   where ${leaveLedger.employmentId} = ${employmentId}::uuid and ${leaveLedger.entryType} = 'debit' and ${leaveLedger.sourceRequestId} is not null
   group by 1`;

/**
 * Approved leave that starts after the chosen date, per leave type, in days: it is not in Taken or in Available yet.
 * `until` ends the look ahead at the leave year of an earlier date; null looks ahead without an end. One statement for
 * every type.
 */
export async function ownLeaveBookedAfterTx(
  tx: Tx, ctx: SessionContext, employmentId: string, asOf: string, asks: readonly { leaveTypeId: string; until: string | null }[],
): Promise<Map<string, number>> {
  if (asks.length === 0) return new Map();
  const rows = await tx.execute<{ leaveTypeId: string; days: string }>(sql`
    with charged as (${chargedByRequest(employmentId)})
    select r.leave_type_id as "leaveTypeId", sum(coalesce(charged.days, 0) + ${outsideBalance}) as days
      from jsonb_to_recordset(${JSON.stringify(asks)}::jsonb) as ask("leaveTypeId" uuid, until date)
      join ${leaveRequest} r on r.leave_type_id = ask."leaveTypeId"
      left join charged on charged.request_id = r.id
     where r.employment_id = ${employmentId}::uuid and ${ownEmployment(ctx, employmentId)}
       and r.status = 'approved' and r.start_date > ${asOf}::date and (ask.until is null or r.start_date <= ask.until)
     group by r.leave_type_id`);
  return new Map(rows.map((r) => [r.leaveTypeId, Number(r.days)] as const).filter(([, days]) => days !== 0));
}

export type OwnLeaveRecord = {
  id: string;
  appliedOn: string;
  startDate: string;
  endDate: string;
  /** Days counted in the figure this list belongs to. */
  days: number;
  /** Days of an application that never came off this balance (leave history brought in from another system), else 0. */
  notDeducted: number;
};
export type OwnLeaveRecordList = { rows: OwnLeaveRecord[]; count: number; days: number };
export type OwnLeaveRecords = Record<'pending' | 'taken' | 'booked', OwnLeaveRecordList> & {
  /** Unpaid days among the leave taken, of this type and of `sharedWith`: part of Taken, never taken off the balance. */
  unpaidDays: number;
  /** The same for days that were paid and asked no balance (d5444f97, lib/leave-recorded-days.ts). */
  withoutBalanceDays: number;
};

/**
 * The applications behind one leave type's Taken, Pending Approval and "booked after this date", newest first, at most
 * `limit` of each with the count and the sum of all of them. One statement whatever the number.
 */
export async function ownLeaveRecordsTx(
  tx: Tx, ctx: SessionContext, employmentId: string,
  p: { leaveTypeId: string; sharedWith: readonly string[]; asOf: string; bookedUntil: string | null; limit: number },
): Promise<OwnLeaveRecords> {
  const rows = await tx.execute<{
    kind: 'pending' | 'taken' | 'booked' | 'unpaid' | 'withoutBalance'; id: string | null; appliedOn: string | null; startDate: string | null; endDate: string | null;
    days: string | null; requested: string | null; count: string; total: string;
  }>(sql`
    with charged as (${chargedByRequest(employmentId)}),
    mine as (
      select r.id, r.leave_type_id, (r.created_at at time zone ${HR_LOCAL_TZ})::date as applied_on, r.created_at, r.start_date, r.end_date, r.days as requested,
             case when r.status = 'pending' then 'pending' when r.start_date <= ${p.asOf}::date then 'taken' else 'booked' end as kind,
             case when r.status = 'pending' then r.days else coalesce(charged.days, 0) + ${outsideBalance} end as days,
             case when r.status = 'approved' and r.start_date <= ${p.asOf}::date then coalesce(r.unpaid_days, 0) else 0 end as unpaid,
             case when r.status = 'approved' and r.start_date <= ${p.asOf}::date and r.unpaid_days = 0 then ${outsideBalance} else 0 end as without_balance
        from ${leaveRequest} r left join charged on charged.request_id = r.id
       where r.employment_id = ${employmentId}::uuid and ${ownEmployment(ctx, employmentId)}
         and ${anyUuid(sql`r.leave_type_id`, [p.leaveTypeId, ...p.sharedWith])}
         and ((r.status = 'pending' and r.start_date <= ${p.asOf}::date)
           or (r.status = 'approved' and (${p.bookedUntil}::date is null or r.start_date <= greatest(${p.asOf}::date, ${p.bookedUntil}::date))))
    ),
    listed as (
      select mine.*, row_number() over (partition by kind order by start_date desc, created_at desc, id) as n,
             count(*) over (partition by kind) as count, sum(days) over (partition by kind) as total
        from mine where leave_type_id = ${p.leaveTypeId}::uuid
    )
    select kind, id, applied_on::text as "appliedOn", start_date::text as "startDate", end_date::text as "endDate", days, requested, count, total, n
      from listed where n <= ${p.limit}
    union all
    select 'unpaid', null, null, null, null, null, null, 0, coalesce(sum(unpaid), 0), 0 from mine
    union all
    select 'withoutBalance', null, null, null, null, null, null, 0, coalesce(sum(without_balance), 0), 0 from mine
     order by kind, n`);
  const list = (kind: 'pending' | 'taken' | 'booked'): OwnLeaveRecordList => {
    const of = rows.filter((r) => r.kind === kind);
    return {
      count: Number(of[0]?.count ?? 0),
      days: Number(of[0]?.total ?? 0),
      rows: of.map((r) => {
        const days = Number(r.days), requested = Number(r.requested);
        return { id: r.id!, appliedOn: r.appliedOn!, startDate: r.startDate!, endDate: r.endDate!, days, notDeducted: kind !== 'pending' && days === 0 ? requested : 0 };
      }),
    };
  };
  const sum = (kind: 'unpaid' | 'withoutBalance') => Number(rows.find((r) => r.kind === kind)?.total ?? 0);
  return { pending: list('pending'), taken: list('taken'), booked: list('booked'), unpaidDays: sum('unpaid'), withoutBalanceDays: sum('withoutBalance') };
}

export type OwnCreditUse = {
  accrualId: string;
  workedDate: string;
  dayType: CreditDayType | null;
  approvedDays: number;
  used: number;
  left: number;
  creditedOn: string;
  expiresOn: string;
  status: CreditRegisterStatus;
};
export type OwnReplacementDetails = {
  totals: ReplacementTotals;
  /** HR's changes to the balance with no credit behind them, newest first. */
  adjustments: { effectiveOn: string; days: number; reason: string | null }[];
  /** The credits earned up to the date. Used, Left and Status are as they are TODAY. */
  credits: OwnCreditUse[];
  /** Days of credits whose expiry date has passed but that are still in the balance. */
  expiredNotRemoved: number;
  /** The person's credit requests waiting for approval: not part of any figure here. */
  waitingRequests: number;
};

/**
 * Replacement Leave, by what each part of the balance is: every entry up to the date belongs to exactly one kind, so
 * the kinds add up to the balance whatever happened to a credit. What a credit points to decides its kind, not the
 * wording of a reason.
 */
export async function ownReplacementDetailsTx(
  tx: Tx, ctx: SessionContext, employmentId: string, p: { leaveTypeId: string; asOf: string; today: string },
): Promise<OwnReplacementDetails> {
  const pointedToBy = (column: SQL, state?: 'lapsed' | 'converted_to_pay') => sql`exists (select 1 from ${toilAccrual} lot
    where lot.employment_id = ${employmentId}::uuid and ${column} = entry.id ${state ? sql`and lot.status = ${state}` : sql``})`;
  const entries = await tx.execute<{ kind: ReplacementEntryKind; days: string; items: { effectiveOn: string; days: number; reason: string | null }[] | null }>(sql`
    with entries as (
      select entry.id, entry.days, entry.effective_on, entry.reason,
             case when entry.entry_type = 'in_lieu_accrual' or ${pointedToBy(sql`lot.ledger_entry_id`)} then 'approved'
                  when entry.entry_type = 'debit' and entry.source_request_id is not null then 'used'
                  when ${pointedToBy(sql`lot.settled_ledger_entry_id`, 'lapsed')} then 'expired'
                  when ${pointedToBy(sql`lot.settled_ledger_entry_id`, 'converted_to_pay')} then 'paidOut'
                  when ${pointedToBy(sql`lot.reversal_ledger_entry_id`)} then 'reversed'
                  when entry.entry_type = 'adjustment' and not ${automaticAdjustmentSql(sql`entry.reason`)} and not starts_with(coalesce(entry.reason, ''), 'sys:') then 'adjustment'
                  else 'other' end as kind
        from ${leaveLedger} entry
       where entry.employment_id = ${employmentId}::uuid and ${ownEmployment(ctx, employmentId)}
         and entry.leave_type_id = ${p.leaveTypeId}::uuid and entry.effective_on <= ${p.asOf}::date
    )
    select kind, sum(days) as days,
           jsonb_agg(jsonb_build_object('effectiveOn', effective_on, 'days', days, 'reason', nullif(btrim(reason), '')) order by effective_on desc, id)
             filter (where kind = 'adjustment' and days <> 0) as items
      from entries group by kind`);
  const totals = Object.fromEntries(REPLACEMENT_ENTRY_KINDS.map((kind) => [kind, Number(entries.find((e) => e.kind === kind)?.days ?? 0)])) as ReplacementTotals;
  const grants = (await ownCreditGrantsTx(tx, ctx, { employmentId, withoutNames: true })).filter((g) => g.workedDate <= p.asOf);
  const uses = await tx
    .select({ id: toilAccrual.id, taken: toilAccrual.daysTaken, state: toilAccrual.status })
    .from(toilAccrual)
    .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
    .where(and(eq(toilAccrual.employmentId, employmentId), sql`${employment.personId} = ${ctx.personId ?? null}::uuid`));
  const useOf = new Map(uses.map((u) => [u.id, u]));
  let expiredNotRemoved = 0;
  const credits = grants.flatMap((g): OwnCreditUse[] => {
    const use = useOf.get(g.accrualId);
    if (!use) return [];
    const figures = creditRegisterFigures({ earned: g.approvedDays, taken: Number(use.taken), state: use.state, expiresOn: g.expiresOn, today: p.today });
    if (use.state === 'active' && g.expiresOn < p.asOf) expiredNotRemoved += figures.expired;
    return [{
      accrualId: g.accrualId, workedDate: g.workedDate, dayType: g.dayType, approvedDays: g.approvedDays, used: figures.used, left: figures.available,
      creditedOn: g.approvedOn, expiresOn: g.expiresOn, status: figures.status,
    }];
  }).sort(byUsefulness);
  const [waiting] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(replacementLeaveRequest)
    .innerJoin(employment, eq(employment.id, replacementLeaveRequest.employmentId))
    .where(and(sql`${employment.personId} = ${ctx.personId ?? null}::uuid`, eq(replacementLeaveRequest.status, 'pending')));
  return {
    totals,
    adjustments: entries.find((e) => e.kind === 'adjustment')?.items?.map((a) => ({ ...a, days: Number(a.days) })) ?? [],
    credits,
    expiredNotRemoved: Math.round(expiredNotRemoved * 100) / 100,
    waitingRequests: waiting?.n ?? 0,
  };
}
