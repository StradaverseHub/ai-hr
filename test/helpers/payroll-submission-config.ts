/** Boards 6e7d2d2f (migration 10480) and aa66fa72 (10690) — test helpers for Payroll Transaction Submission: access given the
 * only way it can be, through a configuration, and a small fictional world of companies, logins, employees and Pay Items.
 * Every name is invented. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import type { AfterCutoff } from '../../lib/payroll-txn-submission-model';
import { runBulkJobTick } from '../../core/bulk-job-worker';
import {
  SubmissionError, addSubmissionLine, createSubmission, decideSubmission, payrollTxnSubmissionCheckJobHandler, payrollTxnSubmissionTransferJobHandler, saveSubmissionConfig,
  startSubmissionCheck, startSubmissionTransfer,
  submitSubmission, type SubmissionConfigInput,
} from '../../packs/payroll/service';
import { entitledCtx, owner, seedBase, setModule, setSetting, type Base } from '../harness';

let seq = 0;

type AccessGiven = { appUserId?: string; appUserIds?: string[]; companyIds: string[]; componentIds: string[]; name?: string; active?: boolean; criteria?: Record<string, unknown>;
  cutoffDay?: number | null; afterCutoff?: AfterCutoff };
/** What the form sends: by default every employee of the companies, no cut-off day. */
export const accessInput = (p: AccessGiven): SubmissionConfigInput => ({ name: p.name ?? `Fictional configuration ${++seq}`, description: null, active: p.active ?? true,
  masterEmployeeIds: p.appUserIds ?? [p.appUserId], companyIds: p.companyIds, componentIds: p.componentIds, criteria: p.criteria ?? {}, cutoffDay: p.cutoffDay ?? null,
  afterCutoff: p.afterCutoff ?? 'late' });
/** One new configuration, by default with one Master Employee and every employee of the companies. */
export const giveSubmissionAccess = (admin: SessionContext, p: AccessGiven): Promise<{ id: string; version: number }> => saveSubmissionConfig(admin, accessInput(p));

export const PERIOD = '2026-11', TODAY = '2026-11-20';
export type SubmissionLogin = SessionContext & { userId: string; personId: string; employmentId: string; code: string; name: string };

/** The refusal's code, 'ok', or the message of an error that is not a refusal of this service. */
export const codeOf = (p: Promise<unknown>): Promise<string> =>
  p.then(() => 'ok', (e: unknown) => (e instanceof SubmissionError ? e.code : `other:${e instanceof Error ? e.message : String(e)}`));
/** The SQLSTATE a direct statement was refused with, or 'ok'. */
export const sqlStateOf = (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e: unknown) => {
  for (let x = e as { code?: string; cause?: unknown } | undefined; x; x = x.cause as typeof x) if (typeof x.code === 'string' && /^[0-9A-Z]{5}$/.test(x.code)) return x.code;
  return `other:${e instanceof Error ? e.message : String(e)}`;
});
export const versionOf = async (id: string): Promise<number> => (await owner.db.select({ v: schema.payrollTxnSubmission.version }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].v;
export const statusOf = async (id: string): Promise<string> => (await owner.db.select({ s: schema.payrollTxnSubmission.status }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].s;
export const lineOf = (employmentId: string, componentId: string, amount: string | null, over: Record<string, unknown> = {}) =>
  ({ employmentId, componentId, txnDate: `${PERIOD}-10`, unit: null, quantity: null, amount, remarks: null, ...over });

export async function submissionWorld() {
  const base: Base = await seedBase();
  await setModule(base.tenantId, 'payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  const entitled = await entitledCtx(base);
  const admin = { ...entitled, grants: [{ role: 'hr_admin', companyId: null }] } as SessionContext;
  const companyA = base.companyId;

  const company = async (legalName: string): Promise<string> =>
    (await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName }).returning({ id: schema.company.id }))[0].id;
  /** A login with a person employed in `companyId`; `scope` is the company of its role (null = the whole group). */
  const login = async (name: string, role: 'employee' | 'hr_admin' = 'employee', p: { companyId?: string; scope?: string | null } = {}): Promise<SubmissionLogin> => {
    const [person] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
    const code = `TC-FX-${++seq}`;
    const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId: p.companyId ?? companyA, personId: person.id, hiredOn: '2024-01-01', employeeCode: code })
      .returning({ id: schema.employment.id });
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: `user_${randomUUID()}`, personId: person.id }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: u.id, companyId: p.scope ?? null, role });
    return { ...entitled, userId: u.id, roles: [role], grants: [{ role, companyId: p.scope ?? null }], personId: person.id, employmentId: e.id, code, name } as SubmissionLogin;
  };
  /** Another login of the same person, with its own role. */
  const secondLogin = async (of: SubmissionLogin, role: 'employee' | 'hr_admin', scope: string | null = null): Promise<SubmissionLogin> => {
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: `user_${randomUUID()}`, personId: of.personId }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: u.id, companyId: scope, role });
    return { ...of, userId: u.id, roles: [role], grants: [{ role, companyId: scope }] } as SubmissionLogin;
  };
  const employee = async (name: string, companyId = companyA): Promise<{ id: string; code: string; name: string }> => {
    const [person] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
    const code = `TC-EM-${++seq}`;
    const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId, personId: person.id, hiredOn: '2024-01-01', employeeCode: code })
      .returning({ id: schema.employment.id });
    return { id: e.id, code, name };
  };
  const payItem = async (code: string, kind: 'allowance' | 'deduction' = 'allowance'): Promise<string> =>
    (await owner.db.execute<{ id: string }>(sql`insert into pay_component (tenant_id, code, name, kind)
      values (${base.tenantId}::uuid, ${code}, ${`Fictional ${code}`}, ${kind}::pay_component_kind) returning id`))[0].id;
  const cycle = async (name: string, runType: 'regular' | 'bonus' | 'off_cycle', companyId = companyA, code: string | null = null): Promise<string> =>
    (await owner.db.insert(schema.payrollCycle).values({ tenantId: base.tenantId, companyId, name, code, runType }).returning({ id: schema.payrollCycle.id }))[0].id;
  /** A payroll run of the month, written as the owner: the run itself is not what these tests exercise. */
  const run = async (p: { status: 'draft' | 'processing' | 'processed' | 'closed'; runType?: 'regular' | 'bonus' | 'off_cycle'; cycleId?: string | null; companyId?: string; period?: string }): Promise<string> => {
    const companyId = p.companyId ?? companyA, period = p.period ?? PERIOD;
    await owner.client`insert into pay_period (tenant_id, company_id, period, status) values (${base.tenantId}::uuid, ${companyId}::uuid, ${period}, 'open') on conflict do nothing`;
    const [r] = await owner.client<{ id: string }[]>`insert into payroll_batch (tenant_id, company_id, pay_period, pay_period_id, run_seq, run_type, payroll_cycle_id, batch_date, status, totals)
      select ${base.tenantId}::uuid, ${companyId}::uuid, ${period}, pp.id, 1 + (select count(*)::int from payroll_batch b where b.pay_period_id = pp.id), ${p.runType ?? 'regular'}::payroll_run_type,
        ${p.cycleId ?? null}::uuid, (${period} || '-28')::date, 'draft', '{}'::jsonb
      from pay_period pp where pp.company_id = ${companyId}::uuid and pp.period = ${period} returning id`;
    if (p.status !== 'draft') await setRun(r.id, p.status);
    return r.id;
  };
  const setRun = async (id: string, status: 'processing' | 'processed' | 'closed'): Promise<void> => {
    // A processing run carries its background job's lease (payroll_batch_processing_lease): a fictional job id.
    await owner.client`update payroll_batch set status = ${status}::payroll_status, processing_job_id = ${status === 'processing' ? randomUUID() : null}::uuid,
      processing_started_at = ${status === 'processing' ? new Date().toISOString() : null}::timestamptz, closed_at = ${status === 'closed' ? new Date().toISOString() : null}::timestamptz where id = ${id}::uuid`;
  };
  const txns = (employmentId: string) => owner.client<{ id: string; amount: string; batch_id: string | null; intended_cycle_id: string | null; source: string; source_ref: string | null; component_id: string }[]>`
    select id, amount::text as amount, batch_id, intended_cycle_id, source, source_ref, component_id from payroll_individual_txn where employment_id = ${employmentId}::uuid
    order by created_at, payroll_individual_txn.amount, id`;

  /** A submission of one company with these rows, sent by `by`, under the configuration named when there are several. */
  const send = async (by: SessionContext, p: { configId?: string; companyId?: string; period?: string; lines: ReturnType<typeof lineOf>[] }): Promise<{ id: string; reference: string }> => {
    const made = await createSubmission(by, { configId: p.configId, companyId: p.companyId ?? companyA, payPeriod: p.period ?? PERIOD, today: TODAY });
    for (const line of p.lines) await addSubmissionLine(by, { id: made.id, expectedVersion: await versionOf(made.id), line });
    await submitSubmission(by, { id: made.id, expectedVersion: await versionOf(made.id), today: TODAY });
    return made;
  };
  const confirm = async (by: SessionContext, id: string): Promise<void> => {
    await decideSubmission(by, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(by, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
  };
  return { base, admin, companyA, company, login, secondLogin, employee, payItem, cycle, run, setRun, txns, send, confirm };
}
export type SubmissionWorld = Awaited<ReturnType<typeof submissionWorld>>;

/** Run a check or a transfer to its end, one worker tick at a time. */
export async function runTransfer(jobId: string, max = 400): Promise<{ state: string; error: string | null }> {
  for (let i = 0; i < max; i++) {
    const [row] = await owner.client<{ state: string; error: string | null }[]>`select state, error from bulk_job where id = ${jobId}::uuid`;
    if (['completed', 'failed', 'cancelled'].includes(row.state)) return row;
    if (!await runBulkJobTick(owner.client, { handlers: [payrollTxnSubmissionCheckJobHandler, payrollTxnSubmissionTransferJobHandler] })) await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('the transfer did not finish');
}
/** Check before transfer (stage 2) in the payroll cycle HR chooses (c464e05a), run to its end. Without one the choice on the
 *  submission stays, or it is the regular payroll of a company that has no cycles. */
export async function check(by: SessionContext, id: string, payrollCycleId?: string): Promise<{ jobId: string; state: string; error: string | null }> {
  const { jobId } = await startSubmissionCheck(by, { id, expectedVersion: await versionOf(id), payrollCycleId });
  return { jobId, ...await runTransfer(jobId) };
}
/** The check HR's page shows, which a transfer names. */
export const checkIdOf = async (id: string): Promise<string | undefined> =>
  (await owner.client<{ job_id: string }[]>`select job_id from payroll_txn_submission_check where submission_id = ${id}::uuid`)[0]?.job_id;
/** Check, then transfer what the check found valid. */
export async function transfer(by: SessionContext, id: string, payrollCycleId?: string): Promise<{ jobId: string; state: string; error: string | null }> {
  const checked = await check(by, id, payrollCycleId);
  const { jobId } = await startSubmissionTransfer(by, { id, expectedVersion: await versionOf(id), checkId: checked.jobId, validOnly: true });
  return { jobId, ...await runTransfer(jobId) };
}
