/**
 * c507f512 — the small own-record reads behind the employee's two leave screens: Leave Request (/leave) and
 * Replacement Credit Request (/leave/credit). Everything larger still comes from its owner: the request lines from
 * core/leave-credit-history.ts, the applications from core/read.ts, the names from core/my-leave.ts.
 *
 * WHOSE ROWS. Always the signed-in PERSON's, narrowed here in SQL. Row security also lets a manager or an HR
 * administrator read other people's rows, so it is not what makes these reads "my own": the person or employment
 * predicate is. No caller can hand in somebody else.
 *
 * Read-only → no DomainEvent, and no leave rule or figure is decided here.
 */
import { and, desc, eq, exists, inArray, isNotNull, not, notExists, or, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { domainEvent, employment, leaveLedger, leaveRequest, leaveType, replacementLeaveRequest, toilAccrual } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { daysEnteredByHr } from '../db/toil-accrual-sql';
import { annualReplacementMarksTx, automaticAdjustmentSql, leaveResubmissionFactsTx, type LeaveResubmissionFacts } from '../packs/leave/service';
import { actorDisplayNamesTx } from './actor-display-names';
import { isReplacementLeaveType } from './ess-view';
import { countLeaveRequestsByStatusTx, listLeaveRequestsKeysetPageTx, listLeaveRequestsPageTx, myEmploymentIdsAll, pickName } from './read';
import { timeInKualaLumpur, todayInKualaLumpur } from '../lib/hr-date';
import type { AnnualReplacementMark } from '../lib/leave-annual-replacement';
import { DEFAULT_PAGE_SIZE } from '../lib/pagination';
import { LEAVE_HISTORY_TABS, type LeaveHistoryTab } from '../lib/my-leave-history';
import {
  CREDIT_DAY_TYPES,
  type CreditDayType,
  type CreditSource,
  type OwnCreditAdjustment,
  type OwnCreditGrant,
  type OwnCreditScreenFacts,
  type OwnCreditSubmission,
} from '../lib/leave-credit-history';

/** Which path minted a credit, as the screen names it. An unknown or unrecorded path is named as nothing. */
const SOURCE_OF_ACCRUAL: Record<string, CreditSource> = {
  hr_manual_grant: 'hr',
  roster: 'roster',
  auto_approval: 'attendance',
};

/**
 * 2af612d5 · 6c8fb705 — THE ONE READER OF A REPLACEMENT CREDIT'S FACTS: every credit the signed-in person holds or
 * held, however it was added, with who added it and, when HR took it back, when, why and who. Replacement Credit
 * Request reads all of the person's employments; Leave Details narrows to the one its figures are for.
 *
 * ⚠️ WHAT IS NOT SELECTED, ON PURPOSE: `days_taken`, the ledger, the usage events and any amount. Replacement Credit
 * Request shows what was approved, never how much of it was used or is left, so those figures never leave the database
 * for it. Leave Details, which does show them, reads them itself (core/own-leave-details.ts), and names nobody, so it asks
 * for no names (`withoutNames`).
 */
export async function ownCreditGrantsTx(tx: Tx, ctx: SessionContext, narrow: { employmentId?: string; withoutNames?: boolean } = {}): Promise<OwnCreditGrant[]> {
  const personId = ctx.personId;
  if (!personId) return [];
  const lots = await tx
    .select({
      id: toilAccrual.id,
      workedDate: toilAccrual.workedDate,
      workedDayKind: toilAccrual.workedDayKind,
      dayType: toilAccrual.dayType,
      source: toilAccrual.source,
      otMinutes: toilAccrual.otMinutes,
      enteredByHr: daysEnteredByHr,
      daysCredited: toilAccrual.daysCredited,
      approvedOn: toilAccrual.approvedOn,
      createdAt: toilAccrual.createdAt,
      expiresOn: toilAccrual.expiresOn,
      reversedAt: toilAccrual.reversedAt,
      reversalReason: toilAccrual.reversalReason,
      note: toilAccrual.note,
      remarks: toilAccrual.remarks,
    })
    .from(toilAccrual)
    .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
    .where(and(eq(employment.personId, personId), narrow.employmentId ? eq(employment.id, narrow.employmentId) : undefined))
    .orderBy(desc(toilAccrual.workedDate), desc(toilAccrual.id));
  if (lots.length === 0) return [];
  // An employee cannot read the HR actor's person row; this name-only reader checks the ownership of each lot itself.
  const byHr = narrow.withoutNames ? [] : lots.filter((lot) => lot.source === 'hr_manual_grant').map((lot) => lot.id);
  const grantedBy = new Map<string, string>();
  if (byHr.length > 0) {
    const names = (await tx.execute(sql`
      select grant_event.aggregate_id as lot_id, actor.actor_name
        from app.own_earned_credit_actors(${uuidArrayParam(byHr)}) actor
        join domain_event grant_event on grant_event.id = actor.event_id`)) as unknown as { lot_id: string; actor_name: string | null }[];
    for (const row of names) if (row.actor_name) grantedBy.set(row.lot_id, row.actor_name);
  }
  // Who took a credit back is on its reversal event. The ids come from the person's own lots above, never from a caller.
  const reversedIds = narrow.withoutNames ? [] : lots.filter((lot) => lot.reversedAt).map((lot) => lot.id);
  const reversedBy = new Map<string, string>();
  if (reversedIds.length > 0) {
    const events = await tx
      .select({ lotId: domainEvent.aggregateId, actorId: domainEvent.actorId })
      .from(domainEvent)
      .where(and(eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.aggregateType, 'toil-accrual'), inArray(domainEvent.aggregateId, reversedIds), eq(domainEvent.eventType, 'toil.reversed')));
    const names = await actorDisplayNamesTx(tx, events.map((e) => e.actorId));
    for (const e of events) {
      const name = e.actorId ? names.get(e.actorId.toLowerCase()) : undefined;
      if (name) reversedBy.set(e.lotId, name);
    }
  }
  return lots.map((lot): OwnCreditGrant => {
    const kind = lot.workedDayKind ?? lot.dayType;
    const granted = lot.approvedOn ?? lot.createdAt;
    return {
      accrualId: lot.id,
      workedDate: lot.workedDate,
      dayType: kind && (CREDIT_DAY_TYPES as readonly string[]).includes(kind) ? (kind as CreditDayType) : null,
      source: (lot.source && SOURCE_OF_ACCRUAL[lot.source]) || 'other',
      hours: lot.otMinutes > 0 && !lot.enteredByHr ? lot.otMinutes / 60 : null,
      approvedDays: Number(lot.daysCredited),
      approvedOn: todayInKualaLumpur(granted),
      approvedTime: timeInKualaLumpur(granted),
      grantedByName: grantedBy.get(lot.id) ?? null,
      expiresOn: lot.expiresOn,
      reversal: lot.reversedAt
        ? { on: todayInKualaLumpur(lot.reversedAt), time: timeInKualaLumpur(lot.reversedAt), reason: lot.reversalReason?.trim() || null, byName: reversedBy.get(lot.id) ?? null }
        : null,
      reason: lot.note?.trim() || null,
      remarks: lot.remarks?.trim() || null,
    };
  });
}

/**
 * The changes HR made by hand to the person's Replacement Leave balance with no credit behind them: Leave Adjustments
 * before the credit register was live, and brought-forward imports. What the system wrote by itself (`sys:` reasons:
 * carry-forward, recalculation) is not HR's adjustment, and a row a credit already points to is that credit.
 */
async function ownCreditAdjustmentsTx(tx: Tx, personId: string): Promise<OwnCreditAdjustment[]> {
  const rows = await tx
    .select({
      id: leaveLedger.id,
      days: leaveLedger.days,
      effectiveOn: leaveLedger.effectiveOn,
      createdAt: leaveLedger.createdAt,
      reason: leaveLedger.reason,
      code: leaveType.code,
      role: leaveType.role,
    })
    .from(leaveLedger)
    .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
    .innerJoin(leaveType, eq(leaveType.id, leaveLedger.leaveTypeId))
    .where(
      and(
        eq(employment.personId, personId),
        eq(leaveLedger.entryType, 'adjustment'),
        not(automaticAdjustmentSql(sql`${leaveLedger.reason}`)),
        sql`not starts_with(coalesce(${leaveLedger.reason}, ''), 'sys:')`,
        notExists(
          tx.select({ one: sql`1` }).from(toilAccrual)
            .where(and(
              eq(toilAccrual.employmentId, leaveLedger.employmentId),
              or(eq(toilAccrual.ledgerEntryId, leaveLedger.id), eq(toilAccrual.reversalLedgerEntryId, leaveLedger.id), eq(toilAccrual.settledLedgerEntryId, leaveLedger.id)),
            )),
        ),
      ),
    );
  return rows
    .filter((r) => isReplacementLeaveType(r) && Number(r.days) !== 0)
    .map((r) => ({
      ledgerId: r.id,
      days: Number(r.days),
      effectiveOn: r.effectiveOn,
      createdOn: todayInKualaLumpur(r.createdAt),
      createdTime: timeInKualaLumpur(r.createdAt),
      reason: r.reason?.trim() || null,
    }));
}

const SUBMITTED_EVENT = 'replacement-leave-request.submitted';
const TIMES_EVENT = 'replacement-leave-request.times-from-attendance';

/**
 * What the person's approved requests asked for when they were sent. Approval reads attendance again and overwrites a
 * line's own days, so the figure asked for survives only in the submission's events (core/replacement-request.ts). Only
 * the day and time fields are selected out of them.
 */
async function ownCreditSubmissionsTx(tx: Tx, ctx: SessionContext, personId: string): Promise<OwnCreditSubmission[]> {
  const events = await tx
    .select({
      requestId: replacementLeaveRequest.id,
      type: domainEvent.eventType,
      totalDays: sql<string | null>`${domainEvent.payload} ->> 'totalDays'`,
      extended: sql<unknown>`${domainEvent.payload} -> 'extendedHoursDates'`,
      dates: sql<unknown>`${domainEvent.payload} -> 'dates'`,
    })
    .from(replacementLeaveRequest)
    .innerJoin(employment, eq(employment.id, replacementLeaveRequest.employmentId))
    .innerJoin(domainEvent, and(
      eq(domainEvent.tenantId, ctx.tenantId),
      eq(domainEvent.aggregateType, 'replacement-leave-request'),
      eq(domainEvent.aggregateId, replacementLeaveRequest.id),
      inArray(domainEvent.eventType, [SUBMITTED_EVENT, TIMES_EVENT]),
    ))
    .where(and(eq(employment.personId, personId), eq(replacementLeaveRequest.status, 'approved')));
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => x != null && typeof x === 'object') : []);
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  const figure = (v: unknown) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const byRequest = new Map<string, OwnCreditSubmission>();
  for (const e of events) {
    const sent = byRequest.get(e.requestId) ?? { requestId: e.requestId, totalDays: null, extended: [], windows: [] };
    if (e.type === SUBMITTED_EVENT) {
      sent.totalDays = figure(e.totalDays);
      sent.extended = list(e.extended).map((x) => ({ workedDate: String(x.workedDate ?? ''), days: figure(x.days) }));
    } else sent.windows = list(e.dates).map((x) => ({ workedDate: String(x.workedDate ?? ''), from: text(x.claimStart), to: text(x.claimEnd) }));
    byRequest.set(e.requestId, sent);
  }
  return [...byRequest.values()];
}

/** Everything Replacement Credit Request and its export join to the person's request lines, from one moment. */
export async function ownCreditScreenFacts(ctx: SessionContext): Promise<OwnCreditScreenFacts> {
  const personId = ctx.personId;
  if (!personId) return { grants: [], adjustments: [], submissions: [] };
  return withTenant(ctx, async (tx) => ({
    grants: await ownCreditGrantsTx(tx, ctx),
    adjustments: await ownCreditAdjustmentsTx(tx, personId),
    submissions: await ownCreditSubmissionsTx(tx, ctx, personId),
  }));
}

/** Applications shown at once on Leave Request; Next continues from the last one, with no limit on how far back. */
export const OWN_LEAVE_PAGE_ROWS = 20;

export type OwnLeaveListQuery = {
  /** One status, or null for every status. The counts ignore it. */
  status: LeaveHistoryTab | null;
  leaveTypeIds: readonly string[];
  /** The leave touches this period; both days included. */
  from?: string;
  to?: string;
  /** By submission; the other order is the newest submission first. */
  oldestFirst: boolean;
  /** Continue after, or step back before, this application. */
  after?: string;
  before?: string;
  /** An application to open beside the list (`?request=`), whether or not the filter shows it. */
  openId?: string;
  locale: string;
};

/** A leave type the person has applied for, as the Leave Type filter and the row's icon need it. */
export type OwnAppliedLeaveType = { id: string; name: string; code: string; color: string | null; icon: string | null };
export type OwnLeaveRow = Awaited<ReturnType<typeof listLeaveRequestsKeysetPageTx>>['rows'][number];
export type OwnLeaveList = {
  rows: OwnLeaveRow[];
  hasPrev: boolean;
  hasNext: boolean;
  /** Applications per status under the same dates and leave type, whatever status is chosen. */
  counts: Record<LeaveHistoryTab, number>;
  leaveTypes: OwnAppliedLeaveType[];
  /** request id -> the reference an imported application had in the system it came from. */
  references: Map<string, string>;
  /** The rejected and cancelled ones: whether each may be resubmitted, and as which application it already was. */
  resubmission: Map<string, LeaveResubmissionFacts>;
  /** a57a182b — the ones that approved Sick Leave replaced or adjusted, and the leave that did it. */
  replacements: Map<string, AnnualReplacementMark>;
  opened: OwnLeaveRow | null;
};

/**
 * c507f512 — one page of the signed-in person's own leave applications, with everything about the LIST that needs a
 * read: the counts per status, the leave types to choose from, the imported references and the application to open.
 * One transaction, so a count and its rows come from the same moment.
 *
 * WHOSE ROWS. Every employment of the signed-in person (a rehired person keeps the earlier one's applications) and
 * nobody else's. Row security would also return the rows of the people this person manages, so each read below
 * carries the employment list itself; a person with no employment gets an empty list rather than an unnarrowed one.
 * `openId` comes from the address bar: it goes through the same narrowing, so another person's id opens nothing.
 */
export function ownLeaveRequestList(ctx: SessionContext, q: OwnLeaveListQuery): Promise<OwnLeaveList> {
  return withTenant(ctx, async (tx) => {
    const none = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    const employmentIds = (await myEmploymentIdsAll(ctx, tx)).map((e) => e.employmentId);
    if (employmentIds.length === 0) return { rows: [], hasPrev: false, hasNext: false, counts: none, leaveTypes: [], references: new Map(), resubmission: new Map(), replacements: new Map(), opened: null };
    const filter = { employmentIds, leaveTypeIds: [...q.leaveTypeIds], from: q.from, to: q.to };
    // A period that ends before it starts holds nothing; the screen says so instead of asking for it.
    const reversed = q.from != null && q.to != null && q.from > q.to;
    const page = reversed ? null : await listLeaveRequestsKeysetPageTx(
      tx, ctx,
      { ...filter, statuses: q.status ? [q.status] : undefined, sort: 'applied', dir: q.oldestFirst ? 'asc' : 'desc' },
      { limit: OWN_LEAVE_PAGE_ROWS, after: q.after, before: q.before, last: false, exactCount: false, size: DEFAULT_PAGE_SIZE },
    );
    const counts = reversed ? none : { ...none, ...(await countLeaveRequestsByStatusTx(tx, { ...filter, statuses: [...LEAVE_HISTORY_TABS] })) };
    const rows = page?.rows ?? [];
    const opened = q.openId == null ? null
      : rows.find((r) => r.id === q.openId)
        ?? (await listLeaveRequestsPageTx(tx, ctx, { employmentIds, ids: [q.openId], limit: 1, offset: 0 })).rows[0]
        ?? null;
    // Every type ever applied for, archived ones included: an application outlives its type.
    const types = await tx
      .select({ id: leaveType.id, name: leaveType.name, i18n: leaveType.i18n, code: leaveType.code, color: leaveType.color, icon: leaveType.icon })
      .from(leaveType)
      .where(exists(tx.select({ one: sql`1` }).from(leaveRequest)
        .where(and(eq(leaveRequest.leaveTypeId, leaveType.id), inArray(leaveRequest.employmentId, employmentIds)))));
    const shownIds = [...new Set([...rows.map((r) => r.id), ...(opened ? [opened.id] : [])])];
    const imported = shownIds.length === 0 ? [] : await tx
      .select({ id: leaveRequest.id, reference: leaveRequest.externalReference })
      .from(leaveRequest)
      .where(and(inArray(leaveRequest.id, shownIds), isNotNull(leaveRequest.externalReference)));
    const ended = [...rows, ...(opened ? [opened] : [])].filter((r) => r.status === 'rejected' || r.status === 'cancelled').map((r) => r.id);
    return {
      rows,
      hasPrev: page?.hasPrev ?? false,
      hasNext: page?.hasNext ?? false,
      counts,
      leaveTypes: types
        .map(({ i18n, name, ...t }) => ({ ...t, name: pickName(name, i18n, q.locale) }))
        .sort((a, b) => a.name.localeCompare(b.name, q.locale, { sensitivity: 'base' })),
      resubmission: await leaveResubmissionFactsTx(tx, ended, employmentIds),
      replacements: await annualReplacementMarksTx(tx, shownIds),
      references: new Map(imported.flatMap((r) => (r.reference?.trim() ? [[r.id, r.reference.trim()] as [string, string]] : []))),
      opened,
    };
  });
}
