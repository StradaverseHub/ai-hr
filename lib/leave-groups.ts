// Leave grouping visibility (feedback b653ac1b; reduced to the built-in default by bcf3c0ce).
//
// Single source of truth for HOW leave types are arranged on the employee self-service Leave tab. Each leave
// TYPE resolves to one of two placements:
//   'primary'   — a card that stands out at the top of the Leave tab
//   'secondary' — tucked into a labelled group lower down (Family & Personal / Education / Other)
//
// bcf3c0ce (owner-approved plan) — THE PLACEMENT IS THE BUILT-IN DEFAULT FOR EVERY COMPANY, WITH NO HR CHOICE.
// The Employee Tab Placement and Employee Visibility settings left the leave type screen. Who sees a leave type
// is decided by ELIGIBILITY ALONE (core/read.ts), so nothing here hides a type any more:
//   - leave_type.ess_placement and leave_type.visible_to_employee are KEPT in the database (so the change can
//     be reversed) but are NO LONGER READ by this resolver;
//   - the old default-hidden codes (Unrecorded, Unpaid Medical, Prolonged Illness, Suspension) now fall into
//     their Secondary group like any other non-primary type.
// 'hidden' stays in ESS_PLACEMENTS because a SHARED LEAVE GROUP still stores it (its placement is unchanged and
// is still set on the Shared Leave Groups screen).
//
// GUARDRAIL: nothing here is ever consulted for entitlement / eligibility / accrual / workflow / payroll. It
// only decides how leave types are arranged on screen.

/** The placements the employee Leave tab knows. A leave TYPE resolves to 'primary' or 'secondary' only
 *  (bcf3c0ce); 'hidden' remains for shared leave groups, whose own placement column still stores it. */
export const ESS_PLACEMENTS = ['primary', 'secondary', 'hidden'] as const;
export type EssPlacement = (typeof ESS_PLACEMENTS)[number];

/** The placement values that are STORABLE in leave_type.ess_placement. 'hidden' is deliberately NOT storable
 *  — it is expressed through visible_to_employee=false (the single shared switch). A DB CHECK enforces this. */
export const STORABLE_PLACEMENTS = ['primary', 'secondary'] as const;
export type StorablePlacement = (typeof STORABLE_PLACEMENTS)[number];

/** The labelled groups a Secondary leave type falls into on the employee Leave tab. */
export const SECONDARY_GROUPS = ['family_personal', 'education', 'other'] as const;
export type SecondaryGroup = (typeof SECONDARY_GROUPS)[number];

/** Common, high-traffic leave types that default to a Primary card at the top of the tab. */
export const PRIMARY_CODES = ['ANNUAL', 'SICK', 'HOSPITALIZATION', 'EMERGENCY', 'REPLACEMENT'] as const;

/**
 * 5ff7daff — THE SAME ROLE MARKER, one layer further out, and why the code map alone was not enough.
 *
 * `PRIMARY_CODES` holds the codes the PACK SEEDS. Production's catalogue was not seeded: its replacement
 * type is coded `RL` and its emergency type `EL`, neither of which is in that list — so a tenant that has
 * classified those types (`leave_type.role`) but never opened the placement control would have them fall
 * out of the Primary cards and into an "Other" group, which is exactly the "where is my replacement leave"
 * the reporter raised. `leave_type.role` is the tenant-independent answer to "what IS this type", and the
 * rest of replacement leave was moved onto it in r194 (`leaveTypeIs`, `isReplacementLeaveType`); the
 * placement rule was the last code-only reader left.
 *
 * ROLE WINS OVER THE CODE MAP. An UNCLASSIFIED row (role null/empty) falls back to the code map, so a
 * tenant nobody has classified behaves exactly as before.
 *
 * Only the two roles whose types are the reporter's subject are listed. The other roles (annual / sick /
 * hospitalization / maternity / paternity) are deliberately NOT here — promoting them by role would move
 * cards on tenants that never asked for it, and their seeded codes already sit in `PRIMARY_CODES`.
 *
 * The role strings are LITERALS rather than an import: this module is pulled into a client component
 * (`components/leave-type-panel.tsx`) and `core/leave.ts` imports `db/client` → postgres. Same reason, and
 * the same remedy, as `db/schema.ts`'s `LeaveTypeRoleValue`: the mirror is pinned against the real
 * `LEAVE_TYPE_ROLES` by test/leave-grouping-visibility.test.ts so it cannot drift silently.
 */
export const PRIMARY_ROLES = ['replacement', 'emergency'] as const;
export type PrimaryRole = (typeof PRIMARY_ROLES)[number];

/** Secondary-group membership by code (used only when a type resolves to 'secondary'). Anything not listed
 *  falls into 'other'. This is a code-keyed default the renderer reads; it does not gate anything. */
const SECONDARY_GROUP_BY_CODE: Record<string, SecondaryGroup> = {
  MARRIAGE: 'family_personal',
  MATERNITY: 'family_personal',
  PATERNITY: 'family_personal',
  COMPASSIONATE: 'family_personal',
  BEREAVEMENT: 'family_personal',
  CHILDCARE: 'family_personal',
  PARENTAL: 'family_personal',
  FAMILY: 'family_personal',
  PERSONAL: 'family_personal',
  STUDY: 'education',
  EXAM: 'education',
  EXAMINATION: 'education',
  EDUCATION: 'education',
  TRAINING: 'education',
};

/** The code-keyed DEFAULT placement. PRIMARY_CODES ⇒ 'primary'; everything else ⇒ 'secondary'. A null/blank
 *  code ⇒ 'secondary' (a custom type with no recognised code sits in a group rather than standing out).
 *  bcf3c0ce: no code defaults to hidden any more. */
export function defaultPlacementForCode(code: string | null | undefined): StorablePlacement {
  const c = (code ?? '').toUpperCase();
  if ((PRIMARY_CODES as readonly string[]).includes(c)) return 'primary';
  return 'secondary';
}

/**
 * The ROLE-keyed DEFAULT placement, or null when the role has no opinion (5ff7daff).
 *
 * null — not 'secondary' — is the "no opinion" answer, and the distinction is the whole point: an
 * unclassified row, or a role outside `PRIMARY_ROLES`, must fall THROUGH to the code map rather than be
 * given an answer here. Case/whitespace-tolerant because `role` is written by seeds, migrations and the
 * admin screen alike.
 */
export function defaultPlacementForRole(role: string | null | undefined): StorablePlacement | null {
  const r = (role ?? '').trim().toLowerCase();
  if (r === '') return null;
  return (PRIMARY_ROLES as readonly string[]).includes(r) ? 'primary' : null;
}

/**
 * Resolve the placement of a leave type on the employee Leave tab: the role map first (5ff7daff), then the
 * code map. bcf3c0ce removed HR's per-type override and the hidden state, so this is the whole rule — the
 * stored ess_placement / visible_to_employee columns are deliberately not parameters.
 *
 * @param code  the leave type's immutable code (e.g. 'ANNUAL')
 * @param role  leave_type.role (null/unknown ⇒ the code map decides)
 */
export function resolvePlacement(code: string | null | undefined, role?: string | null): StorablePlacement {
  return defaultPlacementForRole(role) ?? defaultPlacementForCode(code);
}

/** The labelled Secondary group a type belongs to (only meaningful when its placement is 'secondary'). */
export function resolveSecondaryGroup(code: string | null | undefined): SecondaryGroup {
  const c = (code ?? '').toUpperCase();
  return SECONDARY_GROUP_BY_CODE[c] ?? 'other';
}

// ── SHARED LEAVE GROUPS on the employee Leave tab (feedback 46afcc48) ──────────────────────────────
//
// A SHARED LEAVE GROUP (leave_shared_group, r88) is several leave types drawing on one pooled annual
// allowance — "Special Leave: 10 days shared between six types, at most 3 in one application". Until
// 46afcc48 the group was ENFORCEMENT ONLY: it refused applications past its ceiling and appeared on no
// employee screen at all. This block is the display half, and it is display ONLY — nothing here is ever
// consulted by enforceSharedLeaveGroupLimit / enforceApplicationLengthLimit (core/leave.ts).
//
// THE GROUP'S PLACEMENT IS INDEPENDENT OF ITS MEMBERS' PLACEMENTS, in both directions. A group placed
// Primary shows as one balance at the top whether its six member types are Primary, Secondary or Hidden;
// and hiding every member changes neither the group's figure nor what the employee may apply for. That
// independence is the reporter's explicit ask (revision 2, after they contested a revision-1 plan that
// had the group fold its members in) and it is pinned by a test.

/** A shared group's placement DEFAULT. Hidden, so an existing group is drawn nowhere until HR chooses —
 *  a new balance must never appear on every employee's screen because a release happened. Mirrors the
 *  NOT NULL DEFAULT on leave_shared_group.ess_placement (migration 0438). */
export const SHARED_GROUP_DEFAULT_PLACEMENT: EssPlacement = 'hidden';

/**
 * Resolve a shared group's stored placement.
 *
 * UNLIKE a leave type, ALL THREE values are storable for a group: a type expresses Hidden through the
 * single visible_to_employee switch it already owns (7b11f1c1), while a group has no such flag, so its
 * placement column is the one source of truth for hidden. There is therefore no code-keyed default map
 * and no flag to consult — an unreadable/absent value simply falls back to Hidden, the safe direction.
 */
export function resolveSharedGroupPlacement(value: string | null | undefined): EssPlacement {
  return (ESS_PLACEMENTS as readonly string[]).includes(value ?? '')
    ? (value as EssPlacement)
    : SHARED_GROUP_DEFAULT_PLACEMENT;
}

/**
 * THE CYCLE a shared group's usage is summed over: the CALENDAR YEAR of the application's start date.
 *
 * Stated once, here, because TWO callers need the identical window and a second spelling of it is how the
 * number the employee reads stops matching the verdict the engine gives:
 *   - `enforceSharedLeaveGroupLimit` (core/leave.ts) — the refusal, unchanged in behaviour;
 *   - `sharedLeaveGroupBalances` (core/leave-shared-group.ts) — the figure drawn on the Leave tab.
 * The calendar keying mirrors leave_year_config and is the window the group has enforced since 4c48fd1f;
 * this extraction does not change it.
 */
export function sharedGroupCycleWindow(startDate: string): { start: string; end: string } {
  const year = startDate.slice(0, 4);
  return { start: `${year}-01-01`, end: `${year}-12-31` };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * WHAT A SHARED GROUP HAS LEFT, as the employee should read it.
 *
 * ⚠️ THIS IS NOT THE CEILING, AND DRAWING THE CEILING WOULD BE A PROMISE THE SYSTEM THEN REFUSES.
 * A group's `total_limit_days` caps what may be TAKEN across its member types; it never GRANTS anything.
 * The days themselves come from each member type's own entitlement. So two independent limits apply and
 * the employee can only draw the SMALLER:
 *
 *   1. what is left under the shared ceiling — `totalLimitDays - usedDays`, where `usedDays` is the same
 *      pending+approved sum across every member type that `enforceSharedLeaveGroupLimit` measures;
 *   2. what the member types between them actually still hold — the sum of their Available figures.
 *
 * Measured on production 2026-08-13: "Special Leave" has a 10.00 ceiling, but for at least one employee
 * the six member types carry only 9.00 between them. Showing 10.00 would invite an application the group
 * guard refuses. Showing 9.00 is the honest number, and it is the one the approved plan promises.
 *
 * NEITHER TERM IS CLAMPED AT ZERO. A member type can legitimately sit below zero (a pending request
 * against no balance), and the per-type cards on the same screen already print that negative figure via
 * deriveBalanceRow. Clamping only the pooled figure would make the group disagree with the rows it is
 * pooling. `usedDays` is likewise not clamped — it cannot exceed the ceiling in practice, because the
 * guard refuses the application that would take it there.
 */
export function sharedGroupAvailableDays(p: {
  totalLimitDays: number;
  /** Pending + approved days across ALL member types in the cycle — never filtered by visibility. */
  usedDays: number;
  /** Sum of the member types' Available figures — likewise never filtered by visibility. */
  memberAvailableSum: number;
}): number {
  const underCeiling = round2(p.totalLimitDays - p.usedDays);
  return Math.min(underCeiling, round2(p.memberAvailableSum));
}
