/**
 * Board 14ea8ebd — the Employment tab of the real employee page, for HR who may change the employee, HR who may only view,
 * and an employee who has resigned. Every link the tab shows is then opened as the same person: the New Movement page
 * answered "page not found" to HR who may only view, and the tab linked to it three times.
 *
 * The page is called as the async server component it is, against a real database, and drawn by React's own server
 * renderer with the real English words (the harness of test/movement-historical-pages-8753bcbc.test.ts). Fictional
 * fixtures only; every date is counted from the HR day.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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

import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import EmployeePage from '../app/admin/personnel/[employmentId]/page';
import { PersonnelMovementPage } from '../app/admin/personnel/[employmentId]/movement/movement-page';
import { previewAccessConfiguration, saveAccessConfiguration } from '../core/access-configuration';
import { accessConfigurationStore } from '../core/access-configuration-store';
import { createMovementEvent } from '../core/movement';
import { hireEmployee, setEmploymentInfo, setReportingLine } from '../core/org';
import { workforceEmploymentAccess } from '../core/workforce-access';
import { formatDmy } from '../lib/date-display';
import { movementHistoryHref, movementPageHref } from '../lib/personnel-movement-navigation';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { day } from './helpers/movement-historical-fixture';

let b: Base;
let ctx: SessionContext;
let id: string;
let managerId: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = await entitledCtx(b);
  await owner.db.update(schema.company).set({ country: 'MY' }).where(eq(schema.company.id, b.companyId));
  session.s = ctx;
  session.scopeIds = [b.companyId];
  managerId = (await hire('MANAGER')).employmentId;
  id = (await hire('NADIA', day(-80))).employmentId;
  await setReportingLine(ctx, { subordinateEmploymentId: id, managerEmploymentId: managerId, lineType: 'administrative', validFrom: day(-80) } as never);
  await setEmploymentInfo(ctx, { employmentId: id, probationValue: 3, probationUnit: 'month', confirmationDate: day(10) } as never);
}, 180_000);
afterAll(closeAll);

const hire = (code: string, hiredOn = day(-900)) => hireEmployee(ctx, {
  person: { fullName: `Fictional ${code}`, primaryEmail: `${randomUUID()}@example.test` },
  companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId, employmentType: 'full_time', hiredOn, employeeCode: code,
});

const words = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
async function draw(tree: ReactNode): Promise<Document> {
  const stream = await renderToReadableStream(tree, { onError: (error) => void console.error(error) });
  await stream.allReady;
  return new JSDOM(await new Response(stream).text()).window.document;
}
/** The Employment tab, as the person in `session` sees it. */
async function employmentTab() {
  const doc = await draw(await EmployeePage({ params: Promise.resolve({ employmentId: id }), searchParams: Promise.resolve({ tab: 'job' }) } as never));
  const panel = doc.querySelector('[data-tabpanel="job"]');
  if (!panel) throw new Error('The Employment tab was not drawn');
  const section = (name: string) => words([...panel.querySelectorAll('#section-employment-info h3')].find((heading) => words(heading) === name)?.closest('section'));
  return { panel, section, links: [...new Set([...panel.querySelectorAll('a[href]')].map((link) => link.getAttribute('href')!))] };
}
/** Opens a link of the tab the way the router would, as the same person. "Page not found" throws. */
async function open(href: string): Promise<Document> {
  const url = new URL(href, 'https://hr.example.test');
  const search = Object.fromEntries(url.searchParams);
  const [, employmentId, mode, movementId] = /^\/admin\/personnel\/([0-9a-f-]{36})(?:\/movement\/([a-z-]+)(?:\/([0-9a-f-]{36}))?)?$/.exec(url.pathname) ?? [];
  if (!employmentId) throw new Error(`This test does not know the page behind ${href}`);
  return draw(mode ? await PersonnelMovementPage({ employmentId, mode, movementId, search })
    : await EmployeePage({ params: Promise.resolve({ employmentId }), searchParams: Promise.resolve(search) } as never));
}
async function everyLinkOpens(links: string[]) {
  expect(links.length).toBeGreaterThan(1);
  for (const href of links) {
    const doc = await open(href).catch((cause) => { throw new Error(`The link ${href} does not open for the person it is shown to`, { cause }); });
    expect(words(doc.querySelector('h1')), href).not.toBe('');
  }
}

/** HR for every company who may see this employee and may not change them, by the installation's own access settings. */
async function asViewOnlyHr(work: () => Promise<void>) {
  const { personId } = await hire('VIEWER');
  const viewOnly: SessionContext = { ...ctx, userId: await createAppUser(b.tenantId, personId, 'hr_admin'), personId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
  const groupAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: null }] };
  // Installation-wide catalogue row that survives resetDb: put back whatever happens.
  const [capability] = await owner.db.execute<{ supported: boolean; bindings: unknown }>(sql`select supported, bindings from access_capability where id = 'workforce.maintain'`);
  try {
    await owner.db.execute(sql`update access_capability set supported = true, bindings = '[{"owner":"draft-workforce-consumer-fixture","operation":"maintain"}]'::jsonb where id = 'workforce.maintain'`);
    const current = await withTenant(groupAdmin, (tx) => accessConfigurationStore.loadCurrent(tx, groupAdmin));
    const edit = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId: viewOnly.userId!, capabilityId: 'workforce.maintain', companyId: b.companyId, effect: 'deny' as const } };
    const preview = await previewAccessConfiguration(groupAdmin, edit, accessConfigurationStore);
    await saveAccessConfiguration(groupAdmin, { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
    expect([await workforceEmploymentAccess(viewOnly, id, 'view'), await workforceEmploymentAccess(viewOnly, id, 'maintain')]).toEqual([true, false]);
    session.s = viewOnly;
    await work();
  } finally {
    await owner.db.execute(sql`update access_capability set supported = ${capability.supported}, bindings = ${JSON.stringify(capability.bindings)}::jsonb where id = 'workforce.maintain'`);
  }
}
const extend = () => createMovementEvent(ctx, { employmentId: id, kind: 'probationExtension', effectiveDate: day(-5), endDate: day(60), remarks: 'Fictional extension' });

describe('HR who may change the employee', () => {
  it('sees four sections, types in four fields, and every link opens', async () => {
    await owner.db.update(schema.employment).set({ extendedProbationValue: 2, extendedProbationUnit: 'month' }).where(eq(schema.employment.id, id));
    await extend();
    const { panel, section, links } = await employmentTab();
    expect([...panel.querySelectorAll('#section-employment-info h3')].map(words)).toEqual(['Organisation Assignment', 'Employment Dates', 'Probation & Notice Period', 'Resignation']);
    const form = panel.querySelector('form[data-save-section="employment"]')!;
    expect([...form.querySelectorAll('[name]')].map((el) => el.getAttribute('name'))).toEqual(['employmentId', 'probationValue', 'probationUnit', 'confirmationDate',
      'noticeBeforeConfirmationValue', 'noticeBeforeConfirmationUnit', 'noticeAfterConfirmationValue', 'noticeAfterConfirmationUnit']);
    expect(words(panel)).not.toContain('Extended Probation Period');
    expect(section('Probation & Notice Period')).toContain(`Extended to ${formatDmy(day(60))}. View in Movement`);
    expect(section('Employment Dates')).toContain(`Group Join Date${formatDmy(day(-80))}Group Service: `);
    expect(section('Employment Dates')).toContain('Changed through Movement. Record a movement');
    expect(section('Organisation Assignment')).toContain('Changed through Movement. Record a movement');
    expect(section('Resignation')).toBe('ResignationNo resignation recorded. Record in Movement');
    expect(links).toEqual(expect.arrayContaining([movementPageHref(id, 'new'), movementHistoryHref(id), `/admin/personnel/${managerId}`]));
    await everyLinkOpens(links);
  }, 240_000);

  it('names the three cards after it and says in one line what each is for', async () => {
    const { panel } = await employmentTab();
    const header = (card: string) => words(panel.querySelector(`#${card} [data-ui-section-header]`));
    expect(['section-direct-superior', 'section-delegations', 'section-cost-center-allocations'].map(header)).toEqual([
      'Reporting RelationshipWho this employee reports to',
      'Delegation ManagementWho approves while this employee is away',
      'Cost Center AllocationHow this employee’s cost is shared',
    ]);
    expect(words(panel.querySelector('#section-direct-superior'))).toContain('Approvals follow this reporting line.');
    // An employee whose probation was never extended has no line about it.
    expect(panel.querySelector('[data-testid="probation-extended-to"]')).toBeNull();
  }, 120_000);
});

describe('HR who may only view', () => {
  it('is sent to the movement history, never to the page that refuses them, and every link opens', async () => {
    await extend();
    await asViewOnlyHr(async () => {
      const { panel, section, links } = await employmentTab();
      expect(links.filter((href) => href.includes('/movement/new'))).toEqual([]);
      for (const name of ['Organisation Assignment', 'Employment Dates']) expect(section(name), name).toContain('Changed through Movement. View movement history');
      expect(section('Resignation')).toBe('ResignationNo resignation recorded. View movement history');
      expect(section('Probation & Notice Period')).toContain(`Extended to ${formatDmy(day(60))}. View in Movement`);
      // The fields are drawn, and off.
      expect(panel.querySelector('[name="probationValue"]')!.closest('fieldset[disabled]')).not.toBeNull();
      await everyLinkOpens(links);
      // Why the link had to change: the page behind the old one.
      await expect(open(movementPageHref(id, 'new'))).rejects.toThrow('NEXT_NOT_FOUND');
    });
  }, 300_000);
});

describe('an employee who has resigned', () => {
  const leave = (effectiveDate: string, more: Record<string, unknown> = {}) =>
    createMovementEvent(ctx, { employmentId: id, kind: 'termination', effectiveDate, endDate: effectiveDate, terminationReasonCode: 'redundancy', ...more } as never);

  it('scheduled: three dates as text, one line, and the movement opens', async () => {
    await leave(day(20), { terminationReasonCode: 'resignation', resignationDate: day(-2) });
    const { panel, section, links } = await employmentTab();
    expect(section('Resignation')).toBe(`ResignationTender Resignation Date${formatDmy(day(-2))}Resignation Date${formatDmy(day(20))}Last Working Date${formatDmy(day(20))}`
      + `Scheduled in Movement, takes effect ${formatDmy(day(20))}. View in Movement`);
    // The notice above the sections stays.
    expect(panel.querySelector('[data-pending-exit]')).not.toBeNull();
    expect(links.filter((href) => href.includes('/movement/view/'))).toHaveLength(1);
    await everyLinkOpens(links);
  }, 240_000);

  it('applied: the employment has ended, HR may still record a movement, and every link opens for both', async () => {
    await leave(day(-3));
    const { section, links } = await employmentTab();
    expect(section('Resignation')).toBe(`ResignationTender Resignation DateNot setResignation Date${formatDmy(day(-3))}Last Working Date${formatDmy(day(-3))}`
      + `Recorded in Movement, effective ${formatDmy(day(-3))}. View in Movement`);
    expect(section('Employment Dates')).toContain('Changed through Movement. Record a movement');
    expect(links).toContain(movementPageHref(id, 'new'));
    await everyLinkOpens(links);
    await asViewOnlyHr(async () => {
      const seen = await employmentTab();
      expect(seen.section('Resignation')).toContain('Recorded in Movement');
      expect(seen.links.filter((href) => href.includes('/movement/new'))).toEqual([]);
      await everyLinkOpens(seen.links);
    });
  }, 300_000);

  it('legacy: dates nobody recorded in Movement keep their word', async () => {
    await owner.db.update(schema.employment).set({ resignationDate: day(-3), lastWorkingDate: day(-3) }).where(eq(schema.employment.id, id));
    const { section } = await employmentTab();
    expect(section('Resignation')).toBe(`ResignationTender Resignation DateNot setResignation Date${formatDmy(day(-3))}Last Working Date${formatDmy(day(-3))}`
      + 'Legacy record — no originating movementChanged through Movement. Record in Movement');
  }, 120_000);
});
