/**
 * Leave type categories (board 030d6d8d; docs/adr/2026-12-17-leave-type-category.md).
 *
 * A leave type belongs to one of four categories, chosen where it is created: the "+ Add New Leave" button
 * under that category on Leave config > Leave types. The category only groups that screen's left panel. No
 * entitlement, accrual, eligibility, approval, application, payroll, report or employee screen reads it
 * (test/leave-category-readers.test.ts), and no app path changes it after creation.
 *
 * THE RULE BELOW IS WRITTEN ONCE. Migration 10030 placed every existing leave type with the same rule
 * (app.leave_type_category_rule), and the database fills it for any insert that names no category (the
 * leave_type_category_fill trigger). test/leave-category.test.ts pins the migration's role and keyword lists to
 * these constants, and test/leave-category-db.test.ts compares the SQL function with `leaveCategoryFor` name by
 * name. The product's own writers (the country pack's catalogue, Replacement Leave) call `leaveCategoryFor`.
 *
 * Dependency-free on purpose: db/schema.ts, server code and client components all import it.
 */

/** The four categories, in the order the Leave types panel shows them. */
export const LEAVE_CATEGORIES = ['statutory', 'operational', 'special_event', 'extended'] as const;

export type LeaveCategory = (typeof LEAVE_CATEGORIES)[number];

export function isLeaveCategory(value: unknown): value is LeaveCategory {
  return typeof value === 'string' && (LEAVE_CATEGORIES as readonly string[]).includes(value);
}

/** Each category's name on screen: a key of the `admin.leave` messages, in all six locales. */
export const LEAVE_CATEGORY_LABEL_KEYS: Readonly<Record<LeaveCategory, string>> = Object.freeze({
  statutory: 'leaveCategoryStatutory',
  operational: 'leaveCategoryOperational',
  special_event: 'leaveCategorySpecialEvent',
  extended: 'leaveCategoryExtended',
});

/** Rule 1: what the leave type already is (`leave_type.role`, migration 0387/0485). */
export const LEAVE_CATEGORY_BY_ROLE: Readonly<Record<string, LeaveCategory>> = Object.freeze({
  annual: 'statutory',
  sick: 'statutory',
  hospitalization: 'statutory',
  maternity: 'statutory',
  paternity: 'statutory',
  emergency: 'operational',
  replacement: 'operational',
  marriage: 'special_event',
});

/**
 * Rule 2: a keyword anywhere in the name, ASCII letters folded to lower case. The groups are tried in this
 * order and the first group with a match wins, so "Unpaid Sick Leave" is statutory.
 */
export const LEAVE_CATEGORY_KEYWORDS: readonly (readonly [LeaveCategory, readonly string[]])[] = Object.freeze([
  ['statutory', ['annual', 'sick', 'medical', 'hospital', 'maternity', 'paternity']],
  ['operational', ['replacement', 'unpaid', 'emergency']],
  ['special_event', ['compassionate', 'marriage', 'exam', 'graduat', 'disaster']],
  ['extended', ['study', 'caregiver', 'special']],
] as const);

/** Rule 3: a name the first two rules do not recognise. */
export const LEAVE_CATEGORY_FALLBACK: LeaveCategory = 'operational';

/**
 * Folds A-Z only, as the migration's translate() does. toLowerCase() would also fold other letters (the
 * Turkish dotted I, for one), and the database and this rule must agree on every name (migration 9500's lesson).
 */
const foldAscii = (name: string) => name.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

/** The category the rule gives a leave type with this role and name. */
export function leaveCategoryFor(type: { role?: string | null; name: string | null | undefined }): LeaveCategory {
  const byRole = type.role && Object.hasOwn(LEAVE_CATEGORY_BY_ROLE, type.role) ? LEAVE_CATEGORY_BY_ROLE[type.role] : undefined;
  if (byRole) return byRole;
  const name = foldAscii(type.name ?? '');
  for (const [category, keywords] of LEAVE_CATEGORY_KEYWORDS) {
    if (keywords.some((keyword) => name.includes(keyword))) return category;
  }
  return LEAVE_CATEGORY_FALLBACK;
}
