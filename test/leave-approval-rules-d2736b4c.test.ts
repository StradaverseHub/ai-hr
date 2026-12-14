/**
 * d2736b4c part 2 — leave type tab 5 "Who approves it": priority rules (core/leave-approval-rules.ts, migration 8990).
 *
 *  1. The one-off conversion replays every employee before it writes anything: a dry run writes nothing; applying it
 *     writes the rules (identical rules of two companies merged into one line, a day-range rule above the rule for
 *     everyone), archives the old assignments, records the cutover, and nobody's chain changes. Old assignment writers
 *     are refused afterwards, and a second conversion is refused.
 *  2. After the conversion the first rule that fits decides: named employees, a grade group with a day range, a
 *     department; "Everyone else" is the default template, then the built-in chain. A real request writes the steps of
 *     the rule's template.
 *  3. The list checks (a rule for everyone above others, duplicate priorities, a stale list) and the company scope: a
 *     company-scoped administrator adds a rule for their company and cannot change another company's rule.
 *  4. A template a current rule uses cannot be made inactive, and a company a current rule names is retained.
 * All names are invented.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { previewApprovalChain, previewLeaveTypeApproval, requestLeave } from '../core/leave';
import {
  assignApprovalTemplate,
  createApprovalTemplate,
  setApprovalTemplateActive,
  setTenantDefaultTemplate,
} from '../core/leave-approval-template';
import { createLeaveApprovalRule } from '../core/leave-approval-policy';
import { ASSIGNMENTS_MOVED_MESSAGE } from '../core/leave-approval-cutover';
import { LeaveRuleError, convertLeaveApprovalRules, leaveRuleCatalogue, loadLeaveTypeRulesView, saveLeaveApprovalRules, searchLeaveRuleEmployees } from '../core/leave-approval-rules';
import { accessConfigurationStore } from '../core/access-configuration-store';
import { previewAccessConfiguration, saveAccessConfiguration } from '../core/access-configuration';
import type { LeaveRuleDraft } from '../lib/leave-approval-rules';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let companyB: string, deptB1: string;
const ctx = () => adminCtx(b);
const scoped = (companyId: string): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId }] });

const hire = (name: string, companyId: string, departmentId: string, gradeId: string | null = null) =>
  hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `d273r_${randomUUID().slice(0, 8)}@fixture.test` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01', gradeId,
  });
const template = async (name: string, kinds: string[]) =>
  (await createApprovalTemplate(ctx(), { name, description: null,
    levels: kinds.map((kind) => ({ kind, employmentId: null, alternates: [] })) })).id;
const kindsOf = async (employmentId: string, days: number) =>
  (await previewApprovalChain(ctx(), { employmentId, leaveTypeId: b.annualLeaveTypeId, days }))!.levels.map((l) => l.kind);
const currentRules = async () =>
  owner.db.select({ lineageId: schema.leaveApprovalRule.lineageId, version: schema.leaveApprovalRule.version, priority: schema.leaveApprovalRule.priority,
    companyIds: schema.leaveApprovalRule.companyIds, criteria: schema.leaveApprovalRule.criteria, minDays: schema.leaveApprovalRule.minDays,
    maxDays: schema.leaveApprovalRule.maxDays, templateId: schema.leaveApprovalRule.templateId })
    .from(schema.leaveApprovalRule)
    .where(and(eq(schema.leaveApprovalRule.leaveTypeId, b.annualLeaveTypeId), isNull(schema.leaveApprovalRule.supersededAt)))
    .orderBy(schema.leaveApprovalRule.priority);
const asDrafts = (rows: Awaited<ReturnType<typeof currentRules>>): LeaveRuleDraft[] =>
  rows.map((r) => ({ lineageId: r.lineageId, priority: r.priority, companyIds: [...r.companyIds].sort(), criteria: r.criteria as LeaveRuleDraft['criteria'],
    minDays: r.minDays, maxDays: r.maxDays, templateId: r.templateId }));
const basisOf = (rows: Awaited<ReturnType<typeof currentRules>>) => rows.map((r) => ({ lineageId: r.lineageId, version: r.version }));
const save = (who: SessionContext, rules: unknown[], basis: { lineageId: string; version: number }[]) =>
  saveLeaveApprovalRules(who, { leaveTypeId: b.annualLeaveTypeId, rules, basis });
async function refusal(work: Promise<unknown>): Promise<LeaveRuleError> {
  const error = await work.then(() => null, (e: unknown) => e);
  expect(error, 'refused').toBeInstanceOf(LeaveRuleError);
  return error as LeaveRuleError;
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  companyB = c.id;
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: companyB, name: 'Fictional Operations' }).returning({ id: schema.department.id });
  deptB1 = d.id;
});

describe('d2736b4c part 2 — the one-off conversion', () => {
  it('replays every employee, writes nothing on a dry run, then converts without changing anyone\'s chain', async () => {
    const subject = await hire('Fictional Subject', b.companyId, b.deptA);
    const manager = await hire('Fictional Manager', b.companyId, b.deptA);
    const second = await hire('Fictional Second Company Staff', companyB, deptB1);
    await setReportingLine(ctx(), { subordinateEmploymentId: subject.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    const twoLevel = await template('Fictional Superior then HR', ['direct_manager', 'hr_admin']);
    const hrOnly = await template('Fictional HR only', ['hr_admin']);
    await assignApprovalTemplate(ctx(), { templateId: twoLevel, companyIds: [b.companyId, companyB], leaveTypeIds: [b.annualLeaveTypeId] });
    await assignApprovalTemplate(ctx(), { templateId: hrOnly, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId], minDays: 3 });
    const before = { short: await kindsOf(subject.employmentId, 1), long: await kindsOf(subject.employmentId, 5), second: await kindsOf(second.employmentId, 5) };
    expect(before).toEqual({ short: ['direct_manager', 'hr_admin'], long: ['hr_admin'], second: ['direct_manager', 'hr_admin'] });

    const dry = await convertLeaveApprovalRules(ctx(), { apply: false });
    expect(dry).toMatchObject({ applied: false, oldRules: 3, differences: 0 });
    expect(dry.employmentsChecked).toBeGreaterThanOrEqual(3);
    expect(dry.casesChecked).toBeGreaterThan(0);
    expect(await currentRules(), 'a dry run writes no rule').toEqual([]);
    expect(await owner.db.select().from(schema.leaveApprovalRuleCutover)).toEqual([]);

    const applied = await convertLeaveApprovalRules(ctx(), { apply: true });
    expect(applied).toMatchObject({ applied: true, differences: 0, newRules: 2 });
    const rules = await currentRules();
    expect(rules.map((r) => ({ priority: r.priority, companies: [...r.companyIds].sort(), min: r.minDays, template: r.templateId }))).toEqual([
      { priority: 1, companies: [b.companyId], min: 3, template: hrOnly },
      { priority: 2, companies: [b.companyId, companyB].sort(), min: null, template: twoLevel },
    ]);
    const [cut] = await owner.db.select({ tenantId: schema.leaveApprovalRuleCutover.tenantId }).from(schema.leaveApprovalRuleCutover);
    expect(cut.tenantId).toBe(b.tenantId);
    const stillActive = await owner.db.select({ id: schema.leaveApprovalPolicy.id }).from(schema.leaveApprovalPolicy)
      .where(and(eq(schema.leaveApprovalPolicy.tenantId, b.tenantId), eq(schema.leaveApprovalPolicy.active, true)));
    expect(stillActive, 'the old assignments are history').toEqual([]);
    expect({ short: await kindsOf(subject.employmentId, 1), long: await kindsOf(subject.employmentId, 5), second: await kindsOf(second.employmentId, 5) }).toEqual(before);
    const test = await previewLeaveTypeApproval(ctx(), { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, days: 5 });
    expect(test).toMatchObject({ source: 'rule', ruleId: rules[0].lineageId, templateId: hrOnly });

    await expect(assignApprovalTemplate(ctx(), { templateId: hrOnly, companyIds: [companyB], leaveTypeIds: [b.annualLeaveTypeId] })).rejects.toThrow(ASSIGNMENTS_MOVED_MESSAGE);
    await expect(createLeaveApprovalRule(ctx(), { companyId: companyB, levels: ['hr_admin'] })).rejects.toThrow(ASSIGNMENTS_MOVED_MESSAGE);
    expect((await refusal(convertLeaveApprovalRules(ctx(), { apply: true }))).code).toBe('invalid');
  }, 120_000);

  it('needs an administrator of every company, and editing waits for the conversion', async () => {
    expect((await refusal(convertLeaveApprovalRules(scoped(b.companyId), { apply: false }))).code).toBe('scope');
    const t = await template('Fictional Early', ['hr_admin']);
    const early = await refusal(save(ctx(), [{ lineageId: null, priority: 1, companyIds: [b.companyId], criteria: {}, minDays: null, maxDays: null, templateId: t }], []));
    expect(early.code).toBe('notConverted');
  }, 60_000);
});

describe('d2736b4c part 2 — the first rule that fits decides', () => {
  it('named employees, a grade group with a day range, a department, then Everyone else', async () => {
    expect((await convertLeaveApprovalRules(ctx(), { apply: true })).applied, 'a tenant with no assignments converts').toBe(true);
    const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: 'FG1', name: 'Fictional Grade One' }).returning({ id: schema.jobGrade.id });
    const [group] = await owner.db.insert(schema.gradeGroup).values({ tenantId: b.tenantId, name: 'Fictional Grade Group' }).returning({ id: schema.gradeGroup.id });
    await owner.db.insert(schema.gradeGroupMember).values({ tenantId: b.tenantId, gradeGroupId: group.id, gradeId: grade.id });
    const graded = await hire('Fictional Graded', b.companyId, b.deptA, grade.id);
    const manager = await hire('Fictional Graded Manager', b.companyId, b.deptA);
    const named = await hire('Fictional Named', b.companyId, b.deptA);
    const finance = await hire('Fictional Other Department', b.companyId, b.deptB);
    await setReportingLine(ctx(), { subordinateEmploymentId: graded.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
    const hrOnly = await template('Fictional HR', ['hr_admin']);
    const twoLevel = await template('Fictional Superior and HR', ['direct_manager', 'hr_admin']);
    const fallbackDefault = await template('Fictional Default', ['hr_manager']);
    await setTenantDefaultTemplate(ctx(), fallbackDefault);

    const draft = (priority: number, criteria: object, templateId: string, maxDays: number | null = null) =>
      ({ lineageId: null, priority, companyIds: [b.companyId], criteria, minDays: null, maxDays, templateId });
    const result = await save(ctx(), [
      draft(30, { departmentIds: [b.deptB] }, hrOnly),
      draft(10, { employeeIds: [named.employmentId] }, hrOnly),
      draft(20, { gradeGroupIds: [group.id] }, twoLevel, 2),
    ], []);
    expect(result.changed).toBe(3);
    const rules = await currentRules();
    expect(rules.map((r) => r.priority)).toEqual([10, 20, 30]);

    const decide = async (employmentId: string, days: number) => {
      const r = await previewLeaveTypeApproval(ctx(), { employmentId, leaveTypeId: b.annualLeaveTypeId, days });
      return { source: r!.source, templateId: r!.templateId, priority: rules.find((x) => x.lineageId === r!.ruleId)?.priority ?? null };
    };
    expect(await decide(named.employmentId, 1)).toEqual({ source: 'rule', templateId: hrOnly, priority: 10 });
    expect(await decide(graded.employmentId, 2)).toEqual({ source: 'rule', templateId: twoLevel, priority: 20 });
    expect(await decide(graded.employmentId, 3), 'outside the day range: nothing fits').toEqual({ source: 'tenant-default', templateId: fallbackDefault, priority: null });
    expect(await decide(finance.employmentId, 5)).toEqual({ source: 'rule', templateId: hrOnly, priority: 30 });
    expect(await decide(manager.employmentId, 1)).toEqual({ source: 'tenant-default', templateId: fallbackDefault, priority: null });
    await setTenantDefaultTemplate(ctx(), null);
    expect(await decide(manager.employmentId, 1)).toEqual({ source: 'fallback', templateId: null, priority: null });
    expect(await kindsOf(manager.employmentId, 1), 'the built-in chain').toEqual(['direct_manager', 'hr_admin']);

    // A real request follows the rule's template: two levels, so it writes both steps.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: graded.employmentId, leaveTypeId: b.annualLeaveTypeId,
      entryType: 'accrual', days: '20.00', effectiveOn: '2026-01-01' });
    const { leaveRequestId } = await requestLeave(ctx(), { employmentId: graded.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: '2026-07-21', endDate: '2026-07-21' });
    const steps = await owner.db.select({ kind: schema.leaveApprovalStep.approverKind }).from(schema.leaveApprovalStep)
      .where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId)).orderBy(schema.leaveApprovalStep.stepIndex);
    expect(steps.map((s) => s.kind)).toEqual(['direct_manager', 'hr_admin']);
  }, 120_000);
});

describe('d2736b4c part 2 — the list checks and the company scope', () => {
  it('refuses a rule for everyone above others, a duplicate priority and a stale list; scopes edits to the administrator\'s companies', async () => {
    await convertLeaveApprovalRules(ctx(), { apply: true });
    const t = await template('Fictional Check Template', ['hr_admin']);
    const rule = (priority: number, companyIds: string[], criteria: object = {}) =>
      ({ lineageId: null, priority, companyIds, criteria, minDays: null, maxDays: null, templateId: t });
    const hides = await refusal(save(ctx(), [rule(1, [b.companyId]), rule(2, [b.companyId], { departmentIds: [b.deptA] })], []));
    expect(hides.code).toBe('hidesRulesBelow');
    expect(hides.row).toBe(1);
    expect((await refusal(save(ctx(), [rule(1, [b.companyId], { departmentIds: [b.deptA] }), rule(1, [companyB])], []))).code).toBe('duplicatePriority');
    // A rule for everyone of one company does not hide another company's rules below it.
    await save(ctx(), [rule(1, [b.companyId], { departmentIds: [b.deptA] }), rule(2, [b.companyId]), rule(3, [companyB])], []);
    const saved = await currentRules();
    expect(saved).toHaveLength(3);

    expect((await refusal(save(ctx(), asDrafts(saved), []))).code, 'a list loaded before the save is stale').toBe('stale');

    // A company-scoped administrator of company B: adds a rule for B, leaves A's rules as they are.
    const onlyB = scoped(companyB);
    const drafts = asDrafts(saved);
    const added = await save(onlyB, [...drafts.slice(0, 2), { ...rule(3, [companyB], { departmentIds: [deptB1] }) }, { ...drafts[2], priority: 4 }], basisOf(saved));
    expect(added.changed).toBe(3);
    const afterB = await currentRules();
    expect(afterB.map((r) => r.priority)).toEqual([1, 2, 3, 4]);
    // Row security decides the scope (owner decision 14 Dec 2026, option A); the service reads no admin scope itself.
    // Supersede path: company A's rule is invisible to B's update, so fewer rows change than were asked for.
    const changeA = asDrafts(afterB).map((d, i) => (i === 0 ? { ...d, criteria: { departmentIds: [b.deptB] } } : d));
    expect((await refusal(save(onlyB, changeA, basisOf(afterB)))).code).toBe('scope');
    const removeA = asDrafts(afterB).slice(1);
    expect((await refusal(save(onlyB, removeA, basisOf(afterB)))).code).toBe('scope');
    // Insert path: a new rule naming a company B does not administer fails the insert's WITH CHECK (42501). A third
    // company with no rules yet, so the list checks (a rule for everyone above) pass and row security decides.
    const [c3] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Third Sdn Bhd' }).returning({ id: schema.company.id });
    const addOther = [...asDrafts(afterB), { ...rule(5, [c3.id]) }];
    expect((await refusal(save(onlyB, addOther, basisOf(afterB)))).code).toBe('scope');
    // And alongside a change B may make (its own rule moved down): the whole save rolls back.
    const mixed = asDrafts(afterB).map((d) => (d.priority === 4 ? { ...d, priority: 7 } : d));
    expect((await refusal(save(onlyB, [...mixed, { ...rule(6, [c3.id, companyB], { departmentIds: [deptB1] }) }], basisOf(afterB)))).code).toBe('scope');
    expect(await currentRules(), 'every refused save rolled back').toEqual(afterB);
    // Row security refuses the same write made directly.
    const refused = await withTenant(onlyB, (tx) => tx.update(schema.leaveApprovalRule).set({ supersededAt: sql`now()` })
      .where(eq(schema.leaveApprovalRule.lineageId, afterB[0].lineageId)).returning({ id: schema.leaveApprovalRule.id }));
    expect(refused, 'no row of company A is visible to the update').toEqual([]);
  }, 120_000);

  it('keeps a template a rule uses active, and a company a rule names', async () => {
    await convertLeaveApprovalRules(ctx(), { apply: true });
    const t = await template('Fictional Kept Template', ['hr_admin']);
    await save(ctx(), [{ lineageId: null, priority: 1, companyIds: [companyB], criteria: {}, minDays: null, maxDays: null, templateId: t }], []);
    await expect(setApprovalTemplateActive(ctx(), t, false)).rejects.toThrow();
    const inUse = await withTenant(ctx(), (tx) => tx.execute<{ held: boolean }>(sql`select app.leave_approval_rule_company_in_use(${companyB}::uuid) as held`));
    expect(Array.from(inUse)[0].held).toBe(true);
    const free = await withTenant(ctx(), (tx) => tx.execute<{ held: boolean }>(sql`select app.leave_approval_rule_company_in_use(${b.companyId}::uuid) as held`));
    expect(Array.from(free)[0].held).toBe(false);
    await owner.db.delete(schema.department).where(eq(schema.department.id, deptB1));
    const deleted = await owner.db.delete(schema.company).where(eq(schema.company.id, companyB)).then(() => null, (e: unknown) => e);
    let message = '';
    for (let depth = 0, value = deleted; depth < 8 && value && typeof value === 'object'; depth++) {
      message += ' ' + String((value as { message?: unknown }).message ?? '');
      value = (value as { cause?: unknown }).cause;
    }
    expect(message).toMatch(/retained by a leave approval rule/);
  }, 120_000);
});

describe('d2736b4c part 2 — the employee search, picker labels and lock read Workforce view (owner decision 14 Dec 2026, option A)', () => {
  const restore = () => owner.db.execute(sql`update access_capability set supported=false,bindings='[]'::jsonb where id='workforce.view'`);
  afterAll(restore);
  it('an administrator whose Workforce view is denied gets no staff, no labels and only locked rows', async () => {
    await restore();
    await convertLeaveApprovalRules(ctx(), { apply: true });
    const staff = await hire('Fictional Searchable', b.companyId, b.deptA);
    const other = await hire('Fictional Other Company Staff', companyB, deptB1);
    const admin = (): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] });
    const search = async () => (await searchLeaveRuleEmployees(admin(), { companyIds: [b.companyId, companyB], query: 'Fictional', after: null })).rows.map((r) => r.id).sort();
    const deny = async (companyId: string) => {
      const before = await withTenant(admin(), (tx) => accessConfigurationStore.loadCurrent(tx, admin()));
      const edit = { expectedRevision: before.snapshot.revision, command: { kind: 'setOverride' as const, userId: b.adminUserId, capabilityId: 'workforce.view', companyId, effect: 'deny' as const } };
      const preview = await previewAccessConfiguration(admin(), edit, accessConfigurationStore);
      await saveAccessConfiguration(admin(), { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
    };
    expect(await search(), 'non-vacuous before the override').toEqual([staff.employmentId, other.employmentId].sort());
    expect((await loadLeaveTypeRulesView(admin())).adminCompanyIds).toEqual([b.companyId, companyB].sort());
    expect((await leaveRuleCatalogue(admin())).departments.length).toBeGreaterThan(0);

    await owner.db.execute(sql`update access_capability set supported=true,bindings='[{"owner":"canonical-photo-independent-purpose-fixture","operation":"read"}]'::jsonb where id='workforce.view'`);
    await deny(b.companyId);
    expect(await search(), 'one company denied: its staff are gone').toEqual([other.employmentId]);
    expect((await loadLeaveTypeRulesView(admin())).adminCompanyIds, 'its rows show as locked').toEqual([companyB]);
    await deny(companyB);
    expect(await search(), 'every company denied: nothing').toEqual([]);
    expect((await loadLeaveTypeRulesView(admin())).adminCompanyIds).toEqual([]);
    expect((await leaveRuleCatalogue(admin())).departments, 'no labels').toEqual([]);
    await restore();
  }, 120_000);
});
