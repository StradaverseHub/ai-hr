import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';

/** May the signed-in person check in on their own KPIs at all (user role)? Reads only. */
export async function mayCheckIn(ctx: SessionContext): Promise<boolean> {
  return withPerformanceTenant(ctx, async (tx) => (await loadAccess(tx, ctx)).module('pm'));
}
