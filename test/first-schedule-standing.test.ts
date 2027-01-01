/**
 * cc6006e7 · app.first_schedule_standing (migration 10550) and its one caller, core/first-schedule-protection.ts.
 *
 * It reads a salary for people who may not read one, so this file is about what it must NOT do: answer somebody without
 * authority over the credit, let an amount out, or let a caller find the amount by asking about many ceilings.
 */
import { jsonWithoutIds } from './helpers/leaf-values';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { saveAttendanceWorkflow } from '../core/attendance-workflow';
import { decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { creditHeldReasonTx, firstScheduleStandingTx } from '../core/first-schedule-protection';
import { grantLeaveCredit, grantLeaveCreditRows, leaveCreditGrantContext, previewLeaveCredit, setToilPolicy, ToilNotEligibleError, type ToilPolicyInput } from '../core/toil';
import { replacementRequestAvailability, ReplacementRequestNotEligibleError, submitReplacementLeaveRequest } from '../core/replacement-request';
import { replacementLeaveOfferV2, replacementLeaveRefusal } from '../core/mobile-attendance';
import { DEFAULT_MY_STATUTORY } from '../localization/my/statutory-tables';

const AS_OF = '2026-07-04';
const TODAY = '2026-07-20';
/** Unusual figures, so finding one in an answer means it came from this salary. */
const PAY = 3127;
const HR_TEXT = 'No current salary on record. Add it, then try again.';
const OTHER_TEXT = 'Credit not available. Contact HR.';

let b: Base;
let hr: SessionContext;
type Actor = { employmentId: string; personId: string; userId: string; ctx: SessionContext };

async function actor(name: string, p: { basic?: number | null; companyId?: string; departmentId?: string } = {}): Promise<Actor> {
  const hired = await hireEmployee(hr, {
    person: { fullName: name, primaryEmail: `standing-${randomUUID()}@test.local` },
    companyId: p.companyId ?? b.companyId, departmentId: p.departmentId ?? b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  if (p.basic != null)
    await setCompensation(hr, { employmentId: hired.employmentId, basicSalary: p.basic, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  const userId = await createAppUser(b.tenantId, hired.personId, 'employee');
  return { ...hired, userId, ctx: { ...hr, userId, personId: hired.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] } };
}
const line = (subordinate: Actor, manager: Actor, lineType: 'administrative' | 'delegate' = 'administrative') =>
  setReportingLine(hr, { subordinateEmploymentId: subordinate.employmentId, managerEmploymentId: manager.employmentId, lineType, validFrom: '2024-01-01' });
/** A stand-in must hold the superior's own approval level, so they have somebody reporting to them too. */
async function standInFor(superior: Actor) {
  const standIn = await actor('Fictional stand-in');
  await line(await actor('Fictional report of the stand-in'), standIn);
  return { standIn, cover: await line(superior, standIn, 'delegate') };
}

const askTx = async (tx: Tx, employmentId: string, ceiling: number | null = 4000, asOf: string | null = AS_OF) => {
  const rows = await tx.execute<Record<string, unknown>>(sql`select app.first_schedule_standing(${employmentId}::uuid, ${ceiling == null ? null : String(ceiling)}::numeric, ${asOf}::date) as standing`);
  expect(Object.keys(rows[0])).toEqual(['standing']);
  return rows[0].standing;
};
const ask = (ctx: SessionContext, employmentId: string, ceiling: number | null = 4000, asOf: string | null = AS_OF) =>
  withTenant(ctx, tx => askTx(tx, employmentId, ceiling, asOf));

async function secondCompany() {
  const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company.id, name: 'Second Operations' }).returning({ id: schema.department.id });
  return { companyId: company.id, departmentId: department.id };
}

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'lapse',
  allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
});

async function refusal(work: Promise<unknown>): Promise<Error> {
  try { await work; } catch (error) { return error as Error; }
  throw new Error('It was accepted. It should have been refused.');
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
});

describe('The answer', () => {
  it('is one of three words, with the ceiling itself counted as protected and the allowance as pay', async () => {
    const at = async (basic: number | null, allowance = 0) => {
      const person = await actor('Fictional employee');
      if (basic != null) await setCompensation(hr, { employmentId: person.employmentId, basicSalary: basic, monthlyAllowance: allowance, effectiveFrom: '2024-01-01' });
      return ask(hr, person.employmentId);
    };
    expect(await at(PAY)).toBe('protected');
    expect(await at(4000)).toBe('protected');
    expect(await at(4000.01)).toBe('above_ceiling');
    expect(await at(3900, 200)).toBe('above_ceiling');
    expect(await at(null)).toBe('unknown');
  });

  it('is "unknown" once the salary has ended, not "above the ceiling"', async () => {
    const person = await actor('Fictional employee', { basic: 8353 });
    expect(await ask(hr, person.employmentId)).toBe('above_ceiling');
    await owner.db.update(schema.compensation).set({ validTo: '2026-06-30' }).where(eq(schema.compensation.employmentId, person.employmentId));
    expect(await ask(hr, person.employmentId)).toBe('unknown');
  });
});

describe('Who may ask', () => {
  it('answers HR for the company, the employee, the Direct Superior and the superior’s stand-in alike', async () => {
    const [employee, superior] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional superior')];
    await line(employee, superior);
    const { standIn } = await standInFor(superior);
    const companyHr: SessionContext = { ...hr, grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    for (const ctx of [hr, companyHr, employee.ctx, superior.ctx, standIn.ctx]) expect(await ask(ctx, employee.employmentId)).toBe('protected');
  });

  it('answers nobody else, and gives the same empty answer as for a person who does not exist', async () => {
    const second = await secondCompany();
    const [employee, superior, above, colleague] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional superior'), await actor('Fictional superior’s superior'), await actor('Fictional colleague')];
    await line(employee, superior);
    await line(superior, above);
    // The superior's superior SEES the employee. Seeing somebody is not authority over their credit.
    const seen = await withTenant(above.ctx, tx => tx.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.id, employee.employmentId)));
    expect(seen).toHaveLength(1);
    const otherCompanyHr: SessionContext = { ...hr, grants: [{ role: 'hr_admin', companyId: second.companyId }] };
    const otherBase = await seedBase();
    const otherTenantHr = await entitledCtx(otherBase);
    for (const [who, ctx] of [['superior’s superior', above.ctx], ['colleague', colleague.ctx], ['HR of another company', otherCompanyHr], ['HR of another tenant', otherTenantHr],
      ['no login', { ...superior.ctx, userId: undefined, personId: undefined } as SessionContext]] as const)
      expect(await ask(ctx, employee.employmentId), who).toBeNull();
    expect(await ask(hr, randomUUID())).toBeNull();
  });

  it('stops answering when the reporting line or the login ends', async () => {
    const [employee, superior] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional superior')];
    const made = await line(employee, superior);
    expect(await ask(superior.ctx, employee.employmentId)).toBe('protected');
    await owner.db.update(schema.appUser).set({ archivedAt: new Date() }).where(eq(schema.appUser.id, superior.userId));
    expect(await ask(superior.ctx, employee.employmentId)).toBeNull();
    await owner.db.update(schema.appUser).set({ archivedAt: null }).where(eq(schema.appUser.id, superior.userId));
    await owner.db.update(schema.reportingLine).set({ validTo: '2024-02-01' }).where(eq(schema.reportingLine.id, made.reportingLineId));
    expect(await ask(superior.ctx, employee.employmentId)).toBeNull();
  });

  it('does not answer a stand-in whose cover is for claims alone', async () => {
    const [employee, superior] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional superior')];
    await line(employee, superior);
    const { standIn, cover } = await standInFor(superior);
    const [scope] = await owner.db.insert(schema.reportingLineScope).values({ tenantId: b.tenantId, reportingLineId: cover.reportingLineId, module: 'claims', taskType: null }).returning();
    expect(await ask(standIn.ctx, employee.employmentId)).toBeNull();
    await owner.db.update(schema.reportingLineScope).set({ module: 'leave' }).where(eq(schema.reportingLineScope.id, scope.id));
    expect(await ask(standIn.ctx, employee.employmentId)).toBe('protected');
  });
});

describe('The salary cannot be found by asking', () => {
  it('refuses every ceiling nobody published, on both sides of the salary', async () => {
    const [employee, superior] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional superior')];
    await line(employee, superior);
    for (const ctx of [superior.ctx, hr]) {
      for (const ceiling of [0, 1, PAY - 1, PAY, PAY + 1, 3999.99, 4000.01, 5000, 1e9]) expect(await ask(ctx, employee.employmentId, ceiling), String(ceiling)).toBeNull();
      expect(await ask(ctx, employee.employmentId, null)).toBeNull();
      expect(await ask(ctx, employee.employmentId, 4000, null)).toBeNull();
    }
  });

  it('accepts a published overtime ceiling from its date, only for that tenant and only until it is archived', async () => {
    const [employee, superior] = [await actor('Fictional employee', { basic: 4321 }), await actor('Fictional superior')];
    await line(employee, superior);
    const [row] = await owner.db.insert(schema.statutoryComponentOverride)
      .values({ tenantId: b.tenantId, body: 'ot', version: 'fictional-2026', effectiveFrom: '2026-07-01', data: { ...DEFAULT_MY_STATUTORY.ot, wageCeiling: 5000 } }).returning();
    expect(await ask(superior.ctx, employee.employmentId, 5000, '2026-06-30')).toBeNull();
    expect(await ask(superior.ctx, employee.employmentId, 5000)).toBe('protected');
    // The service takes the ceiling in force on the date from the country pack: the same person, two dates, two answers.
    const at = (asOf: string) => withTenant(superior.ctx, tx => firstScheduleStandingTx(tx, { employmentId: employee.employmentId, country: 'MY', asOf }));
    expect(await at('2026-06-30')).toBe('above_ceiling');
    expect(await at(AS_OF)).toBe('protected');
    await owner.db.update(schema.statutoryComponentOverride).set({ archivedAt: new Date() }).where(eq(schema.statutoryComponentOverride.id, row.id));
    expect(await ask(superior.ctx, employee.employmentId, 5000)).toBeNull();
    const other = await seedBase();
    await owner.db.insert(schema.statutoryComponentOverride).values({ tenantId: other.tenantId, body: 'ot', version: 'other', effectiveFrom: '2026-01-01', data: { ...DEFAULT_MY_STATUTORY.ot, wageCeiling: 4500 } });
    expect(await ask(superior.ctx, employee.employmentId, 4500)).toBeNull();
  });

  it('knows the built-in ceiling of the country pack', () => {
    // A new built-in figure needs a migration beside it. Without one every credit is held, never granted.
    const body = readFileSync(join(__dirname, '../db/migrations/10550_replacement_credit_protection_check.sql'), 'utf8');
    expect([...body.matchAll(/p_ceiling=(\d+)/g)].map(match => Number(match[1]))).toEqual([DEFAULT_MY_STATUTORY.ot.wageCeiling]);
  });

  it('is held, not granted, for a country with no pack', async () => {
    const employee = await actor('Fictional employee', { basic: 8353 });
    expect(await withTenant(hr, tx => firstScheduleStandingTx(tx, { employmentId: employee.employmentId, country: 'ZZ', asOf: AS_OF }))).toBe('unknown');
  });
});

describe('The database function itself', () => {
  it('runs as its owner with a fixed path, and only the application may call it', async () => {
    const [f] = await owner.db.execute<{ definer: boolean; config: string[]; volatility: string; app: boolean; open: boolean }>(sql`
      select p.prosecdef as definer, p.proconfig as config, p.provolatile as volatility, has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
       exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as open
      from pg_proc p where p.oid='app.first_schedule_standing(uuid,numeric,date)'::regprocedure`);
    expect(f).toMatchObject({ definer: true, config: ['search_path=pg_catalog, public, pg_temp'], volatility: 's', app: true, open: false });
  });

  it('is not fooled by temporary tables or functions with the same names', async () => {
    const [employee, colleague] = [await actor('Fictional employee', { basic: PAY }), await actor('Fictional colleague')];
    const answers = await withTenant(colleague.ctx, async tx => {
      await tx.execute(sql`create temporary table employment on commit drop as select ${employee.employmentId}::uuid id, ${b.tenantId}::uuid tenant_id, ${b.companyId}::uuid company_id, ${colleague.personId}::uuid person_id`);
      await tx.execute(sql`create temporary table compensation on commit drop as select ${employee.employmentId}::uuid employment_id, 1::numeric basic_salary`);
      return askTx(tx, employee.employmentId);
    });
    expect(answers).toBeNull();
  });
});

describe('No current salary on record', () => {
  const noAmount = (error: Error) => expect(`${error.name} ${error.message}`).not.toMatch(/\d/);

  it('tells HR what to add, on every way HR has to give a credit, and saves nothing', async () => {
    const employee = await actor('Fictional employee');
    await setRestDay(hr, { employmentId: employee.employmentId, shiftDate: AS_OF });
    await setToilPolicy(hr, policy());
    const single = await refusal(grantLeaveCredit(hr, { employmentId: employee.employmentId, workedDate: AS_OF, days: 1, reason: 'Worked the rest day', today: TODAY }));
    const rows = await refusal(grantLeaveCreditRows(hr, { employmentId: employee.employmentId, reason: 'Worked the rest day', today: TODAY,
      rows: [{ workedDate: AS_OF, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }] }));
    const asked = await refusal(submitReplacementLeaveRequest(hr, { employmentId: employee.employmentId, unit: 'day', lines: [{ workedDate: AS_OF, days: 1 }], today: TODAY }));
    expect(single).toBeInstanceOf(ToilNotEligibleError);
    expect(rows).toBeInstanceOf(ToilNotEligibleError);
    expect(asked).toBeInstanceOf(ReplacementRequestNotEligibleError);
    for (const error of [single, rows, asked]) { expect(error.message).toBe(HR_TEXT); noAmount(error); }
    expect(await owner.db.select().from(schema.toilAccrual)).toEqual([]);
    expect(await owner.db.select().from(schema.replacementLeaveRequest)).toEqual([]);
    expect(await leaveCreditGrantContext(hr, { employmentId: employee.employmentId, today: TODAY })).toMatchObject({ salaryMissing: true, firstSchedule: false });
    expect(await previewLeaveCredit(hr, { employmentId: employee.employmentId, workedDate: AS_OF })).toMatchObject({ salaryMissing: true, firstSchedule: false });
    // HR adds the salary and tries again.
    await setCompensation(hr, { employmentId: employee.employmentId, basicSalary: 8353, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    expect(await leaveCreditGrantContext(hr, { employmentId: employee.employmentId, today: TODAY })).toMatchObject({ salaryMissing: false, firstSchedule: false });
    await grantLeaveCredit(hr, { employmentId: employee.employmentId, workedDate: AS_OF, days: 1, reason: 'Worked the rest day', today: TODAY });
    expect(await owner.db.select().from(schema.toilAccrual)).toHaveLength(1);
  });

  it('tells the employee only to contact HR, and does not offer the request', async () => {
    const employee = await actor('Fictional employee');
    await setRestDay(hr, { employmentId: employee.employmentId, shiftDate: AS_OF });
    await setToilPolicy(hr, policy());
    const error = await refusal(submitReplacementLeaveRequest(employee.ctx, { employmentId: employee.employmentId, unit: 'day', lines: [{ workedDate: AS_OF, days: 1 }], today: TODAY }));
    expect(error).toBeInstanceOf(ReplacementRequestNotEligibleError);
    expect(error.message).toBe(OTHER_TEXT);
    expect(await replacementRequestAvailability(employee.ctx, employee.employmentId, TODAY)).toEqual({ allowed: false, reason: 'hr_check_needed' });
    // The phone keeps its own closed list of reasons.
    expect(await replacementLeaveOfferV2(employee.ctx, employee.employmentId, 'en')).toMatchObject({ allowed: false, reason: 'not_eligible' });
    expect(replacementLeaveRefusal(error)).toEqual({ outcome: 'refused', code: 'not_eligible', message: OTHER_TEXT });
  });

  it('chooses the text by HR rights over this employee, not by an HR role held somewhere else', async () => {
    const second = await secondCompany();
    const employee = await actor('Fictional employee');
    const text = (ctx: SessionContext) => withTenant(ctx, tx => creditHeldReasonTx(tx, employee.employmentId));
    expect(await text(hr)).toBe(HR_TEXT);
    expect(await text({ ...hr, grants: [{ role: 'hr_admin', companyId: b.companyId }] })).toBe(HR_TEXT);
    expect(await text({ ...hr, grants: [{ role: 'hr_admin', companyId: second.companyId }] })).toBe(OTHER_TEXT);
    expect(await text(employee.ctx)).toBe(OTHER_TEXT);
  });
});

describe('An attendance approver who is not the Direct Superior', () => {
  /** Assigned by the workflow, in another company, so they see neither the employee nor the salary. */
  async function outsideApproval(basic: number | null) {
    const second = await secondCompany();
    const [employee, approver] = [await actor('Fictional employee', { basic }), await actor('Fictional approver', second)];
    await setRestDay(hr, { employmentId: employee.employmentId, shiftDate: AS_OF });
    await setToilPolicy(hr, policy({ autoAccrueOnApproval: true }));
    await saveAttendanceWorkflow(hr, { companyId: b.companyId, applicationType: 'irregularity', routingVersion: 4, code: 'STANDING', name: 'Fictional outside approver', priority: 100, active: true,
      criteria: { employeeIds: [employee.employmentId] },
      stages: [{ name: 'Level 1', mode: 'any_one', sources: [{ kind: 'specific_employee', employmentIds: [approver.employmentId] }], hrAlternative: false }], cc: [] });
    const { correctionId } = await requestAttendanceCorrection(employee.ctx, { employmentId: employee.employmentId, date: AS_OF, checkIn: '08:00:00', checkOut: '17:00:00', reason: 'Worked the rest day' });
    expect(await ask(approver.ctx, employee.employmentId)).toBeNull();
    await decideAttendanceCorrection(approver.ctx, { correctionId, decision: 'approved', expectedStageIndex: 0, expectedParticipantSlot: '0:0' });
    expect(await ask(approver.ctx, employee.employmentId)).toBeNull();
    const [correction] = await owner.db.select({ status: schema.attendanceCorrection.status }).from(schema.attendanceCorrection).where(eq(schema.attendanceCorrection.id, correctionId));
    const [day] = await owner.db.select({ overtime: schema.attendance.otMinutes }).from(schema.attendance).where(eq(schema.attendance.employmentId, employee.employmentId));
    const credits = await owner.db.select({ source: schema.toilAccrual.source, expiryAction: schema.toilAccrual.expiryAction }).from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employee.employmentId));
    return { status: correction.status, overtime: day.overtime, credits };
  }

  it.each([['protected', PAY], ['without a salary on record', null]] as const)('approves the attendance of an employee %s: no credit, and the overtime stays payable', async (_label, basic) => {
    expect(await outsideApproval(basic)).toEqual({ status: 'approved', overtime: 480, credits: [] });
  });

  it('still gives the automatic credit to an employee above the ceiling, during that decision only', async () => {
    expect(await outsideApproval(8353)).toEqual({ status: 'approved', overtime: 480, credits: [{ source: 'auto_approval', expiryAction: 'lapse' }] });
  });
});

describe('The list for HR to review (scripts/list-credits-without-overtime-check-cc6006e7.sql)', () => {
  const file = readFileSync(join(__dirname, '../scripts/list-credits-without-overtime-check-cc6006e7.sql'), 'utf8');
  const report = async () => {
    const block = file.split('-- BEGIN report')[1].split('-- END report')[0].replace(/^[^\n]*\n/, '');
    expect(block).toContain('LIMIT 5000');
    return owner.client.unsafe<Record<string, unknown>[]>(block.replaceAll(":'tenant'", `'${b.tenantId}'`));
  };

  it('lists a credit recorded as not protected although the salary was, and shows no name and no pay', async () => {
    await setToilPolicy(hr, policy());
    const give = async (name: string) => {
      const employee = await actor(name, { basic: 8353 });
      await setRestDay(hr, { employmentId: employee.employmentId, shiftDate: AS_OF });
      const granted = await grantLeaveCredit(hr, { employmentId: employee.employmentId, workedDate: AS_OF, days: 1, reason: 'Worked the rest day', today: TODAY });
      return { ...employee, accrualId: granted.accrualId };
    };
    const [fine, low, none] = [await give('Fictional above ceiling'), await give('Fictional protected'), await give('Fictional without salary')];
    // The old fault cannot be repeated through the service, so the salary is moved under the two recorded credits instead.
    await owner.db.update(schema.compensation).set({ basicSalary: String(PAY) }).where(eq(schema.compensation.employmentId, low.employmentId));
    await owner.db.update(schema.compensation).set({ validTo: '2024-02-01' }).where(eq(schema.compensation.employmentId, none.employmentId));
    const before = await owner.db.select().from(schema.toilAccrual);
    const rows = await report();
    expect(rows.map(row => [row.credit_id, row.finding]).sort()).toEqual([[low.accrualId, 'protected'], [none.accrualId, 'no_salary']].sort());
    expect(rows.map(row => row.credit_id)).not.toContain(fine.accrualId);
    expect(rows[0]).toMatchObject({ granted_by_hr: true, source: 'hr_manual_grant', expiry_action: 'lapse' });
    expect(jsonWithoutIds(rows)).not.toMatch(/3127|8353|Fictional/);
    expect(await owner.db.select().from(schema.toilAccrual)).toEqual(before);
  });

  it('only reads', () => {
    const code = file.replace(/^\s*--.*$/gm, '');
    expect(code).toContain('BEGIN READ ONLY;');
    expect(code).toMatch(/ROLLBACK;\s*$/);
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|TRUNCATE|COMMIT)\b/i);
  });
});
