/**
 * THE ONE DECLARATION OF WHAT REFERENCES A LEAVE TYPE (items 1ae7f3ab + 4fdb69b2, built as one change).
 *
 * ## Why this file exists at all
 *
 * There were two hand-written lists of "what makes a leave type in use", and they had drifted:
 * `deleteLeaveType` counted FIVE tables, `listLeaveTypes`' `inUse` predicate counted THREE, and the
 * database actually carries TWELVE foreign keys to `leave_type`. So the panel offered Delete on a type
 * Postgres would refuse, and the admin got a raw 23503 instead of an explanation. That is exactly the
 * hazard `core/read.ts` documents for job grades, where the rule written down at the time was that the
 * button predicate and the delete guard must stay byte-identical.
 *
 * Fixing the arithmetic in both places would have reset the clock, not stopped it. **The duplication was
 * the defect**, so there is now ONE list and both sides are generated from it.
 *
 * ## The list was WRONG when this was planned, and that is the point
 *
 * Both approved plans and HANDOFF.md said ELEVEN tables. Enumerated from `information_schema` on
 * production 2026-08-05 there are **TWELVE**: `leave_generation_run_item` reached the schema with
 * `6e9a126e` release two, after the plans were written, and nobody's list caught up. A thirteenth will
 * appear the same way. That is why `test/leave-type-referrers.test.ts` reads the live foreign keys out of
 * the test database and fails if they are not exactly the set declared here — **a new table referencing
 * `leave_type` breaks the suite until someone comes here and decides what deleting should do about it.**
 * Do not "fix" that test by widening it; adding the row here IS the fix, and it takes ten seconds.
 *
 * ## The three dispositions, and why history is not cascaded
 *
 * The reporter asked for a cascade: "automatically remove all approval workflow references, balance
 * source mappings, entitlement mappings, and any other backend dependencies". They were asking about
 * CONFIGURATION. Nobody asked to erase leave people actually took, so:
 *
 * - `history` — REFUSES the delete, in whatever company the row is (a32e894e revision 4). These rows are evidence:
 *   leave that was applied for, balance that moved, encashment that was paid, an audit trail, a generation run's
 *   output. A type in this state is made inactive instead. The database answers for every company at once:
 *   `app.leave_type_record_kinds` (migration 10540) reads exactly these tables, and the drift test proves it one
 *   table at a time.
 * - `config`  — deleted WITH the type, inside one transaction. Policies, approval rules, entitlement
 *   tables, scheme mappings, shared-group membership: all of it is setup that only means anything while
 *   the type exists.
 * - `configVersions` — deleted with the type too, every version, but only by an administrator of every company the
 *   versions name (`leave_approval_rule`). Row security and a deferred guard hold it to that (migration 10540): a
 *   version can never be removed while its leave type stays.
 * - `self`    — `leave_type.balance_source_type_id`, the self-reference and the easiest of the twelve to
 *   miss. It REFUSES the delete (a32e894e revision 4): Caregiver Leave would lose the balance it is counted
 *   against, so the administrator changes that first. It used to be set to null in silence.
 *
 * `entitlement_eligibility_rule` is in the list WITHOUT a foreign key to `leave_type`: it reaches the type
 * through `template_lineage_id`, so the FK enumeration cannot see it, and deleting a template while its
 * rules survive would strand them. It is marked `viaTemplateLineage` and must be deleted FIRST, before the
 * templates it points at. The drift test knows to expect it as a declared extra rather than an FK.
 * `benefit_period_snapshot` names the type with no foreign key at all (`noForeignKey`), so nothing in the
 * database would stop a delete that orphans it: only the rule in core/leave-type-delete.ts does.
 */

/** What deleting the leave type should do about rows in a referring table. */
export type LeaveTypeRefDisposition = 'history' | 'config' | 'configVersions' | 'self';

export type LeaveTypeRef = {
  /** Physical table name — matched against `information_schema` by the drift test. */
  table: string;
  /** The referring column. */
  column: string;
  disposition: LeaveTypeRefDisposition;
  /**
   * True when this table has NO foreign key to `leave_type` and is reached through the template lineage
   * instead. The drift test excludes these from the FK comparison; the cascade still has to handle them.
   */
  viaTemplateLineage?: true;
  /** True when the column names the leave type and no foreign key says so. */
  noForeignKey?: true;
  /** True when the foreign key is ON DELETE CASCADE: the database takes the rows with the type, and deleteLeaveType asks
   *  nothing of the table. The drift test holds this to the live key, both ways. */
  onDeleteCascade?: true;
  /** Why it carries the disposition it does — read by whoever adds the thirteenth. */
  note: string;
};

/**
 * Every table that references a leave type. Enumerated from the live schema, not from memory.
 *
 * Order matters for `config`: rows are deleted in the order declared, so a child must precede its parent.
 * `entitlement_eligibility_rule` therefore comes before `entitlement_template`.
 */
export const LEAVE_TYPE_REFERRERS: readonly LeaveTypeRef[] = [
  // ── history: the delete is refused while any of these hold a row ────────────────────────────────────
  {
    table: 'leave_request',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'Leave somebody applied for. Erasing it would erase the application, not a setting.',
  },
  {
    table: 'leave_ledger',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'Every movement of a balance. This is the entitlement audit trail.',
  },
  {
    table: 'leave_encashment_snapshot',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'Encashment that was PAID. Money that has left the building is not configuration.',
  },
  {
    table: 'leave_entitlement_recalc_audit',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'Why a balance was recalculated, and by what. 71 rows on production — deleting them would remove the explanation for figures employees can still see.',
  },
  {
    table: 'leave_generation_run_item',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'What a leave-generation run produced. THE TWELFTH TABLE — it arrived with 6e9a126e release two and every hand-written list missed it.',
  },
  {
    table: 'replacement_leave_request',
    column: 'leave_type_id',
    disposition: 'history',
    note: 'An employee-submitted replacement-leave claim. A request, not a setting.',
  },
  {
    table: 'benefit_period_snapshot',
    column: 'leave_type_id',
    disposition: 'history',
    noForeignKey: true,
    note: 'Which table the type gave an employee in a Job Grade period that has ended (7ee0135e, migration 10330). Written once and shown on the Profile as Benefit Effective.',
  },

  // ── config: deleted with the type, in this order ────────────────────────────────────────────────────
  {
    table: 'entitlement_eligibility_rule',
    column: 'template_lineage_id',
    disposition: 'config',
    viaTemplateLineage: true,
    note: 'Reached through the template lineage, NOT by a foreign key to leave_type. Must be deleted BEFORE entitlement_template or it is stranded.',
  },
  // 6e9a126e RELEASE THREE — `leave_policy` and `scheme_leave_entitlement` were REMOVED from this
  // list because migration 0405 drops the tables. This is not bookkeeping: core/admin.ts turns every
  // entry here into `delete from <table>` through sql.identifier, so a declaration naming a dropped
  // table makes deleteLeaveType throw `relation "leave_policy" does not exist` for EVERY leave type.
  // test/leave-type-referrers.test.ts compares this list against the LIVE foreign keys in BOTH
  // directions, which is what makes that impossible to forget rather than a silent lost guard.
  {
    table: 'entitlement_template',
    column: 'leave_type_id',
    disposition: 'config',
    note: 'The new entitlement layer (6e9a126e). Belongs to exactly one leave type.',
  },
  {
    table: 'leave_approval_policy',
    column: 'leave_type_id',
    disposition: 'config',
    note: 'Approval routing. This is what Special Leave had two of, and what made Delete fail at the last moment.',
  },
  {
    table: 'leave_shared_group_member',
    column: 'leave_type_id',
    disposition: 'config',
    note: 'Membership of a shared-balance group. Removing the type removes its membership, not the group.',
  },
  {
    table: 'leave_type_reason',
    column: 'leave_type_id',
    disposition: 'config',
    onDeleteCascade: true,
    note: 'The leave reasons ticked for the type (df384f3d, migration 10930). Removing the type removes its choice, never a reason: an application keeps the reason it recorded.',
  },

  {
    table: 'leave_type_schedule',
    column: 'leave_type_id',
    disposition: 'config',
    onDeleteCascade: true,
    note: 'When its leave is added by itself (dea9ee30, migration 11080). A setting: what the scheduler gave is in the ledger and in leave_generation_run_item, which refuse the delete.',
  },

  {
    table: 'leave_type_proration_rule',
    column: 'leave_type_id',
    disposition: 'config',
    onDeleteCascade: true,
    note: 'From which day it gives a joiner and a leaver a part of the year (80f9d462, migration 11170). A setting: the days it led to are in the ledger, which refuses the delete.',
  },

  // ── configVersions: every version goes with the type, for an administrator of all their companies ───
  {
    table: 'leave_approval_rule',
    column: 'leave_type_id',
    disposition: 'configVersions',
    note: 'A leave type approval priority rule (d2736b4c part 2, migration 8990): a change supersedes the old version and every version is kept while the type exists. How approvals of leave nobody ever applied for were routed is setup, so the versions go with the type and are written whole into its deletion record.',
  },

  // ── self: another type refers to this one, so the delete is refused ─────────────────────────────────
  {
    table: 'leave_type',
    column: 'balance_source_type_id',
    disposition: 'self',
    note: 'Another type draws its balance FROM this one (Caregiver Leave from Special Leave). The delete is refused until that is changed on the other type; deleting that type instead would be catastrophic.',
  },
];

/** The referrers that REFUSE a delete. */
export const historyReferrers = (): LeaveTypeRef[] =>
  LEAVE_TYPE_REFERRERS.filter((r) => r.disposition === 'history');

/** The referrers deleted with the type, in declaration order (children before parents). */
export const configReferrers = (): LeaveTypeRef[] =>
  LEAVE_TYPE_REFERRERS.filter((r) => r.disposition === 'config' || r.disposition === 'configVersions');
