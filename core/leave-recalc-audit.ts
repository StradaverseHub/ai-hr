/**
 * 7527ea5f, 9e2a89e9 — the entitlement recalculations of one employment, newest first, as ONE expression inside a statement, and
 * its rows decoded. `listEntitlementRecalcAudit` (core/leave.ts) asks it by itself; Adjustment History (core/leave-management.ts)
 * asks it in the statement that reads the adjustments (0c66303a). One definition, so the two cannot answer differently.
 *
 * Both grade joins are LEFT joins and the id is returned beside the name: the audit row carries no foreign key (a grade may be
 * archived or deleted, and a history that tidying the catalogue can erase is not a history), so "the grade is gone" must render as an
 * em dash rather than dropping the whole row, which an inner join would do, silently, to exactly the oldest records.
 *
 * In a file without another import of the application but the tables, like core/leave-recorded-days.ts. Row security applies to
 * every table it reads; whose employment it may be is the caller's question.
 */
import { aliasedTable, sql, type SQL } from 'drizzle-orm';
import { decodeJsonFieldRows, jsonFieldsSql, jsonRowsSql } from '../db/json-fields';
import { jobGrade, leaveEntitlementRecalcAudit, leaveType } from '../db/schema';

export type EntitlementRecalcAuditRow = {
  id: string;
  leaveTypeId: string;
  leaveTypeName: string;
  previousEntitlement: number;
  newEntitlement: number;
  delta: number;
  reason: string;
  effectiveOn: string;
  /** 9e2a89e9 — when the underlying change took effect, or null where the writer had no such date. */
  changeEffectiveOn: string | null;
  /** `changeEffectiveOn ?? effectiveOn` — what the "Took effect" column prints. */
  tookEffectOn: string;
  previousGradeId: string | null;
  newGradeId: string | null;
  /** Null when no grade pair was recorded, AND when the grade has since left the catalogue. */
  previousGradeName: string | null;
  newGradeName: string | null;
  /** True when this row records a grade change at all — the two names may still be null (deleted). */
  gradeChanged: boolean;
  createdAt: string;
};

const previousGrade = aliasedTable(jobGrade, 'previous_grade');
const newGrade = aliasedTable(jobGrade, 'new_grade');
const FIELDS = {
  id: leaveEntitlementRecalcAudit.id,
  leaveTypeId: leaveEntitlementRecalcAudit.leaveTypeId,
  leaveTypeName: leaveType.name,
  previousEntitlement: leaveEntitlementRecalcAudit.previousEntitlement,
  newEntitlement: leaveEntitlementRecalcAudit.newEntitlement,
  delta: leaveEntitlementRecalcAudit.delta,
  reason: leaveEntitlementRecalcAudit.reason,
  effectiveOn: leaveEntitlementRecalcAudit.effectiveOn,
  changeEffectiveOn: leaveEntitlementRecalcAudit.changeEffectiveOn,
  previousGradeId: leaveEntitlementRecalcAudit.previousGradeId,
  newGradeId: leaveEntitlementRecalcAudit.newGradeId,
  previousGradeName: previousGrade.name,
  newGradeName: newGrade.name,
  createdAt: leaveEntitlementRecalcAudit.createdAt,
};

/** `(select … )`: the rows as one array. One change writes the rows of several leave types in the same moment, so the id decides between them. */
export const entitlementRecalcAuditSql = (tenantId: string, employmentId: string): SQL => jsonRowsSql({
  row: jsonFieldsSql(FIELDS),
  from: sql`${leaveEntitlementRecalcAudit}
    inner join ${leaveType} on ${leaveType.id} = ${leaveEntitlementRecalcAudit.leaveTypeId}
    left join ${jobGrade} ${previousGrade} on ${previousGrade.id} = ${leaveEntitlementRecalcAudit.previousGradeId}
    left join ${jobGrade} ${newGrade} on ${newGrade.id} = ${leaveEntitlementRecalcAudit.newGradeId}`,
  where: sql`${leaveEntitlementRecalcAudit.tenantId} = ${tenantId}::uuid and ${leaveEntitlementRecalcAudit.employmentId} = ${employmentId}::uuid`,
  order: sql`${leaveEntitlementRecalcAudit.createdAt} desc, ${leaveEntitlementRecalcAudit.id} desc`,
});

/** What the expression answered. A value that is no list of these rows fails; it is never an empty history. */
export const entitlementRecalcAuditRows = (value: unknown): EntitlementRecalcAuditRow[] => decodeJsonFieldRows(FIELDS, value).map((r) => ({
  id: r.id!,
  leaveTypeId: r.leaveTypeId!,
  leaveTypeName: r.leaveTypeName!,
  previousEntitlement: Number(r.previousEntitlement),
  newEntitlement: Number(r.newEntitlement),
  delta: Number(r.delta),
  reason: r.reason!,
  effectiveOn: r.effectiveOn!,
  changeEffectiveOn: r.changeEffectiveOn,
  tookEffectOn: r.changeEffectiveOn ?? r.effectiveOn!,
  previousGradeId: r.previousGradeId,
  newGradeId: r.newGradeId,
  previousGradeName: r.previousGradeName,
  newGradeName: r.newGradeName,
  // A grade CHANGE was recorded when either id is present. "From no grade to GRADE 16" is a real change and its
  // `previousGradeId` is legitimately null, so presence of either is the test.
  gradeChanged: r.previousGradeId != null || r.newGradeId != null,
  createdAt: r.createdAt!.toISOString(),
}));
