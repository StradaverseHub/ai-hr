/**
 * Board 85115f2d — Hiring Default Templates at group scale: the measured read budgets of Hiring Defaults, the Create, View
 * and Edit pages, the five server actions and Create New Employee with a template (ADR 0181; FUTURE-BUILD-CONTRACT "Database read cost";
 * docs/SCALE-AND-RELEASE-RULES.md), on the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts)
 * with 1,000 employments and 750 templates: ten in each company and forty for all companies.
 *
 * Checked for the group administrator, an administrator granted all 71 companies one by one, and a one-company administrator:
 *  - transactions and statements of each page and action stay within BUDGETS and do not grow with the persona's companies;
 *  - no page reads a statement per template or per company (the counts are constant, twenty templates on the page or one);
 *  - what is rendered is right, and nothing on the list page carries a value of a template;
 *  - with the switch Off the page reads nothing for templates, and the template pages send the reader back;
 *  - a refused template on Create New Employee comes back to the browser as a sentence.
 * One `HIRING_TEMPLATES_BUDGET {json}` line is printed per measurement. BUDGETS are first-measurement ceilings; they only go
 * down. All names are invented.
 */
import { createElement } from 'react';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/settings/hiring-defaults' }),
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
import HiringDefaultsPage from '../app/admin/settings/hiring-defaults/page';
import NewTemplatePage from '../app/admin/settings/hiring-defaults/templates/new/page';
import ViewTemplatePage from '../app/admin/settings/hiring-defaults/templates/[id]/page';
import EditTemplatePage from '../app/admin/settings/hiring-defaults/templates/[id]/edit/page';
import {
  deleteHiringTemplateAction, hiringTemplateCatalogsAction, saveHiringTemplateAction, setHiringTemplateActiveAction, setHiringTemplatesEnabledAction,
} from '../app/admin/settings/hiring-defaults/templates/actions';
import { createDraftAction } from '../app/admin/personnel/new/actions';
import { HIRING_TEMPLATES_SETTING } from '../core/hiring-templates';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setSetting, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

type Key = 'listPage' | 'newPage' | 'viewPage' | 'editPage' | 'enable' | 'create' | 'edit' | 'active' | 'delete' | 'catalogs' | 'createDraft';
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  listPage: { transactions: 4, statements: 10 },
  newPage: { transactions: 12, statements: 25 },
  viewPage: { transactions: 11, statements: 29 },
  editPage: { transactions: 11, statements: 29 },
  enable: { transactions: 1, statements: 8 },
  create: { transactions: 1, statements: 6 },
  edit: { transactions: 1, statements: 8 },
  active: { transactions: 1, statements: 8 },
  delete: { transactions: 1, statements: 8 },
  catalogs: { transactions: 11, statements: 23 },
  // One more than measured before 10630 kept the template's line in its own row.
  createDraft: { transactions: 2, statements: 13 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: readonly Persona[] = ['group', 'multi', 'single'];
const SALARY = '3141.59';

let b: Base, fixture: ScaleFixture, one: string, all: string;
const measured: Record<string, unknown> = {};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setSetting(b.tenantId, HIRING_TEMPLATES_SETTING, true);
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const data = { employment: { employmentType: 'full_time' as const, hiredOn: '2027-01-04' }, profile: { gender: 'female' }, payroll: { basicSalary: SALARY } };
  const two = (i: number) => String(i).padStart(2, '0');
  await owner.db.insert(schema.hiringDefaultTemplate).values([
    ...fixture.companyIds.flatMap((companyId) => Array.from({ length: 10 }, (_, i) => ({ tenantId: b.tenantId, companyId, name: `Fictional template ${two(i)}`, data }))),
    ...Array.from({ length: 40 }, (_, i) => ({ tenantId: b.tenantId, companyId: null, name: `Fictional group template ${two(i)}`, data })),
  ]);
  await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: fixture.singleCompanyId, name: 'Fictional Template Department' });
  const pick = async (companyId: string | null) => (await owner.db.select({ id: schema.hiringDefaultTemplate.id }).from(schema.hiringDefaultTemplate)
    .where(and(eq(schema.hiringDefaultTemplate.tenantId, b.tenantId), companyId ? eq(schema.hiringDefaultTemplate.companyId, companyId) : isNull(schema.hiringDefaultTemplate.companyId)))
    .orderBy(schema.hiringDefaultTemplate.name).limit(1))[0].id;
  one = await pick(fixture.singleCompanyId);
  all = await pick(null);
  await owner.client.unsafe('analyze public.hiring_default_template, public.company, public.employment, public.domain_event');
}, 600_000);
afterAll(async () => { console.log('HIRING_TEMPLATES_BUDGET_SUMMARY ' + JSON.stringify(measured)); await closeAll(); });

const personaCtx = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
const counts: Record<string, number> = {};
/** The driver's own type lookup, once per new connection: not a read of the page. */
const isDriverTypeLookup = (text: string) => /^select b\.oid, b\.typarray/i.test(text.trim());
/** `like` = the measurements that must be equal; a page for all companies reads less than one for a company. */
async function measure<T>(key: Key, persona: Persona, work: () => Promise<T>, like: string = key): Promise<T> {
  state.session = personaCtx(persona);
  const observed = await observeStatements(work);
  const sent = observed.statements.filter((s) => !isDriverTypeLookup(s.sql));
  const row = { key, like, persona, transactions: observed.transactions, statements: sent.length, ms: Math.round(observed.ms) };
  console.log('HIRING_TEMPLATES_BUDGET ' + JSON.stringify(row));
  measured[`${like}|${persona}`] = row;
  expect(row.transactions, `${key} ${persona} transactions`).toBeGreaterThan(0);
  expect(row.transactions, `${key} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  counts[like] ??= row.statements;
  expect(row.statements, `${like} ${persona}: does not grow with the persona's companies`).toBe(counts[like]);
  return observed.result;
}
/** Every element of one type in a rendered page, with its props. */
function islands(tree: unknown, type: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const n = node as Record<string, unknown>;
    if (n.type === type && n.props) { out.push(n.props as Record<string, unknown>); return; }
    Object.values(n).forEach(walk);
  };
  walk(tree);
  return out;
}
const list = (query: Record<string, string> = {}) => serverTreeSnapshot(createElement(HiringDefaultsPage, { searchParams: Promise.resolve(query) }));
const params = (id: string) => ({ params: Promise.resolve({ id }) });
type Form = { initial: { id: string | null; companyId: string | null; data: Record<string, Record<string, string>> }; owners: { companies: unknown[] }; readOnly?: boolean; catalogs: { departments: unknown[] } };
const form = (tree: unknown) => { const found = islands(tree, 'HiringTemplateForm'); expect(found).toHaveLength(1); return found[0] as unknown as Form; };
async function outcome(work: () => Promise<unknown>): Promise<string> {
  try { await work(); } catch (e) { return (e as Error).message; }
  return 'nothing was thrown';
}

describe('Hiring Default Templates at group scale (71 companies, 750 templates)', () => {
  it('Hiring Defaults shows one page of templates in a fixed number of reads, and no value of any', async () => {
    for (const persona of PERSONAS) {
      const tree = await measure('listPage', persona, () => list({ tsize: '50' }));
      const rows = islands(tree, 'HiringTemplateRowActions') as { template: { name: string } }[];
      expect(rows).toHaveLength(50);
      expect(rows[0].template.name).toBe('Fictional group template 00');
      expect(islands(tree, 'HiringTemplateSwitch')).toHaveLength(1);
      expect(JSON.stringify(tree)).not.toContain(SALARY);
    }
    expect(islands(await measure('listPage', 'group', () => list({ tq: 'group template 07' })), 'HiringTemplateRowActions')).toHaveLength(1);
  }, 300_000);

  it('Create, View and Edit open in a fixed number of reads', async () => {
    const forAll = form(await measure('newPage', 'group', () => serverTreeSnapshot(createElement(NewTemplatePage)), 'newPage for all companies'));
    expect([forAll.initial.companyId, forAll.catalogs.departments]).toEqual([null, []]);
    for (const persona of ['multi', 'single'] as const) {
      const fresh = form(await measure('newPage', persona, () => serverTreeSnapshot(createElement(NewTemplatePage)), 'newPage for one company'));
      expect(fresh.initial.id).toBeNull();
      expect(fresh.initial.companyId).toBeTruthy();
      expect(fresh.owners.companies.length > 1).toBe(persona === 'multi');
    }
    for (const persona of PERSONAS) {
      const viewed = form(await measure('viewPage', persona, () => serverTreeSnapshot(createElement(ViewTemplatePage, params(one)))));
      expect(viewed.initial).toMatchObject({ id: one, companyId: fixture.singleCompanyId });
      expect(viewed.initial.data.payroll.basicSalary).toBe(SALARY);
      expect(form(await measure('editPage', persona, () => serverTreeSnapshot(createElement(EditTemplatePage, params(one))))).initial.id).toBe(one);
    }
  }, 300_000);

  it('each action stays within its budget and does what it says', async () => {
    expect(await measure('enable', 'group', () => setHiringTemplatesEnabledAction(true))).toEqual({ ok: true });
    state.session = personaCtx('multi');
    expect(await setHiringTemplatesEnabledAction(false)).toEqual({ ok: false, message: 'hiringDefaults.templates.switchGroupOnly' });
    for (const persona of PERSONAS) {
      const companyId = fixture.singleCompanyId, name = `Fictional saved ${persona}`;
      const lists = await measure('catalogs', persona, () => hiringTemplateCatalogsAction(companyId));
      expect(lists.ok && lists.catalogs.departments.length > 0).toBe(true);
      expect(await measure('create', persona, () => saveHiringTemplateAction({ id: null, version: 0, name, companyId, data: { profile: { gender: 'female' } } }))).toEqual({ ok: true });
      const [made] = await owner.db.select().from(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.name, name));
      expect(await measure('edit', persona, () => saveHiringTemplateAction({ id: made.id, version: 1, name, companyId, data: { profile: { gender: 'male' } } }))).toEqual({ ok: true });
      expect(await measure('active', persona, () => setHiringTemplateActiveAction({ id: made.id, active: false }))).toEqual({ ok: true });
      expect(await measure('delete', persona, () => deleteHiringTemplateAction({ id: made.id }))).toEqual({ ok: true });
      expect(await owner.db.select().from(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.id, made.id))).toEqual([]);
    }
  }, 300_000);

  it('Create New Employee copies a template in a fixed number of reads', async () => {
    for (const [i, persona] of PERSONAS.entries()) {
      const typed = { companyId: fixture.singleCompanyId, fullName: `Fictional Hire ${persona}`, primaryEmail: `${randomUUID()}@fixture.invalid`, employeeIdMode: 'manual', employeeCode: `HDB000${i}` };
      const made = await measure('createDraft', persona, () => createDraftAction({ ...typed, hiringTemplateId: one }));
      if (!('id' in made)) throw new Error('the draft was refused');
      expect(made.employeeCode).toBe(typed.employeeCode);
      const [draft] = await owner.db.select().from(schema.employeeDraft).where(eq(schema.employeeDraft.id, made.id));
      expect((await owner.db.select().from(schema.employeeDraftHiringTemplate).where(eq(schema.employeeDraftHiringTemplate.draftId, made.id)))[0]).toMatchObject({ hiringTemplateId: one, templateName: 'Fictional template 00', unfilled: [] });
      expect(draft).toMatchObject({ data: { profile: { fullName: typed.fullName, gender: 'female' }, payroll: { basicSalary: SALARY } } });
    }
  }, 120_000);

  it('refusals come back as sentences, with the field and never the value', async () => {
    const elsewhere = fixture.companyIds.find((id) => id !== fixture.singleCompanyId)!;
    state.session = personaCtx('single');
    expect(await hiringTemplateCatalogsAction(elsewhere)).toEqual({ ok: false, message: 'hiringDefaults.templates.problem.other_company' });
    expect(await hiringTemplateCatalogsAction(null)).toEqual({ ok: false, message: 'hiringDefaults.templates.problem.group_admin_required' });
    expect(await saveHiringTemplateAction({ id: null, version: 0, name: 'x', companyId: elsewhere, data: {} })).toMatchObject({ ok: false, message: 'hiringDefaults.templates.noCompanyAccess' });
    expect(await deleteHiringTemplateAction({ id: all })).toEqual({ ok: false, message: 'hiringDefaults.templates.problem.group_admin_required' });
    const wrong = await saveHiringTemplateAction({ id: one, version: 1, name: 'x', companyId: fixture.singleCompanyId, data: { payroll: { basicSalary: '-77' } } });
    expect(wrong).toMatchObject({ ok: false, problem: 'wrong_values', message: 'hiringDefaults.templates.problem.wrong_values', issues: [{ tab: 'payroll' }] });
    expect(JSON.stringify(wrong)).not.toContain('-77');
    // Create New Employee: a template deactivated after the page was opened.
    state.session = personaCtx('group');
    expect(await setHiringTemplateActiveAction({ id: one, active: false })).toEqual({ ok: true });
    const drafts = async () => (await owner.db.select({ id: schema.employeeDraft.id }).from(schema.employeeDraft)).length;
    const before = await drafts();
    expect(await createDraftAction({ companyId: fixture.singleCompanyId, fullName: 'Fictional Refused Hire', primaryEmail: `${randomUUID()}@fixture.invalid`, employeeIdMode: 'manual', employeeCode: 'RFS0001', hiringTemplateId: one }))
      .toEqual({ refused: 'hiringDefaults.templates.problem.inactive' });
    expect(await drafts()).toBe(before);
    expect(await setHiringTemplateActiveAction({ id: one, active: true })).toEqual({ ok: true });
  }, 120_000);

  it('a template of another company, an unknown one and the Edit page of one they may only use do not exist', async () => {
    const [{ id: foreign }] = await owner.db.select({ id: schema.hiringDefaultTemplate.id }).from(schema.hiringDefaultTemplate)
      .where(eq(schema.hiringDefaultTemplate.companyId, fixture.companyIds.find((id) => id !== fixture.singleCompanyId)!)).limit(1);
    state.session = personaCtx('single');
    for (const id of [foreign, randomUUID(), 'not-an-id']) for (const Page of [ViewTemplatePage, EditTemplatePage])
      expect(await outcome(() => serverTreeSnapshot(createElement(Page, params(id))))).toBe('NEXT_NOT_FOUND');
    expect(await outcome(() => serverTreeSnapshot(createElement(EditTemplatePage, params(all))))).toBe('NEXT_NOT_FOUND');
    expect(form(await serverTreeSnapshot(createElement(ViewTemplatePage, params(all)))).initial.companyId).toBeNull();
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] } satisfies SessionContext;
    for (const page of [createElement(NewTemplatePage), createElement(ViewTemplatePage, params(one)), createElement(EditTemplatePage, params(one))])
      expect(await outcome(() => serverTreeSnapshot(page))).toBe('NEXT_REDIRECT /');
    expect(await outcome(() => deleteHiringTemplateAction({ id: one }))).toBe('NEXT_REDIRECT /');
  }, 120_000);

  it('with the switch Off the page draws no templates and reads nothing for them; the template pages go back', async () => {
    const ctx = personaCtx('group');
    state.session = { ...ctx, entitlements: { ...ctx.entitlements!, settings: { ...ctx.entitlements!.settings, [HIRING_TEMPLATES_SETTING]: false } } } satisfies SessionContext;
    const observed = await observeStatements(() => list());
    expect(observed.statements.filter((s) => /hiring_default_template/.test(s.sql))).toEqual([]);
    expect(islands(observed.result, 'HiringTemplateRowActions')).toEqual([]);
    expect(islands(observed.result, 'HiringTemplateSwitch')).toHaveLength(1);
    for (const page of [createElement(NewTemplatePage), createElement(ViewTemplatePage, params(one)), createElement(EditTemplatePage, params(one))])
      expect(await outcome(() => serverTreeSnapshot(page))).toBe('NEXT_REDIRECT /admin/settings/hiring-defaults');
  }, 120_000);
});
