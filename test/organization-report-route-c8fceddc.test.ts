/**
 * Board c8fceddc (plan revision 3) — the Organisation report route against the database: who may use it, which
 * companies it holds (the Organization screen's own rows under the same filters), the payroll-off refusal, the
 * row cap, the empty set, the audit record, and a read cost that does not grow with the number of companies.
 *
 * Real authorized fixtures: a group HR administrator, a company-scoped HR administrator (a real role_assignment
 * with the grant on the session) and a non-administrator. The pure row shape and the .xls format are in
 * organization-report-c8fceddc.test.ts; the window in organization-report-c8fceddc.dom.test.tsx.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

const state = vi.hoisted(() => ({ session: undefined as unknown, cap: 65_535 }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/organization' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...await importOriginal<typeof import('next/cache')>(), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/navigation')>(),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
  notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/session')>(),
  getSession: async () => state.session,
}));
// The Organization screen itself, for the parity check: the same session, as scopedAdmin would resolve it.
vi.mock('../lib/scope', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/scope')>(),
  scopedAdmin: async () => ({ s: state.session, scopeIds: [] }),
}));
// The 65,535-row cap, lowerable per test so the 413 path runs on a small fixture.
vi.mock('../lib/organization-report', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/organization-report')>();
  return { ...real, get XLS_MAX_DATA_ROWS() { return state.cap; } };
});

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { packFor } from '../localization/registry';
import { todayInKualaLumpur } from '../lib/hr-date';
import { SectionHeader } from '../components/ui';
import OrganizationPage from '../app/admin/organization/page';
import { CompanyRows } from '../app/admin/organization/company-rows';
import { GET, POST } from '../app/admin/organization/report/route';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Preview = { headers: string[]; groups: string[]; rows: (string | null)[][]; rowCount: number; companyCount: number; columnCount: number; rowLimit: number; tooMany: boolean };
const ORIGIN = 'https://hr.example';
const preview = async (fields: string[], filters: Record<string, string> = {}) => {
  const p = new URLSearchParams({ fields: fields.join(','), ...filters });
  return GET(new Request(`${ORIGIN}/admin/organization/report?${p}`));
};
const post = (body: unknown, headers: Record<string, string> = {}) => POST(new Request(`${ORIGIN}/admin/organization/report`, {
  method: 'POST',
  headers: { origin: ORIGIN, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers },
  body: JSON.stringify(body),
}));
const sheetRows = async (response: Response) => {
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
  const wb = XLSX.read(bytes, { type: 'buffer' });
  return XLSX.utils.sheet_to_json<(string | null)[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: null });
};
const exportEvents = (tenantId: string) => owner.db.select().from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId, tenantId), eq(schema.domainEvent.eventType, 'organization.report.exported')));
function elements(node: unknown, type: unknown, out: { props: Record<string, unknown> }[] = []): typeof out {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) elements(c, type, out); return out; }
  const n = node as { type: unknown; props?: { children?: unknown } };
  if (n.type === type) out.push(n as { props: Record<string, unknown> });
  elements(n.props?.children, type, out);
  return out;
}

beforeAll(migrateTestDb);
afterAll(closeAll);

describe('Organisation report route', () => {
  let b: Base, admin: SessionContext, scoped: SessionContext;
  beforeEach(async () => {
    await resetDb();
    state.cap = 65_535;
    b = await seedBase();
    await setModule(b.tenantId, 'payroll', 'active');
    await owner.db.update(schema.company).set({ legalName: 'Alpha Fictional Holdings Sdn Bhd', companyLabel: 'ALP', registrationNo: '001234-X' }).where(eq(schema.company.id, b.companyId));
    const [{ id: other }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Beta Fictional Sdn Bhd', companyLabel: 'BET', registrationNo: '0099-H' }).returning({ id: schema.company.id });
    await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Gamma Fictional Sdn Bhd', companyLabel: 'GAM', archivedAt: new Date('2026-01-01') });
    const profiles = await owner.db.insert(schema.companyBankProfile).values([
      { tenantId: b.tenantId, companyId: b.companyId, bank: 'cimb', corporateId: 'C1', debitAccountNo: '8001234567', accountLabel: 'Statutory — CIMB', isPrimary: false },
      { tenantId: b.tenantId, companyId: b.companyId, bank: 'maybank', corporateId: 'M1', debitAccountNo: '0012345678901234', accountLabel: 'Payroll — Maybank', isPrimary: true },
      { tenantId: b.tenantId, companyId: other, bank: 'maybank', corporateId: 'M2', debitAccountNo: '000777000777', accountLabel: 'Beta payroll', isPrimary: true },
    ]).returning({ id: schema.companyBankProfile.id, debitAccountNo: schema.companyBankProfile.debitAccountNo });
    const primary = profiles.find((p) => p.debitAccountNo === '0012345678901234')!.id;
    await owner.db.insert(schema.companyStatutoryAuthority).values({ tenantId: b.tenantId, companyId: b.companyId, authority: 'epf', accountNo: '0023456789', bankProfileId: primary });
    admin = await entitledCtx(b);
    await packFor('MY')!.companyStatutory.set(admin, { companyId: b.companyId, epfEmployerNo: '000111', socsoEmployerCode: 'S-22', lhdnEmployerNo: 'E-33', hrdfStatus: 'mandatory' });
    // A company-scoped HR administrator of Alpha only: a real role_assignment AND the grant on the session.
    const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: null }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId: b.companyId, role: 'hr_admin' });
    scoped = { ...admin, userId: u.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    state.session = admin;
  });

  it('refuses anyone who cannot open the company Edit pages, before reading anything', async () => {
    state.session = { ...admin, roles: ['manager'], grants: [{ role: 'manager', companyId: null }] };
    const read = await observeStatements(() => preview(['general.city']));
    expect(read.result.status).toBe(403);
    expect(read.statements).toHaveLength(0);
    const write = await observeStatements(() => post({ fields: ['general.city'] }));
    expect(write.result.status).toBe(403);
    expect(write.statements).toHaveLength(0);
    expect(await exportEvents(b.tenantId)).toHaveLength(0);
  });

  it('refuses a download requested from another site or by a script, and writes nothing', async () => {
    expect((await post({ fields: ['general.city'] }, { origin: '' })).status).toBe(403);
    expect((await post({ fields: ['general.city'] }, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await post({ fields: ['general.city'] }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ fields: ['general.city'] }, { authorization: 'Bearer x' })).status).toBe(403);
    expect((await post({ fields: ['general.city'] }, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post({ fields: 'general.city' })).status).toBe(400);
    expect(await exportEvents(b.tenantId)).toHaveLength(0);
  });

  it('refuses a field outside the closed catalogue, and Default payroll cycle while Payroll is off', async () => {
    const unknown = await preview(['general.city', 'general.passwordHash']);
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: 'admin.organization.report.refused.unknown' });
    expect((await preview(['general.defaultPayrollCycle'])).status).toBe(200);
    await setModule(b.tenantId, 'payroll', 'disabled');
    state.session = await entitledCtx(b);
    const off = await preview(['general.defaultPayrollCycle']);
    expect(off.status).toBe(400);
    expect(await off.json()).toEqual({ error: 'admin.organization.report.refused.payrollOff' });
    expect((await post({ fields: ['general.defaultPayrollCycle'] })).status).toBe(400);
    expect(await exportEvents(b.tenantId)).toHaveLength(0);
  });

  it('holds only the companies the administrator may manage', async () => {
    const group = (await (await preview(['bank.debitAccountNo'])).json()) as Preview;
    expect(group.companyCount).toBe(3);
    expect(group.rows.map((r) => r[0])).toEqual(['ALP', 'ALP', 'BET', 'GAM']);

    state.session = scoped;
    const response = await preview(['bank.debitAccountNo', 'statutory.accountNo']);
    const body = await response.text();
    const one = JSON.parse(body) as Preview;
    expect(one.companyCount).toBe(1);
    expect(one.rows.map((r) => r[0])).toEqual(['ALP', 'ALP']);
    expect(body).not.toContain('000777000777');
    expect(body).not.toContain('Beta Fictional');
    const file = await sheetRows(await post({ fields: ['bank.debitAccountNo'] }));
    expect(file.slice(1).map((r) => r[0])).toEqual(['ALP', 'ALP']);
    expect(JSON.stringify(file)).not.toContain('000777000777');
  });

  it('lists exactly the rows the Organization screen lists, in its order, under the same filters', async () => {
    for (const sp of [{}, { q: 'fictional sdn' }, { status: 'active' }, { status: 'archived' }, { statutory: 'missing' }, { statutory: 'complete' }, { sort: 'code' }, { sort: 'status', q: 'a' }] as Record<string, string>[]) {
      const tree = await OrganizationPage({ searchParams: Promise.resolve(sp) });
      const screenRows = (elements(tree, CompanyRows)[0].props.rows as { name: string }[]).map((r) => r.name);
      const total = elements(tree, SectionHeader).find((h) => h.props.title === 'admin.organization.companies')!.props.count;
      const report = (await (await preview(['general.registrationNo'], sp)).json()) as Preview;
      expect(report.rows.map((r) => r[1]), JSON.stringify(sp)).toEqual(screenRows);
      expect(report.companyCount, JSON.stringify(sp)).toBe(total);
    }
  });

  it('reads each company\'s bank accounts and statutory rows into one row per account', async () => {
    const report = (await (await preview(['bank.debitAccountNo', 'bank.isPrimary', 'statutory.status', 'statutory.filingNumber', 'statutory.accountNo', 'statutory.paidFrom', 'statutory.hrdfRate'], { q: 'alpha' })).json()) as Preview;
    const col = (h: string) => report.headers.indexOf(h);
    const epf = (field: string) => col(`admin.organization.report.statutoryColumn{"body":"admin.organization.authority_epf","field":"admin.organization.${field}"}`);
    expect(report.rows).toHaveLength(2);
    expect(report.rows.map((r) => r[col('admin.organization.bankDebitAccount')])).toEqual(['0012345678901234', '8001234567']);
    for (const row of report.rows) {
      expect(row[epf('report.fields.bodyStatus')]).toBe('admin.organization.authorityConfigured');
      expect(row[epf('report.fields.filingNumber')]).toBe('000111');
      expect(row[epf('authorityAccountNo')]).toBe('0023456789');
      expect(row[epf('authorityBankAccount')]).toBe('Payroll — Maybank · 0012345678901234');
    }
    expect(report.rows[0][col('admin.organization.report.statutoryColumn{"body":"admin.organization.authority_hrdf","field":"admin.organization.hrdfStatusLabel"}')]).toBe('admin.organization.hrdfMandatory');
  });

  it('downloads every matching row as .xls and records who, which fields and how many, never the values', async () => {
    expect((await preview(['bank.debitAccountNo'])).status).toBe(200);
    expect(await exportEvents(b.tenantId)).toHaveLength(0);
    const response = await post({ fields: ['bank.debitAccountNo', 'general.registrationNo', 'general.registrationNo'], q: 'Fictional', sort: 'bogus' });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/vnd.ms-excel');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const name = `organization-report-${todayInKualaLumpur()}.xls`;
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${name}"; filename*=UTF-8''${name}`);
    const rows = await sheetRows(response);
    expect(rows[0]).toEqual(['admin.organization.companyCode', 'admin.organization.legalName', 'admin.organization.regNo', 'admin.organization.bankDebitAccount']);
    expect(rows.slice(1)).toEqual([
      ['ALP', 'Alpha Fictional Holdings Sdn Bhd', '001234-X', '0012345678901234'],
      ['ALP', 'Alpha Fictional Holdings Sdn Bhd', '001234-X', '8001234567'],
      ['BET', 'Beta Fictional Sdn Bhd', '0099-H', '000777000777'],
      ['GAM', 'Gamma Fictional Sdn Bhd', null, null],
    ]);
    const events = await exportEvents(b.tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ aggregateType: 'organization-report', aggregateId: b.tenantId, actorType: 'user', actorId: b.adminUserId });
    expect(events[0].payload).toEqual({
      version: 1,
      fields: ['general.companyCode', 'general.legalName', 'general.registrationNo', 'bank.debitAccountNo'],
      companyCount: 3, rowCount: 4, columnCount: 4,
      filters: { search: true, status: null, statutory: null, sort: 'name' },
    });
    const recorded = JSON.stringify(events[0].payload);
    for (const value of ['0012345678901234', '000777000777', '001234-X', 'Alpha', 'Fictional']) expect(recorded).not.toContain(value);
  });

  it('refuses a file that would not fit one Excel 97-2003 sheet, and says so in the preview first', async () => {
    state.cap = 3;
    const report = (await (await preview(['bank.debitAccountNo'])).json()) as Preview;
    expect(report).toMatchObject({ rowCount: 4, rowLimit: 3, tooMany: true });
    expect(report.rows).toHaveLength(4);
    const refused = await post({ fields: ['bank.debitAccountNo'] });
    expect(refused.status).toBe(413);
    expect(await refused.json()).toEqual({ error: 'admin.organization.report.tooMany{"count":4,"limit":3}' });
    // Without a Bank Account column the same companies are 3 rows, which fit.
    expect((await post({ fields: ['general.city'] })).status).toBe(200);
    expect(await exportEvents(b.tenantId)).toHaveLength(1);
  });

  it('says clearly when no company matches, and writes nothing', async () => {
    const report = (await (await preview(['general.city'], { q: 'no-such-company-zz' })).json()) as Preview;
    expect(report).toMatchObject({ companyCount: 0, rowCount: 0, rows: [] });
    const refused = await post({ fields: ['general.city'], q: 'no-such-company-zz' });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({ error: 'admin.organization.report.empty' });
    expect(await exportEvents(b.tenantId)).toHaveLength(0);
  });
});

/**
 * Read cost (docs/SCALE-AND-RELEASE-RULES.md rule 2, ADR 0181): one set-based statement per concern, so the preview
 * and the download cost the same for one company as for the 71-company fixture. Budgets only go down.
 */
const BUDGETS = {
  // Measured on the standard GitHub runner (run 49797896029, candidate 3fdd3c75f9), identical for the group-wide
  // administrator over 71 companies and the single-company administrator; see the ORG_REPORT_BUDGET lines this
  // file prints. The download is the preview's reads plus the one audit write.
  preview: { transactions: 9, statements: 19 },
  download: { transactions: 10, statements: 21 },
};
describe('Organisation report read cost', () => {
  let b: Base, fixture: ScaleFixture;
  const ALL = [
    'general.registrationNo', 'general.statutoryStatus', 'general.displayGroup', 'general.parentCompany', 'general.companyStatus',
    'general.city', 'general.state', 'general.defaultPayrollCycle', 'bank.bank', 'bank.debitAccountNo', 'bank.fileSettings',
    'statutory.status', 'statutory.filingNumber', 'statutory.hrdfRate', 'statutory.accountNo', 'statutory.paidFrom',
  ];
  beforeAll(async () => {
    state.cap = 65_535;
    await resetDb(); b = await seedBase();
    await setModule(b.tenantId, 'payroll', 'active');
    fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
    // A bank account on every operating company and two on every tenth; an EPF payment row on every company.
    const operating = fixture.operatingCompanyIds;
    const profiles = await owner.db.insert(schema.companyBankProfile).values(operating.flatMap((companyId, i) => [
      { tenantId: b.tenantId, companyId, bank: 'maybank', corporateId: `M${i}`, debitAccountNo: `00${100000 + i}`, isPrimary: true },
      ...(i % 10 === 0 ? [{ tenantId: b.tenantId, companyId, bank: 'cimb', corporateId: `C${i}`, debitAccountNo: `80${100000 + i}`, isPrimary: false }] : []),
    ])).returning({ id: schema.companyBankProfile.id, companyId: schema.companyBankProfile.companyId });
    await owner.db.insert(schema.companyStatutoryAuthority).values(fixture.companyIds.map((companyId) => ({
      tenantId: b.tenantId, companyId, authority: 'epf', accountNo: `EPF-${companyId.slice(0, 6)}`, bankProfileId: profiles.find((p) => p.companyId === companyId)?.id ?? null,
    })));
  }, 300_000);

  const measure = async (label: string, persona: 'group' | 'single', work: () => Promise<Response>) => {
    state.session = { ...fixture.personas[persona] };
    const observed = await observeStatements(work);
    expect(observed.result.status, `${label} ${persona}`).toBe(200);
    const row = { label, persona, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
    console.log('ORG_REPORT_BUDGET ' + JSON.stringify(row));
    return { ...row, result: observed.result };
  };

  it('previews and downloads in a fixed number of statements, whatever the number of companies', async () => {
    // Warm both personas once, so a per-process cache filled by the first request is not counted against either.
    for (const persona of ['group', 'single'] as const) {
      state.session = { ...fixture.personas[persona] };
      expect((await preview(ALL)).status).toBe(200);
    }
    const wide = await measure('preview', 'group', () => preview(ALL));
    const narrow = await measure('preview', 'single', () => preview(ALL));
    const widePreview = (await wide.result.json()) as Preview;
    expect(widePreview.companyCount).toBe(fixture.companyIds.length);
    expect(widePreview.rowCount).toBe(fixture.companyIds.length + Math.ceil(fixture.operatingCompanyIds.length / 10));
    expect(((await narrow.result.json()) as Preview).companyCount).toBe(1);
    expect(wide.statements).toBe(narrow.statements);
    expect(wide.transactions).toBe(narrow.transactions);
    expect(wide.statements).toBeLessThanOrEqual(BUDGETS.preview.statements);
    expect(wide.transactions).toBeLessThanOrEqual(BUDGETS.preview.transactions);

    const file = await measure('download', 'group', () => post({ fields: ALL }));
    const one = await measure('download', 'single', () => post({ fields: ALL }));
    expect(file.statements).toBe(one.statements);
    expect(file.statements).toBeLessThanOrEqual(BUDGETS.download.statements);
    expect(file.transactions).toBeLessThanOrEqual(BUDGETS.download.transactions);
    // A narrower selection never reads more.
    const plain = await measure('preview-general', 'group', () => preview(['general.city']));
    expect(plain.statements).toBeLessThan(wide.statements);
  }, 120_000);
});
