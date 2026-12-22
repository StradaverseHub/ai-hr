/**
 * Board fda51b37 — EVERY TEMPLATE STORED BEFORE PER-LEVEL MODES KEEPS ITS EXACT BEHAVIOUR.
 *
 * Written before the change and first run against the code it protects. Each stored shape goes through the live code and
 * through the frozen copy in test/helpers/leave-approval-levels-reference.ts:
 *  - it parses to the same levels and stores back the same bytes (and a save with no change leaves the column alone);
 *  - it compares equal to the same chains as before;
 *  - a real request writes exactly the same leave_approval_step rows, for an employee every relationship resolves for and
 *    for one with no superior and no department head.
 * The table of literal steps below does not come from either implementation. All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import { applyChainDropRules, requestLeave, requiresApprovalSteps } from '../core/leave';
import { getApprovalTemplate, updateApprovalTemplate } from '../core/leave-approval-template';
import { levelKey, sanitizeApprovalLevels, sanitizeLevels, serializeApprovalLevels } from '../lib/leave-approval-kinds';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import {
  referenceLevelKey, referenceRequiresSteps, referenceSanitize, referenceSerialize, referenceSteps, storedLevelShapes,
  type ReferenceFacts, type ReferenceStep,
} from './helpers/leave-approval-levels-reference';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('fda51b37 baseline — parse, store and compare', () => {
  const shapes = storedLevelShapes(A, B);
  it('covers bare strings, named people, alternates and leftovers', () => {
    expect(shapes.filter((s) => s.canonical).length).toBeGreaterThanOrEqual(17);
    expect(shapes.filter((s) => !s.canonical).length).toBeGreaterThanOrEqual(8);
  });
  it.each(shapes)('$name: same levels, same bytes', ({ stored, canonical }) => {
    const levels = sanitizeApprovalLevels(stored);
    // JSON text, not toEqual: an added `undefined` key or a changed key order is a difference here.
    expect(JSON.stringify(levels)).toBe(JSON.stringify(referenceSanitize(stored)));
    expect(levels.map((l) => Object.keys(l))).toEqual(levels.map(() => ['kind', 'employmentId', 'alternates']));
    expect(JSON.stringify(serializeApprovalLevels(levels))).toBe(JSON.stringify(referenceSerialize(referenceSanitize(stored))));
    if (canonical) expect(JSON.stringify(serializeApprovalLevels(levels))).toBe(JSON.stringify(stored));
    expect(levels.map(levelKey)).toEqual(referenceSanitize(stored).map(referenceLevelKey));
    expect(sanitizeLevels(stored)).toEqual(referenceSanitize(stored).map((l) => l.kind));
    expect(requiresApprovalSteps(levels)).toBe(referenceRequiresSteps(referenceSanitize(stored)));
  });
  it('the drop rule keeps and skips the same levels', () => {
    let skipped = 0;
    for (const hasManager of [true, false]) for (const managerManager of [A, null]) for (const deptHead of [A, null]) for (const buHead of [A, null]) {
      for (const { name, stored } of shapes) {
        const facts: ReferenceFacts = { hasManager, managerManager, deptHead, buHead };
        const live = applyChainDropRules(sanitizeApprovalLevels(stored), { ...facts, endedFixedApprovers: [] });
        skipped += live.filter((l) => !l.kept).length;
        if (!referenceRequiresSteps(referenceSanitize(stored))) continue;
        expect(live.filter((l) => l.kept).map((l) => l.kind), name).toEqual(referenceSteps(stored, facts).map((s) => s.approverKind));
      }
    }
    expect(skipped, 'some levels were skipped, so the rule was exercised').toBeGreaterThan(0);
  });
});

let b: Base;
type Hired = { personId: string; employmentId: string };
let full: Hired, bare: Hired, manager: Hired, grand: Hired, head: Hired, unitHead: Hired, namedA: Hired, namedB: Hired;
const ctx = () => adminCtx(b);
const year = todayInKualaLumpur().slice(0, 4);
const hire = (name: string, departmentId: string) => hireEmployee(ctx(), {
  person: { fullName: name, primaryEmail: `fda5_${randomUUID().slice(0, 8)}@t.local` },
  companyId: b.companyId, departmentId, employmentType: 'full_time', hiredOn: '2020-01-01',
});
const stepsOf = async (leaveRequestId: string): Promise<ReferenceStep[]> => owner.db
  .select({
    stepIndex: schema.leaveApprovalStep.stepIndex, approverKind: schema.leaveApprovalStep.approverKind,
    approverEmploymentId: schema.leaveApprovalStep.approverEmploymentId, approverAlternates: schema.leaveApprovalStep.approverAlternates,
  })
  .from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId))
  .orderBy(asc(schema.leaveApprovalStep.stepIndex)) as Promise<ReferenceStep[]>;

beforeAll(migrateTestDb);
afterAll(closeAll);

describe('fda51b37 baseline — the steps a request writes', () => {
  beforeEach(async () => {
    await resetDb();
    b = await seedBase();
    full = await hire('Fictional Applicant', b.deptA);
    bare = await hire('Fictional Unlinked Applicant', b.deptB);
    manager = await hire('Fictional Superior', b.deptB);
    grand = await hire('Fictional Second Superior', b.deptB);
    head = await hire('Fictional Department Head', b.deptB);
    unitHead = await hire('Fictional Unit Head', b.deptB);
    namedA = await hire('Fictional Named One', b.deptB);
    namedB = await hire('Fictional Named Two', b.deptB);
    for (const [sub, mgr] of [[full, manager], [manager, grand]]) {
      await setReportingLine(ctx(), { subordinateEmploymentId: sub.employmentId, managerEmploymentId: mgr.employmentId, lineType: 'administrative', validFrom: '2020-01-01' });
    }
    const [unit] = await owner.db.insert(schema.businessUnit)
      .values({ tenantId: b.tenantId, companyId: b.companyId, code: 'FU', name: 'Fictional Unit', headEmploymentId: unitHead.employmentId })
      .returning({ id: schema.businessUnit.id });
    await owner.db.update(schema.department).set({ headEmploymentId: head.employmentId, businessUnitId: unit.id }).where(eq(schema.department.id, b.deptA));
  });

  it('every stored shape writes the same rows as before, and a save with no change keeps the stored bytes', async () => {
    const [tpl] = await owner.db.insert(schema.leaveApprovalTemplate)
      .values({ tenantId: b.tenantId, name: 'Fictional baseline', levels: ['hr_admin'], isTenantDefault: true })
      .returning({ id: schema.leaveApprovalTemplate.id });
    const levelsText = async () => (await owner.db.select({ t: sql<string>`${schema.leaveApprovalTemplate.levels}::text` })
      .from(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.id, tpl.id)))[0].t;
    const a = namedA.employmentId, z = namedB.employmentId;
    const everything: ReferenceFacts = { hasManager: true, managerManager: grand.employmentId, deptHead: head.employmentId, buHead: unitHead.employmentId };
    const nothing: ReferenceFacts = { hasManager: false, managerManager: null, deptHead: null, buHead: null };
    // Hand-written, from the approved behaviour rather than from either implementation.
    const literal: Record<string, unknown[]> = {
      'one level: direct_manager': [],
      'one level: hr_admin': [['hr_admin', null, null]],
      'superior then HR': [['direct_manager', null, null], ['hr_admin', null, null]],
      'one named person': [['specific_employee', a, null]],
      'superior or HR': [['direct_manager', null, ['hr_admin']]],
      'superior or a named person': [['direct_manager', null, [{ kind: 'specific_employee', employmentId: a }]]],
      'two named people, either one': [['specific_employee', a, [{ kind: 'specific_employee', employmentId: z }]]],
      'mixed levels with alternates': [
        ['department_head', null, ['business_unit_head', { kind: 'specific_employee', employmentId: z }]],
        ['manager_manager', null, null],
        ['specific_employee', a, ['hr_manager', 'payroll']],
        ['hr_admin', null, null],
      ],
    };
    // One working day per shape, so no two requests of one employee overlap.
    const workingDays = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(Number(year), 5, 1 + i)))
      .filter((d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6).map((d) => d.toISOString().slice(0, 10));
    const seenLiteral = new Set<string>();
    // A stored template with no usable level is not a chain (it falls back); those shapes are covered by the parse test.
    const shapes = storedLevelShapes(a, z).filter((s) => referenceSanitize(s.stored).length > 0);
    expect(shapes.length).toBeGreaterThanOrEqual(22);
    for (const { name, stored, canonical } of shapes) {
      await owner.db.update(schema.leaveApprovalTemplate).set({ levels: stored as unknown[] }).where(eq(schema.leaveApprovalTemplate.id, tpl.id));
      const startDate = workingDays.shift()!;
      for (const [who, facts] of [[full, everything], [bare, nothing]] as const) {
        const { leaveRequestId } = await requestLeave(ctx(), { employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate, endDate: startDate });
        const rows = await stepsOf(leaveRequestId);
        expect(rows, `${name} (${who === full ? 'everything resolves' : 'nobody resolves'})`).toEqual(referenceSteps(stored, facts));
        if (who === full && literal[name]) {
          seenLiteral.add(name);
          expect(rows.map((r) => [r.approverKind, r.approverEmploymentId, r.approverAlternates]), name).toEqual(literal[name]);
        }
      }
      if (!canonical) continue;
      const before = await levelsText();
      const opened = await getApprovalTemplate(ctx(), tpl.id);
      await updateApprovalTemplate(ctx(), tpl.id, { name: opened!.name, description: opened!.description, levels: opened!.levels, cc: opened!.cc });
      expect(await levelsText(), `${name}: opened and saved unchanged`).toBe(before);
    }
    expect([...seenLiteral].sort()).toEqual(Object.keys(literal).sort());
  });
});
