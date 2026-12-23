/**
 * 9fc1a7ab (Stage 1) — the mark `/admin/leave-config/policy` sets on the search parameters it hands the leave type
 * page, so one page draws both workspace tabs (Leave Type and Leave Policy) from one set of reads and one mapping of
 * the leave type's columns. A SYMBOL key: no query string can carry it, so `/admin/leave-config/types?…` can never be
 * turned into the policy view by a crafted address (and nothing would be gained if it were: same guard, same data).
 *
 * a32e894e revision 4: it carried the policy page's own heading and tab row too. Every tab of a leave type draws the one
 * shared header now (leave-type-screen-header.tsx), so the mark only says which view to draw.
 */
export const LEAVE_POLICY_VIEW: unique symbol = Symbol.for('ai-hr.leave-config.policy-view');
