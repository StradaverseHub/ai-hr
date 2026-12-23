import { requireAdmin } from '@/lib/authz';
import LeaveTypesPage from '../types/page';
import { LEAVE_POLICY_VIEW } from '../types/leave-configuration-view';
import { leaveTypeMetadata } from '../types/leave-type-identity';

/**
 * 9fc1a7ab (Stage 1) — LEAVE POLICY (`/admin/leave-config/policy`), the second tab of Leave Configuration.
 *
 * The same leave types, the same workspace, the same reads and the same writers as the Leave Type tab
 * (`../types/page.tsx`), drawn with the policy steps: Leave cycle and earning, proration and rounding, carry forward
 * and balance ("What they are entitled to"), Application rules, and Review & Activate. ONE page component draws both
 * tabs, so there is one mapping of the leave type's columns and no second rule store: a value saved here is the
 * value the engine reads, through `saveLeaveTypeTabAction` and `setLeaveTypeRules` exactly as before.
 *
 * Guard: `requireAdmin()` runs here first (and again in the leave type page) before anything is read; the address is in
 * lib/permissions.ts's leaveConfig routes, so the menu and the route guard ask the same permission as the Leave Type
 * tab.
 *
 * a32e894e revision 4 — the leave type is named in the address (`?leaveType=`). Without one this address shows the list of
 * leave types, like the Leave Type tab's.
 */
type PolicySearchParams = Promise<{ error?: string; leaveType?: string; openStep?: string; openType?: string; editRule?: string }>;

export const generateMetadata = ({ searchParams }: { searchParams: PolicySearchParams }) => leaveTypeMetadata(searchParams);

export default async function LeavePolicyPage({
  searchParams,
}: {
  searchParams: PolicySearchParams;
}) {
  await requireAdmin();
  const sp = await searchParams;
  // Only the parameters this tab reads are passed on: the Leave Type tab's (`setup`, `duplicate`, `editTemplate`)
  // do nothing here. `editRule` opens a benefit scheme's editor on the entitlement step.
  return LeaveTypesPage({
    searchParams: Promise.resolve({
      error: sp.error,
      leaveType: sp.leaveType,
      openStep: sp.openStep,
      openType: sp.openType,
      editRule: sp.editRule,
      [LEAVE_POLICY_VIEW]: true,
    }),
  });
}
