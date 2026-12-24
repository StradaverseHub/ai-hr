/**
 * Board 75bdb706 (Stage 1), cc6006e7 (stage 1): Leave > Settings > Replacement Credit Configuration, against a real database.
 *
 * THE PROPERTY THAT CARRIES THE RISK is the save's contract. Every save writes every setting of the page, so a setting the
 * page dropped, misnamed or read as its default would be changed in silence. The round trip is driven for real: the page is
 * drawn from the stored policy, exactly what it hands its form is sent back through the real action, and the stored row must
 * be identical, whichever column it is. What the form itself sends from its boxes is driven in
 * test/replacement-credit-configuration-cc6006e7.dom.test.tsx.
 *
 * Three stored values are not on the page and must survive every save: whether the company uses Replacement Credit,
 * automatic credits on approval, and who may ask.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';

const { redirectMock, sessionHolder } = vi.hoisted(() => ({
  // Throws, as Next's does: a stub that returned would let the action fall through its own catch.
  redirectMock: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
  sessionHolder: { s: null as unknown },
}));
vi.mock('next/navigation', () => ({
  redirect: redirectMock,
  notFound: vi.fn(() => { throw new Error('NEXT_NOT_FOUND'); }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/leave-credit/rules',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getLocale: async () => 'en',
    getTranslations: async (namespace: string) =>
      createTranslator({ locale: 'en', messages, namespace: namespace as never, onError: (e) => { throw e; } }),
  };
});

import { createElement, type ReactElement, type ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
// jsdom ships no type declarations in this repo; the one constructor used is typed against the DOM lib's own Window.
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

import en from '../messages/en.json';
import * as schema from '../db/schema';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { listToilPolicies, setToilPolicy, type ToilPolicyInput } from '../core/toil';
import { saveReplacementCreditSettings } from '../core/replacement-credit-settings';
import { REPLACEMENT_CREDIT_FIXED_DATE, REPLACEMENT_CREDIT_SETTING_NAMES, isReplacementCreditNumber, replacementCreditDraft, type ReplacementCreditDraft } from '../lib/replacement-credit-settings';
import { saveReplacementCreditSettingsAction } from '../app/admin/leave-config/leave-credit/rules/actions';
import type { ReplacementCreditConfigurationProps } from '../app/admin/leave-config/leave-credit/rules/configuration';
import LeaveSettingsPage from '../app/admin/leave-config/settings/page';
import ReplacementCreditConfigurationPage from '../app/admin/leave-config/leave-credit/rules/page';

const CONFIG = '/admin/leave-config/leave-credit/rules';
let b: Base;
let ctx: SessionContext;

/** Every setting away from its default, so a value that fell back to one cannot pass by coincidence. */
const EVERY_SETTING = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId,
  enabled: true,
  accrualBasis: 'premium_equivalent',
  expiryDays: 45,
  expiryMonths: 7,
  expiryUnit: 'days',
  expiryBasis: 'applied_date',
  onExpiry: 'lapse',
  allowFirstScheduleEligible: true,
  autoAccrueOnApproval: true,
  carryForwardAtYearEnd: true,
  employeeRequestEnabled: true,
  replacementLeaveFrom: 'working_hours',
  requestEligibility: { companyIds: [companyId], departmentIds: [b.deptA], employmentTypes: ['full_time'] },
  extendedHoursEnabled: true,
  extendedHalfDayMinutes: 200,
  extendedFullDayMinutes: 420,
  extendedBreakMinutes: 30,
  extendedGraceMinutes: 10,
  ...over,
});
/** The page's four switches. */
const SWITCHES = ['allowFirstScheduleEligible', 'carryForwardAtYearEnd', 'employeeRequestEnabled', 'extendedHoursEnabled'] as const;

const storedPolicy = async () => {
  const [row] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
  // Only the settings: the row's own timestamps are not one of them.
  const { createdAt: _created, updatedAt: _updated, ...settings } = row;
  return settings;
};
const documentOf = async (node: ReactNode) => {
  const stream = await renderToReadableStream(
    createElement(NextIntlClientProvider, { locale: 'en', timeZone: 'Asia/Kuala_Lumpur', messages: en as never, children: node }),
    { onError: (e) => { throw e; } },
  );
  await stream.allReady;
  return new JSDOM(await new Response(stream).text()).window;
};
const page = async () =>
  (await ReplacementCreditConfigurationPage({ searchParams: Promise.resolve({ company: b.companyId }) })) as ReactElement<ReplacementCreditConfigurationProps>;
const configurationPage = async () => documentOf(await page());

/** What the page hands its form, as the form holds it. Sending this back unchanged is "Save, nothing edited". */
async function openedForm(): Promise<{ version: string; settings: ReplacementCreditDraft }> {
  const { props } = await page();
  expect(props.company.id).toBe(b.companyId);
  expect(props.inUse).toBe(true);
  return { version: props.version, settings: replacementCreditDraft(props.settings) };
}
const save = (form: { version: string; settings: unknown }) => saveReplacementCreditSettingsAction({ companyId: b.companyId, ...form });

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
  sessionHolder.s = ctx;
});

describe('saving changes nothing that was not edited', () => {
  it.each(['days', 'months'] as const)('a company on %s keeps every setting, including the count the other unit uses', async (expiryUnit) => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { expiryUnit }));
    const before = await storedPolicy();
    expect(before).toMatchObject({ enabled: true, expiryUnit, expiryDays: 45, expiryMonths: 7, expiryBasis: 'applied_date', replacementLeaveFrom: 'working_hours', autoAccrueOnApproval: true });
    const form = await openedForm();
    expect(Object.keys(form.settings).sort()).toEqual([...REPLACEMENT_CREDIT_SETTING_NAMES].sort());
    expect(await save(form)).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual(before);
  });

  it('cc6006e7: a company on a fixed calendar date keeps every setting, both counts included, and shows two lists in place of the count', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { expiryUnit: 'fixed_date', expiryFixedMonth: 2, expiryFixedDay: 29 }));
    const before = await storedPolicy();
    expect(before).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedMonth: 2, expiryFixedDay: 29, expiryDays: 45, expiryMonths: 7 });
    const form = await openedForm();
    expect(Object.keys(form.settings).sort()).toEqual([...REPLACEMENT_CREDIT_SETTING_NAMES].sort());
    expect(await save(form)).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual(before);

    const { document } = await configurationPage();
    const section = document.querySelector('[data-testid="replacement-credit-section-expiry"]')!;
    expect(section.querySelectorAll('input')).toHaveLength(0);
    expect([...section.querySelectorAll('select')].map((x) => [x.name, x.value])).toEqual([['expiryBasis', 'applied_date'], ['expiryUnit', 'fixed_date'], ['expiryFixedDay', '29'], ['expiryFixedMonth', '2'], ['onExpiry', 'lapse']]);
    expect([...section.querySelectorAll<HTMLSelectElement>('select[name="expiryFixedDay"], select[name="expiryFixedMonth"]')].map((x) => x.options.length)).toEqual([31, 12]);
    // In words beside the choice: how short a credit's life can be, and what 29 February means in another year.
    expect(section.querySelector('[data-testid="replacement-credit-life"]')!.textContent).toBe(
      'Shortest life: a credit with Submitted Date 29 February expires that same day, and one from the day before lasts one day. If approval comes after that date, no credit is given, because it has already expired. In a year without 29 February, the credit expires on 28 February.',
    );
    expect(document.querySelector('[data-testid="replacement-credit-summary-expiry"]')!.textContent).toBe('Next 29 February from Submitted Date, then lapses');

    // An impossible day is refused at its own box, and nothing is written.
    for (const [expiryFixedMonth, expiryFixedDay] of [[2, 30], [4, 31], [null, 31], [12, null], [13, 1], ['12', '31']])
      expect(await save({ ...form, settings: { ...form.settings, expiryFixedMonth, expiryFixedDay } }), `${expiryFixedDay}/${expiryFixedMonth}`).toMatchObject({ ok: false, problems: [{ field: 'expiryFixedDay', code: 'date' }] });
    expect(await storedPolicy()).toEqual(before);
    expect(await save({ ...form, settings: { ...form.settings, expiryFixedMonth: 12, expiryFixedDay: 31 } })).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual({ ...before, expiryFixedMonth: 12, expiryFixedDay: 31 });
  });

  it.each([
    { unit: 'days', count: 'expiryDays', max: 730, label: 'Number of days' },
    { unit: 'months', count: 'expiryMonths', max: 24, label: 'Number of months' },
  ] as const)('29246f3d: on $unit the screen has one count box, and its range is the range the save accepts', async ({ unit, count, max, label }) => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { expiryUnit: unit }));
    const { document } = await configurationPage();
    const section = document.querySelector('[data-testid="replacement-credit-section-expiry"]')!;
    const boxes = [...section.querySelectorAll('input')];
    expect(boxes.map((x) => x.name)).toEqual([count]);
    expect(document.querySelector(`label[for="${boxes[0].id}"]`)!.textContent).toBe(label);
    expect(document.getElementById(boxes[0].getAttribute('aria-describedby')!)!.textContent).toContain(String(max));
    const before = await storedPolicy();
    const form = await openedForm();
    for (const refused of ['0', String(max + 1), '', '2.5', 'ten'])
      expect(await save({ ...form, settings: { ...form.settings, [count]: refused } }), refused).toMatchObject({ ok: false, problems: [{ field: count, code: 'range' }] });
    expect(await storedPolicy()).toEqual(before);
    expect(await save({ ...form, settings: { ...form.settings, [count]: String(max) } })).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual({ ...before, [count]: max });
  });

  it.each(SWITCHES)('only %s on: it stays on and the rest stay off', async (on) => {
    const off = Object.fromEntries(SWITCHES.map((k) => [k, false])) as Record<(typeof SWITCHES)[number], boolean>;
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { ...off, autoAccrueOnApproval: false, [on]: true }));
    const before = await storedPolicy();
    for (const k of SWITCHES) expect(before[k], k).toBe(k === on);
    expect(await save(await openedForm())).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual(before);
  });

  it('a switch missing from what was sent is refused, never read as off', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const before = await storedPolicy();
    const form = await openedForm();
    // The day and the month belong to a fixed calendar date only; this company is on days.
    for (const name of REPLACEMENT_CREDIT_SETTING_NAMES.filter((n) => !(REPLACEMENT_CREDIT_FIXED_DATE as readonly string[]).includes(n))) {
      const { [name]: _dropped, ...rest } = form.settings;
      const res = await save({ ...form, settings: rest });
      expect(res.ok ? null : res.problems, name).toContainEqual({ field: name, code: isReplacementCreditNumber(name) ? 'range' : 'choice' });
    }
    expect(await storedPolicy()).toEqual(before);
  });

  it.each([true, false])('automatic credits on approval, stored as %s, are not on the page and no save changes them', async (autoAccrueOnApproval) => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { autoAccrueOnApproval }));
    const { document } = await configurationPage();
    expect(document.querySelectorAll('[name="autoAccrueOnApproval"], [name="enabled"]')).toHaveLength(0);
    expect(document.body.textContent).not.toContain(en.admin.replacementLeave.autoAccrueLabel);
    const form = await openedForm();
    // Also when a caller sends them along: the page's save has no such settings.
    expect(await save({ ...form, settings: { ...form.settings, expiryDays: '60', autoAccrueOnApproval: !autoAccrueOnApproval, enabled: false, requestEligibility: null } })).toMatchObject({ ok: true });
    expect(await storedPolicy()).toMatchObject({ enabled: true, autoAccrueOnApproval, expiryDays: 60, requestEligibility: { companyIds: [b.companyId], departmentIds: [b.deptA], employmentTypes: ['full_time'] } });
  });

  it('an edit reaches its own column and no other, and a credit already granted keeps its expiry date', async () => {
    const e = await hireEmployee(ctx, {
      person: { fullName: 'Configuration Worker', primaryEmail: `rcc_${Math.random().toString(36).slice(2)}@t.local` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
    });
    await owner.db.insert(schema.toilAccrual).values({
      tenantId: b.tenantId, employmentId: e.employmentId, workedDate: '2026-07-04', dayType: 'rest_day', otMinutes: 480,
      daysCredited: '1.00', accrualBasis: 'hours_worked', expiresOn: '2026-10-04', source: 'hr_manual_grant',
    });
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const before = await storedPolicy();
    const held = await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, e.employmentId));
    const form = await openedForm();
    expect(await save({ ...form, settings: { ...form.settings, expiryDays: '60' } })).toMatchObject({ ok: true });
    expect(await storedPolicy()).toEqual({ ...before, expiryDays: 60 });
    expect(await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, e.employmentId))).toEqual(held);
    expect(held.map((r) => r.expiresOn)).toEqual(['2026-10-04']);
  });

  it('a manager sending the same save is refused, by the action and by the service, and nothing is written', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const before = await storedPolicy();
    const form = await openedForm();
    const [view] = await listToilPolicies(ctx, [b.companyId]);
    const manager = await entitledCtx(b, ['manager']);
    sessionHolder.s = manager;
    await expect(save({ ...form, settings: { ...form.settings, expiryDays: '60' } })).rejects.toThrow('NEXT_REDIRECT /');
    await expect(saveReplacementCreditSettings(manager, { companyId: b.companyId, settings: { ...view, expiryDays: 60 }, expectedVersion: view.version })).rejects.toThrow(/HR administrator/);
    expect(await storedPolicy()).toEqual(before);
  });
});

describe('the wording on the screen', () => {
  it('says Submitted Date, still stores applied_date, and gives one line per choice and one note', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const { document } = await configurationPage();
    const section = document.querySelector('[data-testid="replacement-credit-section-expiry"]')!;
    const basis = section.querySelector<HTMLSelectElement>('select[name="expiryBasis"]')!;
    expect([...basis.options].map((o) => [o.value, o.textContent])).toEqual([
      ['approval_date', 'Approval Date'],
      ['worked_date', 'Overtime Date'],
      ['applied_date', 'Submitted Date'],
    ]);
    expect(basis.value).toBe('applied_date');
    expect(section.querySelectorAll('li')).toHaveLength(3);
    expect(section.textContent).toContain(en.admin.replacementLeave.expiryHint);
    expect(document.body.textContent).not.toContain('Applied Date');
    expect(document.querySelector('h1')!.textContent).toBe('Replacement Credit Configuration');
  });

  it('keeps the two settings that wait for HR, Lapse and First Schedule employees, and has four sections and nothing else', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const { document } = await configurationPage();
    expect(document.querySelector('select[name="onExpiry"] option[value="lapse"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="replacement-credit-section-conversion"] input[name="allowFirstScheduleEligible"]')).not.toBeNull();
    expect([...document.querySelectorAll('[data-testid^="replacement-credit-section-"] h2')].map((h) => h.querySelector('button > span > span > span')!.textContent)).toEqual([
      '1 · Credit Conversion Rules', '2 · Credit Expiry', '3 · Carry Forward', '4 · Employee Request Permission',
    ]);
    // Closed sections are drawn, so every setting is on the page once, whichever sections are open.
    const named = [...document.querySelectorAll('form [name]')].map((x) => x.getAttribute('name')!);
    const names = named.filter((n) => !n.startsWith('conversion'));
    expect(new Set(names).size).toBe(names.length);
    const otherUnits = ['expiryMonths', ...REPLACEMENT_CREDIT_FIXED_DATE] as string[];
    expect(names.sort()).toEqual(REPLACEMENT_CREDIT_SETTING_NAMES.filter((n) => !otherUnits.includes(n)).sort());
    // cc6006e7 stage 2: beside them, one date and the four conversion tables with the company's own two steps, 200 and 420 minutes.
    expect(named.filter((n) => n.startsWith('conversion') && !n.includes('-'))).toEqual(['conversionStartsOn']);
    for (const day of ['workday', 'off_day', 'rest_day', 'holiday'])
      expect(['hours', 'minutes', 'days'].map((part) => [...document.querySelectorAll<HTMLInputElement>(`[name="conversion-${day}-${part}"]`)].map((x) => x.value)), day)
        .toEqual([['3', '7'], ['20', '00'], ['0.50', '1.00']]);
  });

  it('a company that does not use it shows no settings and no filter lists, only Start', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { enabled: false }));
    const { props } = await page();
    expect(props.inUse).toBe(false);
    expect(props.filterFields).toEqual([]);
    const { document } = await configurationPage();
    expect(document.querySelectorAll('form, [data-testid^="replacement-credit-section-"]')).toHaveLength(0);
    expect(document.querySelector('[data-testid="replacement-credit-not-in-use"]')!.textContent).toContain('does not use Replacement Credit');
    expect(document.querySelector('[data-testid="replacement-credit-start"]')!.textContent).toBe('Start using Replacement Credit');
  });
});

describe('the Settings card follows the Replacement Credit module', () => {
  const cards = async () => {
    const { document } = await documentOf(await LeaveSettingsPage());
    return [...document.querySelectorAll('a[href^="/admin/leave-config/"]')].map((a) => a.getAttribute('href'));
  };

  it('with the module on, the card is there under its own title and description', async () => {
    const { document } = await documentOf(await LeaveSettingsPage());
    const card = document.querySelector(`a[href="${CONFIG}"]`)!.parentElement!;
    expect(card.querySelector('h2')!.textContent).toBe(en.nav.replacementCreditConfig);
    expect(card.querySelector('p')!.textContent).toBe(en.admin.leaveConfigReplacementCredit.pageDescription);
  });

  it('with the module off, that card goes and every other card stays', async () => {
    const on = await cards();
    expect(on).toContain(CONFIG);
    await setModule(b.tenantId, 'toil', 'disabled');
    sessionHolder.s = await entitledCtx(b);
    const off = await cards();
    expect(off).toEqual(on.filter((href) => href !== CONFIG));
    expect(off.length).toBeGreaterThan(5);
  });

  it('with no entitlement answer the card is shown, as the sidebar shows its rows, and the page decides', async () => {
    const { entitlements: _none, ...unresolved } = ctx as SessionContext & { entitlements?: unknown };
    sessionHolder.s = unresolved;
    expect(await cards()).toContain(CONFIG);
  });

  it('the page refuses for itself when the module is off, and the save refuses too', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const before = await storedPolicy();
    const form = await openedForm();
    await setModule(b.tenantId, 'toil', 'disabled');
    sessionHolder.s = await entitledCtx(b);
    redirectMock.mockClear();
    await expect(ReplacementCreditConfigurationPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock.mock.calls.map(([url]) => url)).toEqual(['/?moduleUnavailable=toil']);
    expect(await save({ ...form, settings: { ...form.settings, expiryDays: '60' } })).toMatchObject({ ok: false });
    expect(await storedPolicy()).toEqual(before);
  });
});
