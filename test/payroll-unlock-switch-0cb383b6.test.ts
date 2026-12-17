/**
 * 0cb383b6 (plan rev 1, Change 2) — group administrators switch Unlock on or off (ADR-0162, 17 December 2026 amendment).
 *
 *   A. Catalogue and seed. `payroll.unlock_enabled` is tenant-scoped, default false, never on at install. Seeding the new
 *      catalogue over the old platform scope rewrites no tenant row and writes none: a platform-written true stays true
 *      (and becomes editable by the tenant's group admins), a tenant with no row still reads false. Rolling the scope
 *      back over a customer-written value is refused by the seeder's promotion guard.
 *   B. The control (setPayrollCorrectionControls, behind savePayrollCorrections). A group admin's on/off persists as a
 *      customer value with one actor-attributed event per change; a save that changes nothing writes nothing; another
 *      tenant is untouched.
 *   C. Refusals. A company-scoped admin, an employee and a revoked group admin are refused whether or not the posted
 *      values differ, with no row or event; the database policy refuses a company-only write that skips the service.
 *   D. Off and on. Off, the service refuses a direct call. On, an HR Admin who did not create, process or close the run
 *      unlocks it and the status history names them; only change-log employees are marked; payslips are untouched.
 *      Someone without Payroll Process authority is refused.
 *   E. The Payroll Process list (rendered against the database) offers Unlock only while the switch is on, and a
 *      company-level payroll.unlock deny hides it for that company only.
 * All names and figures are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../db/client';

/** The session the mocked page entry points hand back (E). */
const { scope } = vi.hoisted(() => ({ scope: { s: null as unknown as SessionContext, scopeIds: [] as string[] } }));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<typeof import('next/navigation')>()),
  notFound: () => { throw new Error('notFound() — a route gate closed; the fixture is wrong'); },
  redirect: (u: string) => { throw new Error(`redirect(${u})`); },
}));
vi.mock('next/headers', async (orig) => ({
  ...(await orig<typeof import('next/headers')>()),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/cache', async (orig) => ({
  ...(await orig<typeof import('next/cache')>()),
  revalidatePath: () => undefined,
  revalidateTag: () => undefined,
}));
// Identity translations: E is about which links render; test/i18n-coverage.test.ts owns the copy.
vi.mock('next-intl/server', async (orig) => ({
  ...(await orig<typeof import('next-intl/server')>()),
  getTranslations: async () => Object.assign((k: string) => k, { rich: (k: string) => k, markup: (k: string) => k, raw: (k: string) => k, has: () => true }),
  getLocale: async () => 'en',
}));
vi.mock('@/lib/scope', async (orig) => ({
  ...(await orig<typeof import('../lib/scope')>()),
  scopedAdmin: async () => ({ s: scope.s, scopeIds: scope.scopeIds }),
}));
vi.mock('@/lib/authz', async (orig) => ({
  ...(await orig<typeof import('../lib/authz')>()),
  requireAdmin: async () => scope.s,
  requirePayrollAccess: async () => scope.s,
  requireModule: async () => scope.s,
}));
vi.mock('@/lib/session', async (orig) => ({
  ...(await orig<typeof import('../lib/session')>()),
  getSession: async () => scope.s,
}));

import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { getSetting, resolveEntitlementsTx } from '../core/entitlements';
import { setPayrollCorrectionControls } from '../core/tenant-settings';
import { seedCatalogs } from '../scripts/seed-catalogs';
import { MODULE_CATALOG, SELLABLE_MODULE_CODES, SETTING_CATALOG, settingsOnInstallFor } from '../packs/catalog';
import {
  closeBatch,
  createBatch,
  generatePayslips,
  markBatchNeedsRecalc,
  setPayrollPermissionGrant,
  unlockClosedBatch,
  unlockClosedBatchPreview,
} from '../packs/payroll/service';
import { payrollDashboardBatchMetadata } from '../core/payroll-view';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import PayrollListPage from '../app/payroll/page';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const KEY = 'payroll.unlock_enabled';
const RESET = 'payroll.reset_enabled';
const PERIOD = '2026-03';
let base: Base;
let icSeq = 0;

const group = (b: Base = base): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] });
async function resolved(ctx: SessionContext): Promise<SessionContext> {
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, ctx.tenantId));
  return { ...ctx, entitlements };
}
const settingRows = (tenantId = base.tenantId) =>
  owner.db.select().from(schema.tenantSetting).where(eq(schema.tenantSetting.tenantId, tenantId));
const allSettingRows = () =>
  owner.db.select().from(schema.tenantSetting).orderBy(schema.tenantSetting.tenantId, schema.tenantSetting.key);
const settingEvents = (tenantId = base.tenantId) =>
  owner.db.select().from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.tenantId, tenantId), eq(schema.domainEvent.eventType, 'tenant-setting.changed')))
    .orderBy(schema.domainEvent.sequence);
const batchRow = async (id: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, id)))[0];
const slips = (batchId: string) =>
  owner.db.select({ id: schema.payslip.id, employmentId: schema.payslip.employmentId, net: schema.payslip.netPay })
    .from(schema.payslip).where(eq(schema.payslip.batchId, batchId)).orderBy(schema.payslip.id);

/** A second HR Admin login (group-wide), who did not create, process or close any run. */
async function secondHrAdmin(): Promise<SessionContext> {
  const [person] = await owner.db.insert(schema.person)
    .values({ tenantId: base.tenantId, fullName: 'Fictional Second HR Admin', primaryEmail: `${randomUUID()}@unlock-switch.test` }).returning();
  const [user] = await owner.db.insert(schema.appUser)
    .values({ tenantId: base.tenantId, personId: person.id, workosUserId: randomUUID() }).returning();
  await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: user.id, companyId: null, role: 'hr_admin' });
  return resolved({ ...group(), userId: user.id, personId: person.id });
}

async function hire(name: string, basic: number) {
  const a = adminCtx(base);
  const e = await hireEmployee(a, {
    person: { fullName: name, primaryEmail: `${name.toLowerCase().replace(/\s+/g, '')}@unlock-switch.test` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn: '2026-01-01',
  });
  await setCompensation(a, { employmentId: e.employmentId, basicSalary: basic, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `9306060${String(10000 + icSeq++).slice(-5)}` });
  return e.employmentId;
}
/** Created, processed and closed by the fixture's first admin (base.adminUserId). */
async function closedRun(): Promise<string> {
  const a = adminCtx(base);
  const { batchId } = await createBatch(a, { companyId: base.companyId, payPeriod: PERIOD });
  await generatePayslips(a, { batchId });
  await closeBatch(a, { batchId });
  expect((await batchRow(batchId)).status).toBe('closed');
  return batchId;
}

type Elementish = { props?: Record<string, unknown> };
function collectHrefs(node: unknown, acc: string[] = []): string[] {
  if (node == null || typeof node !== 'object') return acc;
  if (Array.isArray(node)) { for (const n of node) collectHrefs(n, acc); return acc; }
  const props = (node as Elementish).props;
  if (props) {
    if (typeof props.href === 'string') acc.push(props.href);
    for (const v of Object.values(props)) collectHrefs(v, acc);
  }
  return acc;
}
async function listUnlockLinks(s: SessionContext, scopeIds: string[], batchId: string): Promise<string[]> {
  scope.s = s;
  scope.scopeIds = scopeIds;
  // The run's own year and month, named explicitly: an absent ?m opens on the latest period instead.
  const tree = await PayrollListPage({ searchParams: Promise.resolve({ year: PERIOD.slice(0, 4), m: String(Number(PERIOD.slice(5))) }) });
  const hrefs = collectHrefs(tree);
  // The fixture's run must be on the rendered page at all, or an absent Unlock link would prove nothing.
  expect(hrefs.some((h) => h.startsWith(`/payroll/${batchId}?from=`)), 'the closed run is listed with its View link').toBe(true);
  return hrefs.filter((h) => h.startsWith(`/payroll/${batchId}/unlock`));
}

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
});
afterAll(closeAll);

describe('0cb383b6 · A — catalogue and seed', () => {
  it('is tenant-scoped, off by default and never switched on at install', async () => {
    expect(SETTING_CATALOG.find((s) => s.key === KEY)).toMatchObject({ scope: 'tenant', defaultValue: false, defaultOnInstall: false, customerVisible: true });
    for (const codes of [SELLABLE_MODULE_CODES, ['payroll']]) {
      expect(settingsOnInstallFor(codes).map((s) => s.key)).not.toContain(KEY);
    }
    expect((await settingRows()).find((r) => r.key === KEY), 'a new tenant has no unlock row').toBeUndefined();
    expect(getSetting(await resolved(group()), KEY)).toBe(false);
  });

  it('seeding over the old platform scope keeps every tenant row as it was and writes none', async () => {
    const other = await seedBase();
    await owner.db.update(schema.settingDefinition).set({ scope: 'platform' }).where(eq(schema.settingDefinition.key, KEY));
    // The staging shape: our team switched it on for this tenant (a platform-written row); the other tenant has none.
    await owner.db.insert(schema.tenantSetting).values({ tenantId: base.tenantId, key: KEY, value: true, source: 'platform', updatedBy: null });
    const before = await allSettingRows();
    try {
      await seedCatalogs(owner.db);
      const [definition] = await owner.db.select().from(schema.settingDefinition).where(eq(schema.settingDefinition.key, KEY));
      expect(definition).toMatchObject({ scope: 'tenant', defaultValue: false, defaultOnInstall: false });
    } finally {
      await owner.db.update(schema.settingDefinition).set({ scope: 'tenant' }).where(eq(schema.settingDefinition.key, KEY));
    }
    expect(await allSettingRows(), 'the seeder rewrote or added a tenant_setting row').toEqual(before);
    expect(getSetting(await resolved(group()), KEY), 'the platform-written true still counts').toBe(true);
    expect((await settingRows(other.tenantId)).find((r) => r.key === KEY), 'no row was created').toBeUndefined();
    expect(getSetting(await resolved(group(other)), KEY), 'a tenant with no row reads false after seeding').toBe(false);
    // …and the tenant's own group admin can now switch it off, which makes it a customer value.
    expect(await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: false })).toEqual({ changed: [KEY] });
    expect((await settingRows()).find((r) => r.key === KEY)).toMatchObject({ value: false, source: 'customer', updatedBy: base.adminUserId });
    expect(getSetting(await resolved(group()), KEY)).toBe(false);
  });

  it('rolling the scope back over a customer decision is refused by the promotion guard', async () => {
    await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: true });
    const rolledBack = SETTING_CATALOG.map((s) => (s.key === KEY ? { ...s, scope: 'platform' as const } : s));
    await expect(seedCatalogs(owner.db, { modules: MODULE_CATALOG, settings: rolledBack })).rejects.toThrow(/Refusing to promote payroll\.unlock_enabled/);
    const [definition] = await owner.db.select().from(schema.settingDefinition).where(eq(schema.settingDefinition.key, KEY));
    expect(definition.scope).toBe('tenant');
    expect(getSetting(await resolved(group()), KEY)).toBe(true);
  });
});

describe('0cb383b6 · B — the group-admin control', () => {
  it('persists on and off with one actor-attributed event per change; an unchanged save writes nothing', async () => {
    expect(await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: true })).toEqual({ changed: [KEY] });
    expect(getSetting(await resolved(group()), KEY)).toBe(true);
    expect(getSetting(await resolved(group()), RESET)).toBe(false);
    expect((await settingRows()).find((r) => r.key === KEY)).toMatchObject({ value: true, source: 'customer', updatedBy: base.adminUserId });
    expect((await settingRows()).find((r) => r.key === RESET), 'the unchanged reset switch got no row').toBeUndefined();

    expect(await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: false })).toEqual({ changed: [KEY] });
    expect(getSetting(await resolved(group()), KEY)).toBe(false);
    expect(await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: false })).toEqual({ changed: [] });
    expect(await setPayrollCorrectionControls(group(), { resetEnabled: true, unlockEnabled: false })).toEqual({ changed: [RESET] });

    expect((await settingEvents()).map((e) => ({ actorType: e.actorType, actorId: e.actorId, payload: e.payload }))).toEqual([
      { actorType: 'user', actorId: base.adminUserId, payload: { key: KEY, value: true } },
      { actorType: 'user', actorId: base.adminUserId, payload: { key: KEY, value: false } },
      { actorType: 'user', actorId: base.adminUserId, payload: { key: RESET, value: true } },
    ]);
  });

  it('changes only its own tenant', async () => {
    const other = await seedBase();
    await setPayrollCorrectionControls(group(), { resetEnabled: true, unlockEnabled: true });
    expect(getSetting(await resolved(group()), KEY)).toBe(true);
    expect(getSetting(await resolved(group(other)), KEY)).toBe(false);
    expect(getSetting(await resolved(group(other)), RESET)).toBe(false);
    expect((await settingRows(other.tenantId)).filter((r) => r.key === KEY || r.key === RESET)).toEqual([]);
    expect(await settingEvents(other.tenantId)).toEqual([]);
  });
});

describe('0cb383b6 · C — only group admins', () => {
  it.each([
    ['company admin', 'company', true],
    ['company admin, unchanged values', 'company', false],
    ['employee', 'employee', true],
    ['employee, unchanged values', 'employee', false],
    ['revoked group admin', 'revoked', true],
    ['revoked group admin, unchanged values', 'revoked', false],
  ] as const)('refuses a %s without a setting or audit change', async (_label, mode, change) => {
    const ctx = group();
    if (mode === 'company') ctx.grants = [{ role: 'hr_admin', companyId: base.companyId }];
    if (mode === 'employee') { ctx.roles = ['employee']; ctx.grants = [{ role: 'employee', companyId: null }]; }
    if (mode === 'revoked') await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, base.adminUserId));
    const before = await settingRows();
    await expect(setPayrollCorrectionControls(ctx, { resetEnabled: false, unlockEnabled: change })).rejects.toMatchObject({ reason: 'not_group_admin' });
    expect(await settingRows()).toEqual(before);
    expect(await settingEvents()).toEqual([]);
  });

  it('the database policy refuses a company-only write that skips the service', async () => {
    const ctx = { ...group(), grants: [{ role: 'hr_admin' as const, companyId: base.companyId }] };
    await expect(withTenant(ctx, (tx) => tx.execute(sql`INSERT INTO tenant_setting(tenant_id,key,value,source) VALUES(${base.tenantId},${KEY},'true'::jsonb,'customer')`))).rejects.toThrow();
    expect((await settingRows()).find((r) => r.key === KEY)).toBeUndefined();
  });
});

describe('0cb383b6 · D — off and on, whoever made the run', () => {
  it('off refuses a direct call; on, another HR Admin unlocks it, named in the history, marking only changed employees', async () => {
    const [ana, ben] = [await hire('Fictional Ana Switch', 4100), await hire('Fictional Ben Switch', 4200)];
    const batchId = await closedRun();
    const second = await secondHrAdmin();
    expect(second.userId).not.toBe(base.adminUserId);

    // Off (no row): the service refuses a direct call, and nothing moves.
    await expect(unlockClosedBatch(second, { batchId, reason: 'Fictional reopen while off' })).rejects.toMatchObject({ name: 'SettingNotEnabledError', settingKey: KEY });
    expect((await batchRow(batchId)).status).toBe('closed');

    // Ana changes while the run is closed: the closed-run change log records her, nobody else.
    const a = adminCtx(base);
    await withTenant(a, (tx) => markBatchNeedsRecalc(tx, a, { batchId, employmentIds: [ana] }));
    await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: true });
    const on = await resolved({ ...second, entitlements: undefined });
    const before = await slips(batchId);
    expect(await unlockClosedBatchPreview(on, batchId)).toMatchObject({ status: 'closed', permitted: true, adoptedByImport: false, reprocessRequired: 1 });
    expect(await unlockClosedBatch(on, { batchId, reason: 'Fictional correction by a second HR Admin' })).toMatchObject({ reprocessRequired: 1 });

    const run = await batchRow(batchId);
    expect(run.status).toBe('processed');
    expect(run.recalcEmploymentIds as string[]).toEqual([ana]);
    expect((run.recalcEmploymentIds as string[]).includes(ben)).toBe(false);
    expect(await slips(batchId), 'nobody recalculated').toEqual(before);
    const history = await owner.db.select().from(schema.payrollStatusHistory)
      .where(and(eq(schema.payrollStatusHistory.batchId, batchId), eq(schema.payrollStatusHistory.action, 'unlock')));
    expect(history.map((h) => ({ from: h.fromStatus, to: h.toStatus, actorType: h.actorType, actorId: h.actorId, reason: h.reason }))).toEqual([
      { from: 'closed', to: 'processed', actorType: 'user', actorId: second.userId, reason: 'Fictional correction by a second HR Admin' },
    ]);
    const [unlocked] = await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, batchId), eq(schema.domainEvent.eventType, 'payroll-batch.unlocked')));
    expect(unlocked.actorId).toBe(second.userId);
  });

  it('refuses a login without Payroll Process authority while the switch is on', async () => {
    await hire('Fictional Cai Switch', 4300);
    const batchId = await closedRun();
    await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: true });
    // A real employee login (its own app user and role assignment), so the refusal is the permission, not a stale claim.
    const userId = await createAppUser(base.tenantId, null, 'employee');
    const employee = await resolved({ tenantId: base.tenantId, userId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] });
    await expect(unlockClosedBatch(employee, { batchId, reason: 'Fictional reopen by an employee' })).rejects.toThrow();
    expect((await batchRow(batchId)).status).toBe('closed');
    const unlocks = await owner.db.select().from(schema.payrollStatusHistory)
      .where(and(eq(schema.payrollStatusHistory.batchId, batchId), eq(schema.payrollStatusHistory.action, 'unlock')));
    expect(unlocks).toEqual([]);
  });
});

describe('0cb383b6 · E — the Payroll Process list', () => {
  it('offers Unlock only while the switch is on; a company deny hides it for that company only', async () => {
    await hire('Fictional Dev Switch', 4400);
    const batchId = await closedRun();
    const [otherCompany] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional Second Company Sdn Bhd' }).returning({ id: schema.company.id });
    const companies = [base.companyId, otherCompany.id];
    const second = await secondHrAdmin();

    expect(await listUnlockLinks(second, companies, batchId), 'off: no Unlock link').toEqual([]);

    await setPayrollCorrectionControls(group(), { resetEnabled: false, unlockEnabled: true });
    const on = await resolved({ ...second, entitlements: undefined });
    const links = await listUnlockLinks(on, companies, batchId);
    expect(links).toHaveLength(1);
    expect(links[0].startsWith(`/payroll/${batchId}/unlock?from=`)).toBe(true);

    // Narrowed for the run's company only: that company loses Unlock, the other company keeps it.
    await setPayrollPermissionGrant(group(), { companyId: base.companyId, permissionKey: 'payroll.unlock', role: 'hr_admin', allowed: false });
    const meta = await payrollDashboardBatchMetadata(on, [batchId], [], { unlockCompanyIds: companies });
    expect([...meta.unlockCompanies]).toEqual([otherCompany.id]);
    expect(await listUnlockLinks(on, companies, batchId), 'denied company: no Unlock link').toEqual([]);
    expect((await unlockClosedBatchPreview(on, batchId))?.permitted).toBe(false);
    await expect(unlockClosedBatch(on, { batchId, reason: 'Fictional reopen against a deny' })).rejects.toThrow();
    expect((await batchRow(batchId)).status).toBe('closed');

    // Reading changed no switch: still the one unlock row the group admin wrote.
    expect((await settingRows()).filter((r) => r.key === KEY || r.key === RESET).map((r) => [r.key, r.value, r.source])).toEqual([[KEY, true, 'customer']]);
  });
});
