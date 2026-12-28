/**
 * 939767d3 — the reader of Replacement Credit movements as it was before the database took over its working: core/toil.ts at
 * f21689d309, moved here word for word. Only the tests read it: they hold core/leave-credit-movements.ts to the same Before,
 * After, movement, reason and actor, line for line.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../db/client';
import {
  employment,
  leaveLedger,
  leaveRequest,
  leaveType,
  person,
  replacementLeaveRequest,
  replacementLeaveRequestDate,
  toilAccrual,
  type ToilWorkedDayKind,
} from '../../db/schema';
import { actorDisplayNamesTx } from '../../core/actor-display-names';
import { todayInKualaLumpur } from '../../lib/hr-date';
import type { LeaveCreditMovement, LeaveCreditMovementRow as CurrentRow, LeaveCreditStatus } from '../../lib/leave-credit-movements';

/** The Reverse action was offered on this line: an unused, unexpired, unreversed credit. The list of credits offers it now. */
type LeaveCreditMovementRow = CurrentRow & { reversible: boolean };

const round2 = (n: number) => Math.round(n * 100) / 100;
const round2Days = (n: string | number) => round2(Number(n));

export async function listLeaveCreditMovements(
  ctx: SessionContext,
  p: {
    companyIds?: string[];
    employmentId?: string;
    movement?: LeaveCreditMovement;
    from?: string;
    to?: string;
    today?: string;
    limit?: number;
  } = {},
): Promise<{ rows: LeaveCreditMovementRow[]; matched: number; truncated: boolean }> {
  const today = p.today ?? todayInKualaLumpur();
  const limit = p.limit ?? 500;
  return withTenant(ctx, async (tx) => {
    if (p.companyIds && p.companyIds.length === 0) return { rows: [], matched: 0, truncated: false };
    const types = await tx
      .select({ id: leaveType.id })
      .from(leaveType)
      .where(
        sql`(${leaveType.role} = 'replacement' or (coalesce(${leaveType.role}, '') = '' and upper(${leaveType.code}) = 'REPLACEMENT'))`,
      );
    if (types.length === 0) return { rows: [], matched: 0, truncated: false };

    const ledger = await tx
      .select({
        id: leaveLedger.id,
        employmentId: leaveLedger.employmentId,
        leaveTypeId: leaveLedger.leaveTypeId,
        days: leaveLedger.days,
        effectiveOn: leaveLedger.effectiveOn,
        createdAt: leaveLedger.createdAt,
        sourceRequestId: leaveLedger.sourceRequestId,
        ledgerReason: leaveLedger.reason,
        employeeName: person.fullName,
        employeeCode: employment.employeeCode,
        actorType: sql<string | null>`(
          select de.actor_type::text from domain_event de
           where de.tenant_id = ${leaveLedger.tenantId}
             and de.subject_employment_id = ${leaveLedger.employmentId}
             and de.occurred_at = ${leaveLedger.createdAt}
           order by de.sequence limit 1)`,
        actorId: sql<string | null>`(
          select de.actor_id::text from domain_event de
           where de.tenant_id = ${leaveLedger.tenantId}
             and de.subject_employment_id = ${leaveLedger.employmentId}
             and de.occurred_at = ${leaveLedger.createdAt}
           order by de.sequence limit 1)`,
      })
      .from(leaveLedger)
      .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(
        and(
          inArray(leaveLedger.leaveTypeId, types.map((t) => t.id)),
          p.companyIds && p.companyIds.length ? inArray(employment.companyId, p.companyIds) : undefined,
          p.employmentId ? eq(leaveLedger.employmentId, p.employmentId) : undefined,
        ),
      )
      .orderBy(
        asc(leaveLedger.employmentId),
        asc(leaveLedger.leaveTypeId),
        asc(leaveLedger.effectiveOn),
        asc(leaveLedger.createdAt),
        asc(leaveLedger.id),
      );
    if (ledger.length === 0) return { rows: [], matched: 0, truncated: false };

    const empIds = [...new Set(ledger.map((r) => r.employmentId))];
    const accruals = await tx
      .select({
        id: toilAccrual.id,
        workedDate: toilAccrual.workedDate,
        workedDayKind: toilAccrual.workedDayKind,
        dayType: toilAccrual.dayType,
        datedCredit: toilAccrual.datedCredit,
        expiresOn: toilAccrual.expiresOn,
        status: toilAccrual.status,
        source: toilAccrual.source,
        daysTaken: toilAccrual.daysTaken,
        note: toilAccrual.note,
        reversalReason: toilAccrual.reversalReason,
        ledgerEntryId: toilAccrual.ledgerEntryId,
        reversalLedgerEntryId: toilAccrual.reversalLedgerEntryId,
        settledLedgerEntryId: toilAccrual.settledLedgerEntryId,
      })
      .from(toilAccrual)
      .where(inArray(toilAccrual.employmentId, empIds));
    type Acc = (typeof accruals)[number];
    const byCredit = new Map<string, Acc>();
    const byReversal = new Map<string, Acc>();
    const bySettled = new Map<string, Acc>();
    for (const a of accruals) {
      if (a.ledgerEntryId) byCredit.set(a.ledgerEntryId, a);
      if (a.reversalLedgerEntryId) byReversal.set(a.reversalLedgerEntryId, a);
      if (a.settledLedgerEntryId) bySettled.set(a.settledLedgerEntryId, a);
    }

    // The employee's stated reason on an earned-through-a-request credit.
    const requestReasonByAccrual = new Map<string, string | null>();
    if (accruals.length) {
      const reqs = await tx
        .select({ accrualId: replacementLeaveRequestDate.accrualId, reason: replacementLeaveRequest.reason })
        .from(replacementLeaveRequestDate)
        .innerJoin(replacementLeaveRequest, eq(replacementLeaveRequest.id, replacementLeaveRequestDate.requestId))
        .where(inArray(replacementLeaveRequestDate.accrualId, accruals.map((a) => a.id)));
      for (const r of reqs) if (r.accrualId) requestReasonByAccrual.set(r.accrualId, r.reason ?? null);
    }
    // The leave's own reason on a used / returned line.
    const requestIds = [...new Set(ledger.map((r) => r.sourceRequestId).filter((x): x is string => x != null))];
    const leaveReasonById = new Map<string, string | null>();
    if (requestIds.length) {
      const lrs = await tx
        .select({ id: leaveRequest.id, reason: leaveRequest.reason })
        .from(leaveRequest)
        .where(inArray(leaveRequest.id, requestIds));
      for (const r of lrs) leaveReasonById.set(r.id, r.reason ?? null);
    }
    // Actor names: app_user → person.
    const userIds = [...new Set(ledger.map((r) => r.actorId).filter((x): x is string => x != null))];
    // 0bf0b3f9 D3 option A: names through app.actor_display_names, not the reader's own person rows.
    const nameByUser = await actorDisplayNamesTx(tx, userIds);

    const statusOf = (a: Acc): LeaveCreditStatus =>
      a.status === 'taken'
        ? 'used'
        : a.status === 'lapsed'
          ? 'expired'
          : a.status === 'converted_to_pay'
            ? 'paid_out'
            : a.status === 'reversed'
              ? 'reversed'
              : 'available';
    const kindOf = (a: Acc): ToilWorkedDayKind | null => a.workedDayKind ?? (a.dayType as ToilWorkedDayKind | null) ?? null;

    const all: LeaveCreditMovementRow[] = [];
    let runKey = '';
    let running = 0;
    for (const r of ledger) {
      const key = `${r.employmentId}|${r.leaveTypeId}`;
      if (key !== runKey) {
        runKey = key;
        running = 0;
      }
      const days = round2Days(r.days);
      const before = running;
      running = round2(running + days);

      let movement: LeaveCreditMovement = 'other';
      let acc: Acc | undefined;
      let reason: string | null = null;
      let status: LeaveCreditStatus | null = null;
      let reversible = false;
      if ((acc = byCredit.get(r.id))) {
        movement =
          acc.source === 'employee_request'
            ? 'earned_request'
            : acc.source === 'hr_manual_grant'
              ? 'added_hr'
              : acc.source === 'roster'
                ? 'earned_roster'
                : acc.source === 'auto_approval'
                  ? 'earned_attendance'
                  : 'earned_other';
        reason = acc.source === 'hr_manual_grant' ? acc.note : (requestReasonByAccrual.get(acc.id) ?? null);
        status = statusOf(acc);
        reversible = acc.status === 'active' && Number(acc.daysTaken) === 0 && acc.expiresOn >= today;
      } else if ((acc = byReversal.get(r.id))) {
        movement = 'reversed';
        reason = acc.reversalReason;
        status = 'reversed';
      } else if ((acc = bySettled.get(r.id))) {
        movement = acc.status === 'converted_to_pay' ? 'paid_out' : 'expired';
        status = acc.status === 'converted_to_pay' ? 'paid_out' : 'expired';
      } else if (r.sourceRequestId) {
        movement = days < 0 ? 'used' : 'returned';
        reason = leaveReasonById.get(r.sourceRequestId) ?? null;
        status = days < 0 ? 'used' : null;
      } else {
        // A machine code (`sys:…`) is not a reason a person gave.
        reason = r.ledgerReason && !r.ledgerReason.startsWith('sys:') ? r.ledgerReason : null;
      }
      all.push({
        ledgerEntryId: r.id,
        employmentId: r.employmentId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode ?? null,
        leaveTypeId: r.leaveTypeId,
        effectiveOn: r.effectiveOn,
        recordedAt: r.createdAt.toISOString(),
        movement,
        accrualId: acc?.id ?? null,
        workedDate: acc?.workedDate ?? null,
        workedDayKind: acc ? kindOf(acc) : null,
        balanceBefore: before,
        days,
        balanceAfter: running,
        expiresOn: movement === 'reversed' || movement === 'used' || movement === 'returned' ? null : (acc?.expiresOn ?? null),
        reason,
        actorName: r.actorId ? (nameByUser.get(r.actorId) ?? null) : null,
        actorIsSystem: r.actorType === 'system',
        status,
        reversible,
      });
    }

    const filtered = all.filter(
      (row) =>
        (!p.movement || row.movement === p.movement) &&
        (!p.from || row.effectiveOn >= p.from) &&
        (!p.to || row.effectiveOn <= p.to),
    );
    // Newest first for reading; ties broken the same way the running total is, reversed.
    filtered.sort((a, b) =>
      a.effectiveOn !== b.effectiveOn
        ? b.effectiveOn.localeCompare(a.effectiveOn)
        : a.recordedAt !== b.recordedAt
          ? b.recordedAt.localeCompare(a.recordedAt)
          : b.ledgerEntryId.localeCompare(a.ledgerEntryId),
    );
    return { rows: filtered.slice(0, limit), matched: filtered.length, truncated: filtered.length > limit };
  });
}
