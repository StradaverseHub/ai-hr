import { redirect } from 'next/navigation';

import { leaveAssignmentForwardHref } from '@/lib/leave-configuration-tabs';

/**
 * ef42c78b — redirect stub. EMPLOYEE ASSIGNMENT IS PART OF ENTITLEMENT TABLE NOW, and this address exists only so no saved
 * or sent link 404s. Where each part went:
 *   · who each table selects, and the default table: on the Entitlement Table step, with the table itself;
 *   · one employee, on a date (`explainEmployment`, `explainAsOf`): that employee's details panel on the same step, or the
 *     look-up across every leave type when the address names none;
 *   · employees no table reaches: Employee Coverage on the same step, status Uncovered.
 * `leaveAssignmentForwardHref` says which address answers which question; no parameter is dropped.
 *
 * No guard here: the page it opens asks for administrator access, so this address is not a function-access column.
 */
export default async function LeaveAssignmentRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  redirect(leaveAssignmentForwardHref(Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]))));
}
