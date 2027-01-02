/**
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
import { GET as applicationHistory } from '../app/leave/application-status/export/route';
import { GET as formerRecords } from '../app/leave/employee-records/export/route';
import * as schema from '../db/schema';
import { saveReplacementRequestSelection } from '../core/replacement-credit-settings';
import { setToilPolicy } from '../core/toil';
import { createEligibilityRule, createEntitlementTemplate } from '../packs/leave/service';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { addCoverageDetails } from './helpers/entitlement-coverage-fixture';
import { pinStagingAccess } from './helpers/staging-access';
import { explainStatements, observeStatements } from './helpers/statement-observer';

/** For the whole request on the CI runner. */
const CEILING_MS = 15_000;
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
/** The request once cold and twice warm; the slower of the two is what is held against the ceiling. Returns the file. */
async function measure(name: string, get: Get, query: string, { rows, companies, format = 'csv' }: { rows: number | [number, number]; companies?: readonly string[]; format?: 'csv' | 'xlsx' }) {
  const runs = [];
  for (let i = 0; i < 3; i++) runs.push(await observeStatements(() => ask(get, `${query}&format=${format}`, companies)));
  const [cold, ...warm] = runs, slow = warm.sort((x, y) => y.ms - x.ms)[0]!;
  const { status, text } = slow.result, found = (text.match(format === 'csv' ? /\r\n/g : /<tr>/g)?.length ?? 0) - 1;
  const spent = (await explainStatements(slow.statements, 4)).filter((s) => s.executionMs !== null).sort((x, y) => y.executionMs! - x.executionMs!);
  console.info('LEAVE_FILES_SCALE ' + JSON.stringify({ name, format, status, rows: found, bytes: text.length, coldMs: Math.round(cold!.ms), warmMs: warm.map((w) => Math.round(w.ms)), statements: slow.statements.length,
    inDatabaseMs: Math.round(spent.reduce((sum, s) => sum + s.executionMs! + s.planningMs!, 0)) }));
  for (const s of spent.slice(0, 4)) console.info('LEAVE_FILES_SCALE_STATEMENT ' + JSON.stringify({ name, ms: s.executionMs, planning: s.planningMs, buffers: s.buffers, sql: s.sql.replace(/\s+/g, ' ').slice(0, 220), nodes: s.hotspots }));
  expect(status, name).toBe(200);
  if (typeof rows === 'number') expect(found, name).toBe(rows);
  else { expect(found, name).toBeGreaterThan(rows[0]); expect(found, name).toBeLessThanOrEqual(rows[1]); }
  expect(slow.ms, `${name}: ms`).toBeLessThan(CEILING_MS);
  return { text, statements: slow.statements.length };
}
/** Companies that together have nearly a thousand employees. */
async function aThousand() {
  const counted = await owner.client<{ id: string; n: number }[]>`select company_id as id, count(*)::int as n from employment where tenant_id = ${b.tenantId}::uuid group by company_id order by count(*), company_id`;
  const chosen: string[] = [];
  let n = 0;
  for (const c of counted) if (n + c.n <= 1000) { chosen.push(c.id); n += c.n; }
  expect(n).toBeGreaterThan(800);
  return { chosen, n };
}
const TEN = ['ANNUAL', 'EMERG', ...CODES];
const only = (...codes: string[]) => codes.map((code) => `&type=${types[code]}`).join('');

describe('Leave Management, Export Balances', () => {
  it('one leave type for 10,000 employees', async () => {
    const csv = await measure('balances: one shared leave type, 10,000 employees', balances, `asOf=2026-12-31${only('ANNUAL')}`, { rows: EMPLOYEES });
    await measure('balances: one shared leave type, 10,000 employees', balances, `asOf=2026-12-31${only('ANNUAL')}`, { rows: EMPLOYEES, format: 'xlsx' });
    await measure('balances: the same on a day a year before', balances, `asOf=2025-12-31${only('ANNUAL')}`, { rows: EMPLOYEES });
    await measure('balances: the leave type that uses its balance', balances, `asOf=2026-12-31${only('EMERG')}`, { rows: EMPLOYEES });
    expect(csv.statements, 'statements of the whole request').toBeLessThanOrEqual(45);
  }, 600_000);

  it('one and ten leave types for nearly a thousand employees', async () => {
    const { chosen, n } = await aThousand();
    await measure('balances: one leave type, nearly 1,000 employees', balances, `asOf=2026-12-31${only('ANNUAL')}`, { rows: n, companies: chosen });
    for (const format of ['csv', 'xlsx'] as const) await measure('balances: ten leave types, nearly 1,000 employees', balances, `asOf=2026-12-31${only(...TEN)}`, { rows: n * 10, companies: chosen, format });
  }, 600_000);

  it('a leave type that follows Replacement Credit', async () => {
    await measure('balances: Replacement Leave, for whom their company chose', balances, `asOf=2026-12-31${only('RL')}`, { rows: [1000, EMPLOYEES] });
  }, 600_000);

  it('a file longer than 10,000 rows is refused as quickly', async () => {
    const seen = await observeStatements(() => ask(balances, `asOf=2026-12-31${only('ANNUAL', 'SICK')}`));
    console.info('LEAVE_FILES_SCALE ' + JSON.stringify({ name: 'balances: 20,000 rows, refused', status: seen.result.status, ms: Math.round(seen.ms), statements: seen.statements.length }));
    expect(seen.result).toEqual({ status: 400, text: 'Export exceeds 10,000 rows. Narrow the filters and try again.' });
    expect(seen.statements.filter((s) => /leave_ledger/.test(s.sql)), 'nobody\'s history was read').toEqual([]);
    expect(seen.ms).toBeLessThan(CEILING_MS);
  }, 120_000);
});

describe('the leave records', () => {
  it.each([['Application History, Export', applicationHistory, 'statuses=all'], ['the address the records had before', formerRecords, 'dateMode=leave']] as const)('%s, 10,000 requests', async (name, get, query) => {
    await measure(`records: ${name}`, get, `${query}${only('EMERG')}`, { rows: EMPLOYEES });
    await measure(`records: ${name}`, get, `${query}${only('EMERG')}`, { rows: EMPLOYEES, format: 'xlsx' });
  }, 600_000);
});
