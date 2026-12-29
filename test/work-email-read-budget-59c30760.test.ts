/**
 * Board 59c30760: the Auto Email Address Generator at group scale: the read budgets of its settings page, the page's four server
 * actions, Generate Email and Create New Employee with the generator on (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md), on the
 * fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) with 740 templates.
 *
 * Checked for the group administrator, an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - transactions and statements of the page and of each action stay within BUDGETS and do not grow with the companies;
 *  - what is rendered is right, and a template somebody may not change is shown without a form;
 *  - refusals come back as sentences and values, however the post was forged, and never as an error page.
 * One `WORK_EMAIL_BUDGET {json}` line is printed per measurement. BUDGETS are the measured statements and one more; they only go
 * down. All names are invented.
 */
import { isValidElement } from 'react';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/settings/work-email' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? `${namespace}.` : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
  notFound: vi.fn(() => { throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import WorkEmailSettingsPage from '../app/admin/settings/work-email/page';
import { WorkEmailSwitch } from '../app/admin/settings/work-email/generator-switch';
import { WorkEmailTemplateForm } from '../app/admin/settings/work-email/template-form';
import { WorkEmailTemplateRowActions } from '../app/admin/settings/work-email/template-row-actions';
import {
  deleteWorkEmailTemplateAction, saveWorkEmailTemplateAction, setWorkEmailGeneratorAction, setWorkEmailTemplateActiveAction,
} from '../app/admin/settings/work-email/actions';
import { createDraftAction, saveDraftAction, suggestWorkEmailAction } from '../app/admin/personnel/new/actions';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

type Key = 'page' | 'openPage' | 'enable' | 'create' | 'edit' | 'active' | 'delete' | 'suggest' | 'createDraft';
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  // The gate's transaction and the page's own.
  page: { transactions: 2, statements: 7 },
  openPage: { transactions: 2, statements: 8 },
  enable: { transactions: 1, statements: 5 },
  // Seven of the statements of every write below are one question: which companies the caller may maintain (workforceCompanies,
  // which confirms the caller and joins the Access lock again). It is asked once for a save.
  create: { transactions: 1, statements: 13 },
  edit: { transactions: 1, statements: 15 },
  active: { transactions: 1, statements: 16 },
  delete: { transactions: 1, statements: 15 },
  suggest: { transactions: 1, statements: 5 },
  // Two more than the same create without the generator: the lock for the address and the question whether it is taken.
  createDraft: { transactions: 2, statements: 13 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: readonly Persona[] = ['group', 'multi', 'single'];
const PER_COMPANY = 10;

let b: Base, fixture: ScaleFixture, mine: string, all: string, elsewhere: string;
const measured: Record<string, unknown> = {};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const row = (over: Partial<typeof schema.workEmailTemplate.$inferInsert>) => ({ id: randomUUID(), tenantId: b.tenantId, name: 'Fictional template', allCompanies: false, usernameRule: 'initials' as const, whenTaken: 'number' as const, domain: 'example.com', active: false, ...over });
  const templates: ReturnType<typeof row>[] = [], links: (typeof schema.workEmailTemplateCompany.$inferInsert)[] = [];
  const firstOf = new Map<string, string>();
  for (const [c, companyId] of fixture.companyIds.entries()) for (let i = 0; i < PER_COMPANY; i++) {
    const template = row({ name: `Fictional template ${String(c).padStart(2, '0')}-${i}`, active: i === 0 });
    if (i === 0) firstOf.set(companyId, template.id);
    templates.push(template);
    links.push({ templateId: template.id, tenantId: b.tenantId, companyId, active: i === 0 });
  }
  const forAll = Array.from({ length: 30 }, (_, i) => row({ name: `Fictional group template ${String(i).padStart(2, '0')}`, allCompanies: true, active: i === 0 }));
  await owner.db.insert(schema.workEmailTemplate).values([...templates, ...forAll]);
  await owner.db.insert(schema.workEmailTemplateCompany).values(links);
  await owner.db.insert(schema.workEmailSetting).values({ tenantId: b.tenantId, enabled: true });
  mine = firstOf.get(fixture.singleCompanyId)!;
  elsewhere = firstOf.get(b.companyId)!;
  all = forAll[0].id;
  await owner.client.unsafe('analyze public.work_email_template, public.work_email_template_company, public.company, public.employment, public.person, public.domain_event');
}, 600_000);
afterAll(async () => { console.log('WORK_EMAIL_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

const as = (persona: Persona) => { state.session = { ...fixture.personas[persona] }; };
const counts: Record<string, number> = {};
/** The driver's own type lookup, once per new connection: not a read of the page. */
const isDriverTypeLookup = (text: string) => /^select b\.oid, b\.typarray/i.test(text.trim());
async function measure<T>(key: Key, persona: Persona, work: () => Promise<T>): Promise<T> {
  as(persona);
  const observed = await observeStatements(work);
  const sent = observed.statements.filter((s) => !isDriverTypeLookup(s.sql));
  const row = { key, persona, transactions: observed.transactions, statements: sent.length, ms: Math.round(observed.ms) };
  console.log('WORK_EMAIL_BUDGET ' + JSON.stringify(row));
  measured[`${key}|${persona}`] = row;
  expect(row.transactions, `${key} ${persona} transactions`).toBeGreaterThan(0);
  expect(row.transactions, `${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  counts[key] ??= row.statements;
  expect(row.statements, `${key} ${persona}: does not grow with the persona's companies`).toBe(counts[key]);
  return observed.result;
}
/** The page: its own elements, whose properties are exact, and every word of it drawn, which also runs whatever reads inside it. */
type Opened = { element: unknown; text: string };
const open = async (query: Record<string, string> = {}): Promise<Opened> => {
  const element: unknown = await WorkEmailSettingsPage({ searchParams: Promise.resolve(query) });
  return { element, text: JSON.stringify(await serverTreeSnapshot(element)) };
};
/** The properties of every use of one component on the page. */
function uses<P>(page: Opened, component: (props: P) => unknown): P[] {
  const out: P[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!isValidElement<Record<string, unknown>>(node)) return;
    if (node.type === component) { out.push(node.props as P); return; }
    Object.values(node.props).forEach(walk);
  };
  walk(page.element);
  return out;
}
const rows = (page: Opened) => uses(page, WorkEmailTemplateRowActions);
const form = (page: Opened) => { const found = uses(page, WorkEmailTemplateForm); expect(found).toHaveLength(1); return found[0]; };
const post = (over: Record<string, unknown> = {}) => ({ id: null, version: 0, name: 'Fictional posted', allCompanies: false, companyIds: [fixture.singleCompanyId], rule: 'initials', whenTaken: 'number', domain: 'example.com', active: false, ...over }) as Parameters<typeof saveWorkEmailTemplateAction>[0];
const stored = async (id: string) => (await owner.db.select().from(schema.workEmailTemplate).where(eq(schema.workEmailTemplate.id, id)))[0];
async function outcome(work: () => Promise<unknown>): Promise<string> {
  try { await work(); } catch (e) { return (e as Error).message; }
  return 'nothing was thrown';
}

describe('the settings page at group scale (71 companies, 740 templates)', () => {
  it('opens in a fixed number of reads, with the switch, one page of templates and no form', async () => {
    for (const persona of PERSONAS) {
      const page = await measure('page', persona, () => open({ size: '50' }));
      expect(rows(page)).toHaveLength(persona === 'single' ? PER_COMPANY + 30 : 50);
      expect(rows(page)[0].template).toMatchObject({ name: 'Fictional group template 00', active: true, editable: persona === 'group' });
      expect(uses(page, WorkEmailSwitch)).toMatchObject([{ on: true, canChange: persona === 'group' }]);
      expect(uses(page, WorkEmailTemplateForm)).toEqual([]);
    }
  }, 300_000);

  it('opens a template in the form, a new one and a copy', async () => {
    for (const persona of PERSONAS) {
      const page = await measure('openPage', persona, () => open({ edit: mine }));
      expect(form(page)).toMatchObject({ initial: { id: mine, active: true, companyIds: [fixture.singleCompanyId] }, groupAdmin: persona === 'group' });
      expect(form(page).companies).toHaveLength(persona === 'single' ? 1 : fixture.companyIds.length);
    }
    as('single');
    expect(form(await open({ new: '1' })).initial).toMatchObject({ id: null, allCompanies: false, companyIds: [fixture.singleCompanyId], active: true });
    expect(form(await open({ new: '1', from: mine })).initial).toMatchObject({ id: null, version: 0, active: false, companyIds: [fixture.singleCompanyId] });
    expect(form(await open({ new: '1', from: all })).initial, 'a copy of one for all companies is for their own').toMatchObject({ id: null, active: false, allCompanies: false, companyIds: [] });
    as('group');
    expect(form(await open({ new: '1' })).initial).toMatchObject({ id: null, allCompanies: true, companyIds: [] });
    expect(rows(await open({ edit: mine, q: 'group template 07' })).map((row) => row.template.name)).toEqual(['Fictional group template 07']);
  }, 300_000);

  it('one they may not change, one they may not see and one that is gone are told, without a form', async () => {
    as('single');
    for (const [id, text] of [[all, 'workEmailSettings.notYours'], [elsewhere, 'workEmailSettings.problem.not_found'], [randomUUID(), 'workEmailSettings.problem.not_found'], ['x', 'workEmailSettings.problem.not_found']]) {
      const page = await open({ edit: id });
      expect(uses(page, WorkEmailTemplateForm)).toEqual([]);
      expect(page.text).toContain(text);
    }
    expect((await open()).text).not.toContain('Fictional template 00-0');
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] } satisfies SessionContext;
    expect(await outcome(() => open())).toBe('NEXT_REDIRECT /');
  }, 120_000);
});

describe('the actions', () => {
  it('each stays within its budget and does what it says', async () => {
    expect(await measure('enable', 'group', () => setWorkEmailGeneratorAction(false))).toEqual({ ok: true });
    expect(await setWorkEmailGeneratorAction(true)).toEqual({ ok: true });
    for (const persona of PERSONAS) {
      const name = `Fictional saved ${persona}`;
      expect(await measure('create', persona, () => saveWorkEmailTemplateAction(post({ name })))).toEqual({ ok: true });
      const [made] = await owner.db.select().from(schema.workEmailTemplate).where(eq(schema.workEmailTemplate.name, name));
      expect(await measure('edit', persona, () => saveWorkEmailTemplateAction(post({ id: made.id, version: 1, name, domain: '@Mail.Example.com' })))).toEqual({ ok: true });
      expect(await stored(made.id)).toMatchObject({ domain: 'mail.example.com', version: 2 });
      expect(await saveWorkEmailTemplateAction(post({ id: made.id, version: 1, name }))).toMatchObject({ ok: false, problem: 'stale' });
      expect(await setWorkEmailTemplateActiveAction({ id: mine, active: false })).toEqual({ ok: true });
      expect(await measure('active', persona, () => setWorkEmailTemplateActiveAction({ id: made.id, active: true }))).toEqual({ ok: true });
      expect(await setWorkEmailTemplateActiveAction({ id: mine, active: true })).toEqual({ ok: false, problem: 'company_has_template', message: expect.stringContaining(name) });
      expect(await deleteWorkEmailTemplateAction({ id: made.id })).toEqual({ ok: false, problem: 'active', message: 'workEmailSettings.problem.active' });
      expect(await setWorkEmailTemplateActiveAction({ id: made.id, active: false })).toEqual({ ok: true });
      expect(await setWorkEmailTemplateActiveAction({ id: mine, active: true })).toEqual({ ok: true });
      expect(await measure('delete', persona, () => deleteWorkEmailTemplateAction({ id: made.id }))).toEqual({ ok: true });
      expect(await stored(made.id)).toBeUndefined();
    }
  }, 300_000);

  it('a forged post of a company administrator is refused as a sentence and changes nothing', async () => {
    as('single');
    const before = [await owner.db.$count(schema.workEmailTemplate), JSON.stringify([await stored(mine), await stored(all), await stored(elsewhere)])];
    expect(await setWorkEmailGeneratorAction(false)).toEqual({ ok: false, problem: 'group_admin_required', message: 'workEmailSettings.problem.group_admin_required' });
    for (const [over, problem] of [
      [{ companyIds: [b.companyId] }, 'other_company'], [{ companyIds: [fixture.singleCompanyId, b.companyId] }, 'other_company'], [{ companyIds: [randomUUID()] }, 'other_company'], [{ companyIds: ["x'); --"] }, 'other_company'],
      [{ allCompanies: true }, 'group_admin_required'], [{ companyIds: 'all' }, 'companies_required'], [{ companyIds: null }, 'companies_required'], [{ allCompanies: 'yes', companyIds: [] }, 'companies_required'],
      [{ rule: 'constructor' }, 'rule_invalid'], [{ whenTaken: null }, 'rule_invalid'], [{ domain: 'example.com\nexample.org' }, 'domain_invalid'], [{ name: null }, 'name_required'],
      [{ id: elsewhere, version: 1 }, 'not_found'], [{ id: all, version: 1 }, 'group_admin_required'], [{ id: mine, version: (await stored(mine)).version, companyIds: [b.companyId] }, 'other_company'], [{ id: 'x', version: 1 }, 'not_found'],
    ] as const) expect(await saveWorkEmailTemplateAction(post(over)), JSON.stringify(over)).toMatchObject({ ok: false, problem });
    for (const id of [elsewhere, randomUUID(), 'x']) {
      expect(await setWorkEmailTemplateActiveAction({ id, active: false })).toMatchObject({ ok: false, problem: 'not_found' });
      expect(await deleteWorkEmailTemplateAction({ id })).toMatchObject({ ok: false, problem: 'not_found' });
    }
    expect([await owner.db.$count(schema.workEmailTemplate), JSON.stringify([await stored(mine), await stored(all), await stored(elsewhere)])]).toEqual(before);
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] } satisfies SessionContext;
    for (const work of [() => setWorkEmailGeneratorAction(true), () => saveWorkEmailTemplateAction(post()), () => setWorkEmailTemplateActiveAction({ id: mine, active: false }), () => deleteWorkEmailTemplateAction({ id: mine }), () => suggestWorkEmailAction({ companyId: fixture.singleCompanyId, fullName: 'Law Yi Wei' })])
      expect(await outcome(work)).toBe('NEXT_REDIRECT /');
  }, 120_000);

  it('Generate Email and Create New Employee, in a fixed number of reads', async () => {
    const taken = new Set<string>();
    for (const [i, persona] of PERSONAS.entries()) {
      const fullName = 'Law Yi Wei';
      const found = await measure('suggest', persona, () => suggestWorkEmailAction({ companyId: fixture.singleCompanyId, fullName }));
      expect(found).toEqual({ ok: true, email: i ? `lyw${i}@example.com` : 'lyw@example.com', template: expect.stringMatching(/^Fictional template \d\d-0$/), taken: i ? 'lyw@example.com' : null });
      const primaryEmail = found.ok ? found.email : '';
      const made = await measure('createDraft', persona, () => createDraftAction({ companyId: fixture.singleCompanyId, fullName, primaryEmail, employeeIdMode: 'manual', employeeCode: `WEB000${i}`, workEmailGenerated: true }));
      expect(made).toMatchObject({ id: expect.any(String), employeeCode: `WEB000${i}` });
      taken.add(primaryEmail);
    }
    expect(taken.size).toBe(PERSONAS.length);
  }, 120_000);

  it('a taken address comes back as a value: the next free one when it was generated, nothing when it was typed', async () => {
    as('single');
    const typed = { companyId: fixture.singleCompanyId, fullName: 'Law Yi Wei', primaryEmail: 'lyw@example.com', employeeIdMode: 'manual', employeeCode: 'WEB0009' };
    const next = 'lyw3@example.com';
    expect(await createDraftAction({ ...typed, workEmailGenerated: true })).toEqual({ workEmail: { email: 'lyw@example.com', suggestion: next } });
    expect(await createDraftAction(typed)).toEqual({ workEmail: { email: 'lyw@example.com', suggestion: null } });
    const data = { profile: { fullName: typed.fullName, primaryEmail: typed.primaryEmail }, employment: { companyId: typed.companyId } };
    expect(await saveDraftAction(undefined, data, 1, true)).toEqual({ workEmail: { email: 'lyw@example.com', suggestion: next } });
    // Nothing else a browser adds is used: neither a template, nor somebody else's company, nor a second subject.
    const forged = { companyId: b.companyId, employmentId: undefined, templateId: mine, fullName: 'Law Yi Wei' } as unknown as Parameters<typeof suggestWorkEmailAction>[0];
    expect(await suggestWorkEmailAction(forged)).toEqual({ ok: false, reason: 'permission' });
    expect(await suggestWorkEmailAction({ companyId: fixture.singleCompanyId, fullName: 7 as unknown as string })).toEqual({ ok: false, reason: 'name_missing' });
    expect(await suggestWorkEmailAction(undefined as never)).toEqual({ ok: false, reason: 'permission' });
  }, 120_000);
});
