/**
 * 470dbc9d — EVERYBODY THE ENTITLEMENT TABLES OF SOME LEAVE TYPES HOLD: who a Generate Entitlement run for "All employees in the
 * entitlement tables" is made for. Reached through core/leave-generation.ts and core/leave-generation-list.ts, which ask it for the
 * list in step 2 and again, on the server, when the run starts.
 *
 * NO SECOND ANSWER TO "WHO IS IN A TABLE". An employee is in a table of a leave type on a day exactly when the resolver the engine uses
 * (`buildTemplateEntitlementResolver`, core/entitlement-template.ts) finds one for them that day, with today's Job Grade or with
 * the one kept until a Leave Benefit Date. Every condition here is that resolver's own: `orgCriteriaPredicate` for the criteria,
 * `heldByRule` for the people named and taken out (core/entitlement-rule-people.ts), `selectedByGrade` for the grade, the only table
 * of a type without any selection, and the default table. test/470dbc9d-tables-run-db.test.ts holds the two against each other for
 * every employee. The resolver answers for employees it is given; this asks the inverse, in one statement.
 *
 * COST. Two small reads of the configuration, whatever the number of employees, then one statement over the employees, which reads
 * each once for each day. A day on which a leave type's table is everybody's asks nothing about anybody.
 */
import { inArray, isNull, and, asc, eq, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { entitlementEligibilityRule, entitlementTemplate, leaveType } from '../db/schema';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import {
  carriedPersonal,
  carriedPlacements,
  eligibilityRuleColumns,
  eligibilityRuleOf,
  keptGradeJoin,
  ownRows,
  readsPlacement,
  selectedByGrade,
} from './entitlement-coverage';
import { heldByRule } from './entitlement-rule-people';
import { narrowedOrgCriteriaAxes, orgCriteriaPredicate } from './org-criteria';

export type InEntitlementTables = {
  /** Everybody in a table of one of the leave types on one of the days, in the order of their ids. */
  employmentIds: string[];
  /** Employed on the last of the days and in no table of any of the leave types. */
  outside: number;
  /** The leave type whose list shows them: the first by name that has a table, or the first. Null when the run has no leave type. */
  leaveType: { id: string; name: string } | null;
};

type Spell = { validFrom: string; validTo: string | null };
const inForce = (on: string) => (row: Spell) => row.validFrom <= on && (row.validTo === null || row.validTo > on);

/** `leaveTypeIds` empty is every leave type in use, as it is for the run. `dates` in calendar order. */
export async function employmentsInEntitlementTablesTx(
  tx: Tx,
  p: { leaveTypeIds: readonly string[]; dates: readonly string[]; withinCompanies?: string[] },
): Promise<InEntitlementTables> {
  const dates = [...new Set(p.dates)];
  const versions = await tx
    .select({
      leaveTypeId: leaveType.id,
      name: leaveType.name,
      entitlementType: leaveType.entitlementType,
      defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
      lineageId: entitlementTemplate.lineageId,
      validFrom: entitlementTemplate.validFrom,
      validTo: entitlementTemplate.validTo,
    })
    .from(leaveType)
    .leftJoin(entitlementTemplate, eq(entitlementTemplate.leaveTypeId, leaveType.id))
    .where(and(isNull(leaveType.archivedAt), p.leaveTypeIds.length ? inArray(leaveType.id, [...p.leaveTypeIds]) : undefined))
    .orderBy(asc(leaveType.name), asc(leaveType.id));

  // A No Balance type keeps its tables and gives nobody days from them (ea12f4c1), so to the resolver it has none.
  const types = new Map<string, { id: string; name: string; defaultLineageId: string | null; tables: ({ lineageId: string } & Spell)[] }>();
  for (const v of versions) {
    if (leaveTypeHasNoBalance(v)) continue;
    const type = types.get(v.leaveTypeId) ?? { id: v.leaveTypeId, name: v.name, defaultLineageId: v.defaultLineageId, tables: [] };
    types.set(v.leaveTypeId, type);
    if (v.lineageId !== null && v.validFrom !== null) type.tables.push({ lineageId: v.lineageId, validFrom: v.validFrom, validTo: v.validTo });
  }
  const typeOf = new Map([...types.values()].flatMap((type) => type.tables.map((table) => [table.lineageId, type.id] as const)));
  // The selections of those tables, a stopped table's included: one in force still says "HR chose who gets what", so the only table
  // left is then not everybody's (r193).
  const rules = typeOf.size === 0 ? [] : (
    await tx
      .select(eligibilityRuleColumns)
      .from(entitlementEligibilityRule)
      .where(inArray(entitlementEligibilityRule.templateLineageId, [...typeOf.keys()]))
      .orderBy(asc(entitlementEligibilityRule.createdAt), asc(entitlementEligibilityRule.id))
  ).map(eligibilityRuleOf);

  const heldOn = (on: string): SQL => {
    const held: SQL[] = [];
    const fields = new Set<string>();
    const rulesNow = rules.filter(inForce(on));
    for (const type of types.values()) {
      const tables = new Set(type.tables.filter(inForce(on)).map((table) => table.lineageId));
      if (tables.size === 0) continue;
      const own = rulesNow.filter((rule) => typeOf.get(rule.templateLineageId) === type.id);
      const everybody = (type.defaultLineageId !== null && tables.has(type.defaultLineageId)) || (tables.size === 1 && own.length === 0);
      if (everybody) return everyoneOn(on, p.withinCompanies);
      for (const rule of own.filter((r) => tables.has(r.templateLineageId))) {
        for (const field of narrowedOrgCriteriaAxes(rule.criteria)) fields.add(field);
        const grade = selectedByGrade(rule.criteria);
        held.push(sql`((${grade.today} or ${grade.kept}) and ${orgCriteriaPredicate({ criteria: { ...rule.criteria, gradeIds: undefined }, asOf: on })}${heldByRule(rule, on)})`);
      }
    }
    if (held.length === 0) return nobodyOn(on, p.withinCompanies);
    const personal = carriedPersonal(fields);
    const byGrade = fields.has('gradeIds');
    const carried = [
      sql`employment.*`,
      ...personal,
      ...(readsPlacement(fields) ? [carriedPlacements(on)] : []),
      ...(byGrade ? [sql`kept_table.kept_grade_id as coverage_kept_grade`] : []),
    ];
    return sql`select employment.id, h.inside from (select ${sql.join(carried, sql`, `)}
        from employment ${personal.length ? sql`join person ep on ep.id = employment.person_id` : sql``} ${byGrade ? keptGradeJoin(on) : sql``}
       where ${orgCriteriaPredicate({ criteria: {}, asOf: on, withinCompanies: p.withinCompanies })}) as employment
      cross join lateral (${ownRows(fields)}select coalesce(${sql.join(held, sql` or `)}, false) as inside limit 1) h`;
  };

  const last = dates[dates.length - 1];
  const [row] = await tx.execute<{ ids: string[]; outside: number }>(sql`with held as (
      select x.id, bool_or(x.inside) as inside, bool_or(x.late) as late
        from (${sql.join(dates.map((on) => sql`select d.id, d.inside, ${on === last}::boolean as late from (${heldOn(on)}) d`), sql` union all `)}) x
       group by x.id)
    select coalesce(json_agg(id order by id) filter (where inside), '[]'::json) as ids, (count(*) filter (where late and not inside))::int as outside from held`);
  const listed = [...types.values()];
  const first = listed.find((type) => type.tables.some(inForce(last))) ?? listed[0];
  return { employmentIds: row?.ids ?? [], outside: row?.outside ?? 0, leaveType: first ? { id: first.id, name: first.name } : null };
}

const employedOn = (on: string, withinCompanies: string[] | undefined, inside: boolean): SQL =>
  sql`select employment.id, ${inside}::boolean as inside from employment where ${orgCriteriaPredicate({ criteria: {}, asOf: on, withinCompanies })}`;
const everyoneOn = (on: string, withinCompanies?: string[]) => employedOn(on, withinCompanies, true);
const nobodyOn = (on: string, withinCompanies?: string[]) => employedOn(on, withinCompanies, false);
