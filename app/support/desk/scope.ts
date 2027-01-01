import 'server-only';
import { redirect } from 'next/navigation';
import type { SessionContext } from '@/db/client';
import { getScopeIds } from '@/lib/scope';
import { onehrTicketDeskOpen, onehrTicketRoleDesk, supportDeskCompanyIds } from '@/packs/support-tickets/service';

/**
 * Board 132ddc4b — the Support Desk's company scope: the companies this person answers support tickets for (the
 * "Answer support tickets" permission each customer gives or takes per role in Roles and User Groups; by default its
 * HR administrators and System administrators), read once from the database (app.support_desk_company_ids, migration
 * 10150). The company switcher's pick narrows it exactly as adminCompanyContextForPage narrows an admin screen. Someone
 * without the permission for any company is sent home, as requireAdmin did before. Never a grant: every read rule and
 * desk command checks the permission again. `onehr`: OneHR's tickets are on this person's desk too (20008);
 * `onehrOverview`: they have the admin role's ticket desk, so its overview.
 */
export async function supportDeskScope(s: SessionContext): Promise<{ scopeIds: string[]; allowedCompanyIds: string[]; onehr: boolean; onehrOverview: boolean }> {
  const [allowedCompanyIds, onehr, onehrOverview] = await Promise.all([supportDeskCompanyIds(s), onehrTicketDeskOpen(s), onehrTicketRoleDesk(s)]);
  if (allowedCompanyIds.length === 0 && !onehr) redirect('/');
  const scopeIds = allowedCompanyIds.length === 0 ? [] : await getScopeIds(allowedCompanyIds);
  return { scopeIds: [...scopeIds], allowedCompanyIds, onehr, onehrOverview };
}
