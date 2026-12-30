import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isModuleEnabled } from '../../../core/entitlements';
import { loadAccess } from './access-store';
import { getPerformanceHome } from './performance-home-service';
import { yearendAskContext } from './yearend-ask-context';
import type { YearendAskContext } from './yearend-ask-model';

/** The viewer's own, read now. */
export async function getYearendAskContext(ctx: SessionContext, scopeIds: string[] | undefined, now = new Date()): Promise<YearendAskContext> {
  const view = await getPerformanceHome(ctx, scopeIds, now);
  const access = await withPerformanceTenant(ctx, (tx) => loadAccess(tx, ctx));
  return yearendAskContext(view, (key) => access.module(key), isModuleEnabled(ctx, 'support_tickets'));
}
