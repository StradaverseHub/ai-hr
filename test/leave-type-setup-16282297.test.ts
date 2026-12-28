/**
 * Board 16282297 (plan revision 2), phase B, as board ef42c78b left it — A NEW LEAVE TYPE HAS THE SAME SCREENS AS ANY OTHER.
 * The three-step set-up (Basic Leave Info → Entitlement Tables → Review, `?setup=<id>&step=…`) is retired: a new type opens
 * on its own screen, its tables are added on the Entitlement Table step, and (565e61c4) the switch at the top of its page
 * says what it cannot be made active for.
 *
 * Against the migrated test database, through the real server actions (session, translations and Next.js navigation
 * mocked at the edge only), with fictional employees:
 *  A. "+ Add New Leave" lands on Basic Information of the new type, which is saved and on the list from that moment;
 *  B. a table saved from a set-up page that was still open returns to that leave type's Entitlement Table step (a refusal
 *     with its reason), a forged return target is ignored, and an in-use table's delete is refused as today;
 *  C. every address of the set-up opens the screen that does the same work.
 * Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}
vi.mock('../lib/session', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getSession: vi.fn(async () => actionCtx),
  getBrowserCommandSession: vi.fn(async () => actionCtx),
}));
vi.mock('../lib/authz', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireAdmin: vi.fn(async () => actionCtx),
}));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  redirect: (p: string): never => {
    throw new RedirectError(p);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? `${namespace}.` : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
  };
});

import { hireEmployee } from '../core/org';
import { listEntitlementTemplates } from '../core/entitlement-template';
import { saveEntitlementTableSelection } from '../core/entitlement-selection';
import { listLeaveTypes } from '../core/read';
import { createLeaveTypeAction } from '../app/admin/actions';
import {
  createEntitlementTemplateAction,
  deleteEntitlementTemplateAction,
  updateEntitlementTemplateAction,
} from '../app/admin/leave/entitlements/templates/actions';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { leaveTypeSetupMovedHref } from '../lib/leave-configuration-tabs';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const BANDS = [
  { fromYears: 0, toYears: 2, days: 12 },
  { fromYears: 2, toYears: null, days: 16 },
];
let b: Base;
let selected = '';

const tag = () => randomUUID().slice(0, 8);
const ctx = () => adminCtx(b);

/** Run an action that ends in redirect(); return the address it went to. */
async function landing(run: () => Promise<unknown>): Promise<URL> {
  try {
    await run();
  } catch (e) {
    if (e instanceof RedirectError) return new URL(e.path, 'http://setup.test');
    throw e;
  }
  throw new Error('the action did not redirect');
}

const fd = (fields: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

function expectTablesStep(url: URL, leaveTypeId: string) {
  expect(url.pathname).toBe('/admin/leave-config/entitlement-tables');
  expect(url.searchParams.get('leaveType')).toBe(leaveTypeId);
  expect(url.searchParams.get('setup')).toBeNull();
}

async function hire(name: string, departmentId: string) {
  const out = await hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `${tag()}@example.test` },
    companyId: b.companyId,
    departmentId,
    employmentType: 'full_time',
    hiredOn: '2019-03-01',
    gradeId: null,
    grantLeaveTypes: [],
  });
  return out.employmentId;
}

/** "+ Add New Leave", as the category's dialog posts it; returns the new type's id from the address it lands on. */
async function addNewLeave(name: string): Promise<{ id: string; code: string; landed: URL }> {
  const code = `FIC_${tag().toUpperCase()}`;
  // a32e894e Stage 1 — what the one Add dialog posts: no category, no Description, Paid as a hidden "on".
  const landed = await landing(() => createLeaveTypeAction(fd({ code, name, paid: 'on' })));
  expect(landed.searchParams.get('error'), 'the add was refused').toBeNull();
  return { id: landed.searchParams.get('leaveType') ?? '', code, landed };
}

const addTable = (leaveTypeId: string, name: string, bands: unknown = BANDS) =>
  landing(() =>
    createEntitlementTemplateAction(
      fd({ setupLeaveTypeId: leaveTypeId, leaveTypeId, name, serviceBands: JSON.stringify(bands), validFrom: '2026-01-01' }),
    ),
  );

async function lineageOf(leaveTypeId: string, name: string): Promise<string> {
  const rows = await listEntitlementTemplates(ctx(), { leaveTypeId });
  const row = rows.find((r) => r.name === name);
  expect(row, `table ${name}`).toBeTruthy();
  return row!.lineageId;
}

/** Where the leave type screen sends an address on to. */
const movedTo = async (sp: Record<string, string>): Promise<string> => {
  const url = await landing(() => LeaveConfigTypesPage({ searchParams: Promise.resolve(sp) }));
  return `${url.pathname}${url.search}${url.hash}`;
};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  actionCtx = adminCtx(b);
  selected = await hire(`Fictional Aina Setup ${tag()}`, b.deptA);
}, 120_000);
afterAll(closeAll);

describe('A · a new leave type opens on its own screen', () => {
  it('"+ Add New Leave" lands on Basic Information of the new type, which is saved and on the list from that moment', async () => {
    const { id, code, landed } = await addNewLeave('Fictional Study Leave');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(`${landed.pathname}${landed.search}`).toBe(`/admin/leave-config/types?leaveType=${id}`);
    const row = (await listLeaveTypes(ctx())).find((x) => x.id === id);
    expect(row).toMatchObject({ id, code, name: 'Fictional Study Leave' });
    // Leaving straight away keeps the type as saved, with no table (the step bar says Entitlement Table is not completed).
    expect(await listEntitlementTemplates(ctx(), { leaveTypeId: id })).toEqual([]);
  });

  it('a code another leave type holds is refused, with the reason, and creates nothing', async () => {
    const first = await addNewLeave('Fictional Exam Leave');
    const before = (await listLeaveTypes(ctx())).length;
    const refused = await landing(() => createLeaveTypeAction(fd({ code: first.code, name: 'Fictional Exam Leave Two', paid: 'on' })));
    expect(refused.searchParams.get('error')).toBeTruthy();
    expect(refused.searchParams.get('leaveType')).toBeNull();
    expect((await listLeaveTypes(ctx())).length).toBe(before);
  });
});

describe('B · a table saved from a set-up page that was still open', () => {
  it('a table saved or refused returns to the Entitlement Table step of its leave type; a forged return target is ignored; an in-use table is not deleted', async () => {
    const { id } = await addNewLeave('Fictional Sabbatical');
    const added = await addTable(id, 'Fictional Finance table');
    expectTablesStep(added, id);
    expect(added.searchParams.get('toast')).toContain('Fictional Finance table');
    expect(added.searchParams.get('error')).toBeNull();

    const refused = await addTable(id, 'Fictional Empty tiers', []);
    expectTablesStep(refused, id);
    expect(refused.searchParams.get('error'), 'the refusal carries its reason').toBeTruthy();
    expect((await listEntitlementTemplates(ctx(), { leaveTypeId: id })).map((r) => r.name)).toEqual(['Fictional Finance table']);

    const forged = await landing(() =>
      createEntitlementTemplateAction(
        fd({ setupLeaveTypeId: 'https://elsewhere.example/x', leaveTypeId: id, name: 'Fictional Ops table', serviceBands: JSON.stringify(BANDS), validFrom: '2026-01-01' }),
      ),
    );
    expect(forged.host).toBe('setup.test');
    expect(forged.searchParams.get('leaveType'), 'not a leave type id: the page for all leave types').toBeNull();

    // Rename and new tiers.
    const fin = await lineageOf(id, 'Fictional Finance table');
    const renamed = await landing(() =>
      updateEntitlementTemplateAction(
        fd({ setupLeaveTypeId: id, lineageId: fin, name: 'Fictional Finance JG1', serviceBands: JSON.stringify([{ fromYears: 0, toYears: null, days: 18 }]), validFrom: '2026-01-01' }),
      ),
    );
    expectTablesStep(renamed, id);
    expect(renamed.searchParams.get('error')).toBeNull();
    const open = (await listEntitlementTemplates(ctx(), { leaveTypeId: id })).filter((r) => r.lineageId === fin && r.validTo === null);
    expect(open.map((r) => r.name)).toEqual(['Fictional Finance JG1']);
    expect(open[0].serviceBands.map((x) => x.days)).toEqual([18]);

    // A table with a selection is in use: its delete is refused as today, back on the step with the reason.
    await saveEntitlementTableSelection(ctx(), { templateLineageId: fin, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [selected] }] }, today: TODAY });
    const inUse = await landing(() => deleteEntitlementTemplateAction(fd({ setupLeaveTypeId: id, lineageId: fin, name: 'Fictional Finance JG1' })));
    expectTablesStep(inUse, id);
    expect(inUse.searchParams.get('error')).toMatch(/cannot be deleted/);
    // A table nothing points at is deleted, back on the step.
    const ops = await lineageOf(id, 'Fictional Ops table');
    const gone = await landing(() => deleteEntitlementTemplateAction(fd({ setupLeaveTypeId: id, lineageId: ops, name: 'Fictional Ops table' })));
    expectTablesStep(gone, id);
    expect(gone.searchParams.get('error')).toBeNull();
    expect([...new Set((await listEntitlementTemplates(ctx(), { leaveTypeId: id })).map((r) => r.lineageId))]).toEqual([fin]);
  });
});

describe('C · every address of the set-up opens the screen that does the same work', () => {
  it('Basic Leave Info and Entitlement Tables go to Basic Information and Entitlement Table; Review, which has no page any more, to Basic Information', async () => {
    const { id } = await addNewLeave('Fictional Compassionate Leave');
    const table = randomUUID();
    const TABLES = '/admin/leave-config/entitlement-tables';
    expect(await movedTo({ setup: id })).toBe(`/admin/leave-config/types?leaveType=${id}`);
    expect(await movedTo({ setup: id, step: 'basic' })).toBe(`/admin/leave-config/types?leaveType=${id}`);
    expect(await movedTo({ setup: id, step: 'elsewhere' })).toBe(`/admin/leave-config/types?leaveType=${id}`);
    expect(await movedTo({ setup: id, step: 'tables' })).toBe(`${TABLES}?leaveType=${id}`);
    expect(await movedTo({ setup: id, step: 'tables', edit: table })).toBe(`${TABLES}?leaveType=${id}&editTemplate=${table}#new-entitlement-table`);
    expect(await movedTo({ setup: id, step: 'tables', error: 'Refused & why' })).toBe(`${TABLES}?leaveType=${id}&error=Refused+%26+why`);
    expect(await movedTo({ setup: id, step: 'review' })).toBe(`/admin/leave-config/types?leaveType=${id}`);
    expect(await movedTo({ setup: id, step: 'review', error: 'Refused' }), 'and says what was refused').toBe(`/admin/leave-config/types?leaveType=${id}&error=Refused`);
  });

  it('a value that is no leave type id is no set-up address', () => {
    expect(leaveTypeSetupMovedHref({ setup: '//elsewhere.example', step: 'tables' })).toBeNull();
    expect(leaveTypeSetupMovedHref({ step: 'review' })).toBeNull();
  });
});
