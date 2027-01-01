import { requireAdmin } from '@/lib/authz';
import { ForwardAddress } from '@/components/forward-address';
import RouteLoading from '@/components/route-loading';
import { LEAVE_POLICY_HREF, leaveTypeIdFrom, leaveTypeStepMovedHref } from '@/lib/leave-configuration-tabs';
import LeaveTypesPage from '../types/page';

/**
 * 10581fd1 — LEAVE POLICY'S OLDER ADDRESS (`/admin/leave-config/policy`). The steps of a leave type are one page now (../types/page.tsx),
 * so an address that names a leave type here opens its Leave Policy step there, with the section, the message and the `#part` it
 * asked for. Saved links, and links in messages sent before, keep working.
 *
 * Without a leave type this address is a row of the menu and shows the list of leave types, as it did.
 *
 * Guard: `requireAdmin()` runs before the address is forwarded and before anything is read; the address is in
 * lib/permissions.ts's leaveConfig routes, so the menu and the route guard ask the same permission as the leave type's page.
 */
type PolicySearchParams = Promise<{ error?: string; leaveType?: string; openStep?: string; openType?: string; editTemplate?: string; editRule?: string }>;

export default async function LeavePolicyPage({ searchParams }: { searchParams: PolicySearchParams }) {
  await requireAdmin();
  const sp = await searchParams;
  const { openType, ...asked } = sp;
  const moved = leaveTypeStepMovedHref(LEAVE_POLICY_HREF, { ...asked, leaveType: leaveTypeIdFrom(sp.leaveType) ?? openType });
  if (moved) {
    return (
      <>
        <ForwardAddress to={moved} />
        <RouteLoading />
      </>
    );
  }
  // Only what the list answers is passed on. `editTemplate` and `editRule` are older addresses of a table and of a benefit scheme:
  // both open on Entitlement Table.
  return LeaveTypesPage({
    searchParams: Promise.resolve({ error: sp.error, leaveType: sp.leaveType, editTemplate: sp.editTemplate, editRule: sp.editRule }),
  });
}
