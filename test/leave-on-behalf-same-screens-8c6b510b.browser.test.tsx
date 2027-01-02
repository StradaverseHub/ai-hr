/**
 * Board 8c6b510b — LEAVE › HR › APPROVE ON BEHALF, DRAWN, in a real engine (jsdom computes no layout). The real page, with its
 * reader and its four actions as stand-ins:
 *
 *  1. On a desktop (1440 and 1280) and a phone (390), in all six languages: nothing runs out of the page (a table scrolls inside
 *     its own card, far enough for every button), and the bar for several at once covers no row.
 *  2. A DECISION IS SENT AT THE FIRST PRESS (revision 2): the page has nothing to type in and asks for no reason for acting. While
 *     the decision is sent and once it is answered nothing moves, in every look of the product.
 *  3. The same work with the keyboard alone, at both widths, and what each decision carries. A rejected leave still needs its reason.
 *  4. Several at once: the window opens at the first press, and those that were not decided are listed by name with their reason.
 *  5. The pictures, printed for whoever reviews the run.
 *
 * What the rows say is compared with the approver's own page in test/leave-on-behalf-same-screens-8c6b510b-db.test.ts.
 * All names are invented.
 */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';

const server = vi.hoisted(() => ({ locale: 'en', messages: null as unknown, waiting: null as unknown, push: null as unknown as (href: string) => void }));
const actions = vi.hoisted(() => ({ whole: null as unknown, dates: null as unknown, cancellation: null as unknown, bulk: null as unknown }) as Record<'whole' | 'dates' | 'cancellation' | 'bulk', (data: FormData) => Promise<unknown>>);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (href: string) => server.push(href), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/leave/on-behalf/approve',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('not found'); },
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => server.locale,
  getTranslations: async (namespace?: string) => createTranslator({ locale: server.locale, messages: server.messages, namespace, onError: (e: Error) => { throw e; } } as never),
}));
vi.mock('../lib/scope', () => ({ scopedSession: async () => ({ s: { tenantId: 'fixture', userId: 'fixture', roles: ['hr_admin'] } }) }));
vi.mock('../packs/leave/service', () => ({
  leaveOnBehalfApprovals: async () => server.waiting, leaveOnBehalfPurposesHeld: async () => new Set(['approve']), searchLeaveOnBehalfPeople: async () => ({ rows: [], more: false }),
}));
vi.mock('../app/leave/on-behalf/actions', () => ({
  decideLeaveOnBehalfAction: (data: FormData) => actions.whole(data), decideLeaveDatesOnBehalfAction: (data: FormData) => actions.dates(data),
  decideLeaveCancellationOnBehalfAction: (data: FormData) => actions.cancellation(data), bulkDecideLeaveOnBehalfAction: (data: FormData) => actions.bulk(data),
}));
/** The approver's own actions: this page never calls them. */
vi.mock('../app/approvals/actions', () => {
  const never = (name: string) => async () => { throw new Error(`${name} is the approver’s own action`); };
  return { approveLeaveAction: never('approveLeaveAction'), decideLeaveDatesAction: never('decideLeaveDatesAction'), bulkDecideAction: never('bulkDecideAction'), selectPendingClaimsAction: never('selectPendingClaimsAction') };
});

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
import ApproveOnBehalfPage from '../app/leave/on-behalf/approve/page';
import type { LeaveOnBehalfApprovals } from '../core/leave-on-behalf-approvals';
import { ACTION_NAVIGATION_FIELD } from '../lib/action-navigation';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { resolveServerTree } from './helpers/server-tree';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
/** The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */
const SCREENS = { 1440: { column: 1176, side: 32, height: 900 }, 1280: { column: 1016, side: 32, height: 800 }, 390: { column: 390, side: 16, height: 844 } } as const;
type Width = 1440 | 1280 | 390;
const WIDTHS: Width[] = [1440, 1280, 390];
const THEMES = ['atelier', 'classic', 'monolith'] as const;
const T = en.leaveOnBehalf, A = en.approvals;

const id = (n: number) => `8c6b510b-0000-4000-8000-${String(n).padStart(12, '0')}`;
const APPROVER = id(1), MEDICAL = id(11), HALF = id(12), BY_DATE = id(13), FILED = id(14), CANCEL = id(21);
type Request = LeaveOnBehalfApprovals['requests'][number];
const request = (n: number, employee: string, over: Partial<Request>): Request => ({
  id: id(n), personId: id(n + 100), employmentId: id(n + 200), employee, employeeCode: `FIC-00${n}`, leaveType: 'Annual Leave', typeCode: 'ANNUAL', appliedOn: new Date(Date.UTC(2026, 11, 40 - n)),
  startDate: '2027-01-08', endDate: '2027-01-08', days: '1.00', unpaidDays: null, durationType: 'full_day', halfDayEdge: null, hours: null, fromTime: null, toTime: null, isEmergencyGroup: false,
  allowanceEligible: null, maternityReason: null, hasDocument: false, currentStepKind: 'direct_manager', currentStepIndex: 0, stepCount: 2, openStepKinds: ['direct_manager'], openLevel: null, submittedByName: null,
  reason: null, employeeRemark: null, resubmittedFromId: null, turn: { stepIndex: 0, submittedByCaller: false }, ...over }) as Request;
function waiting(): LeaveOnBehalfApprovals {
  const cancellation = { id: CANCEL, leaveRequestId: id(31), employmentId: id(221), personId: id(121), employee: 'Farid Contoh', employeeCode: 'FIC-0021', leaveType: 'Annual Leave', typeCode: 'ANNUAL',
    originalStart: '2027-01-18', originalEnd: '2027-01-20', cancelDates: ['2027-01-20'], remainingDates: ['2027-01-18', '2027-01-19'], requestedDays: '1.00', reason: 'Back a day earlier', createdAt: new Date(Date.UTC(2026, 11, 28)),
    currentStepKind: 'direct_manager', currentStepIndex: 0, stepCount: 1, openStepKinds: ['direct_manager'], openLevel: null, turn: { stepIndex: 0, submittedByCaller: false } };
  return {
    approver: { employmentId: APPROVER, name: 'Daniel Contoh', employeeCode: 'FIC-0001', companyId: id(2), company: 'Contoh Retail Sdn Bhd' },
    requests: [
      request(11, 'Aina Contoh binti Rahman', { leaveType: 'Medical Leave', typeCode: 'SICK', startDate: '2027-01-05', endDate: '2027-01-06', days: '2.00', reason: 'Fever, clinic visit', hasDocument: true }),
      request(12, 'Nur Contoh', { days: '0.50', durationType: 'half_day_am', reason: 'Family matter' }),
      request(13, 'Ainul Contoh', { startDate: '2027-01-11', endDate: '2027-01-14', days: '4.00', reason: 'Family trip', stepCount: 1 }),
      request(14, 'Omar Contoh', { reason: 'Moving house', submittedByName: 'Hana Contoh', turn: { stepIndex: 0, submittedByCaller: true } }),
    ],
    requestTotal: 4, cancellations: [cancellation], cancellationTotal: 1,
    dates: new Map([[BY_DATE, ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14'].map((leaveDate, i) => ({ id: id(41 + i), leaveDate, days: '1.00', status: 'pending', rejectReason: null }))]]),
    // a57a182b: what approving the Medical Leave takes out of approved Annual Leave stands under its row.
    replacements: new Map([[MEDICAL, { overlaps: [{ annualStart: '2027-01-04', annualEnd: '2027-01-07', dates: ['2027-01-05', '2027-01-06'], days: 2, unpaidDays: 0, block: null }], closedYear: null }]]),
    earlierApplications: new Map(), unpaidTypeName: undefined,
  } as unknown as LeaveOnBehalfApprovals;
}

/** What each action was sent, in order. */
let sent: { action: string; fields: Record<string, string> }[] = [];
beforeEach(() => {
  sent = [];
  server.waiting = waiting();
  server.push = vi.fn();
  for (const action of ['whole', 'dates', 'cancellation', 'bulk'] as const) actions[action] = async (data) => {
    sent.push({ action, fields: Object.fromEntries([...data.entries()].map(([name, value]) => [name, String(value)])) });
    return { navigate: `/leave/on-behalf/approve?approver=${APPROVER}&toast=Done` };
  };
});
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

async function mount(width: Width, locale: Locale = 'en', theme: (typeof THEMES)[number] = 'atelier') {
  const { column, side, height } = SCREENS[width];
  await page.viewport(width, height);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  server.locale = locale;
  server.messages = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]);
  const tree: ReactNode = await resolveServerTree(await ApproveOnBehalfPage({ searchParams: Promise.resolve({ approver: APPROVER }) }));
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={server.messages as never}>
      <main data-testid="main" style={{ boxSizing: 'border-box', width: column, padding: `16px ${side}px` }}>{tree}</main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  return screen.getByTestId('main');
}
const row = (requestId: string) => document.getElementById(`approval-row-${requestId}`)!;
const button = (inside: Element, name: string) => within(inside as HTMLElement).getByRole('button', { name });
/** The fields of the page a person can type in. */
const typed = (inside: Element) => [...inside.querySelectorAll('textarea, input:not([type="hidden"]):not([type="checkbox"])')];
const press = (element: HTMLElement) => act(async () => { element.click(); });
const describeIt = (element: Element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? ''}`;
/** Where every heading, field, button, cell and card of the page stands, from the top of the page. A hidden input stands nowhere. */
const places = () => {
  const main = screen.getByTestId('main'), top = main.getBoundingClientRect().top;
  return [...main.querySelectorAll('h1, p, label, input:not([type="hidden"]), select, button, a, th, td, [data-ui-section-header]')].map((element) => {
    const box = element.getBoundingClientRect();
    return { tag: element.tagName.toLowerCase(), box: [box.left, box.top - top, box.width, box.height] };
  });
};
/** What stands elsewhere than before, or has another size, by more than half a pixel. */
const moved = (before: ReturnType<typeof places>) => {
  const now = places();
  if (now.length !== before.length) return [`${before.length} parts became ${now.length}`];
  return now.flatMap(({ tag, box }, i) => (tag === before[i]!.tag && box.every((n, side) => Math.abs(n - before[i]!.box[side]!) <= 0.5) ? [] : [`${before[i]!.tag} ${before[i]!.box.join(' ')} is now ${tag} ${box.join(' ')}`]));
};
const tables = () => [...document.querySelectorAll<HTMLElement>('[data-approvals-table-scroll]')];

describe('it fits', () => {
  it.each(WIDTHS.flatMap((width) => LOCALES.map((locale) => [width, locale] as const)))('%i, %s', async (width, locale) => {
    const main = await mount(width, locale), edge = main.getBoundingClientRect();
    const outside = [...main.querySelectorAll('*')].filter((element) => !element.closest('[data-approvals-table-scroll] > table') && element.getBoundingClientRect().right > edge.right - SCREENS[width].side + 0.5);
    expect(outside.map(describeIt)).toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
    expect(tables()).toHaveLength(2);
    const hidden = tables().map((table) => table.scrollWidth - table.clientWidth);
    console.info('ON_BEHALF_TABLES ' + JSON.stringify({ width, locale, hidden }));
    // Both tables are the ones of Approvals. In Tamil and Vietnamese the one of the cancellations is wider than its card there too.
    if (width === 1440) expect([hidden[0], ['ta', 'vi'].includes(locale) ? 0 : hidden[1]], 'the buttons of every row are on the screen').toEqual([0, 0]);
    // A table that is wider than its card scrolls far enough to show every button whole. (Tab alone does not promise that: a browser
    // leaves a button that has the focus where it is as long as a part of it shows.)
    for (const table of tables()) {
      table.scrollLeft = table.scrollWidth;
      const card = table.getBoundingClientRect(), targets = [...table.querySelectorAll<HTMLElement>('td button')];
      expect(targets.length).toBeGreaterThan(1);
      for (const target of targets) {
        const at = target.getBoundingClientRect();
        expect([at.left >= card.left - 1, at.right <= card.right + 1], `${describeIt(target)}: ${at.left} to ${at.right} in ${card.left} to ${card.right}`).toEqual([true, true]);
      }
      table.scrollLeft = 0;
    }
    // A date never breaks at its hyphens.
    const dates = [...main.querySelectorAll('td *')].filter((element) => element.childElementCount === 0 && /^\d{2}-\S+-\d{4}$/.test(element.textContent!.trim()));
    expect(dates.length).toBeGreaterThanOrEqual(8);
    for (const date of dates) expect(date.getClientRects().length, date.textContent!).toBe(1);
    // The bar for several at once stands over the foot of the window, below the last row of the page.
    await press(within(main).getAllByRole('checkbox', { name: RAW[locale].approvals.bulkSelectAll })[0]!);
    window.scrollTo(0, document.documentElement.scrollHeight);
    expect(row(CANCEL).getBoundingClientRect().bottom).toBeLessThanOrEqual(document.querySelector('[data-bulk-bar]')!.getBoundingClientRect().top);
  }, 60_000);
});

describe('a decision is sent at the first press', () => {
  /** The next answers of this action wait until the test gives them. */
  const answersLater = (action: keyof typeof actions) => {
    let answer!: () => void;
    const given = new Promise<void>((done) => { answer = done; }), at = actions[action];
    actions[action] = async (data) => { const result = await at(data); await given; return result; };
    return async () => { await act(async () => { answer(); await given; }); actions[action] = at; };
  };
  const common = { approver: APPROVER, expectedStep: '0', category: '', sort: '' };
  const DECISIONS = [
    ['a leave', 'whole', MEDICAL, 'approve', { id: MEDICAL, decision: 'approved' }],
    ['a cancellation', 'cancellation', CANCEL, 'approve', { id: CANCEL, decision: 'approved', workflowStage: '', workflowParticipant: '' }],
    ['its rejection', 'cancellation', CANCEL, 'reject', { id: CANCEL, decision: 'rejected', workflowStage: '', workflowParticipant: '' }],
  ] as const;

  it.each(THEMES.flatMap((theme) => ([1280, 390] as const).map((width) => [theme, width] as const)))('%s, %i: nothing is asked for, and nothing moves', async (theme, width) => {
    const main = await mount(width, 'en', theme), before = places();
    expect(before.length).toBeGreaterThan(40);
    expect(typed(main), 'nothing to type in').toEqual([]);
    for (const [n, [what, action, about, word, fields]] of DECISIONS.entries()) {
      const answer = answersLater(action);
      await press(button(row(about), A[word]));
      await waitFor(() => expect(sent, what).toHaveLength(n + 1));
      const { [ACTION_NAVIGATION_FIELD]: _, ...posted } = sent[n]!.fields;
      expect({ action: sent[n]!.action, posted }, 'what it carries, and no reason for acting').toEqual({ action, posted: { ...common, ...fields } });
      expect(moved(before), `${what}, while it is sent`).toEqual([]);
      // It turns in the place of its word, which a screen reader still finds.
      const working = button(row(about), A[word]), box = working.getBoundingClientRect(), turning = working.querySelector('.action-spinner')!.getBoundingClientRect();
      expect([working.getAttribute('aria-busy'), getComputedStyle(working).webkitTextFillColor], what).toEqual(['true', 'rgba(0, 0, 0, 0)']);
      expect(Math.abs(turning.left + turning.width / 2 - (box.left + box.width / 2)), what).toBeLessThanOrEqual(1);
      expect(turning.width).toBeGreaterThan(8);
      await answer();
      await waitFor(() => expect(server.push).toHaveBeenCalledTimes(n + 1));
      expect(server.push).toHaveBeenLastCalledWith(`/leave/on-behalf/approve?approver=${APPROVER}`);
      await waitFor(() => expect(button(row(about), A[word]).getAttribute('aria-busy')).not.toBe('true'));
      expect(moved(before), `${what}, once it is answered`).toEqual([]);
    }
    // The dates of a leave are answered in their own window, which opens at once too and moves nothing behind it.
    await press(button(row(BY_DATE), A.viewDateBreakdown));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('11-Jan-2027');
    expect(moved(before), 'behind the window').toEqual([]);
    expect(sent).toHaveLength(DECISIONS.length);
  }, 60_000);

  it('a leave the caller applied for has no button, and says why', async () => {
    await mount(1280);
    expect(row(FILED).querySelectorAll('button, input')).toHaveLength(0);
    expect(row(FILED).textContent).toContain(T.errors.submitter);
    expect(row(BY_DATE).textContent).toContain(T.byDate);
    expect(row(BY_DATE).querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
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
  const carried = { approver: APPROVER, expectedStep: '0' };

  it.each([1280, 390] as const)('%i: a rejection with its reason, the dates and a cancellation', async (width) => {
    await mount(width);
    await tabTo(() => button(row(HALF), A.reject));
    await userEvent.keyboard('{Enter}');
    const reason = () => row(HALF).querySelector('textarea');
    await waitFor(() => expect(document.activeElement).toBe(reason()));
    // A rejected leave still needs its own reason: without one nothing is sent, and the field has the focus again.
    await tabTo(() => row(HALF).querySelector('form:has(textarea) button'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(reason()));
    expect(sent).toEqual([]);
    await userEvent.keyboard('Stock count');
    await tabTo(() => row(HALF).querySelector('form:has(textarea) button'));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ action: 'whole', fields: { id: HALF, decision: 'rejected', rejectReason: 'Stock count', ...carried } });

    await tabTo(() => button(row(BY_DATE), A.viewDateBreakdown));
    await userEvent.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('11-Jan-2027');
    await tabTo(() => button(dialog, A.submitDecisions));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ action: 'dates', fields: { id: BY_DATE, ...carried } });
    expect(JSON.parse(sent[1]!.fields.decisions!)).toEqual([11, 12, 13, 14].map((day) => ({ leaveDate: `2027-01-${day}`, decision: 'approved' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await tabTo(() => button(row(CANCEL), A.approve));
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).toMatchObject({ action: 'cancellation', fields: { id: CANCEL, decision: 'approved', ...carried } });
    for (const { fields } of sent) expect(fields).not.toHaveProperty('note');
  }, 60_000);
});

describe('several at once', () => {
  const bar = () => document.querySelector<HTMLElement>('[data-bulk-bar]');
  it.each([1280, 390] as const)('%i: the window opens at the first press; what was not decided is named', async (width) => {
    const main = await mount(width);
    await press(within(main).getAllByRole('checkbox', { name: A.bulkSelectAll })[0]!);
    expect(bar()!.textContent).toContain('3');
    // Rejecting several asks for the reason of the rejection, as on Approvals.
    await press(button(bar()!, A.bulkRejectSelected));
    const rejecting = await screen.findByRole('dialog');
    expect(typed(rejecting)).toHaveLength(1);
    expect(button(rejecting, A.bulkConfirm)).toHaveProperty('disabled', true);
    await press(button(rejecting, A.bulkCancel));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await press(button(bar()!, A.bulkApproveSelected));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain(T.bulkExcluded);
    expect(typed(dialog), 'nothing to type in').toEqual([]);
    actions.bulk = async (data) => {
      sent.push({ action: 'bulk', fields: Object.fromEntries([...data.entries()].map(([name, value]) => [name, String(value)])) });
      return { navigate: `/leave/on-behalf/approve?approver=${APPROVER}&toast=Done`, refused: [{ type: 'leaveCancellation', id: CANCEL, reason: T.errors.stale }] };
    };
    await press(button(dialog, A.bulkConfirm));
    await waitFor(() => expect(document.querySelector('[data-bulk-refused]')).not.toBeNull());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.fields).toMatchObject({ decision: 'approved', approver: APPROVER });
    expect(sent[0]!.fields).not.toHaveProperty('note');
    expect(JSON.parse(sent[0]!.fields.items!)).toEqual([{ type: 'leave', id: MEDICAL, expectedStageIndex: 0 }, { type: 'leave', id: HALF, expectedStageIndex: 0 }, { type: 'leaveCancellation', id: CANCEL, expectedStageIndex: 0 }]);
    const refused = document.querySelector<HTMLElement>('[data-bulk-refused]')!;
    for (const text of [T.bulkRefusedTitle, 'Farid Contoh · Annual Leave · 20-Jan-2027', T.errors.stale]) expect(refused.textContent).toContain(text);
    await press(button(refused, A.closeDialog));
    await waitFor(() => expect(document.querySelector('[data-bulk-refused]')).toBeNull());
    expect(bar(), 'nothing stays ticked').toBeNull();
  }, 60_000);
});

/** The pictures, as the real engine draws them: one line of JSON each, for whoever reviews the run. */
describe('the pictures', () => {
  it.each([[1280, 'en'], [390, 'en'], [1280, 'ta'], [390, 'ta']] as const)('%i, %s', async (width, locale) => {
    const main = await mount(width, locale);
    await page.viewport(width, Math.ceil(document.documentElement.scrollHeight) + 8);
    window.scrollTo(0, 0);
    const image = await page.screenshot({ element: main, path: `../.vitest-attachments/8c6b510b-r2-${width}-${locale}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(10_000);
    console.info('ON_BEHALF_PREVIEW ' + JSON.stringify({ name: `r2-approve-${width}-${locale}`, png: image.base64 }));
  });
});
