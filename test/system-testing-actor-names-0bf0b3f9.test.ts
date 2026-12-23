/**
 * Board 0bf0b3f9 follow-up (commit 025c62fc0a): System Testing history actors (publisher, last editor, runner) are named
 * through the names-only app.actor_display_names (10360) by testingActorNamesTx, so a company-scoped administrator still
 * sees who acted when that person's row lies outside their companies.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - Publisher: employed only in C2, a group-wide HR administrator, who drafts and publishes a test instruction;
 *  - Tester: employed only in C2 (employee role), assigned the case, who runs and saves an observation;
 *  - Reader: employed in C1, an HR administrator scoped to C1, who reads the Testing library case and the team execution.
 * Everything is read as the restricted application role through the real reader functions; row security is not mocked.
 * Expected names come from an independent owner read of person.full_name.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { createCompany, createDepartment } from '../core/admin';
import { hireEmployee } from '../core/org';
import {
  assignTestingCase, beginTestingExecution, getTestingExecution, getTestingLibraryCase, publishTestInstruction,
  saveTestInstructionDraft, saveTestingExecution,
} from '../core/system-testing';
import { testingActorNamesTx } from '../core/system-testing-actors';
import { listTestingAssignments } from '../core/system-testing-workspace';
import type { InstructionDefinition } from '../lib/system-testing/model';
import { todayInKualaLumpur } from '../lib/hr-date';

const guide: InstructionDefinition = { format: 1, title: 'Fictional actor names save/reopen', objective: 'Check an ordinary saved preferred name.', functionKey: 'personnel.profile', area: 'personnel', moduleCode: 'employees', category: 'functional', priority: 'high', active: true, prerequisites: ['Use the fictional assigned employee.'], testData: ['A fictional preferred name.'], steps: [{ id: 'save', action: 'Save the fictional preferred name in Personnel.', expected: 'Save succeeds.' }], expectedBehavior: 'Saved data remains visible.', expectedFunction: 'Canonical Personnel profile write/read.', permissions: ['Company HR access to the fictional employee.'], jurisdiction: null, configuration: null, screenKeys: ['personnelAdmin'] };

let b: Base, c2: string;
let publisher: SessionContext, tester: SessionContext, reader: SessionContext;
const persons: Record<'publisher' | 'tester' | 'reader', string> = {} as never;
let caseId: string, versionId: string, executionId: string;

const group = (base: Base): SessionContext => ({ tenantId: base.tenantId, userId: base.adminUserId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] });
async function hire(name: string, companyId: string, departmentId: string) {
  return hireEmployee({ ...await entitledCtx(b), grants: [{ role: 'hr_admin', companyId: null }] }, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replace(/\s+/g, '.')}.${randomUUID().slice(0, 8)}@testing-names.test` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: todayInKualaLumpur(),
  });
}
async function login(personId: string, role: 'employee' | 'hr_admin', companyId: string | null): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, personId, role);
  if (role === 'hr_admin') await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${userId}::uuid and role='hr_admin'`);
  return { ...await entitledCtx(b, [role]), userId, personId, roles: [role], grants: [{ role, companyId }] };
}
async function fullName(personId: string): Promise<string> {
  const [row] = await owner.client<{ name: string }[]>`select full_name as name from person where id = ${personId}::uuid`;
  expect(row?.name, 'fixture person exists').toBeTruthy();
  return row.name;
}
const personRows = (ctx: SessionContext, personId: string) =>
  withTenant(ctx, async (tx) => (await tx.execute(sql`select 1 from person where id = ${personId}::uuid`)).length);

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'system_testing', 'active');
  c2 = (await createCompany(group(b), { legalName: 'Fictional Testing Names Second Sdn Bhd', country: 'MY', currency: 'MYR' })).id;
  const c2dept = (await createDepartment(group(b), { companyId: c2, name: 'Fictional Testing Names Operations' })).id;
  persons.publisher = (await hire('Testing Names Publisher', c2, c2dept)).personId;
  persons.tester = (await hire('Testing Names Tester', c2, c2dept)).personId;
  persons.reader = (await hire('Testing Names C1 Reader', b.companyId, b.deptB)).personId;
  publisher = await login(persons.publisher, 'hr_admin', null);
  tester = await login(persons.tester, 'employee', null);
  reader = await login(persons.reader, 'hr_admin', b.companyId);

  const draft = await saveTestInstructionDraft(publisher, { caseId: null, expectedRevision: 0, definition: guide });
  const version = await publishTestInstruction(publisher, { caseId: draft.caseId, expectedDraftRevision: draft.revision, expectedVersionId: null });
  caseId = draft.caseId; versionId = version.versionId;
  const assignment = await assignTestingCase(publisher, { caseId, testerUserId: tester.userId!, expectedVersionId: versionId, active: true, expectedRevision: null });
  const execution = await beginTestingExecution(tester, { assignmentId: assignment.assignmentId, expectedVersionId: versionId, newAttempt: false });
  executionId = execution.executionId;
  await saveTestingExecution(tester, {
    executionId, assignmentId: assignment.assignmentId, versionId, expectedRevision: 0, status: 'passed',
    actualResult: 'The fictional value was retained.', comments: 'Fictional observation', defectNotes: '', improvementNotes: '',
  });
}, 300_000);
afterAll(closeAll);

describe('0bf0b3f9 follow-up: Testing history actors outside the reader\'s companies are named', () => {
  it('fixture: publisher and tester are employed only in C2, and the stored history references them', async () => {
    const [employed] = await owner.client<{ c1: number; c2: number }[]>`select
      count(*) filter (where company_id = ${b.companyId}::uuid)::int as c1, count(*) filter (where company_id = ${c2}::uuid)::int as c2
      from employment where person_id = any(${[persons.publisher, persons.tester]}::uuid[])`;
    expect(employed).toEqual({ c1: 0, c2: 2 });
    const [stored] = await owner.client<{ published_by: string; run_by: string }[]>`select
      (select published_by_user_id::text from test_case_version where id = ${versionId}::uuid) as published_by,
      (select run_by_user_id::text from test_run where execution_id = ${executionId}::uuid order by run_no limit 1) as run_by`;
    expect(stored).toEqual({ published_by: publisher.userId!.toLowerCase(), run_by: tester.userId!.toLowerCase() });
  });

  it('the C1-scoped reader cannot read the publisher\'s or the tester\'s person row (10360), but reads their own', async () => {
    expect(await personRows(reader, persons.publisher)).toBe(0);
    expect(await personRows(reader, persons.tester)).toBe(0);
    expect(await personRows(reader, persons.reader)).toBe(1);
  });

  it('the Testing library case names the publisher for the C1-scoped reader (current version and version history)', async () => {
    const expected = await fullName(persons.publisher);
    const library = await getTestingLibraryCase(reader, caseId);
    expect(library.currentVersion?.publishedByUserId).toBe(publisher.userId);
    expect(library.currentVersion?.publishedByName).toBe(expected);
    expect(library.versions.map((v) => ({ id: v.id, name: v.publishedByName }))).toEqual([{ id: versionId, name: expected }]);
    if (library.testCase.updatedByUserId) {
      // The last editor is the publisher (the only person who drafted or published).
      expect(library.testCase.updatedByUserId).toBe(publisher.userId);
      expect(library.updatedByName).toBe(expected);
    }
    expect(await personRows(reader, persons.publisher)).toBe(0);
  });

  it('the team execution names the tester and the runner of each history row for the C1-scoped reader', async () => {
    const expected = await fullName(persons.tester);
    const execution = await getTestingExecution(reader, executionId, { team: true });
    expect(execution.testerName).toBe(expected);
    expect(execution.history.length).toBeGreaterThan(0);
    expect(execution.history.map((run) => ({ by: run.runByUserId, name: run.runByName }))).toEqual(execution.history.map(() => ({ by: tester.userId, name: expected })));
    expect(await personRows(reader, persons.tester)).toBe(0);
  });

  it('the team assignment list names the tester for the C1-scoped reader (one call for the page)', async () => {
    const expected = await fullName(persons.tester);
    const list = await listTestingAssignments(reader, { team: true, testerUserId: tester.userId! });
    const mine = list.rows.filter((row) => row.caseId === caseId);
    expect(mine.length).toBe(1);
    expect(mine[0]).toMatchObject({ testerUserId: tester.userId, testerName: expected });
    expect(await personRows(reader, persons.tester)).toBe(0);
  });

  it('testingActorNamesTx itself: names in-tenant logins, null for unknown ids, and opens no person row', async () => {
    const unknown = randomUUID();
    const names = await withTenant(reader, (tx) => testingActorNamesTx(tx, reader, [publisher.userId!, tester.userId!, unknown, null]));
    expect(Object.fromEntries(names)).toEqual({
      [publisher.userId!]: await fullName(persons.publisher),
      [tester.userId!]: await fullName(persons.tester),
      [unknown]: null,
    });
    const still = await withTenant(reader, async (tx) => (await tx.execute(sql`select 1 from person where id = any(${`{${persons.publisher},${persons.tester}}`}::uuid[])`)).length);
    expect(still).toBe(0);
  });
});
