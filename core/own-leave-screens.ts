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
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { employment, leaveRequest, leaveType, toilAccrual } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { pickName } from './read';
import { timeInKualaLumpur, todayInKualaLumpur } from '../lib/hr-date';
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

/** The leave types these employments have ever applied for, named in the viewer's language — archived ones included,
 *  because an application outlives its type. One distinct read, so no older application is missing from the choice. */
export function ownAppliedLeaveTypes(ctx: SessionContext, employmentIds: readonly string[], locale: string): Promise<{ id: string; name: string }[]> {
  return withTenant(ctx, async (tx) => {
    if (employmentIds.length === 0) return [];
    const rows = await tx
      .selectDistinct({ id: leaveType.id, name: leaveType.name, i18n: leaveType.i18n })
      .from(leaveRequest)
      .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
      .where(inArray(leaveRequest.employmentId, [...employmentIds]));
    return rows
      .map((row) => ({ id: row.id, name: pickName(row.name, row.i18n, locale) }))
      .sort((a, b) => a.name.localeCompare(b.name, locale, { sensitivity: 'base' }));
  });
}

/** What an application brought from another system calls itself: its own reference, where the import kept one. */
export function ownImportedReferences(ctx: SessionContext, employmentIds: readonly string[], requestIds: readonly string[]): Promise<Map<string, string>> {
  return withTenant(ctx, async (tx) => {
    if (employmentIds.length === 0 || requestIds.length === 0) return new Map<string, string>();
    const rows = await tx
      .select({ id: leaveRequest.id, reference: leaveRequest.externalReference })
      .from(leaveRequest)
      .where(and(inArray(leaveRequest.id, [...requestIds]), inArray(leaveRequest.employmentId, [...employmentIds])));
    return new Map(rows.flatMap((row) => (row.reference?.trim() ? [[row.id, row.reference.trim()] as [string, string]] : [])));
  });
}
