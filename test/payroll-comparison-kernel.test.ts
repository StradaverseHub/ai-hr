/** Saved report -> real Payroll results -> comparison/export. Prepared during Board 2's resource
 * lease; execute only after the verified deployment handoff. No synthetic payslip inserts. */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { withTenant, type SessionContext } from '../db/client';
import { PayrollReconciliationRemarkConflict, savePayrollReconciliationRemark } from '../core/report-payroll-reconciliation-remarks';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { listPayrollCycles, setPayrollCycleActive, upsertPayrollCycle } from '../core/payroll-cycle';
import { createMovementEvent } from '../core/movement';
import {
  getCustomReport, recordPayrollComparisonRun, runPayrollComparisonReport,
  saveCustomReport, updateCustomReport,
} from '../core/custom-reports';
import { payrollComparisonSpec, payrollReconciliationPeriods } from '../core/report-payroll-comparison';
import {
  closeBatch, createBatch, createIndividualTxn, generatePayslips, setPayrollPermissionGrant,
  seedPayComponentCatalog, backfillEmploymentComponentsFromCompensation,
} from '../packs/payroll/service';
import { requirePackFor } from '../localization/registry';
import { todayInKualaLumpur } from '../lib/hr-date';
import { ALL_RECORDED_PAY_ITEMS, previousPayrollComparisonPeriod } from '../lib/payroll-period-comparison';
import { serializePayrollComparison } from '../lib/payroll-comparison-export';
import {
  closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base,
} from './harness';

let b: Base, ctx: SessionContext, previousPeriod: string, currentPeriod: string;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'payroll', 'active');
  await setModule(b.tenantId, 'typed_pay_components', 'disabled');
  ctx = { ...await entitledCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  // Both result periods are complete calendar months before the actual KL fixture date.
  currentPeriod = previousPayrollComparisonPeriod(todayInKualaLumpur().slice(0, 7));
  previousPeriod = previousPayrollComparisonPeriod(currentPeriod);
});

async function fixture(options: { typed?: boolean; allowance?: number; distinctCycles?: boolean } = {}) {
  const employee = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Paid Result', primaryEmail: randomUUID() + '@fixture.test' },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time',
    employeeCode: 'COMPARE-001', hiredOn: previousPeriod + '-01',
  });
  // 7595a9c5: Employee Status is Probation until a Confirmation Date is recorded; this paid employee is confirmed from
  // the hire day, so the period-end status filter below reads Active.
  await owner.db.update(s.employment).set({ confirmationDate: previousPeriod + '-01' })
    .where(eq(s.employment.id, employee.employmentId));
  await setCompensation(ctx, { employmentId: employee.employmentId, basicSalary: 3000, monthlyAllowance: options.allowance ?? 0, effectiveFrom: previousPeriod + '-01' });
  await requirePackFor('MY').statutory.set(ctx, { personId: employee.personId, icNumber: '900101011234' });
  if (options.typed) {
    await seedPayComponentCatalog(ctx);
    await backfillEmploymentComponentsFromCompensation(ctx);
    await setModule(b.tenantId, 'typed_pay_components', 'active');
    ctx = { ...await entitledCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  }
  const previousCycleId = options.distinctCycles
    ? ((await listPayrollCycles(ctx, b.companyId, {activeOnly:true})).find(cycle => cycle.runType==='regular')?.id ??
      (await upsertPayrollCycle(ctx,{companyId:b.companyId,runType:'regular',name:'Fictional original regular cycle'})).id) : undefined;
  const previous = await createBatch(ctx, { companyId: b.companyId, payPeriod: previousPeriod, payrollCycleId: previousCycleId });
  await generatePayslips(ctx, { batchId: previous.batchId });
  let currentCycleId: string | undefined;
  if(previousCycleId){
    await closeBatch(ctx, { batchId: previous.batchId });
    await setPayrollCycleActive(ctx, {id:previousCycleId,active:false});
    currentCycleId=(await upsertPayrollCycle(ctx,{companyId:b.companyId,runType:'regular',name:'Fictional new regular cycle'})).id;
  }
  const current = await createBatch(ctx, { companyId: b.companyId, payPeriod: currentPeriod, payrollCycleId: currentCycleId });
  const report = await saveCustomReport(ctx, {
    name: 'Fictional Basic comparison', datasetId: 'payroll_period_comparison',
    spec: payrollComparisonSpec(), companyIds: [b.companyId],
  });
  return { employee, previous, current, report, previousCycleId, currentCycleId };
}
function run(id: string, verb: 'view' | 'export' = 'view', actor = ctx) {
  return runPayrollComparisonReport(actor, [b.companyId], {
    id, verb, filters: { currentPeriod, previousPeriod },
  });
}
async function payrollSnapshot() {
  return {
    batches: await owner.db.select().from(s.payrollBatch).where(eq(s.payrollBatch.tenantId, b.tenantId)).orderBy(asc(s.payrollBatch.id)),
    results: await owner.db.select().from(s.payslip).where(eq(s.payslip.tenantId, b.tenantId)).orderBy(asc(s.payslip.id)),
    compensation: await owner.db.select().from(s.compensation).where(eq(s.compensation.tenantId, b.tenantId)).orderBy(asc(s.compensation.id)),
    employment: await owner.db.select().from(s.employment).where(eq(s.employment.tenantId, b.tenantId)).orderBy(asc(s.employment.id)),
  };
}

describe('Payroll comparison consumes generated paid results under the saved report authority', () => {
  it('automatically exposes a new processed month only against a complete prior payroll', async () => {
    const f = await fixture();
    expect((await payrollReconciliationPeriods(ctx, [b.companyId])).map(row => row.period)).toEqual([previousPeriod]);
    await closeBatch(ctx, { batchId: f.previous.batchId });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const months = await payrollReconciliationPeriods(ctx, [b.companyId]);
    expect(months[0]).toMatchObject({ companyId: b.companyId, period: currentPeriod, runCount: 1, previousReady: true, requiresReprocessing: false });
    expect(months[0].lastProcessed).toBeTruthy();
    expect(months[0].generatedAt).toBeTruthy(); // No report has been opened yet.
    expect(months[1]).toMatchObject({ period: previousPeriod, previousReady: false });
    const builtIn = await runPayrollComparisonReport(ctx, [b.companyId], { id: 'reconciliation', filters: { currentPeriod, previousPeriod } });
    expect(builtIn.result.available).toBe(true);
    await generatePayslips(ctx, {batchId:f.current.batchId,reprocessSubset:{
      employmentIds:[f.employee.employmentId],reason:'Fictional reconciliation refresh',
    }});
    const refreshed=(await payrollReconciliationPeriods(ctx,[b.companyId])).find(row=>row.period===currentPeriod);
    expect(refreshed?.captures).toHaveLength(2);
    const receipts=await owner.client`select source_fingerprint from payroll_reconciliation_generation
      where tenant_id=${b.tenantId} and company_id=${b.companyId} and current_period=${currentPeriod}`;
    expect(new Set(receipts.map(row=>row.source_fingerprint)).size).toBe(2);

  });
  it('compares periods on different named cycles and filters the native period-end employment status', async () => {
    const f = await fixture({ distinctCycles: true });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const filters = { currentPeriod, previousPeriod, cycleIds: [f.currentCycleId!],
      previousCycleIds: [f.previousCycleId!], onlyVariances: '0', employmentStatus:'active' };
    const result = await runPayrollComparisonReport(ctx, [b.companyId], {id:'reconciliation', filters});
    expect(result.result.runs.map(run=>run.id).sort()).toEqual([f.previous.batchId,f.current.batchId].sort());
    expect(result.result.rows).toEqual([expect.objectContaining({employmentId:f.employee.employmentId,employmentStatus:'active'})]);
    const sameCycle = await runPayrollComparisonReport(ctx, [b.companyId], {id:'reconciliation',filters:{...filters,previousCycleIds:[]}});
    expect(sameCycle.result.available).toBe(false);
  });

  it('keeps private HR remarks with the same comparison, refusing stale writes and revoked access', async () => {
    const f = await fixture();
    await closeBatch(ctx, { batchId: f.previous.batchId });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const filters = { companyId: b.companyId, currentPeriod, previousPeriod, onlyVariances: '0' };
    const opened = await runPayrollComparisonReport(ctx, [b.companyId], { id: 'reconciliation', filters });
    expect(opened.result.rows).toHaveLength(1);
    const row = opened.result.rows[0];
    const input = { filters, companyId: b.companyId, employmentId: f.employee.employmentId, currency: row.currency,
      revision: 0, body: 'Fictional reconciliation remark' };
    await savePayrollReconciliationRemark(ctx, [b.companyId], input);
    await expect(savePayrollReconciliationRemark(ctx, [b.companyId], input)).rejects.toBeInstanceOf(PayrollReconciliationRemarkConflict);
    const exported = await runPayrollComparisonReport(ctx, [b.companyId], { id: 'reconciliation', filters, verb: 'export' });
    expect(exported.result.rows[0].hrRemark).toEqual({ body: input.body, revision: 1 });
    expect((await run(f.report.id)).result.rows.every(row => !row.hrRemark)).toBe(true);
    await setPayrollPermissionGrant(ctx, { companyId: b.companyId, permissionKey: 'report.read.compensation', role: 'hr_admin', allowed: false });
    expect(await withTenant(ctx, tx => tx.select({ id: s.payrollReconciliationRemark.id }).from(s.payrollReconciliationRemark))).toEqual([]);
    await expect(savePayrollReconciliationRemark(ctx, [b.companyId], { ...input, revision: 1 })).rejects.toThrow();
  });

  it('reuses dated and individual filters from a reconciliation template without saving the search text', async () => {
    const f = await fixture();
    await closeBatch(ctx, { batchId: f.previous.batchId });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const spec = payrollComparisonSpec();
    spec.payrollComparison!.defaults = { currentPeriod, companyId: b.companyId, employmentId: f.employee.employmentId,
      departmentId: b.deptA, employmentType: 'full_time', groupBy: 'department' };
    spec.payrollComparison!.onlyVariances = false;
    const saved = await saveCustomReport(ctx, { name: 'Fictional reconciliation template', datasetId: spec.datasetId, spec, companyIds: [b.companyId] });
    const comparison = await runPayrollComparisonReport(ctx, [b.companyId], { id: saved.id, filters: { employeeSearch: 'COMPARE-001' } });
    expect(comparison.filters).toMatchObject({ currentPeriod, previousPeriod, groupBy: 'department' });
    expect(comparison.result.rows.map(row => row.employmentId)).toEqual([f.employee.employmentId]);
    await recordPayrollComparisonRun(ctx, comparison, 'run');
    const events = await owner.db.select({ payload: s.domainEvent.payload }).from(s.domainEvent)
      .where(and(eq(s.domainEvent.aggregateId, saved.id), eq(s.domainEvent.eventType, 'custom-report.comparison-recorded')));
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0].payload)).not.toContain('COMPARE-001');
  });

  it('compares another recorded pay item to the cent without substituting later compensation', async () => {
    const f = await fixture({ typed: true, allowance: 10.10 });
    await closeBatch(ctx, { batchId: f.previous.batchId });
    await setCompensation(ctx, { employmentId: f.employee.employmentId, basicSalary: 3000,
      monthlyAllowance: 10.11, effectiveFrom: currentPeriod + '-01' });
    await backfillEmploymentComponentsFromCompensation(ctx);
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const saved = await getCustomReport(ctx, f.report.id, [b.companyId]);
    expect(saved).not.toBeNull();
    const spec = structuredClone(saved!.spec);
    spec.payrollComparison!.payItemCode = 'ALLOWANCE';
    await updateCustomReport(ctx, { id: saved!.id, name: saved!.name, version: saved!.version,
      spec, companyIds: [b.companyId] });
    await setCompensation(ctx, { employmentId: f.employee.employmentId, basicSalary: 9999,
      monthlyAllowance: 999, effectiveFrom: todayInKualaLumpur().slice(0, 7) + '-01' });
    const before = await payrollSnapshot(), view = await run(f.report.id), exported = await run(f.report.id, 'export');
    const builtIn = await runPayrollComparisonReport(ctx, [b.companyId], { id: 'reconciliation', verb: 'export', filters: { currentPeriod, previousPeriod, payItemCode: 'ALLOWANCE' } });
    expect(builtIn.result.rows).toEqual(exported.result.rows);
    const allItems = await runPayrollComparisonReport(ctx, [b.companyId], { id: 'reconciliation', verb: 'export',
      filters: { currentPeriod, previousPeriod, payItemCode: ALL_RECORDED_PAY_ITEMS, onlyVariances: '0' } });
    expect(allItems.result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ payItemCode: 'BASIC', previous: '3000.00', current: '3000.00', reason: expect.objectContaining({ reason:'noChange' }) }),
      expect.objectContaining({ payItemCode: 'ALLOWANCE', previous: '10.10', current: '10.11', variance: '0.01', reason: expect.objectContaining({ reason:'payItemChanged' }) }),
    ]));

    expect(view.result.available).toBe(true);
    expect(view.result.rows).toHaveLength(1);
    expect(view.result.rows[0]).toMatchObject({ employmentId: f.employee.employmentId,
      previous: '10.10', current: '10.11', variance: '0.01', currency: 'MYR' });
    expect(exported.result.rows).toEqual(view.result.rows);
    const file = await serializePayrollComparison(exported, 'xlsx');
    const book = XLSX.read(file.bytes, { type: 'array' });
    expect(XLSX.utils.sheet_to_json(book.Sheets.Details)).toEqual([expect.objectContaining({
      'Previous amount': 10.10, 'Current amount': 10.11, Variance: 0.01,
    })]);
    expect(await payrollSnapshot()).toEqual(before);
  });

  it('retains saved Basic instead of later master salary, with matching native workbook and metadata-only audit', async () => {
    const f = await fixture();
    await closeBatch(ctx, { batchId: f.previous.batchId });
    await createMovementEvent(ctx, {
      employmentId: f.employee.employmentId, kind: 'increment', effectiveDate: currentPeriod + '-01',
      basicSalary: 3200, remarks: 'Fictional recorded salary increase',
    });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    // A later, genuine compensation revision must never be substituted for either saved result.
    await setCompensation(ctx, { employmentId: f.employee.employmentId, basicSalary: 9999, effectiveFrom: todayInKualaLumpur().slice(0, 7) + '-01' });
    const before = await payrollSnapshot();
    expect(before.results).toHaveLength(2);
    expect(before.results.find(row => row.batchId === f.previous.batchId)?.basicSalary).toBe('3000.00');
    expect(before.results.find(row => row.batchId === f.current.batchId)?.basicSalary).toBe('3200.00');
    const eventsBefore = await owner.db.select().from(s.domainEvent).where(eq(s.domainEvent.tenantId, b.tenantId)).orderBy(asc(s.domainEvent.sequence));
    const view = await run(f.report.id), exported = await run(f.report.id, 'export');
    expect(view.result).toMatchObject({ available: true, provisional: true, displayedRows: 1 });
    expect(view.result.rows).toHaveLength(1);
    expect(view.result.rows[0]).toMatchObject({ employmentId: f.employee.employmentId, previous: '3000.00', current: '3200.00', variance: '200.00', variancePct: '6.67', currency: 'MYR', reason: { reason: 'increment', effectiveDate: currentPeriod + '-01' } });
    expect(exported.result.rows).toEqual(view.result.rows); expect(exported.result.summary).toEqual(view.result.summary);
    expect(exported.sourceRevisions).toEqual(before.results.map(row => ({ id: row.id, version: row.version, runId: row.batchId })));
    expect(await owner.db.select().from(s.domainEvent).where(eq(s.domainEvent.tenantId, b.tenantId)).orderBy(asc(s.domainEvent.sequence))).toEqual(eventsBefore);
    const file = await serializePayrollComparison(exported, 'xlsx');
    const workbook = XLSX.read(file.bytes, { type: 'array' });
    const details = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets.Details);
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({ 'Emp no.': 'COMPARE-001', 'Previous amount': 3000, 'Current amount': 3200, Variance: 200 });
    const auditId = await recordPayrollComparisonRun(ctx, exported, 'export', 'xlsx');
    const [audit] = await owner.db.select().from(s.customReportRun).where(eq(s.customReportRun.id, auditId));
    expect(audit).toMatchObject({ reportId: f.report.id, kind: 'export', format: 'xlsx', outcome: 'success', rowCount: 1 });
    const events = await owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.aggregateId, f.report.id), eq(s.domainEvent.eventType, 'custom-report.comparison-recorded'))).orderBy(asc(s.domainEvent.sequence));
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ auditId, sourceRevisions: exported.sourceRevisions });
    for (const key of ['rows', 'employeeName', 'basicSalary', 'previous', 'current', 'variance']) expect(events[0].payload).not.toHaveProperty(key);
    expect(await payrollSnapshot()).toEqual(before);
  });

  it('refuses unclosed previous, uncalculated current and stale results before exposing any partial amounts', async () => {
    const f = await fixture();
    const unclosed = await run(f.report.id);
    expect(unclosed.result.available).toBe(false);
    // Ready-company comparison (12 November 2026): the company's reasons are listed in the inclusion, not as result issues.
    expect(unclosed.inclusion?.includedCompanyIds).toEqual([]);
    expect(unclosed.inclusion?.excluded[0].reasons.map(reason => reason.code)).toEqual(expect.arrayContaining(['previousNotClosed', 'draftPayroll']));
    expect(unclosed.result.issues).toEqual([]);
    expect(unclosed.result.rows).toEqual([]); expect(unclosed.result.summary).toBeNull();
    await closeBatch(ctx, { batchId: f.previous.batchId });
    const draft = await run(f.report.id);
    expect(draft.inclusion?.excluded[0].reasons.map(reason => reason.code)).toEqual(['draftPayroll']);
    expect(draft.result.rows).toEqual([]); expect(draft.result.summary).toBeNull();
    await generatePayslips(ctx, { batchId: f.current.batchId });
    expect((await run(f.report.id)).result).toMatchObject({ available: true, provisional: true });
    await createIndividualTxn(ctx, {
      batchId: f.current.batchId, employmentId: f.employee.employmentId,
      kind: 'earning', txnDate: currentPeriod + '-01', amount: 1,
    });
    const stale = await run(f.report.id, 'export');
    expect(stale.result.available).toBe(false); expect(stale.inclusion?.excluded[0].reasons.map(reason => reason.code)).toContain('stalePayroll');
    expect(stale.result.rows).toEqual([]); expect(stale.result.summary).toBeNull();
  });

  it('distinguishes legacy item provenance from zero even when generated Basic is available', async () => {
    const f = await fixture(); await closeBatch(ctx, { batchId: f.previous.batchId });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    expect((await run(f.report.id)).result.available).toBe(true);
    const saved = await getCustomReport(ctx, f.report.id, [b.companyId]); expect(saved).not.toBeNull();
    const spec = structuredClone(saved!.spec); spec.payrollComparison!.payItemCode = 'UNRECORDED_ITEM';
    await updateCustomReport(ctx, { id: saved!.id, name: saved!.name, version: saved!.version, spec, companyIds: [b.companyId] });
    const comparison = await run(f.report.id);
    expect(comparison.result.available).toBe(false);
    expect(comparison.result.issues).toHaveLength(2);
    expect(comparison.result.issues.every(issue => issue.code === 'itemNotRecorded')).toBe(true);
    expect(comparison.result.rows).toEqual([]); expect(comparison.result.summary).toBeNull();
  });

  it('enforces private ownership, saved export verbs, current salary permission and tenant scope on real results', async () => {
    const f = await fixture(); await closeBatch(ctx, { batchId: f.previous.batchId });
    await generatePayslips(ctx, { batchId: f.current.batchId });
    const [user] = await owner.db.insert(s.appUser).values({ tenantId: b.tenantId, workosUserId: 'comparison-' + randomUUID() }).returning({ id: s.appUser.id });
    await owner.db.insert(s.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, role: 'hr_admin' });
    const peer = { ...ctx, userId: user.id };
    expect(await getCustomReport(peer, f.report.id, [b.companyId])).toBeNull();
    await expect(run(f.report.id, 'view', peer)).rejects.toThrow();
    await expect(run(f.report.id, 'export', peer)).rejects.toThrow();
    const saved = await getCustomReport(ctx, f.report.id, [b.companyId]); expect(saved).not.toBeNull();
    const spec = structuredClone(saved!.spec);
    spec.layout = { ...spec.layout, permissions: { hr_admin: ['view', 'create', 'edit', 'delete', 'share'] } };
    await updateCustomReport(ctx, { id: saved!.id, name: saved!.name, version: saved!.version, shared: true, spec, companyIds: [b.companyId] });
    const sharedView=await run(f.report.id, 'view', peer);
    expect(sharedView.result.available).toBe(true);expect(sharedView.canExport).toBe(false);
    await expect(run(f.report.id, 'export', peer)).rejects.toThrow();
    const before = await payrollSnapshot();
    await setPayrollPermissionGrant(ctx, { companyId: b.companyId, permissionKey: 'report.read.compensation', role: 'hr_admin', allowed: false });
    await expect(run(f.report.id, 'view', peer)).rejects.toThrow();
    await expect(run(f.report.id, 'export')).rejects.toThrow();
    const foreign = await seedBase();
    await expect(runPayrollComparisonReport(ctx, [foreign.companyId], { id: f.report.id, filters: { currentPeriod, previousPeriod } })).rejects.toThrow();
    expect(await payrollSnapshot()).toEqual(before);
  });
});

it('defaults reconciliation to every employee using saved Net Pay and includes saved totals and contributions in detailed results',async()=>{
 const f=await fixture({typed:true,allowance:100});await closeBatch(ctx,{batchId:f.previous.batchId});await generatePayslips(ctx,{batchId:f.current.batchId});
 const snapshot=await payrollSnapshot(),current=snapshot.results.find(row=>row.batchId===f.current.batchId)!,previous=snapshot.results.find(row=>row.batchId===f.previous.batchId)!;
 const basic=await runPayrollComparisonReport(ctx,[b.companyId],{id:'reconciliation',filters:{currentPeriod,previousPeriod}});
 expect(basic.definition.payItemCode).toBe('@total/netPay');expect(basic.filters.onlyVariances).toBe(false);
 expect(basic.result.rows).toEqual([expect.objectContaining({employmentId:f.employee.employmentId,current:current.netPay,previous:previous.netPay,variance:'0.00',variancePct:'0.00'})]);
 const detailed=await runPayrollComparisonReport(ctx,[b.companyId],{id:'reconciliation',filters:{currentPeriod,previousPeriod,payItemCode:ALL_RECORDED_PAY_ITEMS}});
 expect(detailed.result.rows).toEqual(expect.arrayContaining([expect.objectContaining({payItemCode:'@total/netPay',current:current.netPay}),expect.objectContaining({payItemCode:'@total/grossPay',current:current.grossPay}),expect.objectContaining({payItemCode:'@statutory/epfEmployee'})]));
 const filtered=await runPayrollComparisonReport(ctx,[b.companyId],{id:'reconciliation',filters:{currentPeriod,previousPeriod,payItemCode:ALL_RECORDED_PAY_ITEMS,payItemCodes:['BASIC','@total/netPay']}});
 expect(new Set(filtered.result.rows.map(row=>row.payItemCode))).toEqual(new Set(['BASIC','@total/netPay']));
 expect(await payrollSnapshot()).toEqual(snapshot);
});
