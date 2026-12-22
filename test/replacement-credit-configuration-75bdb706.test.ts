/**
 * Board 75bdb706 (Stage 1) — Leave › Settings › Replacement Credit Configuration, against a real database.
 *
 * WHAT MOVED: the entry point only. The configuration kept its address, its guard, its form and its save, so the
 * property that carries the risk is the form's contract. It is ABSOLUTE-SET: `setToilPolicyAction` writes every
 * setting on every save, an absent checkbox saves `false` and an absent count saves its default. So the round trip is
 * driven for real: the page's own form is rendered from the stored policy, exactly what the browser would post is read
 * off that markup, the real action saves it, and the stored row must be identical. A field the form dropped or
 * misnamed shows up as a changed column, whichever column it is.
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

import { renderToReadableStream } from 'react-dom/server';
// jsdom ships no type declarations in this repo; the one constructor used is typed against the DOM lib's own Window.
// @ts-expect-error -- jsdom has no bundled types and @types/jsdom is not installed
import * as jsdomModule from 'jsdom';
const { JSDOM } = jsdomModule as unknown as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

import en from '../messages/en.json';
import * as schema from '../db/schema';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setToilPolicy, type ToilPolicyInput } from '../core/toil';
import { setToilPolicyAction } from '../app/admin/actions';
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
const CHECKBOXES = [
  'enabled',
  'allowFirstScheduleEligible',
  'autoAccrueOnApproval',
  'carryForwardAtYearEnd',
  'employeeRequestEnabled',
  'extendedHoursEnabled',
] as const;

const storedPolicy = async () => {
  const [row] = await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId));
  // Only the settings: the row's own timestamps are not one of them.
  const { createdAt: _created, updatedAt: _updated, ...settings } = row;
  return settings;
};
const documentOf = async (node: Parameters<typeof renderToReadableStream>[0]) => {
  const stream = await renderToReadableStream(node, { onError: (e) => { throw e; } });
  await stream.allReady;
  return new JSDOM(await new Response(stream).text()).window;
};
const configurationPage = async (search: { company?: string } = {}) =>
  documentOf(await ReplacementCreditConfigurationPage({ searchParams: Promise.resolve(search) }));

/** What the browser would post from the rendered form, as the FormData the action receives. */
async function postedForm(): Promise<FormData> {
  const window = await configurationPage({ company: b.companyId });
  const forms = window.document.querySelectorAll('[data-testid="leave-credit-rules"] form');
  expect(forms.length, 'one company, one form').toBe(1);
  const posted = new FormData();
  for (const [name, value] of new window.FormData(forms[0] as HTMLFormElement).entries()) posted.append(name, String(value));
  return posted;
}
async function save(posted: FormData): Promise<string> {
  redirectMock.mockClear();
  await expect(setToilPolicyAction(posted)).rejects.toThrow('NEXT_REDIRECT');
  expect(redirectMock).toHaveBeenCalledTimes(1);
  return redirectMock.mock.calls[0][0];
}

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

describe('saving from the moved screen changes nothing that was not edited', () => {
  it.each(['days', 'months'] as const)('a company on %s keeps every setting, including the count the other unit uses', async (expiryUnit) => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { expiryUnit }));
    const before = await storedPolicy();
    expect(before).toMatchObject({ expiryUnit, expiryDays: 45, expiryMonths: 7, expiryBasis: 'applied_date', replacementLeaveFrom: 'working_hours' });
    const posted = await postedForm();
    // Both counts leave the page, whichever one is in use.
    expect(posted.getAll('expiryUnit')).toEqual([expiryUnit]);
    expect(posted.getAll('expiryDays')).toEqual(['45']);
    expect(posted.getAll('expiryMonths')).toEqual(['7']);
    expect(await save(posted)).toContain(`company=${encodeURIComponent(b.companyId)}`);
    expect(await storedPolicy()).toEqual(before);
  });

  it.each([
    { unit: 'days', count: 'expiryDays', hidden: 'expiryMonths', max: 730, label: 'Number of days' },
    { unit: 'months', count: 'expiryMonths', hidden: 'expiryDays', max: 24, label: 'Number of months' },
  ] as const)('29246f3d — on $unit the screen has one count box, and its range is the range the save accepts', async ({ unit, count, hidden, max, label }) => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { expiryUnit: unit }));
    const { document } = await configurationPage({ company: b.companyId });
    const box = document.querySelector<HTMLInputElement>(`input[name="${count}"]`)!;
    expect([box.type, box.min, box.max, box.required]).toEqual(['number', '1', String(max), true]);
    expect(box.closest('label')!.textContent).toContain(label);
    expect(document.querySelector<HTMLInputElement>(`input[name="${hidden}"]`)!.type).toBe('hidden');
    const before = await storedPolicy();
    const posted = await postedForm();
    for (const refused of ['0', String(max + 1)]) {
      posted.set(count, refused);
      expect(await save(posted), refused).toContain('error=');
    }
    expect(await storedPolicy()).toEqual(before);
    posted.set(count, String(max));
    expect(await save(posted)).not.toContain('error=');
    expect(await storedPolicy()).toEqual({ ...before, [count]: max });
  });

  it.each(CHECKBOXES)('only %s ticked: it stays ticked and the rest stay off', async (ticked) => {
    const off = Object.fromEntries(CHECKBOXES.map((k) => [k, false])) as Record<(typeof CHECKBOXES)[number], boolean>;
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId, { ...off, [ticked]: true }));
    const before = await storedPolicy();
    for (const k of CHECKBOXES) expect(before[k], k).toBe(k === ticked);
    await save(await postedForm());
    expect(await storedPolicy()).toEqual(before);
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
    const posted = await postedForm();
    posted.set('expiryDays', '60');
    await save(posted);
    expect(await storedPolicy()).toEqual({ ...before, expiryDays: 60 });
    const held = await owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, e.employmentId));
    expect(held.map((r) => r.expiresOn)).toEqual(['2026-10-04']);
  });

  it('a manager posting the same form is refused and nothing is written', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const before = await storedPolicy();
    const posted = await postedForm();
    posted.set('expiryDays', '60');
    sessionHolder.s = await entitledCtx(b, ['manager']);
    expect(await save(posted)).toContain('error=');
    expect(await storedPolicy()).toEqual(before);
  });
});

describe('the wording on the screen', () => {
  it('says Submitted Date, still stores applied_date, and gives one line per choice and one note', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const { document } = await configurationPage({ company: b.companyId });
    const basis = document.querySelector<HTMLSelectElement>('[data-testid="leave-credit-expiry-basis"]')!;
    expect([...basis.options].map((o) => [o.value, o.textContent])).toEqual([
      ['approval_date', 'Approval Date'],
      ['worked_date', 'Overtime Date'],
      ['applied_date', 'Submitted Date'],
    ]);
    expect(basis.value).toBe('applied_date');
    expect(document.querySelectorAll('[data-testid="leave-credit-expiry-basis-hints"] li')).toHaveLength(3);
    expect(document.querySelector('[data-testid="leave-credit-expiry-note"]')!.textContent).toBe(en.admin.replacementLeave.expiryHint);
    expect(document.body.textContent).not.toContain('Applied Date');
    expect(document.querySelector('h1')!.textContent).toBe('Replacement Credit Configuration');
  });

  it('keeps the three settings that wait for HR: Lapse, First Schedule employees and automatic banking', async () => {
    await setToilPolicy(ctx, EVERY_SETTING(b.companyId));
    const { document } = await configurationPage({ company: b.companyId });
    expect(document.querySelector('select[name="onExpiry"] option[value="lapse"]')).not.toBeNull();
    expect(document.querySelector('input[name="allowFirstScheduleEligible"]')).not.toBeNull();
    expect(document.querySelector('input[name="autoAccrueOnApproval"]')).not.toBeNull();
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
    const posted = await postedForm();
    posted.set('expiryDays', '60');
    await setModule(b.tenantId, 'toil', 'disabled');
    sessionHolder.s = await entitledCtx(b);
    redirectMock.mockClear();
    await expect(ReplacementCreditConfigurationPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock.mock.calls.map(([url]) => url)).toEqual(['/?moduleUnavailable=toil']);
    expect(await save(posted)).toContain('error=');
    expect(await storedPolicy()).toEqual(before);
  });
});
