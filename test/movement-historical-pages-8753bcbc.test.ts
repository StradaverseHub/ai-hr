/**
 * Board 8753bcbc — Employment History and the View page of the real employee record page for historical records: the badge,
 * no Edit, a Delete, the details as the file wrote them, and no Before and After. The page is called as the async server
 * component it is, against a real database, and drawn by React's own server renderer with the real English words (the
 * harness of test/r422-profile-dates.test.ts). Fictional fixtures only.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({ session: { s: null as unknown, scopeIds: [] as string[] } }));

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

import { renderToReadableStream } from 'react-dom/server';
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import EmployeePage from '../app/admin/personnel/[employmentId]/page';
import { createMovementEvent } from '../core/movement';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { checkHistorical, day, dmy, hire, historyOf, line, recorded, save } from './helpers/movement-historical-fixture';

let b: Base;
let ctx: SessionContext;
let id: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = await entitledCtx(b);
  await owner.db.update(schema.company).set({ companyLabel: 'ACME', country: 'MY' }).where(eq(schema.company.id, b.companyId));
  session.s = ctx;
  session.scopeIds = [b.companyId];
  id = await hire(ctx, b, 'HR001');
  await createMovementEvent(ctx, { employmentId: id, kind: 'transfer', effectiveDate: day(-20), departmentId: b.deptB });
  expect(await save(ctx, await checkHistorical(ctx, [
    line('HR001', day(-300), 'Promotion', { 'Department': 'Logistics - North', 'Basic salary': '3200', 'Remarks': 'Fictional old promotion', 'Join Date': day(-880) }),
    line('HR001', day(-100), 'Termination', { 'Last Working Date': day(-95) }),
  ]))).toMatchObject({ imported: 2, failed: 0 });
}, 180_000);
afterAll(closeAll);

/** One Movement page of the employee, as app/admin/personnel/[employmentId]/movement/movement-page.tsx composes it. */
async function draw(mode: 'history' | 'view' | 'edit', movementId?: string) {
  const search = { tab: 'careerMovement', movementPage: mode, ...(mode === 'view' ? { movement: movementId } : mode === 'edit' ? { editMovement: movementId } : {}) };
  const tree = await EmployeePage({ params: Promise.resolve({ employmentId: id }), searchParams: Promise.resolve(search) } as never);
  const stream = await renderToReadableStream(tree, { onError: (error) => void console.error(error) });
  await stream.allReady;
  return new JSDOM(await new Response(stream).text()).window.document;
}
const words = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('historical records on the employee record', () => {
  it('Employment History lists them with their label, View and Delete, and no Edit', async () => {
    const doc = await draw('history'), rows = await recorded(ctx, id), ordinary = (await historyOf(ctx, id)).find((row) => !row.historicalImport)!;
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const line = doc.querySelector(`[data-movement-id="${row.id}"]`)!;
      expect(line, row.kind).not.toBeNull();
      expect(words(line.querySelector('[data-testid="historical-record-badge"]'))).toBe('Historical record');
      expect(words(line)).toContain('Changed nothing on the employee’s record');
      expect(words(line)).toContain(dmy(row.effectiveDate));
      expect(line.querySelector('[data-testid="record-only-badge"]')).toBeNull();
      const links = [...line.querySelectorAll('a')].map((link) => link.getAttribute('href') ?? '');
      expect(links.some((href) => href.includes(`/movement/view/${row.id}`))).toBe(true);
      expect(links.some((href) => href.includes('/movement/edit/'))).toBe(false);
      expect([...line.querySelectorAll('button')].map(words)).toContain('Delete');
      expect(line.querySelector('details')).toBeNull();
      // No company, department or pay is shown for it: the employee's details are not this record's.
      expect([...line.querySelectorAll('td')].slice(2, 7).map(words)).toEqual(['—', '—', '—', '—', '—']);
    }
    const real = doc.querySelector(`[data-movement-id="${ordinary.id}"]`)!;
    expect(real.querySelector('[data-testid="historical-record-badge"]')).toBeNull();
    expect([...real.querySelectorAll('a')].some((link) => link.getAttribute('href')?.includes('/movement/edit/'))).toBe(true);
  }, 180_000);

  it('the View page shows the details from the file, in place of Before and After, and offers Delete only', async () => {
    const [promotion, termination] = await recorded(ctx, id);
    const doc = await draw('view', promotion.id), card = doc.querySelector('#section-movement-detail')!;
    expect(words(card)).toContain('Promotion Historical record');
    expect(words(card)).toContain('old-system-movements.csv, row 2');
    expect(words(card.querySelector('[data-testid="historical-record-note"]'))).toBe('This is a historical record from an import. It changed nothing on the employee’s record, payroll or leave.');
    const details = Object.fromEntries([...card.querySelectorAll('[data-testid="historical-record-details"] [data-detail]')].map((item) => [item.getAttribute('data-detail'), words(item.querySelector('dd'))]));
    expect(details).toEqual({ departmentId: 'Logistics - North', basicSalary: '3,200.00' });
    expect(words(card)).toContain('Fictional old promotion');
    expect(card.querySelector('[data-testid="record-only-detail"]')).toBeNull();
    expect(card.querySelector('table')).toBeNull();
    expect([...card.querySelectorAll('button')].map(words)).toContain('Delete');
    expect([...card.querySelectorAll('a')].some((link) => link.getAttribute('href')?.includes('/movement/edit/'))).toBe(false);
    const exit = (await draw('view', termination.id)).querySelector('#section-movement-detail')!;
    expect(words(exit)).toContain(dmy(day(-95)));
  }, 180_000);

  it('a forged Edit address draws no form for one', async () => {
    const [promotion] = await recorded(ctx, id);
    const doc = await draw('edit', promotion.id);
    expect(doc.querySelector('#section-movement-edit-event')).toBeNull();
    const ordinary = (await historyOf(ctx, id)).find((row) => !row.historicalImport)!;
    expect((await draw('edit', ordinary.id)).querySelector('#section-movement-edit-event')).not.toBeNull();
  }, 180_000);
});
