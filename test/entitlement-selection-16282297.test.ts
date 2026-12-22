/**
 * Board 16282297 (plan revision 2), phase A — ENTITLEMENT TABLES OWN THEIR SELECTION; OVERLAPS ARE REFUSED.
 *
 * Against the migrated test database, with fictional employees in two departments:
 *  A. every rule written before 10040 reads as 'criteria' and resolves exactly as before, with no member read;
 *  B. a named table resolves to exactly its members, ranks first, is explained, and refuses the rule editor;
 *  C. the overlap check: two tables of one leave type sharing an employee are refused by name, another leave type's
 *     tables are ignored, the default table is never a conflict, and fixing the selection clears it;
 *  D. the panel's server-side search: name and ID search, select all filtered, clear, counts, kept on reopen, the
 *     table's list, and the empty named selection refused;
 *  E. the Entitlement tab's Save runs the same check (and only that tab's Save does);
 *  F. the health finding, the Location axis (`workLocationIds`; the retired `locationIds` stays inert) and its approval
 *     refusal, and the leave-type code check.
 * Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import {
  buildTemplateEntitlementResolver,
  createEligibilityRule,
  createEntitlementTemplate,
  explainEntitlementEligibility,
  setLeaveTypeDefaultTemplate,
  updateEligibilityRule,
} from '../core/entitlement-template';
import {
  EntitlementSelectionError,
  OverlappingEntitlementSelectionError,
  checkEntitlementTableOverlap,
  findLeaveTypeWithCode,
  listEntitlementTableEmployees,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
} from '../core/entitlement-selection';
import { saveLeaveTypeTab } from '../core/leave-type-tab-save';
import { previewLeaveGeneration } from '../core/leave-generation';
import { listEligibilityRuleScopes } from '../core/leave-approval-template';
import { resolveOrgCriteriaTargets, type OrgCriteria } from '../core/org-criteria';
import { leaveTypeConfigHealth, type HealthLeaveType } from '../lib/leave-config-health';
import { todayInKualaLumpur } from '../lib/hr-date';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { observeStatements } from './helpers/statement-observer';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const BANDS = [{ fromYears: 0, toYears: null, days: 14 }];
let b: Base;
const deptA: { id: string; name: string; code: string }[] = [];
const deptB: { id: string; name: string; code: string }[] = [];

const tag = () => randomUUID().slice(0, 8);
const ctx = () => adminCtx(b);

async function hire(name: string, departmentId: string) {
  const out = await hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `${tag()}@example.test` },
    companyId: b.companyId,
    departmentId,
    employmentType: 'full_time',
    hiredOn: '2019-03-01',
    gradeId: null,
    grantLeaveTypes: [],
  });
  const [row] = await owner.db
    .select({ code: schema.employment.employeeCode })
    .from(schema.employment)
    .where(eq(schema.employment.id, out.employmentId));
  return { id: out.employmentId, name, code: row?.code ?? '' };
}

async function newType(label: string) {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `S${tag().toUpperCase()}`, name: `${label} ${tag()}`, paid: true, counting: 'calendar_days' })
    .returning({ id: schema.leaveType.id, code: schema.leaveType.code, name: schema.leaveType.name });
  return row;
}

const table = (leaveTypeId: string, name: string) =>
  createEntitlementTemplate(ctx(), { leaveTypeId, name, serviceBands: BANDS, validFrom: '2026-01-01' });

const winner = (leaveTypeId: string, employmentId: string) =>
  withTenant(ctx(), async (tx) =>
    (await buildTemplateEntitlementResolver(tx, { employmentIds: [employmentId], leaveTypeIds: [leaveTypeId], asOf: TODAY })).winnerFor(
      employmentId,
      leaveTypeId,
    ),
  );

const named = (templateLineageId: string, employmentIds: string[]) =>
  saveEntitlementTableSelection(ctx(), {
    templateLineageId,
    selection: { mode: 'named', ops: [{ kind: 'add', employmentIds }] },
    today: TODAY,
  });
const byCriteria = (templateLineageId: string, criteria: OrgCriteria) =>
  saveEntitlementTableSelection(ctx(), { templateLineageId, selection: { mode: 'criteria', criteria }, today: TODAY });

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  for (let i = 0; i < 3; i++) deptA.push(await hire(`Fictional Aina ${i} ${tag()}`, b.deptA));
  for (let i = 0; i < 2; i++) deptB.push(await hire(`Fictional Badrul ${i} ${tag()}`, b.deptB));
}, 120_000);
afterAll(closeAll);

describe('A · criteria rules are untouched', () => {
  it('a rule written the old way reads as criteria and resolves exactly as its criteria say, with no member read', async () => {
    const type = await newType('Golden');
    const x = await table(type.id, 'Finance table');
    const y = await table(type.id, 'Operations table');
    await createEligibilityRule(ctx(), { name: 'Finance', templateLineageId: x.lineageId, criteria: { departmentIds: [b.deptA] }, validFrom: '2026-01-01' });
    await createEligibilityRule(ctx(), { name: 'Operations', templateLineageId: y.lineageId, criteria: { departmentIds: [b.deptB] }, validFrom: '2026-01-01' });
    const modes = await owner.db
      .select({ mode: schema.entitlementEligibilityRule.selectionMode })
      .from(schema.entitlementEligibilityRule)
      .where(eq(schema.entitlementEligibilityRule.templateLineageId, x.lineageId));
    expect(modes.map((m) => m.mode)).toEqual(['criteria']);

    // The independent expectation: the criteria resolver's own answer per department.
    const inA = await withTenant(ctx(), (tx) =>
      resolveOrgCriteriaTargets(tx, { criteria: { departmentIds: [b.deptA] }, asOf: TODAY, employmentIds: [...deptA, ...deptB].map((e) => e.id) }),
    );
    expect(new Set(inA)).toEqual(new Set(deptA.map((e) => e.id)));

    const seen = await observeStatements(() => winner(type.id, deptA[0].id));
    expect(seen.result?.templateLineageId).toBe(x.lineageId);
    expect(seen.statements.some((s) => /entitlement_eligibility_member/.test(s.sql)), 'no member read without a named rule').toBe(false);
    expect((await winner(type.id, deptB[0].id))?.templateLineageId).toBe(y.lineageId);
  });

  it('generation decides every employee of a criteria-only type as its criteria say, and a named table elsewhere changes nothing', async () => {
    const type = await newType('Generation');
    const x = await table(type.id, 'Finance generation table');
    const y = await table(type.id, 'Operations generation table');
    await createEligibilityRule(ctx(), { name: 'Finance', templateLineageId: x.lineageId, criteria: { departmentIds: [b.deptA] }, validFrom: '2026-01-01' });
    // Two axes beat one: the most specific rule still wins among criteria rules.
    await createEligibilityRule(ctx(), {
      name: 'Operations full time',
      templateLineageId: y.lineageId,
      criteria: { departmentIds: [b.deptB], employmentTypes: ['full_time'] },
      validFrom: '2026-01-01',
    });
    const req = { year: Number(TODAY.slice(0, 4)), leaveTypeIds: [type.id], targetMode: 'criteria' as const, criteria: {} };
    const before = await previewLeaveGeneration(ctx(), req);
    const decided = new Map(before.decidedBy.map((d) => [d.employmentId, d.templateName]));
    for (const e of deptA) expect(decided.get(e.id), e.name).toBe('Finance generation table');
    for (const e of deptB) expect(decided.get(e.id), e.name).toBe('Operations generation table');

    const elsewhere = await newType('Generation elsewhere');
    const n = await table(elsewhere.id, 'Named elsewhere');
    await named(n.lineageId, [deptA[0].id, deptB[0].id]);
    const after = await previewLeaveGeneration(ctx(), req);
    expect(after.decidedBy).toEqual(before.decidedBy);
    expect(after.lines).toEqual(before.lines);
    expect(after.granted).toBe(before.granted);
  });
});

describe('B · a named table', () => {
  it('resolves to exactly its members, is explained, and refuses the rule editor', async () => {
    const type = await newType('Named');
    const n = await table(type.id, 'Named table');
    await table(type.id, 'Other table');
    const saved = await named(n.lineageId, [deptA[0].id]);
    expect(saved.mode).toBe('named');
    expect(saved.memberCount).toBe(1);

    expect((await winner(type.id, deptA[0].id))?.templateLineageId).toBe(n.lineageId);
    expect(await winner(type.id, deptA[1].id)).toBeNull();

    const [rule] = await owner.db
      .select()
      .from(schema.entitlementEligibilityRule)
      .where(and(eq(schema.entitlementEligibilityRule.templateLineageId, n.lineageId), isNull(schema.entitlementEligibilityRule.validTo)));
    expect(rule.selectionMode).toBe('named');
    expect(rule.name).toBe('Named table');
    expect(rule.criteria).toEqual({ companyIds: [b.companyId] });
    const members = await owner.db
      .select({ employmentId: schema.entitlementEligibilityMember.employmentId })
      .from(schema.entitlementEligibilityMember)
      .where(eq(schema.entitlementEligibilityMember.ruleId, rule.id));
    expect(members.map((m) => m.employmentId)).toEqual([deptA[0].id]);

    const why = await withTenant(ctx(), (tx) =>
      explainEntitlementEligibility(tx, { employmentId: deptA[1].id, leaveTypeId: type.id, asOf: TODAY }),
    );
    expect(why.rules.find((r) => r.ruleLineageId === rule.lineageId)?.notNamed).toBe(true);

    await expect(
      updateEligibilityRule(ctx(), { lineageId: rule.lineageId, criteria: {}, validFrom: rule.validFrom }),
    ).rejects.toThrow(/by name/);
    const scopes = await listEligibilityRuleScopes(ctx());
    expect(scopes.find((s) => s.lineageId === rule.lineageId)?.refusal).toMatch(/by name/);
  });
});

describe('C · the overlap check', () => {
  it('refuses an employee in two tables by name, ignores other leave types and the default table, and clears when fixed', async () => {
    const type = await newType('Overlap');
    const p = await table(type.id, 'Finance staff');
    const q = await table(type.id, 'Chosen few');
    await byCriteria(p.lineageId, { departmentIds: [b.deptA] });

    const refused = await named(q.lineageId, [deptA[0].id]).catch((e) => e);
    expect(refused).toBeInstanceOf(OverlappingEntitlementSelectionError);
    const conflict = (refused as OverlappingEntitlementSelectionError).conflicts.find((c) => c.employmentId === deptA[0].id);
    expect(conflict?.name).toBe(deptA[0].name);
    expect(conflict?.tables.map((t) => t.name).sort()).toEqual(['Chosen few', 'Finance staff']);
    // Nothing of the refused save survived.
    const qRules = await owner.db
      .select({ id: schema.entitlementEligibilityRule.id })
      .from(schema.entitlementEligibilityRule)
      .where(eq(schema.entitlementEligibilityRule.templateLineageId, q.lineageId));
    expect(qRules).toEqual([]);

    // Another leave type's table over the same people is not a conflict.
    const other = await newType('Other type');
    const r = await table(other.id, 'Finance elsewhere');
    await expect(byCriteria(r.lineageId, { departmentIds: [b.deptA] })).resolves.toMatchObject({ mode: 'criteria' });

    // The default table is a fallback, never a conflict, even when it selects everyone.
    const d = await table(type.id, 'Everyone else');
    await setLeaveTypeDefaultTemplate(ctx(), { leaveTypeId: type.id, templateLineageId: d.lineageId });
    await expect(byCriteria(d.lineageId, {})).resolves.toMatchObject({ mode: 'criteria' });

    // Fixed: the named table takes someone the criteria table does not hold.
    await named(q.lineageId, [deptB[0].id]);
    const report = await checkEntitlementTableOverlap(ctx(), { leaveTypeIds: [type.id], asOf: TODAY });
    expect(report.conflictCount).toBe(0);
    expect(report.membersByTable.get(p.lineageId)).toBe(deptA.length);
    expect(report.membersByTable.get(q.lineageId)).toBe(1);
    expect(report.membersByTable.has(d.lineageId)).toBe(false);
    const everyone = await withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria: {}, asOf: TODAY }));
    expect(report.uncoveredByType.get(type.id)).toBe(everyone.length - deptA.length - 1);
  });
});

describe('D · the selection panel', () => {
  it('searches by name and ID, selects all filtered and clears in SQL, keeps the selection, and refuses an empty list', async () => {
    const type = await newType('Panel');
    const s = await table(type.id, 'Panel table');
    const search = (filter: unknown, ops: unknown = []) =>
      searchEntitlementSelection(ctx(), { templateLineageId: s.lineageId, filter, ops, today: TODAY });

    const byName = await search({ search: deptB[1].name });
    expect(byName.rows.map((r) => r.employmentId)).toEqual([deptB[1].id]);
    if (deptB[1].code) {
      const byCode = await search({ search: deptB[1].code });
      expect(byCode.rows.map((r) => r.employmentId)).toContain(deptB[1].id);
    }

    const allA = await search({}, [{ kind: 'addFiltered', filter: { criteria: { departmentIds: [b.deptA] } } }]);
    expect(allA.selected).toBe(deptA.length);
    expect(allA.rows.filter((r) => r.selected).map((r) => r.employmentId).sort()).toEqual(deptA.map((e) => e.id).sort());
    const cleared = await search({}, [{ kind: 'addFiltered', filter: { criteria: { departmentIds: [b.deptA] } } }, { kind: 'clear' }]);
    expect(cleared.selected).toBe(0);
    const lessOne = await search({}, [
      { kind: 'addFiltered', filter: { criteria: { departmentIds: [b.deptA] } } },
      { kind: 'remove', employmentIds: [deptA[0].id] },
    ]);
    expect(lessOne.selected).toBe(deptA.length - 1);

    await expect(
      saveEntitlementTableSelection(ctx(), { templateLineageId: s.lineageId, selection: { mode: 'named', ops: [{ kind: 'clear' }] }, today: TODAY }),
    ).rejects.toBeInstanceOf(EntitlementSelectionError);

    await saveEntitlementTableSelection(ctx(), {
      templateLineageId: s.lineageId,
      selection: { mode: 'named', ops: [{ kind: 'addFiltered', filter: { criteria: { departmentIds: [b.deptA] } } }] },
      today: TODAY,
    });
    const reopened = await search({});
    expect(reopened.selected).toBe(deptA.length);
    const listed = await listEntitlementTableEmployees(ctx(), { templateLineageId: s.lineageId, today: TODAY });
    expect(listed.rows.map((r) => r.employmentId).sort()).toEqual(deptA.map((e) => e.id).sort());
  });
});

describe('E · the Entitlement tab Save', () => {
  it('is refused while two of the type’s tables hold the same employee; other tabs are not', async () => {
    const type = await newType('Tab');
    const x = await table(type.id, 'Legacy one');
    const y = await table(type.id, 'Legacy two');
    // A legacy overlap, written through the old rule editor, which never checked.
    await createEligibilityRule(ctx(), { name: 'One', templateLineageId: x.lineageId, criteria: { departmentIds: [b.deptA] }, validFrom: '2026-01-01' });
    await createEligibilityRule(ctx(), { name: 'Two', templateLineageId: y.lineageId, criteria: { departmentIds: [b.deptA] }, validFrom: '2026-01-01' });
    const commands = [{ kind: 'defaultTable' as const, templateLineageId: null }];
    const refused = await saveLeaveTypeTab(ctx(), { leaveTypeId: type.id, commands, tab: 'entitlement' });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.failures[0].error).toBeInstanceOf(OverlappingEntitlementSelectionError);
    const elsewhere = await saveLeaveTypeTab(ctx(), { leaveTypeId: type.id, commands });
    expect(elsewhere.ok).toBe(true);
    // 69d66f90 — the tables now sit on the one Leave Policy page: its Save is refused the same way when it carries the
    // default table (or an earning card), and not when it carries only the other rules, which the overlap does not affect.
    const policy = await saveLeaveTypeTab(ctx(), { leaveTypeId: type.id, commands, tab: 'policy' });
    expect(policy.ok).toBe(false);
    if (!policy.ok) expect(policy.failures[0].error).toBeInstanceOf(OverlappingEntitlementSelectionError);
    const before = await owner.db.select({ v: schema.leaveType.backdatingLimitDays }).from(schema.leaveType).where(eq(schema.leaveType.id, type.id));
    const rulesOnly = await saveLeaveTypeTab(ctx(), {
      leaveTypeId: type.id,
      tab: 'policy',
      commands: [{ kind: 'type', identity: false, params: { id: type.id, name: type.name, backdatingLimitDays: 4 } }],
    });
    expect(rulesOnly.ok, 'a Leave Policy save without the tables is not held up by them').toBe(true);
    const after = await owner.db.select({ v: schema.leaveType.backdatingLimitDays }).from(schema.leaveType).where(eq(schema.leaveType.id, type.id));
    expect(before[0].v).not.toBe(4);
    expect(after[0].v).toBe(4);
  });
});

describe('F · health, the Location axis and the code check', () => {
  it('raises the finding only when measured above zero', () => {
    const lt: HealthLeaveType = {
      id: 't',
      name: 'T',
      accrualMethod: 'annual',
      accrualUnconfigured: false,
      daysFromLeaveCreditOnly: false,
      defaultEntitlementTemplateLineageId: null,
      archived: false,
      earnedMethodNotAnnualLeave: false,
    };
    const run = (n?: number) =>
      leaveTypeConfigHealth({ leaveType: { ...lt, employeesInSeveralTables: n }, templates: [], rules: [], grades: [], today: TODAY });
    expect(run(3).findings).toContain('employees_in_several_tables');
    expect(run(3).employeesInSeveralTables).toBe(3);
    expect(run(0).findings).not.toContain('employees_in_several_tables');
    expect(run(undefined).findings).not.toContain('employees_in_several_tables');
  });

  it('matches by work location as at the date; the retired key stays inert; approval templates refuse it', async () => {
    const [loc] = await owner.db
      .insert(schema.location)
      .values({ tenantId: b.tenantId, companyId: b.companyId, code: `L${tag()}`, name: 'Fictional Site' })
      .returning({ id: schema.location.id });
    await owner.db.execute(
      sql`update assignment set location_id = ${loc.id}::uuid where employment_id = ${deptB[0].id}::uuid and superseded_at is null`,
    );
    const ids = [...deptA, ...deptB].map((e) => e.id);
    const at = (criteria: OrgCriteria) =>
      withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria, asOf: TODAY, employmentIds: ids }));
    expect(await at({ workLocationIds: [loc.id] })).toEqual([deptB[0].id]);
    // The retired key, as a record stored before ADR-0086 carries it: inert, so it narrows nobody.
    expect((await at({ locationIds: [loc.id] } as unknown as OrgCriteria)).sort()).toEqual([...ids].sort());

    const type = await newType('Site');
    const t = await table(type.id, 'Site table');
    const rule = await createEligibilityRule(ctx(), {
      name: 'Site',
      templateLineageId: t.lineageId,
      criteria: { workLocationIds: [loc.id] },
      validFrom: '2026-01-01',
    });
    const scopes = await listEligibilityRuleScopes(ctx());
    expect(scopes.find((s) => s.lineageId === rule.lineageId)?.refusal).toBeTruthy();
  });

  it('names the leave type that already uses a code, case-insensitively', async () => {
    const type = await newType('Coded');
    expect((await findLeaveTypeWithCode(ctx(), { code: type.code.toLowerCase() }))?.id).toBe(type.id);
    expect(await findLeaveTypeWithCode(ctx(), { code: type.code, excludeLeaveTypeId: type.id })).toBeNull();
  });
});
