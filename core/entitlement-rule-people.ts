/**
 * WHO ONE VERSION OF A TABLE'S SELECTION HOLDS, BESIDE ITS CONDITIONS (16282297, 1472380d).
 *
 * A selection (`entitlement_eligibility_rule`) holds everybody its `criteria` match, or the employees it names
 * (`entitlement_eligibility_member`, migration 10040). HR can take an employee out of either by choosing another table for them
 * (core/entitlement-overlap.ts): a row of `entitlement_eligibility_exclusion` (migration 11150) for that version, from a day on.
 * Only HR puts them back; a change of the employee's own details never does.
 *
 * ONE OWNER of both. The conditions themselves are `orgCriteriaPredicate`'s; every reader of "who is in this table" (the resolver
 * and with it Generate Entitlement, coverage, the overlap check, the selection panel, View list) adds `heldByRule` or the two reads
 * below and nothing of its own, so an employee who was taken out is out in all of them alike.
 *
 * NOTHING IS PAID WHERE NOBODY WAS TAKEN OUT. A rule read says whether its version has any such row (`takesOut`, in the same
 * statement), and only a rule that has some adds a condition or a read. A leave type without one is resolved by the statements,
 * and gives the answers, it had before.
 */
import { and, lte, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { entitlementEligibilityExclusion, entitlementEligibilityMember } from '../db/schema';

/** What of a rule decides who it holds beside its criteria. `takenOut`: this version has employees HR took out. Of a selection that is
 *  not stored yet (a table being created, core/entitlement-table-create.ts): `names`, the employees of its list, and `out` (45febbb2),
 *  a condition over the unaliased `employment`: HR leaves them out of its group. */
export type RulePeople = { id: string; selectionMode?: 'criteria' | 'named' | null; takenOut?: boolean; names?: readonly string[]; out?: SQL };

/** A column of a read of `entitlement_eligibility_rule` (unaliased): has HR taken anybody out of this version? */
export const takesOut: SQL<boolean> = sql<boolean>`exists (select 1 from entitlement_eligibility_exclusion tx where tx.rule_id = entitlement_eligibility_rule.id)`;

/** What a rule asks of the unaliased `employment` beside its criteria, written after them: ` and …`, or nothing. */
export const heldByRule = (rule: RulePeople, asOf: string): SQL => {
  const named =
    rule.selectionMode === 'named'
      ? rule.names
        ? sql` and ${anyUuid(sql`employment.id`, rule.names)}`
        : sql` and exists (select 1 from entitlement_eligibility_member cm where cm.rule_id = ${rule.id}::uuid and cm.employment_id = employment.id)`
      : sql``;
  const stored = rule.takenOut ? sql`${named} and not ${takenOutOf([rule.id], asOf)}` : named;
  return rule.out ? sql`${stored} and not ${rule.out}` : stored;
};

/** HR took this employee out of one of these rule versions, by `asOf`; without a day, by then or later. */
export const takenOutOf = (ruleIds: readonly string[], asOf?: string): SQL =>
  sql`exists (select 1 from entitlement_eligibility_exclusion ce where ${anyUuid(sql`ce.rule_id`, ruleIds)} and ce.employment_id = employment.id${asOf ? sql` and ce.valid_from <= ${asOf}::date` : sql``})`;

/**
 * Of `employmentIds`, the employees each NAMED rule lists: one statement, and none when no rule is named or the batch is empty.
 * The table is indexed on (tenant_id, employment_id) and unique on (rule_id, employment_id).
 */
export async function namedRuleMembersIn(tx: Tx, rules: readonly RulePeople[], employmentIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const namedIds = rules.filter((r) => r.selectionMode === 'named').map((r) => r.id);
  if (namedIds.length === 0 || employmentIds.length === 0) return out;
  for (const id of namedIds) out.set(id, []);
  const rows = await tx
    .select({ ruleId: entitlementEligibilityMember.ruleId, employmentId: entitlementEligibilityMember.employmentId })
    .from(entitlementEligibilityMember)
    // One bind parameter per list (ADR 0181 decision 5): one statement shape whatever the batch size.
    .where(and(anyUuid(entitlementEligibilityMember.ruleId, namedIds), anyUuid(entitlementEligibilityMember.employmentId, employmentIds)));
  for (const row of rows) out.get(row.ruleId)?.push(row.employmentId);
  return out;
}

/** One employee HR took out of one rule version. */
export type TakenOutRow = { ruleId: string; employmentId: string };

/** Of `employmentIds`, the employees taken out of each of these rules by `asOf`: one statement, and none when no rule has any. */
export async function takenOutIn(tx: Tx, rules: readonly RulePeople[], employmentIds: readonly string[], asOf: string): Promise<TakenOutRow[]> {
  const ruleIds = rules.filter((r) => r.takenOut).map((r) => r.id);
  if (ruleIds.length === 0 || employmentIds.length === 0) return [];
  return tx
    .select({ ruleId: entitlementEligibilityExclusion.ruleId, employmentId: entitlementEligibilityExclusion.employmentId })
    .from(entitlementEligibilityExclusion)
    .where(
      and(
        anyUuid(entitlementEligibilityExclusion.ruleId, ruleIds),
        anyUuid(entitlementEligibilityExclusion.employmentId, employmentIds),
        lte(entitlementEligibilityExclusion.validFrom, asOf),
      ),
    );
}

/** Rule version → the employees taken out of it, for the rules that have any. */
export function takenOutByRule(rows: readonly TakenOutRow[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const row of rows) {
    const known = out.get(row.ruleId);
    if (known) known.add(row.employmentId);
    else out.set(row.ruleId, new Set([row.employmentId]));
  }
  return out;
}

/**
 * A new version of a selection keeps the employees taken out of the versions it replaces, `except` the ones HR puts back: from its
 * first day, or from the later day they were to leave on. Of several versions the earliest day counts. `only`: these employees;
 * `after`: only those who leave after that day.
 */
export async function keepTakenOutTx(
  tx: Tx,
  p: { tenantId: string; fromRuleIds: readonly string[]; toRuleId: string; validFrom: string; except?: readonly string[]; only?: readonly string[] | null; after?: string },
): Promise<void> {
  if (p.fromRuleIds.length === 0) return;
  await tx.execute(sql`insert into entitlement_eligibility_exclusion (tenant_id, rule_id, employment_id, valid_from)
    select ${p.tenantId}::uuid, ${p.toRuleId}::uuid, kept.employment_id, greatest(min(kept.valid_from), ${p.validFrom}::date)
      from entitlement_eligibility_exclusion kept
     where ${anyUuid(sql`kept.rule_id`, p.fromRuleIds)}${p.except?.length ? sql` and not (${anyUuid(sql`kept.employment_id`, p.except)})` : sql``}
       ${p.only ? sql`and ${anyUuid(sql`kept.employment_id`, p.only)}` : sql``}${p.after ? sql` and kept.valid_from > ${p.after}::date` : sql``}
     group by kept.employment_id
    on conflict (rule_id, employment_id) do nothing`);
}

/**
 * 45febbb2: HR TAKES THESE EMPLOYEES OUT OF ONE VERSION OF A GROUP, from a day on. `who` is the group itself, over the unaliased
 * `employment`, with the administrator's companies: an id outside it writes nothing, so nobody is kept out of a group they were not
 * in. Who was to leave on a later day leaves on this one; a row is never changed, so the later one goes first. Two statements whatever
 * the number. Answers who is out now and was not before, for the audit history.
 */
export async function takeOutTx(
  tx: Tx,
  p: { tenantId: string; ruleId: string; employmentIds: readonly string[]; from: string; who: SQL },
): Promise<string[]> {
  if (p.employmentIds.length === 0) return [];
  const these = sql`${anyUuid(sql`employment.id`, p.employmentIds)} and ${p.who}`;
  await tx.execute(sql`delete from entitlement_eligibility_exclusion x using employment
    where x.rule_id = ${p.ruleId}::uuid and x.employment_id = employment.id and x.valid_from > ${p.from}::date and ${these}`);
  const rows = await tx.execute<{ id: string }>(sql`insert into entitlement_eligibility_exclusion (tenant_id, rule_id, employment_id, valid_from)
    select ${p.tenantId}::uuid, ${p.ruleId}::uuid, employment.id, ${p.from}::date from employment where ${these}
    on conflict (rule_id, employment_id) do nothing returning employment_id as id`);
  return Array.from(rows).map((r) => r.id).sort();
}
