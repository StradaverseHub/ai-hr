/**
 * ONLY FOR COMPARISON, not for merging: the code as it is today, one leave type for nearly 1,000 employees on the data of this measurement.
 *
 * Board 0c66303a — WHAT THE FILES HR DOWNLOADS ABOUT LEAVE COST at their largest, 10,000 rows, on the fictional group of 71 companies with
 * 10,000 employees and about half a million ledger rows, with the access configuration staging runs pinned for the file:
 *  - Leave Management, Export Balances: one leave type for everybody, and ten leave types for the companies that give nearly as many rows;
 *    as CSV and as Excel; on two dates; and a leave type that follows Replacement Credit;
 *  - Application History, Export, and the address the leave records had before;
 *  - a file of balances that would be longer than 10,000 rows is refused without reading anybody's history.
 * Each is the whole request, from the address to the last byte, printed as `LEAVE_FILES_SCALE {json}` with its statements; the slowest
 * statements are explained. The ceilings are against a regression. No limit of the product was raised for them.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const held = vi.hoisted(() => ({ session: undefined as unknown, companies: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === 'company_scope' && held.companies ? { name, value: held.companies } : undefined), getAll: () => [], has: () => false }),
}));
vi.mock('../lib/session', async (original) => ({ ...(await original<typeof import('../lib/session')>()), getSession: async () => held.session, getBrowserCommandSession: async () => held.session }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => createTranslator({ locale: 'en', messages: await messagesForLocale('en' as never), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never }) };
});

import { GET as balances } from '../app/admin/leave-config/leave-management/export/route';
import * as schema from '../db/schema';
import { saveReplacementRequestSelection } from '../core/replacement-credit-settings';
import { setToilPolicy } from '../core/toil';
import { createEligibilityRule, createEntitlementTemplate } from '../packs/leave/service';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { addCoverageDetails } from './helpers/entitlement-coverage-fixture';
import { pinStagingAccess } from './helpers/staging-access';
import { observeStatements } from './helpers/statement-observer';

const EMPLOYEES = 10_000;
const CODES = ['SICK', 'STUDY', 'CARE', 'MOVE', 'EXAM', 'SPORT', 'BLOOD', 'PILGRIM'] as const;
let b: Base, fixture: ScaleFixture, restore: (() => Promise<void>) | undefined;
const types: Record<string, string> = {};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  fixture = await buildScaleFixture(b, { employments: EMPLOYEES - 3, events: 0 });
  const { executive, clerk, finance } = await addCoverageDetails(b, fixture.companyIds);
  const hr = await entitledCtx(b);
  types.ANNUAL = b.annualLeaveTypeId;
  await owner.client`update leave_type set carry_forward_enabled = true, carry_forward_max = 5, carry_forward_expiry_mode = 'date', carry_forward_expiry_month = 3, carry_forward_expiry_day = 31 where id = ${types.ANNUAL}::uuid`;
  const type = async (code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => {
    const [row] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name: `Fictional ${code} Leave`, ...over }).returning({ id: schema.leaveType.id });
    types[code] = row!.id;
  };
  await type('EMERG', { balanceSourceTypeId: types.ANNUAL });
  for (const code of CODES) await type(code);
  await type('RL', { role: 'replacement', followReplacementCredit: true });
  const table = async (code: string, name: string, days: [number, number], criteria: Parameters<typeof createEligibilityRule>[1]['criteria']) => {
    const { lineageId } = await createEntitlementTemplate(hr, { leaveTypeId: types[code]!, name, serviceBands: [{ fromYears: 0, toYears: 5, days: days[0] }, { fromYears: 5, toYears: null, days: days[1] }], validFrom: '2020-01-01' });
    await createEligibilityRule(hr, { name: `${name} rule`, templateLineageId: lineageId, criteria, validFrom: '2020-01-01' });
  };
  await table('ANNUAL', 'Everybody', [14, 18], {});
  await table('ANNUAL', 'Executives', [18, 22], { gradeIds: [executive] });
  await table('ANNUAL', 'Clerks in finance', [16, 20], { gradeIds: [clerk], departmentIds: finance });
  await table('ANNUAL', 'Long service', [25, 25], { minYearsOfService: 10 });
  for (const code of CODES) await table(code, `${code} table`, [14, 22], {});
  for (const companyId of fixture.companyIds.slice(0, 20)) {
    await setToilPolicy(hr, { companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 365, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false, autoAccrueOnApproval: false, carryForwardAtYearEnd: false, employeeRequestEnabled: true });
    await saveReplacementRequestSelection(hr, { companyId, selection: { mode: 'criteria', criteria: {} } });
  }
  await owner.client.begin(async (tx) => {
    // A read fixture in bulk: the per-row triggers (audit epochs, reconciliation queues) have nothing to say about it.
    await tx`set local session_replication_role = replica`;
    const t = b.tenantId, annual = types.ANNUAL!, emergency = types.EMERG!, others = CODES.map((code) => types[code]!);
    // One day of Emergency Leave for everybody, this year or last year, and a pending one for some: 10,000 requests in all.
    await tx`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status, reason)
      select ${t}::uuid, id, ${emergency}::uuid, day, day, 1, case when n % 7 = 0 then 'pending' else 'approved' end::leave_request_status, 'Fictional'
      from (select id, n, date '2025-02-03' + (n * 11 % 660)::int as day from (select id, row_number() over (order by id) as n from employment where tenant_id = ${t}::uuid) e) x`;
    await tx`insert into leave_request (tenant_id, employment_id, leave_type_id, start_date, end_date, days, status)
      select ${t}::uuid, e.id, ${annual}::uuid, date '2025-02-10' + g * 97, date '2025-02-10' + g * 97, 1.5, case when g = 7 then 'pending' else 'approved' end::leave_request_status
      from employment e cross join generate_series(0, 7) g where e.tenant_id = ${t}::uuid`;
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, source_request_id)
      select r.tenant_id, r.employment_id, ${annual}::uuid, 'debit', -r.days, r.start_date, r.id from leave_request r where r.tenant_id = ${t}::uuid and r.status = 'approved'`;
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on)
      select ${t}::uuid, e.id, ${annual}::uuid, 'accrual', 1.17, date '2025-01-28' + make_interval(months => g) from employment e cross join generate_series(0, 23) g where e.tenant_id = ${t}::uuid`;
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, reason)
      select ${t}::uuid, e.id, ${annual}::uuid, 'adjustment', -0.5, '2026-01-01', 'sys:carry_forward_cap' from employment e where e.tenant_id = ${t}::uuid`;
    await tx`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on)
      select ${t}::uuid, e.id, x.id, case when g = 2 then 'debit' else 'accrual' end::leave_entry_type, case when g = 2 then -2 else 14 end, (array['2025-01-01', '2026-01-01', '2026-05-04'])[g + 1]::date
      from employment e cross join unnest(${others}::uuid[]) x(id) cross join generate_series(0, 2) g where e.tenant_id = ${t}::uuid`;
  });
  await owner.client.unsafe('analyze public.leave_ledger, public.leave_request, public.leave_type, public.entitlement_template, public.entitlement_eligibility_rule, public.toil_policy');
  const [{ employees, ledger }] = await owner.client<{ employees: number; ledger: number }[]>`select (select count(*)::int from employment where tenant_id = ${b.tenantId}::uuid) as employees, (select count(*)::int from leave_ledger where tenant_id = ${b.tenantId}::uuid) as ledger`;
  expect(employees).toBe(EMPLOYEES);
  expect(ledger).toBeGreaterThan(450_000);
  restore = await pinStagingAccess(b.tenantId);
  held.session = { ...fixture.personas.group };
}, 900_000);
afterAll(async () => {
  try {
    await restore?.();
  } finally {
    await closeAll();
  }
});

type Get = (req: Request) => Promise<Response>;
const ask = async (get: Get, query: string, companies?: readonly string[]) => {
  held.companies = companies?.join(',');
  const res = await get(new Request(`http://leave.test/file?${query}`));
  return { status: res.status, text: await res.text() };
};
/** Companies that together have nearly a thousand employees. */
async function aThousand() {
  const counted = await owner.client<{ id: string; n: number }[]>`select company_id as id, count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid group by company_id order by count(*), company_id`;
  const chosen: string[] = [];
  let n = 0;
  for (const c of counted) if (n + c.n <= 1000) { chosen.push(c.id); n += c.n; }
  expect(n).toBeGreaterThan(800);
  return { chosen, n };
}
const only = (...codes: string[]) => codes.map((code) => `&type=${types[code]}`).join('');

it('one leave type for nearly a thousand employees, with the code as it is today', async () => {
  const { chosen, n } = await aThousand();
  for (const [time, asOf] of [['cold', '2026-12-31'], ['warm', '2026-12-31']]) {
    const seen = await observeStatements(() => ask(balances, `asOf=${asOf}${only('ANNUAL')}&format=csv`, chosen));
    console.info('LEAVE_FILES_TODAY ' + JSON.stringify({ time, status: seen.result.status, employees: n, rows: (seen.result.text.match(/\r\n/g)?.length ?? 0) - 1, ms: Math.round(seen.ms), statements: seen.statements.length }));
    expect(seen.result.status).toBe(200);
  }
}, 600_000);
