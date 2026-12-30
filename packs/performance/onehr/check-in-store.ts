import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { mayCheckInAs } from './check-in-model';

/** May the signed-in person check in on their own KPIs at all (user role and seats)? Reads only. */
export async function mayCheckIn(ctx: SessionContext): Promise<boolean> {
  return withPerformanceTenant(ctx, async (tx) => mayCheckInAs(await loadAccess(tx, ctx)));
}
