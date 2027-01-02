/**
 * Board 1472380d — THE PAGES THAT DRAW THE "OVERLAPPED TABLES" LABEL, on the fictional group of 71 companies with 5,000
 * employments and fifteen leave types, for the group administrator (the times also for one who holds each company's role by itself):
 *  - the list of every leave type's tables marks the tables that share employees. It has a read for that, which it did not have
 *    before: the page is drawn with and without it, in turns, and both times are printed as one `OVERLAP_PAGE_1472380D {json}` line,
 *    for a list where every leave type has two tables and for one where three have. It does not read the report of every selection;
 *  - a read that failed is not "no overlap": where the shared employees, today's figures or the days ahead cannot be read, the page still
 *    draws its tables and says that overlaps could not be checked. It says nothing of the kind when they were read.
 *  - the step of one leave type, where a new table is created with its employees: its time as one `CREATE_PAGE_1472380D {json}` line.
 * What the line looks like and that it reads the page again: test/entitlement-overlap-panel-1472380d.dom.test.tsx. Every name is
 * invented.
 */
import { sql } from 'drizzle-orm';
import { isValidElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, report: 'read' as 'read' | 'skipped' | 'failed', ahead: 'read' as 'read' | 'failed', summary: 'read' as 'read' | 'failed' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (value: Date) => new Date(value).toISOString(), number: (value: number) => String(value), list: (values: string[]) => values.join(', ') }),
  };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));
// The owners themselves, so what packs/leave/service hands on is what fails. Neither page reads the report of every selection.
vi.mock('../core/entitlement-selection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/entitlement-selection')>()),
  checkEntitlementTableOverlap: async () => {
    throw new Error('this page does not read the whole report');
  },
}));
vi.mock('../core/entitlement-overlap', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/entitlement-overlap')>();
  return {
    ...real,
    entitlementOverlapsToday: async (...args: Parameters<typeof real.entitlementOverlapsToday>) => {
      if (state.report === 'failed') throw new Error('the shared employees cannot be read');
      return state.report === 'skipped' ? new Map<string, number>() : real.entitlementOverlapsToday(...args);
    },
    entitlementOverlapsAhead: async (...args: Parameters<typeof real.entitlementOverlapsAhead>) => {
      if (state.ahead === 'failed') throw new Error('the days ahead cannot be read');
      return real.entitlementOverlapsAhead(...args);
    },
  };
});
vi.mock('../core/entitlement-coverage', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/entitlement-coverage')>();
  return {
    ...real,
    entitlementCoverageSummary: async (...args: Parameters<typeof real.entitlementCoverageSummary>) => {
      if (state.summary === 'failed') throw new Error('the figures cannot be read');
      return real.entitlementCoverageSummary(...args);
    },
  };
});

import LeaveConfigEntitlementTablesPage from '../app/admin/leave-config/entitlement-tables/page';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { uuidArrayParam } from '../db/sql-arrays';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/roster-month';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';

const TODAY = todayInKualaLumpur();
const SOON = addDaysIso(TODAY, 40);
const TYPES = 15;
let b: Base;
let fixture: ScaleFixture;
/** Each with two tables that share employees today; `shared` is the first of them. */
const made: CoverageType[] = [];
let shared: CoverageType;
/** Its overlap starts with the table still to come. */
let later: CoverageType;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const everyone = { companyIds: [...fixture.companyIds] };
  for (let i = 0; i < TYPES - 1; i++) {
    const type = await leaveTypeWith(b, `Listed Leave ${i}`, [
      { name: 'Wide', rules: [{ name: 'Wide', criteria: everyone }] },
      { name: 'Part', rules: [{ name: 'Part', criteria: { companyIds: fixture.companyIds.slice(i, i + 20) } }] },
      { name: 'Everyone else', isDefault: true },
    ]);
    made.push(type);
  }
  shared = made[0];
  later = await leaveTypeWith(b, 'Later Listed Leave', [
    { name: 'Now', rules: [{ name: 'Now', criteria: everyone }] },
    { name: 'Soon', validFrom: SOON, rules: [{ name: 'Soon', criteria: everyone, validFrom: SOON }] },
  ]);
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.leave_type, public.entitlement_template, public.entitlement_eligibility_rule, public.entitlement_eligibility_member, public.entitlement_eligibility_exclusion');
  state.session = { ...fixture.personas.group };
}, 600_000);
afterAll(closeAll);

const AsyncFunction = (async () => undefined).constructor;
type Drawn = { name: string; props: Record<string, unknown> };
/** Every component the page draws with its props, each server component awaited as a server render awaits it. */
async function drawn(node: unknown, out: Drawn[] = []): Promise<Drawn[]> {
  const value = await node;
  if (Array.isArray(value)) {
    for (const child of value) await drawn(child, out);
    return out;
  }
  if (!isValidElement(value)) return out;
  const { type } = value;
  const props = value.props as Record<string, unknown>;
  if (typeof type === 'function') {
    out.push({ name: type.name, props });
    if (type instanceof AsyncFunction) await drawn((type as (p: unknown) => Promise<unknown>)(props), out);
  }
  for (const child of Object.values(props)) if (isValidElement(child) || Array.isArray(child)) await drawn(child, out);
  return out;
}
/** The tables of every leave type; or the Entitlement Table step of one, which its screen is given to show (10581fd1). */
const draw = async (leaveType?: string) => {
  if (!leaveType) return drawn(await LeaveConfigEntitlementTablesPage({ searchParams: Promise.resolve({}) }));
  const page = await drawn(await LeaveConfigTypesPage({ searchParams: Promise.resolve({ leaveType, view: 'tables' }) }));
  return drawn((of(page, 'LeaveTypeScreen')[0]!.tables as { node: unknown }).node, page);
};
const of = (page: Drawn[], name: string) => page.filter((x) => x.name === name).map((x) => x.props);

/** The list drawn without and with the read behind the label, in turns: the median of five each. */
async function timed(list: string, administrator: 'group' | 'multi') {
  state.session = { ...fixture.personas[administrator] };
  const times = { without: [] as number[], with: [] as number[] };
  for (let i = 0; i < 6; i++) {
    for (const [name, report] of [['without', 'skipped'], ['with', 'read']] as const) {
      state.report = report;
      const started = performance.now();
      await draw();
      // The first of each warms the connections and the plans.
      if (i > 0) times[name].push(performance.now() - started);
    }
  }
  const median = (ms: number[]) => Math.round([...ms].sort((x, y) => x - y)[Math.floor(ms.length / 2)]);
  state.session = { ...fixture.personas.group };
  const row = { list, administrator, companies: fixture.companyIds.length, employments: 5000, leaveTypes: TYPES, beforeMs: median(times.without), afterMs: median(times.with), before: times.without.map(Math.round), after: times.with.map(Math.round) };
  console.log('OVERLAP_PAGE_1472380D ' + JSON.stringify(row));
  expect(row.afterMs, 'a page can wait for it').toBeLessThan(5000);
}

describe('1472380d: the pages with the label', () => {
  it('the list of every leave type marks the shared tables; what the read for it adds to its time', async () => {
    state.report = 'read';
    const page = await draw();
    const marks = of(page, 'OverlapMark');
    expect(marks, 'two tables of each of the fourteen that share employees today').toHaveLength(2 * (TYPES - 1));
    expect(marks.every((m) => (m.employees as number) > 0)).toBe(true);
    expect(of(page, 'OverlapsUnread'), 'they were read').toEqual([]);

    // Then as most lists are: of three leave types two tables select, of the others one.
    for (const administrator of ['group', 'multi'] as const) await timed('every leave type has two tables', administrator);
    const stopped = sql`template_lineage_id = any(${uuidArrayParam(made.slice(3).map((x) => x.tables.Part))})`;
    await owner.db.execute(sql`update entitlement_eligibility_rule set valid_to = ${TODAY}::date where ${stopped}`);
    expect(of(await draw(), 'OverlapMark')).toHaveLength(6);
    for (const administrator of ['group', 'multi'] as const) await timed('three of fifteen have two tables', administrator);
    await owner.db.execute(sql`update entitlement_eligibility_rule set valid_to = null where ${stopped}`);
  }, 600_000);

  it('the list of every leave type says when the shared employees could not be read, and still draws every table', async () => {
    state.report = 'read';
    /** Stop and Delete stand on the first row of every table. */
    const tablesOf = (page: Drawn[]) => of(page, 'ConfirmSubmit').length;
    const whole = tablesOf(await draw());
    expect(whole).toBeGreaterThanOrEqual(3 * (TYPES - 1));
    state.report = 'failed';
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await draw();
    expect(quiet, 'and the log names it').toHaveBeenCalled();
    quiet.mockRestore();
    state.report = 'read';
    expect(of(page, 'OverlapsUnread')).toHaveLength(1);
    expect(of(page, 'OverlapMark')).toEqual([]);
    expect(tablesOf(page), 'the tables are all there').toBe(whole);
  }, 600_000);

  it.each([
    ['nothing', {}, false],
    ['the days ahead', { ahead: 'failed' }, true],
    ['the figures of today', { summary: 'failed' }, true],
  ] as const)('one leave type\'s step when %s cannot be read', async (_, failing, says) => {
    Object.assign(state, failing);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const page = await draw(later.id);
    quiet.mockRestore();
    Object.assign(state, { ahead: 'read', summary: 'read' });
    const [list] = of(page, 'EntitlementTableList');
    expect(list.overlapsUnread).toBe(says);
    const rows = list.rows as { name: string; overlap: { employees: number; asOf: string } | null }[];
    expect(rows.map((r) => r.name)).toEqual(['Now', 'Soon']);
    if (says && 'ahead' in failing) expect(rows.every((r) => r.overlap === null), 'which is why it has to say so').toBe(true);
    if (!says) expect(rows.map((r) => r.overlap?.asOf)).toEqual([SOON, SOON]);
  }, 600_000);

  it('one leave type\'s step, where a table is created: its time, with the form on it', async () => {
    for (const administrator of ['group', 'multi'] as const) {
      state.session = { ...fixture.personas[administrator] };
      const times: number[] = [];
      for (let i = 0; i < 6; i++) {
        const started = performance.now();
        const page = await draw(shared.id);
        if (i > 0) times.push(performance.now() - started);
        const [drawer] = of(page, 'TableDrawer');
        expect(drawer).toMatchObject({ leaveType: { id: shared.id }, create: {} });
      }
      state.session = { ...fixture.personas.group };
      const medianMs = Math.round([...times].sort((x, y) => x - y)[2]);
      console.log('CREATE_PAGE_1472380D ' + JSON.stringify({ administrator, companies: fixture.companyIds.length, employments: 5000, medianMs, all: times.map(Math.round) }));
      expect(medianMs, 'a page can wait for it').toBeLessThan(5000);
    }
  }, 600_000);

  it('a step whose tables all started has no day ahead to read, so nothing of it can fail', async () => {
    state.ahead = 'failed';
    const [list] = of(await draw(shared.id), 'EntitlementTableList');
    state.ahead = 'read';
    expect(list.overlapsUnread).toBe(false);
    expect((list.rows as { overlap: unknown }[]).filter((r) => r.overlap)).toHaveLength(2);
  }, 600_000);
});
