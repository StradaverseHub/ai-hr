/**
 * Board 8c6b510b — LEAVE › HR › REQUEST ON BEHALF, DRAWN for a chosen employee, in a real engine (jsdom computes no layout). The
 * real page and the real screen it shares with Leave Request, with the loader and the actions as stand-ins:
 *
 *  1. On a desktop (1280) and a phone (390), in all six languages: nothing runs out of the page or out of the open form, a date
 *     never breaks at its hyphens, and the employee's name stands where their own page says "my".
 *  2. The leave year keeps the employee, and their "Why?" opens on this page.
 *  3. An application with the keyboard alone, at both widths: it is sent for the employee, and nothing moves while it is sent.
 *  4. An employee without days or leave, and a caller who may not read their leave.
 *  5. Too little notice (559b2b0e): the form says "Will be submitted as", as the employee's own does, and holds still.
 *  6. The pictures, printed for whoever reviews the run.
 *
 * That the figures are the employee's own is test/request-on-behalf-same-screen-8c6b510b-db.test.ts. All names are invented.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const server = vi.hoisted(() => ({ locale: 'en', messages: null as unknown, readable: true, notice: false, data: null as unknown, asked: [] as unknown[], push: null as unknown as (href: string) => void }));
const actions = vi.hoisted(() => ({ submit: null as unknown as (data: FormData) => Promise<unknown> }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (href: string) => server.push(href), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/leave/on-behalf/request',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('not found'); },
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => server.locale,
  getTranslations: async (namespace?: string) => createTranslator({ locale: server.locale, messages: server.messages, namespace, onError: (e: Error) => { throw e; } } as never),
}));
vi.mock('../lib/authz', () => ({ isAdmin: () => true }));
vi.mock('../lib/scope', () => ({ scopedSession: async () => ({ s: { tenantId: 'fixture', userId: 'fixture', roles: ['hr_admin'] }, scopeIds: ['8c6b510b-0000-4000-8000-000000000002'] }) }));
vi.mock('../packs/leave/service', () => ({
  leaveOnBehalfApplicant: async (_s: unknown, employmentId: string) => ({ employmentId, name: 'Aina Contoh binti Rahman', employeeCode: 'FIC-0011', companyId: '8c6b510b-0000-4000-8000-000000000002', company: 'Contoh Retail Sdn Bhd', leaveVisible: server.readable }),
  leaveOnBehalfPurposesHeld: async () => new Set(['request']), searchLeaveOnBehalfPeople: async () => ({ rows: [], more: false }),
  listActiveLeaveReasons: async () => [],
}));
vi.mock('../app/leave/my-leave-data', () => ({ loadMyLeave: async (asked: unknown) => { server.asked.push(asked); return server.data; } }));
vi.mock('../app/leave/own-leave-offers', () => ({ waitingCreditDays: () => 0 }));
vi.mock('../app/leave/actions', () => ({
  // 559b2b0e: with HR's setting on for Annual Leave, a start before 11 January is too little notice.
  previewLeaveDeductionAction: async (asked: { leaveTypeId: string; startDate: string }) => ({ days: 1, balanceAvailable: 11, balanceAfter: 10, hasHalfScheduleDate: false, isEmergencySplit: false,
    ...(server.notice && asked.leaveTypeId === 'annual' && asked.startDate < '2027-01-11' ? { overrides: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', consentToken: 'advance_notice_not_met:convert_to_emergency',
      needsConsent: false, fromTypeName: 'Annual Leave', toTypeName: 'Emergency Leave', daysInAdvance: 1, minAdvanceDays: 7, minAdvanceDayType: 'calendar_days' }] } : {}) }),
  leaveApplySummaryAction: async () => ({ pending: 1, taken: 4, balance: 12, available: 11, expiringSoon: 0 }),
}));
vi.mock('../app/leave/on-behalf/actions', () => ({ requestLeaveOnBehalfAction: (data: FormData) => actions.submit(data),
  previewLeaveOnBehalfApprovalFlowAction: async () => (await import('./helpers/leave-approval-flow-examples')).EXAMPLES.onBehalf }));
/** What the "Why?" panels of other pages read; this page never asks the Assistant about somebody else. */
vi.mock('../core/assistant-grant', () => ({ mayUseAssistant: async () => { throw new Error('the Assistant is not asked here'); } }));
vi.mock('../core/pay-difference', () => ({ explainPayslipDeduction: () => null }));
vi.mock('../core/claim-limit-explain', () => ({ claimLimitExplanation: () => null }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import aiEn from '../messages/ai-centre/en.json';
import aiMs from '../messages/ai-centre/ms.json';
import aiTa from '../messages/ai-centre/ta.json';
import aiTh from '../messages/ai-centre/th.json';
import aiVi from '../messages/ai-centre/vi.json';
import aiZh from '../messages/ai-centre/zh.json';
import RequestOnBehalfPage from '../app/leave/on-behalf/request/page';
import { resolveEssView } from '../core/ess-view';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { resolveServerTree } from './helpers/server-tree';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
/** The words of "Why?" stand in the AI Centre's own files, which the application puts into the same catalog (i18n/catalogs.ts). */
const AI = { en: aiEn, ms: aiMs, ta: aiTa, th: aiTh, vi: aiVi, zh: aiZh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
/** The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */
const SCREENS = { 1280: { column: 1016, side: 32, height: 800 }, 390: { column: 390, side: 16, height: 844 } } as const;
type Width = 1280 | 390;
const WIDTHS: Width[] = [1280, 390];
const EMPLOYEE = '8c6b510b-0000-4000-8000-000000000211', NAME = 'Aina Contoh binti Rahman', PAGE = '/leave/on-behalf/request';
const T = en.leaveOnBehalf, L = en.leave, named = (text: string) => text.replaceAll('{name}', NAME);

type Kind = { id: string; name: string; code: string; days: number | null; taken: number; over?: Record<string, unknown> };
const KINDS: Kind[] = [
  { id: 'annual', name: 'Annual Leave', code: 'ANNUAL', days: 11, taken: 4, over: { annualLeave: true, pending: 1, entitlement: 16, earnedSoFar: 16, balance: 12 } },
  { id: 'medical', name: 'Medical Leave', code: 'SICK', days: 12, taken: 2 },
  { id: 'hospital', name: 'Hospitalisation Leave', code: 'HOSPITALIZATION', days: 60, taken: 0 },
  { id: 'marriage', name: 'Marriage Leave', code: 'MARRIAGE', days: 0, taken: 3 },
  { id: 'unpaid', name: 'Unpaid Leave', code: 'UNPAID', days: null, taken: 1, over: { hasEntitlement: false, takenOnly: true, entitlement: null } },
];
function fixture(kinds: Kind[] = KINDS) {
  const essView = resolveEssView(null), cycle = { cycleStart: '2027-01-01', cycleEnd: '2027-12-31', asOf: '2027-12-31', isCurrentCycle: true };
  const cards = kinds.map((kind) => {
    const figures = { entitlement: kind.days == null ? null : kind.days + kind.taken, earnedSoFar: null, taken: kind.taken, pending: 0, balance: kind.days, canApplyFor: kind.days, remaining: kind.days, ...kind.over } as Record<string, number | null>;
    return { leaveTypeId: kind.id, leaveType: kind.name, code: kind.code, color: null, icon: null, role: null, placement: 'primary', annualLeave: false, ...cycle, balanceIncludesLater: null, expiringSoon: null, hasEntitlement: true, takenOnly: false,
      entitlementStatus: 'granted', sharedBalance: null, essView,
      breakdown: kind.id !== 'annual' ? null : { ...cycle, leaveType: kind.name, essView, entitlementStatus: 'granted', entitlementTemplateName: 'Contoh Retail', eligibility: null, eligibleDays: 16, entitlement: { annualEntitlementDays: 16, prorated: false, displayEntitlementDays: 16, roundingApplied: false },
        currentYearEntitlement: 16, currentYearEntitlementRounded: 16, broughtForward: 0, adjustments: 0, totalEntitlement: 16, takenThisCycle: 4, pendingApproval: 1, forfeitedThisCycle: 0, carryForwardExpiryDate: null, totalAvailable: 11, monthlyAccruedToDate: 16,
        carriedForward: 0, carryForwardRemaining: 0, configAdjustments: 0, systemAdjustments: 0, balance: 12, transactions: [], formulaExplanations: {} },
      ...figures, ...kind.over };
  });
  const leaveTypes = kinds.map((kind) => ({ id: kind.id, name: kind.name, code: kind.code, durations: kind.id === 'annual' ? ['full_day', 'half_day_am', 'half_day_pm'] : null, customMessages: null, balanceSourceTypeId: null, reasonRule: { setting: 'optional', reasonIds: [] },
    ...(server.notice && kind.id === 'annual' ? { shortNotice: { days: 7, workingDays: false, to: { id: 'emergency', label: 'Emergency Leave', splits: false, takesFrom: { id: 'annual', label: 'Annual Leave' }, reasonRule: { setting: 'optional', reasonIds: [] } } } } : {}) }));
  return {
    leaveTypes, eligibleLeaveTypes: leaveTypes, dashboard: kinds.length === 0 ? null : { cards, years: [2027, 2026], selectedYear: 2027, currentYear: 2027 }, leaveYearAsOf: '2027-01-04',
    replacementLedger: null, replacementRequests: [], sharedGroupBalances: [], replacementCredits: null,
    offerFacts: new Map(kinds.map((kind) => [kind.id, { sourceTypeId: kind.id, emergencySplit: false, noBalance: kind.days == null, paid: kind.days != null, allowNegativeBalance: false, maxNegativeBalance: null, allowUnpaidLeave: false, balanceRule: null, eventQuota: false, available: kind.days ?? 0 }])),
    upcoming: [
      { id: 'u1', leaveType: 'Annual Leave', startDate: '2027-01-22', endDate: '2027-01-22', days: 1, statusKey: 'approved', statusLabel: RAW[server.locale as Locale].leave.status.approved },
      { id: 'u2', leaveType: 'Hospitalisation Leave', startDate: '2027-02-08', endDate: '2027-02-10', days: 3, statusKey: 'pending', statusLabel: RAW[server.locale as Locale].leave.status.pending },
    ],
  };
}

/** What the form sent, in order. */
let sent: Record<string, string>[] = [];
/** Words the page asked for and the catalog does not have: a raw key would be on the screen. */
let missing: string[] = [];
beforeEach(() => {
  sent = [];
  missing = [];
  server.asked = [];
  server.readable = true;
  server.notice = false;
  server.push = vi.fn();
  actions.submit = async (data) => { sent.push(Object.fromEntries([...data.entries()].map(([name, value]) => [name, String(value)]))); return { redirectTo: `${PAGE}?employee=${EMPLOYEE}&toast=Done` }; };
});
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
  expect(missing, 'words the catalog does not have').toEqual([]);
});

async function mount(width: Width, { locale = 'en', sp = {}, data }: { locale?: Locale; sp?: Record<string, string>; data?: () => unknown } = {}) {
  const { column, side, height } = SCREENS[width];
  await page.viewport(width, height);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.body.style.margin = '0';
  server.locale = locale;
  server.messages = fillOrganisationCatalog({ ...RAW[locale], today: AI[locale].today, why: AI[locale].why }, ORGANISATION_NAME_DEFAULTS[locale]);
  server.data = (data ?? fixture)();
  const tree: ReactNode = await resolveServerTree(await RequestOnBehalfPage({ searchParams: Promise.resolve({ employee: EMPLOYEE, ...sp }) }));
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={server.messages as never} onError={(e) => { missing.push(e.message); }}>
      <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `16px ${side}px` }}>{tree}</main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
const describeIt = (element: Element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? ''}`;
const runsOver = (root: Element, side = 0) => [...root.querySelectorAll('*')].filter((element) => element.getBoundingClientRect().right > root.getBoundingClientRect().right - side + 0.5 && !element.closest('.sr-only')).map(describeIt);
const openForm = async () => {
  await act(async () => { document.querySelector<HTMLElement>('[data-tour="leave-request"]')!.click(); });
  const dialog = await screen.findByRole('dialog');
  await answered(dialog);
  return dialog;
};
/** The server has answered about the days and about the approvers. */
const answered = (dialog: HTMLElement) => waitFor(() => {
  for (const part of ['[data-testid="leave-total"]', '[data-testid="approval-flow"] [aria-live]']) expect(dialog.querySelector(part)!.getAttribute('aria-busy'), part).toBe('false');
}, { timeout: 5000 });
/** Where everything on the open form that is read, filled in or pressed stands. */
const placesIn = (dialog: HTMLElement) => [...dialog.querySelectorAll('label, input, button, [role="combobox"], [data-testid="submitted-as"], [data-testid="submitted-as-figures"], [data-testid="approval-flow"]')]
  .filter((element) => (element as HTMLElement).offsetParent !== null)
  .map((element) => { const box = element.getBoundingClientRect(); return [box.left, box.top + dialog.scrollTop, box.height]; });
/** What stands elsewhere than before, or has another height, by more than half a pixel. */
const movedIn = (dialog: HTMLElement, before: number[][]) => {
  const now = placesIn(dialog);
  if (now.length !== before.length) return [`${before.length} parts became ${now.length}`];
  return now.flatMap((box, i) => (box.every((n, side) => Math.abs(n - before[i]![side]!) <= 0.5) ? [] : [`${before[i]!.join(' ')} is now ${box.join(' ')}`]));
};
const typeField = () => document.querySelector<HTMLButtonElement>('[data-testid="leave-type-field"] [role="combobox"]')!;

describe('it fits, and names the employee', () => {
  it.each(WIDTHS.flatMap((width) => LOCALES.map((locale) => [width, locale] as const)))('%i, %s', async (width, locale) => {
    const main = await mount(width, { locale });
    expect(runsOver(main, SCREENS[width].side)).toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
    const heading = screen.getByTestId('leave-balance-heading').querySelector('h2')!;
    expect(heading.textContent).toBe(RAW[locale].leaveOnBehalf.balanceTitle.replace('{name}', NAME));
    expect(main.textContent).not.toContain(RAW[locale].leave.myLeave.dashboardTitle);
    // The column names stand over their columns on a desktop; on a phone each leave is a block of its own.
    const headings = screen.getByTestId('upcoming-leave-headings'), rows = screen.getByTestId('upcoming-leave').querySelectorAll('li');
    expect(getComputedStyle(headings).display === 'none').toBe(width === 390);
    expect(rows).toHaveLength(2);
    if (width === 1280) for (const row of rows) {
      expect([...row.children].map((cell) => Math.round(cell.getBoundingClientRect().left))).toEqual([...headings.firstElementChild!.children].map((cell) => Math.round(cell.getBoundingClientRect().left)));
    }
    expect(rows[0]!.textContent).toMatch(/22-\S+-2027/);
    for (const row of rows) for (const cell of row.children) expect(cell.getClientRects().length, cell.textContent!).toBe(1);

    const dialog = await openForm();
    expect(runsOver(dialog)).toEqual([]);
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    await act(async () => { typeField().click(); });
    const list = await screen.findByRole('listbox');
    const [first] = within(list).getAllByRole('option');
    // The days beside a type are the employee's.
    expect(first!.textContent).toMatch(/60\.00|12\.00|11\.00/);
    expect(runsOver(list)).toEqual([]);
    expect(list.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  }, 60_000);

  it('says who has no days of a type', async () => {
    await mount(1280);
    await openForm();
    await act(async () => { typeField().click(); });
    await act(async () => { (document.querySelector('[role="listbox"] [data-value="marriage"]') as HTMLElement).click(); });
    await waitFor(() => expect(screen.getByTestId('leave-no-days').textContent).toBe(named(T.form.noDays)));
  });
});

describe('what stays on this page', () => {
  it('the leave year keeps the employee, and asks for that employee’s leave only', async () => {
    await mount(1280, { sp: { leaveYear: '2026' } });
    expect(server.asked).toHaveLength(1);
    expect(server.asked[0]).toMatchObject({ me: { employmentId: EMPLOYEE }, sp: { leaveYear: '2026' }, onBehalf: { readable: true } });
    const form = document.getElementById('leave-year')!.closest('form')!;
    expect(form.getAttribute('action')).toBe(PAGE);
    expect([...new FormData(form).entries()]).toEqual([['employee', EMPLOYEE], ['leaveYear', '2027']]);
  });

  it('"Why?" explains the figure about the employee, without the Assistant', async () => {
    // What can be applied for has a line of its own where it is not the days available: here it is two days less.
    const main = await mount(1280, { sp: { why: 'leave:annual' }, data: () => { const data = fixture(); Object.assign(data.dashboard!.cards[0]!, { canApplyFor: 9 }); return data; } });
    const panel = document.getElementById('leave-why-annual')!;
    expect(panel.textContent).toContain(T.why.title.replace('{leaveType}', 'Annual Leave').replace('{name}', NAME));
    expect(panel.textContent).toContain(named(T.why.canApplyFor));
    expect(panel.querySelector('[data-why-ask]')).toBeNull();
    expect(runsOver(main, SCREENS[1280].side)).toEqual([]);
    for (const link of main.querySelectorAll<HTMLAnchorElement>('a[href*="why="]')) expect(new URL(link.href).pathname).toBe(PAGE);
    expect(main.querySelectorAll('a[href*="why="]').length).toBeGreaterThan(2);
  });
});

describe('with the keyboard alone', () => {
  /** Tab until this has the focus; what has it always shows. */
  async function tabTo(target: () => Element | null | undefined) {
    for (let presses = 0; presses < 60; presses++) {
      await userEvent.tab();
      const reached = document.activeElement as HTMLElement;
      if (reached === target()) {
        const { outlineStyle, boxShadow } = getComputedStyle(reached);
        expect(outlineStyle !== 'none' || boxShadow !== 'none', `the focus shows on ${describeIt(reached)}`).toBe(true);
        return;
      }
    }
    throw new Error('Tab never reached it');
  }

  it.each(WIDTHS)('%i: an application for the employee, and nothing moves while it is sent', async (width) => {
    const main = await mount(width);
    await tabTo(() => main.querySelector('[data-tour="leave-request"]'));
    await userEvent.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    await answered(dialog);
    if (document.activeElement !== typeField()) await tabTo(typeField);
    const chosen = typeField().textContent;
    await userEvent.keyboard('{Enter}');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(typeField().textContent).not.toBe(chosen));
    // Tab reaches both dates; how a date is typed is each browser's own, so the day is put into the field that has the focus.
    for (const name of ['startDate', 'endDate']) {
      const field = dialog.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
      await tabTo(() => field);
      await userEvent.fill(field, '2027-01-18');
      expect(field.value).toBe('2027-01-18');
    }
    await answered(dialog);
    let answer!: () => void;
    const slow = new Promise<void>((resolve) => { answer = resolve; }), submit = actions.submit;
    actions.submit = async (data) => { const result = await submit(data); await slow; return result; };
    const button = () => dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await tabTo(button);
    const before = placesIn(dialog);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(button().disabled).toBe(true));
    expect(movedIn(dialog, before), 'while it is sent').toEqual([]);
    await act(async () => { answer(); await slow; });
    await waitFor(() => expect(server.push).toHaveBeenCalledWith(`${PAGE}?employee=${EMPLOYEE}&toast=Done`));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ employmentId: EMPLOYEE, startDate: '2027-01-18', endDate: '2027-01-18' });
    expect(KINDS.map((kind) => kind.id)).toContain(sent[0]!.leaveTypeId);
  }, 60_000);
});

describe('too little notice (559b2b0e), as on the employee’s own form', () => {
  const LATE = '2027-01-05', ENOUGH = '2027-01-11';
  const setDate = (name: string, value: string) => act(async () => { fireEvent.change(document.querySelector(`input[name="${name}"]`)!, { target: { value } }); });
  const says = (state: string) => waitFor(() => {
    expect(screen.getByTestId('submitted-as').dataset.state).toBe(state);
    for (const part of ['submitted-as', 'submitted-as-figures']) expect(screen.getByTestId(part).getAttribute('aria-busy'), part).toBe('false');
    expect(screen.getByTestId('approval-flow').querySelectorAll('li')).toHaveLength(3);
  }, { timeout: 5000 });
  /** The form for Annual Leave with too little notice. */
  async function lateForm(width: Width, locale: Locale = 'en') {
    server.notice = true;
    await mount(width, { locale });
    const dialog = await openForm();
    await act(async () => { typeField().click(); });
    await act(async () => { (document.querySelector('[role="listbox"] [data-value="annual"]') as HTMLElement).click(); });
    await setDate('endDate', '2027-01-12');
    await setDate('startDate', LATE);
    await says('converted');
    return dialog;
  }

  it.each(WIDTHS.flatMap((width) => LOCALES.map((locale) => [width, locale] as const)))('%i, %s: says what it will be submitted as, and nothing moves with other dates', async (width, locale) => {
    const dialog = await lateForm(width, locale), typeName = 'Emergency Leave';
    const t = createTranslator({ locale, messages: server.messages, namespace: 'leave' } as never) as unknown as (key: string, values?: Record<string, string | number>) => string;
    const area = screen.getByTestId('submitted-as').querySelector('[data-part="message"]')!;
    for (const words of [t('submittedAs.title'), typeName, t('submittedAs.why', { typeName }), t('override.convertNotice', { typeName: 'Annual Leave', days: 7, given: 1 })]) expect(area.textContent).toContain(words);
    expect(screen.getByTestId('submitted-as-figures').textContent).toContain(t('submittedAs.takesFrom', { typeName, source: 'Annual Leave' }));
    expect(within(screen.getByTestId('approval-flow')).getByRole('heading', { name: t('approvalFlow.titleFor', { typeName }) })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: t('submittedAs.submit', { typeName }) })).toBeTruthy();
    expect(runsOver(dialog)).toEqual([]);
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    const before = placesIn(dialog);
    await setDate('startDate', ENOUGH);
    await says('chosen');
    expect(within(dialog).getByRole('button', { name: t('submitRequest') })).toBeTruthy();
    expect(movedIn(dialog, before), 'with enough notice').toEqual([]);
  }, 60_000);

  it.each(WIDTHS)('%i: it is sent for the employee with the leave type that was chosen, and the server decides', async (width) => {
    const dialog = await lateForm(width);
    await act(async () => { within(dialog).getByRole('button', { name: 'Submit as Emergency Leave' }).click(); });
    await waitFor(() => expect(server.push).toHaveBeenCalledWith(`${PAGE}?employee=${EMPLOYEE}&toast=Done`));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ employmentId: EMPLOYEE, leaveTypeId: 'annual', startDate: LATE, endDate: '2027-01-12' });
  }, 60_000);

  /** Beside the pictures below: the open form, as tall as it needs. */
  it.each(WIDTHS)('%i: the picture', async (width) => {
    await lateForm(width);
    await page.viewport(width, 1400);
    const name = `8c6b510b-request-${width}-en-notice`;
    const image = await page.screenshot({ path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    console.info('REQUEST_ON_BEHALF_PREVIEW ' + JSON.stringify({ name, png: image.base64 }));
  }, 60_000);
});

describe('less to show', () => {
  it.each(WIDTHS)('%i: an employee without leave types or upcoming leave', async (width) => {
    const main = await mount(width, { data: () => ({ ...fixture([]), dashboard: { cards: [], years: [2027], selectedYear: 2027, currentYear: 2027 }, upcoming: [] }) });
    for (const text of [named(T.noBalances), named(T.noUpcoming), T.noLeaveTypes]) expect(main.textContent).toContain(text);
    expect(main.querySelector('[data-tour="leave-request"]')).toBeNull();
    expect(runsOver(main, SCREENS[width].side)).toEqual([]);
  });

  it.each(WIDTHS)('%i: a caller who may not read the employee’s leave sees no figure, and can still open the form', async (width) => {
    server.readable = false;
    const main = await mount(width, { data: () => ({ ...fixture(), dashboard: null, upcoming: null, offerFacts: new Map() }) });
    expect(screen.getByTestId('leave-balance-unavailable').textContent).toBe(named(T.balanceNotVisible));
    expect(screen.queryByTestId('upcoming-leave')).toBeNull();
    expect(main.textContent).not.toContain(L.myLeave.upcomingTitle);
    await openForm();
    expect(runsOver(main, SCREENS[width].side)).toEqual([]);
  });
});

/** The pictures, as the real engine draws them: one line of JSON each, for whoever reviews the run. */
describe('the pictures', () => {
  it.each([[1280, 'en', false], [390, 'en', false], [1280, 'ta', false], [1280, 'en', true], [390, 'en', true]] as const)('%i, %s, form open: %s', async (width, locale, open) => {
    const main = await mount(width, { locale });
    if (open) {
      await openForm();
      await act(async () => { typeField().click(); });
      await screen.findByRole('listbox');
    } else await page.viewport(width, Math.ceil(document.documentElement.scrollHeight) + 8);
    window.scrollTo(0, 0);
    const name = `8c6b510b-request-${width}-${locale}${open ? '-form' : ''}`;
    const image = await page.screenshot({ ...(open ? {} : { element: main }), path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(10_000);
    console.info('REQUEST_ON_BEHALF_PREVIEW ' + JSON.stringify({ name, png: image.base64 }));
  });
});
