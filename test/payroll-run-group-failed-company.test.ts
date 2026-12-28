/**
 * 7076f8af test 2b, restored for the background run group. The synchronous wizard generated each company inside a
 * try, so a company whose run threw rendered as a REASON ROW on the result page, never as a thrown page, and the
 * other companies' outcomes still rendered. Each company now processes as its own payroll_process job inside a run
 * group (core/payroll-run-group-store.ts), so the same guarantee is proved end to end on the real worker: a company
 * job that fails INSIDE the run (after its first employee was already paid, which the discard takes back) and a
 * company job refused when it prepares both settle to the reason code the synchronous catch gave them
 * (`reasonForPayrollError`), and the result page renders that row beside the company that succeeded.
 */
import { PayItemFormulaRepriceError } from '../packs/payroll/individual-calculation';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { seedPayrollCycleCatalog } from '../core/payroll-cycle';
import { startMultiCompanyPayroll, type RunGroupResult } from '../core/payroll-run-group';
import { readRunGroup, recordRunGroup, settleRunGroupsForJob } from '../core/payroll-run-group-store';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { lockAccessConfigurationWriteTx } from '../core/access-configuration-lock';
import { payrollProcessJobHandler } from '../core/payroll-processing-job';
import { OvertimePayrollError } from '../core/payroll-overtime-pattern';
import { overtimeLimitRefusalMessage } from '../lib/overtime-monthly-limit';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, workerOwner, type Base } from './harness';
import { drainRunGroup } from './payroll-run-group-helpers';
import { repairPayrollRunGroupSettlement } from '../scripts/repair-payroll-run-group-settlement';

let scope: { s: SessionContext; scopeIds: string[] };
vi.mock('@/lib/authz', async (original) => ({
  ...await original<typeof import('../lib/authz')>(),
  requirePayrollAccess: async () => scope.s,
}));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); },
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (k: string, v?: Record<string, unknown>) => (v ? `${k}:${JSON.stringify(v)}` : k),
  getLocale: async () => 'en',
}));

import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type FC, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import ResultPage from '../app/payroll/process/result/page';
import { GET as resultStatus } from '../app/payroll/process/result/status/route';
import { DATABASE_RETRY_AFTER_SECONDS } from '../lib/database-capacity';

const tick = () => runBulkJobTick(workerOwner(), { handlers: [payrollProcessJobHandler] });
/** The result page exactly as the browser asks for it after the wizard's redirect (`?g=<group>`). */
async function renderResult(groupId: string) {
  const page = await ResultPage({ searchParams: Promise.resolve({ g: groupId }) });
  const Provider = NextIntlClientProvider as unknown as FC<{ locale: string; messages: unknown; children?: ReactNode }>;
  return renderToStaticMarkup(createElement(Provider, { locale: 'en', messages }, page));
}
/** The <tr> of one company in the per-company outcome table. */
function rowOf(html: string, companyName: string) {
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? [];
  const row = rows.find((r) => r.includes(`>${companyName}<`));
  expect(row, `no outcome row for ${companyName}`).toBeTruthy();
  return row!;
}

describe('a company job that fails inside a wizard run group renders as its reason row', () => {
  let base: Base;
  let companyB: string;
  let deptB: string;
  let entitlements: SessionContext['entitlements'];
  const groupAdmin = (): SessionContext => ({ tenantId: base.tenantId, userId: base.adminUserId, grants: [{ role: 'hr_admin', companyId: null }], entitlements });
  async function reviewer(companyId: string, role: 'hr_admin' | 'payroll_partner' | 'employee' = 'hr_admin'): Promise<SessionContext> {
    const [user] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: randomUUID() })
      .returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: user.id, companyId, role });
    return { tenantId: base.tenantId, userId: user.id, grants: [{ role, companyId }], entitlements };
  }
  const statusRequest = (id: string) => new Request('https://example.test/payroll/process/result/status?g=' + id);
  async function paid(ctx: SessionContext, companyId: string, departmentId: string, name: string) {
    const e = await hireEmployee(ctx, { person: { fullName: name, primaryEmail: `${name.toLowerCase()}.${randomUUID().slice(0, 6)}@rg.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn: '2026-01-01' });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
    return e.employmentId;
  }
  async function regularCycleId(companyId: string) {
    const [row] = await owner.db.select({ id: schema.payrollCycle.id }).from(schema.payrollCycle)
      .where(and(eq(schema.payrollCycle.companyId, companyId), eq(schema.payrollCycle.runType, 'regular')));
    return row.id;
  }
  const jobOf = async (batchCompany: string) => {
    const [row] = await owner.client<{ job: string | null; status: string }[]>`select processing_job_id as job,status::text as status from payroll_batch where company_id=${batchCompany}::uuid and pay_period='2026-05'`;
    return row;
  };

  beforeAll(async () => { await migrateTestDb(); });
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    entitlements = (await entitledCtx(base)).entitlements;
    const a = groupAdmin();
    scope = { s: a, scopeIds: [] };
    const [c2] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Beta Sdn Bhd' }).returning({ id: schema.company.id });
    companyB = c2.id;
    const [dB] = await owner.db.insert(schema.department).values({ tenantId: base.tenantId, companyId: companyB, name: 'Beta Ops' }).returning({ id: schema.department.id });
    deptB = dB.id;
    await seedPayrollCycleCatalog(a, base.companyId);
    await seedPayrollCycleCatalog(a, companyB);
  });
  afterEach(() => {
    delete process.env.PAYROLL_PROCESS_STEP_EMPLOYEES;
    delete process.env.PAYROLL_PROCESS_CHUNK_BUDGET_MS;
    delete process.env.PAYROLL_PROCESS_GROUP_MAX;
  });
  afterAll(async () => { await closeAll(); });

  it('fails mid-run after paying an employee: the run is discarded and the row says PRE_PROCESS_BLOCKED beside the company that succeeded', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Alice');
    const bob = await paid(a, companyB, deptB, 'Bob');
    const carl = await paid(a, companyB, deptB, 'Carl');
    // One employee per step and one step per chunk, so Beta's run pays its first employee and commits before the
    // second one is reached.
    process.env.PAYROLL_PROCESS_STEP_EMPLOYEES = '1';
    process.env.PAYROLL_PROCESS_CHUNK_BUDGET_MS = '1';
    // One step per engine pass (no set-based group, ADR 0181 J2): a group would pay both in one transaction.
    process.env.PAYROLL_PROCESS_GROUP_MAX = '1';
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
    const betaJob = (await jobOf(companyB)).job!;
    // Drive the worker until Beta's run has paid exactly one employee.
    let first: string | null = null;
    for (let i = 0; i < 2000 && !first; i++) {
      await tick();
      const [row] = await owner.client<{ employment_id: string }[]>`select p.employment_id from payslip p join payroll_batch b on b.id=p.batch_id
        where b.company_id=${companyB}::uuid and b.pay_period='2026-05'`;
      first = row?.employment_id ?? null;
    }
    expect(first).not.toBeNull();
    expect((await owner.client<{ state: string }[]>`select state from bulk_job where id=${betaJob}::uuid`)[0].state).toBe('running');
    // The second employee's salary record stops covering the month while the run is processing (it now starts in
    // July): that employee's chunk re-asserts the readiness gate and refuses, exactly as the synchronous generation
    // refused the whole run with no period-effective salary in scope.
    const second = first === bob ? carl : bob;
    await owner.db.update(schema.compensation).set({ validFrom: '2026-07-01' }).where(eq(schema.compensation.employmentId, second));

    const result: RunGroupResult = await drainRunGroup(groupId);
    expect(result.overallStatus).toBe('partial');
    const beta = result.perCompany.find((c) => c.companyId === companyB)!;
    // The synchronous catch's row for a company whose generation threw: nothing selected, nothing paid, the reason.
    expect(beta).toEqual({ companyId: companyB, companyName: 'Beta Sdn Bhd', status: 'failed', employeesSelected: 0, employeesSucceeded: 0, reason: 'PRE_PROCESS_BLOCKED' });
    expect(result.perCompany.find((c) => c.companyId === base.companyId)).toMatchObject({ status: 'succeeded', employeesSucceeded: 1 });
    // The failure happened inside the job and the discard took the paid employee back: the run is a draft again.
    expect(await jobOf(companyB)).toEqual({ job: null, status: 'draft' });
    expect(await owner.client`select 1 from payslip p join payroll_batch b on b.id=p.batch_id where b.company_id=${companyB}::uuid`).toHaveLength(0);

    // The result page renders, with the failed company as its reason row and the other company's outcome.
    const html = await renderResult(groupId);
    const betaRow = rowOf(html, 'Beta Sdn Bhd');
    expect(betaRow).toContain('companyFailed');
    expect(betaRow).toContain('reason.PRE_PROCESS_BLOCKED');
    const acmeName = result.perCompany.find((c) => c.companyId === base.companyId)!.companyName;
    const acmeRow = rowOf(html, acmeName);
    expect(acmeRow).toContain('companySucceeded');
    expect(acmeRow).toContain(`/payroll/${result.perCompany.find((c) => c.companyId === base.companyId)!.batchId}`);
    expect(html).toContain('overall.partial');
    expect(html).not.toContain('resultExpired');
  });

  it('a settlement that fails is retried by the kernel: the group settles once, with one completed event, before the notice', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Alice');
    await paid(a, companyB, deptB, 'Bob');
    // The first attempt to settle the group fails (a sequence survives the rolled-back attempt); later ones succeed.
    await owner.client.unsafe(`create sequence if not exists test_settle_attempt;
      create or replace function test_settle_refuse_once() returns trigger language plpgsql as $$
       begin if nextval('test_settle_attempt')=1 then raise exception 'settlement refused once'; end if; return new; end $$;
      create trigger test_settle_refuse_once before update of ended_at on payroll_run_group for each row execute function test_settle_refuse_once();`);
    try {
      const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
      const lastJob = (await jobOf(companyB)).job!;
      const job = async () => (await owner.client<{ state: string; settled: boolean; notified: boolean; failures: number | null }[]>`select state,settled_at is not null as settled,
        notified_at is not null as notified,(metrics->>'settleFailures')::int as failures from bulk_job where id=${lastJob}::uuid`)[0];
      // Run until the last company's job is terminal: its first settle has failed, so it is neither settled nor notified.
      for (let i = 0; i < 4000 && !['completed', 'failed'].includes((await job()).state); i++) if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
      expect(await job()).toMatchObject({ state: 'completed', settled: false, notified: false, failures: 1 });
      expect((await owner.client<{ ended: boolean }[]>`select ended_at is not null as ended from payroll_run_group where id=${groupId}::uuid`)[0].ended).toBe(false);
      // The kernel retries it on a later tick (after its backoff) and the group settles exactly once.
      const result = await drainRunGroup(groupId);
      expect(result).toMatchObject({ overallStatus: 'succeeded', totalCompanies: 2, totalEmployeesSucceeded: 2 });
      for (let i = 0; i < 200 && !(await job()).notified; i++) if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
      expect(await job()).toMatchObject({ settled: true, notified: true });
      const events = await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'payroll-run-group.completed'));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actorType: 'user', actorId: base.adminUserId, aggregateType: 'payroll-run-group' });
      expect(events[0].payload).toMatchObject({ overallStatus: 'succeeded', startedAt: result.startedAt, endedAt: result.endedAt, companyIds: [base.companyId, companyB] });
      // The settle runs in the kernel's owner transaction (unit.ownerTx), so the event carries the job that settled
      // the group: the last company's (migration 5014).
      expect((events[0].payload as { bulkJob?: unknown }).bulkJob).toEqual({ id: lastJob, kind: 'payroll_process' });
      const [group] = await owner.client<{ event_id: string; result_type: string; payload_type: string }[]>`select g.event_id,jsonb_typeof(g.result) as result_type,
        jsonb_typeof(e.payload) as payload_type from payroll_run_group g join domain_event e on e.id=g.event_id where g.id=${groupId}::uuid`;
      // Written by the worker's plain client: the stored result and the event payload are JSON objects, not JSON strings.
      expect(group).toEqual({ event_id: events[0].id, result_type: 'object', payload_type: 'object' });
      // Idempotent: settling the same job again changes nothing.
      const reserved = await workerOwner().reserve();
      try { await settleRunGroupsForJob(reserved, { id: lastJob, tenant_id: base.tenantId, created_by: base.adminUserId }); } finally { reserved.release(); }
      expect(await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'payroll-run-group.completed'))).toHaveLength(1);
      expect((await readRunGroup(a, groupId))?.result).toEqual(result);
    } finally {
      await owner.client.unsafe('drop trigger if exists test_settle_refuse_once on payroll_run_group; drop function if exists test_settle_refuse_once(); drop sequence if exists test_settle_attempt;');
    }
  });

  it('the repair script settles a group the worker left open, once, with its event and the same result', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Alice');
    await paid(a, companyB, deptB, 'Bob');
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
    const settled = await drainRunGroup(groupId);
    // The state the double-encoded settle left behind: every job finished and recorded its settle, the group stayed open.
    await owner.client`update payroll_run_group set ended_at=null,result=null,event_id=null where id=${groupId}::uuid`;
    const completed = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from domain_event where event_type='payroll-run-group.completed'`)[0].n;
    const before = await completed();
    const lines: string[] = [];
    expect(await repairPayrollRunGroupSettlement(workerOwner(), { apply: false, log: (l) => lines.push(l) })).toEqual({ open: 1, ready: 1, settled: 0, withEvent: 0, stillOpen: 1 });
    expect(lines.some((l) => l.includes(groupId))).toBe(true);
    expect((await owner.client<{ ended: boolean }[]>`select ended_at is not null as ended from payroll_run_group where id=${groupId}::uuid`)[0].ended).toBe(false);
    expect(await repairPayrollRunGroupSettlement(workerOwner(), { apply: true, log: () => undefined })).toEqual({ open: 1, ready: 1, settled: 1, withEvent: 1, stillOpen: 0 });
    const [group] = await owner.client<{ result: RunGroupResult; result_type: string; payload_type: string }[]>`select g.result,jsonb_typeof(g.result) as result_type,
      jsonb_typeof(e.payload) as payload_type from payroll_run_group g join domain_event e on e.id=g.event_id where g.id=${groupId}::uuid`;
    expect(group).toMatchObject({ result_type: 'object', payload_type: 'object' });
    expect(group.result).toEqual(settled);
    expect(await completed()).toBe(before + 1);
    // Idempotent: nothing is left, and a second apply writes nothing.
    expect(await repairPayrollRunGroupSettlement(workerOwner(), { apply: true, log: () => undefined })).toEqual({ open: 0, ready: 0, settled: 0, withEvent: 0, stillOpen: 0 });
    expect(await completed()).toBe(before + 1);
  });

  it('is refused when its job prepares: the same reason row, and the page still renders the other company', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Alice');
    const bob = await paid(a, companyB, deptB, 'Bob');
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
    // Admitted (nothing is computed in the request), then made unready before its job prepares.
    expect((await jobOf(companyB)).status).toBe('processing');
    await owner.db.update(schema.compensation).set({ validFrom: '2026-07-01' }).where(eq(schema.compensation.employmentId, bob));
    // A non-creator can watch only the company for which they hold payroll authority.
    const peer = await reviewer(base.companyId, 'payroll_partner');
    const waiting = await readRunGroup(peer, groupId);
    expect(waiting?.done).toBe(false);
    expect(waiting?.companies.map(c => c.companyId)).toEqual([base.companyId]);
    expect(waiting?.companies[0].job).toMatchObject({ state: 'queued' });
    scope.s = peer;
    const response = await resultStatus(statusRequest(groupId));
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await response.json()).companies).toEqual(waiting?.companies);
    expect(await withTenant(peer, tx => tx.execute(sql`select id from payroll_run_group where id=${groupId}::uuid`))).toHaveLength(0);
    scope.s = a;
    // A read that cannot finish is not a missing run: while an Access edit holds the
    // tenant's lock past the read's bounded 5 s wait, the poll answers 503 busy, never 404 "Payroll run unavailable.".
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await owner.db.transaction(async (tx) => {
        await lockAccessConfigurationWriteTx(tx, base.tenantId);
        const blocked = await resultStatus(statusRequest(groupId));
        expect(blocked.status).toBe(503);
        expect(blocked.headers.get('Retry-After')).toBe(String(DATABASE_RETRY_AFTER_SECONDS));
        expect(blocked.headers.get('Cache-Control')).toBe('private, no-store');
        expect(await blocked.json()).toEqual({ busy: true });
      });
      expect(errors).toHaveBeenCalledWith('[payroll run group status] progress read busy', '55P03');
    } finally { errors.mockRestore(); }
    const unblocked = await resultStatus(statusRequest(groupId));
    expect(unblocked.status).toBe(200);
    expect((await unblocked.json()).done).toBe(false);

    const result = await drainRunGroup(groupId);
    expect(result.perCompany.find((c) => c.companyId === companyB)).toEqual({ companyId: companyB, companyName: 'Beta Sdn Bhd', status: 'failed', employeesSelected: 0, employeesSucceeded: 0, reason: 'PRE_PROCESS_BLOCKED' });
    const html = await renderResult(groupId);
    expect(rowOf(html, 'Beta Sdn Bhd')).toContain('reason.PRE_PROCESS_BLOCKED');
    expect(rowOf(html, result.perCompany.find((c) => c.companyId === base.companyId)!.companyName)).toContain('companySucceeded');
  });
  it('persists the refused employee and transaction through discard, settlement and a refreshed result page', async () => {
    const a = groupAdmin();
    const emp = await paid(a, base.companyId, base.deptA, 'Fictional Departed Employee');
    const failure = new PayItemFormulaRepriceError(emp, randomUUID(), 'ONOR', 'NORMAL OT', ['2026-05-12'],
      'after_leaving_date', null, '2026-05-09', {name:'Fictional Departed Employee',code:'TEST0042'});
    const {groupId} = await startMultiCompanyPayroll(a, {companyIds:[base.companyId],payPeriod:'2026-05',
      payrollCycleId:await regularCycleId(base.companyId),employmentIds:[]});
    const spy = vi.spyOn(payrollProcessJobHandler, 'applyStepTx').mockRejectedValueOnce(failure);
    try {
      const result = await drainRunGroup(groupId);
      expect(result.perCompany[0]).toMatchObject({status:'failed',reason:'TRANSACTION_AFTER_LEAVING',transactionFailure:{
        employeeName:'Fictional Departed Employee',employeeCode:'TEST0042',itemName:'NORMAL OT',itemCode:'ONOR',dates:'2026-05-12',lastDay:'2026-05-09'}});
      const [job] = await owner.client<{plan:{transactionFailure:unknown}}[]>`select plan from bulk_job where id=(select outcomes->0->>'jobId' from payroll_run_group where id=${groupId}::uuid)::uuid`;
      expect(job.plan.transactionFailure).toEqual(result.perCompany[0].transactionFailure);
      expect((await jobOf(base.companyId)).status).toBe('draft');
      for(let refresh=0;refresh<2;refresh++) {
        const html=await renderResult(groupId);
        for(const text of ['transactionAfterLeaving','Fictional Departed Employee','TEST0042','NORMAL OT','ONOR','2026-05-12','2026-05-09']) expect(html).toContain(text);
        expect(html).not.toContain('reason.SYSTEM_VALIDATION_ERROR');
      }
      expect(await readRunGroup({...a,userId:randomUUID()},groupId)).toBeNull();
    } finally {spy.mockRestore();}
  });

  it('cd72cebb: a run held by overtime days names the first ten employees and dates of the whole run, and how many more', async () => {
    const a = groupAdmin();
    // More employees than one coverage read takes (200), every one with a day Payroll cannot use yet.
    const EMPLOYEES = 205;
    await owner.client`with people as (
      insert into person(tenant_id,full_name,primary_email)
      select ${base.tenantId}::uuid,'Held Employee '||lpad(n::text,3,'0'),'held-'||n||'@fixture.invalid' from generate_series(1,${EMPLOYEES}::int) n returning id,full_name
    ), hired as (
      insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
      select ${base.tenantId}::uuid,id,${companyB}::uuid,'HELD'||right(full_name,3),'2026-01-01'::date from people returning id
    ), salaried as (
      insert into compensation(tenant_id,employment_id,basic_salary,valid_from) select ${base.tenantId}::uuid,id,4000,'2026-01-01'::date from hired returning employment_id
    ) insert into attendance(tenant_id,employment_id,attendance_date,status,calc_trace)
      select ${base.tenantId}::uuid,employment_id,'2026-05-12'::date,'present','{"overtimePattern":{"status":"refused","reason":"sourceUnavailable"}}'::jsonb from salaried`;
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(companyB), employmentIds: [] });
    const result = await drainRunGroup(groupId);
    expect(result.perCompany[0]).toMatchObject({ status: 'failed', reason: 'OVERTIME_HELD', overtimeHeld: { more: EMPLOYEES - 10 } });
    expect(result.perCompany[0].overtimeHeld!.days).toEqual(Array.from({ length: 10 }, (_, i) => {
      const n = String(i + 1).padStart(3, '0');
      return { employeeName: `Held Employee ${n}`, employeeCode: `HELD${n}`, date: '2026-05-12', remedies: ['clock'] };
    }));
    expect((await jobOf(companyB)).status).toBe('draft');
    const row = rowOf(await renderResult(groupId), 'Beta Sdn Bhd');
    expect(row).toContain('Held Employee 001 (HELD001) 12-May-2026');
    expect(row).toContain('Held Employee 010 (HELD010) 12-May-2026');
    expect(row).not.toContain('Held Employee 011');
    // The remedy that fits the days shown, and every remedy for the days that are not.
    expect(row).toContain('clock:');
    expect(row).toContain('moreDays');
    expect(row).not.toContain('reason.');
    // The names are the company's payroll administrators' only.
    expect((await readRunGroup(await reviewer(companyB), groupId))?.result?.perCompany[0].overtimeHeld?.more).toBe(EMPLOYEES - 10);
    expect(await readRunGroup(await reviewer(base.companyId), groupId)).toBeNull();
  }, 180_000);

  it('cd72cebb: a payroll administrator of one company reads that company\'s held employees only, while the run still processes and after it settles', async () => {
    const a = groupAdmin();
    /** Employees with a day Payroll cannot use yet. No employee code: the stored day keeps the empty field. */
    const held = (companyId: string, prefix: string, count: number) => owner.client`with people as (
      insert into person(tenant_id,full_name,primary_email)
      select ${base.tenantId}::uuid,${prefix}||' '||lpad(n::text,2,'0'),gen_random_uuid()||'@fixture.invalid' from generate_series(1,${count}::int) n returning id
    ), hired as (
      insert into employment(tenant_id,person_id,company_id,hired_on) select ${base.tenantId}::uuid,id,${companyId}::uuid,'2026-01-01'::date from people returning id
    ), salaried as (
      insert into compensation(tenant_id,employment_id,basic_salary,valid_from) select ${base.tenantId}::uuid,id,4000,'2026-01-01'::date from hired returning employment_id
    ) insert into attendance(tenant_id,employment_id,attendance_date,status,calc_trace)
      select ${base.tenantId}::uuid,employment_id,'2026-05-12'::date,'present','{"overtimePattern":{"status":"refused","reason":"sourceUnavailable"}}'::jsonb from salaried`;
    await held(base.companyId, 'Alpha Held', 12);
    await held(companyB, 'Beta Held', 3);
    const days = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => ({ employeeName: `${prefix} ${String(i + 1).padStart(2, '0')}`, employeeCode: null, date: '2026-05-12', remedies: ['clock'] }));
    const [adminA, adminB, noPayroll] = [await reviewer(base.companyId), await reviewer(companyB), await reviewer(base.companyId, 'employee')];
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
    const [jobA, jobB] = [(await jobOf(base.companyId)).job!, (await jobOf(companyB)).job!];
    const stateOf = async (id: string) => (await owner.client<{ state: string }[]>`select state from bulk_job where id=${id}::uuid`)[0].state;
    const renderAs = async (reader: SessionContext) => { scope.s = reader; try { return await renderResult(groupId); } finally { scope.s = a; } };
    const rawAs = (reader: SessionContext) => withTenant(reader, (tx) => tx.execute<{ outcome: Record<string, unknown>; job: { plan: Record<string, unknown> } | null }>(sql`select outcome,job from app.payroll_run_review(${groupId}::uuid)`));

    // Way 1: company A's job has ended, company B's still waits, so nothing is saved on the run yet and A's outcome comes from its job.
    await owner.client`update bulk_job set not_before=now()+interval '1 hour' where id=${jobB}::uuid`;
    for (let i = 0; i < 4000 && (await stateOf(jobA)) !== 'failed'; i++) if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
    expect([await stateOf(jobA), await stateOf(jobB)]).toEqual(['failed', 'queued']);
    expect((await owner.client<{ open: boolean }[]>`select ended_at is null and result is null as open from payroll_run_group where id=${groupId}::uuid`)[0].open).toBe(true);
    const processing = await rawAs(adminA);
    expect(processing).toHaveLength(1);
    expect(processing[0].outcome).not.toHaveProperty('overtimeHeld');
    expect(processing[0].job!.plan).toEqual({ failureReason: 'OVERTIME_HELD', overtimeHeld: { days: days('Alpha Held', 10), more: 2 } });
    const early = await readRunGroup(adminA, groupId);
    expect(early).toMatchObject({ done: true, companies: [{ companyId: base.companyId }] });
    expect(early!.result!.perCompany).toMatchObject([{ companyId: base.companyId, status: 'failed', reason: 'OVERTIME_HELD', overtimeHeld: { days: days('Alpha Held', 10), more: 2 } }]);
    const earlyPage = await renderAs(adminA);
    expect(earlyPage).toContain('Alpha Held 10 12-May-2026');
    for (const seen of [JSON.stringify(processing), JSON.stringify(early), earlyPage]) { expect(seen).not.toContain('Alpha Held 11'); expect(seen).not.toContain('Beta'); }
    const waiting = await readRunGroup(adminB, groupId);
    expect(waiting).toMatchObject({ done: false, result: null, companies: [{ companyId: companyB }] });
    for (const seen of [JSON.stringify(waiting), JSON.stringify(await rawAs(adminB))]) expect(seen).not.toContain('Alpha Held');

    // Way 2: both have ended and the run's result is saved.
    await owner.client`update bulk_job set not_before=null where id=${jobB}::uuid`;
    const saved = await drainRunGroup(groupId);
    expect(saved.perCompany.map((c) => c.overtimeHeld)).toEqual([{ days: days('Alpha Held', 10), more: 2 }, { days: days('Beta Held', 3), more: 0 }]);
    const settled = await rawAs(adminA);
    expect(settled).toHaveLength(1);
    expect(settled[0].outcome.overtimeHeld).toEqual({ days: days('Alpha Held', 10), more: 2 });
    const late = await readRunGroup(adminA, groupId);
    expect(late!.result).toMatchObject({ totalCompanies: 1, companiesFailed: 1, perCompany: [{ companyId: base.companyId, overtimeHeld: { more: 2 } }] });
    const latePage = await renderAs(adminA);
    expect(latePage).toContain('Alpha Held 01 12-May-2026');
    for (const seen of [JSON.stringify(settled), JSON.stringify(late), latePage]) { expect(seen).not.toContain('Alpha Held 11'); expect(seen).not.toContain('Beta'); }
    const pageB = await renderAs(adminB);
    expect(pageB).toContain('Beta Held 03 12-May-2026');
    expect(pageB).not.toContain('Alpha Held');
    const pageBoth = await renderAs(a);
    for (const name of ['Alpha Held 01', 'Beta Held 01']) expect(pageBoth).toContain(name);
    // Someone of company A without payroll authority reads nothing.
    expect(await rawAs(noPayroll)).toHaveLength(0);
    expect(await readRunGroup(noPayroll, groupId)).toBeNull();

    // A run saved without the names (older runs, and older code during a release) shows the reason's own sentence.
    await owner.client`update payroll_run_group set result=result #- '{perCompany,0,overtimeHeld}' #- '{perCompany,1,overtimeHeld}' where id=${groupId}::uuid`;
    const older = await renderAs(a);
    expect(rowOf(older, 'Beta Sdn Bhd')).toContain('reason.OVERTIME_HELD');
    expect(older).not.toContain('Held 0');
  }, 180_000);

  it('9f9e4adb: a run stopped by the monthly overtime limit names its pay item to the payroll administrators of that company only, while the run still processes and after it settles', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Alice');
    await paid(a, companyB, deptB, 'Bob');
    const [adminA, adminB, noPayroll] = [await reviewer(base.companyId), await reviewer(companyB), await reviewer(base.companyId, 'employee')];
    const { groupId } = await startMultiCompanyPayroll(a, { companyIds: [base.companyId, companyB], payPeriod: '2026-05', payrollCycleId: await regularCycleId(base.companyId), employmentIds: [] });
    const [jobA, jobB] = [(await jobOf(base.companyId)).job!, (await jobOf(companyB)).job!];
    const stateOf = async (id: string) => (await owner.client<{ state: string }[]>`select state from bulk_job where id=${id}::uuid`)[0].state;
    const renderAs = async (reader: SessionContext) => { scope.s = reader; try { return await renderResult(groupId); } finally { scope.s = a; } };
    /** What the database function itself answers: the result page can show no field that is not in it. */
    const rawAs = (reader: SessionContext) => withTenant(reader, (tx) => tx.execute<{ outcome: Record<string, unknown>; job: { plan: Record<string, unknown> } | null }>(sql`select outcome,job from app.payroll_run_review(${groupId}::uuid)`));
    const floor = { reason: 'floor' as const, item: 'OTX · Fictional OT Excess Allowance', date: '2026-05-12', employee: 'Alice' };
    const archived = { reason: 'item' as const, item: 'OTY · Fictional Other Allowance' };
    const spy = vi.spyOn(payrollProcessJobHandler, 'applyStepTx');
    try {
      // Way 1: company A's job has ended, company B's still waits, so nothing is saved on the run and A's outcome comes from its job's plan.
      await owner.client`update bulk_job set not_before=now()+interval '1 hour' where id=${jobB}::uuid`;
      spy.mockRejectedValueOnce(new OvertimePayrollError('statutoryFloor', overtimeLimitRefusalMessage(floor), undefined, floor));
      for (let i = 0; i < 4000 && (await stateOf(jobA)) !== 'failed'; i++) if (!(await tick())) await new Promise((r) => setTimeout(r, 20));
      expect([await stateOf(jobA), await stateOf(jobB)]).toEqual(['failed', 'queued']);
      const processing = await rawAs(adminA);
      expect(processing).toHaveLength(1);
      expect(processing[0].outcome).not.toHaveProperty('overtimeLimit');
      expect(processing[0].job!.plan).toEqual({ failureReason: 'OVERTIME_LIMIT', overtimeLimit: floor });
      expect((await readRunGroup(adminA, groupId))!.result!.perCompany).toMatchObject([{ companyId: base.companyId, status: 'failed', reason: 'OVERTIME_LIMIT', overtimeLimit: floor }]);
      const earlyPage = await renderAs(adminA);
      for (const text of [floor.item, 'Alice', '12-May-2026']) expect(earlyPage).toContain(text);
      expect(earlyPage).not.toContain('reason.OVERTIME_LIMIT');
      expect(JSON.stringify(await rawAs(adminB))).not.toContain(floor.item);

      // Way 2: both have ended and the run's result is saved.
      spy.mockRejectedValueOnce(new OvertimePayrollError('mapping', overtimeLimitRefusalMessage(archived), undefined, archived));
      await owner.client`update bulk_job set not_before=null where id=${jobB}::uuid`;
      expect((await drainRunGroup(groupId)).perCompany.map((c) => c.overtimeLimit)).toEqual([floor, archived]);
      const settled = await rawAs(adminA);
      expect(settled).toHaveLength(1);
      expect(settled[0].outcome).toMatchObject({ companyId: base.companyId, status: 'failed', reason: 'OVERTIME_LIMIT', overtimeLimit: floor });
      const [pageA, pageB] = [await renderAs(adminA), await renderAs(adminB)];
      for (const text of [floor.item, 'Alice', '12-May-2026']) { expect(pageA).toContain(text); expect(pageB).not.toContain(text); }
      expect(pageB).toContain(archived.item);
      expect(pageA).not.toContain(archived.item);
      for (const page of [pageA, pageB]) expect(page).not.toContain('reason.OVERTIME_LIMIT');
      // Someone of company A without payroll authority reads nothing.
      expect(await rawAs(noPayroll)).toHaveLength(0);
    } finally { spy.mockRestore(); }
  }, 180_000);

  it('recomputes visible totals and order across 70 companies and 1,000 employments', async () => {
    const a = groupAdmin();
    const others = await owner.client<{id:string;legal_name:string}[]>`
      insert into company(tenant_id,legal_name)
      select ${base.tenantId}::uuid,'Fictional payroll scope '||n from generate_series(1,68)n returning id,legal_name`;
    const ids = [base.companyId, companyB, ...others.map(c => c.id)];
    await owner.client`with people as (
      insert into person(tenant_id,full_name,primary_email)
      select ${base.tenantId}::uuid,'Fictional scope employee '||n,'group-scope-'||n||'@fixture.invalid'
      from generate_series(1,1000) n returning id
    ), ranked as (select id,row_number() over(order by id)::int as n from people)
    insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
    select ${base.tenantId}::uuid,id,(${ids}::uuid[])[1+((n-1)%70)],'GROUP-SCOPE-'||n,'2025-01-01'::date from ranked`;
    const counts = await owner.client<{company_id:string;count:number}[]>`
      select company_id,count(*)::int as count from employment where tenant_id=${base.tenantId}::uuid
      and employee_code like 'GROUP-SCOPE-%' group by company_id`;
    const countByCompany = new Map(counts.map(row => [row.company_id,row.count]));
    const outcomes = ids.map((companyId,index) => ({
      companyId, companyName: ['Fictional BKG November','Private Beta',...others.map(c => c.legal_name)][index],
      status: index===0?'failed' as const:'succeeded' as const,
      employeesSelected: countByCompany.get(companyId)!,
      employeesSucceeded: index===0?0:countByCompany.get(companyId)!,
      ...(index===0?{reason:'IMPORTED_TAX_HISTORY_REVIEW_REQUIRED' as const,historicalTaxPeriod:'2026-01'}:{}),
    }));
    const id = await recordRunGroup(a,{kind:'run',payPeriod:'2026-11',startedAt:'2026-11-21T05:17:40Z',requested:ids,outcomes});
    expect((await readRunGroup(a,id))?.result).toMatchObject({overallStatus:'partial',totalCompanies:70,totalEmployeesSelected:1000,perCompany:outcomes});
    const one = await reviewer(base.companyId);
    const view = await readRunGroup(one,id);
    expect(view?.result).toMatchObject({overallStatus:'failed',totalCompanies:1,companiesSucceeded:0,
      totalEmployeesSelected:15,totalEmployeesFailed:15,perCompany:[outcomes[0]]});
    scope.s = one;
    const body = await renderResult(id);
    expect(body).toContain('Fictional BKG November');
    expect(body).not.toContain('Private Beta');
    expect(body).not.toContain(companyB);
    expect(body).not.toContain('Fictional payroll scope 1');
    for(const ctx of [await reviewer(base.companyId,'employee'),{...one,tenantId:randomUUID()},
      {...one,grants:[{role:'hr_admin' as const,companyId:companyB}]}]){
      expect(await readRunGroup(ctx,id)).toBeNull();
      scope.s=ctx;
      expect((await resultStatus(statusRequest(id))).status).toBe(404);
    }
  });

  it('shows the imported history blocker, recovery link and MYT for current and legacy results', async () => {
    const a = groupAdmin();
    await paid(a, base.companyId, base.deptA, 'Imported History Employee');
    const { groupId } = await startMultiCompanyPayroll(a, {
      companyIds: [base.companyId], payPeriod: '2026-05',
      payrollCycleId: await regularCycleId(base.companyId), employmentIds: [],
    });
    const failure = new Error('Imported wage inputs require review for 2026-01. Preview the historical tax inputs and resolve the named missing evidence.');
    const spy = vi.spyOn(payrollProcessJobHandler, 'applyStepTx').mockRejectedValueOnce(failure);
    try {
      const result = await drainRunGroup(groupId);
      expect(result.perCompany[0]).toMatchObject({
        status: 'failed', reason: 'IMPORTED_TAX_HISTORY_REVIEW_REQUIRED', historicalTaxPeriod: '2026-01',
      });
      const legacyOutcome = { ...result.perCompany[0], reason: 'SYSTEM_VALIDATION_ERROR', historicalTaxPeriod: undefined };
      const legacy = {
        ...result, startedAt: '2026-11-21T05:17:40Z', endedAt: '2026-11-21T05:17:46Z', perCompany: [legacyOutcome],
      };
      await owner.client`update payroll_run_group set result=${JSON.stringify(legacy)}::jsonb where id=${groupId}::uuid`;
      scope.s = await reviewer(base.companyId);
      const page = await renderResult(groupId);
      for (const text of ['historicalTaxForPeriod', '2026-01', '/payroll/income-tax-recalculation?', 'month=5', '13:17:40 MYT', '13:17:46 MYT']) {
        expect(page).toContain(text);
      }
      expect(page).not.toContain(failure.message);
      expect(await readRunGroup({...a,userId:randomUUID()},groupId)).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

});
