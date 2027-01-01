import { withTenant, type SessionContext } from '../db/client';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { listApprovalTemplatesTx } from './leave-approval-template-fields';
import { leaveTypePayItems } from './leave-unpaid-pay-item';
import { listAllProfileOptions } from './profile-options';
import { listLeaveTypeApplicationRules, listLeaveTypes } from './read';

/**
 * 10581fd1 (owner-approved plan) — WHAT BASIC INFORMATION, LEAVE POLICY AND APPLICATION RULES OF ONE LEAVE TYPE ARE DRAWN FROM.
 *
 * The steps of a leave type are one page, so its settings are read once for all three, by the readers each step used on its own
 * page: every leave type (its settings name others: which one is the active Annual Leave, whether there is an active Emergency
 * Leave), the application rules with the reasons and the schedule of this one, the pay items, and the approval workflows. The
 * organisation choices are read only for a No Balance leave type with saved conditions, to name them.
 *
 * ONE READ-ONLY SNAPSHOT, one statement a read. So the first load costs no more transactions or statements than a page with one
 * step did, and `drawn` (what the Save compares, core/leave-type-tab-save.ts) is of the same moment as the settings HR sees.
 *
 * Null when the leave type is not one of this organisation's; row security scopes every read to the tenant.
 */
export function leaveTypeScreenSettings(ctx: SessionContext, p: { leaveTypeId: string }) {
  const { leaveTypeId } = p;
  return withTenant(
    ctx,
    async (tx) => {
      const types = await listLeaveTypes(ctx, { includeArchived: true }, tx);
      const type = types.find((x) => x.id === leaveTypeId);
      if (!type) return null;
      const rules = await listLeaveTypeApplicationRules(ctx, { reasonsFor: leaveTypeId, scheduleFor: leaveTypeId, drawnFor: leaveTypeId }, tx);
      const rule = rules.find((x) => x.id === leaveTypeId);
      if (!rule) return null;
      const payItems = await leaveTypePayItems(ctx, leaveTypeId, tx);
      const workflows = await listApprovalTemplatesTx(tx);
      const conditions = leaveTypeHasNoBalance(type) && (type.eligibility || type.probationEligibility);
      return { type, types, rule, payItems, workflows, profileOptions: conditions ? await listAllProfileOptions(ctx, {}, tx) : null };
    },
    { readOnlySnapshot: true },
  );
}
export type LeaveTypeScreenSettings = NonNullable<Awaited<ReturnType<typeof leaveTypeScreenSettings>>>;
