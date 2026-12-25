/**
 * 7ee0135e r2 — both screens, rendered: the Benefit Effective card (Leave tab) and Employment History (Movement tab) of
 * the real employee record page, before and after a start date is corrected from the card. The page is called as the
 * async server component it is, against a real database, and drawn by React's own server renderer with the real English
 * words (the harness of test/r422-profile-dates.test.ts). Every tab's panel stays mounted, so one render draws both.
 * Fictional fixtures only.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { session, access } = vi.hoisted(() => ({ session: { s: null as unknown, scopeIds: [] as string[] }, access: { denyMaintain: false, asked: 0 } }));

/** One translator per namespace: building one walks the whole catalogue. */
const translators = vi.hoisted(() => new Map<string, unknown>());
async function translatorOf(namespace?: string) {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl');
  const messages = (await import('../messages/en.json')).default;
  const key = namespace ?? '';
  if (!translators.has(key)) translators.set(key, createTranslator({ locale: 'en', messages, namespace: namespace as never, timeZone: 'Asia/Kuala_Lumpur', onError: () => undefined }));
  return translators.get(key);
}
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('NEXT_REDIRECT'); },
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  unstable_rethrow: () => undefined,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/personnel/x',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/scope', () => ({ scopedAdmin: async () => session, getScopeIds: async () => session.scopeIds }));
vi.mock('@/lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => session.s }));
vi.mock('next-intl/server', async () => {
  const { createFormatter } = await import('next-intl');
  return {
    getTranslations: async (ns?: string | { namespace?: string }) => translatorOf(typeof ns === 'string' ? ns : ns?.namespace),
    getLocale: async () => 'en',
    getMessages: async () => (await import('../messages/en.json')).default,
    getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
  };
});
vi.mock('next-intl', async (importOriginal) => {
  const real = await importOriginal<typeof import('next-intl')>();
  const messages = (await import('../messages/en.json')).default;
  const cache = new Map<string, unknown>();
  return {
    ...real,
    useTranslations: (namespace?: string) => {
      const key = namespace ?? '';
      if (!cache.has(key)) cache.set(key, real.createTranslator({ locale: 'en', messages, namespace: namespace as never, timeZone: 'Asia/Kuala_Lumpur', onError: () => undefined }));
      return cache.get(key);
    },
    useLocale: () => 'en',
    useFormatter: () => real.createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
    useTimeZone: () => 'Asia/Kuala_Lumpur',
    useMessages: () => messages,
  };
});
// The one answer the page asks about the viewer's right to correct this employee, from the module that defines it.
vi.mock('../core/workforce-access', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/workforce-access')>();
  return {
    ...real,
    workforceEmploymentAccess: (...args: Parameters<typeof real.workforceEmploymentAccess>) => {
      if (args[2] !== 'maintain') return real.workforceEmploymentAccess(...args);
      access.asked += 1;
      return access.denyMaintain ? Promise.resolve(false) : real.workforceEmploymentAccess(...args);
    },
  };
});

// The real pop-up, drawn as it is; what the page hands to it (the client props) is kept.
const popUp = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock('../app/admin/personnel/[employmentId]/benefit-start-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../app/admin/personnel/[employmentId]/benefit-start-date')>();
  return { ...real, EditBenefitStartDate: (props: Parameters<typeof real.EditBenefitStartDate>[0]) => {
    popUp.props.push(props);
    return real.EditBenefitStartDate(props);
  } };
});

import { renderToReadableStream } from 'react-dom/server';
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
import * as schema from '../db/schema';
import { correctBenefitStartDate } from '../core/benefit-start-date';
import { setCompensation } from '../core/comp';
import { createMovementEvent, movementHistory } from '../core/movement';
import { hireEmployee } from '../core/org';
import EmployeePage from '../app/admin/personnel/[employmentId]/page';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let ctx: Awaited<ReturnType<typeof entitledCtx>>;
let id: string;
let jg1: string;
let jg2: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  access.denyMaintain = false;
  access.asked = 0;
  popUp.props = [];
  await resetDb();
  b = await seedBase();
  ctx = await entitledCtx(b);
  session.s = ctx;
  session.scopeIds = [b.companyId];
  const grade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id }))[0].id;
  jg1 = await grade('JG1');
  jg2 = await grade('JG2');
  id = await hire();
  await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: '2025-12-31', gradeId: jg2, remarks: 'Fictional promotion' });
}, 120_000);
afterAll(closeAll);

const hire = async () => (await hireEmployee(ctx, {
  person: { fullName: 'Fictional Two Screens', primaryEmail: `${randomUUID()}@fixture.test` },
  companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2025-01-01', gradeId: jg1,
})).employmentId;

async function screens() {
  const tree = await EmployeePage({ params: Promise.resolve({ employmentId: id }), searchParams: Promise.resolve({ tab: 'leave' }) } as never);
  const stream = await renderToReadableStream(tree, { onError: (error) => void console.error(error) });
  await stream.allReady;
  const doc = new JSDOM(await new Response(stream).text()).window.document;
  const card = doc.querySelector('[data-testid="benefit-effective-card"]')!;
  expect(card, 'the Benefit Effective card is on the page').not.toBeNull();
  const rows = [...card.querySelectorAll('tbody tr')].map((tr) => {
    const [start, end, grade] = [...tr.querySelectorAll('td')];
    return {
      start: start.querySelector('span')!.textContent, end: end.textContent,
      grade: grade.querySelector('[role="group"]')?.getAttribute('aria-label'), locked: grade.querySelector('[role="group"]')?.getAttribute('aria-disabled'),
      edit: start.querySelectorAll('[data-testid="benefit-effective-edit-start"]').length,
      reason: start.querySelector('[data-testid="benefit-effective-start-locked"]')?.textContent ?? null,
    };
  });
  const historyRow = (movementId: string) => doc.getElementById(`movement-row-${movementId}`)?.textContent ?? null;
  return { card, rows, historyRow };
}
const live = async () => (await movementHistory(ctx, id)).find((r) => r.kind === 'promotion' && r.status === 'applied')!.id;
const FIRST = 'Group Join Date. Change it through Group Join Date Correction in Employment History.';
const LATER = 'A later Employment History movement exists. Correct it in Employment History.';

describe('7ee0135e r2 · the card and Employment History on the employee record', () => {
  it('shows the locked grades, one Edit start date and the first row\'s reason, and the same date on both screens after a correction', async () => {
    const before = await screens();
    expect(before.rows).toEqual([
      { start: '31-Dec-2025', end: '—', grade: 'Job Grade: JG2', locked: 'true', edit: 1, reason: null },
      { start: '01-Jan-2025', end: '30-Dec-2025', grade: 'Job Grade: JG1', locked: 'true', edit: 0, reason: FIRST },
    ]);
    expect(before.card.querySelector('input,select,textarea,form,[name]')).toBeNull();
    expect(before.card.textContent).toContain('Changes through Profile › Movement');
    expect(before.card.textContent).toContain('Nothing on this card changes a Job Grade.');
    const original = await live();
    expect(before.historyRow(original)).toContain('31-Dec-2025');

    await correctBenefitStartDate(ctx, { employmentId: id, movementId: original, newStartDate: '2026-01-01', reason: 'Fictional correction' });

    const after = await screens();
    expect(after.rows.map((r) => [r.start, r.end])).toEqual([['01-Jan-2026', '—'], ['01-Jan-2025', '31-Dec-2025']]);
    expect(after.historyRow(await live())).toContain('01-Jan-2026');
  }, 180_000);

  it('offers no edit when a later event changed the details, and none to a viewer who may not correct this employee', async () => {
    access.denyMaintain = true;
    const viewer = await screens();
    expect(access.asked).toBeGreaterThan(0);
    expect(viewer.rows.map((r) => [r.edit, r.reason])).toEqual([[0, null], [0, FIRST]]);
    access.denyMaintain = false;
    await createMovementEvent(ctx, { employmentId: id, kind: 'orgAssignmentChange', effectiveDate: '2026-02-01', departmentId: b.deptB });
    const later = await screens();
    expect(later.rows.map((r) => [r.edit, r.reason])).toEqual([[0, LATER], [0, FIRST]]);
  }, 180_000);

  it('tells the pop-up which kinds the event also changed, and gives neither it nor the card a salary figure', async () => {
    await screens();
    expect(popUp.props.map((p) => p.alsoChanges)).toEqual([[]]);
    popUp.props = [];
    id = await hire();
    await setCompensation(ctx, { employmentId: id, basicSalary: 87654.32, effectiveFrom: '2025-01-01' });
    await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: '2025-12-31', gradeId: jg2, basicSalary: 98765.43, departmentId: b.deptB });
    const { card, rows } = await screens();
    expect(rows.map((r) => r.edit)).toEqual([1, 0]);
    expect(popUp.props).toHaveLength(1);
    const { save, ...props } = popUp.props[0];
    expect(typeof save).toBe('function');
    expect(props).toEqual({ employmentId: id, movementId: await live(), gradeName: 'JG2', previousGradeName: 'JG1', currentStart: '2025-12-31',
      previousStart: '2025-01-01', today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), alsoChanges: ['salary', 'otherDetails'] });
    // Both figures are on record, so their absence means something.
    const recorded = await owner.db.select({ amount: schema.compensation.basicSalary }).from(schema.compensation).where(eq(schema.compensation.employmentId, id));
    expect(recorded.map((r) => Number(r.amount)).sort()).toEqual([87654.32, 98765.43]);
    const figure = /98,?765\.43|87,?654\.32/;
    expect(JSON.stringify(props)).not.toMatch(figure);
    expect(card.outerHTML).not.toMatch(figure);
  }, 180_000);
});
