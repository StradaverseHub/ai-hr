/**
 * 4a310717 — WHAT SAVING THIS SELECTION WOULD DO, read before it is saved: the figures over the Select Eligible Employees
 * panel (chosen, already in another table, joining, leaving, without a table), each employee's table today and after, and one
 * page of the list, for one entitlement table and the choice HR has made but not saved.
 *
 * ADVICE, NOT AUTHORITY. The save refuses on its own reading (`assertNoEntitlementTableOverlapTx`, core/entitlement-selection.ts).
 *
 * NOT A SECOND RANKING. Who has which table is worked out as core/entitlement-coverage.ts works it out for the coverage list:
 * the same rules, the same order (`rankSelections`), the same only table and default table, the same kept Job Grade. "Before" is
 * the configuration as stored, "after" the same one with this table's open rule(s) replaced by the choice, both on the day the
 * save would take effect, both for the same employees. test/entitlement-selection-check-4a310717.test.ts holds both against
 * `buildTemplateEntitlementResolver`, before and after the real save, for every employee.
 *
 * COST. Three small reads of the configuration, then ONE statement, whatever the number of tables, companies and employees.
 * Employment is read once, into `emp`, within the administrator's companies, with each employee's own assignments and details
 * beside them, so the rules are asked of those few rows and of no table. The next pages of the list skip the figures.
 */
import { createHash } from 'node:crypto';
import { asc, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { entitlementEligibilityRule, leaveType } from '../db/schema';
import { entitlementEditMode } from '../lib/entitlement-edit-mode';
import { NEW_TABLE_ID } from '../lib/entitlement-table-draft';
import {
  EmployeeSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_PAGE,
  SELECTION_UUID,
  activeOn,
  selectionFilterCondition,
  selectionTickedCondition,
  type SelectionCursor,
  type SelectionFilter,
  type SelectionOp,
} from './employee-selection';
import {
  carriedPersonal,
  carriedPlacements,
  coverageConfigOf,
  eligibilityRuleColumns,
  eligibilityRuleOf,
  isSelecting,
  keptGradeJoin,
  ownRows,
  readsPlacement,
  selectedByGrade,
  type CoverageConfig,
  type CoverageTypeRow,
} from './entitlement-coverage';
import { heldByRule, takenOutOf } from './entitlement-rule-people';
import { listEntitlementTemplatesTx, seedCarryColumns, type EligibilityRuleRow, type EntitlementTemplateRow } from './entitlement-template';
import { tableCarryFromRules, type TableCarry } from './leave-table-carry';
import { narrowedOrgCriteriaAxes, orgCriteriaPredicate, type OrgCriteria } from './org-criteria';

// ── The answer ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Which employees the panel's list shows. 'matching': everyone the filters and the search leave. 'group' (45febbb2): everyone the
 *  group's own filters match, the ones HR unticked included, so an employee stays in the list when their tick goes. The others are the
 *  figures; 'losing' is the part of 'noTable' that has a table today; 'takenOut': the employees HR took out of this table (1472380d),
 *  or is taking out of its group with this choice. */
export const SELECTION_VIEWS = ['matching', 'group', 'chosen', 'inOther', 'joining', 'leaving', 'noTable', 'losing', 'takenOut'] as const;
export type SelectionView = (typeof SELECTION_VIEWS)[number];

/** Employees one read lists at most: after a tick the panel asks again for as many rows as it shows, so the list keeps its place. */
export const SELECTION_ROWS_MAX = 500;

export type SelectionTableRef = { lineageId: string; name: string };

export type SelectionCheckRow = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  jobGrade: string | null;
  /** Chosen, with the changes not saved yet. */
  selected: boolean;
  /** The table they have on `asOf` as things are stored, and the one they would have. Null: none. */
  tableNow: SelectionTableRef | null;
  tableAfter: SelectionTableRef | null;
  /** Another table, not the default one, whose selection holds them: chosen here as well, they would be in two tables. */
  other: SelectionTableRef | null;
  /** 1472380d — HR took them out of this table, from that day on, and the choice puts them back or not. Absent for everybody else. */
  takenOut?: { from: string; puttingBack: boolean };
  /** 45febbb2 — by group only: the group's filters match them, so their tick can be set. Absent for everybody else. */
  inGroup?: true;
};

export type SelectionCheckTable = SelectionTableRef & { before: number; after: number; joining: number; leaving: number };

export type EntitlementSelectionCheck = {
  /** The day the save would take effect, and every figure's day: today, or the table's first day when it starts later. */
  asOf: string;
  startsLater: boolean;
  /** The configuration these figures were read from; the save refuses when it is no longer this one (`selectionBasis`). */
  basis: string;
  chosen: number;
  inOther: { employees: number; tables: (SelectionTableRef & { employees: number })[] };
  joining: number;
  /** Where the employees who leave this table would go; `table: null` is no table at all. */
  leaving: { employees: number; to: { table: SelectionTableRef | null; employees: number }[] };
  withoutTable: { before: number; after: number; joining: number; leaving: number };
  /** Every table of the leave type in force on `asOf`, in the order the table list shows them. */
  tables: SelectionCheckTable[];
  /** Another table that starts after `asOf` (the latest), and how many employees would then be in two tables. */
  later: (SelectionTableRef & { startsOn: string; employees: number }) | null;
  /** 1472380d — of the employees HR took out of this table: how many stay out with the choice, and how many it puts back. For a
   *  group only (a list of names shows them without a tick), and absent when nobody was. 45febbb2: with the ones it takes out now. */
  takenOut?: { staying: number; puttingBack: number };
  /** Why this administrator cannot save it whatever is chosen: no company named by an administrator of some companies only, or
   *  employees or companies they do not manage. */
  refusal: 'company_needed' | 'out_of_scope' | null;
  /** Every figure and name is of the companies this administrator manages, not of the whole group. */
  someCompaniesOnly: boolean;
};

export type EntitlementSelectionPage = {
  rows: SelectionCheckRow[];
  more: boolean;
  /** Employees of the view, exact. Null on the next pages, which only read rows. */
  matching: number | null;
  /** 45febbb2 — whom "Deselect All" and "Select All" concern: of everybody the filters and the search find (in a group: of its own
   *  employees), how many are chosen, and how many would be. By name the second leaves out the employees of another table. */
  ticks: { selected: number; selectable: number } | null;
  check: EntitlementSelectionCheck | null;
};

/** 1472380d — who of the employees HR took out of this table comes back into its group: everybody, or these. */
export type PutBack = 'all' | string[];

/** 45febbb2 — what the choice changes about single employees of a group. `takeOut`: these are left out of it, whatever `putBack` says. */
export type GroupChanges = { putBack?: PutBack; takeOut?: readonly string[] };

/** The choice in the panel, checked and cleaned. */
export type SelectionProposal =
  | ({ mode: 'criteria'; criteria: OrgCriteria; everyone: boolean } & GroupChanges)
  | { mode: 'named'; ops: SelectionOp[] };

// ── The leave type's configuration ───────────────────────────────────────────────────────────────────────────────────

type SetupRule = EligibilityRuleRow & { members: string | null; excluded: string | null };
export type SelectionSetup = {
  templateLineageId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  today: string;
  type: CoverageTypeRow;
  /** 10581fd1 — the carry forward a new table of the leave type starts with. */
  typeCarry: TableCarry;
  /** This administrator manages the whole group (the rule table's own write policy asks, 0409). */
  groupAdmin: boolean;
  /** Versions of every table of the type, and rules naming one, that have not ended by today. */
  versions: EntitlementTemplateRow[];
  rules: SetupRule[];
  /** 1472380d — the table is being created: this is what it will be, and `versions` does not have it. */
  unsaved?: EntitlementTemplateRow;
};

const inForceOn = (day: string) => (x: { validFrom: string; validTo: string | null }) => x.validFrom <= day && (x.validTo === null || x.validTo > day);

/** Three reads: the leave type, its tables, their selections. Null when the table does not exist. */
export async function selectionSetupTx(tx: Tx, ctx: SessionContext, p: { templateLineageId: string; today: string }): Promise<SelectionSetup | null> {
  const setup = await leaveTypeSelectionsTx(tx, ctx, {
    leaveType: sql`${leaveType.id} = (select t.leave_type_id from entitlement_template t where t.lineage_id = ${p.templateLineageId}::uuid limit 1)`,
    today: p.today,
  });
  return setup && { ...setup, templateLineageId: p.templateLineageId };
}

/** The same reads for a whole leave type (the overlap panel, core/entitlement-overlap.ts). */
export type LeaveTypeSelections = Omit<SelectionSetup, 'templateLineageId' | 'unsaved'>;

/** The same for a table that is being created (1472380d): nobody is in it, and it is no table of the leave type yet. */
export function newTableSetup(setup: LeaveTypeSelections, p: { name: string; validFrom: string }): SelectionSetup & { unsaved: EntitlementTemplateRow } {
  const unsaved = { id: NEW_TABLE_ID, lineageId: NEW_TABLE_ID, leaveTypeId: setup.leaveTypeId, name: p.name, serviceBands: [], carry: null, validFrom: p.validFrom, validTo: null, createdAt: new Date() };
  return { ...setup, templateLineageId: NEW_TABLE_ID, unsaved };
}

/** The leave type with the table that is being created in it. */
export const withUnsaved = (setup: SelectionSetup): SelectionSetup => (setup.unsaved ? { ...setup, versions: [...setup.versions, setup.unsaved], unsaved: undefined } : setup);

export async function leaveTypeSelectionsTx(tx: Tx, ctx: SessionContext, p: { leaveType: SQL; today: string }): Promise<LeaveTypeSelections | null> {
  const [type] = await tx
    .select({
      id: leaveType.id,
      name: leaveType.name,
      eligibility: leaveType.eligibility,
      probation: leaveType.probationEligibility,
      defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
      groupAdmin: sql<boolean>`(select app.is_group_admin())`,
      carry: seedCarryColumns,
    })
    .from(leaveType)
    .where(p.leaveType)
    .limit(1);
  if (!type) return null;
  const versions = await listEntitlementTemplatesTx(tx, ctx, { leaveTypeId: type.id });
  const rules = await tx
    .select({
      ...eligibilityRuleColumns,
      members: sql<string | null>`(select md5(string_agg(m.employment_id::text, ',' order by m.employment_id))
        from entitlement_eligibility_member m where m.rule_id = entitlement_eligibility_rule.id)`,
      excluded: sql<string | null>`(select md5(string_agg(x.employment_id::text || x.valid_from, ',' order by x.employment_id))
        from entitlement_eligibility_exclusion x where x.rule_id = entitlement_eligibility_rule.id)`,
    })
    .from(entitlementEligibilityRule)
    .where(
      sql`(${entitlementEligibilityRule.validTo} is null or ${entitlementEligibilityRule.validTo} > ${p.today}::date)
        and ${entitlementEligibilityRule.templateLineageId} in (select t.lineage_id from entitlement_template t where t.leave_type_id = ${type.id}::uuid)`,
    )
    .orderBy(asc(entitlementEligibilityRule.createdAt), asc(entitlementEligibilityRule.id));
  return {
    today: p.today,
    leaveTypeId: type.id,
    leaveTypeName: type.name,
    type,
    typeCarry: tableCarryFromRules(type.carry),
    groupAdmin: type.groupAdmin === true,
    versions: versions.filter((v) => v.validTo === null || v.validTo > p.today),
    rules: rules.map((r) => ({ ...eligibilityRuleOf(r), members: r.members, excluded: r.excluded })),
  };
}

export const configOn = (setup: LeaveTypeSelections, asOf: string, rules: readonly EligibilityRuleRow[] = setup.rules): CoverageConfig =>
  coverageConfigOf({ leaveTypeId: setup.leaveTypeId, asOf }, setup.type, setup.versions.filter(inForceOn(asOf)), rules.filter(inForceOn(asOf)));

/**
 * WHAT THE PANEL'S FIGURES REST ON, as one short text: the leave type's tables, its default table, and every selection with the
 * employees it names or leaves out. The panel sends it back with Save Selection, and a save on another basis is refused.
 */
export function selectionBasis(setup: LeaveTypeSelections): string {
  const parts = {
    fallback: setup.type.defaultLineageId,
    tables: setup.versions.map((v) => [v.lineageId, v.validFrom, v.validTo]).sort((a, b) => (String(a) < String(b) ? -1 : 1)),
    selections: setup.rules.map((r) => [r.id, r.templateLineageId, r.selectionMode, r.validFrom, r.validTo, r.criteria, r.members, r.excluded]),
  };
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}

export type SelectionMoment = {
  /** The day the save takes effect. */
  effective: string;
  name: string;
  /** This table's selection today; the save replaces it. A legacy table may have more, which the save stops (`extras`). */
  primary: EligibilityRuleRow | null;
  extras: EligibilityRuleRow[];
  editMode: 'created' | 'in-place' | 'supersede';
};

/** When a save of this table's selection takes effect and what it replaces. Null: the table is stopped. */
export function selectionMoment(setup: SelectionSetup): SelectionMoment | null {
  const { today } = setup;
  const versions = withUnsaved(setup)
    .versions.filter((v) => v.lineageId === setup.templateLineageId)
    .sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1));
  if (versions.length === 0) return null;
  const opens = versions[0].validFrom > today ? versions[0].validFrom : today;
  const [primary = null, ...extras] = setup.rules.filter((r) => r.templateLineageId === setup.templateLineageId && r.validTo === null);
  const effective = primary && primary.validFrom > opens ? primary.validFrom : opens;
  if (!versions.some(inForceOn(effective))) return null;
  const editMode = !primary
    ? 'created'
    : entitlementEditMode({ openValidFrom: primary.validFrom, newValidFrom: effective, today }) === 'in-place'
      ? 'in-place'
      : 'supersede';
  return { effective, name: versions[0].name, primary, extras, editMode };
}

// ── Conditions over the unaliased `employment` ───────────────────────────────────────────────────────────────────────

/** The employees a table names: members of its open named rule version(s), without the ones HR took out by `asOf`. */
export function tableMembersCondition(templateLineageId: string, asOf: string): SQL {
  return sql`exists (
    select 1 from entitlement_eligibility_member sm
      join entitlement_eligibility_rule sr on sr.id = sm.rule_id
     where sr.template_lineage_id = ${templateLineageId}::uuid and sr.valid_to is null and sr.selection_mode = 'named'
       and sm.employment_id = employment.id
       and not exists (select 1 from entitlement_eligibility_exclusion sx
         where sx.rule_id = sm.rule_id and sx.employment_id = sm.employment_id and sx.valid_from <= ${asOf}::date))`;
}

/** The employees HR took out of a table's open selection(s) by `asOf` (45febbb2). */
const tableTakenOutCondition = (templateLineageId: string, asOf: string): SQL => sql`exists (
    select 1 from entitlement_eligibility_exclusion sx join entitlement_eligibility_rule sr on sr.id = sx.rule_id
     where sr.template_lineage_id = ${templateLineageId}::uuid and sr.valid_to is null and sx.employment_id = employment.id and sx.valid_from <= ${asOf}::date)`;

/** Ticked, after the panel's pending changes. `takenElsewhere`: what "tick all matching" passes over. */
export function selectedCondition(templateLineageId: string, ops: readonly SelectionOp[], asOf: string, takenElsewhere?: SQL): SQL {
  const membersOf = (lineageId: string) => tableMembersCondition(lineageId, asOf);
  return selectionTickedCondition(membersOf(templateLineageId), ops, asOf, { takenElsewhere, membersOf, takenOut: tableTakenOutCondition(templateLineageId, asOf) });
}

/** One of these tables names an employee outside the companies this administrator may view. */
export function namesOutsideScope(templateLineageIds: readonly string[]): SQL<boolean> {
  return sql<boolean>`exists (select 1
    from entitlement_eligibility_member om join entitlement_eligibility_rule orr on orr.id = om.rule_id
   where orr.template_lineage_id = any(${uuidArrayParam(templateLineageIds)}) and orr.valid_to is null and orr.selection_mode = 'named'
     and not exists (select 1 from employment where employment.id = om.employment_id and ${IN_WORKFORCE_SCOPE}))`;
}

export const copiedTables = (ops: readonly SelectionOp[]): string[] => ops.flatMap((op) => (op.kind === 'addFromTable' ? [op.templateLineageId] : []));

/**
 * A company of these, or of `chosen` (a query giving company ids), that this administrator does not manage: the rule table's own
 * write policy (0409) would refuse it. The companies of the administrator's role are read once (7760), whatever the number asked.
 */
export const outsideCompanies = (companyIds: readonly string[], chosen?: SQL): SQL<boolean> => sql<boolean>`exists (${companiesOutside(companyIds, chosen)})`;

/** The same companies as a list, for a caller that has to say which selections they belong to. */
export function companiesOutside(companyIds: readonly string[], chosen?: SQL): SQL {
  if (companyIds.some((id) => !SELECTION_UUID.test(id))) throw new EmployeeSelectionError('invalid', 'Choose valid companies.');
  return sql`with managed as materialized (select app.employment_admin_maps(true) -> 'a' as companies)
    select c.id from managed, (select unnest(${uuidArrayParam(companyIds)}) as id${chosen ? sql` union ${chosen}` : sql``}) c
     where managed.companies -> 'all' is null and managed.companies -> 'ids' -> c.id::text is null`;
}

/**
 * May this administrator write what the save replaces? The rule table's own policy (0409) asks it of a rule that is closed, and
 * says it in database words; asked here first, for a rule changed in place as well, so an administrator of one company never
 * empties a table for employees the figures cannot show them. `everywhere`: a replaced selection names no company at all.
 */
export function replacedReach(moment: SelectionMoment): { companyIds: string[]; everywhere: boolean } {
  const named = [moment.primary, ...moment.extras].flatMap((r) => (r ? [(r.criteria.companyIds ?? []).filter(Boolean)] : []));
  return { companyIds: [...new Set(named.flat())], everywhere: named.some((ids) => ids.length === 0) };
}

/** The rules that put an employee in ANOTHER table: every one in force on `config`'s day but this table's and the default
 *  table's. None for the default table itself, which is a fallback and in nobody's way. */
function otherSelections(config: CoverageConfig, templateLineageId: string): EligibilityRuleRow[] {
  if (config.defaultLineageId === templateLineageId) return [];
  return config.ranked.filter((r) => r.templateLineageId !== templateLineageId && isSelecting(config, r));
}

/** 1472380d — "Tick all matching" passes over the employees another table has, because the save would refuse them. A table that is
 *  being created takes them as well: before the creation HR chooses, for each of them, which table they follow. */
const passesOver = (templateLineageId: string): boolean => templateLineageId !== NEW_TABLE_ID;

/** What "Tick all matching" passes over: in another table on the save's day, over the unaliased `employment`; undefined when that is
 *  nobody. */
export function takenElsewhereCondition(setup: SelectionSetup, asOf: string): SQL | undefined {
  if (!passesOver(setup.templateLineageId)) return undefined;
  const others = otherSelections(configOn(setup, asOf), setup.templateLineageId);
  // A rule asking for a detail an employee does not have answers null, which is not "taken".
  return others.length ? sql`coalesce(${sql.join(others.map((r) => holds(r, asOf)), sql` or `)}, false)` : undefined;
}

const holds = (r: EligibilityRuleRow, asOf: string): SQL => sql`(${orgCriteriaPredicate({ criteria: r.criteria, asOf })}${heldByRule(r, asOf)})`;

/** The selections a save replaces that HR took employees out of. Of an older table with several, all of them count: HR took the
 *  employee out of the TABLE, and the save leaves it one selection. */
export const replacedTakingOut = (moment: SelectionMoment): string[] => [moment.primary, ...moment.extras].flatMap((r) => (r?.takenOut ? [r.id] : []));

/**
 * 45febbb2 — WHOM A CHOICE TAKES OUT OF ITS GROUP, over the unaliased `employment`: the employees HR unticked whom the group matches on
 * the day it takes effect. An id the group does not match takes nobody out, and the save writes nothing for it (`takeOutTx`).
 */
export const takenOutNow = (group: { criteria: OrgCriteria; takeOut?: readonly string[] }, effective: string): SQL | null =>
  group.takeOut?.length ? sql`(${anyUuid(sql`employment.id`, group.takeOut)} and coalesce(${orgCriteriaPredicate({ criteria: group.criteria, asOf: effective })}, false))` : null;

/**
 * 1472380d — OUT OF THIS TABLE'S GROUP WITH THE SAVE, over the unaliased `employment`: taken out by HR by `asOf` and not put back, or
 * (45febbb2) taken out with this choice. `now` says who that is where the group itself is not asked beside it. Null when that is nobody.
 */
export function staysOut(
  moment: SelectionMoment,
  { putBack, takeOut }: GroupChanges,
  asOf: string,
  now: SQL | null = takeOut?.length ? sql`(${anyUuid(sql`employment.id`, takeOut)})` : null,
): SQL | null {
  const ruleIds = replacedTakingOut(moment);
  const unticked = takeOut?.length ? sql`(${anyUuid(sql`employment.id`, takeOut)})` : null;
  const keeps = putBack === 'all' ? unticked : putBack?.length ? sql`not (${anyUuid(sql`employment.id`, putBack)})` : sql`true`;
  const before = ruleIds.length && keeps ? sql`(${takenOutOf(ruleIds, asOf)} and ${keeps})` : null;
  return before && now ? sql`(${before} or ${now})` : (before ?? now);
}

// ── The check ────────────────────────────────────────────────────────────────────────────────────────────────────────

const NEW_RULE = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

/** The rules after the save, in the resolver's input order: this table's open ones give way to the choice. A selection saved in
 *  place keeps its row, so it keeps its place in that order; a new version is the newest row. */
export function rulesAfter(setup: SelectionSetup, moment: SelectionMoment, proposal: SelectionProposal): { rules: EligibilityRuleRow[]; proposed: EligibilityRuleRow } {
  const { primary } = moment;
  const choice = {
    name: moment.name,
    templateLineageId: setup.templateLineageId,
    criteria: proposal.mode === 'criteria' ? proposal.criteria : {},
    selectionMode: proposal.mode,
    validTo: null,
  } as const;
  const proposed: EligibilityRuleRow =
    primary && moment.editMode === 'in-place'
      ? { ...primary, ...choice }
      : {
          id: NEW_RULE,
          lineageId: primary?.lineageId ?? NEW_RULE,
          ...choice,
          validFrom: moment.effective,
          createdAt: new Date(Math.max(Date.now(), ...setup.rules.map((r) => r.createdAt.getTime() + 1))),
        };
  const replaced = new Set([primary, ...moment.extras].flatMap((r) => (r ? [r.id] : [])));
  const rules = setup.rules.flatMap((r): EligibilityRuleRow[] => (r.id === primary?.id && proposed.id === r.id ? [proposed] : replaced.has(r.id) ? [] : [r]));
  return { rules: rules.includes(proposed) ? rules : [...rules, proposed], proposed };
}

/** The latest table of the type that starts after `effective` and could then share an employee with this one. */
function laterTable(setup: SelectionSetup, moment: SelectionMoment): (SelectionTableRef & { startsOn: string }) | null {
  if (setup.type.defaultLineageId === setup.templateLineageId) return null;
  const now = inForceOn(moment.effective);
  const running = new Set(setup.versions.filter(now).map((v) => v.lineageId));
  let latest: (SelectionTableRef & { startsOn: string }) | null = null;
  const seen = new Set<string>();
  for (const v of [...setup.versions].sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))) {
    if (running.has(v.lineageId) || seen.has(v.lineageId) || v.validFrom <= moment.effective) continue;
    if (v.lineageId === setup.templateLineageId || v.lineageId === setup.type.defaultLineageId) continue;
    seen.add(v.lineageId);
    if (!latest || v.validFrom > latest.startsOn) latest = { lineageId: v.lineageId, name: v.name, startsOn: v.validFrom };
  }
  return latest;
}

/** Nothing has been chosen: filters that narrow nothing without "All active employees", or a list with no name on it and none
 *  being added. The figures then show today, and nobody is chosen. */
function nothingChosen(moment: SelectionMoment, proposal: SelectionProposal): boolean {
  if (proposal.mode === 'criteria') return !proposal.everyone && narrowedOrgCriteriaAxes(proposal.criteria).length === 0;
  const names = [moment.primary, ...moment.extras].some((r) => r?.selectionMode === 'named');
  return !names && !proposal.ops.some((op) => op.kind === 'add' || op.kind === 'addFiltered' || op.kind === 'addFromTable');
}

type CheckRead = {
  matching: number | null;
  ticks: { selected: number; selectable: number } | null;
  flows: { now: string | null; after: string | null; n: number }[] | null;
  chosen: number | null;
  others: { table: string; n: number }[] | null;
  later: number | null;
  taken_out: { staying: number; puttingBack: number } | null;
  refused: boolean | null;
  copies_outside: boolean;
  rows: {
    id: string;
    name: string;
    code: string | null;
    company: string;
    grade: string | null;
    chosen: boolean;
    now: string | null;
    after: string | null;
    other: string | null;
    out_from?: string | null;
    back?: boolean;
    in_group?: boolean;
  }[];
};

/**
 * One page of the panel, and on the first page the figures. `outside`: a table the choice copies from names an employee this
 * administrator may not see; the caller refuses the whole answer. `figuresOnly` (45febbb2): no names, for a page that shows none.
 */
export async function selectionCheckTx(
  tx: Tx,
  setup: SelectionSetup,
  moment: SelectionMoment,
  p: { proposal: SelectionProposal; filter: SelectionFilter; view: SelectionView; after: SelectionCursor | null; size?: number; figuresOnly?: boolean },
): Promise<{ page: EntitlementSelectionPage; outside: boolean }> {
  const { proposal, filter, view, after: cursor, size = SELECTION_PAGE, figuresOnly = false } = p;
  const { templateLineageId } = setup;
  const asOf = moment.effective;
  const first = cursor === null;
  const config = configOn(setup, asOf);
  const next = nothingChosen(moment, proposal) ? null : rulesAfter(setup, moment, proposal);
  const configAfter = next && configOn(withUnsaved(setup), asOf, next.rules);
  const laterOne = first && next ? laterTable(setup, moment) : null;
  const laterConfig = laterOne && configOn(withUnsaved(setup), laterOne.startsOn);
  /** Every table there is before or after the save: a table that is being created is one only after it. */
  const tables = (configAfter ?? config).tables;
  const laterOthers = laterConfig?.tables.has(templateLineageId) ? otherSelections(laterConfig, templateLineageId) : [];

  const ops = proposal.mode === 'named' ? proposal.ops : [];
  const opFilters = ops.flatMap((op) => ('filter' in op ? [op.filter] : []));
  const criteriaRead = [
    ...config.ranked.map((r) => r.criteria),
    ...laterOthers.map((r) => r.criteria),
    ...(proposal.mode === 'criteria' ? [proposal.criteria] : []),
    ...[...opFilters, filter].map((f) => f.criteria ?? {}),
  ];
  const fields = new Set(criteriaRead.flatMap((c) => narrowedOrgCriteriaAxes(c)));
  const searched = [...opFilters, filter].some((f) => (f.search ?? '') !== '');
  // Only a selection by Job Grade can tell the kept grade from today's (core/entitlement-coverage.ts).
  const byGrade = [...config.ranked, ...(next ? [next.proposed] : [])].some((r) => narrowedOrgCriteriaAxes(r.criteria).includes('gradeIds'));
  const own = ownRows(fields, { name: searched });
  const fallbackOf = (c: CoverageConfig) => c.soleLineageId ?? (c.defaultTable === 'in_force' ? c.defaultLineageId : null);

  const emp = sql`emp as materialized (select ${sql.join(
    [
      sql`employment.*`,
      sql`ep.full_name as coverage_name`,
      ...carriedPersonal(fields),
      ...(readsPlacement(fields) ? [carriedPlacements(asOf, laterOne?.startsOn)] : []),
      ...(byGrade ? [sql`kept_table.kept_grade_id as coverage_kept_grade`] : []),
    ],
    sql`, `,
  )}
      from employment join person ep on ep.id = employment.person_id ${byGrade ? keptGradeJoin(asOf) : sql``}
      where ${IN_WORKFORCE_SCOPE} and (${activeOn(asOf)}${laterOne ? sql` or ${activeOn(laterOne.startsOn)}` : sql``})
        ${cursor ? sql`and (ep.full_name, employment.id) > (${cursor.name}::text, ${cursor.id}::uuid)` : sql``})`;

  // One line for each selection that includes an employee: its place in the order today and after the save.
  const others = new Set(otherSelections(config, templateLineageId).map((r) => r.id));
  const replaced = new Set([moment.primary, ...moment.extras].flatMap((r) => (r ? [r.id] : [])));
  const placesAfter = new Map((configAfter?.ranked ?? []).map((r, place) => [r.id, place]));
  const branches = [
    sql`select null::int, null::int, null::uuid, null::boolean, null::boolean, null::boolean where false`,
    ...config.ranked.map((r, place) => {
      const placeAfter = replaced.has(r.id) ? null : (placesAfter.get(r.id) ?? null);
      const { today, kept } = byGrade ? selectedByGrade(r.criteria) : { today: sql`true`, kept: sql`true` };
      const criteria = byGrade ? { ...r.criteria, gradeIds: undefined } : r.criteria;
      return sql`select ${place}::int, ${placeAfter}::int, ${r.templateLineageId}::uuid, ${others.has(r.id)}::boolean, ${today}, ${kept}
        where (${today} or ${kept}) and ${orgCriteriaPredicate({ criteria, asOf })}${heldByRule(r, asOf)}`;
    }),
  ];
  const winner = (place: SQL, when: SQL) => sql`(array_agg(b.lineage_id order by ${place}) filter (where ${place} is not null and ${when}))[1]`;
  const now = sql`b.place_now`;
  const then = sql`b.place_after`;

  const listed = selectionFilterCondition(filter, asOf);
  // 1472380d — a group is chosen without the employees HR took out of it, but for the ones the choice puts back; 45febbb2: and without
  // the ones the choice takes out. `out_from` is the day stored for an employee, `taking` that this choice takes them out.
  const byGroup = proposal.mode === 'criteria';
  const takingOut = byGroup ? replacedTakingOut(moment) : [];
  const { putBack, takeOut = [] }: GroupChanges = byGroup ? proposal : {};
  const leavesOut = takingOut.length > 0 || takeOut.length > 0;
  const without = (day: string, unticked?: SQL | null) => {
    const stays = byGroup ? staysOut(moment, { putBack, takeOut }, day, unticked) : null;
    return stays ? sql` and not ${stays}` : sql``;
  };
  // By the kept Job Grade, or on a later day, the group may hold somebody it does not match today: no row is written for them.
  const unticked = proposal.mode === 'criteria' ? takenOutNow(proposal, asOf) : null;
  const taking = takeOut.length ? sql`(${anyUuid(sql`employment.id`, takeOut)})` : sql`false`;
  const back = putBack === 'all' ? sql`not ${taking}` : putBack?.length ? sql`(${anyUuid(sql`employment.id`, putBack)} and not ${taking})` : sql`false`;
  /** Whom the group's filters match, or the ticks: a group leaves out from it who is out. */
  const picked = !next
    ? sql`false`
    : proposal.mode === 'criteria'
      ? sql`(${orgCriteriaPredicate({ criteria: proposal.criteria, asOf })})`
      : sql`(${activeOn(asOf)} and ${selectedCondition(templateLineageId, ops, asOf, others.size && passesOver(templateLineageId) ? sql`(s.other is not null)` : undefined)})`;
  const chosenKept =
    next && byGrade && proposal.mode === 'criteria'
      ? sql`(${selectedByGrade(proposal.criteria).kept} and ${orgCriteriaPredicate({ criteria: { ...proposal.criteria, gradeIds: undefined }, asOf })}${without(asOf, unticked)})`
      : null;
  const chosenLater =
    laterOne && proposal.mode === 'criteria' ? sql`(${orgCriteriaPredicate({ criteria: proposal.criteria, asOf: laterOne.startsOn })}${without(laterOne.startsOn, unticked)})` : null;

  const self = sql`${templateLineageId}::uuid`;
  const place = next ? (placesAfter.get(next.proposed.id) ?? null) : null;
  /** The selection that wins after the save, for one Job Grade: the choice when it stands before the others that include them. */
  const winsAfter = (isChosen: SQL, lineage: SQL, restPlace: SQL) =>
    sql`case when ${isChosen} and (${restPlace} is null or ${place}::int < ${restPlace}) then ${self} else ${lineage} end`;
  /** The resolver's last steps: the kept grade's table when it gives one, then today's grade's, each with the fallback. */
  const received = (today: SQL, kept: SQL, fallback: string | null) =>
    byGrade
      ? sql`(case when t.has_kept and coalesce(${kept}, ${fallback}::uuid) is not null then coalesce(${kept}, ${fallback}::uuid) else coalesce(${today}, ${fallback}::uuid) end)`
      : sql`coalesce(${today}, ${fallback}::uuid)`;
  const tableNow = received(sql`t.now_today`, sql`t.now_kept`, fallbackOf(config));
  const tableAfter = configAfter
    ? received(
        winsAfter(sql`t.chosen`, sql`t.rest_today`, sql`t.rest_today_place`),
        winsAfter(chosenKept ? sql`t.chosen_kept` : sql`t.chosen`, sql`t.rest_kept`, sql`t.rest_kept_place`),
        fallbackOf(configAfter),
      )
    : tableNow;

  const views: Record<SelectionView, SQL> = {
    matching: sql`true`,
    group: sql`j.picked`,
    chosen: sql`j.chosen`,
    inOther: sql`j.chosen and j.other is not null`,
    joining: sql`j.table_after = ${self} and j.table_now is distinct from ${self}`,
    leaving: sql`j.table_now = ${self} and j.table_after is distinct from ${self}`,
    noTable: sql`j.table_after is null`,
    losing: sql`j.table_after is null and j.table_now is not null`,
    takenOut: leavesOut ? sql`(j.out_from is not null or (j.taking and j.picked))` : sql`false`,
  };
  // "Select All" by name passes over the employees of another table, but for a table that is being created.
  const selectable = byGroup ? sql`j.picked and not j.chosen` : passesOver(templateLineageId) ? sql`not j.chosen and j.other is null` : sql`not j.chosen`;
  const shown = sql`j.listed and ${views[view]}`;
  const companyIds = proposal.mode === 'criteria' ? (proposal.criteria.companyIds ?? []).filter(Boolean) : [];
  const replacedCompanies = replacedReach(moment);
  const written = [...new Set([...companyIds, ...replacedCompanies.companyIds])];
  const refused =
    proposal.mode === 'criteria'
      ? outsideCompanies(written)
      : sql`(${namesOutsideScope([templateLineageId])} or ${outsideCompanies(written, sql`select e.company_id from judged j join emp e on e.id = j.id where j.chosen`)})`;
  const copies = copiedTables(ops);

  const [read] = Array.from(
    await tx.execute<CheckRead>(sql`with ${emp},
      told as (select employment.id, employment.coverage_name as name, ${byGrade ? sql`employment.coverage_kept_grade is not null` : sql`false`} as has_kept, s.*, c.*, (c.picked${without(asOf)}) as chosen
        from emp as employment
        cross join lateral (select ${winner(now, sql`b.today`)} as now_today, ${winner(now, sql`b.kept`)} as now_kept,
            ${winner(then, sql`b.today`)} as rest_today, min(${then}) filter (where b.today) as rest_today_place,
            ${winner(then, sql`b.kept`)} as rest_kept, min(${then}) filter (where b.kept) as rest_kept_place,
            ${winner(now, sql`b.other and b.today`)} as other
          from (${own}${sql.join(branches, sql` union all `)}) as b(place_now, place_after, lineage_id, other, today, kept)) s
        cross join lateral (${own}select ${activeOn(asOf)} as present, coalesce(${picked}, false) as picked, coalesce(${listed}, false) as listed
          ${chosenKept ? sql`, coalesce(${chosenKept}, false) as chosen_kept` : sql``}${chosenLater ? sql`, coalesce(${chosenLater}, false) as chosen_later` : sql``}
          ${leavesOut ? sql`, ${takingOut.length ? sql`(select min(ox.valid_from) from entitlement_eligibility_exclusion ox where ${anyUuid(sql`ox.rule_id`, takingOut)} and ox.employment_id = employment.id)` : sql`null::date`} as out_from, ${back} as back, ${taking} as taking` : sql``}
          ${laterOne ? sql`, coalesce(${laterOthers.length ? sql.join(laterOthers.map((r) => holds(r, laterOne.startsOn)), sql` or `) : sql`false`}, false) as other_later` : sql``}) c),
      judged as materialized (select t.id, t.name, t.picked, t.chosen, t.listed, t.other, ${leavesOut ? sql`t.out_from, t.back, t.taking, ` : sql``}${tableNow} as table_now, ${tableAfter} as table_after from told t where t.present)
      select ${
        first
          ? sql`(select count(*)::int from judged j where ${shown}) as matching,
        (select jsonb_build_object('selected', count(*) filter (where j.chosen), 'selectable', count(*) filter (where ${selectable})) from judged j where j.listed) as ticks,
        (select jsonb_agg(jsonb_build_object('now', f.table_now, 'after', f.table_after, 'n', f.n)) from (select j.table_now, j.table_after, count(*)::int as n from judged j group by 1, 2) f) as flows,
        (select count(*)::int from judged j where j.chosen) as chosen,
        (select jsonb_agg(jsonb_build_object('table', o.other, 'n', o.n)) from (select j.other, count(*)::int as n from judged j where j.chosen and j.other is not null group by 1) o) as others,
        ${laterOne ? sql`(select count(*)::int from told t where ${chosenLater ? sql`t.chosen_later` : sql`t.chosen`} and t.other_later)` : sql`null::int`} as later,
        ${leavesOut ? sql`(select jsonb_build_object('staying', count(*) filter (where not j.back), 'puttingBack', count(*) filter (where j.back)) from judged j where ${views.takenOut})` : sql`null::jsonb`} as taken_out,
        ${refused} as refused,`
          : sql`null::int as matching, null::jsonb as ticks, null::jsonb as flows, null::int as chosen, null::jsonb as others, null::int as later, null::jsonb as taken_out, null::boolean as refused,`
      }
        ${copies.length ? namesOutsideScope(copies) : sql`false`} as copies_outside,
        ${figuresOnly ? sql`'[]'::jsonb as rows` : sql`(select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'code', e.employee_code, 'company', rc.legal_name, 'grade', rg.name, 'chosen', r.chosen,
            'now', r.table_now, 'after', r.table_after, 'other', r.other, 'in_group', r.picked${takingOut.length ? sql`, 'out_from', r.out_from, 'back', r.back` : sql``}) order by r.name, r.id), '[]'::jsonb)
          from (select j.* from judged j where ${shown} order by j.name, j.id limit ${size + 1}) r
            join emp e on e.id = r.id join company rc on rc.id = e.company_id left join job_grade rg on rg.id = e.grade_id) as rows`}`),
  );

  const refOf = (lineageId: string | null): SelectionTableRef | null => (lineageId ? { lineageId, name: tables.get(lineageId)?.name ?? '' } : null);
  const rows = read.rows.slice(0, size).map((r): SelectionCheckRow => ({
    employmentId: r.id,
    name: r.name,
    employeeCode: r.code,
    company: r.company,
    jobGrade: r.grade,
    selected: r.chosen,
    tableNow: refOf(r.now),
    tableAfter: refOf(r.after),
    other: refOf(r.other),
    ...(r.out_from ? { takenOut: { from: r.out_from, puttingBack: r.back === true } } : {}),
    ...(byGroup && r.in_group ? { inGroup: true as const } : {}),
  }));
  const page: EntitlementSelectionPage = { rows, more: read.rows.length > size, matching: read.matching, ticks: read.ticks, check: null };
  if (first) {
    const flows = read.flows ?? [];
    const sum = (when: (f: (typeof flows)[number]) => boolean) => flows.reduce((n, f) => (when(f) ? n + f.n : n), 0);
    const counted = (id: string | null) => ({
      before: sum((f) => f.now === id),
      after: sum((f) => f.after === id),
      joining: sum((f) => f.after === id && f.now !== id),
      leaving: sum((f) => f.now === id && f.after !== id),
    });
    const inOther = (read.others ?? []).map((o) => ({ ...refOf(o.table)!, employees: o.n })).sort((a, b) => b.employees - a.employees || a.name.localeCompare(b.name));
    const mine = counted(templateLineageId);
    page.check = {
      asOf,
      startsLater: asOf > setup.today,
      basis: selectionBasis(setup),
      chosen: read.chosen ?? 0,
      inOther: { employees: inOther.reduce((n, o) => n + o.employees, 0), tables: inOther },
      joining: mine.joining,
      leaving: {
        employees: mine.leaving,
        to: flows
          .filter((f) => f.now === templateLineageId && f.after !== templateLineageId)
          .map((f) => ({ table: refOf(f.after), employees: f.n }))
          .sort((a, b) => b.employees - a.employees),
      },
      withoutTable: counted(null),
      tables: [...tables.values()].map((t) => ({ lineageId: t.lineageId, name: t.name, ...counted(t.lineageId) })),
      later: laterOne && { ...laterOne, employees: read.later ?? 0 },
      ...(read.taken_out && read.taken_out.staying + read.taken_out.puttingBack > 0 ? { takenOut: read.taken_out } : {}),
      refusal:
        read.refused || (replacedCompanies.everywhere && !setup.groupAdmin)
          ? 'out_of_scope'
          : proposal.mode === 'criteria' && companyIds.length === 0 && !setup.groupAdmin
            ? 'company_needed'
            : null,
      someCompaniesOnly: !setup.groupAdmin,
    };
  }
  return { page, outside: read.copies_outside === true };
}
