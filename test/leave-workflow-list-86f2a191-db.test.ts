/**
 * Board 86f2a191 (migration 11060) — the ordered list of leave approval workflows as its service keeps it, against a real database.
 *
 *  1. ADD, EDIT, COPY: a code and a name nobody else has, companies, eligibility; what is refused stores nothing.
 *  2. WHO (D6): an administrator of some companies changes and moves only workflows of those companies alone; "All companies" is for
 *     an administrator of every company. In the service, and again by row security when a write goes round it.
 *  3. SAVE ORDER: refused after somebody else's change; two administrators at once; others' workflows keep their order.
 *  4. ARCHIVE, RESTORE, DELETE, and how many employees an archive leaves without a workflow (D11, D12).
 *  5. WHAT "WHO IT APPLIES TO" OFFERS AND ACCEPTS: for each of the fourteen fields only what the chosen companies have (D5).
 *  6. THE EMPLOYEE ID SEARCH (D10): the workflow that decides, never somebody outside the administrator's companies.
 *
 * All names are invented.
 */
import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { updateLeaveType } from '../core/admin';
import { previewLeaveTypeApproval } from '../core/leave';
import { LeaveWorkflowOrderInUseError } from '../core/leave-approval-cutover';
import { createLeaveApprovalRule } from '../core/leave-approval-policy';
import { createApprovalTemplate, setApprovalTemplateActive, setTenantDefaultTemplate, updateApprovalTemplate } from '../core/leave-approval-template';
import { lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { LeaveWorkflowChosenError } from '../core/leave-type-workflow';
import {
  archiveLeaveWorkflow, deleteLeaveWorkflow, leaveWorkflowArchiveCheck, readLeaveWorkflowDetail, readLeaveWorkflowPage, restoreLeaveWorkflow, saveLeaveWorkflow, saveLeaveWorkflowOrder,
  searchLeaveWorkflowEmployees,
} from '../core/leave-workflow-list';
import { foreignLeaveWorkflowValues, searchLeaveWorkflowCompanies, searchLeaveWorkflowValues } from '../core/leave-workflow-values';
import { LEAVE_WORKFLOW_FIELDS, type LeaveWorkflowField } from '../lib/leave-workflow-order';
import { closeAll, latestEventPayload, migrateTestDb, owner, resetDb } from './harness';
import { BUILT_IN, leaveWorkflowListFixture, OFFERED, refusalOf, type LeaveWorkflowListFixture } from './helpers/leave-workflow-list-fixture';
import { addDays, TODAY, type Person } from './helpers/outside-approver-fixture';

let f: LeaveWorkflowListFixture;
let retailAdmin: SessionContext, bothAdmin: SessionContext;
const RETAIL = 'Contoh Retail Sdn Bhd', LOGISTICS = 'Contoh Logistics Sdn Bhd';

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  f = await leaveWorkflowListFixture();
  retailAdmin = f.administratorOf(f.b.companyId);
  bothAdmin = f.administratorOf(f.b.companyId, f.secondCompanyId);
}, 60_000);

/** Everything this feature stores, for "nothing was stored". */
const everything = async () => (await owner.db.execute<{ value: unknown }>(sql`select jsonb_build_object(
  'workflows',(select jsonb_agg(to_jsonb(t) order by t.id) from leave_approval_template t),
  'companies',(select jsonb_agg(to_jsonb(c) order by c.template_id, c.company_id) from leave_approval_template_company c),
  'order',(select jsonb_agg(to_jsonb(o)) from leave_approval_workflow_order o),
  'events',(select count(*) from domain_event)) as value`))[0]!.value;
const version = async () => (await f.page()).version;
const storedCode = (e: unknown): string | undefined => { for (let at = e as { code?: string; cause?: unknown } | undefined; at; at = at.cause as typeof at) if (/^[0-9A-Z]{5}$/.test(at.code ?? '')) return at.code; };

describe('a workflow is added, edited and read', () => {
  it('the first one starts the list of a new account; each is added at the bottom and read back with its companies and names', async () => {
    expect(await readLeaveWorkflowPage(f.hr)).toEqual({ inUse: true, version: 0, everyCompany: true, workflows: [] });
    expect(await readLeaveWorkflowDetail(f.hr, null)).toMatchObject({ inUse: true, nextCode: 'WF-001', workflow: null, onlyCompany: null });
    const grade = await f.grade('JG1');
    await f.employ(f.nurul, { gradeId: grade });
    const one = await f.add('Retail Approval', { code: 'RT-01', companyIds: [f.b.companyId], eligibility: { gradeIds: [grade], employeeIds: [f.nurul.employmentId], employmentTypes: ['full_time'] }, cc: [f.named(f.daniel)], description: ' For the shops ' });
    const two = await f.add('Standard Leave Approval', { code: 'WF-001' });
    const { workflows, version: now } = await f.page();
    expect(now).toBe(3);
    expect(workflows).toMatchObject([
      { id: one, code: 'RT-01', name: 'Retail Approval', description: 'For the shops', place: 1, active: true, allCompanies: false, companies: [{ id: f.b.companyId, name: RETAIL }], otherCompanies: false, mine: true, deletable: true, behind: [] },
      { id: two, code: 'WF-001', place: 2, allCompanies: true, companies: [], mine: true, behind: [] },
    ]);
    const detail = await readLeaveWorkflowDetail(f.hr, one);
    expect(detail).toMatchObject({ nextCode: 'WF-002', workflow: { id: one }, labels: { [`gradeIds:${grade}`]: { label: 'Fictional JG1', code: 'JG1' }, [`employeeIds:${f.nurul.employmentId}`]: { label: 'Nurul Aina' } } });
    expect(await readLeaveWorkflowDetail(f.hr, randomUUID())).toMatchObject({ workflow: null });
    expect(await latestEventPayload(f.b.tenantId, one, 'leave-approval-template.created')).toMatchObject({ code: 'RT-01', name: 'Retail Approval', companies: [RETAIL], allCompanies: false });
  });

  it('an edit changes it where it stands, leaves the version alone, and is written down before and after', async () => {
    const [id, other] = [await f.add('Retail Approval', { companyIds: [f.b.companyId] }), await f.add('Standard')];
    const before = await version();
    await saveLeaveWorkflow(f.hr, id, f.input('Retail and Logistics', { code: 'RT-02', companyIds: [f.b.companyId, f.secondCompanyId], levels: ['hr_admin'] }));
    expect(await version()).toBe(before);
    expect((await f.page()).workflows).toMatchObject([{ id, code: 'RT-02', name: 'Retail and Logistics', place: 1, companies: [{ name: LOGISTICS }, { name: RETAIL }] }, { id: other, place: 2 }]);
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-approval-template.updated')).toMatchObject({
      before: { code: 'Retail-Approval', name: 'Retail Approval', companies: [RETAIL] }, after: { code: 'RT-02', name: 'Retail and Logistics', allCompanies: false } });
    // To all companies, and back to one: the companies follow.
    await saveLeaveWorkflow(f.hr, id, f.input('Retail and Logistics', { code: 'RT-02' }));
    expect(await owner.db.select().from(schema.leaveApprovalTemplateCompany)).toEqual([]);
    await saveLeaveWorkflow(f.hr, id, f.input('Retail and Logistics', { code: 'RT-02', companyIds: [f.secondCompanyId.toUpperCase()] }));
    expect((await f.page()).workflows[0]).toMatchObject({ allCompanies: false, companies: [{ id: f.secondCompanyId }] });
  });

  it('what is wrong is refused by its reason, and nothing is stored', async () => {
    const id = await f.add('Retail Approval', { code: 'RT-01', companyIds: [f.b.companyId] });
    const archived = await f.add('Old Approval', { code: 'OLD' });
    await archiveLeaveWorkflow(f.hr, archived);
    const before = await everything();
    const wrong: [string, Parameters<typeof f.input>[1], string, string][] = [
      ['no code', { code: ' ' }, 'New', 'codeMissing'], ['a code with a space', { code: 'RT 02' }, 'New', 'codeInvalid'], ['the same code in other letters', { code: 'rt-01' }, 'New', 'codeTaken'],
      ['the code of an archived one', { code: 'old' }, 'New', 'codeTaken'], ['no name', { code: 'N' }, '  ', 'nameMissing'], ['the same name', { code: 'N' }, 'retail approval', 'nameTaken'],
      ['no company', { allCompanies: false, companyIds: [] }, 'New', 'noCompany'], ['a company that does not exist', { companyIds: [randomUUID()] }, 'New', 'companyUnknown'],
      ['a company that is no id', { companyIds: ['Contoh Retail'] }, 'New', 'companyUnknown'], ['an empty group beside another', { eligibility: { groups: [{ employmentTypes: ['full_time'] }, {}] } }, 'New', 'emptyGroup'],
      ['a field it does not know', { eligibility: { minDays: ['3'] } as never }, 'New', 'eligibilityInvalid'],
    ];
    for (const [why, over, name, reason] of wrong) expect(await refusalOf(() => saveLeaveWorkflow(f.hr, null, { ...f.input(name, over) })), why).toBe(reason);
    expect(await refusalOf(() => saveLeaveWorkflow(f.hr, archived, f.input('Old Approval', { code: 'OLD' }))), 'an archived one is restored first').toBe('archived');
    for (const gone of [randomUUID(), 'not an id']) for (const act of [() => saveLeaveWorkflow(f.hr, gone, f.input('X')), () => archiveLeaveWorkflow(f.hr, gone), () => restoreLeaveWorkflow(f.hr, gone), () => deleteLeaveWorkflow(f.hr, gone), () => leaveWorkflowArchiveCheck(f.hr, gone)]) {
      expect(await refusalOf(act)).toBe('gone');
    }
    await expect(saveLeaveWorkflow(f.hr, null, f.input('New', { levels: [] })), 'a workflow without a level').rejects.toThrow('at least one approval step');
    await expect(saveLeaveWorkflow(f.hr, null, f.input('New', { cc: [{ kind: 'specific_employee', employmentId: randomUUID() }] }))).rejects.toThrow('CC recipient');
    expect(await everything()).toEqual(before);
    expect((await f.page()).workflows.map((w) => w.id)).toEqual([id, archived]);
  });

  it('another account’s workflow is never read or changed', async () => {
    const id = await f.add('Retail Approval');
    const other = await leaveWorkflowListFixture();
    await other.add('Elsewhere');
    expect(await other.order()).toEqual(['Elsewhere']);
    const before = await everything();
    expect(await readLeaveWorkflowDetail(other.hr, id)).toMatchObject({ workflow: null });
    for (const act of [() => saveLeaveWorkflow(other.hr, id, f.input('Taken over')), () => archiveLeaveWorkflow(other.hr, id), () => deleteLeaveWorkflow(other.hr, id)]) expect(await refusalOf(act)).toBe('gone');
    expect(await refusalOf(() => saveLeaveWorkflow(other.hr, null, other.input('Foreign company', { companyIds: [f.b.companyId] })))).toBe('companyUnknown');
    expect(await everything()).toEqual(before);
  });

  it('the writers and pages of before stop once the list decides, and an account with assignments has no list', async () => {
    const id = await f.add('Standard');
    const before = await everything();
    for (const act of [() => createApprovalTemplate(f.hr, { name: 'Old way', levels: OFFERED }), () => updateApprovalTemplate(f.hr, id, { name: 'Old way', levels: OFFERED }), () => setApprovalTemplateActive(f.hr, id, false),
      () => setTenantDefaultTemplate(f.hr, id), () => createLeaveApprovalRule(f.hr, { companyId: f.b.companyId, templateId: id, levels: [] })]) {
      await expect(act()).rejects.toBeInstanceOf(LeaveWorkflowOrderInUseError);
    }
    expect(await everything()).toEqual(before);

    const other = await leaveWorkflowListFixture();
    const { id: template } = await createApprovalTemplate(other.hr, { name: 'Unconverted', levels: OFFERED });
    expect(await readLeaveWorkflowPage(other.hr)).toMatchObject({ inUse: false, templates: [{ id: template, name: 'Unconverted' }] });
    expect(await readLeaveWorkflowDetail(other.hr, template)).toMatchObject({ inUse: false, template: { id: template } });
    for (const act of [() => other.add('New way'), () => archiveLeaveWorkflow(other.hr, template), () => saveLeaveWorkflowOrder(other.hr, { version: 0, ids: [template] }), () => leaveWorkflowArchiveCheck(other.hr, template)]) {
      expect(await refusalOf(act)).toBe('notInUse');
    }
  });
});

describe('an administrator of some companies (D6)', () => {
  type Kind = 'own' | 'foreign' | 'shared' | 'everyone';
  const REACH: Record<Kind, () => Parameters<typeof f.input>[1]> = {
    own: () => ({ companyIds: [f.b.companyId] }), foreign: () => ({ companyIds: [f.secondCompanyId] }), shared: () => ({ companyIds: [f.b.companyId, f.secondCompanyId] }), everyone: () => ({}),
  };
  const make = async () => { const ids = {} as Record<Kind, string>; for (const kind of Object.keys(REACH) as Kind[]) ids[kind] = await f.add(`Workflow ${kind}`, REACH[kind]()); return ids; };

  it('sees the whole list, changes only what is for their companies alone, and is told of other companies without a name or a number', async () => {
    const ids = await make();
    const { workflows, everyCompany } = await f.page(retailAdmin);
    expect(everyCompany).toBe(false);
    expect(workflows.map((w) => [w.id, w.mine, w.companies.map((c) => c.name), w.otherCompanies])).toEqual([
      [ids.own, true, [RETAIL], false], [ids.foreign, false, [], true], [ids.shared, false, [RETAIL], true], [ids.everyone, false, [], false]]);
    expect(JSON.stringify(workflows)).not.toContain('Logistics');
    expect((await f.page(bothAdmin)).workflows.every((w) => w.mine), 'every company, granted one by one, is every company').toBe(true);

    const before = await everything();
    for (const kind of ['foreign', 'shared', 'everyone'] as const) {
      for (const [act, run] of Object.entries({
        edit: () => saveLeaveWorkflow(retailAdmin, ids[kind], f.input(`Workflow ${kind}`, REACH[kind]())), takeOver: () => saveLeaveWorkflow(retailAdmin, ids[kind], f.input(`Workflow ${kind}`, REACH.own())),
        archive: () => archiveLeaveWorkflow(retailAdmin, ids[kind]), check: () => leaveWorkflowArchiveCheck(retailAdmin, ids[kind]), delete: () => deleteLeaveWorkflow(retailAdmin, ids[kind]),
      })) expect(await refusalOf(run), `${kind} ${act}`).toBe('scope');
    }
    expect(await refusalOf(() => f.add('For everyone', {}, retailAdmin))).toBe('everyCompanyOnly');
    expect(await refusalOf(() => saveLeaveWorkflow(retailAdmin, ids.own, f.input('Workflow own')))).toBe('everyCompanyOnly');
    for (const kind of ['foreign', 'shared'] as const) {
      expect(await refusalOf(() => f.add('With another company', REACH[kind](), retailAdmin)), kind).toBe('scope');
      expect(await refusalOf(() => saveLeaveWorkflow(retailAdmin, ids.own, f.input('Workflow own', REACH[kind]()))), kind).toBe('scope');
    }
    expect(await everything()).toEqual(before);

    // Their own: everything.
    await saveLeaveWorkflow(retailAdmin, ids.own, f.input('Workflow own, changed', REACH.own()));
    await archiveLeaveWorkflow(retailAdmin, ids.own);
    await restoreLeaveWorkflow(retailAdmin, ids.own);
    const added = await f.add('Retail only', REACH.own(), retailAdmin);
    await deleteLeaveWorkflow(retailAdmin, added);
    expect(await f.order()).toEqual(['Workflow foreign', 'Workflow shared', 'Workflow everyone', 'Workflow own, changed']);
  });

  it('row security refuses the same writes when they go round the service', async () => {
    const ids = await make();
    const before = await everything();
    const asRetail = <T,>(work: (tx: Parameters<Parameters<typeof withTenant>[1]>[0]) => Promise<T>) => withTenant(retailAdmin, work);
    for (const kind of ['foreign', 'shared', 'everyone'] as const) {
      for (const change of [sql`priority = 0.5`, sql`active = false, priority = null`, sql`all_companies = false`, sql`levels = '["hr_admin"]'::jsonb`, sql`code = 'MINE'`]) {
        expect(Array.from(await asRetail((tx) => tx.execute(sql`update leave_approval_template set ${change} where id = ${ids[kind]}::uuid returning id`))), kind).toEqual([]);
      }
      expect(Array.from(await asRetail((tx) => tx.execute(sql`delete from leave_approval_template where id = ${ids[kind]}::uuid returning id`))), kind).toEqual([]);
      expect(Array.from(await asRetail((tx) => tx.execute(sql`delete from leave_approval_template_company where template_id = ${ids[kind]}::uuid returning template_id`))), kind).toEqual([]);
    }
    const refusedBy = (work: () => Promise<unknown>) => work().then(() => 'accepted', storedCode);
    const link = (template: string, company: string) => asRetail((tx) => tx.execute(sql`insert into leave_approval_template_company (template_id, company_id, tenant_id) values (${template}::uuid, ${company}::uuid, ${f.b.tenantId}::uuid)`));
    expect(await refusedBy(() => link(ids.foreign, f.b.companyId)), 'their company into a workflow of another').toBe('42501');
    expect(await refusedBy(() => link(ids.own, f.secondCompanyId)), 'another company into their workflow').toBe('42501');
    expect(await refusedBy(() => link(ids.everyone, f.b.companyId)), 'a company beside all companies').toBe('42501');
    expect(await refusedBy(() => asRetail((tx) => tx.execute(sql`update leave_approval_template set all_companies = true where id = ${ids.own}::uuid`))), 'their own to all companies').toBe('42501');
    expect(await refusedBy(() => asRetail((tx) => tx.insert(schema.leaveApprovalTemplate).values({ tenantId: f.b.tenantId, name: 'Forged', allCompanies: true })))).toBe('42501');
    expect(await refusedBy(() => asRetail((tx) => tx.execute(sql`insert into leave_approval_workflow_order (tenant_id) values (${f.b.tenantId}::uuid)`)))).toBe('42501');
    // An employee writes nothing at all, and reads the list, because applying resolves it.
    const asNurul = (statement: ReturnType<typeof sql>) => withTenant(f.nurul.ctx, (tx) => tx.execute(statement));
    expect(Array.from(await asNurul(sql`update leave_approval_workflow_order set version = version + 1 returning version`))).toEqual([]);
    expect(await refusedBy(() => asNurul(sql`insert into leave_approval_template_company (template_id, company_id, tenant_id) values (${ids.own}::uuid, ${f.secondCompanyId}::uuid, ${f.b.tenantId}::uuid)`))).toBe('42501');
    expect(Array.from(await asNurul(sql`update leave_approval_template set priority = 9 returning id`))).toEqual([]);
    expect(Array.from(await asNurul(sql`select id from leave_approval_template where priority is not null`))).toHaveLength(4);
    expect(await everything()).toEqual(before);
    // Two active workflows never share a place, whoever writes.
    await expect(owner.db.update(schema.leaveApprovalTemplate).set({ priority: 1 }).where(eq(schema.leaveApprovalTemplate.id, ids.everyone))).rejects.toThrow();
  });

  it('starts the list of an account only where nobody is moved by it', async () => {
    const empty = await leaveWorkflowListFixture();
    const scoped = { ...empty.hr, grants: [{ role: 'hr_admin' as const, companyId: empty.b.companyId }] };
    expect(await refusalOf(() => empty.add('Everyone', {}, scoped)), 'not for every company').toBe('everyCompanyOnly');
    await empty.add('Retail first', { companyIds: [empty.b.companyId] }, scoped);
    expect(await empty.order()).toEqual(['Retail first']);
  });
});

describe('Save Order', () => {
  it('is stored, read back as places 1, 2, 3, and written down with the order before and after', async () => {
    const ids = [await f.add('One'), await f.add('Two'), await f.add('Three')];
    const before = await version();
    expect(await saveLeaveWorkflowOrder(f.hr, { version: before, ids: [ids[2], ids[0], ids[1]] })).toEqual({ version: before + 1 });
    expect((await f.page()).workflows.map((w) => [w.name, w.place])).toEqual([['Three', 1], ['One', 2], ['Two', 3]]);
    expect(await latestEventPayload(f.b.tenantId, f.b.tenantId, 'leave-approval-template.order.changed')).toEqual({ before: { order: ['One One', 'Two Two', 'Three Three'] }, after: { order: ['Three Three', 'One One', 'Two Two'] } });
    // The order that is saved already is no change.
    const same = await everything();
    expect(await saveLeaveWorkflowOrder(f.hr, { version: before + 1, ids: [ids[2], ids[0], ids[1]] })).toEqual({ version: before + 1 });
    expect(await everything()).toEqual(same);
  });

  it('is refused as stale after an order, an addition, an archive, a restore or a delete of somebody else, and not after an edit', async () => {
    const [one, two, spare] = [await f.add('One'), await f.add('Two'), await f.add('Spare')];
    const act = async (change: () => Promise<unknown>) => {
      const list = await f.page(), ids = list.workflows.filter((w) => w.active).map((w) => w.id);
      await change();
      const before = await everything();
      const answer = await refusalOf(() => saveLeaveWorkflowOrder(f.hr, { version: list.version, ids: [...ids].reverse() }));
      if (answer !== 'accepted') expect(await everything()).toEqual(before);
      return answer;
    };
    expect(await act(() => f.reorder([two, one, spare]))).toBe('stale');
    expect(await act(() => f.add('Four'))).toBe('stale');
    expect(await act(() => archiveLeaveWorkflow(f.hr, spare))).toBe('stale');
    expect(await act(() => restoreLeaveWorkflow(f.hr, spare))).toBe('stale');
    expect(await act(() => deleteLeaveWorkflow(f.hr, spare))).toBe('stale');
    expect(await act(() => saveLeaveWorkflow(f.hr, one, f.input('One, renamed')))).toBe('accepted');
  });

  it('refuses a forged order: a missing, a repeated, an archived or another account’s workflow, and anything that is no list', async () => {
    const [one, two, old] = [await f.add('One'), await f.add('Two'), await f.add('Old')];
    await archiveLeaveWorkflow(f.hr, old);
    const now = await version(), before = await everything();
    for (const ids of [[one], [one, one], [one, two, old], [one, randomUUID()], [], 'one', null, [one, 'two'], [{ id: one }, two]]) expect(await refusalOf(() => saveLeaveWorkflowOrder(f.hr, { version: now, ids })), JSON.stringify(ids)).toBe('stale');
    for (const posted of [now - 1, now + 1, String(now), null, undefined]) expect(await refusalOf(() => saveLeaveWorkflowOrder(f.hr, { version: posted, ids: [two, one] })), String(posted)).toBe('stale');
    expect(await everything()).toEqual(before);
  });

  it('two administrators who save at the same moment: one order is saved whole, the other is refused', async () => {
    const ids = [await f.add('One'), await f.add('Two'), await f.add('Three'), await f.add('Four')];
    for (let round = 0; round < 6; round++) {
      const { version: now } = await f.page(), current = (await f.page()).workflows.map((w) => w.id);
      const wishes = [[current[3], current[0], current[1], current[2]], [current[1], current[0], current[3], current[2]]];
      const answers = await Promise.all(wishes.map((wish) => refusalOf(() => saveLeaveWorkflowOrder(f.hr, { version: now, ids: wish }))));
      expect([...answers].sort(), `round ${round}`).toEqual(['accepted', 'stale']);
      expect((await f.page()).workflows.map((w) => w.id)).toEqual(wishes[answers.indexOf('accepted')]);
      expect(await version()).toBe(now + 1);
    }
    expect((await f.page()).workflows).toHaveLength(ids.length);
  }, 60_000);

  it('of an administrator of some companies moves their own among the others, who keep their order and their numbers', async () => {
    const list = { foreign: await f.add('Foreign', { companyIds: [f.secondCompanyId] }), a: await f.add('Retail A', { companyIds: [f.b.companyId] }), standard: await f.add('Standard'), b: await f.add('Retail B', { companyIds: [f.b.companyId] }) };
    const numbers = async () => [(await f.row(list.foreign))!.priority, (await f.row(list.standard))!.priority];
    const kept = await numbers();
    for (const [ids, names] of [
      [[list.b, list.foreign, list.a, list.standard], ['Retail B', 'Foreign', 'Retail A', 'Standard']],
      [[list.foreign, list.a, list.b, list.standard], ['Foreign', 'Retail A', 'Retail B', 'Standard']],
      [[list.foreign, list.standard, list.b, list.a], ['Foreign', 'Standard', 'Retail B', 'Retail A']],
    ] as const) {
      await f.reorder([...ids], retailAdmin);
      expect(await f.order()).toEqual(names);
      expect(await numbers()).toEqual(kept);
    }
    const before = await everything();
    for (const ids of [[list.standard, list.foreign, list.b, list.a], [list.standard, list.b, list.a, list.foreign]]) expect(await refusalOf(() => f.reorder(ids, retailAdmin))).toBe('scope');
    expect(await everything()).toEqual(before);
    // An administrator of every company numbers it 1, 2, 3 again.
    await f.reorder([list.standard, list.foreign, list.b, list.a]);
    expect((await owner.db.select({ p: schema.leaveApprovalTemplate.priority }).from(schema.leaveApprovalTemplate).orderBy(schema.leaveApprovalTemplate.priority)).map((r) => r.p)).toEqual([1, 2, 3, 4]);
  });

  it('while the leave settings are being changed, nothing here is saved', async () => {
    const [one, two] = [await f.add('One'), await f.add('Two')], now = await version();
    let release!: () => void, ready!: () => void, failed!: (error: unknown) => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve, reject) => { ready = resolve; failed = reject; });
    const holder = withTenant(f.hr, async (tx) => { await lockLeaveDependencyConfigurationTx(tx, f.b.tenantId); ready(); await held; });
    holder.catch(failed);
    await started;
    const before = await everything();
    try {
      for (const run of [() => saveLeaveWorkflowOrder(f.hr, { version: now, ids: [two, one] }), () => f.add('Three'), () => archiveLeaveWorkflow(f.hr, one), () => deleteLeaveWorkflow(f.hr, two)]) await expect(run()).rejects.toThrow('Leave source is unavailable');
    } finally { release(); await holder; }
    expect(await everything()).toEqual(before);
  });
});

describe('Archive, Restore and Delete', () => {
  it('an archived workflow leaves the order and keeps everything else; restored, it is last and changes nobody who has a workflow', async () => {
    const [retail, standard] = [await f.add('Retail', { companyIds: [f.b.companyId] }), await f.add('Standard')];
    await f.add('Last');
    await owner.db.update(schema.leaveApprovalTemplate).set({ isTenantDefault: true }).where(eq(schema.leaveApprovalTemplate.id, retail));
    const now = await version(), was = (await f.row(retail))!;
    expect(await archiveLeaveWorkflow(f.hr, retail)).toEqual({ id: retail, name: 'Retail' });
    expect([await f.order(), await f.archivedNames(), await version()]).toEqual([['Standard', 'Last'], ['Retail'], now + 1]);
    expect(await f.row(retail)).toEqual({ ...was, active: false, priority: null, updatedAt: expect.any(Date) });
    expect((await f.page()).workflows.at(-1)).toMatchObject({ id: retail, active: false, place: null, companies: [{ name: RETAIL }] });
    expect(await latestEventPayload(f.b.tenantId, retail, 'leave-approval-template.archived')).toEqual({ code: 'Retail', name: 'Retail' });
    expect(await refusalOf(() => archiveLeaveWorkflow(f.hr, retail))).toBe('archived');
    expect(await refusalOf(() => restoreLeaveWorkflow(f.hr, standard))).toBe('notArchived');

    const decided = async (who: Person) => (await previewLeaveTypeApproval(f.hr, { employmentId: who.employmentId, leaveTypeId: f.b.annualLeaveTypeId, days: 1 }))!.templateId;
    expect(await decided(f.nurul)).toBe(standard);
    await restoreLeaveWorkflow(f.hr, retail);
    expect(await f.order()).toEqual(['Standard', 'Last', 'Retail']);
    expect(await decided(f.nurul)).toBe(standard);
    expect((await f.page()).workflows.find((w) => w.id === retail)!.behind, 'and the page says why it is not reached').toEqual(['Standard']);
  });

  it('a name that another active workflow took meanwhile is refused; one from the version before gets a code when it is restored', async () => {
    const old = await f.add('Approval', { code: 'A1' });
    await archiveLeaveWorkflow(f.hr, old);
    await f.add('approval', { code: 'A2' });
    expect(await refusalOf(() => restoreLeaveWorkflow(f.hr, old))).toBe('nameTaken');
    const [before] = await owner.db.insert(schema.leaveApprovalTemplate).values({ tenantId: f.b.tenantId, name: 'From before', levels: BUILT_IN, active: false }).returning({ id: schema.leaveApprovalTemplate.id });
    await restoreLeaveWorkflow(f.hr, before!.id);
    expect((await f.page()).workflows.find((w) => w.id === before!.id)).toMatchObject({ code: 'WF-001', place: 2, allCompanies: false, companies: [] });
  });

  it('a workflow that a leave type chose is neither archived nor deleted; one that decided an application is archived, not deleted', async () => {
    const [own, used, never] = [await f.add('Chosen', { companyIds: [f.secondCompanyId] }), await f.add('Used'), await f.add('Never used')];
    await updateLeaveType(f.hr, { id: f.b.annualLeaveTypeId, name: 'Annual Leave', approvalTemplateId: own });
    for (const act of [() => archiveLeaveWorkflow(f.hr, own), () => deleteLeaveWorkflow(f.hr, own)]) {
      await expect(act()).rejects.toBeInstanceOf(LeaveWorkflowChosenError);
      await expect(act()).rejects.toMatchObject({ leaveTypes: [{ name: 'Annual Leave', inactive: false }] });
    }
    await f.apply(f.nurul);
    expect((await f.page()).workflows.map((w) => [w.name, w.deletable, w.chosenBy.map((t) => t.name)])).toEqual([['Chosen', false, ['Annual Leave']], ['Used', false, []], ['Never used', true, []]]);
    expect(await refusalOf(() => deleteLeaveWorkflow(f.hr, used))).toBe('used');
    await archiveLeaveWorkflow(f.hr, used);
    expect(await refusalOf(() => deleteLeaveWorkflow(f.hr, used)), 'archived, and still kept').toBe('used');
    // The database holds the same line for a delete that asks nobody.
    await expect(owner.db.delete(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.id, used))).rejects.toThrow();
    await deleteLeaveWorkflow(f.hr, never);
    expect(await f.row(never)).toBeUndefined();
    expect(await latestEventPayload(f.b.tenantId, never, 'leave-approval-template.deleted')).toEqual({ code: 'Never-used', name: 'Never used' });
  });

  it('two administrators who archive the same one: it is archived once', async () => {
    const id = await f.add('One');
    await f.add('Two');
    const now = await version();
    expect((await Promise.all([1, 2].map(() => refusalOf(() => archiveLeaveWorkflow(f.hr, id))))).sort()).toEqual(['accepted', 'archived']);
    expect(await version()).toBe(now + 1);
  });

  it('before an archive: how many employees no other workflow covers', async () => {
    const uncovered = async (id: string, ctx = f.hr) => (await leaveWorkflowArchiveCheck(ctx, id)).uncovered;
    const finance = await f.add('Finance', { companyIds: [f.b.companyId], eligibility: { departmentIds: [f.b.deptA] } });
    // Nurul and Marcus are in Finance; Daniel is in the other company.
    expect(await uncovered(finance)).toBe(2);
    const everyone = await f.add('Everyone');
    expect([await uncovered(finance), await uncovered(everyone)]).toEqual([0, 1]);
    const logistics = await f.add('Logistics', { companyIds: [f.secondCompanyId] });
    expect([await uncovered(everyone), await uncovered(logistics)]).toEqual([0, 0]);
    await f.place(f.nurul, { departmentId: f.b.deptB });
    expect(await uncovered(everyone), 'Nurul moved to Operations').toBe(1);
    await f.employ(f.nurul, { terminatedOn: addDays(TODAY, -1) });
    expect(await uncovered(everyone), 'and left').toBe(0);
    expect(await uncovered(finance, retailAdmin)).toBe(0);
    await archiveLeaveWorkflow(f.hr, everyone);
    expect(await uncovered(finance, retailAdmin)).toBe(1);
  });
});

describe('what "Who it applies to" offers and accepts (D5)', () => {
  /** Everything Daniel has that nobody of the first company has, and what Nurul has instead. */
  async function values() {
    const { tenantId } = f.b;
    const of = async (who: Person, companyId: string, key: string) => {
      const [unit] = await owner.db.insert(schema.businessUnit).values({ tenantId, companyId, code: key, name: `Fictional Unit ${key}` }).returning({ id: schema.businessUnit.id });
      const [position] = await owner.db.insert(schema.position).values({ tenantId, companyId, title: `Fictional Title ${key}` }).returning({ id: schema.position.id });
      const departmentId = await f.department(`Fictional Department ${key}`, companyId), gradeId = await f.grade(`G-${key}`);
      const org = Object.fromEntries((['orgDivision', 'orgBranch', 'orgRegion', 'orgLine', 'orgSection', 'orgTeam', 'orgBase', 'employmentCategory'] as const).map((field) => [field, `${field} ${key}`]));
      const employmentType = key === 'ONE' ? 'part_time' as const : 'contract' as const;
      await f.place(who, { departmentId, businessUnitId: unit!.id, positionId: position!.id, employmentType });
      await f.employ(who, { gradeId, ...org });
      return { departmentIds: departmentId, businessUnitIds: unit!.id, positionIds: position!.id, gradeIds: gradeId, employmentTypes: employmentType, employeeIds: who.employmentId, ...org } as Record<LeaveWorkflowField, string>;
    };
    return { one: await of(f.nurul, f.b.companyId, 'ONE'), two: await of(f.daniel, f.secondCompanyId, 'TWO') };
  }
  const ask = async (field: LeaveWorkflowField, companyIds: string[] | 'all', ctx = f.hr, search = '') =>
    (await searchLeaveWorkflowValues(ctx, { field, allCompanies: companyIds === 'all', companyIds: companyIds === 'all' ? [] : companyIds, search })).rows.map((row) => row.value);

  it.each(LEAVE_WORKFLOW_FIELDS)('%s: only what the chosen companies have, in the list and at the save', async (field) => {
    const { one, two } = await values();
    const first = f.b.companyId, second = f.secondCompanyId;
    expect(await ask(field, [first])).toContain(one[field]);
    expect(await ask(field, [first])).not.toContain(two[field]);
    expect(await ask(field, [second])).toEqual([two[field]]);
    for (const both of [[first, second], 'all'] as const) expect(await ask(field, both === 'all' ? 'all' : [...both])).toEqual(expect.arrayContaining([one[field], two[field]]));
    expect(await ask(field, [])).toEqual([]);
    // Another company's value is not offered to an administrator who does not look after it, whatever companies are posted.
    for (const posted of [[second], [first, second], 'all'] as const) expect(await ask(field, posted === 'all' ? 'all' : [...posted], retailAdmin), JSON.stringify(posted)).not.toContain(two[field]);

    const eligibility = { [field]: [one[field], two[field]] };
    expect(await foreignLeaveWorkflowValues(f.hr, { allCompanies: false, companyIds: [first], eligibility })).toEqual([{ group: 0, field, value: two[field] }]);
    expect(await foreignLeaveWorkflowValues(f.hr, { allCompanies: false, companyIds: [first, second], eligibility })).toEqual([]);
    const before = await everything();
    await expect(f.add('Foreign value', { companyIds: [first], eligibility })).rejects.toMatchObject({ code: 'valuesNotInCompanies', values: [{ group: 0, field, value: two[field] }] });
    expect(await everything()).toEqual(before);
    const id = await f.add('Both', { companyIds: [first, second], eligibility });
    // Taking the second company away is refused until its value is taken out as well: an empty field would mean everyone.
    expect(await refusalOf(() => saveLeaveWorkflow(f.hr, id, f.input('Both', { companyIds: [first], eligibility })))).toBe('valuesNotInCompanies');
    await saveLeaveWorkflow(f.hr, id, f.input('Both', { companyIds: [first], eligibility: { [field]: [one[field]] } }));
    expect((await f.row(id))!.eligibility).toEqual({ [field]: [one[field]] });
  });

  it('says in which group a value does not belong, and refuses one that nobody has', async () => {
    const { one, two } = await values();
    const eligibility = { groups: [{ departmentIds: [one.departmentIds] }, { departmentIds: [one.departmentIds], gradeIds: [two.gradeIds] }, { orgBranch: ['nowhere'] }] };
    expect(await foreignLeaveWorkflowValues(f.hr, { allCompanies: false, companyIds: [f.b.companyId], eligibility })).toEqual([{ group: 1, field: 'gradeIds', value: two.gradeIds }, { group: 2, field: 'orgBranch', value: 'nowhere' }]);
    expect((await foreignLeaveWorkflowValues(f.hr, { allCompanies: true, companyIds: [], eligibility })).map((v) => v.value)).toEqual(['nowhere']);
  });

  it('a department whose last employee has left is still accepted for its company, and no longer offered', async () => {
    const empty = await f.department('Fictional Empty');
    expect(await ask('departmentIds', [f.b.companyId])).not.toContain(empty);
    await f.add('Empty department', { companyIds: [f.b.companyId], eligibility: { departmentIds: [empty] } });
    expect(await refusalOf(() => f.add('Elsewhere', { companyIds: [f.secondCompanyId], eligibility: { departmentIds: [empty] } }))).toBe('valuesNotInCompanies');
  });

  it('what a workflow already holds stays while all its companies do: HR can rename it after the last employee with the grade was promoted', async () => {
    const first = f.b.companyId, second = f.secondCompanyId;
    const [held, unused] = [await f.grade('G-HELD'), await f.grade('G-UNUSED')];
    const eligibility = { gradeIds: [held], orgBranch: ['Fictional Old Branch'] };
    await f.employ(f.nurul, { gradeId: held, orgBranch: 'Fictional Old Branch' });
    const id = await f.add('Held', { companyIds: [first, second], eligibility });
    await f.employ(f.nurul, { gradeId: null, orgBranch: null });
    expect((await foreignLeaveWorkflowValues(f.hr, { allCompanies: false, companyIds: [first, second], eligibility })).map((v) => v.value), 'nobody has them now').toEqual([held, 'Fictional Old Branch']);
    const save = (name: string, over: Parameters<typeof f.input>[1]) => saveLeaveWorkflow(f.hr, id, f.input(name, over));
    const before = await everything();
    await expect(save('Another grade', { companyIds: [first, second], eligibility: { ...eligibility, gradeIds: [held, unused] } }))
      .rejects.toMatchObject({ code: 'valuesNotInCompanies', values: [{ group: 0, field: 'gradeIds', value: unused }] });
    expect(await refusalOf(() => save('A company away', { companyIds: [first], eligibility }))).toBe('valuesNotInCompanies');
    expect(await refusalOf(() => f.add('A copy', { companyIds: [first, second], eligibility }))).toBe('valuesNotInCompanies');
    expect(await everything()).toEqual(before);
    await save('Renamed', { companyIds: [first, second], eligibility });
    await save('For everybody', { eligibility });
    expect(await f.row(id)).toMatchObject({ name: 'For everybody', allCompanies: true, eligibility });
    expect(await refusalOf(() => save('Back to two', { companyIds: [first, second], eligibility }))).toBe('valuesNotInCompanies');
  });

  it('searches on the server by part of a name or a code, a page at a time, and employees who left are not offered', async () => {
    // Sixty shops, one seller in each.
    const sixty = <T,>(row: (i: number) => T) => Array.from({ length: 60 }, (_, i) => row(i));
    const { tenantId } = f.b, { companyId } = f.b;
    const shops = await owner.db.insert(schema.department).values(sixty((i) => ({ tenantId, companyId, name: `Fictional Shop ${String(i).padStart(2, '0')}` }))).returning({ id: schema.department.id });
    const people = await owner.db.insert(schema.person).values(sixty((i) => ({ tenantId, fullName: `Fictional Seller ${i}`, primaryEmail: `${randomUUID()}@fixture.test` }))).returning({ id: schema.person.id });
    const sellers = await owner.db.insert(schema.employment).values(people.map(({ id }) => ({ tenantId, companyId, personId: id, hiredOn: '2024-01-01' }))).returning({ id: schema.employment.id });
    await owner.db.insert(schema.assignment).values(sellers.map(({ id }, i) => ({ tenantId, employmentId: id, departmentId: shops[i]!.id, employmentType: 'full_time' as const, validFrom: '2024-01-01' })));
    const first = await searchLeaveWorkflowValues(f.hr, { field: 'departmentIds', allCompanies: false, companyIds: [f.b.companyId], search: 'shop' });
    expect([first.rows.length, first.total]).toEqual([50, { count: 60, capped: false }]);
    const second = await searchLeaveWorkflowValues(f.hr, { field: 'departmentIds', allCompanies: false, companyIds: [f.b.companyId], search: 'shop', after: first.next });
    expect(second.rows).toHaveLength(10);
    expect(second.next).toBeNull();
    expect(new Set([...first.rows, ...second.rows].map((row) => row.value)).size).toBe(60);
    // A sign with a meaning in a search is only that sign.
    expect((await searchLeaveWorkflowValues(f.hr, { field: 'departmentIds', allCompanies: true, companyIds: [], search: '%' })).rows).toEqual([]);
    expect(await ask('employeeIds', [f.b.companyId], f.hr, 'nurul')).toEqual([f.nurul.employmentId]);
    await f.employ(f.nurul, { terminatedOn: addDays(TODAY, -1) });
    expect(await ask('employeeIds', [f.b.companyId], f.hr, 'nurul')).toEqual([]);
  });

  it('offers the companies of the administrator only', async () => {
    const names = async (ctx: SessionContext, search = '') => (await searchLeaveWorkflowCompanies(ctx, { search })).rows.map((row) => row.label);
    expect(await names(f.hr)).toEqual([LOGISTICS, RETAIL]);
    expect(await names(f.hr, 'retail')).toEqual([RETAIL]);
    expect(await names(retailAdmin)).toEqual([RETAIL]);
    expect(await names(retailAdmin, 'logistics')).toEqual([]);
  });
});

describe('the Employee ID search (D10)', () => {
  const find = async (text: unknown, ctx = f.hr) => {
    const answer = await searchLeaveWorkflowEmployees(ctx, text);
    return answer.tooMany ? 'more of the ID' : answer.employees.map((e) => e.name);
  };
  beforeEach(async () => {
    await f.employ(f.nurul, { employeeCode: 'CHCE0067' });
    await f.employ(f.manager, { employeeCode: 'CHCE0068' });
    await f.employ(f.daniel, { employeeCode: 'LOG-0067' });
  });

  it('finds part of an Employee ID, whole or not, with or without its separators, and never by name', async () => {
    await f.add('Standard');
    expect(await find('CHCE0067')).toEqual(['Nurul Aina']);
    expect(await find(' chce00 ')).toEqual(['Nurul Aina', 'Marcus Manager']);
    expect(await find('0067')).toEqual(['Nurul Aina', 'Daniel Lim']);
    for (const typed of ['log0067', 'LOG-0067', 'log 0067', 'g-006']) expect(await find(typed), typed).toEqual(['Daniel Lim']);
    for (const typed of ['Nurul', 'CH', '', '   ', 'CHCE9999', '%%%', '___', null, 67, { toString: () => 'CHCE0067' }]) expect(await find(typed), String(typed)).toEqual([]);
  });

  it('asks for more of the ID from six matches on, and an ID typed whole is that employee also when others begin with it', async () => {
    await f.add('Standard');
    for (const [i, code] of ['CHCE0069', 'CHCE0070', 'CHCE0071'].entries()) await f.employ(await f.hire(`Fictional Seller ${i}`), { employeeCode: code });
    expect(await find('CHCE')).toHaveLength(5);
    await f.employ(await f.hire('Fictional Sixth'), { employeeCode: 'CHCE00671' });
    expect(await find('CHCE')).toBe('more of the ID');
    expect(await find('CHCE0067')).toEqual(['Nurul Aina', 'Fictional Sixth']);
    for (const code of ['2', '3', '4', '5']) await f.employ(await f.hire(`Fictional ${code}`), { employeeCode: `CHCE0067${code}` });
    expect(await find('chce-0067')).toEqual(['Nurul Aina']);
  });

  it('somebody of another company, another account, who left or has not joined is not found, all in the same way', async () => {
    await f.add('Standard');
    const other = await leaveWorkflowListFixture();
    await other.add('Elsewhere');
    await other.employ(other.nurul, { employeeCode: 'OTHER-1' });
    const nobody = { tooMany: false, employees: [] };
    expect(await searchLeaveWorkflowEmployees(retailAdmin, 'LOG-0067')).toEqual(nobody);
    expect(await find('0067', retailAdmin)).toEqual(['Nurul Aina']);
    expect(await searchLeaveWorkflowEmployees(f.hr, 'OTHER-1')).toEqual(nobody);
    await f.employ(f.nurul, { terminatedOn: addDays(TODAY, -1) });
    await f.employ(f.manager, { hiredOn: addDays(TODAY, 1) });
    for (const typed of ['CHCE0067', 'CHCE0068']) expect(await searchLeaveWorkflowEmployees(f.hr, typed), typed).toEqual(nobody);
    expect(await searchLeaveWorkflowEmployees(f.nurul.ctx, 'CHCE0068'), 'an employee looks after no company').toEqual(nobody);
  });

  it('names the workflow that then decides the application, the built-in rule, and a leave type’s own workflow', async () => {
    const finance = await f.add('Finance', { companyIds: [f.b.companyId], eligibility: { employeeIds: [f.nurul.employmentId] } });
    const own = await f.add('Management Approval', { companyIds: [f.b.companyId], levels: ['hr_admin', 'payroll'] });
    const [study] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'STUDY', name: 'Fictional Study Leave', paid: true, counting: 'calendar_days', allowNegativeBalance: true, approvalTemplateId: own }).returning({ id: schema.leaveType.id });
    const answer = (await searchLeaveWorkflowEmployees(f.hr, '006')).employees;
    expect(answer).toEqual([
      { name: 'Nurul Aina', employeeCode: 'CHCE0067', workflowId: finance, leaveTypes: [{ name: 'Fictional Study Leave', workflowId: own }] },
      { name: 'Marcus Manager', employeeCode: 'CHCE0068', workflowId: own, leaveTypes: [] },
      { name: 'Daniel Lim', employeeCode: 'LOG-0067', workflowId: null, leaveTypes: [] },
    ]);
    // The same as what a submission does, for every one of them and both leave types.
    for (const [i, who] of [f.nurul, f.manager, f.daniel].entries()) {
      for (const leaveTypeId of [f.b.annualLeaveTypeId, study!.id]) {
        const said = answer[i].leaveTypes.find(() => leaveTypeId === study!.id)?.workflowId ?? answer[i].workflowId;
        expect((await previewLeaveTypeApproval(f.hr, { employmentId: who.employmentId, leaveTypeId, days: 1 }))!.templateId, `${who.name}`).toBe(said);
      }
    }
    // An inactive leave type is not mentioned.
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date() }).where(eq(schema.leaveType.id, study!.id));
    expect((await searchLeaveWorkflowEmployees(f.hr, 'CHCE0067')).employees[0].leaveTypes).toEqual([]);
  });
});
