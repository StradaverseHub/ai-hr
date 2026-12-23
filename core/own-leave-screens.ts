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
import { and, desc, eq, exists, inArray, isNotNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { employment, leaveRequest, leaveType, toilAccrual } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { leaveResubmissionFactsTx, type LeaveResubmissionFacts } from '../packs/leave/service';
import { countLeaveRequestsByStatusTx, listLeaveRequestsKeysetPageTx, listLeaveRequestsPageTx, myEmploymentIdsAll, pickName } from './read';
import { timeInKualaLumpur, todayInKualaLumpur } from '../lib/hr-date';
import { DEFAULT_PAGE_SIZE } from '../lib/pagination';
import { LEAVE_HISTORY_TABS, type LeaveHistoryTab } from '../lib/my-leave-history';
import { CREDIT_DAY_TYPES, type CreditDayType, type CreditSource, type OwnCreditGrant } from '../lib/leave-credit-history';

/** Which path minted a credit, as the screen names it. An unknown or unrecorded path is named as nothing. */
const SOURCE_OF_ACCRUAL: Record<string, CreditSource> = {
  hr_manual_grant: 'hr',
  roster: 'roster',
  auto_approval: 'attendance',
};

/**
 * Every replacement credit the signed-in person holds or held, over all their employments, however it was added.
 *
 * ⚠️ WHAT IS NOT SELECTED, ON PURPOSE: `days_taken`, the ledger, the usage events and any amount. The screen this
 * feeds shows what was approved, never how much of it was used or is left (that stays in the Replacement Leave
 * balance card), so those figures never leave the database for it.
 */
export async function listOwnCreditGrants(ctx: SessionContext): Promise<OwnCreditGrant[]> {
  const personId = ctx.personId;
  if (!personId) return [];
  return withTenant(ctx, async (tx) => {
    const lots = await tx
      .select({
        id: toilAccrual.id,
        workedDate: toilAccrual.workedDate,
        workedDayKind: toilAccrual.workedDayKind,
        dayType: toilAccrual.dayType,
        source: toilAccrual.source,
        otMinutes: toilAccrual.otMinutes,
        daysCredited: toilAccrual.daysCredited,
        approvedOn: toilAccrual.approvedOn,
        createdAt: toilAccrual.createdAt,
        expiresOn: toilAccrual.expiresOn,
        reversedAt: toilAccrual.reversedAt,
        note: toilAccrual.note,
        remarks: toilAccrual.remarks,
      })
      .from(toilAccrual)
      .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
      .where(eq(employment.personId, personId))
      .orderBy(desc(toilAccrual.workedDate), desc(toilAccrual.id));
    if (lots.length === 0) return [];
    // An employee cannot read the HR actor's person row; this name-only reader checks the ownership of each lot itself.
    const byHr = lots.filter((lot) => lot.source === 'hr_manual_grant').map((lot) => lot.id);
    const grantedBy = new Map<string, string>();
    if (byHr.length > 0) {
      const names = (await tx.execute(sql`
        select grant_event.aggregate_id as lot_id, actor.actor_name
          from app.own_earned_credit_actors(${uuidArrayParam(byHr)}) actor
          join domain_event grant_event on grant_event.id = actor.event_id`)) as unknown as { lot_id: string; actor_name: string | null }[];
      for (const row of names) if (row.actor_name) grantedBy.set(row.lot_id, row.actor_name);
    }
    return lots.map((lot): OwnCreditGrant => {
      const kind = lot.workedDayKind ?? lot.dayType;
      const granted = lot.approvedOn ?? lot.createdAt;
      return {
        accrualId: lot.id,
        workedDate: lot.workedDate,
        dayType: kind && (CREDIT_DAY_TYPES as readonly string[]).includes(kind) ? (kind as CreditDayType) : null,
        source: (lot.source && SOURCE_OF_ACCRUAL[lot.source]) || 'other',
        hours: lot.otMinutes > 0 ? lot.otMinutes / 60 : null,
        approvedDays: Number(lot.daysCredited),
        approvedOn: todayInKualaLumpur(granted),
        approvedTime: timeInKualaLumpur(granted),
        grantedByName: grantedBy.get(lot.id) ?? null,
        expiresOn: lot.expiresOn,
        reversedOn: lot.reversedAt ? todayInKualaLumpur(lot.reversedAt) : null,
        reason: lot.note?.trim() || null,
        remarks: lot.remarks?.trim() || null,
      };
    });
  });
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
    if (employmentIds.length === 0) return { rows: [], hasPrev: false, hasNext: false, counts: none, leaveTypes: [], references: new Map(), resubmission: new Map(), opened: null };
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
      references: new Map(imported.flatMap((r) => (r.reference?.trim() ? [[r.id, r.reference.trim()] as [string, string]] : []))),
      opened,
    };
  });
}
