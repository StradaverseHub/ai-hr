import type { ReactNode } from 'react';

/**
 * 9fc1a7ab (Stage 1) — the mark `/admin/leave-config/policy` sets on the search parameters it hands the leave type
 * page, so one page draws both workspace tabs (Leave Type and Leave Policy) from one set of reads and one mapping of
 * the leave type's columns. A SYMBOL key: no query string can carry it, so `/admin/leave-config/types?…` can never be
 * turned into the policy view by a crafted address (and nothing would be gained if it were: same guard, same data).
 *
 * It carries the policy page's own heading and tab row, so each page mounts its own `LeaveConfigMap` and reads its own
 * heading through `leaveConfigPageHeader`, like every other Leave Config page.
 */
export const LEAVE_POLICY_VIEW: unique symbol = Symbol.for('ai-hr.leave-config.policy-view');

export type LeavePolicyViewMark = {
  header: { title: string; description: string };
  map: ReactNode;
};
