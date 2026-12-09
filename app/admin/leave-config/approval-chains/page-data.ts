import 'server-only';
import type { SessionContext } from '@/db/client';
import { listEmployeePickOptions, listEmployees, listLeaveTypes } from '@/core/read';
import { deriveEmploymentStatus } from '@/core/employment-status';
import type { ApprovalTemplate } from '@/core/leave-approval-template';
import type { LeaveLevelKind } from '@/lib/leave-approval-kinds';

/**
 * d2736b4c — the reads the Approval Workflow pages share.
 *
 * `listEmployeePickOptions` is the scoped population the named-approver cards, the CC picker and the preview
 * draw from (the same read the old drawer used), so none of them can name somebody this admin cannot reach.
 * The ended set is derived through `deriveEmploymentStatus`, like every status badge.
 */
export async function loadTemplateEmployees(s: SessionContext, companyIds: string[], opts: { ended?: boolean } = {}) {
  const [pick, statusRows] = await Promise.all([
    listEmployeePickOptions(s),
    // Only the form needs who has left (to warn on a named level); the list and View pages show names only.
    opts.ended ? listEmployees(s, companyIds) : Promise.resolve([]),
  ]);
  const endedEmploymentIds = statusRows
    .filter((e) => {
      const status = deriveEmploymentStatus(e);
      return status === 'resigned' || status === 'blacklisted';
    })
    .map((e) => e.employmentId);
  const employees = pick.map((e) => ({ value: e.id, name: e.name, employeeCode: e.employeeCode }));
  return { employees, endedEmploymentIds };
}

/** "Direct Superior → HR Admin"; any-one levels read "A or B". */
export function levelsSummary(
  template: Pick<ApprovalTemplate, 'levels'>,
  kindLabels: Record<LeaveLevelKind, string>,
  orLabel: string,
  nameOf: (employmentId: string) => string | null,
): string {
  const approver = (kind: LeaveLevelKind, employmentId: string | null) =>
    employmentId ? (nameOf(employmentId) ?? kindLabels[kind]) : kindLabels[kind];
  return template.levels
    .map((l) => [approver(l.kind, l.employmentId), ...l.alternates.map((a) => approver(a.kind, a.employmentId))].join(` ${orLabel} `))
    .join(' → ');
}

/** The leave type names a template is used by, for the list and the edit warning. */
export async function leaveTypeNames(s: SessionContext) {
  const types = await listLeaveTypes(s);
  return new Map(types.map((t) => [t.id, t.name]));
}
