import 'server-only';
import { getScopeIds } from '@/lib/scope';
import type { SessionContext } from '@/db/client';
import { v9Workspace, onboardingContext, onboardingList, onboardingOptions, lifecycleRegisterCompanyIds } from '@/packs/lifecycle/service';
import { viewerIdentity } from '@/lib/viewer';
import { nativeV9Facts } from '@/lib/lifecycle-v9-native';
import { lifecycleV9SenderName } from '@/lib/lifecycle-v9-sender';
import type { NativeSettingsData } from './workspace-settings';
import type { NativeJoinersData } from './native-joiners';
/** Both V9 register and native-case presentation use the same scoped workspace owner. */
export async function readV9Workspace(session: SessionContext) {
  const [initial, viewer, context, companies] = await Promise.all([v9Workspace(session), viewerIdentity(session), onboardingContext(session), lifecycleRegisterCompanyIds(session)]);
  // The AIHR header owns company selection; this only narrows already-authorized projections. An HR administrator's
  // companies are those the role covers, never one they only work at (board 3a58ec92).
  const companyScope = await getScopeIds(companies);
  let joiners: NativeJoinersData | null = null, nativeSettings: NativeSettingsData | null = null;
  if (initial.config && context.revision && (context.actor.page || context.actor.records || context.actor.master)) {
    const [allRows, options] = await Promise.all([context.actor.page||context.actor.records ? onboardingList(session) : Promise.resolve([]), onboardingOptions(session)]);
    // The joiner readers are group-wide, so the narrowing happens here: a row left to the screen would still be sent.
    const rows = allRows.filter(row => companyScope.includes(nativeV9Facts(row.case).company));
    if(context.actor.module||context.actor.master)nativeSettings = { context, options };
    if (context.actor.page||context.actor.records) joiners = { config: context.config, rows, options };
  }
  // Only template administrators see the sender name; it is read outside the tenant transaction and holds no lock.
  if (initial.config && (initial.canConfigure || initial.permissions?.administration)) initial.sender = await lifecycleV9SenderName(session.tenantId);
  return { initial, viewer, joiners, nativeSettings, companyScope };
}
