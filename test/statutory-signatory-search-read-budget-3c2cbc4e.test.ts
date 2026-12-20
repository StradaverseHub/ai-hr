/**
 * Board 3c2cbc4e — THE AUTHORISED SIGNATORY SEARCH, MEASURED AT GROUP SCALE (ADR 0181 read budget).
 *
 * `searchStatutorySignatoriesAction` (app/admin/organization/statutory-tab-actions.ts) runs once per pause in the
 * administrator's typing on the Statutory setup screen. It replaced the page's tenant-wide candidate list
 * (the removed `listSignatoryCandidates`, every active employee of the tenant read on every page load). Each call is ONE
 * transaction: the session identity, the 7320/7530 trigram narrowing for a company-scoped administrator (skipped for a
 * group-wide one), and one bounded read (at most ten people, the edited company's first), whatever the head count or
 * the number of companies administered. No per-company or per-row loop.
 *
 * Measured on the 71-company, 3,000-employment scale fixture (test/helpers/ai-centre-scale-fixture.ts) for the three
 * administrator personas (group-wide, every company named, one company), for a broad name match, an Employee ID
 * prefix and a miss. Budgets only go down; raising one needs an ADR note.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/organization' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getTranslations: async (namespace?: string) => translator(namespace), getLocale: async () => 'en' };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error('NEXT_NOT_FOUND'), { digest: 'NEXT_HTTP_ERROR_FALLBACK;404' });
  }),
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { searchStatutorySignatoriesAction } from '../app/admin/organization/statutory-tab-actions';
import type { SessionContext } from '../db/client';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';
import { SIGNATORY_SEARCH_LIMIT, type SignatoryCandidate } from '../lib/signatory-candidate';

/**
 * Recorded budget: one transaction; its identity statement, the trigram narrowing (company-scoped administrators
 * only) and the one read.
 */
const BUDGET = { transactions: 1, statements: 3 } as const;

type Persona = 'group' | 'multi' | 'single';
let b: Base;
let fixture: ScaleFixture;
const measured: Record<string, unknown> = {};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 3000, events: 200 });
}, 600_000);
afterAll(async () => {
  console.log('SIGNATORY_SEARCH_BUDGET_SUMMARY ' + JSON.stringify(measured));
  await closeAll();
});

async function measure(persona: Persona, companyId: string, query: string, label: string) {
  state.session = { ...fixture.personas[persona] } as SessionContext;
  const observed = await observeStatements(() => searchStatutorySignatoriesAction(companyId, query));
  const row = {
    persona,
    label,
    transactions: observed.transactions,
    statements: observed.statements.length,
    rows: observed.result.length,
    ms: Math.round(observed.ms),
  };
  console.log('SIGNATORY_SEARCH_BUDGET ' + JSON.stringify(row));
  measured[`${persona}|${label}`] = row;
  expect(row.transactions, `${persona} ${label} transactions`).toBe(BUDGET.transactions);
  expect(row.statements, `${persona} ${label} statements`).toBeLessThanOrEqual(BUDGET.statements);
  expect(row.rows, `${persona} ${label} is bounded`).toBeLessThanOrEqual(SIGNATORY_SEARCH_LIMIT);
  return observed.result;
}

/** The edited company's people come first, and nobody appears twice. */
function ordered(rows: SignatoryCandidate[], companyId: string) {
  const firstOther = rows.findIndex((r) => r.companyId !== companyId);
  if (firstOther >= 0) expect(rows.slice(firstOther).every((r) => r.companyId !== companyId)).toBe(true);
  expect(rows.every((r) => r.sameCompany === (r.companyId === companyId))).toBe(true);
  expect(new Set(rows.map((r) => r.personId)).size).toBe(rows.length);
}

describe('3c2cbc4e: the signatory search at group scale', () => {
  it('stays within one transaction and three statements for every administrator, query and scope', async () => {
    const root = b.companyId;
    for (const persona of ['group', 'multi'] as const) {
      const broad = await measure(persona, root, 'Fictional Person', 'broad name, group root');
      expect(broad).toHaveLength(SIGNATORY_SEARCH_LIMIT);
      ordered(broad, root);
      const code = await measure(persona, root, 'FX-01', 'Employee ID prefix');
      expect(code.length).toBeGreaterThan(0);
      expect(code.every((r) => (r.employeeCode ?? '').startsWith('FX-01'))).toBe(true);
      ordered(code, root);
      expect(await measure(persona, root, 'no such person zzzz', 'miss')).toEqual([]);
    }
    // A company administrator sees only their company, and nothing at all for a company they do not administer.
    const one = fixture.singleCompanyId;
    const own = await measure('single', one, 'Fictional Person', 'broad name, own company');
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((r) => r.companyId === one && r.sameCompany)).toBe(true);
    expect(await measure('single', root, 'Fictional Person', 'a company they do not administer')).toEqual([]);
  }, 300_000);

  it('offers active employees only', async () => {
    state.session = { ...fixture.personas.group } as SessionContext;
    // FX-0007 is terminated in the fixture (every 50th from the 7th); its exact Employee ID finds nobody, while the
    // active FX-0008 beside it is found.
    expect((await searchStatutorySignatoriesAction(b.companyId, 'FX-0007')).map((r) => r.employeeCode)).toEqual([]);
    expect((await searchStatutorySignatoriesAction(b.companyId, 'FX-0008')).map((r) => r.employeeCode)).toEqual(['FX-0008']);
  });

  it('reads nothing at all for an empty query or a malformed company', async () => {
    state.session = { ...fixture.personas.group } as SessionContext;
    const empty = await observeStatements(() => searchStatutorySignatoriesAction(b.companyId, '   '));
    expect(empty.result).toEqual([]);
    expect(empty.statements).toHaveLength(0);
    const malformed = await observeStatements(() => searchStatutorySignatoriesAction('not-a-company', 'Fictional'));
    expect(malformed.result).toEqual([]);
    expect(malformed.statements).toHaveLength(0);
  });
});
