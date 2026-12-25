/**
 * b3a88b4c · REPLACEMENT LEAVE FOLLOWS REPLACEMENT CREDIT ("Follow RL Credit").
 *
 * One switch on the Replacement Leave type (`leave_type.follow_replacement_credit`, migration 10670). While it is on:
 *   · the days of the type come only from approved replacement credits. No entitlement table, leave year opening, hire
 *     grant, recalculation, Leave Adjustment or import adds or removes any;
 *   · who sees the type and may apply for it follows each company's Replacement Credit assignment, or holding days
 *     already. The type's own "Who is eligible" conditions stay stored and unused.
 *
 * TWO OWNERS LIVE HERE, AND EVERY READER AND WRITER ASKS THEM.
 *   1. `followsReplacementCredit` — is the switch in force? The column AND the paid Replacement Credit add-on
 *      (`leaveCreditRegisterLive`). With the add-on off the switch rests and the type behaves as if it were off. Never
 *      branch on the column alone.
 *   2. `replacementLeaveAudienceTx` — which of these employees may see and use the type on a day? Every place that decides
 *      whether an employee may have a leave type calls it for a following type, so the web, the mobile app, Home, the
 *      assistant, an application on somebody's behalf, submit and edit give one answer. The company half is
 *      `mayAskCondition` (core/replacement-eligibility.ts), the condition the credit request itself and the "View list"
 *      count use; there is no second matcher.
 *
 * COST. An account whose Replacement Leave does not follow (every account until HR ticks the box) pays nothing: the readers
 * already select the leave types, and with no following type no query here runs. With one, the audience is two statements
 * whatever the number of employees and companies. Reads only: no lock is taken.
 *
 * IMPORTS. The leave engine, the readers, the entitlement tables and the credit register all call this file, so it imports
 * none of them.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { entitlementTemplate, leaveType, toilPolicy } from '../db/schema';
import { isModuleEnabled, resolveEntitlementsTx } from './entitlements';
import { leaveCreditRegisterLive } from './leave-credit-live';
import { mayAskCondition, type ReplacementRequestChoice } from './replacement-eligibility';

// ── 1 · Is the switch in force? ──────────────────────────────────────────────────────────────────────────────────────

/** The one column a leave type must be read with before anything decides about it. */
export type FollowingFact = { followReplacementCredit: boolean };

/** Is this type following Replacement Credit? The column and the add-on together. The add-on is asked only for a type with
 *  the column on, so a caller working on any other type reaches no entitlement question. */
export function followsReplacementCredit(type: FollowingFact | null | undefined, ctx: SessionContext): boolean {
  return type?.followReplacementCredit === true && leaveCreditRegisterLive(ctx);
}

/**
 * The same answer inside a transaction, for code a background run may reach.
 *
 * `leaveCreditRegisterLive` answers "not live" for a run whose context carries no module snapshot (`entitlementsExempt`),
 * because its other callers only switch refusals on. Here that answer would let a nightly run add table days to a type whose
 * days come from credits only. So for such a context the account's current snapshot is read, once, and only when a type has
 * the column on.
 */
export async function followsReplacementCreditTx(tx: Tx, ctx: SessionContext, type: FollowingFact | null | undefined): Promise<boolean> {
  if (type?.followReplacementCredit !== true) return false;
  if (ctx.entitlementsExempt === undefined) return leaveCreditRegisterLive(ctx);
  const fresh: SessionContext = {
    ...ctx,
    entitlements: await resolveEntitlementsTx(tx, ctx.tenantId),
    entitlementsExempt: undefined,
    entitlementsError: undefined,
  };
  return isModuleEnabled(fresh, 'toil');
}

const NONE: ReadonlySet<string> = new Set();

/** The ids of the following types among `types` (none, or the account's one Replacement Leave type). */
export async function followingLeaveTypeIdsTx(
  tx: Tx,
  ctx: SessionContext,
  types: readonly ({ id: string } & FollowingFact)[],
): Promise<ReadonlySet<string>> {
  const on = types.filter((t) => t.followReplacementCredit === true);
  if (on.length === 0 || !(await followsReplacementCreditTx(tx, ctx, on[0]))) return NONE;
  return new Set(on.map((t) => t.id));
}

/** The same for a writer that only knows the ids it is about to write. One read of the named types. */
export async function followingAmongTx(tx: Tx, ctx: SessionContext, leaveTypeIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (leaveTypeIds.length === 0) return NONE;
  const rows = await tx
    .select({ id: leaveType.id, followReplacementCredit: leaveType.followReplacementCredit })
    .from(leaveType)
    .where(and(eq(leaveType.followReplacementCredit, true), sql`${leaveType.id} = any(${uuidArrayParam([...new Set(leaveTypeIds)])})`));
  return followingLeaveTypeIdsTx(tx, ctx, rows);
}

// ── 2 · Who may see and use it? ──────────────────────────────────────────────────────────────────────────────────────

const POLICY_COLUMNS = {
  id: toilPolicy.id,
  companyId: toilPolicy.companyId,
  requestEligibility: toilPolicy.requestEligibility,
  requestSelectionMode: toilPolicy.requestSelectionMode,
  requestCriteria: toilPolicy.requestCriteria,
} as const;

/** (a) The company uses Replacement Credit, lets employees ask, and selects this employee. Over the UNALIASED table
 *  `employment`. Each branch starts with its own company, so an employee is only ever tested against their own. */
export function assignedCondition(policies: readonly ReplacementRequestChoice[], asOf: string): SQL {
  return policies.length === 0 ? sql`false` : sql`(${sql.join(policies.map((p) => mayAskCondition(p, asOf)), sql` or `)})`;
}

/** The days of the type in the employee's balance. `typeId` is an expression. */
const heldDays = (typeId: SQL): SQL => sql`coalesce((select sum(hl.days) from leave_ledger hl
  where hl.employment_id = employment.id and hl.leave_type_id = ${typeId}), 0)`;

/** (b) Days of the type are in the employee's balance: nobody loses a day they hold. */
const holdsDays = (typeId: SQL): SQL => sql`${heldDays(typeId)} <> 0`;

/** (c) A waiting or approved application of the type ends on or after the day: its owner keeps seeing it. */
const hasOpenLeave = (typeId: SQL, asOf: string): SQL => sql`exists (select 1 from leave_request hr
  where hr.employment_id = employment.id and hr.leave_type_id = ${typeId} and hr.status in ('pending', 'approved') and hr.end_date >= ${asOf}::date)`;

/** The whole question about one employee, (a), (b) or (c). Over the UNALIASED table `employment`. */
export function audienceCondition(policies: readonly ReplacementRequestChoice[], typeId: SQL, asOf: string): SQL {
  return sql`(${assignedCondition(policies, asOf)} or ${holdsDays(typeId)} or ${hasOpenLeave(typeId, asOf)})`;
}

/** The Replacement Credit settings of the companies in use that let their employees ask. A company that does not use it, or
 *  that keeps the request button off (owner decision D5), selects nobody. */
export async function askingPoliciesTx(tx: Tx, employmentIds?: readonly string[]): Promise<ReplacementRequestChoice[]> {
  return tx
    .select(POLICY_COLUMNS)
    .from(toilPolicy)
    .where(
      and(
        eq(toilPolicy.enabled, true),
        eq(toilPolicy.employeeRequestEnabled, true),
        employmentIds
          ? sql`${toilPolicy.companyId} in (select employment.company_id from employment where employment.id = any(${uuidArrayParam(employmentIds)}))`
          : undefined,
      ),
    )
    .orderBy(toilPolicy.id);
}

/** Who may see and use the following types: `has(leaveTypeId, employmentId)`. */
export type ReplacementLeaveAudience = { readonly typeIds: ReadonlySet<string>; has(leaveTypeId: string, employmentId: string): boolean };

const NOBODY: ReplacementLeaveAudience = { typeIds: NONE, has: () => false };

/**
 * WHICH OF THESE EMPLOYEES MAY SEE AND USE A FOLLOWING TYPE ON `asOf`: selected by their own company, or holding days, or
 * with an application that has not ended.
 *
 * Two statements for any number of employees and companies: the companies' settings, then one question over all the ids.
 * Row security applies to both, so an employee's own session answers about that employee and an administrator's about the
 * employees they may read.
 */
export async function replacementLeaveAudienceTx(
  tx: Tx,
  p: { leaveTypeIds: ReadonlySet<string>; employmentIds: readonly string[]; asOf: string },
): Promise<ReplacementLeaveAudience> {
  const employmentIds = [...new Set(p.employmentIds)];
  if (p.leaveTypeIds.size === 0 || employmentIds.length === 0) return { ...NOBODY, typeIds: p.leaveTypeIds };
  const policies = await askingPoliciesTx(tx, employmentIds);
  const rows = Array.from(
    await tx.execute<{ employment_id: string; leave_type_id: string }>(sql`
      select employment.id as employment_id, rl.id as leave_type_id
        from employment cross join unnest(${uuidArrayParam([...p.leaveTypeIds])}) as rl(id)
       where employment.id = any(${uuidArrayParam(employmentIds)})
         and ${audienceCondition(policies, sql`rl.id`, p.asOf)}`),
  );
  const found = new Set(rows.map((r) => `${r.leave_type_id}|${r.employment_id}`));
  return { typeIds: p.leaveTypeIds, has: (leaveTypeId, employmentId) => found.has(`${leaveTypeId}|${employmentId}`) };
}

/**
 * The reader's form: null when none of `types` follows, and then nothing was read and nothing changes. Otherwise the
 * audience, which answers for the types it names (`typeIds`); every other type keeps its own gate.
 */
export async function replacementLeaveAudienceForTypesTx(
  tx: Tx,
  ctx: SessionContext,
  types: readonly ({ id: string } & FollowingFact)[],
  employmentIds: readonly string[],
  asOf: string,
): Promise<ReplacementLeaveAudience | null> {
  const typeIds = await followingLeaveTypeIdsTx(tx, ctx, types);
  return typeIds.size === 0 ? null : replacementLeaveAudienceTx(tx, { leaveTypeIds: typeIds, employmentIds, asOf });
}

/** Reads the audience of a list of employees once, on the transaction of whoever asks first; later callers share it. */
export type ReplacementLeaveAudienceReader = (tx: Tx, leaveTypeIds: ReadonlySet<string>, asOf: string) => Promise<ReplacementLeaveAudience>;

/** For a caller that answers one employee at a time over a known list: the whole list is read by the first question, and
 *  nothing is read if nobody asks. One per response, for one session. */
export function sharedReplacementLeaveAudience(employmentIds: readonly string[]): ReplacementLeaveAudienceReader {
  let read: Promise<ReplacementLeaveAudience> | undefined;
  return (tx, leaveTypeIds, asOf) => (read ??= replacementLeaveAudienceTx(tx, { leaveTypeIds, employmentIds, asOf }));
}

/** One gate for one type: a following type answers with the audience, any other with its own rule. */
export function maySeeLeaveType(
  audience: ReplacementLeaveAudience | null,
  type: { id: string },
  employmentId: string,
  ownRule: () => boolean,
): boolean {
  return audience?.typeIds.has(type.id) ? audience.has(type.id, employmentId) : ownRule();
}

export type FollowCounts = {
  /** Selected by their company's Replacement Credit assignment, and in how many companies. */
  eligible: number;
  eligibleCompanies: number;
  /** Not selected, and keeping the type: they hold days of it, or have an application that has not ended. */
  keeping: number;
  /** Holding more days than their credits in force: days that came from somewhere else. They stay (owner decision D3). */
  otherDays: number;
};

/** What ticking the box means for the employees of `population`, in numbers. One statement for all of them. */
export async function followCountsTx(
  tx: Tx,
  p: { leaveTypeId: string; policies: readonly ReplacementRequestChoice[]; population: SQL; asOf: string },
): Promise<FollowCounts> {
  const typeId = sql`${p.leaveTypeId}::uuid`;
  const [n] = Array.from(
    await tx.execute<{ eligible: number; companies: number; keeping: number; other_days: number }>(sql`
      with staff as materialized (
        select employment.company_id,
               ${assignedCondition(p.policies, p.asOf)} as assigned,
               ${hasOpenLeave(typeId, p.asOf)} as applied,
               ${heldDays(typeId)} as held,
               coalesce((select sum(ta.days_credited - ta.days_taken) from toil_accrual ta
                 where ta.employment_id = employment.id and ta.status = 'active'), 0) as credits
          from employment where ${p.population})
      select count(*) filter (where assigned)::int as eligible,
             count(distinct company_id) filter (where assigned)::int as companies,
             count(*) filter (where not assigned and (held <> 0 or applied))::int as keeping,
             count(*) filter (where held > credits)::int as other_days
        from staff`),
  );
  return {
    eligible: Number(n?.eligible ?? 0),
    eligibleCompanies: Number(n?.companies ?? 0),
    keeping: Number(n?.keeping ?? 0),
    otherDays: Number(n?.other_days ?? 0),
  };
}

/** True when the account's Replacement Leave follows Replacement Credit and no company uses Replacement Credit: nobody can
 *  get a day of it. The one thing Leave Balance Health asks of a following type. Reads nothing when no type follows. */
export async function followingWithoutCompany(ctx: SessionContext, types: readonly FollowingFact[]): Promise<boolean> {
  if (!types.some((type) => followsReplacementCredit(type, ctx))) return false;
  return withTenant(ctx, async (tx) => {
    const [used] = await tx.select({ companyId: toilPolicy.companyId }).from(toilPolicy).where(eq(toilPolicy.enabled, true)).limit(1);
    return !used;
  });
}

// ── 3 · What the switch refuses ──────────────────────────────────────────────────────────────────────────────────────

export type FollowRefusal =
  /** The type the credits are added to is another one, or this is not Replacement Leave at all. */
  | 'not_replacement_leave'
  /** The account does not have the Replacement Credit add-on (owner decision D6). */
  | 'module_off'
  /** An entitlement table for the type is in force, or starts later (owner decision D2). `tables` names them. */
  | 'entitlement_table'
  /** The type is given per event, or its balance is shared with another type. */
  | 'leave_cycle'
  | 'balance_source'
  /** Something tried to give the type days, or a table, while it follows. */
  | 'days_from_credits_only';

/** A refusal of this feature, with a closed reason the screens translate. The message is the English fallback. */
export class ReplacementLeaveLinkError extends Error {
  constructor(
    readonly reason: FollowRefusal,
    message: string,
    readonly tables: readonly FollowBlockingTable[] = [],
  ) {
    super(message);
    this.name = 'ReplacementLeaveLinkError';
  }
}

export const DAYS_FROM_CREDITS_ONLY =
  'Replacement Leave follows Replacement Credit, so its days come only from approved Replacement Credits. Add or reverse a credit on Leave Config › Replacement Credit instead.';

/** The same refusal on one line of an import file. */
export const IMPORT_REFUSED_FOLLOWS_CREDIT =
  'Replacement Leave follows Replacement Credit, so its days cannot be imported. Add a credit on Leave Config › Replacement Credit.';

/**
 * Refuse a write that would give a following type days, or a source of days, other than an approved credit. For the writers
 * of entitlement tables and their rules. The caller holds the leave configuration lock, which the switch's own writer takes
 * too, so a table and the switch can never pass each other.
 */
export async function assertDaysNotFromCreditsOnlyTx(tx: Tx, ctx: SessionContext, leaveTypeIds: readonly (string | null | undefined)[]): Promise<void> {
  const ids = leaveTypeIds.filter((id): id is string => typeof id === 'string' && id !== '');
  if ((await followingAmongTx(tx, ctx, ids)).size > 0) throw new ReplacementLeaveLinkError('days_from_credits_only', DAYS_FROM_CREDITS_ONLY);
}

export type FollowBlockingTable = { lineageId: string; name: string };

/** The entitlement tables, among the versions of ONE leave type's tables, that are in force on `today` or start later: a
 *  version whose end date (exclusive) has not come. An ended table blocks nothing. One line per table, under its latest
 *  version's name. Pure: the leave type's page asks it over the tables it already holds. */
export function followBlockingTables(
  versions: readonly { lineageId: string; name: string; validFrom: string; validTo: string | null }[],
  today: string,
): FollowBlockingTable[] {
  const latest = new Map<string, { name: string; validFrom: string }>();
  for (const v of versions) {
    if (v.validTo !== null && v.validTo <= today) continue;
    const known = latest.get(v.lineageId);
    if (!known || known.validFrom < v.validFrom) latest.set(v.lineageId, v);
  }
  return [...latest].map(([lineageId, v]) => ({ lineageId, name: v.name })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function followBlockingTablesTx(tx: Tx, leaveTypeId: string, today: string): Promise<FollowBlockingTable[]> {
  return followBlockingTables(
    await tx
      .select({
        lineageId: entitlementTemplate.lineageId,
        name: entitlementTemplate.name,
        validFrom: entitlementTemplate.validFrom,
        validTo: entitlementTemplate.validTo,
      })
      .from(entitlementTemplate)
      .where(eq(entitlementTemplate.leaveTypeId, leaveTypeId)),
    today,
  );
}
