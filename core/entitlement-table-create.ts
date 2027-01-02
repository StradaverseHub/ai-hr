/**
 * 1472380d — ONE ENTITLEMENT TABLE, CREATED WITH ITS EMPLOYEES. The table, who is in it and, for an employee another table has too,
 * which of the two they follow are one decision of HR and one transaction: all of it is saved, or nothing. Before, a table was
 * created empty and its employees were a second save, so an overlap only showed when the table was there already
 * (docs/adr/2026-12-17-entitlement-tables-own-selection.md). Exported through packs/leave/service.
 *
 * NOTHING HERE IS A SECOND RULE. The table to be is put into the leave type's configuration under an id no table has
 * (`NEW_TABLE_ID`), and the owners are asked as if it were stored: who is chosen is core/entitlement-selection-check.ts, who is in
 * two tables and what a decision does is core/entitlement-overlap.ts, and the writes are the ones of core/entitlement-template.ts,
 * core/entitlement-selection.ts and core/entitlement-overlap.ts.
 *
 * THE PAGE KEEPS THE DRAFT; the server keeps nothing. Every read gets the table's name and first day, the choice of employees and
 * HR's decisions so far, and answers with the figures of all of it. The creation sends the same with the `basis` of the figures HR
 * confirmed, reads them again under the configuration lock, and is refused when they are not the same any more.
 *
 * ON WHICH DAY. The first day the table is in force from today on, as for every save of a selection.
 *
 * COST. Three small reads of the configuration, two more for a list of names, then ONE statement over employees, whatever the
 * number of tables, companies, employees and decisions.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { isAdmin } from '../lib/authz-model';
import { NEW_TABLE_ID, SETTLED_MAX, type NewTableAnswer, type NewTableCheck, type TableDraft } from '../lib/entitlement-table-draft';
import {
  EmployeeSelectionError,
  SELECTION_UUID,
  cleanSelectionCursor,
  cleanSelectionFilter,
  type SelectionOp,
} from './employee-selection';
import { coverageCtes, overlappingTables, type CoverageConfig } from './entitlement-coverage';
import {
  beyondReach,
  cleanAsked,
  cleanTicks,
  followTablesTx,
  leaveTypeTx,
  leavingBy,
  overlapReadTx,
  overviewOf,
  placesOf,
  rowsAsked,
  rowsOf,
  tablesHolding,
  tablesToLeave,
  type HeldGroup,
  type OverlapAsk,
} from './entitlement-overlap';
import { takeOutTx } from './entitlement-rule-people';
import { assertNewTable, cleanSelectionProposal, groupInScope, insertFirstSelectionTx, insertMembersTx, pickedEmployeesTx } from './entitlement-selection';
import { configOn, newTableSetup, rulesAfter, selectionMoment, takenOutNow, withUnsaved, type LeaveTypeSelections, type SelectionProposal } from './entitlement-selection-check';
import { cleanNewTable, createEntitlementTemplateTx } from './entitlement-template';
import type { ServiceBand } from './leave-compute';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { sameTableCarry, type TableCarry } from './leave-table-carry';
import { isUnrestrictedOrgCriteria } from './org-criteria';

/**
 * A table that was not created, with nothing written. `stale`: the tables, their selections, the overlap or the figures are not the
 * ones HR confirmed. `carry_changed`: nor are the leave type's Carry Forward settings, which the table was to have. `unsettled`:
 * employees are in another table too and HR has not chosen. The others are `NewTableCheck.refusal`;
 * `tables` names the tables that stand in the way.
 */
export class NewEntitlementTableError extends Error {
  constructor(
    readonly code: 'stale' | 'carry_changed' | 'unsettled' | NonNullable<NewTableCheck['refusal']>,
    message: string,
    readonly tables: string[] = [],
  ) {
    super(message);
    this.name = 'NewEntitlementTableError';
  }
}

function assertHrAdministrator(ctx: SessionContext): void {
  if (!isAdmin(ctx)) throw new EmployeeSelectionError('out_of_scope', 'Only an HR administrator can create an entitlement table.');
}

// ── The draft ────────────────────────────────────────────────────────────────────────────────────────────────────────

type Settled = { keepLineageId: string; ops: SelectionOp[]; employees: number };
type Draft = { leaveTypeId: string; name: string; validFrom: string; proposal: SelectionProposal | null; settled: Settled[] };

/** HR's decisions so far, from untrusted JSON. */
function cleanSettled(raw: unknown): Settled[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new EmployeeSelectionError('invalid', 'That choice of tables is not recognised.');
  if (raw.length > SETTLED_MAX) throw new EmployeeSelectionError('too_many_changes', 'Too many changes at once.');
  return raw.map((x): Settled => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    if (typeof o.keepLineageId !== 'string' || !SELECTION_UUID.test(o.keepLineageId)) throw new EmployeeSelectionError('invalid', 'Choose a valid entitlement table.');
    return { keepLineageId: o.keepLineageId.toLowerCase(), ops: cleanTicks(o.ops), employees: Number.isInteger(o.employees) ? (o.employees as number) : -1 };
  });
}

function cleanDraft(p: TableDraft): Draft {
  assertNewTable(p);
  const proposal = p.selection === undefined || p.selection === null ? null : cleanSelectionProposal(p.selection);
  if (proposal?.mode === 'criteria') {
    if (!proposal.everyone && isUnrestrictedOrgCriteria(proposal.criteria)) throw new EmployeeSelectionError('empty_criteria', 'Choose at least one filter, or tick "All active employees".');
    delete proposal.putBack; // Nobody was taken out of a table that does not exist.
  }
  return { leaveTypeId: p.leaveTypeId.toLowerCase(), name: typeof p.name === 'string' ? p.name.trim().slice(0, 200) : '', validFrom: p.validFrom, proposal, settled: cleanSettled(p.settled) };
}

const companiesOf = (picked: readonly { company_id: string }[]): string[] => [...new Set(picked.map((r) => r.company_id))].sort();

/** The leave type as it would be with this table: its configuration with the draft in it, the read of the employees, the figures. Whom
 *  HR unticked in the group (45febbb2) is not in it, so neither counted nor in two tables. */
async function draftTx(tx: Tx, ctx: SessionContext, p: { draft: Draft; today: string; ask: Omit<OverlapAsk, 'draft'> }) {
  const { draft, today } = p;
  const stored = newTableSetup(await leaveTypeTx(tx, ctx, draft.leaveTypeId, today), draft);
  const moment = selectionMoment(stored)!;
  const asOf = moment.effective;
  const picked = draft.proposal?.mode === 'named' ? await pickedEmployeesTx(tx, stored, { ops: draft.proposal.ops, asOf }) : null;
  const rules = [...stored.rules];
  if (draft.proposal) {
    const { proposed } = rulesAfter(stored, moment, draft.proposal);
    const out = draft.proposal.mode === 'criteria' ? takenOutNow(draft.proposal, asOf) : null;
    const excluded = draft.proposal.mode === 'criteria' && draft.proposal.takeOut ? [...draft.proposal.takeOut].sort().join(',') : null;
    rules.push({ ...proposed, members: null, excluded, ...(out ? { out } : {}), ...(picked ? { names: picked.map((r) => r.id), criteria: { companyIds: companiesOf(picked) } } : {}) });
  }
  const setup: LeaveTypeSelections = { ...withUnsaved(stored), rules };
  const config = configOn(setup, asOf);
  const { keepLineageId } = p.ask;
  const ask: OverlapAsk = {
    ...p.ask,
    keepLineageId: keepLineageId !== null && config.tables.has(keepLineageId) ? keepLineageId : null,
    draft: { lineageId: NEW_TABLE_ID, settled: draft.settled },
  };
  const read = await overlapReadTx(tx, setup, config, ask);
  const groups = read.held ?? [];
  // With HR's decisions so far each employee is in the table chosen for them and in no other one that would win over it.
  const settledHeld = groups.map((g): HeldGroup => {
    const leaves = tablesLeft(config, draft, g);
    return leaves.length ? { ...g, ordinals: g.ordinals.filter((o) => !leaves.includes(config.ranked[o].templateLineageId)) } : g;
  });
  const overview = overviewOf(setup, config, ask, { ...read, held: settledHeld });
  return { setup, config, asOf, picked, read, overview, check: checkOf({ stored, setup, config, draft, read, groups, basis: overview.basis }) };
}

const tablesLeft = (config: CoverageConfig, draft: Draft, g: HeldGroup): string[] =>
  g.decided === undefined || g.decided === null ? [] : tablesToLeave(config, g.ordinals, draft.settled[g.decided].keepLineageId);

function checkOf(p: {
  stored: LeaveTypeSelections;
  setup: LeaveTypeSelections;
  config: CoverageConfig;
  draft: Draft;
  read: Awaited<ReturnType<typeof overlapReadTx>>;
  groups: readonly HeldGroup[];
  basis: string;
}): NewTableCheck {
  const { stored, setup, config, draft, read, groups } = p;
  const { asOf } = config;
  const nameOf = (lineageId: string) => config.tables.get(lineageId)?.name ?? '';
  const sum = (of: readonly HeldGroup[]) => of.reduce((n, g) => n + g.n, 0);
  /** Table → employees, by the tables each group counts for. */
  const perTable = (of: readonly HeldGroup[], tables: (g: HeldGroup) => string[]) => {
    const counts = new Map<string, number>();
    for (const g of of) for (const l of tables(g)) if (l !== NEW_TABLE_ID) counts.set(l, (counts.get(l) ?? 0) + g.n);
    return [...counts].map(([lineageId, employees]) => ({ lineageId, name: nameOf(lineageId), employees })).sort((a, b) => b.employees - a.employees || a.name.localeCompare(b.name));
  };
  const chosen = groups.filter((g) => tablesHolding(config, g.ordinals).includes(NEW_TABLE_ID));
  const open = chosen.filter((g) => (g.decided ?? null) === null && overlappingTables(config, g.ordinals).length > 1);
  const matching = sum(chosen);
  const elsewhere = sum(chosen.filter((g) => tablesLeft(config, draft, g).includes(NEW_TABLE_ID)));
  const settled = draft.settled.map((s, i) => ({ table: { lineageId: s.keepLineageId, name: nameOf(s.keepLineageId) }, employees: sum(groups.filter((g) => g.decided === i)) }));
  const sole = configOn(stored, asOf).soleLineageId;
  // Whoever keeps an earlier Job Grade that no table has follows the table of today's (`coverageCtes`), unless a table everybody falls
  // back on is there. Once the new table has the earlier one they follow it, so they leave the other tables with no choice to make.
  const byEarlierGrade = sole === null && config.defaultTable !== 'in_force' ? (read.by_earlier_grade ?? []) : [];
  const chosenToLeave = perTable(chosen, (g) => tablesLeft(config, draft, g));
  const leaving = perTable([...chosen, ...byEarlierGrade], (g) => (byEarlierGrade.includes(g) ? tablesHolding(config, g.ordinals) : tablesLeft(config, draft, g))).map((t) => {
    const before = sum([...groups, ...byEarlierGrade].filter((g) => tablesHolding(config, g.ordinals).includes(t.lineageId)));
    return { ...t, before, after: before - t.employees };
  });
  const beyond = beyondReach(setup, config, read);
  const outOfReach = chosenToLeave.filter((t) => beyond(t.lineageId)).map((t) => t.name);
  // A list of names with nobody left on it is refused, as it is when HR saves one; a group may be left with nobody today.
  const byName = (lineageId: string) => config.ranked.find((r) => r.templateLineageId === lineageId)?.selectionMode === 'named';
  const emptied = leaving.filter((t) => t.after <= 0 && byName(t.lineageId)).map((t) => t.name); // By name is by neither Job Grade, so HR chose it.
  const { proposal } = draft;
  const [refusal, refusedTables]: [NewTableCheck['refusal'], string[]] =
    proposal === null
      ? [null, []]
      : matching === 0
        ? ['nobody', []]
        : proposal.mode === 'criteria' && !proposal.criteria.companyIds?.length && !setup.groupAdmin
          ? ['company_needed', []]
          : beyond(NEW_TABLE_ID)
            ? ['out_of_scope', []]
            : outOfReach.length
              ? ['out_of_scope', outOfReach]
              : emptied.length
                ? ['emptied', emptied]
                : elsewhere === matching
                  ? ['emptied', []]
                  : [null, []];
  const employees = matching - sum(open) - elsewhere;
  // Only a leave type's one table without employees of its own reaches everybody, and a second table ends that.
  const losing = sole === null ? 0 : (read.no_table ?? 0);
  const moving = sum(byEarlierGrade);
  return {
    asOf,
    startsLater: asOf > setup.today,
    // The overlap's own basis, and the figures of the review: HR confirms those too, and somebody may join a group with no overlap.
    basis: createHash('sha256').update(JSON.stringify([p.basis, matching, employees, leaving, moving, losing])).digest('hex').slice(0, 32),
    typeCarry: stored.typeCarry,
    matching,
    overlapping: { employees: sum(open), tables: perTable(open, (g) => overlappingTables(config, g.ordinals)) },
    settled,
    settledChanged: settled.some((s, i) => s.employees !== draft.settled[i].employees),
    employees,
    leaving,
    byEarlierGrade: moving,
    losing,
    refusal,
    refusedTables,
  };
}

// ── The read ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * WHO WOULD BE IN THE TABLE, and one page of the employees another table has too for whom HR has not chosen yet. The page of the
 * creation asks it whenever the employees, the first day or the decisions change; its overlap panel asks it with the table to follow
 * (`keepLineageId`, the new one is `NEW_TABLE_ID`) and the ticks. The figures come with the first page.
 */
export async function checkNewEntitlementTable(
  ctx: SessionContext,
  p: TableDraft & { keepLineageId?: unknown; ops?: unknown; search?: unknown; after?: unknown; size?: unknown; today?: string },
): Promise<NewTableAnswer> {
  assertHrAdministrator(ctx);
  const draft = cleanDraft(p);
  const { keepLineageId, ops, today } = cleanAsked(p);
  const cursor = cleanSelectionCursor(p.after);
  const size = rowsAsked(p.size);
  const { search = '' } = cleanSelectionFilter({ search: p.search });
  return withTenant(
    ctx,
    async (tx) => {
      const { setup, config, asOf, read, overview, check } = await draftTx(tx, ctx, { draft, today, ask: { keepLineageId, ops, search, cursor, size, want: cursor ? 'rows' : 'figures' } });
      return {
        page: {
          leaveTypeId: setup.leaveTypeId,
          leaveTypeName: setup.leaveTypeName,
          asOf,
          startsLater: asOf > setup.today,
          ...rowsOf(config, read, size),
          overview: cursor ? null : overview,
        },
        check: cursor ? null : check,
      };
    },
    { readOnlySnapshot: true },
  );
}

// ── The write ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `employees`: how many are in the table; null when none were chosen for it. `settled`: HR's decisions, as they were carried out. */
export type CreatedEntitlementTable = {
  lineageId: string;
  leaveTypeId: string;
  name: string;
  /** The day its employees receive it. */
  validFrom: string;
  employees: number | null;
  settled: { table: string; employees: number }[];
};

const refusalText = (refusal: NonNullable<NewTableCheck['refusal']>, tables: readonly string[]): string => {
  switch (refusal) {
    case 'nobody':
      return 'Nobody matches this selection, so the table was not created.';
    case 'company_needed':
      return 'Choose the companies this table covers. Only an administrator of the whole group can leave the company open.';
    case 'out_of_scope':
      return tables.length
        ? `Only an administrator of every company in ${tables.join(', ')} can take employees out of it.`
        : 'This selection reaches employees in companies you do not manage, so only an administrator of those companies can save it.';
    case 'emptied':
      return tables.length ? `${tables.join(', ')} would be left with no employees.` : 'Every employee you chose follows another table, so this one would have no employees.';
  }
};

/**
 * CREATE THE TABLE. In one transaction: the table with its tiers, its carry forward and its maximum; its employees; and for each of
 * HR's decisions the tables those employees leave. Refused, with nothing written, when the figures are not the ones HR confirmed
 * (`basis`), when an employee would be in two tables, and for every reason in `NewTableCheck.refusal`.
 *
 * Without a selection the table is created with nobody in it, as it always could be: a leave type's only table reaches everybody,
 * and a default table needs no selection.
 *
 * 10581fd1: `sameCarry` says HR set no carry forward of its own, so `carry` is the leave type's as the page showed it. When the leave
 * type has other settings by now the creation is refused, and the page shows the new ones: a table never starts with settings HR was
 * told are the leave type's and are not.
 *
 * The leave dependency configuration is locked before anything is read, waiting its turn (0daeb440).
 */
export async function createEntitlementTableWithSelection(
  ctx: SessionContext,
  p: TableDraft & { serviceBands: ServiceBand[]; carry?: TableCarry; sameCarry?: boolean; basis: string; today?: string },
): Promise<CreatedEntitlementTable> {
  assertHrAdministrator(ctx);
  const draft = cleanDraft(p);
  const table = cleanNewTable({ leaveTypeId: draft.leaveTypeId, name: draft.name, serviceBands: p.serviceBands, validFrom: draft.validFrom, carry: p.carry });
  const { today } = cleanAsked({ leaveTypeId: draft.leaveTypeId, today: p.today });
  return withTenant(ctx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const { setup, config, asOf, picked, read, check } = await draftTx(tx, ctx, {
      draft,
      today,
      ask: { keepLineageId: null, ops: [], search: '', cursor: null, size: 0, want: 'move' },
    });
    const stale = () => new NewEntitlementTableError('stale', 'The entitlement tables or their employees changed after you opened this form, so nothing was saved.');
    // Under the configuration lock above, so no table can change between this comparison and the write.
    if (check.basis !== p.basis || check.settledChanged) throw stale();
    if (p.sameCarry && table.carry && !sameTableCarry(table.carry, check.typeCarry)) {
      throw new NewEntitlementTableError('carry_changed', "The leave type's Carry Forward settings changed after you opened this form, so nothing was saved.");
    }
    if (check.overlapping.employees > 0) {
      const tables = check.overlapping.tables.map((t) => t.name);
      throw new NewEntitlementTableError('unsettled', `${check.overlapping.employees} employee(s) are in ${tables.join(', ')} too. Choose which table they follow.`, tables);
    }
    if (check.refusal) throw new NewEntitlementTableError(check.refusal, refusalText(check.refusal, check.refusedTables), check.refusedTables);

    const created = await createEntitlementTemplateTx(tx, ctx, table);
    const done = { lineageId: created.lineageId, leaveTypeId: setup.leaveTypeId, name: created.name, validFrom: asOf };
    const { proposal } = draft;
    if (!proposal) return { ...done, employees: null, settled: [] };

    const real = (lineageId: string) => (lineageId === NEW_TABLE_ID ? created.lineageId : lineageId);
    const moves = draft.settled.map(({ keepLineageId }, i) => ({ keepLineageId, leaving: leavingBy(config, (read.moving ?? []).filter((m) => m.decided === i), keepLineageId) }));
    // By name, whoever follows another table is not put on the list. Out of a group they are taken, as by Follow This Table.
    const elsewhere = new Set(moves.flatMap((m) => m.leaving.get(NEW_TABLE_ID) ?? []));
    const names = picked?.filter((r) => !elsewhere.has(r.id)) ?? null;
    if (names) for (const m of moves) m.leaving.delete(NEW_TABLE_ID);
    const criteria = proposal.mode === 'criteria' ? proposal.criteria : { companyIds: companiesOf(names ?? []) };
    const ruleId = await insertFirstSelectionTx(tx, ctx, { templateLineageId: created.lineageId, name: created.name, criteria, selectionMode: proposal.mode, validFrom: asOf });
    if (names) await insertMembersTx(tx, ctx, ruleId, names.map((r) => r.id));
    const unticked = proposal.mode === 'criteria' ? (proposal.takeOut ?? []) : [];
    const takenOut = await takeOutTx(tx, { tenantId: ctx.tenantId, ruleId, employmentIds: unticked, from: asOf, who: groupInScope(criteria, asOf) });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'entitlement_eligibility_rule',
      aggregateId: ruleId,
      eventType: 'entitlement-eligibility.selection-saved',
      payload: {
        lineageId: ruleId,
        templateLineageId: created.lineageId,
        mode: proposal.mode,
        memberCount: names?.length ?? null,
        validFrom: asOf,
        editMode: 'created',
        retiredRuleLineageIds: [],
        ...(takenOut.length ? { takenOutEmploymentIds: takenOut } : {}),
      },
      actor: actorOf(ctx),
    });
    const written: LeaveTypeSelections = {
      ...setup,
      versions: setup.versions.map((v) => (v.lineageId === NEW_TABLE_ID ? created : v)),
      rules: setup.rules.map((r) => (r.templateLineageId === NEW_TABLE_ID ? { ...r, id: ruleId, lineageId: ruleId, templateLineageId: created.lineageId, criteria, names: undefined, out: undefined, takenOut: takenOut.length > 0 } : r)),
    };
    const followed = await followTablesTx(tx, ctx, {
      setup: written,
      from: asOf,
      moves: moves.map((m) => ({ keepLineageId: real(m.keepLineageId), leaving: new Map([...m.leaving].map(([lineageId, ids]) => [real(lineageId), ids])) })),
    });
    if (!followed) throw stale();

    // THE GUARD, inside the same transaction, from what is stored now: the table has exactly the employees HR confirmed, and shares
    // none of them with another one.
    const after = configOn(await leaveTypeTx(tx, ctx, setup.leaveTypeId, today), asOf);
    const places = placesOf(after, created.lineageId);
    const [now] = Array.from(
      await tx.execute<{ employees: number; shared: number }>(sql`${coverageCtes(after)}
        select count(*)::int as employees, (count(*) filter (where c.tables > 1))::int as shared from coverage c where c.ordinals && ${places}`),
    );
    if (now?.shared !== 0 || now.employees !== check.employees) throw stale();
    return { ...done, employees: now.employees, settled: check.settled.map((s) => ({ table: s.table.name, employees: s.employees })) };
  });
}
