import { requireAdmin } from '@/lib/authz';
import LeaveTypesPage from '../types/page';
import { LEAVE_POLICY_VIEW } from '../types/leave-configuration-view';
import { leaveTypeMetadata } from '../types/leave-type-identity';

/**
 * 9fc1a7ab (Stage 1) — LEAVE POLICY (`/admin/leave-config/policy`), the second tab of Leave Configuration.
 *
 * The same leave types, the same workspace, the same reads and the same writers as the Leave Type tab
 * (`../types/page.tsx`), drawn with the policy sections: the leave cycle, earning, rounding and balance rules, then the
 * application rules. ONE page component draws both tabs, so there is one mapping of the leave type's columns and no second
 * rule store: a value saved here is the value the engine reads, through `saveLeaveTypeTabAction` and `setLeaveTypeRules`
 * exactly as before.
 *
 * 4a310717 — HOW THE LEAVE TYPE WORKS, AND NOTHING ELSE. How much leave employees receive (the tables, the default table,
 * carry forward) is the Entitlement Table step's, and Review & Activate is a page of its own (`./review-screen.tsx`). An
 * older address that opened any of those here opens the page that holds it now.
 *
 * Guard: `requireAdmin()` runs here first (and again in the leave type page) before anything is read; the address is in
 * lib/permissions.ts's leaveConfig routes, so the menu and the route guard ask the same permission as the Leave Type
 * tab.
 *
 * a32e894e revision 4 — the leave type is named in the address (`?leaveType=`). Without one this address shows the list of
 * leave types, like the Leave Type tab's.
 */
type PolicySearchParams = Promise<{ error?: string; leaveType?: string; openStep?: string; openType?: string; editTemplate?: string; editRule?: string }>;

export const generateMetadata = ({ searchParams }: { searchParams: PolicySearchParams }) => leaveTypeMetadata(searchParams);

export default async function LeavePolicyPage({
  searchParams,
}: {
  searchParams: PolicySearchParams;
}) {
  await requireAdmin();
  const sp = await searchParams;
  // Only the parameters this tab answers are passed on: the Leave Type tab's (`setup`, `duplicate`) do nothing here.
  // `editTemplate` and `editRule` are older addresses of a table and of a benefit scheme: both open on Entitlement Table.
  return LeaveTypesPage({
    searchParams: Promise.resolve({
      error: sp.error,
      leaveType: sp.leaveType,
      openStep: sp.openStep,
      openType: sp.openType,
      editTemplate: sp.editTemplate,
      editRule: sp.editRule,
      [LEAVE_POLICY_VIEW]: true,
    }),
  });
}
